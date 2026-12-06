//! Master Rune desktop shell: brutalist archival sidebar, top bar, footer toast, and screen router.

pub mod screens_a;
pub mod screens_b;

use crate::state::{APP_VERSION, AppState, Screen};
use oi_theme::{OiPalette, typo};
use rune::tok::motion;
use rune::{Color, Cx, El, ScrollSpec, col, el, row, text};
use rune_kit::{Badge, BadgeVariant, Kit};

pub fn root_view(s: &AppState, cx: &mut Cx<AppState>) -> El {
    let p = OiPalette::for_mode(s.dark_mode);
    let k = p.kit();
    let hair = 1.0 / cx.env().scale.max(1.0);

    let active_content = match s.screen {
        Screen::Studio => screens_a::studio_view(s, p, &k, hair),
        Screen::Hardware => screens_a::hardware_view(s, p, &k, hair),
        Screen::Installer => screens_a::installer_view(s, p, &k, hair),
        Screen::Byok => screens_b::byok_view(s, p, &k, hair),
        Screen::Monitor => screens_b::monitor_view(s, p, &k, hair),
        Screen::Updates => screens_b::updates_view(s, p, &k, hair),
    };

    row()
        .key("root-shell")
        .w_full()
        .h_full()
        .fill(p.bg)
        .child(sidebar(s, p, &k, hair))
        .child(el().w(hair).h_full().fill(p.rule))
        .child(
            col()
                .key("main-column")
                .grow(1.0)
                .shrink()
                .h_full()
                .child(top_bar(s, p, &k, hair))
                .child(el().w_full().h(hair).fill(p.rule))
                .child(
                    col()
                        .key("content-scroll")
                        .grow(1.0)
                        .min_h(0.0)
                        .scroll(ScrollSpec::default())
                        .padding(24.0)
                        .gap(18.0)
                        .child(active_content),
                )
                .child(el().w_full().h(hair).fill(p.rule))
                .child(footer_bar(s, p)),
        )
}

fn sidebar(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let brand = col()
        .key("masthead")
        .px(18.0)
        .pt(20.0)
        .pb(16.0)
        .gap(6.0)
        .child(el().w(34.0).h(3.0).fill(p.accent))
        .child(text("OPEN INTERVIEW").font(typo::H1).color(p.ink))
        .child(
            text(format!("RUNE NATIVE · v{APP_VERSION}"))
                .font(typo::MICRO)
                .color(p.ink_muted),
        );

    let mut nav = col().key("sidebar-nav").px(10.0).gap(4.0).grow(1.0);
    for screen in Screen::ALL {
        let selected = s.screen == screen;
        let item = row()
            .key(screen.key())
            .role("button")
            .label(screen.label())
            .checked(selected)
            .focusable(true)
            .h(38.0)
            .px(12.0)
            .gap(10.0)
            .center_y()
            .radius(4.0)
            .fill(if selected {
                p.card_bg
            } else {
                Color::TRANSPARENT
            })
            .border(
                if selected { hair } else { 0.0 },
                if selected {
                    p.rule_strong
                } else {
                    Color::TRANSPARENT
                },
            )
            .hover(if selected {
                Color::TRANSPARENT
            } else {
                p.hover
            })
            .press(p.press)
            .motion(motion::SNAPPY)
            .on_press(move |st: &mut AppState| {
                st.screen = screen;
            })
            .child(
                text(screen.index_code())
                    .font(typo::MONO)
                    .color(if selected { p.accent } else { p.ink_faint }),
            )
            .child(
                text(screen.label())
                    .font(if selected {
                        typo::BODY_STRONG
                    } else {
                        typo::BODY
                    })
                    .color(if selected { p.ink } else { p.ink_muted }),
            );
        nav = nav.child(item);
    }

    let consent_badge = Badge::new(if s.vault.state().cloud_audio_consent {
        "CLOUD CONSENT: ON"
    } else {
        "LOCAL-ONLY · FAIL-CLOSED"
    })
    .variant(if s.vault.state().cloud_audio_consent {
        BadgeVariant::Warning
    } else {
        BadgeVariant::Success
    })
    .mono()
    .build(k);

    let gw_text = if s.gateway.reachable {
        "Gateway: Live"
    } else {
        "Gateway: Offline"
    };
    let status_box = col()
        .key("sidebar-status")
        .px(14.0)
        .py(12.0)
        .gap(6.0)
        .fill(p.card_alt)
        .border(hair, p.rule)
        .radius(4.0)
        .child(
            text(s.recommendation.tier.short_badge())
                .font(typo::MICRO)
                .color(p.accent),
        )
        .child(
            text(format!(
                "{} cores · {:.1} GiB RAM",
                s.hardware.cpu_cores,
                s.hardware.ram_total_mib as f64 / 1024.0
            ))
            .font(typo::CAPTION)
            .color(p.ink),
        )
        .child(text(gw_text).font(typo::CAPTION).color(p.ink_muted))
        .child(consent_badge);

    col()
        .key("sidebar")
        .w(244.0)
        .h_full()
        .fill(p.sidebar_bg)
        .child(brand)
        .child(el().w_full().h(hair).fill(p.rule))
        .child(el().h(10.0))
        .child(nav)
        .child(col().px(10.0).pb(12.0).child(status_box))
}

