//! Native studio and device preferences.
mod preferences;
pub mod screens_a;
pub mod screens_b;
mod studio;
use crate::state::{AppState, Screen};
use oi_theme::{OiPalette, srgb, typo};
use rune::tok::motion;
use rune::{Color, Cx, El, ScrollSpec, TextStyle, col, el, row, text};

pub fn root_view(s: &AppState, cx: &mut Cx<AppState>) -> El {
    use Screen::*;
    let p = OiPalette::for_mode(s.dark_mode);
    let k = p.kit();
    let hair = 1. / cx.env().scale.max(1.);
    let active = match s.screen {
        Studio => studio::view(s, p, hair, cx.window_size().1),
        Hardware => screens_a::hardware_view(s, p, &k, hair),
        Installer => screens_a::installer_view(s, p, &k, hair),
        Byok => screens_b::byok_view(s, p, &k, hair),
        Monitor => screens_b::monitor_view(s, p, &k, hair),
        Updates => screens_b::updates_view(s, p, &k, hair),
        _ => preferences::view(s, p, hair),
    };
    let settings = Screen::ALL[3..].contains(&s.screen);
    let locked = s.session.session_active;
    let mut menu = row().gap(4.).center_y();
    for tab in [Studio, Profiles, Models, Settings] {
        let selected = if tab == Settings {
            settings
        } else {
            s.screen == tab
        };
        menu = menu.child(tab_button(
            tab,
            if tab == Settings {
                "Settings"
            } else {
                tab.label()
            },
            selected,
            p,
            locked,
        ));
    }
    let mut logo = row().gap(2.).center_y();
    for h in [9., 17., 24., 21., 14., 8.] {
        logo = logo.child(el().w(3.).h(h).radius(2.).fill(srgb(0xeb3816)));
    }
    let identity = s.account.profile();
    let mut user = row()
        .key("account-menu")
        .role("button")
        .label("Manage profiles")
        .focusable(!locked)
        .center_y()
        .gap(9.)
        .radius(20.)
        .child(preferences::initials(identity, 34.))
        .child(
            text(identity.name.chars().take(12).collect::<String>())
                .font(typo::BODY_STRONG)
                .color(p.ink),
        );
    if !locked {
        user = user
            .hover(p.hover)
            .on_press(|st: &mut AppState| st.navigate(Profiles));
    }
    let header = row()
        .key("menu-bar")
        .w_full()
        .h(72.)
        .px(30.)
        .center_y()
        .justify_between()
        .child(
            row().gap(10.).center_y().child(logo).child(
                text("Open Interview")
                    .font(TextStyle::new(18., 760.))
                    .color(p.ink),
            ),
        )
        .child(menu)
        .child(
            row()
                .center_y()
                .gap(14.)
                .child(action_button(
                    "toggle-theme",
                    if p.dark { "Light" } else { "Dark" },
                    false,
                    p,
                    hair,
                    |st| {
                        st.dark_mode = !st.dark_mode;
                        st.persist()
                    },
                ))
                .child(user),
        );
    let mut content = col()
        .key(format!("page-{:?}", s.screen))
        .grow(1.)
        .min_h(0.)
        .scroll(ScrollSpec::default())
        .px(32.)
        .pt(18.)
        .pb(30.)
        .gap(14.);
    if s.screen != Studio {
        content = content.child(
            text(s.screen.label())
                .font(TextStyle::new(28., 700.))
                .color(p.ink),
        );
    }
    if !s.account.error.is_empty() {
        content = content.child(note(&s.account.error, p.danger));
    }
    if !s.account.notice.is_empty() {
        content = content.child(note(&s.account.notice, p.ink));
    }
    if settings && !s.status_toast.is_empty() {
        content = content.child(note(&s.status_toast, p.ink_muted));
    }
    content = content.child(active);
    let mut body = row().w_full().min_h(0.).grow(1.);
    if settings {
        let mut list = col()
            .w(194.)
            .pt(26.)
            .px(12.)
            .gap(5.)
            .scroll(ScrollSpec::default());
        for &tab in &Screen::ALL[3..] {
            list = list.child(tab_button(tab, tab.label(), tab == s.screen, p, false));
        }
        body = body.child(list).child(el().w(hair).h_full().fill(p.rule));
    }
    col()
        .key("root-shell")
        .w_full()
        .h_full()
        .fill(p.bg)
        .child(header)
        .child(el().w_full().h(hair).fill(p.rule))
        .child(body.child(content))
}

