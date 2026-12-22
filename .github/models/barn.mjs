// The models in the barn: the farmer, the hen, and the parts of the hatchling. Run: node .github/models/barn.mjs
import { fit, pack, smin, smax, cone, ell, sph, box, rot, len } from "./sdf.mjs";
const out = new URL("../site/barn/", import.meta.url).pathname, only = process.argv[2];
const bake = (name, shape, colors, lo, hi, steps) => { if (only && only !== name) return; pack(out + name + ".bin", Object.keys(colors).map((k) => ({ name: k, color: colors[k], mesh: fit((p) => shape(p)[k], lo, hi, steps[k] || steps.all) }))); };

// ---- the farmer: +x is ahead. He leans in, one hand on the shell, the other behind the egg with the lamp. Metres.
{
  const parts = (p) => { const z = Math.abs(p[2]), q = [p[0], p[1], z], HIP = [-.06, .95, 0], CH = [.12, 1.33, 0], HD = [.33, 1.60, 0];
    const leg = smin(cone(p, [-.06, .92, .10], [.03, .50, .12], .122, .098), cone(p, [.03, .50, .12], [.0, .12, .13], .100, .100), .10), leg2 = smin(cone(p, [-.06, .92, -.10], [-.14, .50, -.13], .122, .098), cone(p, [-.14, .50, -.13], [-.28, .13, -.13], .100, .100), .10);
    let den = smin(smin(leg, leg2, .05), smin(ell(p, HIP, [.175, .16, .185]), cone(p, HIP, [.06, 1.20, 0], .165, .175), .06), .05) + .0016 * Math.sin(p[1] * 42 + p[0] * 25); const bib = smax(smin(cone(p, HIP, CH, .184, .188), ell(p, CH, [.198, .168, .20]), .06), Math.max(p[1] - 1.36 - (p[0] - .1) * .1, z - .125), .015); den = smin(den, bib, .03); const strap = Math.max(Math.abs(smin(ell(p, [.10, 1.36, 0], [.186, .166, .232]), cone(p, HIP, CH, .170, .177), .1)) - .017, Math.abs(z - .10) - .024, 1.2 - p[1]); 
    const boot = Math.min(smin(cone(p, [.0, .16, .13], [.0, .07, .13], .072, .076), ell(p, [.08, .055, .13], [.155, .066, .072]), .04), smin(cone(p, [-.30, .17, -.13], [-.29, .07, -.13], .072, .076), ell(p, [-.21, .055, -.13], [.155, .066, .072]), .04)), sole = Math.min(box(p, [.06, .010, .13], [.17, .014, .072], .012), box(p, [-.23, .010, -.13], [.17, .014, .072], .012));
    const sL = [.12, 1.42, .20], eL = [.32, 1.20, .33], hL = [.55, 1.30, .25], sR = [.12, 1.42, -.20], eR = [.38, 1.24, -.42], hR = [.74, 1.22, -.62];
    let sh = smin(ell(p, [.10, 1.36, 0], [.17, .15, .215]), cone(p, HIP, CH, .15, .16), .1); sh = smin(sh, Math.min(smin(cone(p, sL, eL, .085, .07), cone(p, eL, hL, .068, .05), .05), smin(cone(p, sR, eR, .085, .07), cone(p, eR, hR, .068, .05), .05)) + .0022 * Math.sin(p[0] * 46 + p[1] * 34), .06); sh = smin(sh, Math.max(len(len(p[0] - .16, p[2]) - .088, p[1] - 1.49 + (p[0] - .16) * .3) - .026), .02);
    const HH = [.62, 1.355, .245], fing = (dy, dz, a) => cone(p, [HH[0] + .015, HH[1] + .03, HH[2] + dz * .5], [HH[0] + .055 + a, HH[1] + .115 + dy, HH[2] + dz * 1.35], .0165, .0125); let palm = smin(ell(p, HH, [.034, .058, .050]), cone(p, [.565, 1.31, .25], HH, .040, .034), .03); for (const [dy, dz, a] of [[.0, -.042, .012], [.014, -.014, .012], [.010, .016, .008], [-.012, .044, .002]]) palm = smin(palm, fing(dy, dz, a), .010); palm = smin(palm, cone(p, [HH[0], HH[1] - .01, HH[2] + .03], [HH[0] + .03, HH[1] + .035, HH[2] + .088], .017, .013), .012); const hand = Math.min(palm, ell(p, [.78, 1.21, -.64], [.05, .045, .045])); let hd = smin(ell(p, HD, [.128, .155, .118]), ell(p, [.38, 1.535, 0], [.095, .09, .088]), .06); hd = smin(hd, ell(p, [.470, 1.592, 0], [.050, .034, .034]), .02); hd = smin(hd, cone(p, [.15, 1.43, 0], [.28, 1.56, 0], .068, .068), .04); const ear = ell(p, [.315, 1.585, z < 0 ? 0 : .122], [.030, .042, .018]), earB = ell(q, [.315, 1.585, .122], [.030, .042, .018]); void ear;
    const tache = smin(smin(ell(p, [.458, 1.548, 0], [.036, .024, .052]), cone(q, [.450, 1.545, .035], [.405, 1.512, .092], .026, .012), .02), smax(ell(p, [.372, 1.520, 0], [.114, .108, .104]), p[1] - 1.522 - (.45 - p[0]) * .42, .02), .035), hair = smax(ell(p, [.300, 1.60, 0], [.137, .145, .128]), -box(p, [.44, 1.58, 0], [.12, .16, .2], .04), .02);
    const h = rot(p, [.33, 1.70, 0], 2, .16), crown = smin(ell(h, [.31, 1.735, 0], [.142, .115, .130]), Math.max(ell(h, [.31, 1.70, 0], [.148, .16, .136]), 1.69 - h[1]), .02), rb = len(h[0] - .325, h[2]), brim = Math.max(Math.abs(h[1] - 1.700 - rb * rb * .22 * (Math.abs(h[2]) / (rb + .01)) + (rb - .2) * .10) - .015, rb - .262 - .012 * Math.sin(Math.atan2(h[2], h[0] - .3) * 5)), band = Math.max(ell(h, [.31, 1.735, 0], [.150, .13, .138]), Math.abs(h[1] - 1.735) - .018);
    const eyes = sph(q, [.437, 1.627, .056], .0125); const btn = Math.min(sph(p, [.302, 1.325, .095], .014), sph(p, [.302, 1.325, -.095], .014));
    return { denim: den, straps: strap, boots: boot, soles: sole, shirt: sh, hand, skin: Math.min(hd, earB), beard: Math.min(tache, hair), eyes, hat: Math.min(crown, brim), band, buttons: btn }; };
  bake("farmer", parts, { denim: [.045, .085, .20], straps: [.045, .085, .20], boots: [.09, .055, .035], soles: [.02, .02, .02], shirt: [.52, .10, .07], hand: [.56, .30, .18], skin: [.56, .30, .18], beard: [.55, .52, .48], eyes: [.01, .008, .008], hat: [.40, .27, .12], band: [.10, .05, .03], buttons: [.7, .5, .2] },
    [-.6, -.04, -.8], [.95, 1.98, .5], { all: .013, denim: .017, straps: .009, shirt: .015, boots: .015, eyes: .004, buttons: .006, hand: .0085, band: .012, hat: .0095, soles: .012, beard: .011 });
}

