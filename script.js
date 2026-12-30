// Plain JS, no build step. One frame loop drives the glass, the parallax and the scrubbed scenes.

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

if ($('#year')) $('#year').textContent = new Date().getFullYear();

// ---------- The glass ----------
// Photoelasticity: a clear disc squeezed at its rim, between crossed polarisers. Each load is a
// Flamant point load; an opposite pair adds up to the stress in a disc. The colour comes from
// the stress difference, summed over ten wavelengths.
const glass = (function () {
  const canvas = $('#glass');
  const gl = canvas && canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;

  const vs = `#version 300 es
  void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1), 0, 1); }`;
  const fs = `#version 300 es
  precision highp float;
  uniform vec3 uDisc;   // centre x, centre y, radius (device px, y up)
  uniform vec2 uLoad;   // angle, load
  uniform float uFade;
  out vec4 o;
  // 550nm / wavelength, then that wavelength's share of linear RGB
  const vec4 S[10] = vec4[10](
    vec4(1.2791, 0.0357, -0.0460, 0.3888), vec4(1.2088, 0.0181, -0.0376, 0.4877),
    vec4(1.1458, -0.0583, 0.0484, 0.2189), vec4(1.0891, -0.1431, 0.1882, 0.0356),
    vec4(1.0377, -0.1682, 0.3619, -0.0323), vec4(0.9910, 0.0277, 0.3359, -0.0444),
    vec4(0.9483, 0.3288, 0.1823, -0.0332), vec4(0.9091, 0.5011, 0.0135, -0.0152),
    vec4(0.8730, 0.3446, -0.0346, -0.0045), vec4(0.8397, 0.1136, -0.0120, -0.0014));
  vec3 load(vec2 p, vec2 q, float P) {
    vec2 v = p - q;
    float r2 = dot(v, v) + 7e-3;
    return P * dot(v, -q) / (r2 * r2) * vec3(v.x * v.x, v.y * v.y, v.x * v.y);
  }
  void main() {
    vec2 p = (gl_FragCoord.xy - uDisc.xy) / uDisc.z;
    float r = length(p), px = 1.0 / uDisc.z;
    if (r > 1.0 + px || uFade <= 0.0) { o = vec4(0); return; }
    vec2 n = p / max(r, 1e-4);
    float t = clamp((r - 0.92) / 0.08, 0.0, 1.0);     // the rounded edge...
    vec2 s = n * (r < 0.92 ? r : 0.92 - 0.42 * t * t); // ...folds the inside back on itself
    vec2 a = vec2(cos(uLoad.x), sin(uLoad.x));
    vec3 T = load(s, a, uLoad.y) + load(s, -a, uLoad.y);
    float N = length(vec2(T.x - T.y, 2.0 * T.z));
    float blur = smoothstep(0.22, 0.6, fwidth(N));     // bands finer than a pixel average out
    vec3 c = vec3(0);
    for (int i = 0; i < 10; i++) {
      float w = sin(3.14159265 * N * S[i].x);
      c += S[i].yzw * mix(w * w, 0.3, blur);
    }
    const vec2 L = vec2(0.77, 0.64);                   // lit from the upper right, so type can cross the dark side
    float lit = dot(n, L);
    c = clamp(c, 0.0, 1.0) * mix(0.05, 0.62, smoothstep(-0.75, 0.95, dot(p, L))) * mix(1.0, 0.8, t);
    c += 0.004 + 0.02 * smoothstep(0.8, 0.0, length((p - 0.5 * L) * vec2(1.2, 1.0)));
    c += pow(t, 6.0) * (0.03 + 0.8 * pow(max(lit, 0.0), 3.0) + 0.16 * pow(max(-lit, 0.0), 4.0));
    c = mix(12.92 * c, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    float A = smoothstep(1.0 + px, 1.0 - px, r) * uFade;
    o = vec4(clamp(c, 0.0, 1.0) * A, A);
  }`;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(prog)); return null; }
  gl.useProgram(prog);
  const u = Object.fromEntries(['uDisc', 'uLoad', 'uFade'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  let k = 1, blank = false;

  return {
    resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      k = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / (w * h))); // cap the pixels shaded on big screens
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      gl.viewport(0, 0, canvas.width, canvas.height);
      blank = false;
    },
    draw(d) { // css px
      const off = d.f < 0.004 || d.y + d.r < 0 || d.y - d.r > innerHeight || d.x + d.r < 0 || d.x - d.r > innerWidth;
      if (off && blank) return;
      blank = off;
      gl.uniform3f(u.uDisc, d.x * k, canvas.height - d.y * k, d.r * k);
      gl.uniform2f(u.uLoad, d.a, d.p);
      gl.uniform1f(u.uFade, off ? 0 : d.f);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
})();

