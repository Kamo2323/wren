//! `cargo run --example hotkey_probe` runs on Windows only: it calls the Windows API. The tool and how to use
//! it are in `windows_only.rs`. On the Mac this stub lets plain `cargo test` build every example.

#[cfg(windows)]
mod windows_only;

#[cfg(windows)]
fn main() {
    windows_only::main()
}

#[cfg(not(windows))]
fn main() {
    eprintln!("hotkey_probe runs on Windows only.");
    std::process::exit(2);
}
