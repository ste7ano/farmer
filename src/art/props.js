// Environmental props: rocks, stumps, logs, fences, walls, farmyard objects,
// water vegetation. Baked once at load. Each entry: {canvas, shadow?, w, h, collW/collH or collR}.

import { Pix, makeCanvas, mix } from '../gfx/px.js';
import { Rng, hash2 } from '../core/rng.js';
import { PAL, SHADOW_ALPHA } from './palette.js';

function ellipseShadow(w, h, rx, ry) {
  const c = makeCanvas(w + 6, h + 6);
  const ctx = c.getContext('2d');
  ctx.fillStyle = `rgba(${PAL.shadow[0]},${PAL.shadow[1]},${PAL.shadow[2]},${SHADOW_ALPHA / 255})`;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2 + 4, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

function genRock(seed, size, warm = false) {
  const rng = new Rng(seed);
  const W = size + 4, H = size + 4;
  const p = new Pix(W, H);
  const cx = W / 2, cy = H / 2, R = size / 2;
  const light = warm ? PAL.rockWarm : PAL.stoneLight;
  const midC = warm ? PAL.rockWarmDark : PAL.stoneMid;
  const dark = warm ? mix(PAL.rockWarmDark, [0, 0, 0], 0.18) : PAL.stoneDark;
  const nBlob = rng.int(2, 4);
  const blobs = [{ x: cx, y: cy, r: R * 0.8 }];
  for (let i = 0; i < nBlob; i++) {
    const a = rng.range(0, Math.PI * 2);
    blobs.push({ x: cx + Math.cos(a) * R * 0.4, y: cy + Math.sin(a) * R * 0.35, r: R * rng.range(0.35, 0.6) });
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let inside = false;
      for (const b of blobs) {
        const dx = x - b.x, dy = y - b.y;
        if (dx * dx + dy * dy <= b.r * b.r) { inside = true; break; }
      }
      if (!inside) continue;
      const gx = (x - cx) / R, gy = (y - cy) / R;
      let lum = 0.55 + gx * 0.28 - gy * 0.30 + (hash2(x, y, seed) - 0.5) * 0.24;
      p.put(x, y, lum > 0.62 ? light : lum > 0.36 ? midC : dark);
    }
  // crack hint
  if (size >= 9) {
    const x0 = cx + rng.range(-2, 2);
    p.line(x0, cy - 1, x0 + rng.range(-2, 2), cy + R * 0.5, dark, 200);
  }
  p.outline(PAL.stoneOutline, 0.8, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(W, H, R * 0.8, R * 0.5), w: W, h: H, collR: R * 0.7, kind: 'rock' };
}

function genStump(seed) {
  const rng = new Rng(seed);
  const W = 14, H = 14;
  const p = new Pix(W, H);
  const cx = 7, cy = 7;
  p.disc(cx, cy, 5.2, PAL.woodDark);
  p.disc(cx, cy, 4.2, PAL.woodMid);
  p.disc(cx - 0.5, cy - 0.5, 2.8, PAL.woodLight);
  // growth rings
  for (let a = 0; a < Math.PI * 2; a += 0.35)
    if (rng.chance(0.7)) p.put(Math.round(cx + Math.cos(a) * 2.5), Math.round(cy + Math.sin(a) * 2.5), PAL.woodMid, 200);
  p.put(cx, cy, PAL.woodDark);
  p.outline(PAL.woodOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(W, H, 5, 3.4), w: W, h: H, collR: 4.4, kind: 'stump' };
}

function genLog(seed) {
  const rng = new Rng(seed);
  const len = rng.int(14, 20), W = len + 4, H = 11;
  const p = new Pix(W, H);
  const ang = rng.range(-0.25, 0.25);
  for (let i = 0; i < len; i++) {
    const x = 2 + i, y = Math.round(5 + Math.sin(ang) * (i - len / 2) * 0.4);
    p.put(x, y - 1, PAL.woodLight); p.put(x, y, PAL.woodMid); p.put(x, y + 1, PAL.woodMid); p.put(x, y + 2, PAL.woodDark);
    if (hash2(i, 0, seed) < 0.25) p.put(x, y, PAL.woodDark, 160);
  }
  // end cap
  p.put(2, 4, PAL.woodLight); p.put(2, 5, PAL.woodLight); p.put(2, 6, PAL.woodMid);
  p.outline(PAL.woodOutline, 0.8, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(W, H, len / 2, 3), w: W, h: H, collW: len, collH: 5, kind: 'log' };
}

function genMushroomPatch(seed) {
  const rng = new Rng(seed);
  const W = 12, H = 10, p = new Pix(W, H);
  const n = rng.int(2, 4);
  for (let i = 0; i < n; i++) {
    const x = rng.int(2, W - 3), y = rng.int(2, H - 3);
    const red = rng.chance(0.5);
    p.put(x, y + 1, PAL.uiPaper, 220);
    p.disc(x, y, 1.6, red ? PAL.flowerRed : [214, 196, 168]);
    p.put(x, y - 1, red ? [226, 130, 116] : [232, 220, 198]);
    if (red) { p.put(x - 1, y, PAL.flowerWhite, 200); p.put(x + 1, y - 1, PAL.flowerWhite, 160); }
  }
  return { canvas: p.toCanvas(), w: W, h: H, kind: 'deco' };
}

// --- water vegetation ---------------------------------------------------------
function genReeds(seed) {
  const rng = new Rng(seed);
  const W = 12, H = 14, p = new Pix(W, H);
  const n = rng.int(4, 7);
  for (let i = 0; i < n; i++) {
    const x = rng.int(1, W - 2), y0 = rng.int(6, H - 1);
    const h = rng.int(5, 9);
    const lean = rng.range(-1.4, 1.4);
    for (let j = 0; j < h; j++) {
      const xx = Math.round(x + lean * j / h);
      p.put(xx, y0 - j, j > h - 3 ? PAL.tuftLight : PAL.tuftDark, 235);
    }
    if (rng.chance(0.45)) p.put(Math.round(x + lean), y0 - h, [140, 108, 74]); // cattail head
  }
  return { canvas: p.toCanvas(), w: W, h: H, kind: 'deco' };
}

function genLilypad(seed) {
  const rng = new Rng(seed);
  const W = 10, H = 9, p = new Pix(W, H);
  const cx = 5, cy = 4.5, r = rng.range(2.6, 3.6);
  p.ellipse(cx, cy, r, r * 0.82, PAL.oak[2]);
  p.ellipse(cx - 0.6, cy - 0.6, r * 0.6, r * 0.5, PAL.oak[3]);
  // notch
  const a = rng.range(0, Math.PI * 2);
  p.line(cx, cy, cx + Math.cos(a) * (r + 1), cy + Math.sin(a) * (r + 1) * 0.82, [0, 0, 0], 0);
  for (let i = 0; i < 4; i++) {
    const t = i / 4;
    const xx = Math.round(cx + Math.cos(a) * r * t), yy = Math.round(cy + Math.sin(a) * r * t * 0.82);
    p.put(xx, yy, PAL.waterShallow);
  }
  if (rng.chance(0.3)) p.put(cx + 1, cy - 1, PAL.flowerWhite);
  p.outline(PAL.foliageOutline, 0.65, seed);
  return { canvas: p.toCanvas(), w: W, h: H, kind: 'deco' };
}

// --- fences & walls -------------------------------------------------------------
// Wood fence: H = post-and-rail panels; V = matching top-down boards with joint posts.
function drawFenceRailsH(p, x0, x1, yTop) {
  for (let x = x0; x <= x1; x++) {
    p.put(x, yTop, PAL.woodLight);
    p.put(x, yTop + 1, PAL.woodMid);
    p.put(x, yTop + 3, PAL.woodMid);
    p.put(x, yTop + 4, PAL.woodDark);
  }
}
function drawFencePostAt(p, cx, cy) {
  p.fillRect(cx, cy, 5, 6, PAL.woodMid);
  p.fillRect(cx, cy, 2, 6, PAL.woodLight);
  p.put(cx + 1, cy, mix(PAL.woodLight, [255, 255, 255], 0.2));
  p.fillRect(cx + 4, cy + 1, 1, 5, PAL.woodDark);
}

function genFenceH(seed) {
  const p = new Pix(16, 8);
  drawFenceRailsH(p, 0, 15, 2);
  return { canvas: p.toCanvas(), w: 16, h: 8, kind: 'fence' };
}

// Vertical run: same visual weight as H — chunky dual boards (posts drawn at joints).
function genFenceV(seed) {
  const p = new Pix(14, 16);
  for (let y = 0; y < 16; y++) {
    // left board (~3px)
    p.put(3, y, PAL.woodLight);
    p.put(4, y, PAL.woodMid);
    p.put(5, y, PAL.woodMid);
    if (hash2(3, y, seed) < 0.14) p.put(4, y, PAL.woodDark);
    // right board (~3px)
    p.put(8, y, PAL.woodMid);
    p.put(9, y, PAL.woodDark);
    p.put(10, y, PAL.woodDark);
    if (hash2(9, y, seed) < 0.12) p.put(8, y, PAL.woodLight);
    // soft outer shade so it doesn't read as a hairline
    p.put(2, y, PAL.woodOutline, 110);
    p.put(11, y, PAL.woodOutline, 130);
  }
  // slight mid “plank seam” every few pixels
  for (let y = 2; y < 16; y += 5) {
    p.put(5, y, PAL.woodDark, 180);
    p.put(8, y, PAL.woodLight, 160);
  }
  return { canvas: p.toCanvas(), w: 14, h: 16, kind: 'fence' };
}

function genFencePost(seed) {
  const p = new Pix(7, 8);
  drawFencePostAt(p, 1, 1);
  p.outline(PAL.woodOutline, 0.8, seed);
  return { canvas: p.toCanvas(), w: 7, h: 8, kind: 'fence' };
}

// Clear L-corner (┌ ┐ └ ┘): shared post with both rail arms flush into it.
function genFenceCorner(seed, corner) {
  const p = new Pix(16, 16);
  const hY = 6;
  // V boards centered like genFenceV (drawn at tileX+1 → boards at local ~4..10)
  const vLeft = 4;
  const postX = (corner === 'nw' || corner === 'sw') ? 4 : 7;
  const postY = (corner === 'nw' || corner === 'ne') ? 4 : 6;

  // horizontal rails
  if (corner === 'nw' || corner === 'sw') drawFenceRailsH(p, postX + 2, 15, hY);
  else drawFenceRailsH(p, 0, postX + 2, hY);

  // vertical boards (match genFenceV thickness)
  const y0 = (corner === 'nw' || corner === 'ne') ? postY + 2 : 0;
  const y1 = (corner === 'nw' || corner === 'ne') ? 15 : postY + 3;
  for (let y = y0; y <= y1; y++) {
    p.put(vLeft, y, PAL.woodLight);
    p.put(vLeft + 1, y, PAL.woodMid);
    p.put(vLeft + 2, y, PAL.woodMid);
    p.put(vLeft + 4, y, PAL.woodMid);
    p.put(vLeft + 5, y, PAL.woodDark);
    p.put(vLeft + 6, y, PAL.woodDark);
  }

  drawFencePostAt(p, postX, postY);

  // soft inner curve at the bend
  const ix = postX + ((corner === 'nw' || corner === 'sw') ? 5 : -1);
  const iy = postY + ((corner === 'nw' || corner === 'ne') ? 5 : -1);
  p.put(ix, iy, PAL.woodMid);
  p.put(ix + ((corner === 'nw' || corner === 'sw') ? 1 : -1), iy, PAL.woodLight);
  p.put(ix, iy + ((corner === 'nw' || corner === 'ne') ? 1 : -1), PAL.woodLight);

  p.outline(PAL.woodOutline, 0.5, seed);
  return { canvas: p.toCanvas(), w: 16, h: 16, kind: 'fenceCorner', corner };
}

function genGateH(seed) {
  const p = new Pix(16, 8);
  for (let x = 1; x < 15; x++) { p.put(x, 2, PAL.woodLight); p.put(x, 5, PAL.woodMid); }
  p.line(2, 5, 13, 2, PAL.woodMid);
  p.fillRect(0, 1, 2, 6, PAL.woodDark);
  p.fillRect(14, 1, 2, 6, PAL.woodDark);
  p.outline(PAL.woodOutline, 0.7, seed);
  return { canvas: p.toCanvas(), w: 16, h: 8, kind: 'gate' };
}

// Stone wall segment (like the reference pasture walls): rubble band one tile long.
function genWallH(seed) {
  const rng = new Rng(seed);
  const p = new Pix(16, 9);
  let x = 0;
  while (x < 16) {
    const w = rng.int(3, 5), h = rng.int(4, 6);
    const y0 = rng.int(0, 2);
    for (let yy = 0; yy < h; yy++)
      for (let xx = 0; xx < w && x + xx < 16; xx++) {
        const lum = 0.5 + (xx / w) * 0.2 - (yy / h) * 0.35 + (hash2(x + xx, yy, seed) - 0.5) * 0.2;
        p.put(x + xx, y0 + yy, lum > 0.55 ? PAL.stoneLight : lum > 0.3 ? PAL.stoneMid : PAL.stoneDark);
      }
    x += w + (rng.chance(0.4) ? 1 : 0);
  }
  p.outline(PAL.stoneOutline, 0.8, seed);
  return { canvas: p.toCanvas(), w: 16, h: 9, kind: 'wall' };
}
function genWallV(seed) {
  const rng = new Rng(seed);
  const p = new Pix(9, 16);
  let y = 0;
  while (y < 16) {
    const h = rng.int(3, 5), w = rng.int(4, 6);
    const x0 = rng.int(0, 2);
    for (let yy = 0; yy < h && y + yy < 16; yy++)
      for (let xx = 0; xx < w; xx++) {
        const lum = 0.5 + (xx / w) * 0.25 - (yy / h) * 0.3 + (hash2(xx, y + yy, seed) - 0.5) * 0.2;
        p.put(x0 + xx, y + yy, lum > 0.55 ? PAL.stoneLight : lum > 0.3 ? PAL.stoneMid : PAL.stoneDark);
      }
    y += h + (rng.chance(0.4) ? 1 : 0);
  }
  p.outline(PAL.stoneOutline, 0.8, seed);
  return { canvas: p.toCanvas(), w: 9, h: 16, kind: 'wall' };
}
function genWallCorner(seed, corner) {
  const rng = new Rng(seed);
  const p = new Pix(16, 16);
  const putStone = (x, y, w, h) => {
    for (let yy = 0; yy < h; yy++)
      for (let xx = 0; xx < w; xx++) {
        if (x + xx < 0 || y + yy < 0 || x + xx >= 16 || y + yy >= 16) continue;
        const lum = 0.5 + (xx / Math.max(1, w)) * 0.2 - (yy / Math.max(1, h)) * 0.3 + (hash2(x + xx, y + yy, seed) - 0.5) * 0.2;
        p.put(x + xx, y + yy, lum > 0.55 ? PAL.stoneLight : lum > 0.3 ? PAL.stoneMid : PAL.stoneDark);
      }
  };
  // chunky corner block
  const bx = (corner === 'nw' || corner === 'sw') ? 1 : 8;
  const by = (corner === 'nw' || corner === 'ne') ? 3 : 7;
  putStone(bx, by, 7, 6);
  // arms
  if (corner === 'nw' || corner === 'sw') putStone(bx + 6, by + 1, 16 - (bx + 6), 5);
  else putStone(0, by + 1, bx, 5);
  if (corner === 'nw' || corner === 'ne') putStone(bx + 1, by + 5, 5, 16 - (by + 5));
  else putStone(bx + 1, 0, 5, by);
  p.outline(PAL.stoneOutline, 0.8, seed + rng.int(1, 9));
  return { canvas: p.toCanvas(), w: 16, h: 16, kind: 'wallCorner', corner };
}

// --- farmyard objects ------------------------------------------------------------
function genTrough(seed) {
  const p = new Pix(22, 12);
  p.fillRect(1, 2, 20, 8, PAL.slateMid);
  p.fillRect(2, 3, 18, 6, PAL.slateDark);
  p.fillRect(3, 4, 16, 4, PAL.waterShallow);
  p.fillRect(3, 4, 16, 1, PAL.waterRim);
  p.put(6, 5, PAL.waterSparkle); p.put(14, 6, PAL.waterSparkle, 200);
  p.fillRect(1, 2, 20, 1, PAL.slateLight);
  p.outline(PAL.stoneOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(22, 12, 10, 4), w: 22, h: 12, collW: 20, collH: 9, kind: 'trough' };
}

function genWell(seed) {
  const p = new Pix(20, 20);
  const cx = 10, cy = 10;
  p.disc(cx, cy, 8.4, PAL.stoneDark);
  p.disc(cx, cy, 7.2, PAL.stoneMid);
  // rim stones
  for (let a = 0; a < Math.PI * 2; a += 0.5) {
    const x = Math.round(cx + Math.cos(a) * 7), y = Math.round(cy + Math.sin(a) * 7);
    p.disc(x, y, 1.6, hash2(x, y, seed) > 0.5 ? PAL.stoneLight : PAL.stoneMid);
  }
  p.disc(cx, cy, 4.6, PAL.stoneDark);
  p.disc(cx, cy, 3.8, [38, 52, 66]);
  p.disc(cx + 1, cy + 1, 1.6, PAL.waterDeep);
  p.put(cx + 1, cy + 1, PAL.waterMid);
  p.outline(PAL.stoneOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(20, 20, 8.4, 6), w: 20, h: 20, collR: 8, kind: 'well' };
}

function genBarrel(seed) {
  const p = new Pix(11, 11);
  p.disc(5.5, 5.5, 4.6, PAL.woodDark);
  p.disc(5.5, 5.5, 3.9, PAL.woodMid);
  p.disc(4.8, 4.8, 2.4, PAL.woodLight);
  // metal hoop + staves
  for (let a = 0; a < Math.PI * 2; a += 0.8) p.put(Math.round(5.5 + Math.cos(a) * 4), Math.round(5.5 + Math.sin(a) * 4), PAL.slateMid, 220);
  p.put(5, 5, PAL.woodDark); p.put(6, 6, PAL.woodDark, 160);
  p.outline(PAL.woodOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(11, 11, 4.4, 3), w: 11, h: 11, collR: 4, kind: 'barrel' };
}

function genCrate(seed) {
  const p = new Pix(12, 12);
  p.fillRect(1, 1, 10, 10, PAL.woodMid);
  p.fillRect(1, 1, 10, 2, PAL.woodLight);
  p.fillRect(1, 9, 10, 2, PAL.woodDark);
  p.line(1, 1, 10, 10, PAL.woodDark, 140);
  p.line(10, 1, 1, 10, PAL.woodDark, 120);
  p.fillRect(1, 1, 1, 10, PAL.woodLight);
  p.outline(PAL.woodOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(12, 12, 5, 3.4), w: 12, h: 12, collW: 10, collH: 10, kind: 'crate' };
}

function genWoodpile(seed) {
  const rng = new Rng(seed);
  const p = new Pix(20, 14);
  for (let row = 0; row < 3; row++)
    for (let i = 0; i < 5 - row; i++) {
      const x = 3 + i * 3 + row * 1.5, y = 10 - row * 3;
      p.disc(x, y, 1.9, PAL.woodDark);
      p.disc(x, y, 1.3, PAL.woodMid);
      p.put(Math.round(x) - 1, Math.round(y) - 1, PAL.woodLight);
      if (rng.chance(0.5)) p.put(Math.round(x), Math.round(y), PAL.woodLight, 190);
    }
  p.outline(PAL.woodOutline, 0.7, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(20, 14, 9, 4), w: 20, h: 14, collW: 16, collH: 8, kind: 'woodpile' };
}

function genFlowerbed(seed) {
  const rng = new Rng(seed);
  const p = new Pix(18, 12);
  p.fillRect(1, 1, 16, 10, PAL.soilTilledDark);
  p.fillRect(2, 2, 14, 8, PAL.soilTilled);
  for (let i = 0; i < 7; i++) {
    const x = rng.int(3, 14), y = rng.int(3, 8);
    const col = rng.pick([PAL.flowerRed, PAL.flowerYellow, PAL.flowerWhite, PAL.flowerViolet]);
    p.put(x, y + 1, PAL.tuftDark);
    p.disc(x, y, 1.1, col);
  }
  p.outline(PAL.woodOutline, 0.7, seed);
  return { canvas: p.toCanvas(), w: 18, h: 12, collW: 16, collH: 10, kind: 'flowerbed' };
}

// Natural stone deposit: mineable boulder cluster with moss and cracks.
// stage 0 = full, 1 = chipped, 2 = nearly depleted rubble.
function genDeposit(seed, size, stage) {
  const rng = new Rng(seed);
  const W = size + 6, H = size + 6;
  const p = new Pix(W, H);
  const cx = W / 2, cy = H / 2, R = (size / 2) * (1 - stage * 0.22);
  const mossy = rng.chance(0.55);
  const blobs = [{ x: cx, y: cy, r: R * 0.85 }];
  const n = stage === 2 ? 2 : rng.int(3, 5);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2);
    blobs.push({
      x: cx + Math.cos(a) * R * rng.range(0.3, stage === 2 ? 0.9 : 0.55),
      y: cy + Math.sin(a) * R * rng.range(0.3, 0.5),
      r: R * rng.range(stage === 2 ? 0.2 : 0.35, stage === 2 ? 0.35 : 0.6),
    });
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let best = 0;
      for (const b of blobs) {
        const dx = x - b.x, dy = y - b.y;
        const v = 1 - (dx * dx + dy * dy) / (b.r * b.r);
        if (v > best) best = v;
      }
      if (best <= 0) continue;
      const gx = (x - cx) / R, gy = (y - cy) / R;
      let lum = 0.56 + gx * 0.26 - gy * 0.32 + (hash2(x, y, seed) - 0.5) * 0.26;
      let col = lum > 0.66 ? PAL.stoneLight : lum > 0.38 ? PAL.stoneMid : PAL.stoneDark;
      // moss creeps on the shaded lower-left
      if (mossy && lum < 0.5 && hash2(x, y, seed + 3) < 0.4 - gx * 0.3) col = mix(col, PAL.forestFloor, 0.55);
      // pale mineral vein
      if (hash2(x >> 1, y >> 1, seed + 9) > 0.965) col = mix(col, [228, 226, 218], 0.5);
      p.put(x, y, col);
    }
  // cracks grow with damage
  const cracks = 1 + stage * 2;
  for (let i = 0; i < cracks; i++) {
    let x = cx + rng.range(-R * 0.4, R * 0.4), y = cy + rng.range(-R * 0.4, R * 0.3);
    let ang = rng.range(0, Math.PI * 2);
    for (let j = 0; j < R * 0.9; j++) {
      if (p.alpha(Math.round(x), Math.round(y)) > 0) p.put(Math.round(x), Math.round(y), PAL.stoneOutline, 200);
      ang += rng.range(-0.5, 0.5);
      x += Math.cos(ang); y += Math.sin(ang);
    }
  }
  // chipped shards on the ground at later stages
  if (stage > 0) {
    for (let i = 0; i < 3 + stage * 2; i++) {
      const sx = Math.round(cx + rng.range(-R - 2, R + 2)), sy = Math.round(cy + rng.range(R * 0.3, R + 2));
      p.put(sx, sy, PAL.stoneMid); p.put(sx + 1, sy, PAL.stoneDark, 180);
    }
  }
  p.outline(PAL.stoneOutline, 0.82, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(W, H, R * 0.9, R * 0.55), w: W, h: H, collR: Math.max(4, R * 0.72), kind: 'deposit' };
}

