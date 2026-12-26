use super::*;
use crate::account::Profile;
use rune::{TextEdit, text_input};

const TINTS: [(u32, u32); 4] = [
    (0xed5427, 0x962451),
    (0x458b9f, 0x233357),
    (0x798539, 0x1b5345),
    (0x9e65c8, 0x47368c),
];
pub fn initials(profile: &Profile, size: f32) -> El {
    let (a, b) = TINTS[profile.tint];
    let letters = profile
        .name
        .split_whitespace()
        .filter_map(|w| w.chars().next())
        .take(2)
        .collect::<String>()
        .to_uppercase();
    row()
        .size(size, size)
        .center()
        .radius(size / 2.)
        .gradient(srgb(a), srgb(b))
        .child(
            text(letters)
                .font(TextStyle::new(size * 0.37, 720.))
                .color(Color::WHITE),
        )
}

pub(super) fn field(
    p: OiPalette,
    key: &str,
    label: &str,
    value: &TextEdit,
    edit: fn(&mut AppState) -> &mut TextEdit,
) -> El {
    col()
        .gap(6.)
        .grow(1.)
        .shrink()
        .child(text(label).font(typo::BODY_STRONG).color(p.ink))
        .child(
            text_input(value, typo::BODY)
                .key(key)
                .label(label)
                .single_line()
                .color(p.ink)
                .w_full()
                .h(40.)
                .padding(10.)
                .radius(10.)
                .fill(p.card_alt)
                .border(1., p.rule)
                .on_edit(edit),
        )
}

pub fn view(s: &AppState, p: OiPalette, h: f32) -> El {
    let a = &s.account;
    let body = col().w_full().gap(16.);
    let btn = |id: &str, name: &str, primary: bool, cb: fn(&mut AppState)| {
        action_button(id, name, primary, p, h, cb)
    };
    let copy = |t: &str| note(t, p.ink_muted);
    let setting = |key: &str, title: &str, detail: &str, control: El| {
        panel(
            key,
            title,
            p,
            h,
            col()
                .gap(12.)
                .child(copy(detail))
                .child(row().gap(8.).child(control)),
        )
    };
    match s.screen {
        Screen::Profiles=>profiles(s,p,h),
        Screen::Models=>models(s,p,h),
        Screen::Settings=>{
            let mut speed=row().gap(8.);
            for (rate,label) in [(-2,"Slower"),(0,"Normal"),(2,"Faster")]{
                speed=speed.child(action_button(&format!("speed-{rate}"),label,rate==a.profile().rate,p,h,move|st|{
                    st.account.current().rate=rate;st.persist()
                }));
            }
            body.child(setting("voice","Speaking speed",&format!("Question and feedback speed for {}.",a.profile().name),speed))
                .child(setting("motion","Reduce motion","Skip the opening and keep the voice avatar still. Text prompts remain visible.",btn("still",if a.saved.still{"Enable motion"}else{"Reduce motion"},false,|st|{st.account.saved.still=!st.account.saved.still;st.orb.reset();st.persist()})))
                .child(setting("appearance","Appearance","Theme and motion apply to every profile on this device.",btn("appearance-toggle",if p.dark{"Use light theme"}else{"Use dark theme"},false,|st|{st.dark_mode=!st.dark_mode;st.persist()})))
                .child(copy("Press Ctrl + 1 for Studio, 2 for Profiles, 3 for Models, or 4 for Settings. Escape stops practice."))
        }
        Screen::Privacy=>body
            .child(panel("transport","Connection security",p,h,col().gap(10.)
                .child(copy("Rustls prefers hybrid X25519 + ML-KEM-768 for HTTPS. The server can negotiate classical TLS instead. Local HTTP uses neither."))
                .child(row().child(btn("test-tls","Check GitHub TLS",false,AppState::check_tls)))
                .child(note(&s.library.tls,p.ink))))
            .child(setting("data","Microphone and transcript","Windows Speech opens the default microphone for each answer. Stop or press Escape to end practice. The app keeps the transcript in memory until you clear it, switch profiles, start another session or quit.",btn("forget","Clear session now",false,|st|{st.forget();st.account.notice="Session cleared.".into()})))
            .child(setting("accounts","Local account data","Names, goals and preferences are stored in studio.json beside the provider vault. Profiles share device settings and keys. Use separate Windows accounts if you need access controls.",btn("manage","Manage profiles",false,|st|st.navigate(Screen::Profiles))))
            .child(setting("security","Providers and credentials","Optional coaching sends answer text to the configured loopback service when you request it. That service can log or forward data. Downloads and update checks contact external servers. On Windows, newly saved keys use a random vault key protected by your Windows account. Re-save older keys to upgrade them.",btn("privacy-keys","Review keys and consent",false,|st|st.navigate(Screen::Byok)))),
        Screen::Terms=>body
            .child(panel("practice-terms","Practice use",p,h,copy("This preview is for personal rehearsal. Speech recognition and coaching can be wrong. Check suggestions yourself. No verified grade is produced. Do not use these exercises to make hiring decisions.")))
            .child(panel("permissions","Your content and services",p,h,copy("Use material you have permission to share. Avoid confidential information and get permission before including anyone else’s voice. You control optional model connections. Each service has its own terms and data practices.")))
            .child(panel("license","Software",p,h,copy("The Rune desktop workspace declares the MIT license. The software is provided as is, without warranty. Separate licenses apply to dependencies and downloaded models."))),
        _=>unreachable!(),
    }
}

