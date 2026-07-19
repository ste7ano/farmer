// Tree & shrub sprite generation (art bible §6).
// A canopy is a union of seeded leaf-cluster discs. Per-pixel shading combines:
//  - global light from upper-right,
//  - per-cluster local lighting (each blob reads as its own leaf mass),
//  - hashed leaf-texture dither,
//  - interior shadow crevices between clusters,
//  - a broken dark outline.
// Every variant is baked once at load; shadows are baked separately so they can
// live in the ground shadow pass.

import { Pix, mix, makeCanvas } from '../gfx/px.js';
import { Rng, hash2 } from '../core/rng.js';
import { PAL, SHADOW_ALPHA } from './palette.js';

function genCanopy(seed, size, ramp, opts = {}) {
  const rng = new Rng(seed);
  const pad = 3;
  const W = size + pad * 2, H = size + pad * 2;
  const cx = W / 2, cy = H / 2;
  const R = size / 2;

  // --- compose clusters -----------------------------------------------------
  const nClusters = Math.max(5, Math.round(size / 6) + rng.int(-1, 2));
  const clusters = [];
  // one central mass keeps silhouette readable
  clusters.push({ x: cx + rng.range(-1, 1), y: cy + rng.range(-1, 1), r: R * rng.range(0.52, 0.62) });
  for (let i = 0; i < nClusters; i++) {
    const ang = (i / nClusters) * Math.PI * 2 + rng.range(-0.5, 0.5);
    const dist = R * rng.range(0.34, 0.62);
    clusters.push({
      x: cx + Math.cos(ang) * dist,
      y: cy + Math.sin(ang) * dist * rng.range(0.85, 1.0),
      r: R * rng.range(0.30, 0.46),
    });
  }
  // small lobes for silhouette complexity
  const nLobes = rng.int(2, 4);
  for (let i = 0; i < nLobes; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const dist = R * rng.range(0.62, 0.80);
    clusters.push({
      x: cx + Math.cos(ang) * dist,
      y: cy + Math.sin(ang) * dist,
      r: R * rng.range(0.16, 0.26),
    });
  }

  const p = new Pix(W, H);
  const lightDir = { x: 0.62, y: -0.62 };            // sun upper-right
  const texSeed = seed * 7 + 13;
  const rampN = ramp.length;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // membership + best (closest-center-relative) cluster
      let best = -1, bestV = -1;
      for (let i = 0; i < clusters.length; i++) {
        const c = clusters[i];
        const dx = x - c.x, dy = y - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= c.r * c.r) {
          const v = 1 - d2 / (c.r * c.r);
          if (v > bestV) { bestV = v; best = i; }
        }
      }
      if (best < 0) continue;

      const c = clusters[best];
      // local cluster lighting: highlight toward upper-right of each blob
      const lx = (x - c.x) / c.r, ly = (y - c.y) / c.r;
      let lum = 0.5 + 0.5 * (lx * lightDir.x + ly * lightDir.y);
      // global gradient across the whole canopy
      const gx = (x - cx) / R, gy = (y - cy) / R;
      lum = lum * 0.62 + (0.5 + 0.5 * (gx * lightDir.x + gy * lightDir.y)) * 0.38;
      // crevice shadow where two clusters barely overlap (low membership)
      if (bestV < 0.16) lum -= 0.22;
      // leaf texture: hashed 3-step dither
      const t = hash2(x, y, texSeed);
      lum += (t - 0.5) * 0.34;

      let idx = Math.round(lum * (rampN - 1) + (opts.rampShift || 0));
      idx = Math.max(0, Math.min(rampN - 1, idx));
      p.put(x, y, ramp[idx]);
    }
  }

  // sparse dark leaf holes for texture on bigger trees
  if (size >= 34) {
    const holes = Math.round(size / 9);
    for (let i = 0; i < holes; i++) {
      const hx = Math.round(cx + rng.range(-R * 0.55, R * 0.45));
      const hy = Math.round(cy + rng.range(-R * 0.35, R * 0.6));
      if (p.alpha(hx, hy) > 0) {
        p.put(hx, hy, ramp[0]);
        if (rng.chance(0.7)) p.put(hx + 1, hy, ramp[0]);
        if (rng.chance(0.5)) p.put(hx, hy + 1, ramp[0]);
      }
    }
  }
  // bright leaf sparks on lit side
  const sparks = Math.round(size / 6);
  for (let i = 0; i < sparks; i++) {
    const sx = Math.round(cx + rng.range(0, R * 0.62));
    const sy = Math.round(cy + rng.range(-R * 0.62, 0.1 * R));
    if (p.alpha(sx, sy) > 0 && hash2(sx, sy, seed) < 0.8) p.put(sx, sy, ramp[rampN - 1]);
  }

  p.outline(PAL.foliageOutline, 0.76, seed);
  return { pix: p, W, H, R };
}

