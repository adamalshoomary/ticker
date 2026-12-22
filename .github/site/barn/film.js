// The camera: the picture in full light range, soft shade where things touch, focus by distance, glow round bright light, then the colour of the film.
import * as THREE from "three";
const VS = "out vec2 v; void main(){ v = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }";
export const pass = (fs, uniforms) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: "precision highp float; in vec2 v; out vec4 o;\n" + fs, uniforms, depthTest: false, depthWrite: false });
const sc = new THREE.Scene(), oc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))); tri.frustumCulled = false; sc.add(tri);
export const run = (r, m, to) => { tri.material = m; r.setRenderTarget(to); r.render(sc, oc); };
const LIN = "uniform sampler2D tD; uniform float near, far; float lin(vec2 u){ float z = texture(tD, u).x; return near * far / (far - z * (far - near)); }\nfloat ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }";
export function createFilm(r, look = {}) {
  const L = Object.assign({ ao: 1, aoR: .35, focus: 10, open: 0, maxR: .012, exposure: 1, bloom: .35, thresh: 1, sat: 1.05, contrast: .3, low: [0, 0, 0], high: [1, 1, 1], vig: .35, grain: .02, aoTint: [.02, .03, .06] }, look);
  const type = THREE.HalfFloatType, N = 6, rt = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...o });
  const main = rt({ samples: 4, depthBuffer: true }); main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const ao = rt(), calm = rt(), shaded = rt(), soft = rt(), film = rt(), glow = Array.from({ length: N }, () => rt()), up = Array.from({ length: N }, () => rt());
  const D = { tD: { value: main.depthTexture }, near: { value: 1 }, far: { value: 10 } }, px = { value: new THREE.Vector2() }, cam = { tanF: { value: 1 }, asp: { value: 1 } };
  const mAO = pass(`uniform vec2 px; uniform float tanF, asp, R; ${LIN}
    vec3 P(vec2 u){ float z = lin(u); return vec3((u * 2. - 1.) * vec2(tanF * asp, tanF) * z, -z); }
    void main(){
      vec3 p = P(v), a = P(v + vec2(px.x, 0.)) - p, b = p - P(v - vec2(px.x, 0.)), c = P(v + vec2(0., px.y)) - p, d = p - P(v - vec2(0., px.y)), n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(d.z) ? c : d));
      float t = ign(gl_FragCoord.xy) * 6.2832, s = 0., rr = R / (-p.z * tanF) * .5;
      for (int i = 0; i < 9; i++) { float f = (float(i) + .5) / 9., an = float(i) * 2.39996 + t; vec3 q = P(v + vec2(cos(an) / asp, sin(an)) * f * rr) - p; float l = length(q); s += max(0., dot(q / max(l, 1e-4), n) - .12) * smoothstep(R, R * .1, l); }
      o = vec4(vec3(clamp(1. - s / 9. * 2.4, 0., 1.)), 1.);
    }`, { ...D, px, ...cam, R: { value: L.aoR } });
  const mCalm = pass(`uniform sampler2D tA; uniform vec2 px; ${LIN} void main(){ float z = lin(v), s = 0., k = 0.; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 u = v + vec2(x, y) * px * 3.; float w = exp(-abs(lin(u) - z) / z * 90.); s += texture(tA, u).r * w; k += w; } o = vec4(vec3(s / k), 1.); }`, { ...D, tA: { value: ao.texture }, px });
  const mShade = pass(`uniform sampler2D tC, tA; uniform float ao, aoFar; uniform vec3 tint; ${LIN} void main(){ float zz = lin(v); vec3 c = min(texture(tC, v).rgb, vec3(40.)); o = vec4(c * mix(tint, vec3(1.), mix(1., texture(tA, v).r, ao * exp(-pow(zz / aoFar, 2.)))), lin(v)); }`, { ...D, tC: { value: main.texture }, tA: { value: calm.texture }, ao: { value: L.ao }, aoFar: { value: L.aoFar ?? 1e4 }, tint: { value: new THREE.Vector3(...L.aoTint) } });
  const lens = { focus: { value: L.focus }, open: { value: L.open }, maxR: { value: L.maxR }, asp: cam.asp }, COC = "uniform float focus, open, maxR, asp; float coc(float z){ return clamp(abs(z - focus) / z * open, 0., 1.) * maxR; }";
  const mSoft = pass(`uniform sampler2D t; ${COC} float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
    void main(){ vec4 c = texture(t, v); float me = coc(c.a), turn = ign(gl_FragCoord.xy) * 6.2832, k = 1.; vec3 acc = c.rgb;
      for (int i = 0; i < 13; i++) { float f = sqrt((float(i) + .5) / 13.) * maxR, a = float(i) * 2.39996 + turn; vec4 s = texture(t, v + vec2(cos(a) / asp, sin(a)) * f); float q = coc(s.a); if (s.a > c.a) q = min(q, me * 1.2); float w = smoothstep(f - maxR * .16, f + maxR * .16, q) * (1. + min(dot(s.rgb, vec3(.33)), 5.) * .6); acc += s.rgb * w; k += w; }
      o = vec4(acc / k, me); }`, { t: { value: shaded.texture }, ...lens });
  const mFilm = pass(`uniform sampler2D t, s; uniform vec2 px; ${COC} void main(){ vec4 c = texture(t, v), b = (texture(s, v + px * vec2(1.4, .5)) + texture(s, v + px * vec2(-1.4, -.5)) + texture(s, v + px * vec2(-.5, 1.4)) + texture(s, v + px * vec2(.5, -1.4))) * .25; o = vec4(mix(c.rgb, b.rgb, smoothstep(px.y * .8, px.y * 2.4, max(coc(c.a), b.a))), 1.); }`, { t: { value: shaded.texture }, s: { value: soft.texture }, px, ...lens });
  const mDown = pass("uniform sampler2D t; uniform vec2 q; uniform float first, thresh; void main(){ vec3 c = vec3(0.); for (int i = 0; i < 4; i++) c += min(texture(t, v + (vec2(i & 1, i >> 1) * 2. - 1.) * q).rgb, vec3(24.)); c /= 4.; if (first > .5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(thresh, thresh * 2.6, l); } o = vec4(c, 1.); }", { t: { value: null }, q: { value: new THREE.Vector2() }, first: { value: 0 }, thresh: { value: L.thresh } });
  const mUp = pass("uniform sampler2D t, b; uniform vec2 q; void main(){ vec3 c = vec3(0.); for (int i = 0; i < 4; i++) c += texture(b, v + (vec2(i & 1, i >> 1) * 2. - 1.) * q * .75).rgb; o = vec4(texture(t, v).rgb + c / 4., 1.); }", { t: { value: null }, b: { value: null }, q: { value: new THREE.Vector2() } });
  const mOut = pass(`uniform sampler2D t, b; uniform float exposure, bloom, sat, contrast, vig, grain, time, fade; uniform vec3 low, high; uniform vec2 px;
    vec3 fit(vec3 x){ x *= .82; return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
    void main(){
      vec2 d = (v - .5) * dot(v - .5, v - .5) * px.y * 2.6; vec3 c = vec3(texture(t, v + d).r, texture(t, v).g, texture(t, v - d).b);
      c = (c + texture(b, v).rgb * bloom / 6.) * exposure * fade; c = fit(c); float g = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(g), c, sat);
      c = pow(max(c, 0.), vec3(1. / 2.2)); c = mix(c, c * c * (3. - 2. * c), contrast); c = c * high + low * (1. - c) ;
      c *= mix(1. - vig, 1., smoothstep(.95, .25, length((v - .5) * vec2(1.05, .95)) * 1.25)); c += (fract(sin(dot(gl_FragCoord.xy + time, vec2(12.9898, 78.233))) * 43758.5453) - .5) * grain; o = vec4(c, 1.);
    }`, { t: { value: film.texture }, b: { value: up[0].texture }, px, time: { value: 0 }, fade: { value: 1 }, ...Object.fromEntries(["exposure", "bloom", "sat", "contrast", "vig", "grain"].map((k) => [k, { value: L[k] }])), low: { value: new THREE.Vector3(...L.low) }, high: { value: new THREE.Vector3(...L.high) } });
  const half = (t, w, h, k) => t.setSize(Math.max(2, Math.ceil(w / k)), Math.max(2, Math.ceil(h / k)));
  return {
    main, lens, out: mOut.uniforms, look: L,
    resize(w, h) { for (const t of [main, shaded, film]) t.setSize(w, h); for (const t of [soft, ao, calm]) half(t, w, h, 2); px.value.set(1 / w, 1 / h); glow.forEach((t, i) => half(t, w, h, 2 << i)); up.forEach((t, i) => half(t, w, h, 2 << i)); },
    render(scene, camera, to = null) {
      r.setRenderTarget(main); r.clear(); r.render(scene, camera);
      D.near.value = camera.near; D.far.value = camera.far; cam.tanF.value = Math.tan(camera.fov * Math.PI / 360); cam.asp.value = camera.aspect;
      if (L.ao > 0) { run(r, mAO, ao); run(r, mCalm, calm); } run(r, mShade, shaded);
      if (lens.open.value > 0) { run(r, mSoft, soft); run(r, mFilm, film); mDown.uniforms.t.value = film.texture; mOut.uniforms.t.value = film.texture; } else mOut.uniforms.t.value = shaded.texture;
      const base = lens.open.value > 0 ? film : shaded;
      glow.forEach((g, i) => { const s = i ? glow[i - 1] : base; mDown.uniforms.t.value = s.texture; mDown.uniforms.q.value.set(1 / s.width, 1 / s.height); mDown.uniforms.first.value = i ? 0 : 1; run(r, mDown, g); });
      let last = glow[N - 1]; for (let i = N - 2; i >= 0; i--) { mUp.uniforms.t.value = glow[i].texture; mUp.uniforms.b.value = last.texture; mUp.uniforms.q.value.set(1 / last.width, 1 / last.height); run(r, mUp, up[i]); last = up[i]; }
      run(r, mOut, to);
    },
  };
}
// Shadows with a soft edge: a few looks at the shadow map, turned by a different angle at each point. The first is for a lamp that shines one way, the second for a lamp that shines all round.
export function softShadows(size = 2.2) {
  const k = "shadowmap_pars_fragment"; let s = THREE.ShaderChunk[k]; const TURN = "float tn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832;", swap = (from, to, code) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0) return; s = s.slice(0, a) + code + s.slice(b); };
  swap("#if defined( SHADOWMAP_TYPE_PCF )", "#elif defined( SHADOWMAP_TYPE_PCF_SOFT )", `#if defined( SHADOWMAP_TYPE_PCF )
      vec2 tx = vec2(1.) / shadowMapSize; ${TURN} shadow = 0.;
      for (int i = 0; i < 7; i++) { float f = sqrt((float(i) + .5) / 7.) * ${size.toFixed(2)} * shadowRadius, an = float(i) * 2.39996 + tn; shadow += texture2DCompare(shadowMap, shadowCoord.xy + vec2(cos(an), sin(an)) * f * tx, shadowCoord.z); } shadow /= 7.;
    `);
  swap("vec2 offset = vec2( - 1, 1 ) * shadowRadius * texelSize.y;", "#else\n\t\t\t\tshadow = texture2DCompare( shadowMap, cubeToUV", `${TURN} vec3 sa = normalize(cross(bd3D, abs(bd3D.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.))), sb = cross(bd3D, sa); shadow = 0.;
      for (int i = 0; i < 5; i++) { float f = sqrt((float(i) + .5) / 5.) * 1.8 * shadowRadius * texelSize.y, an = float(i) * 2.39996 + tn; shadow += texture2DCompare(shadowMap, cubeToUV(bd3D + (sa * cos(an) + sb * sin(an)) * f, texelSize.y), dp); } shadow /= 5.;
			`);
  THREE.ShaderChunk[k] = s;
}
