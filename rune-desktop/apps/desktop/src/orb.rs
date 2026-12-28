//! A shared Rune texture. The speech worker supplies energy, never raw microphone data.
use rune::Pixels;

const N: u32 = 384;
pub struct Orb {
    pub pixels: Pixels,
    pub level: f32,
    phase: f32,
}

impl Default for Orb {
    fn default() -> Self {
        Self {
            pixels: Pixels::from_rgba(N, N, render(0., 0., false)),
            level: 0.,
            phase: 0.,
        }
    }
}

impl Orb {
    pub fn reset(&mut self) {
        self.level = 0.;
        self.phase = 0.;
        self.pixels.set(N, N, render(0., 0., false));
    }

    #[cfg(windows)]
    pub fn sample(&mut self, raw: u8, input: bool, still: bool) {
        let target = (raw.min(100) as f32 / 100.).sqrt();
        self.level += (target - self.level) * if target > self.level { 0.53 } else { 0.18 };
        if !still {
            self.phase += 0.032 + self.level * 0.057;
            self.pixels.set(N, N, render(self.phase, self.level, input));
        }
    }
}

fn render(t: f32, level: f32, input: bool) -> Vec<u8> {
    let mut buf = vec![0; (4 * N * N) as usize];
    let radius = 0.778 + 0.098 * level;
    let (sn, cs) = (t * 0.37).sin_cos();
    for (i, px) in buf.chunks_exact_mut(4).enumerate() {
        let x = (2. * (i as u32 % N) as f32 + 1.) / N as f32 - 1.;
        let y = (2. * (i as u32 / N) as f32 + 1.) / N as f32 - 1.;
        let d = x * x + y * y;
        let a = x * cs - y * sn;
        let b = x * sn + y * cs;
        let ripple = (0.045 + level * 0.085) * (a * a - 3. * b * b) * a
            + 0.036 * (4. * b + t).sin() * (3. * a - t * 0.7).cos();
        let edge = radius + ripple;
        let q = d / (edge * edge);
        if q > 1.01 {
            let shadow = 1. - ((x * 1.75).powi(2) + ((y - 0.895) * 10.).powi(2));
            if shadow > 0. {
                px.copy_from_slice(&[132, 50, 25, (shadow.powi(2) * 28.) as u8]);
            }
            continue;
        }
        let z = (1. - q).max(0.).sqrt();
        let u = a + 0.38 * (b * 4.1 + z * 3.3 + t).sin();
        let v = b + 0.31 * (u * 4.4 + z * 2.7 - t * 0.69).cos();
        let wave = 0.5 + 0.5 * (v * 6.7 + z * 5. + t * 0.8).sin();
        let light =
            (0.50 - y * 0.48 - x * 0.21 + 0.28 * (u * 5. + t).sin() - 0.23 * wave).clamp(0., 1.);
        let rim = (1. - z).powi(3);
        let gloss = (0.83 * z - 0.42 * x - 0.37 * y).max(0.).powi(30);
        let shine = 0.42 * rim + gloss * 0.55 + wave.powi(18) * 0.17 + 0.15 * (1. - z);
        let grain = ((i as u32).wrapping_mul(2654435761) >> 28) as f32 * 0.37 - 2.8;
        let hi = light.powi(2);
        let red = 153. + light * 255. + 30. * wave;
        let green = 20. + hi * 180. + 38. * wave;
        let blue = 8. + hi * 113. + 40. * wave + 36. * (1. - light);
        let rgb = if input {
            [blue + 15., green + 47., red - 18.]
        } else {
            [red, green, blue]
        };
        for c in 0..3 {
            px[c] = (rgb[c] + (255. - rgb[c].min(255.)) * shine + grain) as u8
        }
        px[3] = ((1.01 - q) * 15000.) as u8;
    }
    // Stable seeds trace the same moving surface as the liquid. Microphone
    // and playback energy lift the motes off the rim without a second timer.
    let mut seed = 14755u32;
    let mut rand = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        seed as f32 / u32::MAX as f32
    };
    for _ in 0..2200 {
        let angle = rand() * std::f32::consts::TAU + t * 0.19;
        let (dy, dx) = angle.sin_cos();
        let a = radius * (dx * cs - dy * sn);
        let b = radius * (dx * sn + dy * cs);
        let edge = radius
            + (0.045 + level * 0.085) * (a * a - 3. * b * b) * a
            + 0.036 * (4. * b + t).sin() * (3. * a - t * 0.7).cos();
        let out = rand();
        let r = edge - 0.014
            + out.powi(2) * (0.10 + 0.062 * level) * (1. + 0.36 * (angle * 5. - t).cos());
        let fade = (1. - out * 0.69) * ((1. - r) * 16.).clamp(0., 1.);
        let alpha = ((0.22 + 0.78 * rand()) * fade * (120. + 114. * level)) as u8;
        if r >= 1. || alpha < 8 {
            continue;
        }
        let x = ((1. + r * dx) * 0.5 * N as f32) as usize;
        let y = ((1. + r * dy) * 0.5 * N as f32) as usize;
        let j = (y * N as usize + x) * 4;
        if buf[j + 3] < alpha {
            let ink = if input {
                [70, 155, 255, alpha]
            } else {
                [255, 91, 51, alpha]
            };
            buf[j..j + 4].copy_from_slice(&ink);
        }
    }
    buf
}
