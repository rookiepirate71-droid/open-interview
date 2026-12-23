//! Native studio and device preferences.
mod preferences;
pub mod screens_a;
pub mod screens_b;
mod sidebar;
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
    let identity = s.account.profile();
    let mut display_name: String = identity.name.chars().take(12).collect();
    if display_name.len() < identity.name.len() {
        display_name.push('…');
    }
    let mut user = row()
        .key(Screen::Profiles.key())
        .role("button")
        .label("Manage profiles")
        .focusable(!locked)
        .center_y()
        .gap(8.)
        .h(42.)
        .px(6.)
        .radius(21.)
        .child(preferences::initials(identity, 31.))
        .child(
            text(display_name)
                .font(TextStyle::new(14., 550.))
                .color(p.ink),
        )
        .child(sidebar::symbol("Down", p.ink_muted, 15.));
    if !locked {
        user = user
            .hover(p.hover)
            .on_press(|st: &mut AppState| st.navigate(Profiles));
    }
    let mut title = row().center_y().gap(14.);
    if s.compact {
        title = title.child(sidebar::toggle(s, p.ink_muted));
    }
    title = title.child(
        text(match s.screen {
            Studio => s.session.mode.title(),
            Models => "Model library",
            _ => s.screen.label(),
        })
        .font(TextStyle::new(19., 600.))
        .color(p.ink),
    );
    if s.screen == Studio {
        title = title.child(studio::pin(s, p));
    }
    let appearance = row()
        .key("toggle-theme")
        .role("button")
        .label(if p.dark {
            "Use light theme"
        } else {
            "Use dark theme"
        })
        .focusable(true)
        .center()
        .size(38., 38.)
        .radius(19.)
        .hover(p.hover)
        .on_press(|st: &mut AppState| {
            st.dark_mode = !st.dark_mode;
            st.persist()
        })
        .child(sidebar::symbol(
            if p.dark { "Sun" } else { "Moon" },
            p.ink,
            20.,
        ));
    let header = row()
        .key("menu-bar")
        .w_full()
        .h(68.)
        .px(25.)
        .center_y()
        .justify_between()
        .child(title)
        .child(
            row()
                .key("account-menu")
                .center_y()
                .gap(12.)
                .child(appearance)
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
    if !s.account.error.is_empty() {
        content = content.child(note(&s.account.error, p.danger));
    }
    if !s.account.notice.is_empty() {
        content = content.child(note(&s.account.notice, p.ink));
    }
    if settings && !s.status_toast.is_empty() {
        content = content.child(note(&s.status_toast, p.ink_muted));
    }
    content = content.child(if s.screen == Studio {
        active
    } else {
        row().w_full().center().child(active.max_w(820.))
    });
    let mut shell = row().key("root-shell").w_full().h_full().fill(p.bg);
    if !s.compact {
        shell = shell.child(sidebar::sidebar(s, settings, cx.window_size().1));
    }
    let studio = shell.child(
        col()
            .grow(1.)
            .shrink()
            .h_full()
            .child(header)
            .child(content),
    );
    if let Some(intro) = &s.opening {
        if cx.system_reduced_motion() || cx.is_reduced_motion() || s.account.saved.still {
            return studio.on_mount(|s: &mut AppState, _| s.opening = None);
        }
        return intro.view(studio);
    }
    studio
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
