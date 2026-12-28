//! Screens 04–06: BYOK Provider Vault, Live Telemetry & Verification Monitor, and Auto-Updater.

use crate::state::{APP_VERSION, AppState};
use crate::views::{action_button, kv_row, panel, stat_card};
use oi_theme::{OiPalette, typo};
use oi_updater::{ReleaseChannel, UpdaterState, current_target_triple};
use oi_vault::{AuthorizationDecision, ProviderId};
use rune::tok::motion;
use rune::{El, col, row, text};
use rune_kit::{Badge, BadgeVariant, Kit};

/// 04 / BYOK Provider Vault, Consent Gate & Cloud PII Redaction
pub fn byok_view(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let vs = s.vault.state();

    let consent_btn = action_button(
        "toggle-cloud-consent",
        if vs.cloud_audio_consent {
            "Revoke cloud access"
        } else {
            "Allow cloud providers"
        },
        !vs.cloud_audio_consent,
        p,
        hair,
        |st| st.toggle_cloud_consent(),
    );
    let redact_btn = action_button(
        "toggle-cloud-redaction",
        if vs.redact_cloud_prompts {
            "Redaction on"
        } else {
            "Redaction off"
        },
        false,
        p,
        hair,
        |st| st.toggle_prompt_redaction(),
    );
    let budget_minus = action_button("budget-minus", "-$1", false, p, hair, |st| {
        st.adjust_daily_budget(-1.0)
    });
    let budget_plus = action_button("budget-plus", "+$1", false, p, hair, |st| {
        st.adjust_daily_budget(1.0)
    });

    let policy_body = col()
        .gap(10.0)
        .child(
            col()
                .w_full()
                .gap(8.0)
                .child(text("Provider access").font(typo::BODY_STRONG).color(p.ink))
                .child(
                    text("These permissions are shared by all profiles. Windows Speech does not use cloud providers.")
                        .font(typo::CAPTION)
                        .color(p.ink_muted)
                        .wrap()
                        .w_full(),
                )
                .child(row().gap(8.0).child(consent_btn).child(redact_btn)),
        )
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(
                    text(format!(
                        "Daily limit ${:.2}  /  Used ${:.2}  /  Stop after {} failures",
                        vs.daily_budget_usd, vs.spent_today_usd, vs.circuit_breaker_threshold
                    ))
                    .font(typo::BODY)
                    .color(p.ink),
                )
                .child(row().gap(6.0).child(budget_minus).child(budget_plus)),
        )
        .child(
            col()
                .w_full()
                .padding(10.0)
                .fill(p.card_alt)
                .border(hair, p.rule)
                .radius(12.0)
                .gap(4.0)
                .child(text("Redaction example").font(typo::MICRO).color(p.accent))
                .child(text(s.redaction_demo_output.clone()).font(typo::MONO).color(p.ink).wrap().w_full()),
        );

    let mut provider_list = col().key("byok-providers").w_full().gap(8.0);
    for provider in ProviderId::ALL {
        let is_active = vs.active_provider == provider;
        let is_selected = s.selected_provider == provider;
        let auth = s.vault.authorize_call(provider, 0.05);
        let (auth_text, auth_variant) = match auth {
            AuthorizationDecision::Allowed {
                uses_cloud: false, ..
            } => ("LOCAL READY".to_string(), BadgeVariant::Success),
            AuthorizationDecision::Allowed {
                uses_cloud: true, ..
            } => ("CLOUD AUTHORIZED".to_string(), BadgeVariant::Accent),
            AuthorizationDecision::Denied(_) => {
                ("BLOCKED (FAIL-CLOSED)".to_string(), BadgeVariant::Warning)
            }
        };
        let key_status = s.vault.masked_key_status(provider);

        let prov_row = row()
            .key(format!("provider-{provider:?}"))
            .role("button")
            .label(provider.display_name())
            .focusable(true)
            .w_full()
            .padding(12.0)
            .justify_between()
            .center_y()
            .radius(12.0)
            .fill(if is_selected {
                p.accent_soft
            } else {
                p.card_alt
            })
            .border(
                if is_selected { 1.5 } else { hair },
                if is_selected { p.accent } else { p.rule },
            )
            .hover(p.hover)
            .motion(motion::SNAPPY)
            .on_press(move |st: &mut AppState| {
                st.key_draft_input = rune::TextEdit::new("");
                let old = st.selected_provider;
                st.vault.state_mut().active_provider = provider;
                if let Err(e) = st.vault.save() {
                    st.vault.state_mut().active_provider = old;
                    st.status_toast = e;
                    return;
                }
                st.library.api.clear();
                st.selected_provider = provider;
                st.status_toast = format!("Active provider set to {}", provider.display_name());
            })
            .child(
                col()
                    .gap(3.0)
                    .child(
                        row()
                            .gap(8.0)
                            .center_y()
                            .child(
                                text(provider.display_name())
                                    .font(typo::BODY_STRONG)
                                    .color(p.ink),
                            )
                            .children(is_active.then(|| {
                                Badge::new("ACTIVE")
                                    .variant(BadgeVariant::Accent)
                                    .mono()
                                    .build(k)
                            })),
                    )
                    .child(
                        text(format!(
                            "Key: {key_status} · Endpoint: {}",
                            if provider == ProviderId::LocalOllama {
                                format!("http://127.0.0.1:{}", s.account.saved.port)
                            } else {
                                provider.default_base_url().to_owned()
                            }
                        ))
                        .font(typo::CAPTION)
                        .color(p.ink_muted),
                    ),
            )
            .child(
                Badge::new(auth_text)
                    .variant(auth_variant)
                    .standard()
                    .mono()
                    .build(k),
            );
        provider_list = provider_list.child(prov_row);
    }

    let key_actions = row()
        .w_full()
        .justify_between()
        .center_y()
        .gap(10.0)
        .child(
            rune::text_input(&s.key_draft_input, typo::BODY)
                .key("api-key")
                .label("API key")
                .single_line()
                .secure()
                .placeholder("API key", p.ink_muted)
                .color(p.ink)
                .h(40.)
                .grow(1.)
                .shrink()
                .padding(10.)
                .fill(p.card_alt)
                .radius(10.)
                .on_edit(|st: &mut AppState| &mut st.key_draft_input),
        )
        .child(
            row()
                .gap(8.0)
                .child(action_button(
                    "save-byok-key",
                    "Save Key",
                    true,
                    p,
                    hair,
                    |st| {
                        let prov = st.selected_provider;
                        let draft = st.key_draft_input.text.trim();
                        if draft.is_empty() {
                            st.status_toast = "Enter a key to save.".into();
                            return;
                        }
                        match st.vault.set_api_key(prov, draft) {
                            Ok(()) => {
                                st.key_draft_input = rune::TextEdit::new("");
                                st.status_toast =
                                    format!("Encrypted key saved for {}.", prov.display_name());
                            }
                            Err(e) => st.status_toast = e,
                        }
                    },
                ))
                .child(action_button(
                    "clear-byok-key",
                    "Clear Key",
                    false,
                    p,
                    hair,
                    |st| {
                        let prov = st.selected_provider;
                        if let Err(e) = st.vault.clear_api_key(prov) {
                            st.status_toast = e;
                            return;
                        }
                        st.key_draft_input = rune::TextEdit::new("");
                        st.status_toast =
                            format!("Cleared stored key for {}.", prov.display_name());
                    },
                )),
        );

    col()
        .key("byok-screen")
        .w_full()
        .gap(16.0)
        .child(panel(
            "byok-policy",
            "Consent and spending limit",
            p,
            hair,
            policy_body.child(row().gap(10.).center_y().child(action_button("check-provider","Check API",false,p,hair,AppState::check_api))
                .child(text(s.selected_provider.display_name()).font(typo::BODY).color(p.ink)))
                .child(super::note("Checks the selected model list. Cloud checks send the saved key to that provider, never your answers.",p.ink_muted))
                .child(super::note(&s.library.api,p.ink)),
        ))
        .child(panel(
            "byok-list",
            "Provider defaults",
            p,
            hair,
            provider_list,
        ))
        .child(panel(
            "byok-entry",
            "Manage the selected key",
            p,
            hair,
            col().gap(8.0).child(key_actions).child(
                text(s.key_draft_preview_banner.clone())
                    .font(typo::CAPTION)
                    .color(p.ink_muted),
            ),
        ))
}

