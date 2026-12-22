// Starts the page: films the barn, lights the lamp, and joins the keys on the crate to the page's real links.
import * as THREE from "three";
import { clamp, sstep, V } from "./kit.js";
import { create } from "./barn.js";
import { createFilm } from "./film.js";
import { createSound } from "./sound.js";

const root = document.documentElement, canvas = document.getElementById("view"), params = new URLSearchParams(location.search), card = params.has("card"), at = params.has("at") ? parseFloat(params.get("at")) || 0 : null;   // ?card holds one still frame for the link preview picture, ?at=5 holds the film at 5 seconds, and ?still&bare draws barn.jpg, the picture on the plain page
const still = card || params.has("still") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const LINE = "Install the ticker mod from https://github.com/adamalshoomary/ticker.";
const LOOK = { ao: .9, aoR: .25, exposure: 1.12, bloom: .8, thresh: 1.5, sat: 1.08, contrast: .42, low: [.004, .006, .022], high: [1.02, 1, .97], vig: .42, grain: .022, open: .5, maxR: .006, aoTint: [.05, .04, .08] };
function fail(err) { root.classList.remove("live", "boot"); root.classList.add("fallback"); if (err) console.error(err); }

// The copy button works with or without the barn.
const say = document.getElementById("say"), copy = document.getElementById("k-copy"), COPY = copy.textContent; let afterCopy = (ok) => { copy.textContent = ok ? "Copied" : "Copy failed"; setTimeout(() => { copy.textContent = COPY; }, 2400); };
copy.addEventListener("click", async () => {
  let ok = true;
  try { await navigator.clipboard.writeText(LINE); }
  catch (err) {                                                    // an older way, for a browser that refuses the first
    const box = document.createElement("textarea"); box.value = LINE; box.setAttribute("readonly", ""); box.style.cssText = "position:fixed;left:-99px;top:0;opacity:0"; document.body.append(box); box.select(); try { ok = document.execCommand("copy"); } catch (e) { ok = false; } box.remove(); copy.focus({ preventScroll: true });
  }
  afterCopy(ok); say.textContent = ok ? "Copied. Paste it into Claude Code." : "Copy failed. The line is: " + LINE;
});