// Workbench: sturdy top-down carpenter table (art brief: not a plain brown cube).
function genWorkbench(seed) {
  const rng = new Rng(seed);
  const p = new Pix(22, 18);
  // legs shadow hints
  p.fillRect(3, 14, 3, 2, PAL.woodDark);
  p.fillRect(16, 14, 3, 2, PAL.woodDark);
  // tabletop: planks with grain
  p.fillRect(1, 2, 20, 12, PAL.woodMid);
  for (let y = 2; y < 14; y++)
    for (let x = 1; x < 21; x++) {
      let col = PAL.woodLight;
      if (y >= 8) col = PAL.woodMid;
      if ((y - 2) % 4 === 3) col = PAL.woodDark;                      // plank seams
      if (hash2(x, y, seed) < 0.1) col = mix(col, PAL.woodDark, 0.4); // grain
      if (hash2(x, y, seed + 5) > 0.96) col = mix(col, [214, 182, 138], 0.5);
      p.put(x, y, col);
    }
  // edge banding
  p.fillRect(1, 2, 20, 1, [178, 146, 106]);
  p.fillRect(1, 13, 20, 1, PAL.woodDark);
  // vice on the right edge
  p.fillRect(18, 5, 4, 4, PAL.slateMid);
  p.fillRect(18, 5, 4, 1, PAL.slateLight);
  p.put(21, 6, PAL.slateDark); p.put(21, 7, PAL.slateDark);
  // saw lying on the top
  p.line(4, 5, 11, 4, PAL.slateLight);
  p.line(4, 6, 11, 5, PAL.slateMid);
  p.fillRect(3, 5, 2, 3, PAL.woodDark);
  // scattered nails + hammer head
  p.put(14, 6, PAL.slateLight); p.put(15, 10, PAL.slateLight);
  p.fillRect(7, 9, 3, 2, PAL.slateMid); p.line(9, 10, 12, 11, PAL.woodDark);
  p.outline(PAL.woodOutline, 0.88, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(22, 18, 10, 5), w: 22, h: 18, collW: 14, collH: 8, kind: 'workbench', interact: 'craft' };
}

