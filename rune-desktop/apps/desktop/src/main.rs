//! Open Interview (Rune) — native GPU-rendered Rust desktop application.
//!
//! Run interactively:
//!   cargo run -p open-interview-rune
//!
//! Render headless snapshots & element trees (for CI and coding-agent visual checks):
//!   open-interview-rune --scene studio --snap studio.png --tree studio.json
//!   open-interview-rune --scene hardware-l4 --snap hardware.png

mod state;
mod views;

#[cfg(test)]
mod tests;

use rune::{App, AppSpec, Key, KeyEvent, Tx};
use state::{AppState, Screen};
use views::root_view;

const WINDOW_SIZE: (f32, f32) = (1160.0, 760.0);

fn on_key(s: &mut AppState, event: &KeyEvent, _tx: &mut Tx) -> bool {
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
            s.status_toast = format!("Encrypted key saved for {} (0600).", prov.display_name());
            true
        }
        Err(e) => {
            s.status_toast = e;
            false
        }
    }
}

fn main() {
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