/// 05 / Live Gateway Telemetry, Admission Guards & Verification Honesty
pub fn monitor_view(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let poll_btn = action_button("poll-gateway", "Refresh", true, p, hair, |st| {
        st.spawn_gateway_poll();
        st.status_toast = "Probed loopback voice_app gateway (127.0.0.1:8765).".to_string();
    });

    let gw_body = col()
        .gap(10.0)
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(
                    Badge::new(if s.gateway.reachable {
                        "CONNECTED TO VOICE_APP"
                    } else {
                        "LOOPBACK OFFLINE"
                    })
                    .variant(if s.gateway.reachable {
                        BadgeVariant::Success
                    } else {
                        BadgeVariant::Neutral
                    })
                    .standard()
                    .mono()
                    .build(k),
                )
                .child(poll_btn),
        )
        .child(kv_row("Endpoint", s.gateway.base_url.clone(), p))
        .child(kv_row("Status", s.gateway.summary.clone(), p))
        .child(kv_row(
            "Active Streams",
            s.gateway.active_streams.to_string(),
            p,
        ))
        .child(kv_row(
            "Last Verification Run ID",
            s.gateway
                .last_run_id
                .clone()
                .unwrap_or_else(|| "No recorded run".to_string()),
            p,
        ));

    let honesty_cards = row()
        .w_full()
        .gap(10.0)
        .child(stat_card(
            "honesty-scoring",
            "FINAL-ANSWER SCORING",
            if s.session.verification.heard_question_verified {
                "ENABLED".to_string()
            } else {
                "DISABLED".to_string()
            },
            "Scoring requires independent confirmation of the spoken question.".to_string(),
            p,
            hair,
        ))
        .child(stat_card(
            "honesty-aec",
            "HARDWARE AEC PROOF",
            if s.session.verification.hardware_aec_measured {
                "MEASURED".to_string()
            } else {
                "UNVERIFIED".to_string()
            },
            "No acoustic measurement is available.".to_string(),
            p,
            hair,
        ))
        .child(stat_card(
            "honesty-proxies",
            "ACOUSTIC PROXIES",
            "NON-SCORING".to_string(),
            "Audio measurements are never used to infer emotion or judge your accent.".to_string(),
            p,
            hair,
        ));

    let adm = &s.recommendation.admission;
    let guards_body = col()
        .gap(6.0)
        .child(kv_row(
            "Python Audio Worker Cap",
            format!(
                "<= {} workers / process (guards 16x GIL tail)",
                adm.max_audio_workers_per_process
            ),
            p,
        ))
        .child(kv_row(
            "Capture Queue Sizing",
            format!(
                "{} ms bounded (prevents 12x frame-count drop spike)",
                adm.capture_queue_ms
            ),
            p,
        ))
        .child(kv_row(
            "Duplex Stream Admission",
            format!(
                "Max {} stream(s) on current hardware",
                adm.max_concurrent_duplex_streams
            ),
            p,
        ))
        .child(kv_row(
            "Context Injection Cooldown",
            format!(
                ">= {} frames between live spans",
                adm.min_injection_cooldown_frames
            ),
            p,
        ))
        .child(kv_row(
            "CPU-Only Ollama Allowance",
            if adm.ollama_allowed_without_vram {
                "Allowed at 0 GiB VRAM".to_string()
            } else {
                "Blocked".to_string()
            },
            p,
        ));

    col()
        .key("monitor-screen")
        .w_full()
        .gap(16.0)
        .child(panel("gw-panel", "Local voice gateway", p, hair, gw_body))
        .child(honesty_cards)
        .child(panel("guards-panel", "Device limits", p, hair, guards_body))
}