// ---------- Scenes ----------
(function () {
  const hero = $('#hero'), name = $('#name'), copy = $('#heroCopy'), note = $('#heroNote');
  const eq = $('#eloquent'), pieces = $$('#pieces li'), seg = $$('.seg button'), lims = $$('.lim');
  const drift = $$('[data-p]'), tilt = $$('[data-tilt]'), words = $$('[data-w]');
  const values = pieces.map((li) => li.dataset.v.split(',').map(Number));
  let vw, vh, boxes = new Map(), keys = [];

  // Layout positions, ignoring transforms, so moving things never feeds back into the maths.
  const top = (el) => { let y = 0; for (; el; el = el.offsetParent) y += el.offsetTop; return y; };
  const box = (el) => boxes.get(el);

  function measure() {
    vw = document.documentElement.clientWidth; vh = innerHeight;
    boxes = new Map([hero, eq, $('#pieces'), $('#ssh-file-manager'), $('#adas'), $('#stack'), $('#contact'), ...drift, ...tilt, ...words, ...lims]
      .filter(Boolean).map((el) => [el, { y: top(el), h: el.offsetHeight }]));
    const phone = vw <= 800, R = phone ? vw * 0.56 : Math.min(vh * 0.42, vw * 0.34);
    const at = (el, o = 0) => box(el).y + o * vh;
    // Where the disc is, and how hard it is squeezed, at points down the page.
    const home = { y0: 0, x: phone ? vw * 0.62 : vw - R - vw * 0.05, y: phone ? vh * 0.36 : vh * 0.47, r: R, p: 0.34, f: 1, a: 0 };
    keys = !hero ? [{ ...home, p: 0.9 }] : [
      home,
      { y0: box(hero).h - vh * 1.02, x: vw * 0.5, y: vh * 0.5, r: Math.hypot(vw, vh) * 0.42, p: 0.9, f: 1, a: 0.5 },
      { y0: box(hero).h - vh * 0.35, x: vw * 0.5, y: vh * 0.1, r: Math.hypot(vw, vh) * 0.5, p: 1.1, f: 0, a: 0.6 },
      { y0: at($('#ssh-file-manager'), -1.1), x: vw * 0.92, y: vh * 1.2, r: R * 1.1, p: 0.3, f: 0, a: 0.6 },
      { y0: at($('#ssh-file-manager'), -0.1), x: vw * 0.86, y: vh * 0.42, r: R * 1.1, p: 0.6, f: 0.9, a: 1.1 },
      { y0: at($('#adas'), -0.2), x: vw * 0.95, y: -R * 1.2, r: R * 1.1, p: 0.8, f: 0.9, a: 1.5 },
      // Off the top, then straight to below the fold, so it never passes behind the project list.
      { y0: at($('#adas'), -0.2), x: vw * 0.5, y: vh + R * 1.7, r: R * 1.6, p: 0.25, f: 1, a: 1.2 },
      { y0: at($('#stack'), -1), x: vw * 0.5, y: vh + R * 1.7, r: R * 1.6, p: 0.25, f: 1, a: 1.2 },
      { y0: at($('#stack'), -0.15), x: vw * 0.62, y: vh * 0.55, r: R * 1.25, p: 0.55, f: 1, a: 0.8 },
      { y0: at($('#contact')), x: vw * 0.5, y: vh * 0.7 + Math.max(vw * 0.62, vh * 0.8), r: Math.max(vw * 0.62, vh * 0.8), p: 0.45, f: 1, a: 0.12 },
    ];
    if (hero && reduce) keys.splice(1, 1); // no pinned sequence, so no push in
  }

  function discAt(y) {
    let i = keys.findIndex((k) => k.y0 > y);
    if (i === 0 || keys.length === 1) return { ...keys[0] };
    if (i < 0) return { ...keys[keys.length - 1] };
    const a = keys[i - 1], b = keys[i], t = smooth((y - a.y0) / (b.y0 - a.y0));
    return Object.fromEntries(['x', 'y', 'r', 'p', 'f', 'a'].map((n) => [n, mix(a[n], b[n], t)]));
  }

  // ELOquent's piece values: g runs from 0 (untrained) to 2 (generation 2).
  let chosen = null, shown = -1;
  const pinnedEq = () => eq && box(eq).h > vh * 1.5;
  function learn(g) {
    if (g === shown) return;
    shown = g;
    const i = Math.min(1, Math.floor(g)), t = g - i;
    pieces.forEach((li, n) => {
      const v = mix(values[n][i], values[n][i + 1], t);
      li.style.setProperty('--v', (v / 11.1).toFixed(4));
      li.lastElementChild.textContent = v.toFixed(1);
    });
    seg.forEach((b, n) => b.setAttribute('aria-pressed', n === Math.round(g)));
  }
  const eqStart = () => box(eq).y, eqLen = () => box(eq).h - vh;
  const STAGE = [0.08, 0.46, 0.86]; // scroll positions, within the pinned scene, where each stage rests
  function learnAt(y) {
    if (chosen !== null) return learn(chosen);
    const p = pinnedEq() ? (y - eqStart()) / eqLen() : clamp((y + vh * 0.8 - box($('#pieces')).y) / (vh * 0.5));
    learn(smooth(clamp((p - 0.14) / 0.24)) + smooth(clamp((p - 0.54) / 0.24)));
  }
  seg.forEach((b, i) => b.addEventListener('click', () => {
    if (pinnedEq()) scrollTo({ top: eqStart() + eqLen() * STAGE[i], behavior: reduce ? 'auto' : 'smooth' });
    else { chosen = i; learn(i); }
  }));

  // Pointer: the load turns towards the cursor. Holding adds more, and it rings when released.
  let aim = Math.PI / 2, angle = Math.PI / 2, held = 0, push = 0, vel = 0, intro = reduce ? 1 : 0, y = scrollY, last = 0, t0 = 0;
  const pin = $('.hero-pin');
  if (!glass && note) note.hidden = true;
  if (pin && glass) {
    addEventListener('pointermove', (e) => {
      const d = discAt(scrollY), dx = e.clientX - d.x, dy = d.y - e.clientY;
      if (Math.hypot(dx, dy) > 30) aim = Math.atan2(dy, dx);
      if (reduce) queue();
    }, { passive: true });
    pin.addEventListener('pointerdown', (e) => {
      if (e.target.closest('a') || e.button) return;
      held = 1; pin.classList.add('holding'); queue();
    });
    pin.addEventListener('contextmenu', (e) => { if (held) e.preventDefault(); });
    ['pointerup', 'pointercancel', 'blur'].forEach((n) => addEventListener(n, () => { held = 0; pin.classList.remove('holding'); queue(); }));
  }

  function frame(now) {
    queued = false;
    const dt = Math.min(now - (last || now), 40) / 16.7;
    last = now;
    t0 = t0 || now;
    y = reduce ? scrollY : y + (scrollY - y) * (1 - Math.pow(0.8, dt));
    if (Math.abs(scrollY - y) < 0.3) y = scrollY;
    if (intro < 1) intro = clamp((now - t0) / 1900);
    const ease = 1 - Math.pow(1 - intro, 4);

    const turn = ((aim - angle + Math.PI * 1.5) % Math.PI + Math.PI) % Math.PI - Math.PI / 2; // a load has no front or back
    angle += turn * (reduce ? 1 : 1 - Math.pow(0.94, dt));
    if (reduce) push = held;
    else { vel = (vel + (held - push) * 0.03 * dt) * Math.pow(held ? 0.8 : 0.9, dt); push += vel * dt; }

    const d = discAt(y);
    const load = Math.max(0, d.p * ease + push * 0.8);
    if (glass) {
      const sway = reduce ? 0 : 0.22 * Math.sin((now - t0) * 0.0004);
      glass.draw({ ...d, a: angle + sway + d.a, p: load });
    }

    if (hero && y < box(hero).h) {
      const p = clamp(y / (box(hero).h - vh));
      name.style.setProperty('--wdth', mix(116, 75, clamp(1 - ease + p * 1.25 + push * 0.6)).toFixed(1));
      name.style.opacity = 1 - clamp((p - 0.55) / 0.4);
      name.style.translate = `0 ${(-p * vh * 0.1).toFixed(1)}px`;
      copy.style.opacity = note.style.opacity = 1 - clamp(p / 0.35);
      copy.style.visibility = p > 0.36 ? 'hidden' : '';
    }
    if (eq) learnAt(reduce ? Infinity : y);

    if (!reduce) {
      const near = (b) => y + vh * 1.4 > b.y && y - vh * 0.4 < b.y + b.h;
      const from = (b) => b.y + b.h / 2 - y - vh / 2; // distance of its middle from the screen's middle
      drift.forEach((el) => { const b = box(el); if (near(b)) el.style.transform = `translate3d(0, ${(from(b) * el.dataset.p * (vw > 800 ? 1 : 0.4)).toFixed(1)}px, 0)`; });
      tilt.forEach((el) => {
        const b = box(el); if (!near(b)) return;
        const e = 1 - smooth(clamp((y + vh - b.y) / (vh * 0.85)));
        el.style.transform = `translate3d(0, ${(e * 70).toFixed(1)}px, 0) rotateX(${(e * 16).toFixed(2)}deg) scale(${(1 - e * 0.07).toFixed(4)})`;
      });
      lims.forEach((el, i) => { const b = box(el); if (near(b)) el.style.setProperty('--grow', (clamp((y + vh * 0.92 - b.y - (vw > 1000 ? i * vh * 0.05 : 0)) / (vh * 0.55)) * 5).toFixed(3)); });
      words.forEach((el) => { const b = box(el); if (near(b)) el.style.setProperty('--wdth', mix(75, 112, smooth(clamp((y + vh - b.y - b.h * 0.3) / (vh * 0.7)))).toFixed(1)); });
    }

    // Keep going while something is still moving: the glass on screen, a spring, or the scroll easing.
    const alive = glass && d.f > 0.004 && d.y - d.r < vh && d.y + d.r > 0;
    if (!reduce && (alive || y !== scrollY || intro < 1)) queue();
    else last = 0;
  }

  let queued = false;
  function queue() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
  function refresh() { measure(); if (glass) glass.resize(); shown = -1; queue(); }
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', refresh);
  new ResizeObserver(refresh).observe(document.body);
  refresh();
})();