async function start() {
  if (params.has("plain")) return fail();                          // ?plain shows the page without the barn
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" }); } catch (err) { return fail(err); }
  if (!renderer.capabilities.isWebGL2) return fail();
  root.classList.add("boot"); if (still) root.classList.add("still"); if (card) root.classList.add("card"); renderer.setPixelRatio(1); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  let lost = false; canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; fail(); });
  // The words on the keys are painted, so their typeface has to be here first.
  if (document.fonts) await Promise.all(["600 40px", "700 40px"].map((f) => document.fonts.load(f + ' "Barlow Condensed"').catch(() => {})));
  const tall = !card && innerWidth / innerHeight < .9;           // a narrow window gets its own framing, so turning a phone builds the page again
  addEventListener("resize", () => { if (!card && innerWidth / innerHeight < .9 !== tall) location.reload(); });
  const barn = await create(renderer, { tall, lite: tall, bare: params.has("bare") }), film = createFilm(renderer, LOOK), sound = createSound(), cam = new THREE.PerspectiveCamera(33, 1, .3, 40);
  barn.on.tap = () => sound.tap(); barn.on.kick = () => sound.kick(); barn.on.beat = () => sound.beat();

  let W = 1, H = 1, scale = 1, dirty = 3;
  function resize() {
    W = card ? 1280 : innerWidth; H = card ? 640 : innerHeight; const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt((card ? 9e6 : 1.2e6) / (W * H))) * scale, w = Math.max(2, Math.round(W * dpr)), h = Math.max(2, Math.round(H * dpr));
    renderer.setSize(w, h, false); film.resize(w, h); barn.resize(w, h); barn.frame(W / H); film.lens.focus.value = barn.view.focus; root.classList.toggle("tall", W / H < .9); cam.fov = barn.view.fov; cam.aspect = W / H; cam.updateProjectionMatrix(); dirty = 3;
  }
  addEventListener("resize", resize); resize();

  // ---------------------------------------------------------------- the lamp is in your hand: it goes where you point
  const REST = { x: .38, y: .10 }, aim = { ...REST }, look = { x: 0, y: 0, sx: 0, sy: 0 }, ray = new THREE.Raycaster(), wall = new THREE.Plane(V(0, 0, 1), 0), hit = V(); let idle = 99;
  const point = (e) => { ray.setFromCamera({ x: e.clientX / W * 2 - 1, y: 1 - e.clientY / H * 2 }, cam); return ray.ray.intersectPlane(wall, hit) ? { x: hit.x - barn.egg.x, y: hit.y - barn.egg.y } : { x: 9, y: 9 }; }, over = (p) => (p.x / barn.egg.a) ** 2 + (p.y / barn.egg.b) ** 2 < 1;
  const hold = (e) => { const p = point(e); idle = 0; aim.x = clamp(p.x, -.62, .46); aim.y = clamp(p.y, -.72, .72); };
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") { look.x = clamp(e.clientX / W * 2 - 1, -1, 1); look.y = clamp(e.clientY / H * 2 - 1, -1, 1); } if (!e.target.closest?.("a, button")) hold(e); }, { passive: true });
  document.addEventListener("mouseleave", () => { look.x = look.y = 0; idle = 99; });
  // Knock on the shell and it knocks back.
  let knocks = 0, reply = 0; addEventListener("pointerdown", (e) => { if (still || awake < .9 || e.target.closest?.("a, button")) return; hold(e); if (!over(point(e))) return; sound.knock(); barn.spring.rockV += .10; knocks = Math.min(5, knocks + 1); reply = .75; });

  // ---------------------------------------------------------------- the keys on the crate are the page's real links
  const els = Object.fromEntries(["install", "copy", "github", "sound"].map((id) => [id, document.getElementById("k-" + id)])), key = (id) => barn.keys.find((k) => k.id === id);
  for (const [id, el] of Object.entries(els)) {
    const set = (o) => { Object.assign(key(id), o); dirty = 60; };
    el.addEventListener("pointerenter", () => set({ hot: true })); el.addEventListener("pointerleave", () => set({ hot: false, down: false }));
    el.addEventListener("focus", () => { if (el.matches(":focus-visible")) set({ hot: true }); }); el.addEventListener("blur", () => set({ hot: false }));
    el.addEventListener("pointerdown", () => set({ down: true })); for (const up of ["pointerup", "pointercancel"]) el.addEventListener(up, () => set({ down: false }));
    el.addEventListener("click", () => set({ flash: 1 }));
  }
  els.install.addEventListener("click", () => { key("install").say("PRESS RETURN", 6); dirty = 420; say.textContent = "Opening Claude Code. Press Return there. If nothing opens, copy the install line and paste it into Claude Code."; });
  afterCopy = (ok) => { key("copy").say(ok ? "COPIED" : "FAILED"); dirty = 200; };
  els.sound.addEventListener("click", () => { const on = sound.toggle(); els.sound.setAttribute("aria-pressed", on); key("sound").lit = on; dirty = 60; say.textContent = on ? "Sound on." : "Sound off."; });
  document.addEventListener("visibilitychange", () => sound.hush(document.hidden));

  // Lay each real link over its key, so a click, a tap or the Tab key reaches it.
  const p3 = V();
  function place() {
    for (const { id, world } of barn.keys) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of world) { p3.copy(q).project(cam); const x = (p3.x + 1) / 2 * W, y = (1 - p3.y) / 2 * H; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const more = tall ? Math.max(0, 44 - (y1 - y0)) : 0, el = els[id]; if (id === "copy") y0 -= more; else if (id === "github") y1 += more;     // on a phone the two small keys take taps from the space beside them too
      el.style.transform = `translate(${x0.toFixed(1)}px, ${y0.toFixed(1)}px)`; el.style.width = (x1 - x0).toFixed(1) + "px"; el.style.height = (y1 - y0).toFixed(1) + "px";
    }
  }

  // ---------------------------------------------------------------- the film: a dark barn, an egg like a stone, then the lamp
  const UP = .1, LIT = 1.9, WAKE = 3.3, WORDS = 4.3, right = V(), up = V(), fwd = V(), Y = V(0, 1, 0); let last = performance.now(), t = 0, frames = 0, slow = 0, fast = 0, tries = 0, awake = still ? 1 : 0, stirred = false;
  function tick(dt, raw) {
    t += dt; frames++; idle += dt; look.sx += (look.x - look.sx) * Math.min(1, dt * 2.2); look.sy += (look.y - look.sy) * Math.min(1, dt * 2.2);
    if (still) Object.assign(aim, REST); else if (idle > 4) { aim.x = REST.x - .06 + Math.sin(t * .31 + 1.2) * .13; aim.y = REST.y + Math.sin(t * .23 + 1) * .16; }
    const u = t - LIT, lamp = still ? 1 : u < 0 ? 0 : u < .10 ? u * 5 : u < .22 ? .12 : u < .30 ? .55 : u < .42 ? .22 : clamp(.22 + sstep(.42, 1.5, u) * .78); awake = still ? 1 : sstep(WAKE, WAKE + .7, t); if (!still && !stirred && t > WAKE + .95) { stirred = true; barn.baby.start("kick"); }
    if (t > WORDS || still) root.classList.add("told");
    if (reply > 0 && !barn.baby.busy && (reply -= dt) <= 0) { barn.baby.start("tap", { n: knocks }); knocks = 0; }
    const v = barn.view, m = still ? 0 : 1, back = m * (1 - sstep(0, 1, t / 8)) * .55; fwd.subVectors(v.target, v.pos).normalize(); right.crossVectors(fwd, Y).normalize(); up.crossVectors(right, fwd);
    cam.position.copy(v.pos).addScaledVector(fwd, -back).addScaledVector(right, m * (look.sx * v.sway + Math.sin(t * .21) * .012)).addScaledVector(up, m * (-look.sy * v.sway * .4 + Math.sin(t * .17 + 1) * .008)); cam.lookAt(v.target); cam.updateMatrixWorld();
    barn.update(t, dt, { lamp, awake, aim, still }); barn.before(cam); film.out.time.value = still ? 0 : t % 7; film.out.fade.value = still ? 1 : sstep(UP, UP + 1.3, t); film.render(barn.scene, cam); place();
    if (frames === 2) root.classList.add("live");
    // Draw less sharply on a slow machine. The opening redraws the shadows, so it is judged less strictly. When the machine has time again, the picture gets its sharpness back.
    if (!still && at === null && frames > 40) { if (raw > (t < 6 ? .036 : .0215) && raw < .12) slow++; else if (raw < .0175) fast++; if (slow > 45) { if (scale > .5) { scale = Math.max(.5, scale * .85); resize(); } slow = fast = 0; } else if (fast > 420) { if (scale < 1 && tries < 6) { tries++; scale = Math.min(1, scale / .85); resize(); } slow = fast = 0; } }
  }
  function frame(now) { if (lost) return; const raw = (now - last) / 1000; last = now; if (at !== null) { if (dirty-- > 0) tick(0, 0); } else if (!still || dirty > 0) { dirty--; tick(Math.min(.05, raw), raw); } requestAnimationFrame(frame); }
  // The name is on screen for a moment before the picture comes up behind it.
  if (!still && at === null) await new Promise((ok) => setTimeout(ok, Math.max(0, 1250 - performance.now())));
  if (at !== null) for (let i = 0; i < at * 30; i++) tick(1 / 30, 0);
  requestAnimationFrame((n) => { last = n; frame(n); });
  if (params.has("debug")) window.__barn = { barn, film, renderer, sound, aim, get scale() { return scale; }, get t() { return t; }, step(n, dt = 1 / 30) { for (let i = 0; i < n; i++) tick(dt, 0); } };   // ?debug lets a test step the film frame by frame
}
start().catch(fail);