// Furnace: handcrafted stone kiln, off + lit states.
function genFurnace(seed, lit) {
  const rng = new Rng(seed);
  const p = new Pix(20, 22);
  // chimney at the back
  p.fillRect(7, 0, 6, 5, PAL.stoneDark);
  p.fillRect(8, 1, 4, 3, PAL.stoneMid);
  p.put(8, 0, PAL.stoneLight);
  // dome body of fitted stones
  for (let y = 3; y < 20; y++)
    for (let x = 1; x < 19; x++) {
      const dx = (x - 10) / 9, dy = (y - 12) / 9;
      if (dx * dx + dy * dy > 1) continue;
      let lum = 0.55 + dx * 0.24 - dy * 0.28 + (hash2(x, y, seed) - 0.5) * 0.2;
      // stone block pattern
      const row = Math.floor(y / 3);
      if ((x + (row % 2) * 2) % 4 === 0 || y % 3 === 0) lum -= 0.16;
      p.put(x, y, lum > 0.62 ? PAL.stoneLight : lum > 0.36 ? PAL.stoneMid : PAL.stoneDark);
    }
  // mouth: dark opening at the south face
  p.fillRect(6, 14, 8, 6, [30, 26, 24]);
  p.fillRect(7, 13, 6, 1, [44, 38, 34]);
  if (lit) {
    p.fillRect(7, 16, 6, 3, [178, 74, 30]);
    p.fillRect(8, 16, 4, 2, [224, 128, 44]);
    p.put(9, 15, [244, 190, 90]); p.put(10, 16, [248, 208, 120]);
    p.put(8, 15, [214, 110, 40]);
  }
  // hearth stones in front
  p.fillRect(5, 20, 10, 2, PAL.stoneDark);
  for (let x = 5; x < 15; x += 2) p.put(x, 20, PAL.stoneMid);
  p.outline(PAL.stoneOutline, 0.88, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(20, 22, 9, 5.4), w: 20, h: 22, collW: 12, collH: 10, kind: 'furnace', interact: 'furnace' };
}

