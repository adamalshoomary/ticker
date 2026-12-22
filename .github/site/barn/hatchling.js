// The one in the egg. Only its shadow on the shell is seen, so it is a flat puppet: a back that bends like a rope, and a head, an arm and a leg that turn about their joints.
import * as THREE from "three";
import { V, clamp, lerp, sstep, mulberry } from "./kit.js";
const BACK = [[.02, -.80, .035], [-.24, -.80, .045], [-.44, -.66, .06], [-.40, -.46, .075], [-.18, -.42, .09], [.10, -.50, .125], [.30, -.36, .19], [.40, -.08, .235], [.34, .22, .23], [.15, .43, .185], [-.05, .46, .155], [-.20, .34, .165], [-.30, .22, .15]];
const SUB = 7, N = (BACK.length - 1) * SUB + 1;
export function makeHatchling(parts) {
  const root = new THREE.Group(), ink = new THREE.MeshBasicMaterial({ color: 0x050505, side: THREE.DoubleSide });
  const joint = (parent, at, list, from = [0, 0]) => { const g = new THREE.Group(); g.position.set(at[0] - from[0], at[1] - from[1], 0); parent.add(g); for (const n of list) { const m = new THREE.Mesh(parts[n].geo, ink); m.position.set(-at[0], -at[1], 0); g.add(m); } return g; };
  const NECK = [-.07, .47], JAW = [-.25, .11], HIP = [.20, -.30], ANKLE = [.14, -.62], SHO = [.12, .16], ELB = [-.04, -.02];
  const head = joint(root, NECK, ["head"]), jaw = joint(head, JAW, ["jaw"], NECK), leg = joint(root, HIP, ["leg"]), foot = joint(leg, ANKLE, ["foot"], HIP), arm = joint(root, SHO, ["upper"]), fore = joint(arm, ELB, ["fore"], SHO);
  // the eye: a hole that lets the light through, with a pupil that can look about
  const eye = new THREE.Group(); eye.position.set(-.315 - NECK[0], .262 - NECK[1], .25); head.add(eye); const white = new THREE.Mesh(new THREE.CircleGeometry(.056, 32), new THREE.MeshBasicMaterial({ color: 0xffffff })), pupil = new THREE.Mesh(new THREE.CircleGeometry(.030, 24), new THREE.MeshBasicMaterial({ color: 0x000000 })); pupil.position.z = .01; eye.add(white, pupil);
  // the back: two edges joined by triangles, and a row of small spikes
  const SP = []; for (let i = 27; i < N - 17; i += 3) SP.push(i); const pos = new Float32Array((N * 2 + SP.length * 3 + 18) * 3), idx = []; for (let i = 0; i < N - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); SP.forEach((_, k) => { const o = N * 2 + k * 3; idx.push(o, o + 1, o + 2); }); const TIP = N * 2 + SP.length * 3; for (let i = 1; i < 17; i++) idx.push(TIP, TIP + i, TIP + i + 1);
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); const back = new THREE.Mesh(g, ink); back.frustumCulled = false; root.add(back);
  const cr = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t), pt = [];
  function bend(t, s) {
    const c = BACK.map(([x, y, r], i) => { const tail = clamp((5 - i) / 5), chest = Math.exp(-(((i - 7.6) / 1.7) ** 2)), sway = Math.sin(t * .9 - i * .75); return [x + tail * (sway * .040 + s.tail * -.10) + chest * .012 * s.breath, y + tail * (Math.cos(t * .9 - i * .75) * .022 + s.tail * .06 * tail) + (i > 9 ? s.nod * .02 : 0), r * (1 + chest * .035 * s.breath)]; });
    for (let i = 0; i < N; i++) { const k = Math.min(BACK.length - 2, Math.floor(i / SUB)), u = i / SUB - k, a = c[Math.max(0, k - 1)], b = c[k], d = c[k + 1], e = c[Math.min(BACK.length - 1, k + 2)]; pt[i] = [cr(a[0], b[0], d[0], e[0], u), cr(a[1], b[1], d[1], e[1], u), cr(a[2], b[2], d[2], e[2], u)]; }
    const nrm = (i) => { const a = pt[Math.max(0, i - 1)], b = pt[Math.min(N - 1, i + 1)], x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; return [y / l, -x / l]; }; let o = 0; const put = (x, y) => { pos[o++] = x; pos[o++] = y; pos[o++] = 0; };
    for (let i = 0; i < N; i++) { const [nx, ny] = nrm(i), p = pt[i]; put(p[0] + nx * p[2], p[1] + ny * p[2]); put(p[0] - nx * p[2], p[1] - ny * p[2]); }
    for (const i of SP) { const p = pt[i], [nx, ny] = nrm(i), w = .030, h = p[2] + .055 * sstep(27, 40, i); put(p[0] + nx * p[2] * .94 - ny * w, p[1] + ny * p[2] * .94 + nx * w); put(p[0] + nx * p[2] * .94 + ny * w, p[1] + ny * p[2] * .94 - nx * w); put(p[0] + nx * h, p[1] + ny * h); }
    put(pt[0][0], pt[0][1]); for (let i = 0; i < 17; i++) { const a = i / 16 * Math.PI * 2; put(pt[0][0] + Math.cos(a) * pt[0][2], pt[0][1] + Math.sin(a) * pt[0][2]); } g.attributes.position.needsUpdate = true;
  }

  // What it can do. Each act runs for some seconds and tells the page about a tap or a kick as it lands.
  const bump = (u, a, b) => sstep(a, a + (b - a) * .3, u) * (1 - sstep(a + (b - a) * .55, b, u)), rnd = mulberry(41), on = { tap() {}, kick() {} };
  const ACTS = {
    tap: { secs: 1.9, run(u, s, st) { const n = st.n || 3, k = u * (n + 1.2) - .6, i = Math.floor(k), f = k - i; s.reach = bump(u, 0, 1); s.push = s.reach; if (i >= 0 && i < n) { s.tap = Math.sin(Math.min(1, f * 1.5) * Math.PI); if (f > .33 && st.last !== i) { st.last = i; on.tap(i); } } } },
    kick: { secs: 1.5, run(u, s, st) { s.kick = u < .16 ? -.3 * sstep(0, .16, u) : u < .26 ? lerp(-.3, 1, sstep(.16, .26, u)) : 1 - sstep(.3, .9, u); s.wide = bump(u, .1, .9); if (u > .24 && !st.done) { st.done = true; on.kick(1); } } },
    yawn: { secs: 3.2, run(u, s) { const k = bump(u, .05, .95); s.jaw = k; s.lid = k * .85; s.nod = k; s.stretch = k; } },
    curl: { secs: 3.6, run(u, s) { s.tail = Math.sin(u * Math.PI * 2) * bump(u, 0, 1) * 1.2; } },
  };
  let act = null, wait = 3, blink = 1.5, bt = 9, open = 0, last = "", gx = 0, gy = 0;
  const start = (name, more = {}) => { act = { name, t: 0, ...more }; last = name; };
  return {
    root, on, start, get busy() { return !!act; }, mouth: V(-.5, -.05, 0), push: 0,
    // `awake` goes from 0, asleep and still, to 1. `look` is where the light is, from the middle of the egg.
    update(t, dt, { awake, look, still }) {
      const s = { breath: still ? .4 : Math.sin(t * 1.7), nod: 0, tail: 0, reach: 0, tap: 0, kick: 0, jaw: 0, lid: 0, wide: 0, stretch: 0, push: 0 };
      if (act) { act.t += dt; const a = ACTS[act.name], u = act.t / a.secs; if (u >= 1) act = null; else a.run(u, s, act); }
      else if (awake > .9 && !still && (wait -= dt) < 0) { const pick = ["tap", "tap", "kick", "yawn", "curl", "curl"].filter((n) => n !== last); start(pick[Math.floor(rnd() * pick.length)]); wait = 2.2 + rnd() * 3.2; }
      if ((blink -= dt) < 0) { bt = 0; blink = 1.8 + rnd() * 3.6; } bt += dt; const shut = still ? 0 : Math.exp(-(((bt - .09) / .055) ** 2)); const quick = still ? 1 : Math.min(1, dt * 7); open += (awake - open) * quick;
      const lids = Math.max(.07, open * (1 - Math.max(shut, s.lid)) * (1 + s.wide * .18)), ex = clamp((look.x + .30) * 1.3, -1, 1), ey = clamp((look.y - .26) * 1.3, -1, 1); gx += (ex - gx) * quick; gy += (ey - gy) * quick;
      white.scale.set(1.06 + s.wide * .1, .92 * lids, 1); pupil.position.set(gx * .020, gy * .014 * lids, .01); pupil.scale.set(1, Math.min(1, lids * 1.15), 1); pupil.visible = lids > .2;
      const idle = still ? 0 : 1; head.rotation.z = (Math.sin(t * .7) * .022 + s.breath * .010) * idle - gy * .10 * awake - s.nod * .16 + s.kick * .05 + (1 - awake) * .05; head.position.x = NECK[0] + s.breath * .004; jaw.rotation.z = s.jaw * .46 + (s.reach * .03);
      arm.rotation.z = -.06 * s.breath * idle - s.reach * .30 - s.stretch * .35; fore.rotation.z = Math.sin(t * 1.1) * .05 * idle + s.reach * .22 - s.tap * .42 + s.stretch * .3;
      leg.rotation.z = s.kick * -.24 + Math.sin(t * .8 + 2) * .015 * idle; foot.rotation.z = s.kick * -.55 + Math.sin(t * 1.3) * .05 * idle; this.push += (s.push - this.push) * Math.min(1, dt * 8); bend(still ? 1 : t, s);
    },
  };
}
