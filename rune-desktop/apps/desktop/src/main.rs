//! Open Interview (Rune) — native GPU-rendered Rust desktop application.
//!
//! Run interactively:
//!   cargo run -p open-interview-rune
//!
//! Render headless snapshots & element trees (for CI and coding-agent visual checks):
//!   open-interview-rune --scene studio --snap studio.png --tree studio.json
//!   open-interview-rune --scene hardware-l4 --snap hardware.png

#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
mod state;
mod views;
#[cfg(windows)]
mod windows_voice;

#[cfg(test)]
mod tests;

use rune::{App, AppSpec, Key, KeyEvent, Tx};
use state::{AppState, Screen};
use views::root_view;

const WINDOW_SIZE: (f32, f32) = (1160.0, 760.0);

fn on_key(s: &mut AppState, event: &KeyEvent, _tx: &mut Tx) -> bool {
    #[cfg(windows)]
    if matches!(event.key, Key::Escape) && s.session.session_active {
        s.toggle_session();
        return true;
    }
    if s.screen == Screen::Byok {
        match &event.key {
            Key::Backspace => {
                s.key_draft_input.pop();
                return true;
            }
            Key::Enter => {
                let prov = s.selected_provider;
                let draft = s.key_draft_input.clone();
                if !draft.trim().is_empty() {
                    if st_save_key(s, prov, &draft) {
                        s.key_draft_input.clear();
                    }
                    return true;
                }
            }
            Key::Text(ch)
                if !event.mods.ctrl && !event.mods.cmd && ch.chars().all(|c| !c.is_control()) =>
            {
                s.key_draft_input.push_str(ch);
                return true;
            }
            _ => {}
        }
    }

    match &event.key {
        Key::Text(t) if t == "1" => s.screen = Screen::Studio,
        Key::Text(t) if t == "2" => s.screen = Screen::Hardware,
        Key::Text(t) if t == "3" => s.screen = Screen::Installer,
        Key::Text(t) if t == "4" => s.screen = Screen::Byok,
        Key::Text(t) if t == "5" => s.screen = Screen::Monitor,
        Key::Text(t) if t == "6" => s.screen = Screen::Updates,
        _ => return false,
    }
    true
}

fn st_save_key(s: &mut AppState, prov: oi_vault::ProviderId, draft: &str) -> bool {
    match s.vault.set_api_key(prov, draft) {
        Ok(()) => {
            s.status_toast = format!("Encrypted key saved for {}.", prov.display_name());
            true
        }
        Err(e) => {
            s.status_toast = e;
            false
        }
    }
}

fn parse_cli_flag(args: &[String], flag: &str) -> Option<String> {
    let mut i = 0;
    while i < args.len() {
        if args[i] == flag {
            return args.get(i + 1).cloned();
        }
        if let Some(rest) = args[i].strip_prefix(&format!("{flag}=")) {
            return Some(rest.to_string());
        }
        i += 1;
    }
    None
}

fn maybe_handle_headless_cli() -> bool {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version" || a == "-V") {
        let ver = std::env::var("OPEN_INTERVIEW_RUNE_VERSION_LABEL")
            .unwrap_or_else(|_| state::APP_VERSION.to_string());
        println!(
            "open-interview-rune {ver} ({})",
            oi_updater::current_target_triple()
        );
        return true;
    }
    if let Some(feed_url) = parse_cli_flag(&args, "--self-update-from") {
        let current_ver = parse_cli_flag(&args, "--current-version")
            .unwrap_or_else(|| state::APP_VERSION.to_string());
        let channel = match parse_cli_flag(&args, "--channel")
            .unwrap_or_else(|| "stable".to_string())
            .to_ascii_lowercase()
            .as_str()
        {
            "beta" => oi_updater::ReleaseChannel::Beta,
            "nightly" => oi_updater::ReleaseChannel::Nightly,
            _ => oi_updater::ReleaseChannel::Stable,
        };
        let target_exe = match parse_cli_flag(&args, "--target-exe") {
            Some(p) => std::path::PathBuf::from(p),
            None => match std::env::current_exe() {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("Failed resolving current executable: {e}");
                    std::process::exit(2);
                }
            },
        };
        let staging_dir = parse_cli_flag(&args, "--staging-dir")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join("open-interview-rune-self-update"));

        match oi_updater::apply_update_from_feed(
            &feed_url,
            &current_ver,
            channel,
            &target_exe,
            &staging_dir,
            |_, _| {},
        ) {
            Ok(applied) => {
                println!(
                    "{{\"status\":\"updated\",\"version\":\"{}\",\"target\":\"{}\",\"sha256\":\"{}\",\"replaced_exe\":\"{}\",\"backup_exe\":\"{}\"}}",
                    applied.version,
                    applied.target,
                    applied.sha256,
                    applied.replaced_exe.display(),
                    applied.backup_exe.display(),
                );
            }
            Err(e) => {
                eprintln!("Self-update failed: {e}");
                std::process::exit(1);
            }
        }
        return true;
    }
    false
}

fn main() {
    #[cfg(windows)]
    if let Some(folder) = parse_cli_flag(&std::env::args().collect::<Vec<_>>(), "--voice-check") {
        if let Err(e) = windows_voice::check(std::path::Path::new(&folder)) {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }
    if maybe_handle_headless_cli() {
        return;
    }
    let spec = AppSpec::<AppState> {
        min_size: Some((960.0, 620.0)),
        on_key: Some(on_key),
        scenes: &[
            ("studio", |s| {
                s.screen = Screen::Studio;
                s.apply_demo_l4_hardware();
            }),
            ("studio-dark", |s| {
                s.screen = Screen::Studio;
                s.dark_mode = true;
                s.apply_demo_l4_hardware();
            }),
            ("hardware", |s| {
                s.screen = Screen::Hardware;
            }),
            ("hardware-l4", |s| {
                s.screen = Screen::Hardware;
                s.apply_demo_l4_hardware();
            }),
            ("installer", |s| {
                s.screen = Screen::Installer;
                s.apply_demo_l4_hardware();
            }),
            ("byok", |s| {
                s.screen = Screen::Byok;
            }),
            ("monitor", |s| {
                s.screen = Screen::Monitor;
                s.apply_demo_l4_hardware();
            }),
            ("updates", |s| {
                s.screen = Screen::Updates;
            }),
        ],
        ..AppSpec::new(
            "Open Interview",
            WINDOW_SIZE,
            || AppState::new(None),
            root_view,
        )
    };

    rune::set_app_id("org.openinterview.rune");
    let app = App::new(spec);
    let handle = app.handle();
    let ready_handle = handle.clone();
    app.init(move || AppState::new(Some(handle)))
        .on_ready(move |_| {
            let h = ready_handle.clone();
            h.update(|s, _| {
                s.spawn_gateway_poll();
            });
        })
        .run();
}
