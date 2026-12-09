//! Windows "Them" capture (meetings spec §5.1, plan Task 5, v0.2.0 Ticket 03):
//! - `Smart` mode (default):
//!   - When Microsoft Teams is running, WASAPI process loopback isolates the root Teams process tree
//!     (`CaptureMode::TeamsOnly`), following Teams to whichever output device it uses.
//!   - When Teams is not running, automatically captures `AllSound` (process loopback excluding Wren's
//!     own process tree) so Zoom, Google Meet, Slack, Discord and browser calls work with one click.
//!   - Only falls back to `MicOnly` if `AllSound` capture itself fails to open.
//!   - If Teams starts later while already capturing `AllSound`, upgrades cleanly to `TeamsOnly` only
//!     when Teams is actively playing audio, keeping non-Teams calls uninterrupted.
//! - `AllSound` mode: always captures everything except Wren and never narrows to Teams.
//! - Live switching via [`AudioSource::set_audio_source`] switches immediately mid-meeting.
//!
//! Audio arrives as 16 kHz mono f32 (WASAPI converts). Wall-clock alignment: when no packets arrive (a
//! silent process delivers nothing) zeros are emitted so `stream_pos_ms` tracks real time.

use super::{teams_roots, teams_tree_pids, AudioBlock, AudioSource};
use crate::meetings::CaptureMode;
use crate::settings::MeetingAudioSource;
use crossbeam_channel::Sender;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use wasapi::{AudioCaptureClient, AudioClient, Direction, Handle, SampleType, StreamMode, WaveFormat};

const RATE: u64 = 16_000;
/// How often the loop wakes when nothing arrives, and the size of padding blocks.
const TICK: Duration = Duration::from_millis(100);
/// Pad with silence only when this far behind real time (real packets come every ~10 ms).
const PAD_AFTER_MS: u64 = 300;
/// How often to look for Teams appearing, restarting or quitting, or to retry a lost capture.
const RECHECK: Duration = Duration::from_secs(5);
/// After a failed Teams loopback open on the `AllSound` fallback, wait this long before retrying.
const UPGRADE_RETRY: Duration = Duration::from_secs(30);
/// Longest Stop waits for the capture thread.
const STOP_JOIN: Duration = Duration::from_secs(2);
/// Longest a live source switch waits for the capture thread to apply the change.
const SWITCH_WAIT: Duration = Duration::from_secs(3);
/// Most packets read in one wake (~10 ms each): a stall's whole backlog, with a bound.
const MAX_PACKETS_PER_WAKE: usize = 2_000;

/// Which target to capture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    /// Smart mode: Teams' root process tree when active, or all system audio otherwise.
    Smart,
    /// Everything except Wren's own process tree (always stays on all system audio).
    AllSound,
}

impl From<MeetingAudioSource> for Target {
    fn from(source: MeetingAudioSource) -> Self {
        match source {
            MeetingAudioSource::Smart => Self::Smart,
            MeetingAudioSource::AllSound => Self::AllSound,
        }
    }
}

/// `(pid, parent pid, exe name)` of every process.
pub fn process_list() -> Vec<(u32, u32, String)> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
            out.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    out
}

pub fn teams_pid() -> Option<u32> {
    teams_roots(&process_list()).into_iter().next()
}

/// Whether any process in Teams' process tree currently has an active WASAPI render session.
/// Used when already capturing `AllSound` in `Smart` mode so an idle background Teams window never
/// mutes a Zoom/Meet/Slack call.
fn teams_playing_audio(procs: &[(u32, u32, String)]) -> bool {
    let tree = teams_tree_pids(procs);
    if tree.is_empty() {
        return false;
    }
    use windows::core::Interface;
    use windows::Win32::Media::Audio::{
        eRender, AudioSessionStateActive, IAudioSessionControl2, IAudioSessionManager2,
        IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return false;
        };
        let Ok(devices) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
            return false;
        };
        let count = devices.GetCount().unwrap_or(0);
        for i in 0..count {
            let Ok(device) = devices.Item(i) else { continue };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
            let Ok(sessions) = manager.GetSessionEnumerator() else { continue };
            let n = sessions.GetCount().unwrap_or(0);
            for j in 0..n {
                let Ok(ctrl) = sessions.GetSession(j) else { continue };
                if ctrl.GetState().ok() != Some(AudioSessionStateActive) {
                    continue;
                }
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else { continue };
                if let Ok(pid) = ctrl2.GetProcessId()
                    && tree.contains(&pid)
                {
                    return true;
                }
            }
        }
    }
    false
}

