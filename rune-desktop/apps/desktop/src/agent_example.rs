//! Console-only Cargo example. Reuse the desktop views and speech events without a window.
#![allow(
    dead_code,
    reason = "The example shares desktop modules but never starts background services."
)]

#[cfg(windows)]
mod account;
#[cfg(windows)]
mod library;
#[cfg(windows)]
mod live_selector;
#[cfg(windows)]
mod opening;
#[cfg(windows)]
mod orb;
#[cfg(windows)]
mod state;
#[cfg(windows)]
mod views;
#[cfg(windows)]
mod windows_voice;

#[cfg(not(windows))]
fn main() {
    eprintln!("oi-agent requires the Windows desktop speech adapter.");
    std::process::exit(2)
}

#[cfg(windows)]
const WINDOW_SIZE: (f32, f32) = (1160.0, 760.0);

#[cfg(windows)]
mod agent;

#[cfg(windows)]
fn main() -> std::io::Result<std::process::ExitCode> {
    agent::run(std::env::args().skip(1).collect())
}
