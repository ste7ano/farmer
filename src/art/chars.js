// Player + animal sprites, true top-down. Sprites are authored facing NORTH and
// rotated in 90-degree steps for the other facings (legitimate in bird's-eye view,
// and exactly how the reference vehicle reads). Shading is kept mostly radial so
// rotation doesn't fight the global light.

import { Pix, makeCanvas, mix, shade } from '../gfx/px.js';
import { Rng, hash2 } from '../core/rng.js';
import { PAL, SHADOW_ALPHA } from './palette.js';

function rotated(canvas, quarterTurns) {
  if (quarterTurns === 0) return canvas;
  const w = canvas.width, h = canvas.height;
  const out = makeCanvas(quarterTurns % 2 ? h : w, quarterTurns % 2 ? w : h);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(quarterTurns * Math.PI / 2);
  ctx.drawImage(canvas, -w / 2, -h / 2);
  return out;
}

function smallShadow(w, h, rx, ry) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = `rgba(${PAL.shadow[0]},${PAL.shadow[1]},${PAL.shadow[2]},${(SHADOW_ALPHA + 14) / 255})`;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

// Soft shadow with blur for larger shadows
function softShadow(w, h, rx, ry, blur = 2) {
  const c = makeCanvas(w + blur * 2, h + blur * 2);
  const ctx = c.getContext('2d');
  ctx.shadowColor = `rgba(${PAL.shadow[0]},${PAL.shadow[1]},${PAL.shadow[2]},${(SHADOW_ALPHA + 20) / 255})`;
  ctx.shadowBlur = blur;
  ctx.fillStyle = `rgba(${PAL.shadow[0]},${PAL.shadow[1]},${PAL.shadow[2]},${(SHADOW_ALPHA + 8) / 255})`;
  ctx.beginPath();
  ctx.ellipse(w / 2 + blur, h / 2 + blur, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

// ---------------------------------------------------------------- player
// Straw-hatted farmer, 14x16 canvas, authored facing north.
// swing: -1..1 walk phase; pose: 'idle' | 'walk' | 'tool'; toolFrame 0..2
function drawFarmerN(swing, pose, toolFrame, toolId) {
  const p = new Pix(16, 18);
  const cx = 8, cy = 9;

  // boots peeking ahead of the brim while walking (north = above)
  if (pose === 'walk') {
    const off = Math.round(swing * 2);
    p.fillRect(cx - 3, cy - 7 + Math.abs(off > 0 ? 0 : off), 2, 2, PAL.pants);
    p.fillRect(cx + 1, cy - 7 + Math.abs(off < 0 ? 0 : -off), 2, 2, PAL.pants);
  }

  // shoulders / body behind the hat (south side)
  p.ellipse(cx, cy + 4.4, 4.2, 2.6, PAL.shirt);
  p.ellipse(cx, cy + 4.9, 3.4, 1.8, PAL.shirtDark);
  // subtle shirt detail
  p.put(cx + 2, cy + 4, mix(PAL.shirt, [255, 255, 255], 0.15));
  p.put(cx - 2, cy + 4, shade(PAL.shirt, 0.9));

  // arms/hands
  if (pose === 'tool') {
    // both hands ahead holding tool
    const ext = toolFrame === 1 ? -8 : toolFrame === 0 ? -5 : -6;
    p.disc(cx - 3, cy + ext + 4, 1.4, PAL.skin);
    p.disc(cx + 3, cy + ext + 4, 1.4, PAL.skin);
    // hand highlights
    p.put(cx - 3, cy + ext + 3, mix(PAL.skin, [255, 255, 255], 0.2));
    p.put(cx + 3, cy + ext + 3, mix(PAL.skin, [255, 255, 255], 0.2));
    drawToolN(p, cx, cy + ext, toolId, toolFrame);
  } else {
    const a = pose === 'walk' ? Math.round(swing * 2) : 0;
    p.disc(cx - 4.6, cy + 3 - a, 1.3, PAL.skin);
    p.disc(cx + 4.6, cy + 3 + a, 1.3, PAL.skin);
    // hand highlights
    p.put(cx - 5, cy + 2 - a, mix(PAL.skin, [255, 255, 255], 0.18));
    p.put(cx + 5, cy + 2 + a, mix(PAL.skin, [255, 255, 255], 0.18));
  }

  // straw hat: brim + crown, subtle top-right highlight
  p.disc(cx, cy, 5.4, PAL.hat);
  p.disc(cx, cy, 5.4, PAL.hatDark, 0);
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++) {
      const d2 = x * x + y * y;
      if (d2 <= 5.4 * 5.4 && d2 > 3.4 * 3.4) {
        if ((x - y) > 3) p.put(cx + x, cy + y, mix(PAL.hat, [255, 255, 255], 0.18));
        if ((y - x) > 4) p.put(cx + x, cy + y, PAL.hatDark);
      }
    }
  p.disc(cx, cy, 3.1, PAL.hatDark);
  p.disc(cx, cy, 2.3, PAL.hat);
  p.put(cx + 1, cy - 1, mix(PAL.hat, [255, 255, 255], 0.28));
  p.put(cx + 2, cy, mix(PAL.hat, [255, 255, 255], 0.14));
  // woven hat texture hint
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3;
    const rx = Math.round(cx + Math.cos(a) * 2.8), ry = Math.round(cy + Math.sin(a) * 2.8);
    p.put(rx, ry, shade(PAL.hat, 0.92), 140);
  }
  // hair fringe visible at north edge (facing north)
  p.fillRect(cx - 2, cy - 6, 4, 1, PAL.hair);
  p.put(cx - 1, cy - 6, mix(PAL.hair, [255, 255, 255], 0.12));

  p.outline([46, 38, 26], 0.8, 5 + Math.round(swing * 3) + toolFrame * 7);
  return p.toCanvas();
}