/// Read every packet Windows has queued, not just one (`GetBuffer` returns a single ~10 ms packet). After
/// the thread stalls, the whole backlog is then in hand before it is placed: its end is "now", so the
/// silence inserted before it is only the time really missing, and no audio lands late. `false`: the
/// capture failed (device change, Teams quitting).
fn read_queued(capture: &AudioCaptureClient, bytes: &mut VecDeque<u8>) -> bool {
    for _ in 0..MAX_PACKETS_PER_WAKE {
        if capture.read_from_device_to_deque(bytes).is_err() {
            return false;
        }
        match capture.get_next_packet_size() {
            Ok(Some(n)) if n > 0 => continue,
            Ok(_) => return true,
            Err(_) => return false,
        }
    }
    true
}

struct Client {
    _audio: AudioClient,
    capture: AudioCaptureClient,
    event: Handle,
}

fn open_client(pid: u32, include_tree: bool) -> anyhow::Result<Client> {
    let format = WaveFormat::new(32, 32, SampleType::Float, RATE as usize, 1, None);
    let mut audio = AudioClient::new_application_loopback_client(pid, include_tree)
        .map_err(|e| anyhow::anyhow!("process loopback activation failed: {e}"))?;
    let mode = StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 0 };
    audio
        .initialize_client(&format, Direction::Capture, mode, None)
        .map_err(|e| anyhow::anyhow!("process loopback init failed: {e}"))?;
    let event = audio.set_get_eventhandle().map_err(|e| anyhow::anyhow!("no event handle: {e}"))?;
    let capture = audio.get_audiocaptureclient().map_err(|e| anyhow::anyhow!("no capture client: {e}"))?;
    audio.start_stream().map_err(|e| anyhow::anyhow!("cannot start loopback: {e}"))?;
    Ok(Client { _audio: audio, capture, event })
}

/// Pure connection decision shared by the real WASAPI path and unit tests.
fn connect_with<C, E>(
    target: Target,
    teams_pid: Option<u32>,
    mut open_teams: impl FnMut(u32) -> Result<C, E>,
    mut open_all: impl FnMut() -> Result<C, E>,
    mut on_err: impl FnMut(&str, E),
) -> (Option<C>, CaptureMode, Option<u32>) {
    match target {
        Target::AllSound => match open_all() {
            Ok(c) => (Some(c), CaptureMode::AllSound, None),
            Err(e) => {
                on_err("all-sound loopback failed; recording the mic only", e);
                (None, CaptureMode::MicOnly, None)
            }
        },
        Target::Smart => match teams_pid {
            // Teams not running: capture all system audio (excluding Wren) instead of MicOnly.
            None => match open_all() {
                Ok(c) => (Some(c), CaptureMode::AllSound, None),
                Err(e) => {
                    on_err("all-sound loopback failed; recording the mic only", e);
                    (None, CaptureMode::MicOnly, None)
                }
            },
            Some(pid) => match open_teams(pid) {
                Ok(c) => (Some(c), CaptureMode::TeamsOnly, Some(pid)),
                Err(e) => {
                    on_err("Teams loopback failed; capturing all computer sound", e);
                    match open_all() {
                        Ok(c) => (Some(c), CaptureMode::AllSound, Some(pid)),
                        Err(e2) => {
                            on_err("all-sound loopback failed; recording the mic only", e2);
                            (None, CaptureMode::MicOnly, Some(pid))
                        }
                    }
                }
            },
        },
    }
}

