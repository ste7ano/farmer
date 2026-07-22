// Ground renderer. The world ground (grass field, tonal patches, forest floor,
// scalar-field paths with ruts, banded water, tilled soil, plowed rows, pen dirt,
// decals, static object shadows) is baked per-pixel into chunk canvases.
// Chunks bake lazily (visible first) and rebake when gameplay changes terrain.

import { TILE, MAP_W, MAP_H, GROUND, ZONE } from './map.js';
import { hash2, fbm2 } from '../core/rng.js';
import { PAL, SHADOW_DX, SHADOW_DY } from '../art/palette.js';
import { makeCanvas } from '../gfx/px.js';
import { autotileBlend } from './autotile.js';

export const CHUNK_T = 28;                 // tiles per chunk side
export const CHUNK_PX = CHUNK_T * TILE;    // 448 px
export const CHUNKS_X = Math.ceil(MAP_W / CHUNK_T);
export const CHUNKS_Y = Math.ceil(MAP_H / CHUNK_T);

const FW = MAP_W + 1;

export class ChunkManager {
  constructor(world) {
    this.world = world;
    this.chunks = new Array(CHUNKS_X * CHUNKS_Y).fill(null);
    this.dirty = new Set();
    this.buf = new ImageData(CHUNK_PX, CHUNK_PX);
  }