function drawToolN(p, cx, cy, toolId, frame) {
  // tool held pointing north from (cx, cy)
  switch (toolId) {
    case 'hoe':
      p.line(cx, cy + 3, cx, cy - 2, PAL.woodMid);
      p.put(cx, cy + 2, PAL.woodLight);
      p.put(cx, cy, PAL.woodDark, 180);
      p.fillRect(cx - 2, cy - 4, 4, 2, PAL.slateMid);
      p.fillRect(cx - 2, cy - 4, 4, 1, PAL.slateLight);
      p.put(cx - 1, cy - 4, mix(PAL.slateLight, [255, 255, 255], 0.2));
      p.put(cx + 1, cy - 3, PAL.slateDark, 160);
      break;
    case 'can':
      p.fillRect(cx - 2, cy - 3, 5, 4, PAL.slateMid);
      p.fillRect(cx - 2, cy - 3, 5, 1, PAL.slateLight);
      p.put(cx - 1, cy - 3, mix(PAL.slateLight, [255, 255, 255], 0.24));
      p.put(cx - 3, cy - 1, PAL.slateDark);
      p.put(cx + 2, cy, shade(PAL.slateMid, 0.85));
      if (frame === 1) { // water droplets
        p.put(cx - 4, cy - 4, PAL.waterShallow); p.put(cx - 5, cy - 2, PAL.waterShallow);
        p.put(cx - 4, cy, PAL.waterRim);
        p.put(cx - 3, cy + 1, PAL.waterShallow, 200);
      }
      break;
    case 'axe':
      p.line(cx, cy + 3, cx, cy - 3, PAL.woodMid);
      p.put(cx, cy + 2, PAL.woodLight);
      p.put(cx, cy - 1, PAL.woodDark, 180);
      p.fillRect(cx - 3, cy - 4, 3, 3, PAL.slateLight);
      p.put(cx - 3, cy - 4, PAL.metalLight);
      p.put(cx - 2, cy - 4, mix(PAL.metalLight, [255, 255, 255], 0.3));
      p.put(cx - 1, cy - 3, PAL.slateMid);
      p.put(cx - 3, cy - 2, shade(PAL.slateLight, 0.82));
      break;
    case 'pick':
      p.line(cx, cy + 3, cx, cy - 3, PAL.woodMid);
      p.put(cx, cy + 2, PAL.woodLight);
      p.line(cx - 3, cy - 3, cx + 3, cy - 3, PAL.slateMid);
      p.put(cx - 3, cy - 2, PAL.slateMid); p.put(cx + 3, cy - 2, PAL.slateMid);
      p.put(cx - 2, cy - 3, PAL.slateLight);
      p.put(cx + 2, cy - 3, PAL.slateLight);
      p.put(cx, cy - 3, shade(PAL.slateMid, 0.88));
      break;
    case 'seeds':
      p.fillRect(cx - 2, cy - 2, 4, 4, [178, 148, 106]);
      p.fillRect(cx - 2, cy - 2, 4, 1, [200, 172, 128]);
      p.put(cx - 1, cy - 2, [214, 186, 140]);
      p.put(cx, cy + 1, [156, 128, 90]);
      if (frame === 1) { p.put(cx - 3, cy - 4, [120, 96, 60]); p.put(cx + 2, cy - 5, [120, 96, 60]); }
      break;
    case 'scythe':
      p.line(cx, cy + 3, cx, cy - 2, PAL.woodMid);
      p.put(cx, cy + 2, PAL.woodLight);
      p.line(cx, cy - 3, cx - 4, cy - 2, PAL.slateLight);
      p.put(cx - 1, cy - 3, mix(PAL.slateLight, [255, 255, 255], 0.2));
      p.put(cx - 3, cy - 2, shade(PAL.slateLight, 0.88));
      break;
  }
}