// Wild grass clump: scythe it for plant fiber.
function genWildGrass(seed) {
  const rng = new Rng(seed);
  const W = 14, H = 14, p = new Pix(W, H);
  const n = rng.int(8, 12);
  for (let i = 0; i < n; i++) {
    const x = rng.int(2, W - 3), y0 = rng.int(8, H - 1);
    const h = rng.int(5, 9);
    const lean = rng.range(-2, 2);
    const dry = rng.chance(0.4);
    for (let j = 0; j < h; j++) {
      const xx = Math.round(x + lean * j / h);
      const col = j > h - 3 ? (dry ? PAL.grassDry : PAL.tuftLight) : PAL.tuftDark;
      p.put(xx, y0 - j, col, 240);
    }
    if (rng.chance(0.3)) p.put(Math.round(x + lean), y0 - h, [206, 190, 120]); // seed head
  }
  return { canvas: p.toCanvas(), w: W, h: H, kind: 'wildgrass' };
}

// --------------------------------------------------------------- town street props
function genLampPost(seed) {
  const p = new Pix(10, 14);
  // top-down: dark post base, short arm reaching north, warm glass head
  p.disc(5, 10, 1.6, [46, 50, 56]);
  p.put(5, 10, [70, 74, 82]);
  p.fillRect(5, 5, 1, 5, [52, 56, 62]);
  p.disc(5, 4, 2.1, [52, 56, 62]);
  p.disc(5, 4, 1.4, [240, 214, 150]);
  p.put(5, 4, [252, 238, 190]);
  p.put(4, 3, [248, 228, 172]);
  p.outline([32, 34, 38], 0.9, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(10, 14, 3.4, 2.4), w: 10, h: 14, collR: 2, kind: 'lamp', light: true };
}