  markDirtyTile(tx, ty) {
    const cx = Math.floor(tx / CHUNK_T), cy = Math.floor(ty / CHUNK_T);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        // neighbours only when the tile borders them (soil rounding, shadows)
        const nx = Math.floor((tx + dx) / CHUNK_T), ny = Math.floor((ty + dy) / CHUNK_T);
        if (nx >= 0 && ny >= 0 && nx < CHUNKS_X && ny < CHUNKS_Y) this.dirty.add(ny * CHUNKS_X + nx);
      }
  }

  // called each frame: bake at most one pending chunk
  update(camRect) {
    if (this.dirty.size) {
      const it = this.dirty.values().next().value;
      this.dirty.delete(it);
      this.bake(it % CHUNKS_X, Math.floor(it / CHUNKS_X));
      return;
    }
    // background-bake unbaked chunks nearest the camera
    let best = -1, bestD = Infinity;
    const ccx = (camRect.x + camRect.w / 2) / CHUNK_PX, ccy = (camRect.y + camRect.h / 2) / CHUNK_PX;
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i]) continue;
      const x = (i % CHUNKS_X) + 0.5, y = Math.floor(i / CHUNKS_X) + 0.5;
      const d = (x - ccx) * (x - ccx) + (y - ccy) * (y - ccy);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) this.bake(best % CHUNKS_X, Math.floor(best / CHUNKS_X));
  }

  get(cx, cy) {
    if (cx < 0 || cy < 0 || cx >= CHUNKS_X || cy >= CHUNKS_Y) return null;
    return this.chunks[cy * CHUNKS_X + cx];
  }

  ensureVisible(camRect) {
    const x0 = Math.max(0, Math.floor(camRect.x / CHUNK_PX));
    const y0 = Math.max(0, Math.floor(camRect.y / CHUNK_PX));
    const x1 = Math.min(CHUNKS_X - 1, Math.floor((camRect.x + camRect.w) / CHUNK_PX));
    const y1 = Math.min(CHUNKS_Y - 1, Math.floor((camRect.y + camRect.h) / CHUNK_PX));
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++)
        if (!this.get(cx, cy)) this.bake(cx, cy);
  }

  bake(cx, cy) {
    const w = this.world;
    const d = this.buf.data;
    const ox = cx * CHUNK_T, oy = cy * CHUNK_T;    // tile origin
    const pox = ox * TILE, poy = oy * TILE;        // px origin

    for (let ty = 0; ty < CHUNK_T; ty++) {
      const wty = oy + ty;
      if (wty >= MAP_H) { fillRowBlack(d, ty); continue; }
      for (let tx = 0; tx < CHUNK_T; tx++) {
        const wtx = ox + tx;
        if (wtx >= MAP_W) { fillTileBlack(d, tx, ty); continue; }
        this.bakeTile(d, tx, ty, wtx, wty);
      }
    }

    let c = this.chunks[cy * CHUNKS_X + cx];
    if (!c) {
      c = makeCanvas(CHUNK_PX, CHUNK_PX);
      this.chunks[cy * CHUNKS_X + cx] = c;
    }
    const ctx = c.getContext('2d');
    ctx.putImageData(this.buf, 0, 0);

    // lane markings, crosswalks, parking stalls (world-space canvas ops)
    ctx.save();
    ctx.translate(-pox, -poy);
    this.paintMarkings(ctx, pox, poy);
    ctx.restore();

    // static object shadows fall onto the ground of this chunk
    ctx.save();
    ctx.translate(-pox, -poy);
    const objs = w.grid.query(pox - 96, poy - 96, pox + CHUNK_PX + 96, poy + CHUNK_PX + 32);
    objs.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const o of objs) {
      if (o.removed) continue;
      if (o.type === 'tree') {
        ctx.drawImage(o.spec.shadow, Math.round(o.x - o.spec.shadow.width / 2 + SHADOW_DX), Math.round(o.y - o.spec.shadow.height / 2 + SHADOW_DY));
      } else if (o.type === 'building') {
        ctx.drawImage(o.spec.shadow, Math.round(o.x - 8), Math.round(o.y - 2));
      } else if (o.type === 'prop' && o.spec.shadow && !o.inWater) {
        ctx.drawImage(o.spec.shadow, Math.round(o.x - o.spec.shadow.width / 2 + SHADOW_DX * 0.6), Math.round(o.y - o.spec.shadow.height / 2 + SHADOW_DY * 0.6));
      }
    }
    ctx.restore();
  }

  // dashes along street centerlines, crosswalk bars, parking stall lines, stop lines
  paintMarkings(ctx, pox, poy) {
    const w = this.world;
    const inChunk = (x, y, m = 24) => x > pox - m && x < pox + CHUNK_PX + m && y > poy - m && y < poy + CHUNK_PX + m;
    for (const st of w.streets || []) {
      if (!st.pts?.length) continue;
      const style = st.style || {};
      const wantMarks = style.markings !== false;
      const wantEdge = style.curb || style.sidewalk;
      // walk full polyline segments (not just first→last)
      for (let si = 0; si < st.pts.length - 1; si++) {
        const a = st.pts[si], b = st.pts[si + 1];
        const x0 = a[0] * TILE, y0 = a[1] * TILE, x1 = b[0] * TILE, y1 = b[1] * TILE;
        const len = Math.hypot(x1 - x0, y1 - y0) || 1;
        const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
        const px = -uy, py = ux; // perpendicular
        const halfW = ((style.width || st.w || 2) * TILE) * 0.55;

        if (wantEdge) {
          ctx.fillStyle = `rgba(${PAL.curb[0]},${PAL.curb[1]},${PAL.curb[2]},0.55)`;
          for (const side of [-1, 1]) {
            const ex0 = x0 + px * halfW * side, ey0 = y0 + py * halfW * side;
            const ex1 = x1 + px * halfW * side, ey1 = y1 + py * halfW * side;
            // dashed edge line
            for (let t = 0; t < len; t += 6) {
              const mx = ex0 + ux * t, my = ey0 + uy * t;
              if (!inChunk(mx, my)) continue;
              ctx.fillRect(Math.round(mx) - 1, Math.round(my) - 1, 2, 2);
            }
          }
        }

        if (wantMarks) {
          ctx.fillStyle = `rgba(${PAL.marking[0]},${PAL.marking[1]},${PAL.marking[2]},0.66)`;
          for (let t = 8; t < len - 8; t += 26) {
            const mx = x0 + ux * t, my = y0 + uy * t;
            if (!inChunk(mx, my)) continue;
            let nearX = false;
            for (const cw of w.crosswalks || [])
              if (Math.hypot(mx - cw.x * TILE, my - cw.y * TILE) < 34) { nearX = true; break; }
            if (nearX) continue;
            if (Math.abs(ux) > Math.abs(uy)) ctx.fillRect(Math.round(mx), Math.round(my) - 1, 10, 1);
            else ctx.fillRect(Math.round(mx) - 1, Math.round(my), 1, 10);
          }
          // stop line near segment end (approaching junction / end)
          if (si === st.pts.length - 2 || len > 40) {
            const sx = x1 - ux * 14, sy = y1 - uy * 14;
            if (inChunk(sx, sy)) {
              ctx.fillStyle = `rgba(${PAL.marking[0]},${PAL.marking[1]},${PAL.marking[2]},0.8)`;
              for (let k = -halfW * 0.7; k <= halfW * 0.7; k += 2) {
                ctx.fillRect(Math.round(sx + px * k) - 1, Math.round(sy + py * k) - 1, 2, 2);
              }
            }
          }
        }
      }
    }
    // crosswalks: bars across the road
    ctx.fillStyle = `rgba(${PAL.marking[0]},${PAL.marking[1]},${PAL.marking[2]},0.72)`;
    for (const cw of w.crosswalks || []) {
      const cx = cw.x * TILE, cy = cw.y * TILE;
      if (!inChunk(cx, cy, 48)) continue;
      for (let i = -3; i <= 3; i++) {
        if (cw.axis === 'v') ctx.fillRect(Math.round(cx + i * 5) - 1, Math.round(cy - 17), 3, 8);
        else ctx.fillRect(Math.round(cx - 17), Math.round(cy + i * 5) - 1, 8, 3);
      }
      for (let i = -3; i <= 3; i++) {
        if (cw.axis === 'v') ctx.fillRect(Math.round(cx + i * 5) - 1, Math.round(cy + 9), 3, 8);
        else ctx.fillRect(Math.round(cx + 9), Math.round(cy + i * 5) - 1, 8, 3);
      }
    }
    // parking stalls
    ctx.fillStyle = `rgba(${PAL.marking[0]},${PAL.marking[1]},${PAL.marking[2]},0.5)`;
    for (const r of w.parkingRects || []) {
      const x0 = r.x0 * TILE, y0 = r.y0 * TILE, x1 = r.x1 * TILE, y1 = r.y1 * TILE;
      if (!inChunk((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0))) continue;
      for (let x = x0 + 8; x < x1; x += 30) ctx.fillRect(x, y0 + 4, 1, Math.min(26, y1 - y0 - 8));
    }
  }

  // ---------------------------------------------------------------- one tile
  bakeTile(d, tx, ty, wtx, wty) {
    const w = this.world;
    const gi = wty * MAP_W + wtx;
    const g = w.ground[gi];
    const zone = w.zone[gi];
    const ci = wty * FW + wtx;

    // field corner values for incremental bilinear
    const p00 = w.pathF[ci], p10 = w.pathF[ci + 1], p01 = w.pathF[ci + FW], p11 = w.pathF[ci + FW + 1];
    const w00 = w.waterF[ci], w10 = w.waterF[ci + 1], w01 = w.waterF[ci + FW], w11 = w.waterF[ci + FW + 1];
    const r00 = w.rutF[ci], r10 = w.rutF[ci + 1], r01 = w.rutF[ci + FW], r11 = w.rutF[ci + FW + 1];
    const f00 = w.floorF[ci], f10 = w.floorF[ci + 1], f01 = w.floorF[ci + FW], f11 = w.floorF[ci + FW + 1];
    const a00 = w.asphF[ci], a10 = w.asphF[ci + 1], a01 = w.asphF[ci + FW], a11 = w.asphF[ci + FW + 1];
    const isPark = g === GROUND.PARK, isPlaza = g === GROUND.PLAZA;

    // meadow regional tint (slow noise, computed per tile corner is enough)
    const mt = fbm2(wtx * 0.045, wty * 0.045, 3, 501) - 0.5;
    // pasture grazing tone
    const grazed = zone === ZONE.PASTURE ? 1 : 0;

    const soil = g === GROUND.TILLED || g === GROUND.WATERED;
    // neighbor soil states for rounded soil patches
    let nN = false, nS = false, nE = false, nW = false;
    if (soil) {
      const gg = w.ground;
      nN = wty > 0 && isSoil(gg[gi - MAP_W]); nS = wty < MAP_H - 1 && isSoil(gg[gi + MAP_W]);
      nW = wtx > 0 && isSoil(gg[gi - 1]); nE = wtx < MAP_W - 1 && isSoil(gg[gi + 1]);
    }

    for (let py = 0; py < TILE; py++) {
      const fy = (py + 0.5) / TILE;
      const pL = p00 + (p01 - p00) * fy, pR = p10 + (p11 - p10) * fy;
      const wL = w00 + (w01 - w00) * fy, wR = w10 + (w11 - w10) * fy;
      const rL = r00 + (r01 - r00) * fy, rR = r10 + (r11 - r10) * fy;
      const fL = f00 + (f01 - f00) * fy, fR = f10 + (f11 - f10) * fy;
      const aL = a00 + (a01 - a00) * fy, aR = a10 + (a11 - a10) * fy;
      const wy = wty * TILE + py;
      const rowBase = ((ty * TILE + py) * CHUNK_PX + tx * TILE) * 4;

      for (let px = 0; px < TILE; px++) {
        const fx = (px + 0.5) / TILE;
        const wx = wtx * TILE + px;
        const h = hash2(wx, wy, 9);
        const h2v = hash2(wx, wy, 77);
        let r, gc, b;

        const wv = wL + (wR - wL) * fx + (h - 0.5) * 0.10;
        const pv = pL + (pR - pL) * fx + (h2v - 0.5) * 0.16;
        const fv = fL + (fR - fL) * fx;

        const av = aL + (aR - aL) * fx + (h2v - 0.5) * 0.05;

        if (isPark || isPlaza) {
          let col;
          if (isPark) {
            // parking asphalt: slightly lighter than the street
            col = PAL.asphaltLight;
            const pkPatch = fbm2(wx * 0.035, wy * 0.035, 1, 350);
            if (pkPatch < 0.46) col = mixc(col, PAL.asphalt, Math.min(1, (0.46 - pkPatch) * 5));
            if (h < 0.05) col = PAL.asphaltDark;
            if (h > 0.985) col = mixc(col, [200, 200, 196], 0.4);
            // faded oil stains
            if (hash2(wx >> 4, wy >> 4, 351) < 0.06 && h2v < 0.5) col = mixc(col, [40, 40, 44], 0.25);
          } else {
            // plaza pavers: staggered brick courses
            const row = wy >> 2;
            const colIdx = (wx + (row % 2) * 4) >> 3;
            col = hash2(colIdx, row, 352) < 0.5 ? PAL.paver : PAL.paverDark;
            if ((wy & 3) === 3 || ((wx + (row % 2) * 4) & 7) === 7) col = mixc(col, [92, 86, 74], 0.5);
            if (h > 0.98) col = mixc(col, [236, 228, 210], 0.4);
          }
          const o = rowBase + px * 4;
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
          continue;
        }

        if (av > 1.0) {
          // ---- asphalt street
          let col = PAL.asphalt;
          const patch = fbm2(wx * 0.03, wy * 0.03, 1, 353);
          if (patch < 0.44) col = mixc(col, PAL.asphaltDark, Math.min(1, (0.44 - patch) * 5));
          else if (patch > 0.6) col = mixc(col, PAL.asphaltLight, Math.min(1, (patch - 0.6) * 5));
          if (h < 0.045) col = mixc(col, [30, 30, 34], 0.5);          // dark aggregate
          if (h > 0.985) col = mixc(col, [178, 178, 174], 0.5);       // light chips
          // patched cracks
          if (hash2(wx >> 2, wy >> 3, 354) < 0.012) col = mixc(col, [38, 38, 42], 0.6);
          const o = rowBase + px * 4;
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
          continue;
        }
        if (av > 0.93) {
          // ---- curb line
          const col = h2v < 0.75 ? PAL.curb : mixc(PAL.curb, [130, 126, 116], 0.5);
          const o = rowBase + px * 4;
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
          continue;
        }
        if (av > 0.34) {
          // ---- concrete sidewalk with expansion seams
          let col = PAL.sidewalk;
          if (((wx >> 4) + (wy >> 4)) % 2 === 0) col = mixc(col, PAL.sidewalkDark, 0.4);
          if ((wx & 15) === 15 || (wy & 15) === 15) col = mixc(col, [120, 116, 104], 0.55);
          if (h < 0.05) col = PAL.sidewalkDark;
          if (h > 0.985) col = mixc(col, [214, 210, 198], 0.5);
          const o = rowBase + px * 4;
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
          continue;
        }
        if (av > 0.2 && h2v < (av - 0.2) / 0.14 * 0.8) {
          // dithered grass verge into sidewalk
          const col = mixc(grassPixel(wx, wy, mt, grazed, fv, h, h2v), PAL.sidewalkDark, 0.6);
          const o = rowBase + px * 4;
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
          continue;
        }

        if (wv > 0.10) {
          // ---- water bands
          let col;
          if (wv < 0.30) col = PAL.waterRim;
          else if (wv < 0.72) col = PAL.waterShallow;
          else if (wv < 1.25) col = PAL.waterMid;
          else col = PAL.waterDeep;
          // gentle horizontal current streaks
          if (h2v < 0.045 && wv > 0.3) col = PAL.waterMid;
          r = col[0]; gc = col[1]; b = col[2];
        } else if (wv > 0.02) {
          // soft wet-grass → water blend (no hard dark shore contour)
          const t = (wv - 0.02) / 0.08;
          const gp = grassPixel(wx, wy, mt, grazed, fv, h, h2v);
          const c2 = mixc(gp, PAL.waterRim, 0.25 + t * 0.55);
          r = c2[0]; gc = c2[1]; b = c2[2];
        } else if (soil) {
          // ---- tilled / watered farm soil with rounded edges + furrows
          const inX = (fx > 0.14 || nW) && (fx < 0.86 || nE);
          const inY = (fy > 0.14 || nN) && (fy < 0.86 || nS);
          // corner rounding
          const cor = (cx, cyn, needX, needY) => !(needX || needY) &&
            ((fx - cx) * (fx - cx) + (fy - cyn) * (fy - cyn)) > 0.52 * 0.52;
          const outside = !(inX && inY) ||
            cor(0.14, 0.14, nW, nN) && fx < 0.5 && fy < 0.5 ||
            cor(0.86, 0.14, nE, nN) && fx > 0.5 && fy < 0.5 ||
            cor(0.14, 0.86, nW, nS) && fx < 0.5 && fy > 0.5 ||
            cor(0.86, 0.86, nE, nS) && fx > 0.5 && fy > 0.5;
          if (outside) {
            [r, gc, b] = grassPixel(wx, wy, mt, grazed, fv, h, h2v);
          } else {
            const wet = g === GROUND.WATERED;
            let col = wet ? PAL.soilWet : PAL.soilTilled;
            if ((wy & 3) === 3) col = wet ? [74, 55, 39] : PAL.soilTilledDark;   // furrows
            if (h < 0.08) col = wet ? [88, 66, 47] : [((col[0] * 0.9) | 0), ((col[1] * 0.9) | 0), ((col[2] * 0.9) | 0)];
            if (!wet && h > 0.96) col = [162, 124, 90];
            r = col[0]; gc = col[1]; b = col[2];
          }
        } else if (g === GROUND.ROWS) {
          // ---- plowed field rows (vertical, slight jitter per row)
          const jitter = Math.floor(hash2(Math.floor(wx / 4), 0, 55) * 2);
          const stripe = ((wx + jitter) & 3) < 2;
          let col = stripe ? PAL.fieldRow : PAL.fieldRowDark;
          if (h < 0.05) col = [124, 92, 64];
          if (h > 0.975) col = [92, 66, 45];
          // edge blend into grass
          const eb = edgeBlend(w, wtx, wty, fx, fy, GROUND.ROWS);
          if (eb) { [r, gc, b] = grassPixel(wx, wy, mt, grazed, fv, h, h2v); }
          else { r = col[0]; gc = col[1]; b = col[2]; }
        } else if (g === GROUND.PEN) {
          // ---- animal pen packed dirt
          let col = h2v < 0.5 ? PAL.penDirt : PAL.penDirtDark;
          if (h < 0.06) col = [116, 88, 62];
          if (h > 0.97) col = [166, 134, 100];   // straw flecks
          const eb = edgeBlend(w, wtx, wty, fx, fy, GROUND.PEN);
          if (eb) { [r, gc, b] = grassPixel(wx, wy, mt, grazed, fv, h, h2v); }
          else { r = col[0]; gc = col[1]; b = col[2]; }
        } else if (pv > 0.34) {
          // ---- dirt path/road: light sandy body, soft tonal patches, worn ruts
          const rv = rL + (rR - rL) * fx;
          let col = PAL.pathLight;
          // soft edge: gently cool toward dry grass instead of a dark contour ring
          if (pv < 0.48) {
            const edgeT = (0.48 - pv) / 0.14;
            col = mixc(col, PAL.grassDry, edgeT * 0.35);
          }
          // smooth low-frequency tone drift (no grid-aligned patches)
          const patch = fbm2(wx * 0.055, wy * 0.055, 2, 340);
          if (patch < 0.42) col = mixc(col, PAL.pathMid, 0.30 + (0.42 - patch) * 1.1);
          else if (patch > 0.62) col = mixc(col, [236, 214, 172], Math.min(0.4, (patch - 0.62) * 1.6));
          if (rv > 0.5) col = mixc(col, PAL.pathWorn, 0.7);            // wheel ruts
          if (h < 0.035) col = PAL.pathStone;                          // stones
          if (h > 0.982) col = mixc(col, [255, 250, 235], 0.35);
          if (h2v < 0.03) col = mixc(col, PAL.pathWorn, 0.5);          // dark specks
          // moist path near water
          if (wv > -0.5) col = mixc(col, PAL.pathMoist, 0.4);
          r = col[0]; gc = col[1]; b = col[2];
        } else if (pv > 0.22) {
          // ---- fringe: trampled dry grass, dithered encroachment
          const t = (pv - 0.22) / 0.12;
          const gp = grassPixel(wx, wy, mt, grazed, fv, h, h2v);
          const c2 = h2v < t * 0.85 ? mixc(gp, PAL.pathLight, 0.45) : mixc(gp, PAL.grassDry, t * 0.45);
          r = c2[0]; gc = c2[1]; b = c2[2];
        } else {
          [r, gc, b] = grassPixel(wx, wy, mt, grazed, fv, h, h2v);
        }

        // Soft auto-tile edge hint (kept subtle — no sticker contours)
        if (w.tileMask && (g === GROUND.PATH || g === GROUND.WATER || g === GROUND.TILLED
            || g === GROUND.ROWS || g === GROUND.ROAD || g === GROUND.WALK)) {
          const m = w.tileMask[gi] ?? 15;
          const blend = autotileBlend(m, fx, fy, g);
          if (blend.t > 0.12) {
            const k = blend.t * 0.28; // was full-strength; keep a whisper only
            r = (r + (blend.col[0] - r) * k) | 0;
            gc = (gc + (blend.col[1] - gc) * k) | 0;
            b = (b + (blend.col[2] - b) * k) | 0;
          }
        }

        const o = rowBase + px * 4;
        d[o] = r; d[o + 1] = gc; d[o + 2] = b; d[o + 3] = 255;
      }
    }

    // ---------------- baked decals (blue-noise per tile) ---------------------
    if (g === GROUND.GRASS) {
      const dh = hash2(wtx, wty, 900);
      const budget = zone === ZONE.FOREST ? 0.62 : zone === ZONE.MEADOW ? 0.38 : zone === ZONE.PASTURE ? 0.20 : 0.28;
      if (dh < budget) {
        const kind = hash2(wtx, wty, 901);
        const px0 = tx * TILE + 2 + Math.floor(hash2(wtx, wty, 902) * 11);
        const py0 = ty * TILE + 2 + Math.floor(hash2(wtx, wty, 903) * 11);
        if (kind < 0.52) drawTuft(d, px0, py0, wtx, wty);
        else if (kind < 0.66 && zone !== ZONE.FOREST) drawFlower(d, px0, py0, wtx, wty);
        else if (kind < 0.80) drawClover(d, px0, py0);
        else if (kind < 0.88) drawPebble(d, px0, py0);
        else drawTuft(d, px0, py0, wtx, wty + 7);
      }
      // Additional detail pass for forest areas
      if (zone === ZONE.FOREST && hash2(wtx, wty, 904) < 0.28) {
        const px1 = tx * TILE + 4 + Math.floor(hash2(wtx, wty, 908) * 8);
        const py1 = ty * TILE + 4 + Math.floor(hash2(wtx, wty, 909) * 8);
        const kind2 = hash2(wtx, wty, 913);
        if (kind2 < 0.6) drawTuft(d, px1, py1, wtx + 3, wty + 3);
        else drawClover(d, px1, py1);
      }
      // forest floor litter
      const fv = w.floorF[ci];
      if (fv > 0.4 && hash2(wtx, wty, 905) < 0.55) {
        const px0 = tx * TILE + 2 + Math.floor(hash2(wtx, wty, 906) * 12);
        const py0 = ty * TILE + 2 + Math.floor(hash2(wtx, wty, 907) * 12);
        drawLeafLitter(d, px0, py0, wtx, wty);
      }
      // Extra litter in deep forest
      if (fv > 0.7 && hash2(wtx, wty, 914) < 0.32) {
        const px2 = tx * TILE + 6 + Math.floor(hash2(wtx, wty, 923) * 8);
        const py2 = ty * TILE + 6 + Math.floor(hash2(wtx, wty, 924) * 8);
        drawLeafLitter(d, px2, py2, wtx + 5, wty + 5);
      }
    }
  }
}

