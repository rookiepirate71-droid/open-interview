//! Screens 01–03: Voice Studio, Hardware & Model Advisor, and 1-Button Installer.

use crate::state::AppState;
use crate::views::{action_button, kv_row, panel, stat_card};
use oi_installer::{ItemInstallStatus, format_bytes};
use oi_theme::{OiPalette, typo};
use oi_voice_core::VoiceMode;
use rune::tok::motion;
use rune::{El, col, el, row, text};
use rune_kit::{Badge, BadgeVariant, Kit};

/// 01 / Six-Mode Locked Voice Studio
pub fn studio_view(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let mut mode_grid_top = row().key("modes-row-1").w_full().gap(10.0);
    let mut mode_grid_bot = row().key("modes-row-2").w_full().gap(10.0);

    for (idx, mode) in VoiceMode::ALL.into_iter().enumerate() {
        let active = s.session.mode == mode;
        let card = col()
            .key(format!("mode-{}", mode.id()))
            .role("button")
            .label(mode.title())
            .checked(active)
            .focusable(true)
            .grow(1.0)
            .shrink()
            .padding(14.0)
            .gap(6.0)
            .radius(4.0)
            .fill(if active { p.accent_soft } else { p.card_alt })
            .border(
                if active { 1.5 } else { hair },
                if active { p.accent } else { p.rule },
            )
            .hover(p.hover)
            .press(p.press)
            .motion(motion::SNAPPY)
            .on_press(move |st: &mut AppState| st.select_mode(mode))
            .child(
                row()
                    .w_full()
                    .justify_between()
                    .center_y()
                    .child(text(mode.title()).font(typo::BODY_STRONG).color(p.ink))
                    .child(
                        text(if active { "ACTIVE" } else { mode.id() })
                            .font(typo::MICRO)
                            .color(if active { p.accent } else { p.ink_faint }),
                    ),
            )
            .child(
                text(if cfg!(windows) {
                    match mode {
                        VoiceMode::Interview => "Describe a problem and explain your impact.",
                        VoiceMode::Language => "Describe a place and invite a friend in English.",
                        VoiceMode::SocialSkills => "Practise meeting a new colleague.",
                        VoiceMode::Study => "Recall the Raft example below.",
                        VoiceMode::SpeechPractice => {
                            "Compare a full explanation with a shorter one."
                        }
                        VoiceMode::FreeConversation => {
                            "Reflect on something you enjoyed this week."
                        }
                    }
                } else {
                    mode.subtitle()
                })
                .font(typo::CAPTION)
                .color(p.ink_muted)
                .wrap()
                .w_full(),
            );

        if idx < 3 {
            mode_grid_top = mode_grid_top.child(card);
        } else {
            mode_grid_bot = mode_grid_bot.child(card);
        }
    }

    let start_label = if cfg!(windows) {
        if s.session.session_active {
            "Stop practice"
        } else {
            "Start with microphone"
        }
    } else if s.session.session_active {
        "End Locked Session"
    } else {
        "Start Mode-Locked Session"
    };
    let start_btn = action_button("toggle-session", start_label, true, p, hair, |st| {
        st.toggle_session();
    });

    let scoring_status = if cfg!(windows) {
        Badge::new("GUIDED PRACTICE / LOCAL DICTATION / NO SCORING")
            .variant(BadgeVariant::Neutral)
            .standard()
            .build(k)
    } else {
        match s.session.verification.can_score_final_answer() {
            Ok(()) => Badge::new("SCORING READY · HEARD QUESTION VERIFIED")
                .variant(BadgeVariant::Success)
                .standard()
                .build(k),
            Err(_) => Badge::new("SCORING DISABLED · UNVERIFIED NON-FINAL TEXT")
                .variant(BadgeVariant::Warning)
                .standard()
                .build(k),
        }
    };

    let controls = col()
        .gap(12.0)
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(
                    col()
                        .gap(4.0)
                        .child(
                            text(if cfg!(windows) {
                                "Local Windows Speech / English (US)"
                            } else {
                                s.session.mode.contract_rule()
                            })
                            .font(typo::BODY_STRONG)
                            .color(p.ink),
                        )
                        .child(
                            text(if cfg!(windows) {
                                "Two turns. Pause after each answer. No audio files saved."
                                    .to_string()
                            } else {
                                format!(
                                    "Active provider: {} · Context rev v{} · Refusals logged: {}",
                                    s.vault.state().active_provider.display_name(),
                                    s.session.context_version,
                                    s.session.refusal_events.len()
                                )
                            })
                            .font(typo::CAPTION)
                            .color(p.ink_muted),
                        ),
                )
                .child(start_btn),
        )
        .child(scoring_status);

    let telemetry_row = row()
        .key("studio-telemetry")
        .w_full()
        .gap(10.0)
        .child(stat_card(
            "stat-p95",
            "DUPLEX FRAME P95",
            if s.telemetry.frame_p95_ms > 0.0 {
                format!("{:.1} ms", s.telemetry.frame_p95_ms)
            } else {
                "Idle".to_string()
            },
            "Target <80.0 ms frame deadline".to_string(),
            p,
            hair,
        ))
        .child(stat_card(
            "stat-rms",
            "INPUT LEVEL (PROXY)",
            format!("{:.1} dBFS", s.telemetry.rms_dbfs),
            "Delivery proxy only — never emotion/score".to_string(),
            p,
            hair,
        ))
        .child(stat_card(
            "stat-pace",
            "SPEAKING PACE (PROXY)",
            format!("{:.0} WPM", s.telemetry.speaking_wpm),
            format!(
                "Pause: {} ms · Zero accent/pitch scoring",
                s.telemetry.pause_ms
            ),
            p,
            hair,
        ));

    #[cfg(windows)]
    let telemetry_row = {
        let _ = telemetry_row;
        let status = if s.practice.status.is_empty() {
            "Allow microphone access for desktop apps in Windows Settings. Listen to the question before answering.".to_string()
        } else {
            s.practice.status.clone()
        };
        let mut content = col().gap(8.0).child(
            text(status)
                .font(typo::BODY_STRONG)
                .color(p.ink)
                .wrap()
                .w_full(),
        );
        for (i, answer) in s.practice.answers.iter().enumerate() {
            content = content.child(
                text(format!("Answer {}: {}", i + 1, answer))
                    .font(typo::BODY)
                    .color(p.ink_muted)
                    .wrap()
                    .w_full(),
            );
        }
        panel(
            "practice-panel",
            "Voice practice and transcript",
            p,
            hair,
            content,
        )
    };
    let study_list = col()
        .gap(8.0)
        .children(s.session.study_sources.iter().enumerate().map(|(i, doc)| {
            col()
                .key(format!("study-doc-{i}"))
                .w_full()
                .padding(10.0)
                .fill(p.card_alt)
                .border(hair, p.rule)
                .radius(4.0)
                .gap(4.0)
                .child(text(doc.title.clone()).font(typo::BODY_STRONG).color(p.ink))
                .child(
                    text(doc.excerpt.clone())
                        .font(typo::CAPTION)
                        .color(p.ink_muted)
                        .wrap()
                        .w_full(),
                )
        }));

    col()
        .key("studio-screen")
        .w_full()
        .gap(16.0)
        .child(panel(
            "modes-panel",
            "Select Locked Voice Mode (6 Canonical Personas)",
            p,
            hair,
            col().gap(10.0).child(mode_grid_top).child(mode_grid_bot),
        ))
        .child(panel(
            "session-panel",
            "Session Control & Contract Enforcement",
            p,
            hair,
            controls,
        ))
        .child(telemetry_row)
        .child(panel(
            "study-panel",
            "StudyContainer Source Grounding (Locked Citations)",
            p,
            hair,
            study_list,
        ))
}