function genBench(seed) {
  const p = new Pix(16, 8);
  for (let x = 1; x < 15; x++) {
    p.put(x, 2, PAL.woodLight);
    p.put(x, 3, x % 5 === 2 ? PAL.woodDark : PAL.woodMid);
    p.put(x, 5, PAL.woodMid);
  }
  p.fillRect(2, 2, 1, 5, [52, 56, 62]);
  p.fillRect(13, 2, 1, 5, [52, 56, 62]);
  p.outline(PAL.woodOutline, 0.8, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(16, 8, 7, 2.6), w: 16, h: 8, collW: 14, collH: 6, kind: 'bench' };
}

function genPlanter(seed) {
  const rng = new Rng(seed);
  const p = new Pix(14, 10);
  p.fillRect(1, 1, 12, 8, PAL.stoneMid);
  p.fillRect(2, 2, 10, 6, PAL.soilTilledDark);
  p.fillRect(1, 1, 12, 1, PAL.stoneLight);
  for (let i = 0; i < 5; i++) {
    const x = rng.int(3, 10), y = rng.int(3, 6);
    const col = rng.pick([PAL.flowerRed, PAL.flowerYellow, PAL.flowerViolet, PAL.flowerWhite]);
    p.put(x, y + 1, PAL.tuftDark);
    p.disc(x, y, 1.2, col);
  }
  p.outline(PAL.stoneOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(14, 10, 6, 3), w: 14, h: 10, collW: 12, collH: 8, kind: 'planter' };
}

