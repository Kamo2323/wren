//! Does the microphone lose audio? Opens the mic through Wren's own `open_mono_input` and counts
//! xruns ("A buffer underrun or overrun occurred"), gaps between blocks and the audio missing in them.
//!
//!   cargo run --release --example mic_probe                       # 60 s, quiet
//!   cargo run --release --example mic_probe -- --seconds 120 --load 16
//!   cargo run --release --example mic_probe -- --streams 2        # two streams at once, like a meeting plus dictation
//!   cargo run --release --example mic_probe -- --device "Microphone (USB)"
//!
//! `--load N` keeps N threads busy at normal priority for the whole run. Nothing is recorded or saved:
//! the probe only counts samples. Gaps are printed as they happen. The last line is one JSON object.
//!
//! Three independent checks:
//! - gaps: each block's capture time (from WASAPI or Core Audio) against where the previous block ended.
//! - wall clock: the audio delivered against the time the stream ran. A shortfall bigger than clock drift
//!   (about 0.01 %) is lost audio even if the timestamps hid it.
//! - silence inserted: runs of exact digital zero at least 1 ms long. A live microphone always has some
//!   noise, so a run like that is audio the system replaced with silence while keeping the timeline.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use wren_lib::audio::{MicHealth, open_mono_input};

struct Args {
    seconds: u64,
    load: usize,
    streams: usize,
    device: Option<String>,
}

fn parse_args() -> Args {
    let mut a = Args { seconds: 60, load: 0, streams: 1, device: None };
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        let mut value = || it.next().unwrap_or_else(|| panic!("{arg} needs a value"));
        match arg.as_str() {
            "--seconds" => a.seconds = value().parse().expect("--seconds takes a number"),
            "--load" => a.load = value().parse().expect("--load takes a number"),
            "--streams" => a.streams = value().parse::<usize>().expect("--streams takes a number").max(1),
            "--device" => a.device = Some(value()),
            other => panic!("unknown argument {other}"),
        }
    }
    a
}

/// Runs of exact zero samples, at least 1 ms long: (start sample, length).
#[derive(Default)]
struct Zeros {
    run_start: u64,
    run_len: u64,
    zero_samples: u64,
    min_len: u64,
    runs: Vec<(u64, u64)>,
}

impl Zeros {
    fn push(&mut self, at: u64, mono: &[f32]) {
        for (i, &s) in mono.iter().enumerate() {
            if s == 0.0 {
                if self.run_len == 0 {
                    self.run_start = at + i as u64;
                }
                self.run_len += 1;
                self.zero_samples += 1;
            } else {
                self.end_run();
            }
        }
    }

    fn end_run(&mut self) {
        if self.run_len > 0 && self.run_len >= self.min_len.max(1) {
            self.runs.push((self.run_start, self.run_len));
        }
        self.run_len = 0;
    }

    fn finish(&mut self, rate: u32) {
        self.end_run();
        // Blocks that arrived before `min_len` was set were judged against 1 sample.
        self.runs.retain(|r| r.1 >= rate as u64 / 1000);
    }
}

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("wren_lib::audio=debug")),
        )
        .init();
    let args = parse_args();

    let stop = Arc::new(AtomicBool::new(false));
    let spinners: Vec<_> = (0..args.load)
        .map(|_| {
            let stop = stop.clone();
            std::thread::spawn(move || {
                let mut x: u64 = 1;
                while !stop.load(Ordering::Relaxed) {
                    x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                    std::hint::black_box(x);
                }
            })
        })
        .collect();

    let mut streams = Vec::new();
    for i in 0..args.streams {
        let samples = Arc::new(AtomicU64::new(0));
        let first_block = Arc::new(parking_lot::Mutex::new(None::<Instant>));
        let zeros = Arc::new(parking_lot::Mutex::new(Zeros::default()));
        let cb = {
            let samples = samples.clone();
            let first_block = first_block.clone();
            let zeros = zeros.clone();
            Arc::new(move |mono: Vec<f32>| {
                first_block.lock().get_or_insert_with(Instant::now);
                let at = samples.fetch_add(mono.len() as u64, Ordering::Relaxed);
                zeros.lock().push(at, &mono);
            })
        };
        let (rate, stream) = open_mono_input(args.device.as_deref(), cb).expect("cannot open the microphone");
        zeros.lock().min_len = rate as u64 / 1000;
        println!("stream {i}: {rate} Hz");
        streams.push((rate, stream, samples, first_block, zeros));
    }

    let until = Instant::now() + Duration::from_secs(args.seconds);
    while Instant::now() < until {
        std::thread::sleep(Duration::from_secs(5));
        for (i, (rate, stream, _, _, _)) in streams.iter().enumerate() {
            let h = stream.health();
            println!(
                "stream {i}: {} s delivered, xruns {}, gaps {}, lost {} ms",
                h.frames / *rate as u64,
                h.xruns,
                h.gaps,
                h.lost_ms(*rate)
            );
        }
    }

    let mut reports = Vec::new();
    for (rate, stream, samples, first_block, zeros) in &streams {
        let h: MicHealth = stream.health();
        let ran_ms = first_block.lock().map(|t| t.elapsed().as_millis() as i64).unwrap_or(0);
        let total = samples.load(Ordering::Relaxed);
        let delivered_ms = (total * 1000 / *rate as u64) as i64;
        let mut z = zeros.lock();
        z.finish(*rate);
        reports.push(serde_json::json!({
            "rate": rate,
            "seconds": args.seconds,
            "load_threads": args.load,
            "streams": args.streams,
            "blocks": h.blocks,
            "xruns": h.xruns,
            "gaps": h.gaps,
            "gaps_after_xrun": h.gaps_after_xrun,
            "lost_ms": h.lost_ms(*rate),
            "max_gap_us": h.max_gap_us,
            "wall_ms": ran_ms,
            "delivered_ms": delivered_ms,
            "wall_minus_delivered_ms": ran_ms - delivered_ms,
            "zero_runs_over_1ms": z.runs.len(),
            "zero_run_ms": z.runs.iter().map(|r| r.1 * 1000 / *rate as u64).collect::<Vec<_>>(),
            "zero_run_at_s": z.runs.iter().map(|r| r.0 as f64 / *rate as f64).collect::<Vec<_>>(),
            "zero_sample_share": z.zero_samples as f64 / total.max(1) as f64,
        }));
    }
    stop.store(true, Ordering::Relaxed);
    for s in spinners {
        let _ = s.join();
    }
    drop(streams);
    println!("{}", serde_json::Value::Array(reports));
}
