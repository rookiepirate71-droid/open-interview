//! voice2voice (Rune) — native GPU-rendered Rust desktop application.
//!
//! Run interactively:
//!   cargo run -p voice2voice-rune
//!
//! Render headless snapshots & element trees (for CI and coding-agent visual checks):
//!   voice2voice-rune --scene studio --snap studio.png --tree studio.json
//!   voice2voice-rune --scene hardware-l4 --snap hardware.png

#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
mod account;
#[cfg(windows)]
mod agent;
mod library;
#[cfg(any(windows, test))]
mod live_selector;
mod opening;
mod orb;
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

fn on_key(s: &mut AppState, event: &KeyEvent, tx: &mut Tx) -> bool {
    if s.opening.is_some() {
        if matches!(event.key, Key::Escape | Key::Enter)
            || matches!(&event.key, Key::Text(t) if t == " ")
        {
            s.opening = None;
            tx.instant();
            return true;
        }
        if !event.mods.ctrl {
            return false;
        }
    }
    #[cfg(windows)]
    if matches!(event.key, Key::Escape) && s.session.session_active {
        s.toggle_session();
        return true;
    }
    if matches!(event.key, Key::Escape) && s.search.is_some() {
        s.search = None;
        return true;
    }
    if event.mods.ctrl {
        let shortcut = match &event.key {
            Key::Text(t) if t.len() == 1 => t.chars().next(),
            Key::Command(c) => Some(*c),
            _ => None,
        };
        if let Some(t) = shortcut {
            let dest = match t {
                '1' => Screen::Studio,
                '2' => Screen::Profiles,
                '3' => Screen::Models,
                ',' | '4' => Screen::Settings,
                _ => return false,
            };
            s.opening = None;
            s.navigate(dest);
            return true;
        }
    }
    false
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
        let ver = std::env::var("VOICE2VOICE_RUNE_VERSION_LABEL")
            .or_else(|_| std::env::var("OPEN_INTERVIEW_RUNE_VERSION_LABEL"))
            .unwrap_or_else(|_| state::APP_VERSION.to_string());
        println!(
            "voice2voice-rune {ver} ({})",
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
            .unwrap_or_else(|| std::env::temp_dir().join("voice2voice-rune-self-update"));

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

fn main() -> std::io::Result<std::process::ExitCode> {
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref() == Some("--agent") {
        return agent::run(std::env::args().skip(2).collect());
    }
    launch()?;
    Ok(std::process::ExitCode::SUCCESS)
}

fn launch() -> std::io::Result<()> {
    #[cfg(windows)]
    if let Some(folder) = parse_cli_flag(&std::env::args().collect::<Vec<_>>(), "--voice-check") {
        if let Err(e) = windows_voice::check(std::path::Path::new(&folder)) {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return Ok(());
    }
    if std::env::args().any(|arg| arg == "--tls-check") {
        match library::handshake() {
            Ok(v) => println!("{v}"),
            Err(e) => {
                eprintln!("{e}");
                std::process::exit(1)
            }
        }
        return Ok(());
    }
    if maybe_handle_headless_cli() {
        return Ok(());
    }
    let spec = AppSpec::<AppState> {
        min_size: Some((960.0, 620.0)),
        on_key: Some(on_key),
        poll: Some(opening::poll),
        scenes: &[
            ("profiles", |s| s.navigate(Screen::Profiles)),
            ("settings", |s| s.navigate(Screen::Settings)),
            ("models", |s| s.navigate(Screen::Models)),
            ("privacy", |s| s.navigate(Screen::Privacy)),
            ("terms", |s| s.navigate(Screen::Terms)),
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
            "voice2voice / Rune",
            WINDOW_SIZE,
            || AppState::new(None),
            root_view,
        )
    };

    rune::set_app_id("org.voice2voice.rune");
    let app = App::new(spec);
    if rune::is_headless() || std::env::args().any(|arg| arg == "--script") {
        return AppState::isolated(|state| {
            app.init(move || state)
                .try_run()
                .map_err(std::io::Error::other)
        });
    }
    let handle = app.handle();
    let ready_handle = handle.clone();
    app.init(move || AppState::new(Some(handle)))
        .on_ready(move |_| {
            let h = ready_handle.clone();
            h.update(|s, _| {
                s.spawn_gateway_poll();
                if s.auto_check_updates {
                    s.spawn_update_check();
                }
            });
        })
        .run();
    Ok(())
}
