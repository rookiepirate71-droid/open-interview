use super::*;
use oi_voice_core::VoiceMode;
use rune::{LineCap, Shape, TextEdit, canvas, text_input};
const WHITE: Color = Color::WHITE;

pub(super) fn symbol(kind: &str, c: Color, size: f32) -> El {
    let d = match kind {
        "Studio" => {
            "M3 10Q3 8 5 7L10 3Q12 1 14 3L20 8Q21 9 21 11V19Q21 21 19 21H15V15Q15 14 14 14H10Q9 14 9 15V21H5Q3 21 3 19Z"
        }
        "Models" => {
            "M6.5 3a3.6 3.6 0 1 0 .1 0 M17.5 3a3.6 3.6 0 1 0 .1 0M6.5 14a3.6 3.6 0 1 0 .1 0M17.5 14a3.6 3.6 0 1 0 .1 0"
        }
        "Settings" => {
            "M5 8a4 4 0 0 1 5-4q2-2 4 0a4 4 0 0 1 5 4q4 4 0 8a4 4 0 0 1-5 4q-2 2-4 0a4 4 0 0 1-5-4q-4-4 0-8ZM12 8.6a3.4 3.4 0 1 0 .1 0"
        }
        "Search" => "M10 3a7 7 0 1 0 .1 0M15 15l6 6",
        "Docs" => "M12 6Q8 3 2.5 4v14Q8 17 12 20Q16 17 21.5 18V4Q16 3 12 6V20",
        "New" => {
            "M11 4H7Q3 4 3 8V17Q3 21 7 21H16Q20 21 20 17V13 M9 15l1-4 8-8q1-1 2 0l1 1q1 1 0 2l-8 8Z"
        }
        "Panel" => "M5 3H19Q22 3 22 6V18Q22 21 19 21H5Q2 21 2 18V6Q2 3 5 3ZM9 4V20",
        "Moon" => "M20.8 15A9.3 9.3 0 0 1 9 3.2A9.3 9.3 0 1 0 20.8 15Z",
        "Sun" => {
            "M12 7a5 5 0 1 0 .1 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4"
        }
        "Down" => "M6 9l6 6 6-6",
        "Pin" => "M13 3l8 8M14 4l-6 5-4 1 10 10 1-4 5-6M9 15l-6 6",
        "Check" => "M4 13l5 5 11-12",
        "interview" => {
            "M5 7h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3v-8q0-3 3-3ZM8 7V5q0-2 2-2h4q2 0 2 2v2M2 12Q12 16 22 12M12 13v3"
        }
        "language" => "M2 6h12M8 3v3M12 6Q10 15 3 17M5 10q2 4 6 6M12 21l5-12 5 12M14 17h6",
        "social_skills" => "M9 4a3.7 3.7 0 1 0 .1 0M2 20q.3-6 7-6t7 6M16 5q6 3 0 6M18 14q4 1 4 5",
        "study" => "M2 9l10-5 10 5-10 5ZM6 12v5q6 5 12 0v-5M22 9v7",
        "speech_practice" => "M8 6a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0ZM4 11a8 8 0 0 0 16 0M12 19v3",
        "free_conversation" => "M3 20l1-5Q-1 5 10 3Q21 1 21 12q0 9-12 8l-2-1Z",
        "API keys" => "M14 14a6 6 0 1 0-4-4l-8 8v4h5v-3h3v-2ZM16 8h.2",
        "Privacy & security" => "M12 2l9 4q0 13-9 16Q3 19 3 6ZM8 12l3 3 5-6",
        "Terms of use" => "M5 3h10l4 4v14H5ZM9 10h6m-6 4h6m-6 4h3",
        "Hardware" => {
            "M5 5h14v14H5ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3"
        }
        "Downloads" => "M12 3v12M6 9l6 6 6-6M3 16v4h18v-4",
        "Diagnostics" => "M2 12h5l3-9 5 18 3-9h4",
        "Updates" => "M4 10a8 8 0 1 1 1 7M4 4v6h6",
        _ => "M3 6h5m4 0h9M3 18h9m4 0h5M8 4v4m8 8v4",
    };
    canvas(
        Shape::new()
            .stroke_svg(d, if size >= 22. { 2.05 } else { 1.75 }, LineCap::Round, c)
            .view_box(24., 24.),
    )
    .size(size, size)
}