export function generatePlayerSprites() {
  // walk cycle phases
  const walkPhases = [0, 0.7, 1, 0.7, 0, -0.7, -1, -0.7];
  const tools = ['hoe', 'can', 'axe', 'pick', 'seeds', 'scythe'];
  const north = {
    idle: [drawFarmerN(0, 'idle', 0, null)],
    walk: walkPhases.map((s) => drawFarmerN(s, 'walk', 0, null)),
    tool: {},
  };
  for (const t of tools) north.tool[t] = [0, 1, 2].map((f) => drawFarmerN(0, 'tool', f, t));

  // rotate: dir 0=N,1=E,2=S,3=W
  const dirs = [];
  for (let d = 0; d < 4; d++) {
    const rot = d; // quarter turns clockwise from north
    const set = {
      idle: north.idle.map((c) => rotated(c, rot)),
      walk: north.walk.map((c) => rotated(c, rot)),
      tool: {},
    };
    for (const t of tools) set.tool[t] = north.tool[t].map((c) => rotated(c, rot));
    dirs.push(set);
  }
  return { dirs, shadow: smallShadow(16, 18, 5, 3.4) };
}

// ---------------------------------------------------------------- animals
function drawChickenN(step, peck) {
  const p = new Pix(10, 12);
  const cx = 5, cy = 6;
  if (step !== 0) { p.put(cx - 1 - (step > 0 ? 1 : 0), cy - 4, [206, 160, 60]); p.put(cx + 1 + (step < 0 ? 1 : 0), cy - 4, [206, 160, 60]); }
  p.ellipse(cx, cy + 1, 3, 3.6, PAL.henOrange);
  p.ellipse(cx - 1, cy + 2, 1.8, 2.2, PAL.henDark);  // wing shade
  p.ellipse(cx + 1, cy, 1.6, 2, mix(PAL.henOrange, [255, 255, 255], 0.18));
  p.ellipse(cx, cy + 4, 2, 1.4, PAL.henDark);        // tail
  const hy = peck ? cy - 3 : cy - 2.4;
  p.disc(cx, hy, 1.7, PAL.henOrange);
  p.put(cx, hy - 2, PAL.comb);
  p.put(cx, hy + (peck ? -1 : 0) - 1, [222, 186, 90]); // beak forward (north)
  p.outline([70, 42, 22], 0.8, step + (peck ? 9 : 3));
  return p.toCanvas();
}

