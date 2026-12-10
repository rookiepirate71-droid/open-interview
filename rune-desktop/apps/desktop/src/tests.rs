//! Headless Rune::Runtime UI interaction and end-to-end invariant tests.

use crate::state::{AppState, Screen};
use crate::views::root_view;
use oi_updater::ReleaseChannel;
use oi_vault::ProviderId;
use oi_voice_core::VoiceMode;
use rune::{Env, Runtime};
use std::path::PathBuf;

fn test_runtime(name: &str) -> Runtime<AppState> {
    let base = std::env::temp_dir().join(format!("oi_rune_ui_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let vault_path: PathBuf = base.join("vault.json");
    let models_dir: PathBuf = base.join("models");
    let state = AppState::with_vault_path(None, vault_path, models_dir);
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
fn navigates_all_six_screens_and_toggles_theme() {
    let mut rt = test_runtime("nav");
    assert_eq!(rt.state.screen, Screen::Studio);

    for screen in Screen::ALL {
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
    assert!(!rt.state.auto_check_updates);
}
