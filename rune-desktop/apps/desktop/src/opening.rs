//! A one-shot, display-paced handoff to the studio. No timer thread or input behind the film.
use crate::state::AppState;
use rune::{
    Color, El, ElementShader, Image, ImageCache, ImageLimits, SurfaceFit, TextStyle, Tx, col, el,
    text,
};
use std::{sync::Arc, time::Duration};

const LENGTH: f64 = 3.02;
pub struct Opening {
    frame: Image,
    start: Option<f64>,
    time: f32,
}

impl Opening {
    pub fn new() -> Self {
        let frame = ImageCache::new(Arc::new(|| {})).load_with_limits(
            &include_bytes!("../assets/voices.webp")[..],
            ImageLimits::new().with_stream_animations_over(4 * 1024 * 1024),
        );
        Self {
            frame,
            start: None,
            time: 0.,
        }
    }

    pub fn view(&self, studio: El) -> El {
        let f = ((self.time - 1.66) / 0.29)
            .min((2.57 - self.time) / 0.23)
            .clamp(0., 1.);
        let opacity = f * f * (3. - 2. * f);
        let scene = el()
            .absolute(0., 0.)
            .w_full()
            .h_full()
            .fill(oi_theme::srgb(0x06070f))
            .pixels_fit(self.frame.pixels(), SurfaceFit::Fit)
            .shader(ElementShader::new(include_str!("opening.wgsl")).uniform_f32(self.time));
        let curtain = col()
            .key("opening")
            .absolute(0., 0.)
            .w_full()
            .h_full()
            .center()
            .role("button")
            .label("Open Interview. Skip opening")
            .focusable(true)
            .on_press(|s: &mut AppState| s.opening = None)
            .on_mount(|s: &mut AppState, tx| {
                if let Some(intro) = &mut s.opening {
                    intro.start = Some(tx.clock());
                    tx.wake_after(Duration::ZERO);
                }
            })
            .child(scene.opacity(((LENGTH as f32 - self.time) / 0.18).clamp(0., 1.)))
            .child(
                col().center().gap(16.).pt(112.).opacity(opacity).child(
                    text("Open Interview")
                        .font(TextStyle::new(37., 630.))
                        .color(Color::WHITE),
                ),
            )
            .child(
                text("Esc to skip")
                    .font(TextStyle::new(12., 510.))
                    .color(Color::WHITE.alpha(0.72))
                    .opacity(((2.39 - self.time) / 0.23).clamp(0., 1.))
                    .pin(None, None, Some(26.), Some(21.)),
            );
        el().key("opening-stage")
            .w_full()
            .h_full()
            .child(studio.inert())
            .child(curtain)
    }
}

pub fn poll(s: &mut AppState, now: f64, tx: &mut Tx) -> bool {
    let Some(intro) = &mut s.opening else {
        return false;
    };
    let Some(start) = intro.start else {
        return false;
    };
    let elapsed = now - start;
    if elapsed >= LENGTH {
        s.opening = None;
        tx.instant();
        return true;
    }
    intro.time = elapsed as f32;
    tx.instant();
    tx.wake_after(Duration::ZERO);
    true
}