fn tab_button(screen: Screen, label: &str, selected: bool, p: OiPalette, locked: bool) -> El {
    let top_settings = screen == Screen::Settings && label == "Settings";
    let mut button = row()
        .key(if top_settings {
            "open-settings"
        } else {
            screen.key()
        })
        .role("button")
        .label(label)
        .checked(selected)
        .focusable(!locked)
        .h(37.)
        .px(16.)
        .center()
        .radius(19.)
        .fill(if selected { p.ink } else { Color::TRANSPARENT })
        .motion(motion::SNAPPY)
        .child(text(label).font(typo::BODY_STRONG).color(if selected {
            p.bg
        } else if locked {
            p.ink_faint
        } else {
            p.ink_muted
        }));
    if !locked {
        button = button
            .hover(p.hover)
            .on_press(move |st: &mut AppState| st.navigate(screen));
    }
    button
}
fn note(msg: &str, color: Color) -> El {
    text(msg).font(typo::BODY).color(color).w_full().wrap()
}

pub fn panel(key: &str, title: &str, p: OiPalette, hair: f32, body: El) -> El {
    col()
        .key(key)
        .w_full()
        .fill(p.card_bg)
        .border(hair, p.rule)
        .radius(16.0)
        .padding(20.0)
        .gap(12.0)
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(text(title).font(typo::H2).color(p.ink)),
        )
        .child(el().w_full().h(hair).fill(p.rule))
        .child(body)
}

pub fn stat_card(
    key: &str,
    label: &str,
    value: String,
    detail: String,
    p: OiPalette,
    hair: f32,
) -> El {
    col()
        .key(key)
        .grow(1.0)
        .shrink()
        .fill(p.card_alt)
        .border(hair, p.rule)
        .radius(16.0)
        .padding(14.0)
        .gap(4.0)
        .child(text(label).font(typo::MICRO).color(p.ink_faint))
        .child(text(value).font(typo::H1).color(p.ink))
        .child(
            text(detail)
                .font(typo::CAPTION)
                .color(p.ink_muted)
                .wrap()
                .w_full(),
        )
}

pub fn action_button(
    key: &str,
    label: &str,
    primary: bool,
    p: OiPalette,
    hair: f32,
    on_press: impl Fn(&mut AppState) + 'static,
) -> El {
    row()
        .key(key)
        .role("button")
        .label(label)
        .focusable(true)
        .h(34.0)
        .px(14.0)
        .center()
        .radius(16.0)
        .fill(if primary { p.accent } else { p.card_bg })
        .border(hair, if primary { p.accent } else { p.rule_strong })
        .hover(if primary {
            Color::WHITE.alpha(0.1)
        } else {
            p.hover
        })
        .press(p.press)
        .motion(motion::SNAPPY)
        .on_press(on_press)
        .child(text(label).font(typo::BODY_STRONG).color(if primary {
            p.accent_ink
        } else {
            p.ink
        }))
}

pub fn kv_row(label: &str, value: String, p: OiPalette) -> El {
    row()
        .w_full()
        .justify_between()
        .center_y()
        .gap(12.0)
        .child(text(label).font(typo::BODY).color(p.ink_muted))
        .child(
            text(value)
                .font(typo::BODY_STRONG)
                .color(p.ink)
                .wrap()
                .shrink(),
        )
}
