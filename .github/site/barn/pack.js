// Reads a figure that ../../models/barn.mjs wrote: a list of parts, each with its colour and its mesh.
import * as THREE from "three";
export async function load(url) {
  const res = await fetch(url); if (!res.ok) throw new Error(url + " " + res.status);
  const buf = await res.arrayBuffer(), len = new DataView(buf).getUint32(0, true), list = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))), base = 4 + len, pad = (n) => n + (4 - n % 4) % 4, out = {};
  for (const { name, color, n, t, at, lo, hi } of list) {
    let o = base + at; const P = new Uint16Array(buf, o, n * 3); o += pad(n * 6); const Q = new Int8Array(buf, o, n * 3); o += pad(n * 3); const I = new Uint16Array(buf, o, t), pos = new Float32Array(n * 3), nor = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { pos[i * 3 + a] = lo[a] + P[i * 3 + a] / 65535 * (hi[a] - lo[a]); nor[i * 4 + a] = Q[i * 3 + a]; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true)); g.setIndex(new THREE.BufferAttribute(I, 1)); g.computeBoundingSphere(); out[name] = { geo: g, color: new THREE.Color(...color) };
  }
  return out;
}