// ---------- Liquid glass edges ----------
// Bends what is behind each .lens near its rim, like the edge of a thick lens. Only Chromium can run
// an SVG filter on a backdrop, so other browsers keep the plain blur from styles.css.
if (/Chrome\//.test(navigator.userAgent)) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('style', 'position:absolute;width:0;height:0');
  svg.setAttribute('aria-hidden', 'true');
  document.body.append(svg);

  const build = (el, id) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) return;
    const rad = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius), w / 2, h / 2);
    const rim = Math.min(26, h * 0.45), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d'), img = ctx.createImageData(w, h);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - w / 2 + rad, qy = Math.abs(py) - h / 2 + rad;
      const mx = Math.max(qx, 0), my = Math.max(qy, 0), len = Math.hypot(mx, my);
      const depth = rad - len - Math.min(Math.max(qx, qy), 0); // distance in from the edge
      const f = clamp(1 - depth / rim) ** 2;
      const nx = len ? mx / len : qx > qy ? 1 : 0, ny = len ? my / len : qx > qy ? 0 : 1;
      img.data[i] = 128 - 127 * f * nx * Math.sign(px);
      img.data[i + 1] = 128 - 127 * f * ny * Math.sign(py);
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    $(`#${id}`)?.remove();
    svg.insertAdjacentHTML('beforeend', `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${rim * 2.6}" xChannelSelector="R" yChannelSelector="G"/></filter>`);
    el.style.setProperty('--lens', `url(#${id})`);
    el.classList.add('on');
  };
  $$('.lens').forEach((el, i) => new ResizeObserver(() => build(el, `lens-${i}`)).observe(el));
}

// ---------- Nav: the highlight slides to the hovered link and rests on the current section ----------
(function () {
  const wrap = $('.nav-links'), slider = $('.nav-slider'), links = $$('.nav-links a');
  if (!wrap) return;
  const anchors = links.filter((a) => a.hash);
  let active = null;
  const place = (a) => {
    slider.style.opacity = a && a.offsetWidth ? 1 : 0;
    if (!a || !a.offsetWidth) return;
    slider.style.width = `${a.offsetWidth}px`;
    slider.style.translate = `${a.offsetLeft}px 0`;
  };
  links.forEach((a) => ['pointerenter', 'focus'].forEach((n) => a.addEventListener(n, () => place(a))));
  ['pointerleave', 'focusout'].forEach((n) => wrap.addEventListener(n, () => place(active)));
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const a = anchors.find((l) => l.hash === `#${e.target.id}`);
      if (e.isIntersecting) active = a; else if (active === a) active = null;
    });
    links.forEach((l) => l.classList.toggle('active', l === active));
    place(active);
  }, { rootMargin: '-45% 0px -50% 0px' });
  anchors.forEach((a) => spy.observe($(a.hash)));
  new ResizeObserver(() => place(active)).observe(wrap);
})();
