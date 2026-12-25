//! Headless Rune::Runtime UI interaction and end-to-end invariant tests.

use crate::state::{AppState, Screen};
use crate::views::root_view;
use oi_updater::ReleaseChannel;
use oi_vault::ProviderId;
use oi_voice_core::VoiceMode;
use rune::{Env, Runtime};
use std::path::PathBuf;

fn test_state(name: &str) -> AppState {
    let base = std::env::temp_dir().join(format!("oi_rune_ui_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let vault_path: PathBuf = base.join("vault.json");
    let models_dir: PathBuf = base.join("models");
    AppState::with_vault_path(None, vault_path, models_dir)
}

fn test_runtime(name: &str) -> Runtime<AppState> {
    let state = test_state(name);
    let mut rt = Runtime::new(state, root_view, (1160.0, 760.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}

fn click(rt: &mut Runtime<AppState>, key: &str) {
    let (x, y) = rt
        .find(key)
        .unwrap_or_else(|| panic!("missing UI element key: {key}"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
}

#[test]
#[cfg(windows)]
fn statistics_are_only_offered_for_completed_practice_and_reset_with_the_session() {
    for (completed, size) in [
        (false, (1160.0, 760.0)),
        (true, (1160.0, 760.0)),
        (true, (960.0, 620.0)),
    ] {
        let mut state = test_state("statistics");
        state.practice.answers = vec!["one".into(), "two".into()];
        if completed {
            state.practice.completed = Some((1_800_000_000_000, 42));
            state.practice.status = "Complete: Try a shorter answer.".into();
        }
        let mut rt = Runtime::new(state, root_view, size, Env::new(false, 1.0));
        rt.frame(0.0);
        assert_eq!(rt.find("sync-statistics").is_some(), completed);
        if let Some((x, y)) = rt.find("sync-statistics") {
            assert!(x < size.0 && x > 0.0);
            assert!(y < size.1 && y > 0.0);
        }
        click(&mut rt, "clear-transcript");
        assert!(rt.find("sync-statistics").is_none());
        assert!(rt.state.practice.completed.is_none());
    }
}

#[test]
fn navigates_both_menu_levels_and_toggles_theme() {
    let mut rt = test_runtime("nav");
    assert_eq!(rt.state.screen, Screen::Studio);

    for screen in Screen::ALL {
        if screen == Screen::Settings {
            click(&mut rt, "open-settings");
        }
        click(&mut rt, screen.key());
        assert_eq!(rt.state.screen, screen);
    }

    assert!(!rt.state.dark_mode);
    click(&mut rt, "toggle-theme");
    assert!(rt.state.dark_mode);
    click(&mut rt, "toggle-theme");
    assert!(!rt.state.dark_mode);
}

#[test]
fn voice_studio_enforces_mode_lock_and_keeps_unverified_scoring_disabled() {
    let mut rt = test_runtime("studio");
    assert_eq!(rt.state.session.mode, VoiceMode::Interview);
    assert!(
        rt.state
            .session
            .verification
            .can_score_final_answer()
            .is_err()
    );

    click(&mut rt, "toggle-session");
    assert!(rt.state.session.session_active);

    // Attempting to switch mode while session is locked must be refused and logged.
    click(&mut rt, "mode-free_conversation");
    assert_eq!(rt.state.session.mode, VoiceMode::Interview);
    assert_eq!(rt.state.session.refusal_events.len(), 1);

    // Ending session releases lock so Study Mode can be selected.
    click(&mut rt, "toggle-session");
    assert!(!rt.state.session.session_active);
    click(&mut rt, "mode-study");
    assert_eq!(rt.state.session.mode, VoiceMode::Study);
}

#[test]
fn byok_screen_fails_closed_until_explicit_cloud_consent_toggled() {
    let mut rt = test_runtime("byok");
    click(&mut rt, "open-settings");
    click(&mut rt, "nav-byok");
    assert!(!rt.state.vault.state().cloud_audio_consent);

    rt.state
        .vault
        .set_api_key(ProviderId::OpenAiRealtime, "sk-test-rune-ui-999999")
        .unwrap();
    rt.frame(0.0);

    // Without consent, OpenAI Realtime must be denied.
    assert!(matches!(
        rt.state
            .vault
            .authorize_call(ProviderId::OpenAiRealtime, 0.05),
        oi_vault::AuthorizationDecision::Denied(_)
    ));

    click(&mut rt, "toggle-cloud-consent");
    assert!(rt.state.vault.state().cloud_audio_consent);
    assert!(matches!(
        rt.state
            .vault
            .authorize_call(ProviderId::OpenAiRealtime, 0.05),
        oi_vault::AuthorizationDecision::Allowed {
            redact_prompts: true,
            uses_cloud: true
        }
    ));
}

#[test]
fn hardware_preview_and_updater_channel_controls_work() {
    let mut rt = test_runtime("hw_upd");
    click(&mut rt, "open-settings");
    click(&mut rt, "nav-hardware");
    click(&mut rt, "simulate-l4");
    assert!(rt.state.recommendation.supports_local_full_duplex);
    assert_eq!(
        rt.state
            .recommendation
            .admission
            .max_concurrent_duplex_streams,
        2
    );

    click(&mut rt, "nav-updates");
    assert_eq!(rt.state.release_channel, ReleaseChannel::Stable);
    click(&mut rt, "chan-beta");
    assert_eq!(rt.state.release_channel, ReleaseChannel::Beta);
    click(&mut rt, "toggle-auto-updates");
    assert!(rt.state.auto_check_updates);
}

#[test]
fn local_profiles_isolate_sessions_and_restore_choices() {
    let mut rt = test_runtime("profile");
    click(&mut rt, "nav-profiles");
    click(&mut rt, "new-profile");
    rt.state.account.name = rune::TextEdit::new("Rin");
    rt.state.account.goal = rune::TextEdit::new("Shorter answers");
    click(&mut rt, "save-profile");
    assert_eq!(rt.state.account.profile().name, "Rin");
    click(&mut rt, "tint-3");
    click(&mut rt, "open-settings");
    click(&mut rt, "speed-2");
    click(&mut rt, "nav-studio");
    click(&mut rt, "mode-language");
    let path = std::env::temp_dir().join(format!(
        "oi_rune_ui_profile_{}/vault.json",
        std::process::id()
    ));
    let loaded = crate::account::Account::load(&path);
    assert_eq!(loaded.profile().mode, VoiceMode::Language);
    assert_eq!((loaded.profile().tint, loaded.profile().rate), (3, 2));
    #[cfg(windows)]
    rt.state.practice.answers.push("Private".into());
    click(&mut rt, "nav-profiles");
    click(&mut rt, "profile-0");
    assert_eq!(rt.state.session.mode, VoiceMode::Interview);
    #[cfg(windows)]
    assert!(rt.state.practice.answers.is_empty());
    click(&mut rt, "profile-1");
    click(&mut rt, "delete-profile");
    assert_eq!(rt.state.account.saved.profiles.len(), 2);
    click(&mut rt, "delete-profile");
    assert_eq!(crate::account::Account::load(&path).saved.profiles.len(), 1);
}

#[test]
fn endpoint_validation_and_preferences() {
    let mut rt = test_runtime("endpoint");
    click(&mut rt, "nav-models");
    rt.state.account.port = rune::TextEdit::new("0@other.com");
    click(&mut rt, "test-model");
    assert_eq!(rt.state.account.saved.port, 11434);
    rt.state.account.port = rune::TextEdit::new("12345");
    click(&mut rt, "test-model");
    assert_eq!(rt.state.account.saved.port, 12345);
    click(&mut rt, "open-settings");
    click(&mut rt, "still");
    assert!(rt.state.account.saved.still);
}

#[cfg(windows)]
#[test]
fn avatar_changes_with_energy_and_respects_reduced_motion() {
    let mut quiet = crate::orb::Orb::default();
    let mut loud = crate::orb::Orb::default();
    quiet.sample(0, false, false);
    loud.sample(90, false, false);
    assert_ne!(quiet.pixels.rgba(), loud.pixels.rgba());
    let last = loud.pixels.rgba();
    loud.sample(20, true, true);
    assert_eq!(last, loud.pixels.rgba());
    loud.sample(20, true, false);
    assert_ne!(last, loud.pixels.rgba());
    loud.reset();
    assert_eq!(loud.level, 0.);
}

#[test]
fn pins_search_and_library_confirmation() {
    let mut rt = test_runtime("pins");
    click(&mut rt, "pin-mode");
    assert!(
        !rt.state
            .account
            .profile()
            .pins
            .contains(&VoiceMode::Interview)
    );
    click(&mut rt, "search-modes");
    click(&mut rt, "mode-filter");
    rt.key(rune::KeyEvent::from(rune::Key::Text("study".into())));
    for _ in 0..45 {
        rt.frame(1. / 60.);
    }
    assert_eq!(rt.state.search.as_ref().unwrap().text, "study");
    assert!(rt.find("mode-interview").is_none());
    click(&mut rt, "mode-study");
    assert_eq!(rt.state.session.mode, VoiceMode::Study);
    click(&mut rt, "nav-models");
    click(&mut rt, "pull-custom");
    assert!(rt.state.library.confirm.is_some());
    click(&mut rt, "cancel-model");
    assert!(rt.state.library.confirm.is_none());
    click(&mut rt, "model-keys");
    rt.state.selected_provider = ProviderId::OpenAiRealtime;
    rt.state.check_api();
    assert!(rt.state.library.api.contains("blocked"));
}

#[test]
fn sidebar_can_be_hidden_and_reopened_without_losing_mode() {
    let mut rt = test_runtime("collapse");
    click(&mut rt, "mode-language");
    click(&mut rt, "toggle-sidebar");
    assert!(rt.state.compact);
    assert!(rt.find("sidebar").is_none());
    click(&mut rt, "toggle-sidebar");
    assert!(rt.find("sidebar").is_some());
    assert_eq!(rt.state.session.mode, VoiceMode::Language);

    rt.on_key = Some(crate::on_key);
    let mut shortcut = rune::KeyEvent::from(rune::Key::Command('2'));
    shortcut.mods.ctrl = true;
    rt.key(shortcut);
    rt.frame(0.);
    assert_eq!(rt.state.screen, Screen::Profiles);
    click(&mut rt, "search-modes");
    rt.key(rune::KeyEvent::from(rune::Key::Escape));
    rt.frame(0.);
    assert!(rt.state.search.is_none());
}

#[test]
fn opening_dismisses_without_starting_a_session() {
    for way in ["click", "keyboard", "timer", "reduce"] {
        let mut state = test_state(way);
        state.account.saved.still = way == "reduce";
        state.opening = Some(crate::opening::Opening::new());
        let mut rt = Runtime::new(state, root_view, (1160., 760.), Env::new(false, 1.));
        rt.on_key = Some(crate::on_key);
        rt.poll = Some(crate::opening::poll);
        rt.frame(0.);
        if way != "reduce" {
            assert!(rt.find("opening").is_some());
        }
        match way {
            "click" => click(&mut rt, "toggle-session"),
            "keyboard" => {
                rt.key(rune::KeyEvent::from(rune::Key::Escape));
            }
            "timer" => {
                for _ in 0..210 {
                    rt.frame(1. / 60.);
                }
            }
            _ => {}
        }
        rt.frame(0.);
        assert!(rt.state.opening.is_none(), "dismiss by {way}");
        assert!(rt.find("opening").is_none());
        assert!(!rt.state.session.session_active);
    }
}
