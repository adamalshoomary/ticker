// Numbers, shapes, paints, and the panel of keys.
import * as THREE from "three";
export const C = (h) => new THREE.Color(h);
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const TAU = Math.PI * 2;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const sstep = (a, b, x) => smooth(clamp((x - a) / (b - a)));
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- shapes
// A box with rounded edges.
export function rbox(w, h, d, r, m = 2) {
  r = Math.max(.0005, Math.min(r, w / 2, h / 2, d / 2));
  const n = 2 * m + 1, g = new THREE.BoxGeometry(w, h, d, n, n, n);
  const p = g.attributes.position, nor = g.attributes.normal, H = [w / 2, h / 2, d / 2], v = [0, 0, 0], c = [0, 0, 0];
  for (let i = 0; i < p.count; i++) {
    v[0] = p.getX(i); v[1] = p.getY(i); v[2] = p.getZ(i);
    let len = 0;
    for (let a = 0; a < 3; a++) {
      const k = Math.round((v[a] + H[a]) / (2 * H[a]) * n);
      const off = k <= m ? -H[a] + r - r * Math.tan((m - k) / m * Math.PI / 4) : H[a] - r + r * Math.tan((k - m - 1) / m * Math.PI / 4);
      c[a] = clamp(off, -H[a] + r, H[a] - r); v[a] = off - c[a]; len += v[a] * v[a];
    }
    len = Math.sqrt(len) || 1;
    p.setXYZ(i, c[0] + v[0] / len * r, c[1] + v[1] / len * r, c[2] + v[2] / len * r);
    nor.setXYZ(i, v[0] / len, v[1] / len, v[2] / len);
  }
  g.computeBoundingSphere();
  return g;
}
// A cross-section carried along a path. `scale(t)` thins or thickens it on the way.
export const ring = (r, n = 10, ry = r) => Array.from({ length: n }, (_, i) => [Math.cos(i / n * TAU) * r, Math.sin(i / n * TAU) * ry]);
export function sweep(pts, sect, { up = [0, 1, 0], segs, tension = .5, scale } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => p.isVector3 ? p : V(...p)), false, "catmullrom", tension);
  const N = segs || Math.max(6, pts.length * 6), M = sect.length, pos = [], idx = [], T = V(), S = V(), U = V(), P = V(), upv = V(...up);
  for (let i = 0; i <= N; i++) {
    const t = i / N; curve.getPoint(t, P); curve.getTangent(t, T);
    S.crossVectors(T, upv).normalize(); U.crossVectors(S, T).normalize();
    const k = scale ? scale(t) : 1;
    for (let j = 0; j < M; j++) pos.push(P.x + (S.x * sect[j][0] + U.x * sect[j][1]) * k, P.y + (S.y * sect[j][0] + U.y * sect[j][1]) * k, P.z + (S.z * sect[j][0] + U.z * sect[j][1]) * k);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = i * M, b = (i + 1) * M, j2 = (j + 1) % M; idx.push(a + j, b + j, b + j2, a + j, b + j2, a + j2); }
  for (const [at, flip] of [[0, false], [N, true]]) {                       // closed ends
    const base = pos.length / 3, o = at * M; let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < M; j++) { pos.push(pos[(o + j) * 3], pos[(o + j) * 3 + 1], pos[(o + j) * 3 + 2]); cx += pos[(o + j) * 3]; cy += pos[(o + j) * 3 + 1]; cz += pos[(o + j) * 3 + 2]; }
    pos.push(cx / M, cy / M, cz / M);
    for (let j = 0; j < M; j++) { const j2 = (j + 1) % M; if (flip) idx.push(base + M, base + j2, base + j); else idx.push(base + M, base + j, base + j2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}
export const tube = (pts, r, o = {}) => sweep(pts, ring(r, o.sides || 10), o);

// A flat outline pushed out into a slab with soft edges. Points are [x, y]; the slab runs from z = 0 to z = depth.
export function slab(shape, depth, bevel = 0, holes, steps = 4) {
  const sh = shape instanceof THREE.Shape ? shape : new THREE.Shape(shape.map(([x, y]) => new THREE.Vector2(x, y)));
  if (holes) for (const h of holes) sh.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(1e-4, depth - 2 * bevel), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: steps, curveSegments: 28 });
  g.translate(0, 0, bevel);
  return g;
}

// ---------------------------------------------------------------- paints
export function paint(w, h, draw, { srgb = true, repeat, aniso = 8, mips = true } = {}) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  t.anisotropy = aniso; t.generateMipmaps = mips; if (!mips) t.minFilter = THREE.LinearFilter;
  return t;
}
export function add(parent, geo, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); m.castShadow = m.receiveShadow = shadow; parent.add(m); return m;
}