function drawSheepN(step, graze) {
  const p = new Pix(14, 16);
  const cx = 7, cy = 8;
  p.ellipse(cx, cy + 0.5, 4.6, 5.6, PAL.wool);
  p.ellipse(cx - 1.4, cy + 2, 3, 3.6, PAL.woolShade);
  // wool bumps
  for (let i = 0; i < 8; i++) {
    const a = i * 0.8, r = 4.1;
    p.disc(cx + Math.cos(a) * r * 0.8, cy + 0.5 + Math.sin(a) * r, 1.4, hash2(i, 0, 3) > 0.5 ? PAL.wool : mix(PAL.wool, [255, 255, 255], 0.2));
  }
  const hy = graze ? cy - 5.6 : cy - 4.6;
  p.ellipse(cx + (step * 0.6), hy, 1.8, 2.2, [74, 62, 52]);
  p.put(cx - 2 + (step * 0.6), hy, [56, 46, 38]); p.put(cx + 2 + (step * 0.6), hy, [56, 46, 38]); // ears
  p.outline([88, 82, 70], 0.75, step + (graze ? 5 : 0));
  return p.toCanvas();
}

function drawCowN(step, graze, brown) {
  const p = new Pix(16, 20);
  const cx = 8, cy = 10;
  const base = PAL.cowWhite, patch = brown ? PAL.cowBrown : [70, 66, 62];
  p.ellipse(cx, cy + 1, 5.2, 7, base);
  // patches
  p.ellipse(cx - 2, cy + 3, 2.6, 3, patch);
  p.ellipse(cx + 2.5, cy - 1, 2.2, 2.6, patch);
  p.ellipse(cx - 1, cy - 3, 1.6, 1.8, patch);
  p.ellipse(cx - 1.6, cy + 4, 4, 3, shade(base, 0.88), 90);
  const hy = graze ? cy - 8 : cy - 6.5;
  p.ellipse(cx + step * 0.5, hy, 2.4, 2.8, base);
  p.ellipse(cx + step * 0.5, hy - 1.4, 1.6, 1.2, [214, 178, 168]); // muzzle north
  p.put(cx - 3 + step * 0.5, hy, patch); p.put(cx + 3 + step * 0.5, hy, patch); // ears
  p.ellipse(cx, cy + 7, 1.4, 1.6, shade(base, 0.8)); // tail base
  p.outline([72, 64, 56], 0.75, step + (graze ? 4 : 0) + (brown ? 13 : 0));
  return p.toCanvas();
}

