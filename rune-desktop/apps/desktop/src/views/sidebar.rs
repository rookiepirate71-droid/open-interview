use super::*;
use oi_voice_core::VoiceMode;
use rune::{Shape, TextEdit, canvas, text_input};
const WHITE: Color = Color::WHITE;

fn symbol(kind: &str, c: Color) -> El {
    let mut shape = Shape::new();
    let mut path = |pts: Vec<[f32; 2]>| shape = std::mem::take(&mut shape).stroke(pts, 1.7, c);
    let circle = |x: f32, y: f32, r: f32| {
        (0..=32)
            .map(|i| {
                let a = i as f32 * std::f32::consts::TAU / 32.;
                [x + r * a.cos(), y + r * a.sin()]
            })
            .collect()
    };
    match kind {
        "Studio" => path(vec![
            [2., 8.],
            [10., 1.],
            [18., 8.],
            [18., 18.],
            [13., 18.],
            [13., 12.],
            [7., 12.],
            [7., 18.],
            [2., 18.],
            [2., 8.],
        ]),
        "Profiles" => {
            path(circle(10., 5.8, 4.));
            path(vec![
                [2., 19.],
                [3., 15.],
                [6., 13.],
                [14., 13.],
                [17., 15.],
                [18., 19.],
            ])
        }
        "Models" => {
            for x in [5., 15.] {
                for y in [5., 15.] {
                    path(circle(x, y, 3.2))
                }
            }
        }
        "Settings" => {
            path(circle(10., 10., 3.));
            path(
                (0..=24)
                    .map(|i| {
                        let a = i as f32 * std::f32::consts::TAU / 24.;
                        let r = if (i + 1) % 4 < 2 { 9. } else { 7. };
                        [10. + r * a.cos(), 10. + r * a.sin()]
                    })
                    .collect(),
            )
        }
        "Search" => {
            path(circle(8., 8., 6.));
            path(vec![[12., 12.], [18., 18.]])
        }
        "Docs" => path(vec![
            [10., 5.],
            [2., 3.],
            [2., 16.],
            [10., 18.],
            [18., 16.],
            [18., 3.],
            [10., 5.],
            [10., 18.],
        ]),
        "New" => {
            path(vec![[10., 3.], [10., 17.]]);
            path(vec![[3., 10.], [17., 10.]])
        }
        _ => path(vec![
            [2., 8.],
            [2., 12.],
            [6., 12.],
            [6., 4.],
            [6., 16.],
            [10., 16.],
            [10., 2.],
            [10., 18.],
            [14., 18.],
            [14., 6.],
            [14., 14.],
            [18., 14.],
            [18., 8.],
        ]),
    }
    canvas(shape).size(20., 20.)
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
        .radius(12.)
        .fill(WHITE.alpha(if selected { 0.13 } else { 0. }))
        .motion(motion::SNAPPY);
    if locked {
        btn
    } else {
        btn.hover(WHITE.alpha(0.08))
            .press(WHITE.alpha(0.15))
            .on_press(f)
    }
}

pub fn sidebar(s: &AppState, settings: bool) -> El {
    let locked = s.session.session_active;
    let mut logo = row().gap(2.).center_y();
    for h in [8., 15., 23., 21., 15., 8.] {
        logo = logo.child(el().w(3.).h(h).radius(2.).fill(srgb(0xff5733)));
    }
    let mut list = col()
        .grow(1.)
        .min_h(0.)
        .gap(3.)
        .scroll(ScrollSpec::default());
    let muted = WHITE.alpha(0.68);
    for (screen, label) in [
        (Screen::Studio, "Studio"),
        (Screen::Profiles, "Profiles"),
        (Screen::Models, "Models"),
        (Screen::Settings, "Settings"),
    ] {
        let active = screen == s.screen || (screen == Screen::Settings && settings);
        let key = if screen == Screen::Settings {
            "open-settings"
        } else {
            screen.key()
        };
        let ink = if locked && !active {
            WHITE.alpha(0.48)
        } else {
            WHITE
        };
        list = list.child(
            control(key, label, active, locked, move |st| st.navigate(screen))
                .h(43.)
                .child(symbol(label, ink))
                .child(text(label).font(TextStyle::new(16., 590.)).color(ink)),
        );
    }
    let heading = |t: &str| {
        row()
            .pt(16.)
            .pb(6.)
            .px(12.)
            .child(text(t).font(typo::BODY_STRONG).color(muted))
    };
    if settings && s.search.is_none() {
        list = list.child(heading("Preferences"));
        for &screen in &Screen::ALL[3..] {
            list = list.child(
                control(
                    screen.key(),
                    screen.label(),
                    s.screen == screen,
                    false,
                    move |st| st.navigate(screen),
                )
                .child(text(screen.label()).color(WHITE).font(typo::BODY)),
            );
        }
    } else {
        if let Some(query) = &s.search {
            list = list.child(
                text_input(query, typo::BODY)
                    .key("mode-filter")
                    .label("Search modes")
                    .placeholder("Search modes", muted)
                    .single_line()
                    .h(38.)
                    .radius(12.)
                    .padding(10.)
                    .fill(WHITE.alpha(0.12))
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
                count += 1;
                if first {
                    list = list.child(heading(if pinned { "Pinned" } else { "Practice" }));
                    first = false
                }
                let active = s.screen == Screen::Studio && m == s.session.mode;
                let color = if active {
                    srgb(0xff997b)
                } else {
                    WHITE.alpha(0.87)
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
                    .h(34.)
                    .child(el().size(7., 7.).radius(4.).fill(if active {
                        color
                    } else {
                        WHITE.alpha(0.27)
                    }))
                    .child(text(m.title()).font(typo::BODY).color(color)),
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
    .radius(21.)
    .fill(srgb(if locked { 0x55413f } else { 0xe14420 }))
    .child(symbol("New", WHITE))
    .child(text(new_label).font(typo::BODY_STRONG).color(WHITE));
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
    .child(symbol("Search", WHITE));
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
    .child(symbol("Docs", WHITE));
    col()
        .key("sidebar")
        .w(246.)
        .h_full()
        .px(14.)
        .pb(18.)
        .gap(12.)
        .linear_gradient(
            1.12,
            [
                (0., srgb(0x302c2b)),
                (0.45, srgb(0x171719)),
                (0.76, srgb(0x1e2429)),
                (1., srgb(0x131316)),
            ],
        )
        .child(
            row().h(64.).px(10.).gap(10.).center_y().child(logo).child(
                text("Open Interview")
                    .font(TextStyle::new(17., 710.))
                    .color(WHITE),
            ),
        )
        .child(list)
        .child(
            row().center_y().justify_between().child(new).child(
                row()
                    .radius(20.)
                    .fill(WHITE.alpha(0.095))
                    .child(search)
                    .child(docs),
            ),
        )
}
