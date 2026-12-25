use super::*;
use oi_voice_core::VoiceMode;

pub(super) fn pin(s: &AppState, p: OiPalette) -> El {
    let mode = s.session.mode;
    let pinned = s.account.profile().pins.contains(&mode);
    row()
        .key("pin-mode")
        .role("button")
        .label(if pinned { "Unpin mode" } else { "Pin mode" })
        .checked(pinned)
        .focusable(true)
        .size(34., 34.)
        .radius(17.)
        .center()
        .hover(p.hover)
        .press(p.press)
        .on_press(move |st: &mut AppState| {
            let pins = &mut st.account.current().pins;
            if pins.contains(&mode) {
                pins.retain(|m| *m != mode)
            } else {
                pins.push(mode)
            }
            st.persist();
        })
        .child(sidebar::symbol(
            "Pin",
            if pinned { srgb(0xed5d35) } else { p.ink_muted },
            18.,
        ))
}

pub fn view(s: &AppState, p: OiPalette, hair: f32, height: f32) -> El {
    let active = s.session.session_active;
    let mode = s.session.mode;
    let (mut title, mut detail) = match mode {
        VoiceMode::Interview => (
            "Tell your story.",
            "Practice explaining a problem you solved and the difference it made.",
        ),
        VoiceMode::Language => (
            "Find the words.",
            "Describe a place in English and invite a friend to join you.",
        ),
        VoiceMode::SocialSkills => (
            "Break the ice.",
            "Meet a new colleague and keep the conversation going.",
        ),
        VoiceMode::Study => (
            "Think it through.",
            "Raft uses randomized election timeouts of 150 to 300 ms to prevent split votes.",
        ),
        VoiceMode::SpeechPractice => (
            "Make it clear.",
            "Explain an idea, then try again in fewer words.",
        ),
        VoiceMode::FreeConversation => (
            "How was your week?",
            "Share a moment you enjoyed and what made it memorable.",
        ),
    };
    #[cfg(windows)]
    if let Some((kind, msg)) = s.practice.status.split_once(": ") {
        title = match kind {
            "Listening" if s.practice.live.is_some() => "Listening",
            "Speaking" if s.practice.live.is_some() => "Interrupt anytime",
            "Thinking" => "Live interview",
            "Brief" => "Check your brief",
            "Listening" => "Your turn",
            "Speaking" => "Listen",
            "Complete" => "Practice complete",
            _ => "Check your audio",
        };
        detail =
            if kind == "Listening" && s.practice.live.is_none() && !s.practice.prompt.is_empty() {
                &s.practice.prompt
            } else {
                msg
            };
    } else if active {
        title = "Getting ready…";
        detail = "Starting Windows Speech."
    } else if !s.practice.status.is_empty() {
        title = "Practice stopped";
        detail = "The microphone has been released."
    }
    let start = if active {
        "Stop practice"
    } else {
        "Start with microphone"
    };
    let button = row()
        .key("toggle-session")
        .role("button")
        .label(start)
        .focusable(true)
        .h(50.)
        .px(26.)
        .gap(11.)
        .center()
        .radius(25.)
        .fill(if active { p.accent } else { p.ink })
        .hover(Color::WHITE.alpha(0.12))
        .press(p.press)
        .on_press(AppState::toggle_session)
        .child(if active {
            el().size(12., 12.).radius(3.).fill(Color::WHITE)
        } else {
            sidebar::symbol("speech_practice", p.bg, 20.)
        })
        .child(
            text(start)
                .font(TextStyle::new(15., 650.))
                .color(if active { Color::WHITE } else { p.bg }),
        );
    let hint = if active {
        "Pause after each answer. Press Escape to stop."
    } else if cfg!(windows) {
        "Two turns    /    English (US)    /    Audio stays on this device"
    } else {
        "Session controls only. Local speech requires Windows."
    };
    #[cfg(windows)]
    let reviewing = !active && !s.practice.answers.is_empty();
    #[cfg(not(windows))]
    let reviewing = false;
    #[cfg(windows)]
    let live = s.practice.live.is_some();
    #[cfg(not(windows))]
    let live = false;
    let offer_live = cfg!(windows) && mode == VoiceMode::Interview && !active && !reviewing;
    let diameter = if reviewing {
        (height - 614.).clamp(84., 206.)
    } else if live || offer_live {
        (height - 506.).clamp(110., 300.)
    } else {
        (height - 398.).clamp(204., 386.)
    };
    let mut stage = col()
        .key("studio-screen")
        .w_full()
        .center()
        .gap(12.)
        .child(
            el().key("voice-orb")
                .size(diameter, diameter)
                .pixels(&s.orb.pixels)
                .label(title),
        )
        .child(text(title).font(TextStyle::new(34., 690.)).color(p.ink))
        .child(
            text(detail)
                .font(TextStyle::new(15., 450.))
                .color(p.ink_muted)
                .wrap()
                .max_w(620.),
        )
        .child(row().pt(10.).child(button));
    #[cfg(windows)]
    if offer_live {
        stage = stage.child(action_button(
            "start-live", "Start live interview (experimental)", false, p, hair,
            AppState::start_live_interview,
        )).child(note(&format!(
            "Live keeps the mic open. Use headphones. Your goal and recent words go to {} at 127.0.0.1:{} for follow-ups.",
            s.account.saved.model, s.account.saved.port
        ), p.ink_muted).max_w(600.));
    } else if live {
        stage = stage
            .child(
                row()
                    .w(550.)
                    .gap(10.)
                    .center_y()
                    .child(preferences::field(
                        p,
                        "live-brief",
                        "Project goal",
                        &s.practice.brief,
                        |st| &mut st.practice.brief,
                    ))
                    .child(action_button(
                        "apply-brief",
                        "Apply goal",
                        false,
                        p,
                        hair,
                        AppState::change_brief,
                    )),
            )
            .child(note(
                "Mic on throughout. Interrupt anytime or press Escape to stop.",
                p.ink_muted,
            ));
    }
    if !reviewing && !live && !offer_live {
        stage = stage.child(text(hint).font(typo::CAPTION).color(p.ink_muted));
    }
    if active && !s.session.refusal_events.is_empty() {
        stage = stage.child(
            text("Stop practice before changing modes.")
                .color(p.ink_muted)
                .font(typo::BODY),
        );
    }
    #[cfg(windows)]
    if reviewing {
        let mut review = col().gap(12.);
        for (i, words) in s.practice.answers.iter().enumerate() {
            review = review.child(note(&format!("{}. {words}", i + 1), p.ink));
        }
        let mut actions = row().gap(10.).child(action_button(
            "clear-transcript",
            "Clear session",
            false,
            p,
            hair,
            AppState::forget,
        ));
        if s.practice.answers.len() == 2 {
            if !s.account.busy {
                actions = actions.child(action_button(
                    "local-tip",
                    "Send answers to local coach",
                    false,
                    p,
                    hair,
                    |st| {
                        st.query_model(st.practice.answers.join("\n"));
                    },
                ));
            }
            review = review.child(note(
                &format!(
                    "Optional coaching uses {} at 127.0.0.1:{}. The service can read both answers.",
                    s.account.saved.model, s.account.saved.port
                ),
                p.ink_muted,
            ));
        }
        if !s.account.coach.is_empty() {
            review = review.child(note(&s.account.coach, p.ink));
        }
        if s.practice.completed.is_some() {
            actions = actions.child(action_button(
                "sync-statistics",
                "Sync statistics",
                true,
                p,
                hair,
                AppState::sync_statistics,
            ));
            review = review.child(note(
                "Review the mode, date, duration and counts on voice-voice.online before saving. Your transcript stays here.",
                p.ink_muted,
            ));
        }
        stage = stage.child(panel(
            "review",
            "Session review",
            p,
            hair,
            review.child(actions),
        ));
    }
    stage
}
