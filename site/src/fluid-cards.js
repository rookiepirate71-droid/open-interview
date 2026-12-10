/** Full-card liquid halftone renderer adapted from Rune · Living ASCII Cards.html. */
export const FLUID_CARD_DATA = [
  {
    slug: "rune-desktop",
    shortTitle: "Rune Desktop",
    stat: "34 / 34",
    sub: "Rust tests, 0 unsafe, 0 Electron",
    title: "Native Rust Rune Desktop",
    desc: "Replaces the Electron shell with six memory-safe Rust crates rendered directly over Vulkan/wgpu.",
    steps: [
      "Routes default dev, build, start, and package scripts through run-rune-desktop.mjs.",
      "Draws six native screens in Rice Paper and Sumi Ink without Chromium memory overhead.",
      "Verifies signed SHA-256 .tar.gz updates over HTTP with tamper rejection and .bak rollback.",
    ],
    proofLeft: "35/35 Cargo, 0 clippy",
    proofRight: "Release v0.2.0-rune",
    turntableSrc: "./public/3d/turntable-01-rune-desktop.webp",
    stillSrc: "./public/3d/card-01-rune-desktop.png",
  },
  {
    slug: "duplex-voice",
    shortTitle: "Duplex Voice",
    stat: "9.84 GiB",
    sub: "59.38 ms p95 on single NVIDIA L4",
    title: "Continuous NF4 Full-Duplex Core",
    desc: "CPU-first 4-bit NormalFloat quantization streams 80 ms full-duplex frames inside a 15 GiB cap.",
    steps: [
      "Quantizes main transformer layers to NF4 while keeping audio output heads full precision.",
      "Sustains B=2 synchronized shared-weight streams at 66.49 ms p95 and 11.37 GiB.",
      "Guards frame pacing with a 20-frame injection spacing limiter so live context never stalls audio.",
    ],
    proofLeft: "11/11 CUDA suite, 659 s",
    proofRight: "Offline Whisper verified",
    turntableSrc: "./public/3d/turntable-02-duplex-voice.webp",
    stillSrc: "./public/3d/card-02-duplex-voice.png",
  },
  {
    slug: "evidence-rubric",
    shortTitle: "Evidence Rubric",
    stat: "100% Cited",
    sub: "Zero emotion, accent, or trait scoring",
    title: "Verbatim Evidence-Cited Scoring",
    desc: "Builds structured competencies from your job posting and drops any claim lacking a verbatim quote.",
    steps: [
      "Converts role requirements into an editable, transparent rubric before recording starts.",
      "Binds every competency mark directly to exact candidate words in the transcript.",
      "Keeps duplex final-answer scoring fail-closed until a verified heard-question ASR gate lands.",
    ],
    proofLeft: "Non-scoring acoustic boundary",
    proofRight: "59/59 Vitest verified",
    turntableSrc: "./public/3d/turntable-03-evidence-rubric.webp",
    stillSrc: "./public/3d/card-03-evidence-rubric.png",
  },
  {
    slug: "aead-vault",
    shortTitle: "AEAD Vault",
    stat: "0 Unsafe",
    sub: "ChaCha20-Poly1305, HKDF-SHA256, zeroize",
    title: "Audited Vault & Local Loopback",
    desc: "Phase 1 hardening replaces legacy XOR with audited AEAD encryption, mandatory SHA-256, and span TTLs.",
    steps: [
      "Derives per-provider keys with HKDF-SHA256, random 96-bit OS nonces, and AAD provider binding.",
      "Wipes plaintext buffers with zeroize, writes atomically at 0600, and rejects swapped AAD.",
      "Enforces 64-hex SHA-256 and HTTPS-only DirectFile downloads in oi-installer.",
    ],
    proofLeft: "10/10 adversarial tests",
    proofRight: "0 leaks in 429 files",
    turntableSrc: "./public/3d/turntable-04-vault-privacy.webp",
    stillSrc: "./public/3d/card-04-vault-privacy.png",
  },
  {
    slug: "six-modes",
    shortTitle: "Six Modes",
    stat: "6 Modes",
    sub: "Loopback default, opt-in cloud consent",
    title: "Unified Local & Opt-In Cloud Router",
    desc: "Preserves offline Ollama, whisper.cpp, and Piper alongside full-duplex NF4 and consent-gated cloud APIs.",
    steps: [
      "Runs offline sequential speech on CPU laptops near 695-735 MiB RSS with zero egress.",
      "Requires explicit per-session cloud consent before calling OpenAI Realtime, Sarvam, or Gnani.",
      "Redacts external system prompts and fails closed when browser echo cancellation drops.",
    ],
    proofLeft: "124/124 pytest, 9/9 CPU",
    proofRight: "Sequential baseline intact",
    turntableSrc: "./public/3d/turntable-05-six-modes.webp",
    stillSrc: "./public/3d/card-05-six-modes.png",
  },
  {
    slug: "ivy-vision",
    shortTitle: "Ivy Vision",
    stat: "$0.0025",
    sub: "6/6 live clips in 79.7 s via Ivy MCP",
    title: "Interlatent Ivy Visual Context",
    desc: "Extracts observable screen-state spans and TypeSafe Jev QA for the duplex runtime without scoring traits.",
    steps: [
      "Measures brightness, motion energy, Canny edge density, and scene cuts across clips.",
      "Scores UI readability and product visibility via TypeSafe Jev 1.14 (0.88-0.93 vs 0.05 control).",
      "Exports non-scoring ContextUpdateContract JSON spans rate-limited to 20-frame cadence.",
    ],
    proofLeft: "Ivy job 867c03f48de1",
    proofRight: "21/21 ivy_agent tests",
    turntableSrc: "./public/3d/turntable-06-ivy-vision.webp",
    stillSrc: "./public/3d/card-06-ivy-vision.png",
  },
];