export const std = (hex, rough = .6, metal = 0, o = {}) => new THREE.MeshStandardMaterial({ color: Array.isArray(hex) ? new THREE.Color(...hex) : C(hex), roughness: rough, metalness: metal, ...o });
export const FACE = '"Barlow Condensed", "Arial Narrow", sans-serif';
// The panel of keys. Each key is a real cap: it brightens under the pointer, sinks when pressed, and can show another word for a while.
export function makePanel({ w, h, d, body, keyHex, keyInk, capHex, ink = "#f4efe8", glow = 1, gap, split = .54 }) {
  const g = new THREE.Group(), keys = [], iw = w - gap * 2, ih = h - gap * 2, mainW = iw * split, side = iw - mainW - gap, noteW = side * .25, sw = side - noteW - gap;
  add(g, rbox(w, h, d, d * .4, 3), body);
  const cap = (id, x, y, kw, kh, word) => {
    const main = id === "install", k = new THREE.Group(), dep = d * .5; k.position.set(x, y, d / 2); g.add(k);
    const cw = main ? 1024 : 512, ch = Math.round(cw * kh / kw), draw = (c, W, H, text) => {
      c.fillStyle = main ? keyHex : capHex; c.fillRect(0, 0, W, H); c.fillStyle = c.strokeStyle = main ? keyInk : ink;
      if (id === "sound") { const u = H * .062, cx = W / 2 - u * .4, cy = H / 2 + u * .4; c.beginPath(); c.ellipse(cx - u * .9, cy + u * 2.1, u * 1.35, u * 1.02, -.35, 0, 7); c.fill(); c.lineWidth = u * .62; c.lineCap = "round"; c.beginPath(); c.moveTo(cx + u * .2, cy + u * 2); c.lineTo(cx + u * .2, cy - u * 2.9); c.quadraticCurveTo(cx + u * 2.4, cy - u * 2.2, cx + u * 2, cy - u * .2); c.stroke(); return; }
      const arrow = main && text === word; let s = H * (main ? .52 : .56), tw, a; c.textBaseline = "alphabetic"; c.textAlign = "left";
      for (let i = 0; i < 2; i++) { c.font = `${main ? 700 : 600} ${s}px ${FACE}`; try { c.letterSpacing = s * .05 + "px"; } catch (e) { /* older browsers keep the default spacing */ } tw = c.measureText(text).width - s * .05; a = arrow ? s * .62 : 0; if (!i) s *= Math.min(1, W * .8 / (tw + a)); }
      const x0 = (W - tw - a) / 2, y0 = H / 2 + s * .35; if (arrow) { const t = s * .44, ay = H / 2; c.beginPath(); c.moveTo(x0, ay - t * .72); c.lineTo(x0 + t * 1.05, ay); c.lineTo(x0, ay + t * .72); c.closePath(); c.fill(); } c.fillText(text, x0 + a, y0);
    };
    const tex = paint(cw, ch, (c, W, H) => draw(c, W, H, word), { aniso: 16 }), rest = main ? glow : .22, side_ = new THREE.MeshStandardMaterial({ color: main ? keyHex : capHex, roughness: .45 }), top = new THREE.MeshStandardMaterial({ map: tex, roughness: .5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: rest });
    if (main) { side_.emissive = C(keyHex); side_.emissiveIntensity = glow * .8; }
    add(k, rbox(kw, kh, dep, dep * .4, 3), side_); const face = new THREE.Mesh(new THREE.PlaneGeometry(kw - dep * .8, kh - dep * .8), top); face.position.z = dep / 2 + .0012; face.receiveShadow = true; k.add(face);
    const key = { id, group: k, hot: false, down: false, lit: false, flash: 0, until: 0, heat: 0, world: [],
      say(text, secs = 2.4) { const c = tex.image; draw(c.getContext("2d"), c.width, c.height, text); tex.needsUpdate = true; key.until = text === word ? 0 : secs; },
      update(dt) {
        if (key.until > 0 && (key.until -= dt) <= 0) key.say(word); key.flash = Math.max(0, key.flash - dt * 2.2); key.heat += ((key.hot || key.lit ? 1 : 0) - key.heat) * Math.min(1, dt * 12);
        top.emissiveIntensity = rest + key.heat * (main ? .35 : .55) + key.flash * .6; if (main) side_.emissiveIntensity = top.emissiveIntensity * .8; k.position.z += ((key.down ? d * .30 : d / 2) - k.position.z) * Math.min(1, dt * 24);
      },
      corners() { k.updateWorldMatrix(true, false); key.world = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => k.localToWorld(V(a * kw / 2, b * kh / 2, dep / 2))); } };
    keys.push(key);
  };
  const x0 = -w / 2 + gap, sx = x0 + mainW + gap, kh = (ih - gap) / 2;
  cap("install", x0 + mainW / 2, 0, mainW, ih, "INSTALL"); cap("copy", sx + sw / 2, (kh + gap) / 2, sw, kh, "COPY"); cap("github", sx + sw / 2, -(kh + gap) / 2, sw, kh, "GITHUB"); cap("sound", sx + sw + gap + noteW / 2, 0, noteW, ih, "");
  return { group: g, keys };
}
// Light from all round, worked out from a small painted world: sky colours, ground colour, and soft lamps.
export function skylight(r, { top, mid, low, ground, lamps = [], sharp = .02 }) {
  const s = new THREE.Scene(), c = (x) => new THREE.Color(...x), n = lamps.length || 1;
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 48), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { a: { value: c(top) }, b: { value: c(mid) }, d: { value: c(low) }, e: { value: c(ground) }, L: { value: lamps.length ? lamps.map((l) => new THREE.Vector4(...l.dir, l.size)) : [new THREE.Vector4(0, 1, 0, 0)] }, K: { value: lamps.length ? lamps.map((l) => c(l.color)) : [c([0, 0, 0])] } },
    vertexShader: "varying vec3 q; void main(){ q = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `varying vec3 q; uniform vec3 a, b, d, e; uniform vec4 L[${n}]; uniform vec3 K[${n}]; void main(){ vec3 n = normalize(q); vec3 c = n.y > 0. ? mix(d, mix(b, a, smoothstep(.25, .9, n.y)), smoothstep(0., .3, n.y)) : mix(d, e, smoothstep(0., -.12, n.y)); for (int i = 0; i < ${n}; i++) { float k = dot(n, normalize(L[i].xyz)); c += K[i] * smoothstep(1. - L[i].w, 1. - L[i].w * .4, k); } gl_FragColor = vec4(c, 1.); }` })));
  const p = new THREE.PMREMGenerator(r), t = p.fromScene(s, sharp).texture; p.dispose(); return t;
}
