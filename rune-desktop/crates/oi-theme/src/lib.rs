//! Brutalist / Historical Editorial Rune theme tokens for Open Interview.
//!
//! Two high-contrast, archival palettes matching Open Interview's distinctive design:
//! - Editorial Parchment (Light): warm archival paper, iron-gall ink, oxblood accent, hairline rules.
//! - Studio Obsidian (Dark): charcoal matte ink, warm bone typography, vermilion-oxblood accent.

use rune::Color;
use rune_kit::Kit;

/// Converts an sRGB hex color (`0xRRGGBB`) to Rune's linear-light `Color`.
pub fn srgb(hex: u32) -> Color {
    let ch = |shift: u32| rune::theme::srgb_decode(((hex >> shift) & 0xff) as f32 / 255.0);
    Color {
        r: ch(16),
        g: ch(8),
        b: ch(0),
        a: 1.0,
    }
}

#[derive(Clone, Copy, Debug)]
pub struct OiPalette {
    pub dark: bool,
    pub bg: Color,
    pub sidebar_bg: Color,
    pub card_bg: Color,
    pub card_alt: Color,
    pub ink: Color,
    pub ink_muted: Color,
    pub ink_faint: Color,
    pub rule: Color,
    pub rule_strong: Color,
    pub accent: Color,
    pub accent_soft: Color,
    pub accent_ink: Color,
    pub ok: Color,
    pub ok_soft: Color,
    pub warn: Color,
    pub warn_soft: Color,
    pub danger: Color,
    pub danger_soft: Color,
    pub hover: Color,
    pub press: Color,
}

impl OiPalette {
    pub fn for_mode(dark: bool) -> Self {
        if dark {
            Self::obsidian()
        } else {
            Self::parchment()
        }
    }

    pub fn parchment() -> Self {
        Self {
            dark: false,
            bg: srgb(0xF3EEE4),
            sidebar_bg: srgb(0xEAE3D5),
            card_bg: srgb(0xFAF7F0),
            card_alt: srgb(0xF0E9DC),
            ink: srgb(0x181614),
            ink_muted: srgb(0x575046),
            ink_faint: srgb(0x8A8174),
            rule: srgb(0xCFC6B5),
            rule_strong: srgb(0x2A2622),
            accent: srgb(0x9E2A2B),
            accent_soft: srgb(0xF2DFDD),
            accent_ink: srgb(0xFAF7F0),
            ok: srgb(0x236246),
            ok_soft: srgb(0xDCF0E5),
            warn: srgb(0x9A5B0B),
            warn_soft: srgb(0xF9EBC8),
            danger: srgb(0xA61E24),
            danger_soft: srgb(0xF8DDDD),
            hover: srgb(0x181614).alpha(0.055),
            press: srgb(0x181614).alpha(0.11),
        }
    }

    pub fn obsidian() -> Self {
        Self {
            dark: true,
            bg: srgb(0x131210),
            sidebar_bg: srgb(0x191715),
            card_bg: srgb(0x1F1C19),
            card_alt: srgb(0x26221E),
            ink: srgb(0xF0EAE0),
            ink_muted: srgb(0xACA498),
            ink_faint: srgb(0x756E65),
            rule: srgb(0x36312B),
            rule_strong: srgb(0x6E655A),
            accent: srgb(0xD9534F),
            accent_soft: srgb(0x3D1E1D),
            accent_ink: srgb(0xFAF7F0),
            ok: srgb(0x52B788),
            ok_soft: srgb(0x183428),
            warn: srgb(0xE9A84C),
            warn_soft: srgb(0x3A2B14),
            danger: srgb(0xF06A6A),
            danger_soft: srgb(0x3E1A1C),
            hover: srgb(0xF0EAE0).alpha(0.06),
            press: srgb(0xF0EAE0).alpha(0.12),
        }
    }

    pub fn kit(self) -> Kit {
        let mut k = Kit::neutral(self.dark);
        k.c.bg_accent = self.accent;
        k.c.border_focus = self.accent;
        k.c.border_base = self.rule;
        k.c.border_strong = self.rule_strong;
        k.c.text_base = self.ink;
        k.c.text_muted = self.ink_muted;
        k.c.text_faint = self.ink_faint;
        k.c.text_contrast = self.accent_ink;
        k.c.surface_raised_base = self.card_bg;
        k.c.layer_02 = self.card_alt;
        k.c.success.fg = self.ok;
        k.c.success.bg = self.ok_soft;
        k.c.success.border = self.ok.alpha(0.35);
        k.c.warning.fg = self.warn;
        k.c.warning.bg = self.warn_soft;
        k.c.warning.border = self.warn.alpha(0.35);
        k.c.danger.fg = self.danger;
        k.c.danger.bg = self.danger_soft;
        k.c.danger.border = self.danger.alpha(0.35);
        k
    }
}

pub mod typo {
    use rune::TextStyle;

    pub const DISPLAY: TextStyle = TextStyle::new(22.0, 750.0);
    pub const H1: TextStyle = TextStyle::new(18.0, 700.0);
    pub const H2: TextStyle = TextStyle::new(14.0, 700.0);
    pub const BODY: TextStyle = TextStyle::new(13.0, 450.0);
    pub const BODY_STRONG: TextStyle = TextStyle::new(13.0, 650.0);
    pub const CAPTION: TextStyle = TextStyle::new(11.5, 500.0);
    pub const MICRO: TextStyle = TextStyle::new(10.5, 650.0);
    pub const MONO: TextStyle = TextStyle::new(12.0, 500.0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_light_and_dark_kits_without_panicking() {
        let light = OiPalette::parchment();
        let dark = OiPalette::obsidian();
        assert!(!light.dark);
        assert!(dark.dark);
        let kl = light.kit();
        let kd = dark.kit();
        assert_ne!(kl.c.text_base, kd.c.text_base);
    }
}