const TURNTABLE_FRAMES = 12;

function createBlenderTurntableMount(cardSpec, reducedMotion) {
  const wrap = document.createElement("div");
  wrap.className = "fluid-model-wrap";

  const canvas = document.createElement("canvas");
  canvas.className = "fluid-model-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `3D Blender Cycles model: ${cardSpec.title}`);
  wrap.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const sheetImg = new Image();
  sheetImg.decoding = "async";
  sheetImg.src = cardSpec.turntableSrc;

  const stillImg = new Image();
  stillImg.decoding = "async";
  stillImg.src = cardSpec.stillSrc;

  let sheetReady = false;
  let stillReady = false;
  let frameW = 480;
  let frameH = 300;
  let angle = 0;

  function drawModel(phaseRad, cursorX) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = wrap.clientWidth || 320;
    const cssH = wrap.clientHeight || 200;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (sheetReady) {
      const norm = ((((phaseRad / (Math.PI * 2)) + (cursorX - 0.5) * 0.35) % 1) + 1) % 1;
      const fFloat = norm * TURNTABLE_FRAMES;
      const i0 = Math.floor(fFloat) % TURNTABLE_FRAMES;
      const i1 = (i0 + 1) % TURNTABLE_FRAMES;
      const alpha = fFloat - Math.floor(fFloat);

      const scale = Math.min((cssW * 0.94) / frameW, (cssH * 0.94) / frameH);
      const dw = frameW * scale;
      const dh = frameH * scale;
      const dx = (cssW - dw) * 0.5;
      const dy = (cssH - dh) * 0.5 - 4;

      ctx.globalAlpha = 1;
      ctx.drawImage(sheetImg, i0 * frameW, 0, frameW, frameH, dx, dy, dw, dh);
      if (!reducedMotion && alpha > 0.04) {
        ctx.globalAlpha = alpha;
        ctx.drawImage(sheetImg, i1 * frameW, 0, frameW, frameH, dx, dy, dw, dh);
      }
      ctx.globalAlpha = 1;
    } else if (stillReady) {
      const scale = Math.min((cssW * 0.88) / stillImg.naturalWidth, (cssH * 0.88) / stillImg.naturalHeight);
      const dw = stillImg.naturalWidth * scale;
      const dh = stillImg.naturalHeight * scale;
      ctx.drawImage(stillImg, (cssW - dw) * 0.5, (cssH - dh) * 0.5 - 4, dw, dh);
    }
  }

  sheetImg.addEventListener("load", () => {
    sheetReady = true;
    frameW = Math.floor(sheetImg.naturalWidth / TURNTABLE_FRAMES);
    frameH = sheetImg.naturalHeight;
    drawModel(angle, 0.5);
  });
  stillImg.addEventListener("load", () => {
    stillReady = true;
    if (!sheetReady) drawModel(angle, 0.5);
  });

  return {
    el: wrap,
    step(dt, cursorX, active) {
      if (active && !reducedMotion) {
        angle = (angle + dt * 0.55) % (Math.PI * 2);
      }
      drawModel(angle, cursorX);
    },
  };
}