fn top_bar(s: &AppState, p: OiPalette, k: &Kit, hair: f32) -> El {
    let theme_label = if s.dark_mode { "Parchment" } else { "Obsidian" };
    let theme_btn = action_button("toggle-theme", theme_label, false, p, hair, |st| {
        st.dark_mode = !st.dark_mode;
        st.status_toast = if st.dark_mode {
            "Switched to Studio Obsidian theme.".to_string()
        } else {
            "Switched to Editorial Parchment theme.".to_string()
        };
    });

    let mode_badge = Badge::new(format!(
        "{} · {}",
        s.session.mode.title().to_uppercase(),
        if s.session.session_active {
            "LOCKED LIVE"
        } else {
            "READY"
        }
    ))
    .variant(if s.session.session_active {
        BadgeVariant::Accent
    } else {
        BadgeVariant::Neutral
    })
    .standard()
    .mono()
    .build(k);

    row()
        .key("top-bar")
        .w_full()
        .h(54.0)
        .px(24.0)
        .center_y()
        .justify_between()
        .fill(p.card_bg)
        .child(text(s.screen.heading()).font(typo::H2).color(p.ink))
        .child(
            row()
                .gap(10.0)
                .center_y()
                .child(mode_badge)
                .child(theme_btn),
        )
}

fn footer_bar(s: &AppState, p: OiPalette) -> El {
    row()
        .key("footer-bar")
        .w_full()
        .h(34.0)
        .px(24.0)
        .center_y()
        .justify_between()
        .fill(p.sidebar_bg)
        .child(
            text(s.status_toast.clone())
                .font(typo::CAPTION)
                .color(p.ink_muted),
        )
        .child(
            text("ZERO ELECTRON · NATIVE RUNE GPU · #![forbid(unsafe_code)]")
                .font(typo::MICRO)
                .color(p.ink_faint),
        )
}

pub fn panel(key: &str, title: &str, p: OiPalette, hair: f32, body: El) -> El {
    col()
        .key(key)
        .w_full()
        .fill(p.card_bg)
        .border(hair, p.rule)
        .radius(4.0)
        .padding(18.0)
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
        .radius(4.0)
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
    on_press: fn(&mut AppState),
) -> El {
    row()
        .key(key)
        .role("button")
        .label(label)
        .focusable(true)
        .h(34.0)
        .px(14.0)
        .center()
        .radius(4.0)
        .fill(if primary { p.accent } else { p.card_alt })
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
        .child(text(value).font(typo::BODY_STRONG).color(p.ink))
}
