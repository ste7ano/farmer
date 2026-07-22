// Field stamping helpers — keep path/road/water organic via continuous fields
// (same approach as buildWorld), then reclassify ground tiles.

import { TILE, MAP_W, MAP_H, GROUND } from './map.js';
import { fieldAt } from './map.js';
import { fbm2 } from '../core/rng.js';
import { polyDist, offsetPolyline, FW, FH } from './document.js';

export function stampPathBrush(world, tx, ty, radius, strength = 0.9) {
  const cx = tx + 0.5, cy = ty + 0.5;
  for (let fy = Math.floor(cy - radius - 1); fy <= Math.ceil(cy + radius + 1); fy++)
    for (let fx = Math.floor(cx - radius - 1); fx <= Math.ceil(cx + radius + 1); fx++) {
      if (fx < 0 || fy < 0 || fx >= FW || fy >= FH) continue;
      const d = Math.hypot(fx - cx, fy - cy);
      if (d > radius + 0.8) continue;
      const wiggle = (fbm2(fx * 0.35, fy * 0.35, 3, 71) - 0.5) * 0.35;
      const s = Math.max(0, Math.min(1, (radius + 0.55 - d + wiggle) / 0.9)) * strength;
      const i = fy * FW + fx;
      world.pathF[i] = Math.max(world.pathF[i], s);
    }
}

export function erasePathBrush(world, tx, ty, radius) {
  const cx = tx + 0.5, cy = ty + 0.5;
  for (let fy = Math.floor(cy - radius - 1); fy <= Math.ceil(cy + radius + 1); fy++)
    for (let fx = Math.floor(cx - radius - 1); fx <= Math.ceil(cx + radius + 1); fx++) {
      if (fx < 0 || fy < 0 || fx >= FW || fy >= FH) continue;
      const d = Math.hypot(fx - cx, fy - cy);
      if (d > radius + 0.5) continue;
      const i = fy * FW + fx;
      world.pathF[i] *= Math.max(0, (d / (radius + 0.5)));
      world.rutF[i] *= 0.3;
    }
}

export function stampWaterBrush(world, tx, ty, radius, strength = 1.2) {
  const cx = tx + 0.5, cy = ty + 0.5;
  for (let fy = Math.floor(cy - radius - 2); fy <= Math.ceil(cy + radius + 2); fy++)
    for (let fx = Math.floor(cx - radius - 2); fx <= Math.ceil(cx + radius + 2); fx++) {
      if (fx < 0 || fy < 0 || fx >= FW || fy >= FH) continue;
      const d = Math.hypot(fx - cx, fy - cy);
      const v = (radius - d) / 2.2 + (fbm2(fx * 0.3, fy * 0.3, 3, 133) - 0.5) * 0.35;
      if (v <= -1) continue;
      const i = fy * FW + fx;
      world.waterF[i] = Math.max(world.waterF[i], v * strength);
    }
}

export function stampAsphaltBrush(world, tx, ty, radius, sidewalk = false) {
  const cx = tx + 0.5, cy = ty + 0.5;
  const core = sidewalk ? 0.7 : 1.35;
  for (let fy = Math.floor(cy - radius - 2); fy <= Math.ceil(cy + radius + 2); fy++)
    for (let fx = Math.floor(cx - radius - 2); fx <= Math.ceil(cx + radius + 2); fx++) {
      if (fx < 0 || fy < 0 || fx >= FW || fy >= FH) continue;
      const d = Math.hypot(fx - cx, fy - cy);
      if (d > radius + 1.5) continue;
      const v = d <= radius
        ? core * (1 - d / (radius + 0.01) * 0.35)
        : Math.max(0, 1 - (d - radius) / 1.5) * (sidewalk ? 0.7 : 0.5);
      const i = fy * FW + fx;
      world.asphF[i] = Math.max(world.asphF[i], v);
    }
}

export function stampRoadPolyline(world, pts, w = 1.5, { wear = 0.9, ruts = false, taper = 0 } = {}) {
  for (let cy = 0; cy < FH; cy++)
    for (let cx = 0; cx < FW; cx++) {
      const { d, t } = polyDist(pts, cx, cy);
      if (d > w + 2.5) continue;
      let ww = w * (taper ? (1 - taper * t) : 1);
      ww += (fbm2(cx * 0.35, cy * 0.35, 3, 71) - 0.5) * 0.7;
      ww = Math.max(0.35, ww);
      const s = Math.max(0, Math.min(1, (ww + 0.55 - d) / 0.9)) * wear;
      const i = cy * FW + cx;
      world.pathF[i] = Math.max(world.pathF[i], s);
    }
  if (ruts) {
    for (const off of [-w * 0.42, w * 0.42]) {
      const rl = offsetPolyline(pts, off);
      for (let cy = 0; cy < FH; cy++)
        for (let cx = 0; cx < FW; cx++) {
          const { d } = polyDist(rl, cx, cy);
          if (d > 1) continue;
          const i = cy * FW + cx;
          world.rutF[i] = Math.max(world.rutF[i], Math.max(0, 1 - d / 0.42));
        }
    }
  }
}