// Pig: showcase animal art (brief §16). Variants: 0 pink, 1 spotted, 2 dark.
// pose: 'idle'|'walk'|'eat'|'sleep'. detail: frame index for micro-motion
// (ear flicks, tail curl, sniffing).
function drawPig(variant, pose, step, detail) {
  const p = new Pix(14, 16);
  const cx = 7, cy = 8;
  const base = variant === 2 ? [124, 94, 82] : PAL.pigPink;
  const dark = variant === 2 ? [100, 74, 64] : PAL.pigDark;
  const hi = mix(base, [255, 255, 255], 0.16);

  if (pose === 'sleep') {
    // lying on its side: flatter, wider silhouette, legs tucked
    p.ellipse(cx, cy + 1, 4.8, 3.9, base);
    p.ellipse(cx - 1.4, cy + 2, 3.1, 2.5, dark);
    p.ellipse(cx + 1.2, cy, 2.4, 2, hi);
    // head resting toward north-west
    p.ellipse(cx - 2.2, cy - 2.4, 2, 1.9, base);
    p.ellipse(cx - 3, cy - 3.2, 1.1, 0.9, dark);        // snout
    p.put(cx - 1, cy - 3.4, dark);                       // ear folded
    p.put(cx + 4, cy + 3, dark);                         // tail
    if (variant === 1) { p.ellipse(cx + 1.5, cy + 1.5, 1.7, 1.4, [116, 88, 76]); }
    p.outline(variant === 2 ? [78, 56, 48] : [124, 78, 64], 0.75, 91 + detail);
    return p.toCanvas();
  }

  // trotters peeking while walking
  if (pose === 'walk' && step !== 0) {
    const off = step > 0 ? 1 : -1;
    p.put(cx - 2, cy - 5 + (off > 0 ? 0 : 1), [168, 128, 112]);
    p.put(cx + 2, cy - 5 + (off < 0 ? 0 : 1), [168, 128, 112]);
  }

  // body: plump oval with shaded haunch and lit shoulder
  p.ellipse(cx, cy + 0.8, 4.1, 5.1, base);
  p.ellipse(cx - 1.3, cy + 2, 2.6, 3.2, dark);
  p.ellipse(cx + 1.1, cy - 0.4, 2.2, 2.6, hi);
  // subtle body contour detail
  p.put(cx + 2, cy - 1, mix(hi, [255, 255, 255], 0.14));
  p.put(cx - 2, cy + 3, shade(dark, 0.92));
  // spotted variant: irregular patches
  if (variant === 1) {
    p.ellipse(cx + 1.8, cy + 2.4, 1.8, 1.5, [116, 88, 76]);
    p.ellipse(cx - 2, cy - 0.8, 1.3, 1.6, [116, 88, 76]);
    p.put(cx + 3, cy, [116, 88, 76]);
    // spot detail
    p.put(cx + 1.5, cy + 2, [106, 78, 66]);
    p.put(cx - 2.5, cy - 1, [106, 78, 66]);
  }

  // head: sniffs dip toward ground (north), micro head sway by detail frame
  const sniff = pose === 'eat';
  const hy = sniff ? cy - 5.2 - (detail % 2) * 0.6 : cy - 4;
  const hx = cx + (pose === 'walk' ? step * 0.5 : (detail % 3 === 2 ? 0.5 : 0));
  p.ellipse(hx, hy, 2.1, 2.3, base);
  p.ellipse(hx, hy - 1.3, 1.2, 1, dark);                 // snout
  // snout highlight
  p.put(hx + 0.5, hy - 1.6, mix(base, [255, 255, 255], 0.16));
  p.put(hx - 1, hy - 1.6, mix(dark, [0, 0, 0], 0.25));   // nostrils
  p.put(hx + 1, hy - 1.6, mix(dark, [0, 0, 0], 0.25));
  // forehead highlight
  p.put(hx + 1, hy - 0.5, mix(base, [255, 255, 255], 0.12));
  // ears: droopy triangles, flick on some frames
  const earFlick = detail % 4 === 3 ? 1 : 0;
  p.put(hx - 2, hy - 0.5 - earFlick, dark); p.put(hx - 2.6, hy + 0.2 - earFlick, dark);
  p.put(hx + 2, hy - 0.5, dark); p.put(hx + 2.6, hy + 0.2, dark);
  // ear pink inner hint
  p.put(hx - 2.2, hy - earFlick, mix(base, [255, 200, 200], 0.2), 180);
  // curly tail: two curl phases
  if (detail % 2 === 0) { p.put(cx - 0.5, cy + 5.4, dark); p.put(cx + 0.5, cy + 5.8, dark); }
  else { p.put(cx + 0.5, cy + 5.4, dark); p.put(cx - 0.3, cy + 6, dark); }

  p.outline(variant === 2 ? [78, 56, 48] : [124, 78, 64], 0.75, step * 3 + detail + (sniff ? 17 : 0));
  return p.toCanvas();
}