fn profiles(s: &AppState, p: OiPalette, h: f32) -> El {
    let a = &s.account;
    let me = a.profile();
    let (tone, shadow) = TINTS[me.tint];
    let speed = match me.rate {
        -2 => "Slower",
        2 => "Faster",
        _ => "Normal",
    };
    let art = el()
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .radius(24.)
        .linear_gradient(
            0.28,
            [(0., srgb(0x12121a)), (0.64, srgb(shadow)), (1., srgb(tone))],
        )
        .shader(rune::ElementShader::new(include_str!("profile.wgsl")).uniform_color(srgb(tone)));
    let card = col()
        .key("profile-card")
        .w_full()
        .h(170.)
        .radius(24.)
        .padding(24.)
        .justify_between()
        .child(art)
        .child(
            row().gap(15.).center_y().child(initials(me, 56.)).child(
                col()
                    .shrink()
                    .gap(3.)
                    .child(
                        text(me.name.clone())
                            .font(TextStyle::new(
                                if me.name.chars().count() > 17 {
                                    19.
                                } else {
                                    25.
                                },
                                640.,
                            ))
                            .color(Color::WHITE),
                    )
                    .child(
                        text("Active profile")
                            .font(typo::BODY)
                            .color(Color::WHITE.alpha(0.86)),
                    ),
            ),
        )
        .child(
            row()
                .center_y()
                .gap(10.)
                .child(sidebar::symbol(me.mode.id(), Color::WHITE, 19.))
                .child(
                    text(format!("{}    ·    {} speed", me.mode.title(), speed))
                        .font(TextStyle::new(14., 530.))
                        .color(Color::WHITE),
                ),
        );
    let mut body = col().w_full().max_w(720.).gap(18.);
    let mut header = row().h(38.).center_y().justify_between().child(
        text(if a.creating {
            "New local profile"
        } else {
            "Profile details"
        })
        .font(typo::H1)
        .color(p.ink),
    );
    if !a.creating {
        body = body.child(card);
        header = header.child(action_button(
            "new-profile",
            "New profile",
            false,
            p,
            h,
            |st| {
                let a = &mut st.account;
                a.notice.clear();
                a.pending_delete = false;
                a.creating = true;
                a.name = TextEdit::new("");
                a.goal = TextEdit::new("");
            },
        ));
    }
    let fields = row()
        .gap(16.)
        .child(field(p, "name", "Display name", &a.name, |st| {
            &mut st.account.name
        }))
        .child(field(
            p,
            "goal",
            "Practice goal (optional)",
            &a.goal,
            |st| &mut st.account.goal,
        ));
    body = body.child(header).child(fields);
    if !a.creating {
        let mut colors = row()
            .gap(8.)
            .center_y()
            .child(text("Card color   ").font(typo::BODY).color(p.ink_muted));
        for (i, (x, y)) in TINTS.into_iter().enumerate() {
            let selected = me.tint == i;
            let mut tile = row()
                .key(format!("tint-{i}"))
                .role("button")
                .focusable(true)
                .label(["Coral", "Ocean", "Forest", "Iris"][i])
                .checked(selected)
                .size(34., 34.)
                .center()
                .radius(17.)
                .gradient(srgb(x), srgb(y))
                .on_press(move |st: &mut AppState| {
                    st.account.current().tint = i;
                    st.persist()
                });
            if selected {
                tile = tile.child(sidebar::symbol("Check", Color::WHITE, 19.));
            }
            colors = colors.child(tile);
        }
        body = body.child(colors);
    }
    let mut actions = row().gap(10.).center_y();
    if a.pending_delete {
        body = body.child(note(
            "Remove this profile and clear its session? You cannot undo this.",
            p.danger,
        ));
    } else {
        actions = actions.child(action_button(
            "save-profile",
            if a.creating {
                "Create profile"
            } else {
                "Save changes"
            },
            true,
            p,
            h,
            AppState::save_profile,
        ));
    }
    if a.creating || a.pending_delete {
        actions = actions.child(action_button("cancel", "Cancel", false, p, h, |st| {
            st.account.reset_editor();
            st.account.notice.clear()
        }));
    }
    if !a.creating {
        actions = actions.child(el().grow(1.)).child(action_button(
            "delete-profile",
            if a.pending_delete {
                "Confirm removal"
            } else {
                "Remove profile"
            },
            a.pending_delete,
            p,
            h,
            AppState::delete_profile,
        ));
    }
    body = body.child(actions);
    if a.saved.profiles.len() > 1 && !a.creating {
        let mut list = col().gap(4.);
        for (i, profile) in a.saved.profiles.iter().enumerate() {
            if i == a.saved.active {
                continue;
            }
            let mut details = col()
                .gap(3.)
                .grow(1.)
                .shrink()
                .child(text(profile.name.clone()).font(typo::H2).color(p.ink));
            if !profile.goal.is_empty() {
                details = details.child(note(&profile.goal, p.ink_muted));
            }
            list = list.child(
                row()
                    .key(format!("profile-{i}"))
                    .role("button")
                    .label(format!("Switch to {}", profile.name))
                    .focusable(true)
                    .gap(12.)
                    .center_y()
                    .padding(10.)
                    .radius(14.)
                    .hover(p.hover)
                    .on_press(move |st: &mut AppState| st.switch_profile(i))
                    .child(initials(profile, 38.))
                    .child(details)
                    .child(text("Switch").font(typo::BODY_STRONG).color(p.ink_muted)),
            );
        }
        body = body
            .child(el().h(h).w_full().fill(p.rule))
            .child(text("Other profiles").font(typo::H2).color(p.ink))
            .child(list);
    }
    body.child(note("Switching profiles clears the current session. Profiles share this device’s settings and API keys.",p.ink_muted))
}