/// Apply a live switch to `new_target`. Keeps an already-working `AllSound` client seamlessly when
/// the new target also wants `AllSound`.
fn switch_target_with<C, E>(
    new_target: Target,
    current_client: Option<C>,
    current_mode: CaptureMode,
    teams_pid: Option<u32>,
    open_teams: impl FnMut(u32) -> Result<C, E>,
    open_all: impl FnMut() -> Result<C, E>,
    on_err: impl FnMut(&str, E),
) -> (Option<C>, CaptureMode, Option<u32>) {
    let keep_all_sound = current_client.is_some()
        && current_mode == CaptureMode::AllSound
        && (new_target == Target::AllSound || (new_target == Target::Smart && teams_pid.is_none()));
    if keep_all_sound {
        return (current_client, CaptureMode::AllSound, None);
    }
    drop(current_client);
    connect_with(new_target, teams_pid, open_teams, open_all, on_err)
}

#[derive(Debug, Clone, Copy)]
struct WinCheck {
    target: Target,
    mode: CaptureMode,
    has_client: bool,
    tracked_pid: Option<u32>,
    now_pid: Option<u32>,
    teams_active: bool,
    upgrade_due: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WinAction {
    Keep,
    Reconnect,
    UpgradeToTeams(u32),
}

fn decide(c: &WinCheck) -> WinAction {
    if !c.has_client {
        return WinAction::Reconnect;
    }
    match c.target {
        Target::AllSound => WinAction::Keep,
        Target::Smart => match c.mode {
            CaptureMode::TeamsOnly if c.now_pid != c.tracked_pid => WinAction::Reconnect,
            CaptureMode::TeamsOnly => WinAction::Keep,
            CaptureMode::AllSound => match c.now_pid {
                // Only upgrade from AllSound to TeamsOnly when Teams is actively playing audio, so a
                // background Teams app never mutes a Zoom/Meet/Slack call.
                Some(p) if c.teams_active && (c.tracked_pid != Some(p) || c.upgrade_due) => WinAction::UpgradeToTeams(p),
                _ => WinAction::Keep,
            },
            CaptureMode::MicOnly => WinAction::Reconnect,
        },
    }
}

/// Open the capture for `target`; returns the client (if any), the mode and the Teams pid it follows.
fn connect(target: Target) -> (Option<Client>, CaptureMode, Option<u32>) {
    connect_with(
        target,
        if target == Target::Smart { teams_pid() } else { None },
        |pid| open_client(pid, true),
        || open_client(std::process::id(), false),
        |msg, e| tracing::warn!(error = %e, "{msg}"),
    )
}

pub struct TeamsLoopback {
    target: Target,
    stop: Arc<AtomicBool>,
    ctl: Option<Sender<(Target, Sender<CaptureMode>)>>,
    thread: Option<JoinHandle<()>>,
}

impl TeamsLoopback {
    pub fn new(target: Target) -> Self {
        Self { target, stop: Arc::new(AtomicBool::new(false)), ctl: None, thread: None }
    }
}

impl AudioSource for TeamsLoopback {
    fn start(&mut self, tx: Sender<AudioBlock>, mode_tx: Sender<CaptureMode>) -> anyhow::Result<CaptureMode> {
        let (first_tx, first_rx) = crossbeam_channel::bounded(1);
        let (ctl_tx, ctl_rx) = crossbeam_channel::unbounded::<(Target, Sender<CaptureMode>)>();
        // Set when `start` gave up waiting for the first connection: the thread then reports its first
        // mode as a change instead, so the real mode is never lost.
        let late = Arc::new(parking_lot::Mutex::new(false));
        let late_thread = late.clone();
        let stop = self.stop.clone();
        let mut target = self.target;
        let thread = std::thread::Builder::new().name("wren-teams-audio".into()).spawn(move || {
            // The clients below must be dropped before leaving the COM apartment.
            let _com = crate::watcher::uia::ComMta::join();
            let started = Instant::now();
            let (mut client, mut mode, mut pid) = connect(target);
            {
                let late = late_thread.lock();
                if *late {
                    let _ = mode_tx.send(mode);
                } else {
                    let _ = first_tx.send(mode);
                }
            }
            let mut emitted: u64 = 0; // samples
            let mut bytes: VecDeque<u8> = VecDeque::new();
            let mut last_check = Instant::now();
            let mut last_upgrade = Instant::now();
            while !stop.load(Ordering::SeqCst) {
                while let Ok((new_target, ack)) = ctl_rx.try_recv() {
                    target = new_target;
                    let t_pid = if target == Target::Smart { teams_pid() } else { None };
                    let (c, m, p) = switch_target_with(
                        target,
                        client.take(),
                        mode,
                        t_pid,
                        |id| open_client(id, true),
                        || open_client(std::process::id(), false),
                        |msg, e| tracing::warn!(error = %e, "{msg}"),
                    );
                    client = c;
                    pid = p;
                    last_check = Instant::now();
                    last_upgrade = Instant::now();
                    if m != mode {
                        mode = m;
                        let _ = mode_tx.send(m);
                    }
                    let _ = ack.send(mode);
                }
                match &client {
                    Some(c) => {
                        let _ = c.event.wait_for_event(TICK.as_millis() as u32);
                        if !read_queued(&c.capture, &mut bytes) {
                            // Device change, Teams quitting: reconnect now rather than at the next recheck.
                            tracing::warn!("Meeting audio capture stopped; reconnecting");
                            client = None;
                            pid = None;
                            last_check = Instant::now() - RECHECK;
                        }
                    }
                    None => std::thread::sleep(TICK),
                }
                let n = bytes.len() / 4;
                if n > 0 {
                    let mut samples = Vec::with_capacity(n);
                    for _ in 0..n {
                        let b = [bytes.pop_front().unwrap(), bytes.pop_front().unwrap(), bytes.pop_front().unwrap(), bytes.pop_front().unwrap()];
                        samples.push(f32::from_le_bytes(b));
                    }
                    // After a stall, silence first so this audio keeps its real time.
                    let real = started.elapsed().as_millis() as u64;
                    let block_ms = samples.len() as u64 * 1000 / RATE;
                    let have = emitted * 1000 / RATE;
                    if real > have + block_ms + PAD_AFTER_MS {
                        let missing = ((real - block_ms - have) * RATE / 1000) as usize;
                        emitted += missing as u64;
                        if tx.send(AudioBlock { samples: vec![0.0; missing], stream_pos_ms: have }).is_err() {
                            break;
                        }
                    }
                    let pos = emitted * 1000 / RATE;
                    emitted += samples.len() as u64;
                    if tx.send(AudioBlock { samples, stream_pos_ms: pos }).is_err() {
                        break;
                    }
                }
                // Keep up with real time when nothing (or too little) arrives.
                let real = started.elapsed().as_millis() as u64;
                let have = emitted * 1000 / RATE;
                if real > have + PAD_AFTER_MS {
                    let missing = ((real - have) * RATE / 1000) as usize;
                    let pos = have;
                    emitted += missing as u64;
                    if tx.send(AudioBlock { samples: vec![0.0; missing], stream_pos_ms: pos }).is_err() {
                        break;
                    }
                }
                if last_check.elapsed() >= RECHECK {
                    last_check = Instant::now();
                    let (now_pid, teams_active) = if target == Target::Smart {
                        let procs = process_list();
                        let p = teams_roots(&procs).into_iter().next();
                        let active = p.is_some() && mode == CaptureMode::AllSound && teams_playing_audio(&procs);
                        (p, active)
                    } else {
                        (None, false)
                    };
                    if mode == CaptureMode::AllSound && now_pid.is_none() {
                        pid = None;
                    }
                    let action = decide(&WinCheck {
                        target,
                        mode,
                        has_client: client.is_some(),
                        tracked_pid: pid,
                        now_pid,
                        teams_active,
                        upgrade_due: last_upgrade.elapsed() >= UPGRADE_RETRY,
                    });
                    match action {
                        WinAction::Keep => {}
                        WinAction::Reconnect => {
                            drop(client.take());
                            let (c, m, p) = connect_with(
                                target,
                                now_pid,
                                |id| open_client(id, true),
                                || open_client(std::process::id(), false),
                                |msg, e| tracing::warn!(error = %e, "{msg}"),
                            );
                            client = c;
                            pid = p;
                            if m != mode {
                                mode = m;
                                let _ = mode_tx.send(m);
                            }
                        }
                        WinAction::UpgradeToTeams(new_pid) => {
                            last_upgrade = Instant::now();
                            match open_client(new_pid, true) {
                                Ok(new_client) => {
                                    tracing::info!("Teams audio active; switching from all system audio to Teams");
                                    client = Some(new_client);
                                    pid = Some(new_pid);
                                    if mode != CaptureMode::TeamsOnly {
                                        mode = CaptureMode::TeamsOnly;
                                        let _ = mode_tx.send(mode);
                                    }
                                }
                                Err(e) => {
                                    tracing::debug!(error = %e, "Teams loopback upgrade failed; staying on all system audio");
                                    pid = Some(new_pid);
                                }
                            }
                        }
                    }
                }
            }
        })?;
        self.ctl = Some(ctl_tx);
        self.thread = Some(thread);
        let mode = match first_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(m) => m,
            Err(_) => {
                let mut late = late.lock();
                first_rx.try_recv().unwrap_or_else(|_| {
                    *late = true;
                    CaptureMode::MicOnly
                })
            }
        };
        Ok(mode)
    }