/// 02 / Local Hardware Check & Recommended Model Configuration
pub fn hardware_view(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let hw = &s.hardware;
    let rec = &s.recommendation;

    let rescan_btn = action_button("rescan-hardware", "Re-Scan Hardware", true, p, hair, |st| {
        st.spawn_hardware_rescan();
    });
    let l4_sim_btn = action_button(
        "simulate-l4",
        "Preview L4 24 GB Tier",
        false,
        p,
        hair,
        |st| {
            st.apply_demo_l4_hardware();
            st.status_toast =
                "Loaded L4 24 GB measured profile (DuetaSpan-7B NF4 + CUDA Graphs).".to_string();
        },
    );

    let metrics = row()
        .key("hw-cards")
        .w_full()
        .gap(10.0)
        .child(stat_card(
            "hw-cpu",
            "PROCESSOR",
            format!("{} Cores", hw.cpu_cores),
            format!("{} ({}/{})", hw.cpu_model, hw.os, hw.arch),
            p,
            hair,
        ))
        .child(stat_card(
            "hw-ram",
            "SYSTEM MEMORY",
            format!("{:.1} GiB", hw.ram_total_mib as f64 / 1024.0),
            format!(
                "{:.1} GiB available · Zero Electron tax",
                hw.ram_available_mib as f64 / 1024.0
            ),
            p,
            hair,
        ))
        .child(stat_card(
            "hw-gpu",
            "GPU ACCELERATOR",
            if hw.gpu.present {
                format!("{:.1} GiB", hw.gpu.vram_total_mib as f64 / 1024.0)
            } else {
                "CPU-Only (0 GiB)".to_string()
            },
            hw.gpu.name.clone(),
            p,
            hair,
        ))
        .child(stat_card(
            "hw-disk",
            "MODEL STORAGE FREE",
            format!("{} GiB", hw.disk_free_gib),
            "Checked against 1-button install bundle".to_string(),
            p,
            hair,
        ));

    let tier_badge = Badge::new(rec.tier.label())
        .variant(if rec.supports_local_full_duplex {
            BadgeVariant::Success
        } else {
            BadgeVariant::Accent
        })
        .standard()
        .build(k);

    let config_body = col()
        .gap(8.0)
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(tier_badge)
                .child(row().gap(8.0).child(l4_sim_btn).child(rescan_btn)),
        )
        .child(kv_row("Primary Voice Engine", rec.primary_voice_engine.clone(), p))
        .child(kv_row("Local LLM (Ollama)", rec.local_llm_model.clone(), p))
        .child(kv_row("Local ASR / Verification", rec.local_stt_model.clone(), p))
        .child(kv_row("Local TTS", rec.local_tts_model.clone(), p))
        .child(kv_row("Consented Cloud Fallback", rec.fallback_cloud_path.clone(), p))
        .child(kv_row("Measured Latency Note", rec.expected_latency_note.clone(), p))
        .child(kv_row(
            "Admission Guards",
            format!(
                "<= {} workers/proc · {} ms capture queue · max {} duplex stream(s) · {}-frame cooldown",
                rec.admission.max_audio_workers_per_process,
                rec.admission.capture_queue_ms,
                rec.admission.max_concurrent_duplex_streams,
                rec.admission.min_injection_cooldown_frames
            ),
            p,
        ));

    let rationale_body = col()
        .gap(6.0)
        .children(rec.rationale.iter().enumerate().map(|(i, line)| {
            text(format!("• {line}"))
                .key(format!("rat-{i}"))
                .font(typo::BODY)
                .color(p.ink)
                .wrap()
                .w_full()
        }))
        .children(rec.warnings.iter().enumerate().map(|(i, line)| {
            text(format!("! {line}"))
                .key(format!("warn-{i}"))
                .font(typo::BODY)
                .color(p.warn)
                .wrap()
                .w_full()
        }));

    let tools = &hw.tools;
    let tools_row = row()
        .key("hw-tools")
        .w_full()
        .gap(8.0)
        .child(tool_pill("ollama", tools.ollama, k))
        .child(tool_pill("python3", tools.python3, k))
        .child(tool_pill("piper", tools.piper, k))
        .child(tool_pill("ffmpeg", tools.ffmpeg, k))
        .child(tool_pill(
            "voice_app :8765",
            tools.voice_server_reachable,
            k,
        ))
        .child(tool_pill("ollama :11434", tools.ollama_server_reachable, k));

    col()
        .key("hardware-screen")
        .w_full()
        .gap(16.0)
        .child(metrics)
        .child(panel(
            "rec-panel",
            "Recommended Model & Runtime Configuration",
            p,
            hair,
            config_body,
        ))
        .child(panel(
            "rationale-panel",
            "Empirical Benchmark Rationale & Guards",
            p,
            hair,
            rationale_body,
        ))
        .child(panel(
            "tools-panel",
            "Detected Local Runtime Binaries & Loopback Services",
            p,
            hair,
            tools_row,
        ))
}