/// 06 / Auto-Updater, Release Channels, CI/CD & Appearance
pub fn updates_view(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let check_btn = action_button("check-updates", "Check now", true, p, hair, |st| {
        st.spawn_update_check();
    });
    let auto_btn = action_button(
        "toggle-auto-updates",
        if s.auto_check_updates {
            "Check on launch: on"
        } else {
            "Check on launch: off"
        },
        false,
        p,
        hair,
        |st| {
            st.auto_check_updates = !st.auto_check_updates;
            st.persist();
            st.status_toast = if st.auto_check_updates {
                "Background update checks enabled.".to_string()
            } else {
                "Background update checks disabled.".to_string()
            };
        },
    );

    let mut chan_row = row().key("channel-picker").gap(8.0);
    for chan in ReleaseChannel::ALL {
        let selected = s.release_channel == chan;
        chan_row = chan_row.child(
            row()
                .key(format!("chan-{}", chan.label().to_ascii_lowercase()))
                .role("button")
                .label(chan.label())
                .checked(selected)
                .focusable(true)
                .h(32.0)
                .px(14.0)
                .center()
                .radius(12.0)
                .fill(if selected { p.accent } else { p.card_alt })
                .border(hair, if selected { p.accent } else { p.rule_strong })
                .on_press(move |st: &mut AppState| {
                    st.release_channel = chan;
                    st.persist();
                    st.status_toast = format!("Update channel set to {}.", chan.label());
                })
                .child(
                    text(chan.label())
                        .font(typo::BODY_STRONG)
                        .color(if selected { p.accent_ink } else { p.ink }),
                ),
        );
    }

    let (state_text, state_variant) = match &s.updater_state {
        UpdaterState::Idle => ("IDLE · READY TO CHECK".to_string(), BadgeVariant::Neutral),
        UpdaterState::Checking => (
            "CHECKING GITHUB RELEASES...".to_string(),
            BadgeVariant::Accent,
        ),
        UpdaterState::UpToDate { checked_version } => (
            format!("UP TO DATE (v{checked_version})"),
            BadgeVariant::Success,
        ),
        UpdaterState::Available(offer) => (
            format!("UPDATE AVAILABLE: v{}", offer.version),
            BadgeVariant::Accent,
        ),
        UpdaterState::Downloading {
            version,
            bytes_done,
            bytes_total,
        } => (
            format!("DOWNLOADING v{version} ({bytes_done}/{bytes_total} B)"),
            BadgeVariant::Accent,
        ),
        UpdaterState::ReadyToRestart { version, .. } => (
            format!("STAGED v{version} · RESTART TO APPLY"),
            BadgeVariant::Success,
        ),
        UpdaterState::Error(msg) => (format!("FEED NOTICE: {msg}"), BadgeVariant::Warning),
    };

    let updater_body = col()
        .gap(10.0)
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(
                    Badge::new(state_text)
                        .variant(state_variant)
                        .standard()
                        .mono()
                        .build(k),
                )
                .child(row().gap(8.0).child(auto_btn).child(check_btn).children(
                    matches!(s.updater_state, UpdaterState::Available(_)).then(|| {
                        action_button("install-update", "Install update", true, p, hair, |st| {
                            st.spawn_install_available_update()
                        })
                    }),
                )),
        )
        .child(kv_row("Installed Version", format!("v{APP_VERSION}"), p))
        .child(kv_row(
            "Platform Target Triple",
            current_target_triple().to_string(),
            p,
        ))
        .child(kv_row("Update feed", s.feed_url.clone(), p))
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(
                    text("Subscribed Release Channel")
                        .font(typo::BODY)
                        .color(p.ink_muted),
                )
                .child(chan_row),
        );

    panel(
        "updater-panel",
        "Release preferences",
        p,
        hair,
        updater_body,
    )
}