function isSoil(g) { return g === GROUND.TILLED || g === GROUND.WATERED; }

function mixc(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// does this pixel, near the tile edge, belong to a neighbouring non-`kind` tile?
function edgeBlend(w, wtx, wty, fx, fy, kind) {
  const gg = w.ground;
  const gi = wty * MAP_W + wtx;
  const th = 0.12 + (hash2(Math.round(wtx * 16 + fx * 16), Math.round(wty * 16 + fy * 16), 61) - 0.5) * 0.16;
  if (fx < th && wtx > 0 && gg[gi - 1] !== kind) return true;
  if (fx > 1 - th && wtx < MAP_W - 1 && gg[gi + 1] !== kind) return true;
  if (fy < th && wty > 0 && gg[gi - MAP_W] !== kind) return true;
  if (fy > 1 - th && wty < MAP_H - 1 && gg[gi + MAP_W] !== kind) return true;
  return false;
}

// the meadow itself: tone patches + regional tint + grain
function grassPixel(wx, wy, mt, grazed, forestV, h, h2v) {
  // large soft tone patches: smooth value noise, no grid-aligned seams
  const pA = fbm2(wx * 0.028, wy * 0.028, 1, 300);
  const pB = hash2(wx >> 4, (wy >> 4) + 7, 301);
  let col = PAL.grass;
  if (pA < 0.42) col = mixc(PAL.grass, PAL.grassDark, Math.min(0.7, (0.42 - pA) * 3.4));
  else if (pA > 0.58) col = mixc(PAL.grass, PAL.grassLight, Math.min(0.7, (pA - 0.58) * 3.4));
  if (pB < 0.1) col = mixc(col, PAL.grassDark, 0.22);
  else if (pB > 0.94) col = mixc(col, PAL.grassLight, 0.22);
  // regional tint drift
  if (mt > 0.06) col = mixc(col, PAL.grassDry, Math.min(0.5, (mt - 0.06) * 3.2));
  else if (mt < -0.06) col = mixc(col, PAL.forestFloor, Math.min(0.45, (-mt - 0.06) * 3.0));
  // pasture: nibbled, slightly yellower
  if (grazed) col = mixc(col, PAL.grassWorn, 0.35 + (pA - 0.5) * 0.2);
  // forest floor darkening
  if (forestV > 0.05) {
    const t = Math.min(1, forestV);
    col = mixc(col, t > 0.7 ? PAL.forestDeep : PAL.forestFloor, Math.min(0.9, t));
  }
  // pixel grain
  if (h < 0.045) col = mixc(col, PAL.tuftDark, 0.6);
  else if (h > 0.965) col = mixc(col, PAL.tuftLight, 0.55);
  else if (h2v > 0.992) col = mixc(col, PAL.grassDry, 0.5);
  return col;
}

// --- decal painters (write straight into the ImageData) ------------------------
function setPx(d, x, y, col, a = 1) {
  if (x < 0 || y < 0 || x >= CHUNK_PX || y >= CHUNK_PX) return;
  const o = (y * CHUNK_PX + x) * 4;
  d[o] = d[o] * (1 - a) + col[0] * a;
  d[o + 1] = d[o + 1] * (1 - a) + col[1] * a;
  d[o + 2] = d[o + 2] * (1 - a) + col[2] * a;
}

function drawTuft(d, x, y, sx, sy) {
  const n = 2 + Math.floor(hash2(sx, sy, 910) * 3);
  for (let i = 0; i < n; i++) {
    const bx = x + Math.floor(hash2(sx + i, sy, 911) * 5) - 2;
    const hgt = 2 + Math.floor(hash2(sx, sy + i, 912) * 2);
    for (let j = 0; j < hgt; j++)
      setPx(d, bx, y - j, j === hgt - 1 ? PAL.tuftLight : PAL.tuftDark, 0.85);
  }
}

function drawFlower(d, x, y, sx, sy) {
  const cs = [PAL.flowerWhite, PAL.flowerYellow, PAL.flowerRed, PAL.flowerViolet];
  const col = cs[Math.floor(hash2(sx, sy, 915) * cs.length)];
  setPx(d, x, y + 1, PAL.tuftDark, 0.92);
  setPx(d, x, y, col, 1);
  setPx(d, x - 1, y, col, 0.6); setPx(d, x + 1, y, col, 0.6);
  setPx(d, x, y - 1, col, 0.6);
  // Brighter highlight
  const highlight = [Math.min(255, col[0] + 30), Math.min(255, col[1] + 30), Math.min(255, col[2] + 30)];
  setPx(d, x, y, highlight, 0.3);
  if (hash2(sx, sy, 916) < 0.45) {
    setPx(d, x + 3, y + 2, col, 0.92);
    setPx(d, x + 3, y + 3, PAL.tuftDark, 0.85);
    setPx(d, x + 3, y + 2, highlight, 0.25);
  }
}

function drawClover(d, x, y) {
  for (let dy = 0; dy < 3; dy++)
    for (let dx = 0; dx < 4; dx++)
      if (hash2(x + dx, y + dy, 917) < 0.6) setPx(d, x + dx, y + dy, PAL.tuftDark, 0.55);
}

function drawPebble(d, x, y) {
  setPx(d, x, y, PAL.stoneMid, 1); setPx(d, x + 1, y, PAL.stoneLight, 1);
  setPx(d, x, y + 1, PAL.stoneDark, 0.9); setPx(d, x + 1, y + 1, PAL.stoneMid, 0.9);
}

function drawLeafLitter(d, x, y, sx, sy) {
  const n = 2 + Math.floor(hash2(sx, sy, 918) * 3);
  for (let i = 0; i < n; i++) {
    const lx = x + Math.floor(hash2(sx + i, sy, 919) * 8) - 4;
    const ly = y + Math.floor(hash2(sx, sy + i, 920) * 8) - 4;
    const c = hash2(sx + i, sy + i, 921) < 0.5 ? [104, 92, 52] : [88, 106, 54];
    setPx(d, lx, ly, c, 0.8);
    if (hash2(sx, sy + i, 922) < 0.5) setPx(d, lx + 1, ly, c, 0.6);
  }
}

function fillRowBlack(d, ty) {
  for (let py = 0; py < TILE; py++) {
    const base = ((ty * TILE + py) * CHUNK_PX) * 4;
    for (let x = 0; x < CHUNK_PX; x++) {
      const o = base + x * 4;
      d[o] = 26; d[o + 1] = 36; d[o + 2] = 22; d[o + 3] = 255;
    }
  }
}

function fillTileBlack(d, tx, ty) {
  for (let py = 0; py < TILE; py++) {
    const base = ((ty * TILE + py) * CHUNK_PX + tx * TILE) * 4;
    for (let px = 0; px < TILE; px++) {
      const o = base + px * 4;
      d[o] = 26; d[o + 1] = 36; d[o + 2] = 22; d[o + 3] = 255;
    }
  }
}