export function generateAnimalSprites() {
  const make = (fn, args, w, h, shR) => {
    const north = {
      idle: [fn(0, false, ...args)],
      walk: [fn(-1, false, ...args), fn(0, false, ...args), fn(1, false, ...args), fn(0, false, ...args)],
      eat: [fn(0, true, ...args), fn(0.4, true, ...args)],
    };
    const dirs = [];
    for (let d = 0; d < 4; d++) {
      dirs.push({
        idle: north.idle.map((c) => rotated(c, d)),
        walk: north.walk.map((c) => rotated(c, d)),
        eat: north.eat.map((c) => rotated(c, d)),
      });
    }
    return { dirs, shadow: smallShadow(w + 2, h + 2, shR, shR * 0.7) };
  };
  // pigs get the full treatment: idle micro-motion, sniffing, sleeping, variants
  const makePig = (variant) => {
    const north = {
      idle: [drawPig(variant, 'idle', 0, 0), drawPig(variant, 'idle', 0, 1), drawPig(variant, 'idle', 0, 2), drawPig(variant, 'idle', 0, 3)],
      walk: [drawPig(variant, 'walk', -1, 0), drawPig(variant, 'walk', 0, 1), drawPig(variant, 'walk', 1, 2), drawPig(variant, 'walk', 0, 3)],
      eat: [drawPig(variant, 'eat', 0, 0), drawPig(variant, 'eat', 0, 1), drawPig(variant, 'eat', 0, 2), drawPig(variant, 'eat', 0, 3)],
      sleep: [drawPig(variant, 'sleep', 0, 0), drawPig(variant, 'sleep', 0, 1)],
    };
    const dirs = [];
    for (let d = 0; d < 4; d++) {
      dirs.push({
        idle: north.idle.map((c) => rotated(c, d)),
        walk: north.walk.map((c) => rotated(c, d)),
        eat: north.eat.map((c) => rotated(c, d)),
        sleep: north.sleep.map((c) => rotated(c, d)),
      });
    }
    return { dirs, shadow: smallShadow(16, 18, 4.4, 3.1) };
  };
  return {
    chicken: make((s, g) => drawChickenN(s, g), [], 10, 12, 3.2),
    sheep: make((s, g) => drawSheepN(s, g), [], 14, 16, 4.6),
    cowB: make((s, g) => drawCowN(s, g, true), [], 16, 20, 5.4),
    cowK: make((s, g) => drawCowN(s, g, false), [], 16, 20, 5.4),
    pig: makePig(0),
    pigSpot: makePig(1),
    pigDark: makePig(2),
  };
}