fn models(s: &AppState, p: OiPalette, h: f32) -> El {
    use crate::library::Action;
    let a = &s.account;
    let l = &s.library;
    let busy = l.busy || a.busy || l.confirm.is_some();
    let mut controls = row().gap(8.);
    if !busy {
        controls = controls
            .child(action_button(
                "test-model",
                "Save and test",
                true,
                p,
                h,
                AppState::save_model,
            ))
            .child(action_button("refresh", "Refresh", false, p, h, |st| {
                st.library_action(Action::Refresh)
            }))
            .child(action_button(
                "pull-custom",
                "Pull tag",
                false,
                p,
                h,
                |st| {
                    let tag = st.account.model.text.trim().to_string();
                    if crate::account::valid_model(&tag) {
                        st.library.confirm = Some(Action::Pull(tag))
                    } else {
                        st.account.notice = "Enter a valid model tag.".into()
                    }
                },
            ));
    }
    controls = controls.child(action_button(
        "model-keys",
        "API checks",
        false,
        p,
        h,
        |st| st.navigate(Screen::Byok),
    ));
    let mut body=col().w_full().gap(14.)
        .child(panel("endpoint","Ollama connection",p,h,col().gap(12.)
            .child(note(&format!("Local coach   /   {}   /   http://127.0.0.1:{}   ·   Windows Speech handles voice practice.",a.saved.model,a.saved.port),p.ink_muted))
            .child(row().gap(14.).child(field(p,"port","Local port",&a.port,|st|&mut st.account.port))
                .child(field(p,"model","Model tag",&a.model,|st|&mut st.account.model)))
            .child(controls).child(note(&l.status,p.ink))));
    if let Some(action) = l.confirm.clone() {
        let (verb, name) = match &action {
            Action::Pull(n) => ("Download or update", n),
            Action::Remove(n) => ("Delete", n),
            Action::Refresh => unreachable!(),
        };
        let note_text = format!(
            "{verb} {name} on 127.0.0.1:{}? Downloads may use several GB. Changes affect all clients of this service.",
            a.saved.port
        );
        body = body.child(panel(
            "confirm-change",
            "Confirm model change",
            p,
            h,
            col().gap(10.).child(note(&note_text, p.ink)).child(
                row()
                    .gap(8.)
                    .child(action_button(
                        "confirm-model",
                        "Confirm",
                        true,
                        p,
                        h,
                        move |st| {
                            if st.library.confirm.as_ref() == Some(&action) {
                                st.library.confirm = None;
                                st.library_action(action.clone())
                            }
                        },
                    ))
                    .child(action_button("cancel-model", "Cancel", false, p, h, |st| {
                        st.library.confirm = None
                    })),
            ),
        ));
    }
    let mut installed = col().gap(8.);
    if l.items.is_empty() {
        installed = installed.child(note(
            "No installed models to show. Start Ollama, then refresh this list.",
            p.ink_muted,
        ));
    }
    for (i, m) in l.items.iter().enumerate() {
        let active = a.saved.model == m.name || format!("{}:latest", a.saved.model) == m.name;
        let mut line = row()
            .gap(8.)
            .center_y()
            .padding(12.)
            .radius(14.)
            .fill(p.card_alt)
            .child(
                col()
                    .grow(1.)
                    .shrink()
                    .gap(4.)
                    .child(text(m.name.clone()).font(typo::H2).color(p.ink).wrap())
                    .child(
                        text(format!(
                            "{} MiB    {}    {}",
                            m.size >> 20,
                            m.details["parameter_size"].as_str().unwrap_or(""),
                            m.details["quantization_level"].as_str().unwrap_or("")
                        ))
                        .font(typo::CAPTION)
                        .color(p.ink_muted),
                    ),
            );
        if !busy {
            let tag = m.name.clone();
            if active {
                line = line.child(text("Selected").font(typo::BODY_STRONG).color(p.ok))
            } else {
                line = line.child(action_button(
                    &format!("use-{i}"),
                    "Use",
                    true,
                    p,
                    h,
                    move |st| {
                        st.account.model = TextEdit::new(&tag);
                        st.account.saved.model = tag.clone();
                        st.account.invalidate();
                        st.persist();
                        st.library.confirm = None;
                    },
                ));
            }
            for (verb, action) in [
                ("Update", Action::Pull(m.name.clone())),
                ("Delete", Action::Remove(m.name.clone())),
            ] {
                line = line.child(action_button(
                    &format!("{verb}-{i}"),
                    verb,
                    false,
                    p,
                    h,
                    move |st| st.library.confirm = Some(action.clone()),
                ));
            }
        }
        installed = installed.child(line);
    }
    let mut catalog = col().gap(9.);
    for (tag, subtitle) in [
        ("smollm2:135m", "Smallest download"),
        ("qwen2.5:0.5b", "Compact multilingual model"),
        ("llama3.2:1b", "Everyday coaching"),
        ("llama3.2:3b", "Larger local model"),
    ] {
        let mut line = row()
            .gap(12.)
            .center_y()
            .padding(10.)
            .child(el().size(8., 8.).radius(4.).fill(srgb(0xea5327)))
            .child(text(tag).font(typo::BODY_STRONG).color(p.ink).w(146.))
            .child(text(subtitle).font(typo::BODY).color(p.ink_muted).grow(1.));
        if l.items.iter().any(|m| m.name == tag) {
            line = line.child(text("Installed").font(typo::BODY).color(p.ok))
        } else if !busy {
            line = line.child(action_button(
                &format!("get-{tag}"),
                "Download",
                false,
                p,
                h,
                move |st| st.library.confirm = Some(Action::Pull(tag.into())),
            ));
        }
        catalog = catalog.child(line);
    }
    body.child(panel("installed", "Installed models", p, h, installed))
        .child(panel("catalog", "Model library", p, h, catalog))
}