fn tool_pill(name: &str, ok: bool, k: &Kit) -> El {
    Badge::new(if ok {
        format!("{name}: OK")
    } else {
        format!("{name}: missing")
    })
    .variant(if ok {
        BadgeVariant::Success
    } else {
        BadgeVariant::Neutral
    })
    .standard()
    .mono()
    .build(k)
}

/// 03 / One-Button Recommended Stack Installer
pub fn installer_view(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let plan = &s.install_plan;

    let install_btn = action_button(
        "one-button-install",
        if s.installer_running {
            "Installing & Verifying..."
        } else {
            "1-Button Install Recommended Stack"
        },
        true,
        p,
        hair,
        |st| st.spawn_one_button_install(),
    );

    let header_body = col()
        .w_full()
        .gap(10.0)
        .child(
            text(plan.tier_label.clone())
                .font(typo::BODY_STRONG)
                .color(p.ink),
        )
        .child(
            text(format!(
                "Install root: {} · Bundle size: {} ({} pending) · Disk check: {}",
                plan.install_root.display(),
                format_bytes(plan.total_download_bytes),
                format_bytes(plan.pending_download_bytes),
                if plan.disk_space_ok {
                    "PASS"
                } else {
                    "LOW SPACE"
                }
            ))
            .font(typo::CAPTION)
            .color(p.ink_muted)
            .wrap()
            .w_full(),
        )
        .child(
            row()
                .w_full()
                .gap(12.0)
                .center_y()
                .child(install_btn)
                .child(
                    text(s.installer_banner.clone())
                        .font(typo::CAPTION)
                        .color(p.accent)
                        .grow(1.0)
                        .shrink()
                        .wrap(),
                ),
        );

    let mut rows = col().key("install-items").w_full().gap(10.0);
    for (idx, item) in plan.items.iter().enumerate() {
        let (status_label, variant, frac) = match &item.status {
            ItemInstallStatus::Pending => ("PENDING".to_string(), BadgeVariant::Neutral, 0.0_f32),
            ItemInstallStatus::AlreadyInstalledVerified => (
                "VERIFIED ON DISK".to_string(),
                BadgeVariant::Success,
                1.0_f32,
            ),
            ItemInstallStatus::Downloading {
                bytes_done,
                bytes_total,
            } => {
                let pct = if *bytes_total > 0 {
                    (*bytes_done as f32 / *bytes_total as f32).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                (
                    format!("DOWNLOADING {:.0}%", pct * 100.0),
                    BadgeVariant::Accent,
                    pct,
                )
            }
            ItemInstallStatus::Installed => (
                "INSTALLED · SHA-256 OK".to_string(),
                BadgeVariant::Success,
                1.0_f32,
            ),
            ItemInstallStatus::RequiresTool(msg) => (msg.clone(), BadgeVariant::Warning, 0.0_f32),
            ItemInstallStatus::Failed(msg) => (msg.clone(), BadgeVariant::Danger, 0.0_f32),
        };

        let bar_w = 240.0 * frac;
        let progress_track = el()
            .key(format!("prog-track-{idx}"))
            .w(240.0)
            .h(5.0)
            .radius(2.0)
            .fill(p.rule)
            .child(el().w(bar_w).h(5.0).radius(2.0).fill(p.accent));

        let item_card = col()
            .key(format!("install-row-{idx}"))
            .w_full()
            .padding(14.0)
            .gap(6.0)
            .fill(p.card_alt)
            .border(hair, p.rule)
            .radius(4.0)
            .child(
                row()
                    .w_full()
                    .justify_between()
                    .center_y()
                    .child(
                        text(item.spec.label.clone())
                            .font(typo::BODY_STRONG)
                            .color(p.ink),
                    )
                    .child(
                        Badge::new(status_label)
                            .variant(variant)
                            .standard()
                            .mono()
                            .build(k),
                    ),
            )
            .child(
                text(item.spec.note.clone())
                    .font(typo::CAPTION)
                    .color(p.ink_muted)
                    .wrap()
                    .w_full(),
            )
            .child(
                row()
                    .w_full()
                    .justify_between()
                    .center_y()
                    .child(
                        text(format!(
                            "Size: {} · License: {}",
                            format_bytes(item.spec.total_size_bytes),
                            item.spec.license
                        ))
                        .font(typo::MICRO)
                        .color(p.ink_faint),
                    )
                    .child(progress_track),
            );
        rows = rows.child(item_card);
    }

    col()
        .key("installer-screen")
        .w_full()
        .gap(16.0)
        .child(panel(
            "install-header",
            "Atomic SHA-256 Verified Stack Installer",
            p,
            hair,
            header_body,
        ))
        .child(panel(
            "install-list",
            "Tier Assets & Checksum Verification Status",
            p,
            hair,
            rows,
        ))
}
