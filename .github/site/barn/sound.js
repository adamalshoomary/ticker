// The sound of the barn, all made here in the browser. Nothing is downloaded, and it starts only when you press the sound key.
// Air moving outside, a slow warm chord far back, a soft heart, and claws on the inside of a shell. No tune, no beeps.
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12), CHORDS = [[41, 53, 57, 60, 67], [38, 53, 57, 60, 64], [34, 50, 57, 60, 65], [36, 52, 55, 60, 64]], HOLD = 11;
export function createSound(given) {
  let ac = given || null, master, dry, wet, noise, on = false, timer = null, n = 0, next = 0; const LEVEL = 1.1;
  function init() {
    if (master) return;
    ac ||= new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = given ? LEVEL : 0; const soft = ac.createBiquadFilter(); soft.type = "lowpass"; soft.frequency.value = 4200; soft.Q.value = .3; master.connect(soft); soft.connect(ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate); { const d = noise.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { b = (b + (Math.random() * 2 - 1) * .02) / 1.02; d[i] = b * 3.5; } const f = 4000; for (let i = 0; i < f; i++) { const k = i / f; d[i] = d[i] * k + d[d.length - f + i] * (1 - k); } }
    dry = ac.createGain(); dry.connect(master); const len = Math.floor(ac.sampleRate * 1.7), ir = ac.createBuffer(2, len, ac.sampleRate); for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); let l = 0; for (let i = 0; i < len; i++) { l += ((Math.random() * 2 - 1) - l) * .22; x[i] = l * Math.pow(1 - i / len, 3.4); } }
    const room = ac.createConvolver(); room.buffer = ir; wet = ac.createGain(); wet.gain.value = .42; dry.connect(room); room.connect(wet); wet.connect(master);
    // air: it rises and falls over some twelve seconds
    const a = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), slow = ac.createOscillator(), depth = ac.createGain(); a.buffer = noise; a.loop = true; f.type = "bandpass"; f.frequency.value = 340; f.Q.value = .5; g.gain.value = .085; slow.frequency.value = .081; depth.gain.value = .045; slow.connect(depth); depth.connect(g.gain); a.connect(f); f.connect(g); g.connect(master); a.start(); slow.start();
  }
  const ping = (when, f, level, secs, to = dry, type = "sine", f1 = f) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, when); if (f1 !== f) o.frequency.exponentialRampToValueAtTime(f1, when + secs * .6); g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(level, when + Math.min(.012, secs * .2)); g.gain.exponentialRampToValueAtTime(.0001, when + secs); o.connect(g); g.connect(to); o.start(when); o.stop(when + secs + .02); };
  const puff = (when, f, q, level, secs) => { const s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; b.type = "bandpass"; b.frequency.value = f; b.Q.value = q; g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(level, when + .006); g.gain.exponentialRampToValueAtTime(.0001, when + secs); s.connect(b); b.connect(g); g.connect(dry); s.start(when, Math.random() * 3, secs + .05); };
  const chord = (when) => { for (const [i, m] of CHORDS[n++ % CHORDS.length].entries()) for (const cents of [-4, 4]) { const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter(), v = i ? .011 : .020; o.type = "triangle"; o.frequency.value = hz(m); o.detune.value = cents; f.type = "lowpass"; f.frequency.value = 520; g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(v, when + 4.5); g.gain.setValueAtTime(v, when + HOLD - 1); g.gain.linearRampToValueAtTime(0, when + HOLD + 4.5); o.connect(f); f.connect(g); g.connect(dry); o.start(when); o.stop(when + HOLD + 4.6); } };
  const plan = () => { while (next < ac.currentTime + 1) { chord(next); next += HOLD; } }, ready = () => master && on, now = () => ac.currentTime + .005;
  const beat = (w) => { ping(w, 96, .11, .20, dry, "sine", 58); ping(w + .22, 84, .065, .20, dry, "sine", 54); }, tap = (w, k = 1) => { const j = .96 + Math.random() * .08; ping(w, 1180 * j, .034 * k, .045); ping(w, 1930 * j, .016 * k, .03); ping(w, 430 * j, .040 * k, .06); }, kick = (w) => { ping(w, 128, .20, .30, dry, "sine", 50); puff(w + .02, 900, .6, .10, .35); }, knock = (w) => { ping(w, 620, .055, .06); ping(w, 1410, .018, .035); ping(w, 240, .06, .08); };
  return {
    toggle() { init(); on = !on; if (ac.state === "suspended") ac.resume(); const t = ac.currentTime; master.gain.cancelScheduledValues(t); master.gain.setTargetAtTime(on ? LEVEL : 0, t, on ? .6 : .25); if (on) { next = Math.max(next, t + .1); plan(); timer = setInterval(plan, 400); } else clearInterval(timer); return on; },
    beat() { if (ready()) beat(now()); }, tap() { if (ready()) tap(now()); }, kick() { if (ready()) kick(now()); }, knock() { if (ready()) knock(now()); },
    hush(hidden) { if (ready()) master.gain.setTargetAtTime(hidden ? 0 : LEVEL, ac.currentTime, .2); },
    // For a test or a film: writes some seconds of it to a given offline context, with [second, name] for each heartbeat, tap, kick and knock.
    sample(secs, events) { init(); on = true; for (let t = .1; t < secs; t += HOLD) chord(t); const play = { beat, tap, kick, knock }; for (const [t, name] of events) play[name](t); },
  };
}