    fn set_audio_source(&mut self, source: MeetingAudioSource) -> Option<CaptureMode> {
        let target = Target::from(source);
        self.target = target;
        let tx = self.ctl.as_ref()?;
        let (ack_tx, ack_rx) = crossbeam_channel::bounded(1);
        tx.send((target, ack_tx)).ok()?;
        ack_rx.recv_timeout(SWITCH_WAIT).ok()
    }

    fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.ctl = None;
        if let Some(t) = self.thread.take() {
            // WASAPI process-loopback activation can, rarely, never complete (the wasapi crate waits on
            // it without a timeout). Never let that hang Stop or quitting: wait briefly, then leave it.
            let until = Instant::now() + STOP_JOIN;
            while !t.is_finished() && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
            if t.is_finished() {
                let _ = t.join();
            } else {
                tracing::warn!("Teams audio capture didn't stop in time; leaving it to finish on its own");
            }
        }
    }
}

impl Drop for TeamsLoopback {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone_wav(path: &std::path::Path, secs: f32) {
        let spec = hound::WavSpec { channels: 1, sample_rate: 44_100, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::create(path, spec).unwrap();
        for i in 0..(44_100.0 * secs) as usize {
            let v = (i as f32 * 2.0 * std::f32::consts::PI * 1_000.0 / 44_100.0).sin() * 0.3;
            w.write_sample((v * i16::MAX as f32) as i16).unwrap();
        }
        w.finalize().unwrap();
    }