export function stampStreetPolyline(world, pts, w = 2.0, style = null) {
  const sidewalk = style?.sidewalk !== false;
  const curbBoost = style?.curb ? 0.15 : 0;
  const width = style?.width != null ? style.width : w;
  for (let cy = 0; cy < FH; cy++)
    for (let cx = 0; cx < FW; cx++) {
      const { d } = polyDist(pts, cx, cy);
      if (d > width + 2.6) continue;
      let v;
      if (d <= width) v = 1 + (width - d) / width * 0.6 + curbBoost;
      else if (sidewalk) v = Math.max(0, 1 - (d - width) / 1.5);
      else v = Math.max(0, 1 - (d - width) / 0.8) * 0.5;
      const i = cy * FW + cx;
      world.asphF[i] = Math.max(world.asphF[i], v);
    }
}

/** Detect near-intersections of street polylines and stamp a blended junction pad + optional crosswalk. */
export function stampStreetIntersections(world) {
  const streets = world.streets || [];
  for (let i = 0; i < streets.length; i++) {
    for (let j = i + 1; j < streets.length; j++) {
      const a = streets[i], b = streets[j];
      if (!a.pts?.length || !b.pts?.length) continue;
      for (const pa of a.pts) {
        for (const pb of b.pts) {
          const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
          if (d < 3.5) {
            // junction asphalt pad
            stampAsphaltBrush(world, (pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, 2.4, true);
            // ensure a crosswalk exists near junction
            world.crosswalks = world.crosswalks || [];
            const cx = (pa[0] + pb[0]) / 2, cy = (pa[1] + pb[1]) / 2;
            if (!world.crosswalks.some((c) => Math.hypot(c.x - cx, c.y - cy) < 2)) {
              world.crosswalks.push({ x: cx, y: cy, axis: 'h', w: 2, h: 1 });
            }
          }
        }
      }
    }
  }
}

export function stampPond(world, x, y, r, opts = {}) {
  const noise = opts.lake ? 0.7 : 0.4;
  const fall = opts.lake ? 3.6 : 3;
  for (let cy = 0; cy < FH; cy++)
    for (let cx = 0; cx < FW; cx++) {
      const d = Math.hypot(cx - x, cy - y);
      const v = (r - d) / fall + (fbm2(cx * 0.3, cy * 0.3, 3, 133) - 0.5) * noise;
      if (v <= -2) continue;
      const i = cy * FW + cx;
      world.waterF[i] = Math.max(world.waterF[i], v);
    }
}

/** Organic stream / river polyline into waterF (tile-space points). */
export function stampStreamPolyline(world, pts, w = 2.0) {
  for (let cy = 0; cy < FH; cy++)
    for (let cx = 0; cx < FW; cx++) {
      const { d } = polyDist(pts, cx, cy);
      const v = (w - d) / 1.6;
      if (v <= -2) continue;
      const i = cy * FW + cx;
      world.waterF[i] = Math.max(world.waterF[i], v);
    }
}

/** Rebuild dirt-path fields from authored road polylines (after edit/delete). */
export function rebuildPathFields(world) {
  world.pathF.fill(0);
  world.rutF.fill(0);
  for (const r of world.roads || [])
    stampRoadPolyline(world, r.pts, r.w || 1.2, r);
}

/** Rebuild asphalt/sidewalk fields from town street polylines. */
export function rebuildStreetFields(world) {
  world.asphF.fill(0);
  for (const st of world.streets || [])
    stampStreetPolyline(world, st.pts, st.w || st.style?.width || 2.0, st.style || null);
  stampStreetIntersections(world);
}

/** Rebuild water field from ponds + stream + waterBodies. */
export function rebuildWaterFields(world) {
  world.waterF.fill(-3);
  for (const p of world.pondBlobs || []) stampPond(world, p.x, p.y, p.r);
  for (const wb of world.waterBodies || []) {
    if (wb.pts?.length >= 2) stampStreamPolyline(world, wb.pts, wb.width || wb.w || 2.0);
    else if (wb.r != null && wb.x != null) stampPond(world, wb.x, wb.y, wb.r);
  }
  if (world.stream?.pts?.length >= 2)
    stampStreamPolyline(world, world.stream.pts, world.stream.w || 2.0);
}

/** Fence a penRect (wood/stone) with optional gate gap — same rules as buildWorld. */
export function stampPenFences(world, pen) {
  const addFence = (tx, ty, style, orient) => {
    if (world.fences.some((f) => f.tx === tx && f.ty === ty && f.orient === orient && f.style === style)) return;
    const f = { type: 'fence', style, orient, tx, ty, x: tx * TILE, y: ty * TILE };
    world.fences.push(f);
    const x0 = f.x + (orient === 'h' ? 0 : 5), y0 = f.y + (orient === 'h' ? 5 : 0);
    const x1 = f.x + (orient === 'h' ? 16 : 11), y1 = f.y + (orient === 'h' ? 11 : 16);
    f.coll = { x0, y0, x1, y1 };
    world.grid.insert(f, x0, y0, x1, y1);
  };
  const g = pen.gate || {};
  const style = pen.fence || 'wood';
  for (let x = pen.x0; x < pen.x1; x++) {
    if (!(g.side === 'n' && Math.abs(x - g.at) <= 1)) addFence(x, pen.y0, style, 'h');
    if (!(g.side === 's' && Math.abs(x - g.at) <= 1)) addFence(x, pen.y1 - 1, style, 'h');
  }
  for (let y = pen.y0 + 1; y < pen.y1 - 1; y++) {
    if (!(g.side === 'w' && Math.abs(y - g.at) <= 1)) addFence(pen.x0, y, style, 'v');
    if (!(g.side === 'e' && Math.abs(y - g.at) <= 1)) addFence(pen.x1 - 1, y, style, 'v');
  }
  // fill pen dirt
  for (let ty = pen.y0; ty < pen.y1; ty++)
    for (let tx = pen.x0; tx < pen.x1; tx++) {
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) continue;
      const i = ty * MAP_W + tx;
      if (world.ground[i] === GROUND.GRASS || world.ground[i] === GROUND.PATH)
        world.ground[i] = GROUND.PEN;
    }
}