// Top-down conifer: concentric star rosette.
function genFir(seed, size) {
  const rng = new Rng(seed);
  const pad = 3;
  const W = size + pad * 2, H = size + pad * 2;
  const cx = W / 2, cy = H / 2, R = size / 2;
  const ramp = PAL.fir;
  const p = new Pix(W, H);
  const spikes = rng.int(7, 9);
  const phase = rng.range(0, Math.PI * 2);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx, dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx);
      // star-shaped boundary
      const wob = 0.78 + 0.22 * Math.abs(Math.cos((ang + phase) * spikes / 2));
      if (d > R * wob) continue;
      // rings toward center = higher tiers catching light
      const rel = d / (R * wob);
      let lum = 1 - rel * 0.9;
      lum += ((x - cx) * 0.5 - (y - cy) * 0.5) / R * 0.22;    // upper-right light
      lum += (hash2(x, y, seed) - 0.5) * 0.3;
      let idx = Math.max(0, Math.min(ramp.length - 1, Math.round(lum * (ramp.length - 1))));
      p.put(x, y, ramp[idx]);
    }
  }
  // radial branch shadow lines
  for (let i = 0; i < spikes; i++) {
    const a = phase + (i + 0.5) * Math.PI * 2 / spikes;
    p.line(cx, cy, cx + Math.cos(a) * R * 0.72, cy + Math.sin(a) * R * 0.72, ramp[0], 150);
  }
  p.outline(PAL.foliageOutline, 0.8, seed);
  return { pix: p, W, H, R };
}

function bakeShadow(W, H, R) {
  const c = makeCanvas(W + 6, H + 6);
  const ctx = c.getContext('2d');
  ctx.fillStyle = `rgba(${PAL.shadow[0]},${PAL.shadow[1]},${PAL.shadow[2]},${SHADOW_ALPHA / 255})`;
  ctx.beginPath();
  ctx.ellipse(W / 2 + 3 - 3, H / 2 + 3 + 3, R * 0.94, R * 0.86, 0, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

// species: id, ramp/gen, sizes, collision radius factor
export const TREE_SPECIES = [
  { id: 'oak',    ramp: () => PAL.oak,    sizes: [40, 46, 52, 58], coll: 0.30 },
  { id: 'oakBig', ramp: () => PAL.oak,    sizes: [64, 72, 80],     coll: 0.28 },
  { id: 'linden', ramp: () => PAL.linden, sizes: [34, 40, 46],     coll: 0.30 },
  { id: 'olive',  ramp: () => PAL.olive,  sizes: [36, 42, 50],     coll: 0.30 },
  { id: 'fir',    fir: true,              sizes: [34, 42, 50],     coll: 0.26 },
  { id: 'sapling',ramp: () => PAL.oak,    sizes: [18, 22],         coll: 0.24 },
  { id: 'shrub',  ramp: () => PAL.olive,  sizes: [16, 20, 24],     coll: 0.34, shrub: true },
  { id: 'bushY',  ramp: () => PAL.linden, sizes: [18, 22],         coll: 0.34, shrub: true },
];

export function generateTreeLibrary() {
  const lib = {};   // id -> array of {canvas, shadow, w, h, collR}
  let seed = 4801;
  for (const sp of TREE_SPECIES) {
    const variants = [];
    for (const size of sp.sizes) {
      for (let v = 0; v < 3; v++) {
        seed += 137;
        const g = sp.fir ? genFir(seed, size)
                         : genCanopy(seed, size, sp.ramp(), { rampShift: sp.shrub ? -1 + (v % 2) : 0 });
        variants.push({
          canvas: g.pix.toCanvas(),
          shadow: bakeShadow(g.W, g.H, g.R),
          w: g.W, h: g.H,
          collR: Math.max(3, size * sp.coll),
          choppable: !sp.shrub,
          size,
        });
      }
    }
    lib[sp.id] = variants;
  }
  return lib;
}