function genSignPost(seed) {
  const p = new Pix(12, 12);
  p.fillRect(5, 4, 2, 7, PAL.woodMid);
  p.fillRect(2, 1, 8, 4, PAL.woodLight);
  p.fillRect(2, 1, 8, 1, [196, 164, 122]);
  p.fillRect(3, 2, 6, 1, PAL.woodDark);
  p.fillRect(3, 3, 4, 1, PAL.woodDark);
  p.outline(PAL.woodOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(12, 12, 4, 2.2), w: 12, h: 12, collR: 2, kind: 'sign' };
}

function genDealerSign(seed) {
  const p = new Pix(20, 16);
  // tall lot sign: pole + big panel reading as a car silhouette
  p.fillRect(9, 8, 2, 7, [52, 56, 62]);
  p.fillRect(2, 1, 16, 8, [232, 224, 204]);
  p.fillRect(2, 1, 16, 1, [246, 240, 224]);
  p.fillRect(2, 8, 16, 1, [190, 180, 158]);
  // little car glyph
  p.fillRect(5, 4, 10, 3, PAL.uiAccent);
  p.fillRect(7, 3, 5, 2, [200, 90, 72]);
  p.put(6, 7, [40, 40, 44]); p.put(13, 7, [40, 40, 44]);
  p.outline([70, 66, 58], 0.9, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(20, 16, 6, 2.6), w: 20, h: 16, collR: 2.4, kind: 'dealersign' };
}