/** Reclassify ground tiles in a tile AABB from fields (and leave farm tiles alone). */
export function reclassifyGroundRegion(world, tx0, ty0, tx1, ty1, chunks) {
  const x0 = Math.max(0, tx0), y0 = Math.max(0, ty0);
  const x1 = Math.min(MAP_W - 1, tx1), y1 = Math.min(MAP_H - 1, ty1);
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const i = ty * MAP_W + tx;
      const g = world.ground[i];
      // preserve gameplay surfaces
      if (g === GROUND.TILLED || g === GROUND.WATERED || g === GROUND.ROWS || g === GROUND.PEN || g === GROUND.PARK || g === GROUND.PLAZA) {
        if (chunks) chunks.markDirtyTile(tx, ty);
        continue;
      }
      const px = tx * TILE + 8, py = ty * TILE + 8;
      if (fieldAt(world.waterF, px, py) > 0.12) {
        world.ground[i] = GROUND.WATER;
        world.solid[i] = 1;
      } else {
        world.solid[i] = 0;
        const av = fieldAt(world.asphF, px, py);
        if (av > 1.0) world.ground[i] = GROUND.ROAD;
        else if (av > 0.34) world.ground[i] = GROUND.WALK;
        else if (fieldAt(world.pathF, px, py) > 0.42) world.ground[i] = GROUND.PATH;
        else world.ground[i] = GROUND.GRASS;
      }
      if (chunks) chunks.markDirtyTile(tx, ty);
    }
}

export function rebuildBuildingSolid(world, building) {
  const spec = building.spec;
  // clear old footprint loosely around previous _b if present
  if (building._solidClear) {
    for (const [x, y] of building._solidClear) {
      if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) world.solid[y * MAP_W + x] = 0;
    }
  }
  const cells = [];
  for (let y = Math.floor(building.y / TILE); y <= Math.floor((building.y + spec.h - 1) / TILE); y++)
    for (let x = Math.floor(building.x / TILE); x <= Math.floor((building.x + spec.w - 1) / TILE); x++)
      if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) {
        world.solid[y * MAP_W + x] = 1;
        cells.push([x, y]);
      }
  building._solidClear = cells;
}

export function rebuildBuildingInteract(world, building) {
  // remove zones that belonged to this building (by id tag)
  world.interactZones = (world.interactZones || []).filter((z) => z.buildingId !== building.id);
  if (building.interact && building.spec?.door) {
    world.interactZones.push({
      kind: building.interact,
      label: building.label || building.name || null,
      buildingId: building.id,
      shopId: building.shopId || null,
      interiorId: building.interiorId || null,
      entryMarker: building.entryMarker || 'entry',
      x: building.x + building.spec.door.x - 14,
      y: building.y + building.spec.door.y - 6,
      w: 28, h: 20,
    });
  }
}

export function deliveryLot(world) {
  const m = (world.editorMarkers || []).find((x) => x.type === 'vehicleDelivery');
  if (m) return { x: m.x, y: m.y, fromMarker: true };
  const named = (world.parkingRects || []).find((r) => r.id === 'dealership' || r.role === 'dealership');
  const lot = named || world.parkingRects?.[1] || world.parkingRects?.[0];
  if (!lot) return { x: 245 * TILE, y: 118 * TILE, fromMarker: false };
  return {
    x: ((lot.x0 + lot.x1) / 2) * TILE,
    y: ((lot.y0 + lot.y1) / 2) * TILE,
    lot,
    fromMarker: false,
  };
}