pub(super) fn mark(size: f32) -> El {
    canvas(
        Shape::new()
            .stroke_svg(
                // Bake the 25° tilt into the path so CPU captures match GPU rendering.
                "M8.10 10.04L4.71 17.29M16.49 6.23L7.19 26.17M24.04 4.23L10.52 33.23M29.48 6.77L15.96 35.77M32.81 13.83L23.51 33.77M35.29 22.71L31.90 29.96",
                size / 10.,
                LineCap::Round,
                srgb(0xff5027),
            )
            .view_box(40., 40.),
    )
    .size(size, size)
}
fn control(
    key: &str,
    label: &str,
    selected: bool,
    locked: bool,
    f: impl Fn(&mut AppState) + 'static,
) -> El {
    let btn = row()
        .key(key)
        .label(label)
        .role("button")
        .checked(selected)
        .focusable(!locked)
        .center_y()
        .px(12.)
        .gap(13.)
        .h(38.)
        .radius(14.)
        .fill(WHITE.alpha(if selected { 0.093 } else { 0. }))
        .motion(motion::SNAPPY);
    if locked {
        btn
    } else {
        btn.hover(WHITE.alpha(0.08))
            .press(WHITE.alpha(0.15))
            .on_press(f)
    }
}

pub(super) fn toggle(s: &AppState, c: Color) -> El {
    let label = if s.compact {
        "Show sidebar"
    } else {
        "Hide sidebar"
    };
    row()
        .key("toggle-sidebar")
        .role("button")
        .label(label)
        .focusable(true)
        .size(34., 34.)
        .center()
        .radius(10.)
        .hover(c.alpha(0.1))
        .on_press(|st: &mut AppState| st.compact = !st.compact)
        .child(symbol("Panel", c, 19.))
}

