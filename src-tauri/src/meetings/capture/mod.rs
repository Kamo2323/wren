//! Audio capture for meetings (spec §5.1, plan Tasks 5–7): the microphone ("Me") and call audio
//! ("Them"), each delivered as 16 kHz mono blocks stamped with a wall-clock-aligned stream position.

use crate::meetings::CaptureMode;
use crate::settings::MeetingAudioSource;
use crossbeam_channel::Sender;

#[cfg(target_os = "macos")]
pub mod mac_tap;
pub mod mic;
pub mod wav;
#[cfg(windows)]
pub mod win_loopback;

/// 16 kHz mono samples starting at `stream_pos_ms` (ms since the source started, wall-clock aligned:
/// gaps where nothing played are filled with silence so both streams line up).
#[derive(Debug, Clone, PartialEq)]
pub struct AudioBlock {
    pub samples: Vec<f32>,
    pub stream_pos_ms: u64,
}

/// A capture source. `start` returns how it is capturing; changes later (Teams appearing, restarting
/// or failing, or the user switching the Meeting audio source) are reported through `mode_tx`.
pub trait AudioSource: Send {
    fn start(&mut self, tx: Sender<AudioBlock>, mode_tx: Sender<CaptureMode>) -> anyhow::Result<CaptureMode>;
    fn stop(&mut self);
    /// Switch the desired Meeting audio source while capturing. Sources that support live switching
    /// reconnect immediately, report any mode change via `mode_tx`, and return the resulting mode.
    fn set_audio_source(&mut self, _source: MeetingAudioSource) -> Option<CaptureMode> {
        None
    }
}

/// A source that only emits silence (keeps the timeline aligned where no capture exists).
#[derive(Default)]
pub struct Silence {
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl AudioSource for Silence {
    fn start(&mut self, tx: Sender<AudioBlock>, _mode: Sender<CaptureMode>) -> anyhow::Result<CaptureMode> {
        let stop = self.stop.clone();
        std::thread::Builder::new().name("wren-silence".into()).spawn(move || {
            let t0 = std::time::Instant::now();
            let mut emitted: u64 = 0;
            while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(100));
                let due = t0.elapsed().as_millis() as u64 * 16;
                if due > emitted {
                    let pos = emitted / 16;
                    let n = (due - emitted) as usize;
                    emitted = due;
                    if tx.send(AudioBlock { samples: vec![0.0; n], stream_pos_ms: pos }).is_err() {
                        break;
                    }
                }
            }
        })?;
        Ok(CaptureMode::MicOnly)
    }
    fn stop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

/// Pick the root Teams processes from `(pid, parent_pid, exe name)`: `ms-teams.exe` processes whose
/// parent isn't another Teams process. Capturing a root with its process tree covers its helpers.
pub fn teams_roots(procs: &[(u32, u32, String)]) -> Vec<u32> {
    let is_teams = |name: &str| name.eq_ignore_ascii_case("ms-teams.exe");
    let teams: Vec<u32> = procs.iter().filter(|p| is_teams(&p.2)).map(|p| p.0).collect();
    let mut roots: Vec<u32> = procs
        .iter()
        .filter(|p| is_teams(&p.2) && !teams.contains(&p.1))
        .map(|p| p.0)
        .collect();
    roots.sort_unstable();
    roots
}

/// Every PID in a Teams process tree (`ms-teams.exe` and all descendants such as WebView2 helpers).
/// Sorted, unique.
pub fn teams_tree_pids(procs: &[(u32, u32, String)]) -> Vec<u32> {
    let mut tree: Vec<u32> = procs
        .iter()
        .filter(|p| p.2.eq_ignore_ascii_case("ms-teams.exe"))
        .map(|p| p.0)
        .collect();
    loop {
        let before = tree.len();
        for &(pid, ppid, _) in procs {
            if ppid != 0 && tree.contains(&ppid) && !tree.contains(&pid) {
                tree.push(pid);
            }
        }
        if tree.len() == before {
            break;
        }
    }
    tree.sort_unstable();
    tree.dedup();
    tree
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(pid: u32, ppid: u32, name: &str) -> (u32, u32, String) {
        (pid, ppid, name.to_string())
    }

    #[test]
    fn teams_roots_skips_children_and_other_apps() {
        let procs = [
            p(25768, 9260, "ms-teams.exe"),
            p(15796, 25768, "ms-teams.exe"),
            p(26720, 25768, "msedgewebview2.exe"),
            p(500, 4, "chrome.exe"),
        ];
        assert_eq!(teams_roots(&procs), vec![25768]);
    }

    #[test]
    fn teams_roots_empty_when_teams_closed() {
        assert!(teams_roots(&[p(500, 4, "chrome.exe")]).is_empty());
    }

    #[test]
    fn teams_roots_case_insensitive() {
        assert_eq!(teams_roots(&[p(7, 1, "MS-Teams.EXE")]), vec![7]);
    }

    #[test]
    fn teams_tree_pids_includes_descendants_and_skips_unrelated() {
        let procs = [
            p(25768, 9260, "ms-teams.exe"),
            p(15796, 25768, "ms-teams.exe"),
            p(26720, 25768, "msedgewebview2.exe"),
            p(30001, 26720, "msedgewebview2.exe"),
            p(500, 4, "chrome.exe"),
            p(600, 500, "chrome.exe"),
        ];
        assert_eq!(teams_tree_pids(&procs), vec![15796, 25768, 26720, 30001]);
        assert!(teams_tree_pids(&[p(500, 4, "chrome.exe")]).is_empty());
    }
}