// ---- the hen: +x is ahead.
{
  const parts = (p) => { const z = Math.abs(p[2]), q = [p[0], p[1], z]; const fe = .006 * Math.sin(p[0] * 60 + Math.sin(p[1] * 50) * 1.5) * Math.sin(p[1] * 55); let b = smin(ell(rot(p, [0, .26, 0], 2, .22), [0, .26, 0], [.21, .150, .135]), cone(p, [.12, .32, 0], [.20, .47, 0], .095, .052), .09); b = smin(b, ell(p, [.205, .505, 0], [.058, .056, .046]), .04) + fe;
    let tail = 1e9; for (let i = 0; i < 5; i++) { const a = 2.1 + i * .22, l = .22 - Math.abs(i - 1.5) * .015; tail = smin(tail, ell(rot(p, [-.17, .32, 0], 2, a), [-.17 + l * .55, .32, 0], [l * .62, .038, .022]), .012); } const wing = ell(rot(q, [-.02, .28, .125], 2, .30), [-.02, .28, .125], [.135, .078, .03]) + .006 * Math.sin(p[0] * 70 - p[1] * 40);
    const comb = Math.max(Math.min(sph(p, [.225, .572, 0], .026), sph(p, [.193, .580, 0], .028), sph(p, [.160, .566, 0], .023)), z - .012), wat = Math.min(ell(q, [.255, .455, .014], [.015, .028, .010])), beak = cone(p, [.250, .515, 0], [.300, .540, 0], .020, .004), eye = sph(q, [.226, .520, .040], .0095);
    const lg = Math.min(cone(q, [.0, .14, .05], [.01, .015, .055], .013, .010), cone(q, [.01, .012, .055], [.075, .008, .055], .010, .005), cone(q, [.01, .012, .055], [.06, .008, .095], .010, .005), cone(q, [.01, .012, .055], [-.035, .008, .055], .010, .005));
    return { body: b, tail, wings: wing, comb: Math.min(comb, wat), beak: Math.min(beak, lg), eyes: eye }; };
  bake("hen", parts, { body: [.80, .70, .56], tail: [.30, .16, .08], wings: [.70, .56, .40], comb: [.62, .035, .03], beak: [.75, .42, .06], eyes: [.015, .01, .01] }, [-.5, -.02, -.22], [.34, .64, .22], { all: .009, body: .010, comb: .0065, beak: .006, eyes: .0035 });
}