// ---------------------------------------------------------------- villagers
// Top-down townsfolk sharing the player's construction: varied hair, clothing,
// hats, silhouettes. Authored north, rotated per facing.
function drawVillagerN(look, swing, pose) {
  const p = new Pix(16, 18);
  const cx = 8, cy = 9;
  const { hairCol, shirtCol, hat, hatCol, broad } = look;
  const shirtDark = mix(shirtCol, [0, 0, 0], 0.22);

  if (pose === 'walk') {
    const off = Math.round(swing * 2);
    p.fillRect(cx - 3, cy - 7 + Math.abs(off > 0 ? 0 : off), 2, 2, [74, 62, 52]);
    p.fillRect(cx + 1, cy - 7 + Math.abs(off < 0 ? 0 : -off), 2, 2, [74, 62, 52]);
  }
  // shoulders
  const sw = broad ? 4.6 : 3.9;
  p.ellipse(cx, cy + 4.4, sw, 2.6, shirtCol);
  p.ellipse(cx, cy + 4.9, sw - 0.8, 1.8, shirtDark);
  // shirt highlights
  p.put(cx + sw * 0.5, cy + 4, mix(shirtCol, [255, 255, 255], 0.14));
  p.put(cx - sw * 0.4, cy + 5, shade(shirtDark, 0.92));
  // hands
  const a = pose === 'walk' ? Math.round(swing * 2) : 0;
  p.disc(cx - sw - 0.4, cy + 3 - a, 1.2, PAL.skin);
  p.disc(cx + sw + 0.4, cy + 3 + a, 1.2, PAL.skin);
  // hand highlights
  p.put(cx - sw - 0.6, cy + 2 - a, mix(PAL.skin, [255, 255, 255], 0.16));
  p.put(cx + sw + 0.6, cy + 2 + a, mix(PAL.skin, [255, 255, 255], 0.16));

  if (hat === 'cap') {
    p.disc(cx, cy, 4.2, hatCol);
    p.disc(cx + 1, cy - 1, 1.8, mix(hatCol, [255, 255, 255], 0.18));
    p.fillRect(cx - 2, cy - 6, 4, 2, mix(hatCol, [0, 0, 0], 0.2));   // brim north
    p.fillRect(cx - 3, cy + 3, 6, 2, hairCol);                        // hair at back
  } else if (hat === 'straw') {
    p.disc(cx, cy, 5.2, PAL.hat);
    p.disc(cx, cy, 3, PAL.hatDark);
    p.disc(cx, cy, 2.2, PAL.hat);
  } else {
    // bare hair: domed with parting highlight, length varies
    p.disc(cx, cy, 4.4, hairCol);
    p.disc(cx + 1, cy - 1.2, 2.2, mix(hairCol, [255, 255, 255], 0.16));
    if (look.longHair) p.ellipse(cx, cy + 4, 3.4, 2.6, hairCol);
    p.fillRect(cx - 2, cy - 5, 4, 1, mix(hairCol, [0, 0, 0], 0.2));
  }
  p.outline([46, 38, 26], 0.8, look.seed + Math.round(swing * 3));
  return p.toCanvas();
}

export function generateVillagerSprites(count = 8) {
  const rng = new Rng(66100);
  const hairCols = [[58, 42, 28], [104, 74, 44], [160, 128, 76], [40, 36, 34], [140, 90, 52], [190, 178, 160]];
  const shirtCols = [[78, 127, 163], [163, 92, 74], [116, 144, 84], [150, 122, 168], [180, 152, 96], [96, 130, 128], [172, 108, 128], [128, 118, 104]];
  const out = [];
  for (let i = 0; i < count; i++) {
    const look = {
      seed: 700 + i * 13,
      hairCol: hairCols[i % hairCols.length],
      shirtCol: shirtCols[(i * 3 + 1) % shirtCols.length],
      hat: i % 4 === 1 ? 'cap' : i % 5 === 3 ? 'straw' : null,
      hatCol: shirtCols[(i * 5 + 2) % shirtCols.length],
      longHair: i % 3 === 2,
      broad: i % 2 === 0,
    };
    const walkPhases = [0, 0.7, 1, 0.7, 0, -0.7, -1, -0.7];
    const north = {
      idle: [drawVillagerN(look, 0, 'idle')],
      walk: walkPhases.map((s) => drawVillagerN(look, s, 'walk')),
    };
    const dirs = [];
    for (let d = 0; d < 4; d++) {
      dirs.push({
        idle: north.idle.map((c) => rotated(c, d)),
        walk: north.walk.map((c) => rotated(c, d)),
      });
    }
    out.push({ dirs, shadow: smallShadow(16, 18, 5, 3.4) });
  }
  return out;
}

