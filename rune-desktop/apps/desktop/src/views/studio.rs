use super::*;
use oi_voice_core::VoiceMode;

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
            "Listening" => "Your turn",
            "Speaking" => "Listen",
            "Complete" => "Practice complete",
            _ => "Check your audio",
        };
        detail = if kind == "Listening" && !s.practice.prompt.is_empty() {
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
    let mut modes = row()
        .key("practice-modes")
        .gap(4.)
        .padding(5.)
        .fill(p.card_bg)
        .radius(25.)
        .border(hair, p.rule);
    for m in VoiceMode::ALL {
        let selected = mode == m;
        modes = modes.child(
            row()
                .key(format!("mode-{}", m.id()))
                .role("button")
                .label(m.title())
                .checked(selected)
                .focusable(true)
                .h(36.)
                .px(17.)
                .center()
                .radius(18.)
                .fill(if selected {
                    p.accent_soft
                } else {
                    Color::TRANSPARENT
                })
                .hover(p.hover)
                .press(p.press)
                .motion(motion::SNAPPY)
                .on_press(move |st: &mut AppState| st.select_mode(m))
                .child(text(m.title()).font(typo::BODY_STRONG).color(if selected {
                    if p.dark { p.ink } else { p.accent }
                } else {
                    p.ink_muted
                })),
        );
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
        .child(
            el().size(10., 10.)
                .radius(if active { 2. } else { 5. })
                .fill(if active { Color::WHITE } else { srgb(0xff5932) }),
        )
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
    let diameter = (height - 440.).clamp(178., 360.);
    let mut stage = col()
        .key("studio-screen")
        .w_full()
        .center()
        .gap(12.)
        .child(modes)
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
                .max_w(740.),
        )
        .child(row().pt(10.).child(button))
        .child(text(hint).font(typo::CAPTION).color(p.ink_muted));
    if active && !s.session.refusal_events.is_empty() {
        stage = stage.child(
            text("Stop practice before changing modes.")
                .color(p.ink_muted)
                .font(typo::BODY),
        );
    }
    #[cfg(windows)]
    if !active && !s.practice.answers.is_empty() {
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
                        st.query_model(Some(st.practice.answers.join("\n")));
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