// ---- the hatchling, side on and facing left, in parts that turn about their joints. Only its outline shows, so the back is a strip that the page draws. The egg is 2 tall.
{
  const parts = (p) => {
    let head = smin(ell(p, [-.27, .22, 0], [.205, .19, .16]), cone(p, [-.36, .14, 0], [-.50, -.05, 0], .105, .058), .08); head = smin(head, ell(p, [-.485, -.035, 0], [.045, .04, .05]), .04); for (const [x, y, a] of [[-.17, .39, .5], [-.245, .425, .9]]) head = smin(head, cone(p, [x, y - .04, 0], [x + .045 * a, y + .075, 0], .035, .009), .03);
    const jaw = smin(cone(p, [-.24, .10, 0], [-.40, -.09, 0], .070, .036), ell(p, [-.22, .12, 0], [.07, .06, .07]), .03);
    let leg = smin(ell(rot(p, [.20, -.30, 0], 2, .6), [.20, -.30, 0], [.25, .155, .2]), cone(p, [.02, -.20, 0], [.14, -.62, 0], .078, .045), .05);
    let foot = cone(p, [.14, -.62, 0], [-.10, -.665, 0], .045, .034); for (const b of [[-.215, -.715], [-.23, -.66], [-.205, -.61]]) foot = smin(foot, cone(p, [-.085, -.664, 0], [b[0], b[1], 0], .026, .009), .015);
    const upper = cone(p, [.12, .16, 0], [-.04, -.02, 0], .056, .037); let fore = cone(p, [-.04, -.02, 0], [-.17, 0, 0], .036, .026); for (const e of [[-.265, .055], [-.285, .0], [-.255, -.05]]) fore = smin(fore, cone(p, [-.165, 0, 0], [e[0], e[1], 0], .019, .008), .012);
    return { head, jaw, leg, foot, upper, fore };
  };
  bake("hatchling", parts, { head: [0, 0, 0], jaw: [0, 0, 0], leg: [0, 0, 0], foot: [0, 0, 0], upper: [0, 0, 0], fore: [0, 0, 0] }, [-.8, -.9, -.25], [.6, .65, .25], { all: .016 });
}