// ---------------------------------------------------------------- vehicles
// Top-down cars, authored facing north, pre-rendered in 16 crisp rotation steps
// (no runtime blurry rotation). ~1.8 tiles long: matches the reference tractor scale.
function drawCarN(model, bodyCol) {
  const L = model === 'pickup' ? 30 : model === 'sedan' ? 29 : 24;   // length
  const W = 15;
  const p = new Pix(W + 2, L + 2);
  const x0 = 1, y0 = 1;
  const dark = mix(bodyCol, [0, 0, 0], 0.32);
  const lite = mix(bodyCol, [255, 255, 255], 0.22);
  const glass = [126, 168, 190];
  const glassHi = [178, 210, 224];

  // body shell: rounded rect
  for (let y = 0; y < L; y++)
    for (let x = 0; x < W; x++) {
      const ex = Math.min(x, W - 1 - x), ey = Math.min(y, L - 1 - y);
      if (ex + ey < 2) continue;                       // clipped corners
      let col = bodyCol;
      if (x < 3) col = dark;                            // left side in shade
      else if (x > W - 4) col = lite;                   // sun side
      if (ey === 0 || (ex === 0 && ey < 3)) col = dark;
      p.put(x0 + x, y0 + y, col);
    }
  // wheels poking out past the body sides (drawn after so they stay visible)
  const wheelYs = [y0 + 4, y0 + L - 8];
  for (const wy of wheelYs) {
    p.fillRect(x0 - 1, wy, 2, 4, [38, 38, 40]);
    p.fillRect(x0 + W - 1, wy, 2, 4, [38, 38, 40]);
    p.put(x0 - 1, wy + 1, [70, 70, 74]);
    p.put(x0 + W, wy + 1, [70, 70, 74]);
  }
  // hood detailing (front = north)
  p.fillRect(x0 + 3, y0 + 2, W - 6, 1, lite);
  // windshield + roof + rear glass
  const roofY = model === 'pickup' ? y0 + 7 : y0 + Math.round(L * 0.3);
  const roofH = model === 'pickup' ? 8 : Math.round(L * 0.4);
  p.fillRect(x0 + 2, roofY, W - 4, 2, glass);           // windshield band
  p.fillRect(x0 + 3, roofY, W - 6, 1, glassHi);
  p.fillRect(x0 + 2, roofY + 2, W - 4, roofH - 4, mix(bodyCol, [255, 255, 255], 0.1));
  p.fillRect(x0 + 3, roofY + 2, 2, roofH - 4, mix(bodyCol, [0, 0, 0], 0.14));
  if (model === 'pickup') {
    // open bed with plank floor
    p.fillRect(x0 + 2, y0 + 17, W - 4, L - 19, [96, 78, 58]);
    for (let y = y0 + 18; y < y0 + L - 3; y += 2) p.fillRect(x0 + 3, y, W - 6, 1, [82, 66, 48]);
    p.fillRect(x0 + 2, y0 + 16, W - 4, 1, dark);
  } else {
    p.fillRect(x0 + 2, roofY + roofH - 2, W - 4, 2, glass); // rear window
  }
  // lights
  p.put(x0 + 2, y0 + 1, [244, 234, 180]); p.put(x0 + W - 3, y0 + 1, [244, 234, 180]);
  p.put(x0 + 2, y0 + L - 2, [200, 70, 56]); p.put(x0 + W - 3, y0 + L - 2, [200, 70, 56]);
  p.outline([32, 32, 36], 0.9, L * 7 + bodyCol[0]);
  return p.toCanvas();
}

function rotSteps(canvas, steps = 16) {
  const out = [];
  const diag = Math.ceil(Math.hypot(canvas.width, canvas.height)) + 2;
  for (let i = 0; i < steps; i++) {
    const c = makeCanvas(diag, diag);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.translate(diag / 2, diag / 2);
    ctx.rotate((i / steps) * Math.PI * 2);
    ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    out.push(c);
  }
  return out;
}

export function generateVehicleSprites() {
  const colors = {
    compact: [[186, 90, 70], [110, 140, 168], [196, 168, 90]],
    sedan: [[92, 116, 148], [150, 60, 54], [120, 126, 130]],
    pickup: [[104, 122, 82], [150, 88, 58], [88, 96, 108]],
  };
  const out = {};
  for (const model of Object.keys(colors)) {
    out[model] = colors[model].map((col) => {
      const base = drawCarN(model, col);
      // shadow drawn at runtime as a rotated ellipse so it tracks heading
      return { steps: rotSteps(base, 16), w: base.width, h: base.height };
    });
  }
  return out;
}