function genBeeBox(seed) {
  const p = new Pix(10, 11);
  p.fillRect(1, 2, 8, 8, PAL.uiPaper);
  p.fillRect(1, 2, 8, 2, PAL.uiPaperDark);
  p.fillRect(1, 6, 8, 1, PAL.uiPaperDark);
  p.fillRect(4, 8, 2, 1, PAL.uiInk);
  p.outline(PAL.woodOutline, 0.85, seed);
  return { canvas: p.toCanvas(), shadow: ellipseShadow(10, 11, 4.4, 3), w: 10, h: 11, collW: 8, collH: 8, kind: 'beebox' };
}

export function generatePropLibrary() {
  const lib = {
    rockS: [], rockM: [], rockL: [], rockWarm: [],
    stump: [], log: [], mushroom: [],
    reeds: [], lilypad: [],
    fenceH: [], fenceV: [], fencePost: [], fenceCorner: { nw: [], ne: [], sw: [], se: [] }, gateH: [],
    wallH: [], wallV: [], wallCorner: { nw: [], ne: [], sw: [], se: [] },
    trough: [], well: [], barrel: [], crate: [], woodpile: [], flowerbed: [], beebox: [],
    depositL: [], depositM: [], depositS: [],
    workbench: [], furnaceOff: [], furnaceLit: [], wildgrass: [],
    lamp: [], bench: [], planter: [], sign: [], dealersign: [],
  };
  let s = 9200;
  for (let i = 0; i < 4; i++) lib.rockS.push(genRock(s += 31, 7));
  for (let i = 0; i < 4; i++) lib.rockM.push(genRock(s += 31, 11));
  for (let i = 0; i < 3; i++) lib.rockL.push(genRock(s += 31, 16));
  for (let i = 0; i < 3; i++) lib.rockWarm.push(genRock(s += 31, 12, true));
  for (let i = 0; i < 3; i++) lib.stump.push(genStump(s += 31));
  for (let i = 0; i < 3; i++) lib.log.push(genLog(s += 31));
  for (let i = 0; i < 3; i++) lib.mushroom.push(genMushroomPatch(s += 31));
  for (let i = 0; i < 4; i++) lib.reeds.push(genReeds(s += 31));
  for (let i = 0; i < 4; i++) lib.lilypad.push(genLilypad(s += 31));
  for (let i = 0; i < 3; i++) lib.fenceH.push(genFenceH(s += 31));
  for (let i = 0; i < 3; i++) lib.fenceV.push(genFenceV(s += 31));
  for (let i = 0; i < 2; i++) lib.fencePost.push(genFencePost(s += 31));
  for (const c of ['nw', 'ne', 'sw', 'se'])
    for (let i = 0; i < 2; i++) lib.fenceCorner[c].push(genFenceCorner(s += 31, c));
  lib.gateH.push(genGateH(s += 31));
  for (let i = 0; i < 4; i++) lib.wallH.push(genWallH(s += 31));
  for (let i = 0; i < 4; i++) lib.wallV.push(genWallV(s += 31));
  for (const c of ['nw', 'ne', 'sw', 'se'])
    for (let i = 0; i < 2; i++) lib.wallCorner[c].push(genWallCorner(s += 31, c));
  lib.trough.push(genTrough(s += 31));
  lib.well.push(genWell(s += 31));
  for (let i = 0; i < 2; i++) lib.barrel.push(genBarrel(s += 31));
  for (let i = 0; i < 2; i++) lib.crate.push(genCrate(s += 31));
  lib.woodpile.push(genWoodpile(s += 31));
  for (let i = 0; i < 2; i++) lib.flowerbed.push(genFlowerbed(s += 31));
  lib.beebox.push(genBeeBox(s += 31));
  // stone deposits: 3 damage stages per variant, [full, chipped, rubble]
  for (let i = 0; i < 4; i++) {
    const base = s += 53;
    lib.depositL.push([genDeposit(base, 22, 0), genDeposit(base, 22, 1), genDeposit(base, 22, 2)]);
  }
  for (let i = 0; i < 4; i++) {
    const base = s += 53;
    lib.depositM.push([genDeposit(base, 16, 0), genDeposit(base, 16, 1), genDeposit(base, 16, 2)]);
  }
  for (let i = 0; i < 3; i++) {
    const base = s += 53;
    lib.depositS.push([genDeposit(base, 12, 0), genDeposit(base, 12, 1), genDeposit(base, 12, 2)]);
  }
  lib.workbench.push(genWorkbench(s += 31));
  lib.furnaceOff.push(genFurnace(4242, false));
  lib.furnaceLit.push(genFurnace(4242, true));
  for (let i = 0; i < 5; i++) lib.wildgrass.push(genWildGrass(s += 31));
  lib.lamp.push(genLampPost(s += 31));
  for (let i = 0; i < 2; i++) lib.bench.push(genBench(s += 31));
  for (let i = 0; i < 3; i++) lib.planter.push(genPlanter(s += 31));
  lib.sign.push(genSignPost(s += 31));
  lib.dealersign.push(genDealerSign(s += 31));
  return lib;
}