export function initFluidCards(container, progressEl) {
    const grid = container;
    const DATA = FLUID_CARD_DATA.map(d => [d.slug, d.shortTitle, d.stat, d.sub, d.title, d.desc, d.steps, d.proofLeft, d.proofRight]);
    let forceShow3D = false;
    if (progressEl)
        progressEl.innerHTML = DATA.map((d, i) => `<button type="button" class="story-bar${i === 0 ? ' active' : ''}" data-index="${i}" aria-label="Show card 0${i + 1}: ${d[4]}"></button>`).join('');
    grid.innerHTML = DATA.map((d, i) => `<article class="fluid-card${i === 0 ? ' is-current' : ''}" tabindex="0" role="group" aria-label="${d[1]}"><div class="fluid-sr"><h2>${d[2]} · ${d[4]}</h2><p>${d[3]}. ${d[5]}</p><ul>${d[6].map(b => `<li>${b}</li>`).join('')}</ul><p>${d[7]} · ${d[8]}</p></div><div class="fluid-slot" data-slot="${d[0]}"><div class="fluid-shadow" aria-hidden="true"></div></div></article>`).join('');
    // Keep the site's real Blender models in the reference design's image slots.
    window.RuneCards = { mount(id, el) {
            const s = grid.querySelector(`.fluid-slot[data-slot="${id}"]`);
            if (!s)
                return;
            s.querySelector('.fluid-model-wrap')?.remove();
            el.style.cssText += ';position:absolute;inset:0;width:100%;height:100%';
            s.appendChild(el);
        } };
    const VS = '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}';
    const FS = `#version 300 es
precision highp float;
uniform vec2 uRes,uO,uM,uC;uniform float uT,uP,uMA,uD;uniform vec3 uA,uB;uniform vec4 uSt;uniform sampler2D uTB,uTT;out vec4 oc;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1.,0.)),u.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=p*2.02+vec2(1.7,9.2);a*=.5;}return v;}
float gly(vec2 lp,float lv){
if(lv<.5)return 0.;
float r=(.3+.5*lv)*uC.x/6.;
return 1.-smoothstep(r-.4,r+.6,length(lp));}
void main(){
vec2 f=gl_FragCoord.xy,uv=f/uRes;float as=uRes.x/uRes.y;
vec2 p=vec2(uv.x*as,uv.y),o=vec2(uO.x/uRes.x*as,uO.y/uRes.y);
float R=uP*length(vec2(as,1.))*1.12,wob=sin(3.14159*clamp(uP,0.,1.));
vec2 w=vec2(fbm(p*2.2+uT*.25),fbm(p*2.2+5.2-uT*.2));
float d=length(p-o)+((fbm(p*3.+w*2.+uT*.18)-.5)*.4+(w.x-.5)*.08)*wob;
float s=R-d,m=smoothstep(0.,.012,s);
float pres=smoothstep(0.,.04,uP)*(1.-smoothstep(.9,1.,uP));
vec2 dir=normalize(p-o+1e-4);
float rip=sin(s*70.-uT*2.)*exp(-abs(s)*10.)*wob;
float disp=rip*.012+exp(-s*s/.002)*.012*wob;
vec2 uv2=uv+dir*disp*vec2(1./as,1.);
float off=.5*uC.x*mod(floor(f.y/uC.y),2.);vec2 f2=vec2(f.x-off,f.y);
vec2 cell=floor(f2/uC),lp=f2-(cell+.5)*uC;
vec2 cuv=((cell+.5)*uC+vec2(off,0.))/uRes,pc=vec2(cuv.x*as,cuv.y);
vec2 fl=vec2(fbm(pc*1.6+uT*.1),fbm(pc*1.6+3.1-uT*.08));
vec2 b0=pc*2.+fl*2.4+uT*.07;
float f1=fbm(b0);
float vein=pow(1.-abs(2.*f1-1.),9.)+.35*pow(1.-abs(2.*fbm(pc*5.+fl*3.)-1.),14.);
bool inSt=cuv.x>uSt.x&&cuv.x<uSt.z&&cuv.y>uSt.y&&cuv.y<uSt.w;
float ms=exp(-pow(length(pc-vec2(uM.x/uRes.x*as,uM.y/uRes.y)),2.)*9.)*uMA;
float dens=clamp(.1+.55*smoothstep(.35,.85,f1)+.6*clamp(vein,0.,1.)+ms*.35,0.,1.);
float lv=inSt?floor(dens*4.6):floor(dens*2.4);
vec3 art=mix(uB,uA,gly(lp,lv)*(inSt?.95:.4));
vec4 tt=texture(uTT,uv2);art=mix(art,tt.rgb,tt.a);
vec3 base=texture(uTB,uv).rgb;
float ah=max(-s,0.),mist=(1.-smoothstep(0.,.07,ah))*step(s,0.)*pres;
base=mix(base,uB,gly(lp,floor(mist*2.6))*.8);
vec3 col=mix(base,art,m);
col=mix(col,s>0.?uA:uB,step(abs(s),uD/uRes.y*1.2)*pres);
oc=vec4(col,1.);}`;
    const S = '"Space Grotesk",system-ui,sans-serif', M = '"Space Mono",ui-monospace,monospace';
    const RM = matchMedia('(prefers-reduced-motion:reduce)').matches, DPR = Math.min(devicePixelRatio || 1, 1.5), DOT_SPACING = 3;
    const mq = matchMedia('(prefers-color-scheme:dark)'), root = document.documentElement;
    const isDark = () => root.dataset.theme === 'sumi' || root.dataset.theme === 'dark';
    const PAL = () => isDark() ? { A: '#17140f', B: '#ece4d2', S: '#0d0b09', dark: 1 } : { A: '#f7f2e7', B: '#17140f', S: '#e9e0cd', dark: 0 };
    const V3 = x => { const n = parseInt(x.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
    const sat = (x, a, b) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
    function sdf(k, x, y) {
        switch (k) {
            case 0: {
                const a = Math.abs(x) - .4, b = Math.abs(y) - .22;
                return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - .15;
            }
            case 1: return Math.abs(Math.hypot(x, y) - .46) - .13;
            case 2: return Math.hypot(x, y) - .56;
            case 3: return Math.min(Math.hypot(x + .28, y + .1) - .3, Math.hypot(x - .26, y - .1) - .36);
            case 4: {
                const q = x - Math.max(-.38, Math.min(.38, x));
                return Math.hypot(q, y) - .2;
            }
            default: {
                let d = 9;
                for (let i = -1; i < 2; i++) {
                    const a = Math.abs(x - i * .38 + y * .25) - .1, b = Math.abs(y) - .5;
                    d = Math.min(d, Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0));
                }
                return d;
            }
        }
    }
    function shade(k, px, py) {
        const th = .09 + k * 1.3, co = Math.cos(th), si = Math.sin(th), x = px * co - py * si, y = px * si + py * co, e = .012, d = sdf(k, x, y);
        const gx = (sdf(k, x + e, y) - sdf(k, x - e, y)) / (2 * e), gy = (sdf(k, x, y + e) - sdf(k, x, y - e)) / (2 * e);
        let v;
        if (d < 0) {
            const t = Math.min(1, -d / .24), nx = (gx * co + gy * si) * (1 - t), ny = (-gx * si + gy * co) * (1 - t), nz = .15 + t, l = Math.hypot(nx, ny, nz), lam = Math.max(0, (-nx * .5 - ny * .6 + nz * .62) / l);
            v = .1 + .82 * lam;
            if (-d < .025)
                v -= .3;
        }
        else
            v = .93 - .4 * Math.exp(-d * 7);
        return v - .1 * sat(py, -.2, 1);
    }
    function art(x, k, X, Y, W, H, dark) {
        const cw = DOT_SPACING, nx = Math.floor(W / cw), ny = Math.floor(H / cw), asp = W / H, R = [0, .8, 1.3, 1.8, 2.3];
        x.beginPath();
        for (let j = 0; j < ny; j++)
            for (let i = 0; i < nx - (j & 1); i++) {
                const o = (j & 1) * .5, px = ((i + .5 + o) / nx - .5) * 2 * asp, py = ((j + .5) / ny - .5) * 2, v = Math.min(1, Math.max(0, shade(k, px, py))), lv = Math.min(4, Math.floor((dark ? v : 1 - v) * 4.6));
                if (lv < 1)
                    continue;
                const radius = R[lv] * cw / 6, cx = X + (i + .5 + o) * cw, cy = Y + (j + .5) * cw;
                x.moveTo(cx + radius, cy);
                x.arc(cx, cy, radius, 0, 6.2832);
            }
        x.fill();
    }
    function wrap(x, t, mw, f) {
        x.font = f;
        const L = [];
        let c = '';
        t.split(' ').forEach(w => {
            const nx = c ? c + ' ' + w : w;
            if (x.measureText(nx).width > mw && c) {
                L.push(c);
                c = w;
            }
            else
                c = nx;
        });
        L.push(c);
        return L;
    }
    const ls = (x, v) => {
        if ('letterSpacing' in x)
            x.letterSpacing = v;
    };
    function layout(x, d, w, i, pal, mode, fx) {
        const P = 18, iw = w - P * 2, b = mode === 'b', fg = b ? pal.B : pal.A;
        let y;
        ls(x, '0px');
        x.lineJoin = 'round';
        const T = (s, px, py, f, a, al) => {
            x.font = f;
            x.textAlign = al || 'left';
            if (!b) {
                x.globalAlpha = 1;
                x.strokeStyle = pal.B;
                x.lineWidth = 5;
                x.strokeText(s, px, py);
            }
            x.globalAlpha = a || 1;
            x.fillStyle = fg;
            x.fillText(s, px, py);
            x.globalAlpha = 1;
        };
        const R = (py, a, x0, x1) => { x.globalAlpha = a; x.fillStyle = fg; x.fillRect(x0, py, x1 - x0, 1); x.globalAlpha = 1; };
        T('0' + (i + 1) + ' · ' + d[1], P, 23, '700 11px ' + M);
        T('Hover for 3D', w - P, 23, '700 11px ' + M, 1, 'right');
        R(36, .9, 0, w);
        ls(x, '-1.5px');
        T(d[2], P, 94, '700 44px ' + S);
        ls(x, '0px');
        y = 116;
        wrap(x, d[3], iw, '400 11px ' + M).forEach(l => { T(l, P, y, '400 11px ' + M, .65); y += 14; });
        y += 12;
        T(d[4], P, y, '700 16px ' + S);
        y += 22;
        wrap(x, d[5], iw, '400 13px ' + S).forEach(l => { T(l, P, y, '400 13px ' + S, .72); y += 18; });
        const sy = Math.max(y - 4, fx?.sy || 0), sh = Math.round(iw * .56);
        if (b) {
            x.fillStyle = pal.S;
            x.fillRect(P, sy, iw, sh);
            x.fillStyle = pal.B;
            art(x, i, P, sy, iw, sh, pal.dark);
        }
        x.globalAlpha = b ? .3 : .95;
        x.strokeStyle = fg;
        x.lineWidth = 1;
        x.strokeRect(P + .5, sy + .5, iw - 1, sh - 1);
        x.globalAlpha = 1;
        y = sy + sh + 16;
        d[6].forEach((t, j) => {
            R(y, .25, P, w - P);
            let by = y + 18;
            T('0' + (j + 1), P, by, '700 10px ' + M, .6);
            wrap(x, t, iw - 28, '400 12px ' + S).forEach((l, k) => { T(l, P + 28, by, '400 12px ' + S, .92); by += 17; });
            y = by - 6;
        });
        const fy = Math.max(y + 8, fx?.fy || 0), hw = (iw - 12) / 2, a = wrap(x, d[7], hw, '400 11px ' + M), c = wrap(x, d[8], hw, '400 11px ' + M);
        R(fy, .9, 0, w);
        a.forEach((l, k) => T(l, P, fy + 20 + k * 14, '400 11px ' + M, .7));
        c.forEach((l, k) => T(l, P + hw + 12, fy + 20 + k * 14, '400 11px ' + M, .7));
        const fl = Math.max(a.length, c.length);
        return { h: Math.ceil(fy + 20 + Math.max(fl, fx?.fl || 0) * 14 + 6), st: [P, sy, iw, sh], sy, fy: y + 8, fl };
    }
    const cards = [];
    let raf = 0, last = 0, tt = 0;
    function sh(g, ty, src) {
        const o = g.createShader(ty);
        g.shaderSource(o, src);
        g.compileShader(o);
        if (!g.getShaderParameter(o, g.COMPILE_STATUS))
            throw new Error(g.getShaderInfoLog(o));
        return o;
    }
    function setup(el, i) {
        const cv = document.createElement('canvas'), g = cv.getContext('webgl2', { antialias: false });
        if (!g)
            throw new Error('no webgl2');
        const pr = g.createProgram();
        g.attachShader(pr, sh(g, g.VERTEX_SHADER, VS));
        g.attachShader(pr, sh(g, g.FRAGMENT_SHADER, FS));
        g.linkProgram(pr);
        if (!g.getProgramParameter(pr, g.LINK_STATUS))
            throw new Error('link');
        g.useProgram(pr);
        const u = {};
        ['uRes', 'uO', 'uM', 'uT', 'uP', 'uMA', 'uD', 'uC', 'uA', 'uB', 'uSt', 'uTB', 'uTT'].forEach(k => u[k] = g.getUniformLocation(pr, k));
        const mk = n => { const t = g.createTexture(); g.activeTexture(g.TEXTURE0 + n); g.bindTexture(g.TEXTURE_2D, t); [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]].forEach(a => g.texParameteri(g.TEXTURE_2D, a[0], a[1])); return t; };
        const c = { el, i, cv, g, u, tb: mk(0), tt: mk(1), slot: el.querySelector('.fluid-slot'), model: createBlenderTurntableMount(FLUID_CARD_DATA[i], RM), P: 0, tgt: 0, ox: 0, oy: 0, tox: 0, toy: 0, mx: 0, my: 0, ma: 0, tma: 0, w: 0, W: 1, H: 1, m: false, dirty: true, touch: false, pos: [.5, .5] };
        g.uniform1i(u.uTB, 0);
        g.uniform1i(u.uTT, 1);
        g.uniform1f(u.uD, DPR);
        g.uniform2f(u.uC, DOT_SPACING * DPR, DOT_SPACING * DPR);
        cv.setAttribute('aria-hidden', 'true');
        el.insertBefore(cv, el.firstChild);
        window.RuneCards.mount(DATA[i][0], c.model.el);
        return c;
    }
    function paint(c, fx) {
        const w = c.el.clientWidth, pal = PAL(), g = c.g, d = DATA[c.i], sc = document.createElement('canvas');
        sc.width = w;
        sc.height = 1600;
        const info = layout(sc.getContext('2d'), d, w, c.i, pal, 't', fx);
        c.w = w;
        c.h = info.h;
        c.el.style.height = (info.h + 2) + 'px';
        c.W = Math.round(w * DPR);
        c.H = Math.round(info.h * DPR);
        c.cv.width = c.W;
        c.cv.height = c.H;
        g.viewport(0, 0, c.W, c.H);
        [['b', 0, c.tb], ['t', 1, c.tt]].forEach(a => {
            const cv = document.createElement('canvas');
            cv.width = c.W;
            cv.height = c.H;
            const x = cv.getContext('2d');
            x.scale(DPR, DPR);
            if (a[0] === 'b') {
                x.fillStyle = pal.A;
                x.fillRect(0, 0, w, info.h);
            }
            layout(x, d, w, c.i, pal, a[0], fx);
            g.activeTexture(g.TEXTURE0 + a[1]);
            g.bindTexture(g.TEXTURE_2D, a[2]);
            g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
            g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, cv);
        });
        const s = info.st;
        g.uniform4f(c.u.uSt, s[0] / w, 1 - (s[1] + s[3]) / info.h, (s[0] + s[2]) / w, 1 - s[1] / info.h);
        g.uniform3fv(c.u.uA, V3(pal.A));
        g.uniform3fv(c.u.uB, V3(pal.B));
        Object.assign(c.slot.style, { left: s[0] + 'px', top: s[1] + 'px', width: s[2] + 'px', height: s[3] + 'px' });
        c.dirty = true;
    }
    function paintAll() {
        const visible = cards.filter(c => c.el.clientWidth > 0);
        if (!visible.length)
            return;
        const w = visible[0].el.clientWidth, pal = PAL(), sc = document.createElement('canvas');
        sc.width = w;
        sc.height = 1600;
        const x = sc.getContext('2d'), fx = { sy: 0, fy: 0, fl: 0 };
        const measure = () => visible.map(c => layout(x, DATA[c.i], w, c.i, pal, 'm', fx));
        measure().forEach(r => fx.sy = Math.max(fx.sy, r.sy));
        measure().forEach(r => { fx.fy = Math.max(fx.fy, r.fy); fx.fl = Math.max(fx.fl, r.fl); });
        visible.forEach(c => paint(c, fx));
    }
    function draw(c) { const g = c.g, u = c.u; g.uniform2f(u.uRes, c.W, c.H); g.uniform2f(u.uO, c.ox, c.oy); g.uniform2f(u.uM, c.mx, c.my); g.uniform1f(u.uT, tt); g.uniform1f(u.uP, c.P); g.uniform1f(u.uMA, c.ma); g.drawArrays(g.TRIANGLES, 0, 3); }
    function tick(now) {
        const dt = Math.min((now - last) / 1000, .05);
        last = now;
        if (!RM)
            tt += dt;
        let live = false;
        cards.forEach(c => {
            const prev = c.P, target = forceShow3D ? 1 : c.tgt;
            if (RM) {
                c.P = target;
                c.ox = c.tox;
                c.oy = c.toy;
                c.ma = c.tma;
            }
            else {
                c.P += (target - c.P) * (1 - Math.exp(-dt * (target ? 2.4 : 3.2)));
                if (Math.abs(target - c.P) < .003)
                    c.P = target;
                c.ox += (c.tox - c.ox) * (1 - Math.exp(-dt * 8));
                c.oy += (c.toy - c.oy) * (1 - Math.exp(-dt * 8));
                c.ma += (c.tma - c.ma) * (1 - Math.exp(-dt * 6));
            }
            const m = target > 0 && c.P > .62;
            if (m !== c.m) {
                c.m = m;
                c.el.classList.toggle('m', m);
                c.slot.dispatchEvent(new CustomEvent('slot:active', { detail: { active: m } }));
            }
            const k = 1 - Math.exp(-dt * 9);
            c.pos[0] += (c.mx / c.W - c.pos[0]) * k;
            c.pos[1] += (1 - c.my / c.H - c.pos[1]) * k;
            c.slot.style.setProperty('--ry', ((c.pos[0] - .5) * 70) + 'deg');
            c.slot.style.setProperty('--rx', ((.5 - c.pos[1]) * 40) + 'deg');
            if (c.m)
                c.model.step(dt, c.pos[0], true);
            if (c.P > 0 || c.P !== prev || c.dirty) {
                draw(c);
                c.dirty = false;
            }
            if ((!RM && c.P > 0) || c.P !== target)
                live = true;
        });
        raf = live ? requestAnimationFrame(tick) : 0;
    }
    const kick = () => {
        if (!raf) {
            last = performance.now();
            raf = requestAnimationFrame(tick);
        }
    };
    const pt = (c, e) => { const r = c.el.getBoundingClientRect(); return [(e.clientX - r.left) * DPR, (r.height - (e.clientY - r.top)) * DPR]; };
    function wire(c) {
        const el = c.el;
        const go = (v, p) => {
            if (p) {
                c.tox = p[0];
                c.toy = p[1];
                if (v && c.P < .01) {
                    c.ox = p[0];
                    c.oy = p[1];
                    c.mx = p[0];
                    c.my = p[1];
                }
            }
            c.tgt = v;
            c.tma = v;
            kick();
        };
        el.addEventListener('pointerdown', e => { c.touch = e.pointerType === 'touch'; });
        el.addEventListener('pointerenter', e => {
            if (e.pointerType !== 'touch')
                go(1, pt(c, e));
        });
        el.addEventListener('pointermove', e => {
            if (e.pointerType === 'touch')
                return;
            const p = pt(c, e);
            c.mx = p[0];
            c.my = p[1];
            if (c.tgt === 1 && c.P < .01) {
                c.ox = c.tox = p[0];
                c.oy = c.toy = p[1];
            }
            if (c.tgt)
                kick();
        });
        el.addEventListener('pointerleave', e => {
            if (e.pointerType !== 'touch')
                go(0, pt(c, e));
        });
        el.addEventListener('click', e => {
            if (c.touch) {
                el.classList.toggle('on');
                go(el.classList.contains('on') ? 1 : 0, pt(c, e));
            }
        });
        el.addEventListener('focus', () => go(1, [c.W * .5, c.H * .62]));
        el.addEventListener('blur', () => { el.classList.remove('on'); go(0); });
        new ResizeObserver(() => {
            if (!el.classList.contains('fluid-fallback') && el.clientWidth && el.clientWidth !== c.w) {
                paintAll();
                kick();
            }
        }).observe(el);
    }
    function fallback() { cards.length = 0; grid.querySelectorAll('.fluid-card').forEach(e => { e.classList.add('fluid-fallback'); e.querySelector('canvas')?.remove(); e.querySelector('.fluid-slot')?.remove(); e.style.height = ''; }); }
    function init() {
        try {
            grid.querySelectorAll('.fluid-card').forEach((el, i) => { const c = setup(el, i); cards.push(c); wire(c); c.cv.addEventListener('webglcontextlost', e => { e.preventDefault(); fallback(); }); });
            paintAll();
            kick();
        }
        catch (err) {
            fallback();
        }
    }
    const repaint = () => { paintAll(); kick(); };
    mq.addEventListener('change', repaint);
    const fonts = ['700 44px "Space Grotesk"', '400 13px "Space Grotesk"', '700 11px "Space Mono"', '400 11px "Space Mono"'].map(f => document.fonts.load(f));
    Promise.race([Promise.all(fonts), new Promise(r => setTimeout(r, 2500))]).catch(() => { }).then(init);
    return { count: DATA.length, refreshTheme: repaint, setForceStudio(on) { forceShow3D = Boolean(on); kick(); } };
}
