// Smooth solid shapes from distance functions, turned into meshes for the install page. Node runs this; the page loads the files it writes.
import { writeFileSync } from "node:fs";
export const mix = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const len = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z);
export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
export const ell = (p, c, r) => { const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2], k0 = len(x / r[0], y / r[1], z / r[2]), k1 = len(x / (r[0] * r[0]), y / (r[1] * r[1]), z / (r[2] * r[2])); return k1 < 1e-9 ? -Math.min(...r) : k0 * (k0 - 1) / k1; };
export const sph = (p, c, r) => len(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r;
// A limb whose thickness changes from ra to rb.
export const cone = (p, a, b, ra, rb) => { const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2], h = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)); return len(px - bx * h, py - by * h, pz - bz * h) - mix(ra, rb, h); };
export const box = (p, c, h, r) => { const x = Math.abs(p[0] - c[0]) - h[0] + r, y = Math.abs(p[1] - c[1]) - h[1] + r, z = Math.abs(p[2] - c[2]) - h[2] + r; return len(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0) - r; };
export const rot = (p, c, ax, a) => { const s = Math.sin(a), k = Math.cos(a), x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2]; return ax === 0 ? [x + c[0], k * y + s * z + c[1], -s * y + k * z + c[2]] : ax === 1 ? [k * x - s * z + c[0], y + c[1], s * x + k * z + c[2]] : [k * x + s * y + c[0], -s * x + k * y + c[1], z + c[2]]; };
// A smooth curve through points [x, v], for a value that changes along a body.
export const curve = (pts) => (x) => { if (x <= pts[0][0]) return pts[0][1]; const n = pts.length; if (x >= pts[n - 1][0]) return pts[n - 1][1]; let i = 0; while (pts[i + 1][0] < x) i++; const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)], h = p2[0] - p1[0], t = (x - p1[0]) / h, m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]) * h, m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]) * h, t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2; };

export function mesh(f, lo, hi, step, paint) {
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / step) + 1), [nx, ny, nz] = n, g = new Float32Array(nx * ny * nz), id = (x, y, z) => x + nx * (y + ny * z), p = [0, 0, 0];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { p[0] = lo[0] + x * step; p[1] = lo[1] + y * step; p[2] = lo[2] + z * step; g[id(x, y, z)] = f(p); }
  const at = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [], E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], v = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    let m = 0; for (let i = 0; i < 8; i++) { v[i] = g[id(x + (i & 1), y + (i >> 1 & 1), z + (i >> 2))]; if (v[i] < 0) m |= 1 << i; } if (m === 0 || m === 255) continue;
    let cx = 0, cy = 0, cz = 0, k = 0; for (const [a, b] of E) if ((v[a] < 0) !== (v[b] < 0)) { const t = v[a] / (v[a] - v[b]); cx += mix(a & 1, b & 1, t); cy += mix(a >> 1 & 1, b >> 1 & 1, t); cz += mix(a >> 2, b >> 2, t); k++; }
    at[id(x, y, z)] = pos.length / 3; pos.push(lo[0] + (x + cx / k) * step, lo[1] + (y + cy / k) * step, lo[2] + (z + cz / k) * step);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const a = g[id(x, y, z)] < 0;
    if (a !== (g[id(x + 1, y, z)] < 0)) quad(at[id(x, y - 1, z - 1)], at[id(x, y, z - 1)], at[id(x, y, z)], at[id(x, y - 1, z)], !a);
    if (a !== (g[id(x, y + 1, z)] < 0)) quad(at[id(x - 1, y, z - 1)], at[id(x - 1, y, z)], at[id(x, y, z)], at[id(x, y, z - 1)], !a);
    if (a !== (g[id(x, y, z + 1)] < 0)) quad(at[id(x - 1, y - 1, z)], at[id(x, y - 1, z)], at[id(x, y, z)], at[id(x - 1, y, z)], !a);
  }
  const N = pos.length / 3, nor = new Float32Array(N * 3), col = new Float32Array(N * 3), e = step * .25;
  for (let i = 0; i < N; i++) {
    const q = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], grad = () => { const r = [0, 0, 0]; for (let a = 0; a < 3; a++) { const s = q[a]; q[a] = s + e; const u = f(q); q[a] = s - e; r[a] = u - f(q); q[a] = s; } return r; };
    for (let it = 0; it < 3; it++) { const d = f(q), r = grad(), l = len(...r) || 1, s = clamp(d / (l / (2 * e)), -step * .5, step * .5); for (let a = 0; a < 3; a++) q[a] -= r[a] / l * s; }
    const r = grad(), l = len(...r) || 1; for (let a = 0; a < 3; a++) { pos[i * 3 + a] = q[a]; nor[i * 3 + a] = r[a] / l; }
    const c = paint ? paint(q, [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]]) : [1, 1, 1]; col.set(c, i * 3);
  }
  return { pos: new Float32Array(pos), nor, col, idx: new Uint32Array(idx) };
}
// One file for all the parts of a figure. First the length of a list, then the list: each part's name, colour, box and counts.
// Then for each part: points in 16 bits, normals in 8 bits, triangles in 16 bits.
export function pack(path, parts) {
  const list = [], bufs = []; let at = 0; const put = (a) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); bufs.push(b); at += b.length; const pad = (4 - at % 4) % 4; if (pad) { bufs.push(Buffer.alloc(pad)); at += pad; } };
  for (const { name, color, mesh: m } of parts) {
    const N = m.pos.length / 3, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; if (N > 65535) throw new Error(name + " has too many points"); for (let i = 0; i < N * 3; i++) { lo[i % 3] = Math.min(lo[i % 3], m.pos[i]); hi[i % 3] = Math.max(hi[i % 3], m.pos[i]); }
    const P = new Uint16Array(N * 3), Q = new Int8Array(N * 3); for (let i = 0; i < N * 3; i++) { P[i] = Math.round((m.pos[i] - lo[i % 3]) / (hi[i % 3] - lo[i % 3]) * 65535); Q[i] = Math.round(m.nor[i] * 127); }
    list.push({ name, color, n: N, t: m.idx.length, at, lo: lo.map((x) => +x.toFixed(5)), hi: hi.map((x) => +x.toFixed(5)) }); put(P); put(Q); put(new Uint16Array(m.idx));
  }
  let head = JSON.stringify(list); head += " ".repeat((4 - (head.length + 4) % 4) % 4); const len = Buffer.alloc(4); len.writeUInt32LE(head.length); writeFileSync(path, Buffer.concat([len, Buffer.from(head), ...bufs])); console.log(path.split("/").pop(), list.map((l) => `${l.name} ${l.n}`).join(", "), "·", Math.round((at + head.length) / 1024) + " KB");
}
// A mesh of one part, in a box that fits it. A coarse look finds the box first.
export function fit(f, lo, hi, step) {
  const a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9], c = step * 3, p = [0, 0, 0]; for (p[0] = lo[0]; p[0] <= hi[0]; p[0] += c) for (p[1] = lo[1]; p[1] <= hi[1]; p[1] += c) for (p[2] = lo[2]; p[2] <= hi[2]; p[2] += c) if (f(p) < c * 1.2) for (let i = 0; i < 3; i++) { a[i] = Math.min(a[i], p[i]); b[i] = Math.max(b[i], p[i]); }
  return mesh(f, a.map((x) => x - c * 1.2), b.map((x) => x + c * 1.2), step);
}