pub fn sidebar(s: &AppState, settings: bool, height: f32) -> El {
    let short = height < 706.;
    let dense = short && (settings || s.search.is_some());
    let locked = s.session.session_active;
    let mut list = col()
        .grow(1.)
        .min_h(0.)
        .gap(if dense {
            1.
        } else if short {
            2.
        } else {
            3.
        })
        .scroll(ScrollSpec::default());
    for (screen, icon, label) in [
        (Screen::Studio, "Studio", "Studio"),
        (Screen::Models, "Models", "Model library"),
        (Screen::Settings, "Settings", "Settings"),
    ] {
        let active = screen == s.screen || (screen == Screen::Settings && settings);
        let key = if screen == Screen::Settings {
            "open-settings"
        } else {
            screen.key()
        };
        let color = WHITE.alpha(if locked && !active { 0.5 } else { 0.97 });
        list = list.child(
            control(key, label, active, locked, move |st| st.navigate(screen))
                .h(if dense {
                    40.
                } else if short {
                    44.
                } else {
                    50.
                })
                .gap(17.)
                .child(symbol(icon, color, 24.))
                .child(text(label).font(TextStyle::new(19., 520.)).color(color)),
        );
    }
    let heading = |t: &str| {
        row()
            .pt(if dense {
                7.
            } else if short {
                11.
            } else {
                20.
            })
            .pb(if dense {
                2.
            } else if short {
                4.
            } else {
                7.
            })
            .px(13.)
            .child(
                text(t)
                    .font(TextStyle::new(14., 530.))
                    .color(WHITE.alpha(0.63)),
            )
    };
    if settings && s.search.is_none() {
        for &screen in &Screen::ALL[3..] {
            if screen == Screen::Settings {
                list = list.child(heading("Preferences"));
            }
            if screen == Screen::Hardware {
                list = list.child(heading("Device"));
            }
            list = list.child(
                control(
                    screen.key(),
                    screen.label(),
                    s.screen == screen,
                    false,
                    move |st| st.navigate(screen),
                )
                .h(if short { 33. } else { 38. })
                .child(symbol(screen.label(), WHITE.alpha(0.88), 19.))
                .child(
                    text(screen.label())
                        .color(WHITE)
                        .font(TextStyle::new(15., 480.)),
                ),
            );
        }
    } else {
        if let Some(query) = &s.search {
            list = list.child(
                text_input(query, typo::BODY)
                    .key("mode-filter")
                    .label("Search modes")
                    .placeholder("Search modes", WHITE.alpha(0.68))
                    .single_line()
                    .autofocus()
                    .h(42.)
                    .radius(14.)
                    .padding(12.)
                    .fill(WHITE.alpha(0.09))
                    .color(WHITE)
                    .on_edit(|st: &mut AppState| {
                        st.search.get_or_insert_with(|| TextEdit::new(""))
                    }),
            );
        }
        let query = s
            .search
            .as_ref()
            .map(|q| q.text.to_lowercase())
            .unwrap_or_default();
        let mut count = 0;
        for pinned in [true, false] {
            let mut first = true;
            for m in VoiceMode::ALL {
                if s.account.profile().pins.contains(&m) != pinned
                    || !m.title().to_lowercase().contains(query.trim())
                {
                    continue;
                }
                if first {
                    list = list.child(heading(if pinned { "Pinned" } else { "Practice modes" }));
                    first = false;
                }
                count += 1;
                let active = s.screen == Screen::Studio && m == s.session.mode;
                let color = if active {
                    srgb(0xffa185)
                } else {
                    WHITE.alpha(if locked { 0.56 } else { 0.89 })
                };
                list = list.child(
                    control(
                        &format!("mode-{}", m.id()),
                        m.title(),
                        active,
                        false,
                        move |st| {
                            if st.session.session_active {
                                st.select_mode(m);
                                return;
                            }
                            if st.session.mode != m {
                                st.select_mode(m)
                            }
                            st.navigate(Screen::Studio)
                        },
                    )
                    .h(if short { 34. } else { 41. })
                    .gap(14.)
                    .child(symbol(m.id(), color, 20.))
                    .child(
                        text(m.title())
                            .font(TextStyle::new(15.5, 480.))
                            .color(color),
                    ),
                );
            }
        }
        if count == 0 {
            list = list.child(heading("No matching modes"))
        }
    }
    let new_label = if s.confirm_new { "Confirm" } else { "New" };
    let new = control("new-session", new_label, false, locked, |st| {
        #[cfg(windows)]
        if !st.practice.answers.is_empty() && !st.confirm_new {
            st.confirm_new = true;
            return;
        }
        st.forget();
        st.navigate(Screen::Studio)
    })
    .h(48.)
    .px(17.)
    .gap(9.)
    .radius(24.)
    .fill(srgb(if locked { 0x55413f } else { 0xe63c14 }))
    .child(symbol("New", WHITE, 22.))
    .child(text(new_label).font(TextStyle::new(16., 560.)).color(WHITE));
    let search = control(
        "search-modes",
        "Search modes",
        s.search.is_some(),
        locked,
        |st| {
            st.search = if st.search.is_some() {
                None
            } else {
                Some(TextEdit::new(""))
            };
        },
    )
    .child(symbol("Search", WHITE, 23.));
    let docs = control("open-docs", "Documentation", false, false, |st| {
        let mut cmd = if cfg!(windows) {
            std::process::Command::new("explorer.exe")
        } else if cfg!(target_os = "macos") {
            std::process::Command::new("open")
        } else {
            std::process::Command::new("xdg-open")
        };
        if cmd
            .arg("https://rookiepirate71-droid.github.io/open-interview/docs/")
            .spawn()
            .is_err()
        {
            st.account.notice = "Visit rookiepirate71-droid.github.io/open-interview/docs/".into()
        }
    })
    .child(symbol("Docs", WHITE, 22.));
    col()
        .key("sidebar")
        .w(286.)
        .h_full()
        .px(16.)
        .pb(20.)
        .gap(13.)
        .radial_gradient(
            [0.98, 0.31],
            [209., 145.],
            [(0., srgb(0x1b252c)), (1., srgb(0x131315))],
        )
        .child(
            row()
                .h(68.)
                .px(9.)
                .center_y()
                .justify_between()
                .child(
                    row().center_y().gap(10.).child(mark(27.)).child(
                        text("Open Interview")
                            .font(TextStyle::new(17., 640.))
                            .color(WHITE),
                    ),
                )
                .child(toggle(s, WHITE.alpha(0.78))),
        )
        .child(list)
        .child(
            row().center_y().justify_between().px(5.).child(new).child(
                row()
                    .h(48.)
                    .px(5.)
                    .center_y()
                    .radius(24.)
                    .border(1., WHITE.alpha(0.13))
                    .fill(WHITE.alpha(0.075))
                    .child(search)
                    .child(docs),
            ),
        )
}