    fn collect(rx: &crossbeam_channel::Receiver<AudioBlock>, for_ms: u64) -> Vec<f32> {
        let end = Instant::now() + Duration::from_millis(for_ms);
        let mut out = Vec::new();
        while Instant::now() < end {
            if let Ok(b) = rx.recv_timeout(Duration::from_millis(50)) {
                out.extend(b.samples);
            }
        }
        out
    }

    #[test]
    #[ignore = "live: plays a tone through the speakers"]
    fn live_default_loopback_hears_tone() {
        let wav = std::env::temp_dir().join(format!("wren-tone-{}.wav", uuid::Uuid::new_v4()));
        tone_wav(&wav, 2.5);
        let (tx, rx) = crossbeam_channel::unbounded();
        let (mtx, _mrx) = crossbeam_channel::unbounded();
        let mut src = TeamsLoopback::new(Target::AllSound);
        assert_eq!(src.start(tx, mtx).unwrap(), CaptureMode::AllSound);
        // A process outside our tree must play it (our own tree is excluded by design), so WMI starts it.
        let play = format!("powershell -NoProfile -Command (New-Object Media.SoundPlayer '{}').PlaySync()", wav.display());
        let status = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!("Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{{CommandLine=\"{play}\"}} | Out-Null"),
            ])
            .status()
            .unwrap();
        assert!(status.success());
        let samples = collect(&rx, 5_000);
        src.stop();
        let rms = (samples.iter().map(|x| x * x).sum::<f32>() / samples.len().max(1) as f32).sqrt();
        eprintln!("captured {} samples, rms {rms:.4}", samples.len());
        assert!(samples.len() as f32 >= 16_000.0 * 4.5, "wall-clock aligned stream");
        assert!(rms > 0.01, "heard the tone");
    }

    #[test]
    #[ignore = "live: needs Teams running"]
    fn live_teams_loopback_attaches_when_teams_running() {
        let (tx, rx) = crossbeam_channel::unbounded();
        let (mtx, _mrx) = crossbeam_channel::unbounded();
        let mut src = TeamsLoopback::new(Target::Smart);
        let mode = src.start(tx, mtx).unwrap();
        let samples = collect(&rx, 1_500);
        src.stop();
        eprintln!("mode {mode:?}, {} samples", samples.len());
        assert_eq!(mode, CaptureMode::TeamsOnly);
        assert!(samples.len() >= 16_000, "silence keeps the stream aligned");
    }

    #[test]
    fn smart_mode_captures_all_sound_when_teams_is_absent_and_only_drops_to_mic_if_all_sound_fails() {
        let mut teams_opened = 0;
        let (c, m, p) = connect_with(
            Target::Smart,
            None,
            |_| -> Result<&'static str, &'static str> {
                teams_opened += 1;
                Ok("teams")
            },
            || Ok("all"),
            |_, _| {},
        );
        assert_eq!((c, m, p, teams_opened), (Some("all"), CaptureMode::AllSound, None, 0));

        // Only falls back to MicOnly when AllSound itself fails.
        let (c, m, p) = connect_with(
            Target::Smart,
            None,
            |_| -> Result<&'static str, &'static str> { Ok("teams") },
            || Err("no loopback"),
            |_, _| {},
        );
        assert_eq!((c, m, p), (None, CaptureMode::MicOnly, None));
    }

    #[test]
    fn smart_mode_isolates_teams_when_running_and_falls_back_to_all_sound_on_error() {
        let (c, m, p) = connect_with(
            Target::Smart,
            Some(4242),
            |pid| -> Result<String, &'static str> { Ok(format!("teams:{pid}")) },
            || Ok("all".into()),
            |_, _| {},
        );
        assert_eq!((c.as_deref(), m, p), (Some("teams:4242"), CaptureMode::TeamsOnly, Some(4242)));

        let (c, m, p) = connect_with(
            Target::Smart,
            Some(4242),
            |_| -> Result<&'static str, &'static str> { Err("access denied") },
            || Ok("all"),
            |_, _| {},
        );
        assert_eq!((c, m, p), (Some("all"), CaptureMode::AllSound, Some(4242)));
    }

    #[test]
    fn all_sound_override_never_narrows_to_teams() {
        let mut teams_opened = 0;
        let (c, m, p) = connect_with(
            Target::AllSound,
            Some(4242),
            |_| -> Result<&'static str, &'static str> {
                teams_opened += 1;
                Ok("teams")
            },
            || Ok("all"),
            |_, _| {},
        );
        assert_eq!((c, m, p, teams_opened), (Some("all"), CaptureMode::AllSound, None, 0));

        // Even when Teams is running and actively playing audio, AllSound stays on AllSound.
        let check = WinCheck {
            target: Target::AllSound,
            mode: CaptureMode::AllSound,
            has_client: true,
            tracked_pid: None,
            now_pid: Some(4242),
            teams_active: true,
            upgrade_due: true,
        };
        assert_eq!(decide(&check), WinAction::Keep);
        // If AllSound capture is lost, it self-heals by reconnecting.
        assert_eq!(decide(&WinCheck { has_client: false, ..check }), WinAction::Reconnect);
    }

    #[test]
    fn smart_mode_upgrades_from_all_sound_only_when_teams_is_actively_playing() {
        let on_all_sound = WinCheck {
            target: Target::Smart,
            mode: CaptureMode::AllSound,
            has_client: true,
            tracked_pid: None,
            now_pid: Some(5000),
            teams_active: false,
            upgrade_due: true,
        };
        // Teams launched in background without playing audio: stay on AllSound so Zoom/Meet isn't muted.
        assert_eq!(decide(&on_all_sound), WinAction::Keep);
        // Teams starts playing audio: upgrade cleanly.
        assert_eq!(decide(&WinCheck { teams_active: true, ..on_all_sound }), WinAction::UpgradeToTeams(5000));
        // If that same PID already failed to open, wait for the retry cooldown.
        let retried = WinCheck { tracked_pid: Some(5000), teams_active: true, upgrade_due: false, ..on_all_sound };
        assert_eq!(decide(&retried), WinAction::Keep);
        assert_eq!(decide(&WinCheck { upgrade_due: true, ..retried }), WinAction::UpgradeToTeams(5000));
        // If Teams was in TeamsOnly and quits, reconnect (which transitions to AllSound).
        let teams_quit = WinCheck {
            target: Target::Smart,
            mode: CaptureMode::TeamsOnly,
            has_client: true,
            tracked_pid: Some(5000),
            now_pid: None,
            teams_active: false,
            upgrade_due: false,
        };
        assert_eq!(decide(&teams_quit), WinAction::Reconnect);
    }

    #[test]
    fn live_target_switch_keeps_all_sound_seamlessly_and_switches_teams_immediately() {
        // TeamsOnly -> AllSound override switches immediately.
        let (c, m, p) = switch_target_with(
            Target::AllSound,
            Some("teams-old"),
            CaptureMode::TeamsOnly,
            Some(4242),
            |_| -> Result<&'static str, &'static str> { Ok("teams-new") },
            || Ok("all-new"),
            |_, _| {},
        );
        assert_eq!((c, m, p), (Some("all-new"), CaptureMode::AllSound, None));

        // Smart (already AllSound because Teams absent) -> AllSound keeps the existing client seamlessly.
        let reopened = std::cell::Cell::new(0usize);
        let (c, m, p) = switch_target_with(
            Target::AllSound,
            Some("all-existing"),
            CaptureMode::AllSound,
            None,
            |_| -> Result<&'static str, &'static str> {
                reopened.set(reopened.get() + 1);
                Ok("teams")
            },
            || {
                reopened.set(reopened.get() + 1);
                Ok("all-new")
            },
            |_, _| {},
        );
        assert_eq!((c, m, p, reopened.get()), (Some("all-existing"), CaptureMode::AllSound, None, 0));

        // AllSound -> Smart with Teams running switches back to TeamsOnly immediately.
        let (c, m, p) = switch_target_with(
            Target::Smart,
            Some("all-existing"),
            CaptureMode::AllSound,
            Some(4242),
            |_| -> Result<&'static str, &'static str> { Ok("teams-new") },
            || Ok("all-new"),
            |_, _| {},
        );
        assert_eq!((c, m, p), (Some("teams-new"), CaptureMode::TeamsOnly, Some(4242)));

        // AllSound -> Smart without Teams keeps the existing AllSound client seamlessly.
        let reopened = std::cell::Cell::new(0usize);
        let (c, m, p) = switch_target_with(
            Target::Smart,
            Some("all-existing"),
            CaptureMode::AllSound,
            None,
            |_| -> Result<&'static str, &'static str> {
                reopened.set(reopened.get() + 1);
                Ok("teams")
            },
            || {
                reopened.set(reopened.get() + 1);
                Ok("all-new")
            },
            |_, _| {},
        );
        assert_eq!((c, m, p, reopened.get()), (Some("all-existing"), CaptureMode::AllSound, None, 0));
    }
}
