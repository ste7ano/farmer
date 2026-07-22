// Bitmask auto-tiling — data-driven terrain families with edge/corner treatment.

import { GROUND } from './map.js';

/**
 * 4-bit mask: N=1 E=2 S=4 W=8 — neighbor matches same family.
 * Mask drives which edge/corner treatment to apply.
 */
export const TILE_VAR = {
  CENTER: 15,
  // single edges (missing that neighbor)
  EDGE_N: 14, EDGE_E: 13, EDGE_S: 11, EDGE_W: 7,
  // outer corners (missing two adjacent)
  CORNER_NE: 12, CORNER_SE: 9, CORNER_SW: 3, CORNER_NW: 6,
  // ends / junctions handled via same masks
};

/** Data-driven family defs — soft edge hints (close to base; no dark sticker rims). */
export const TERRAIN_FAMILIES = {
  grass: {
    id: 'grass',
    grounds: [GROUND.GRASS],
    peers: ['path', 'water', 'soil', 'forest', 'road'],
    base: [90, 138, 62],
    edge: [86, 132, 58],
    corner: [82, 126, 54],
    fringe: [100, 144, 68],
  },
  path: {
    id: 'path',
    grounds: [GROUND.PATH],
    peers: ['grass'],
    base: [210, 184, 132],
    edge: [200, 174, 122],
    corner: [192, 166, 116],
    fringe: [218, 194, 148],
  },
  water: {
    id: 'water',
    grounds: [GROUND.WATER],
    peers: ['grass'],
    base: [110, 168, 196],
    edge: [130, 178, 188],
    corner: [140, 182, 180],
    fringe: [150, 186, 170],
  },
  soil: {
    id: 'soil',
    grounds: [GROUND.TILLED, GROUND.WATERED, GROUND.ROWS],
    peers: ['grass'],
    base: [120, 88, 58],
    edge: [112, 82, 54],
    corner: [104, 76, 50],
    fringe: [130, 98, 68],
  },
  forest: {
    id: 'forest',
    grounds: [],
    peers: ['grass'],
    base: [70, 96, 52],
    edge: [66, 90, 48],
    corner: [62, 86, 46],
    fringe: [88, 110, 60],
    zoneHint: 3,
  },
  road: {
    id: 'road',
    grounds: [GROUND.ROAD, GROUND.WALK],
    peers: ['grass', 'path'],
    base: [90, 90, 94],
    edge: [110, 108, 104],
    corner: [100, 98, 96],
    fringe: [150, 148, 142],
  },
};

export function familyForGround(g) {
  for (const f of Object.values(TERRAIN_FAMILIES)) {
    if (f.grounds.includes(g)) return f;
  }
  return TERRAIN_FAMILIES.grass;
}

export function sameFamily(a, b) {
  return familyForGround(a).id === familyForGround(b).id;
}

export function computeTileMask(ground, tx, ty, mapW, mapH, familyId = null) {
  const idx = ty * mapW + tx;
  const g = ground[idx];
  const fam = familyId ? TERRAIN_FAMILIES[familyId] : familyForGround(g);
  const match = (x, y) => {
    if (x < 0 || y < 0 || x >= mapW || y >= mapH) return true;
    const og = ground[y * mapW + x];
    if (fam.grounds.includes(og)) return true;
    if (fam.id === 'road' && (og === GROUND.ROAD || og === GROUND.WALK || og === GROUND.PARK)) return true;
    return false;
  };
  let m = 0;
  if (match(tx, ty - 1)) m |= 1;
  if (match(tx + 1, ty)) m |= 2;
  if (match(tx, ty + 1)) m |= 4;
  if (match(tx - 1, ty)) m |= 8;
  return m;
}

/**
 * Classify mask into edge/corner/center for rendering.
 * Returns { kind:'center'|'edge'|'corner'|'fringe', missingN/E/S/W, fam }
 */
export function classifyMask(mask, groundValue) {
  const fam = familyForGround(groundValue);
  const missN = !(mask & 1), missE = !(mask & 2), missS = !(mask & 4), missW = !(mask & 8);
  const miss = (missN ? 1 : 0) + (missE ? 1 : 0) + (missS ? 1 : 0) + (missW ? 1 : 0);
  if (miss === 0) return { kind: 'center', fam, missN, missE, missS, missW };
  if (miss >= 2 && ((missN && missE) || (missE && missS) || (missS && missW) || (missW && missN))) {
    return { kind: 'corner', fam, missN, missE, missS, missW };
  }
  if (miss >= 1) return { kind: 'edge', fam, missN, missE, missS, missW };
  return { kind: 'center', fam, missN, missE, missS, missW };
}

/** Blend factor 0..1 for a pixel inside a tile based on mask classification. */
export function autotileBlend(mask, fx, fy, groundValue) {
  const c = classifyMask(mask, groundValue);
  if (c.kind === 'center') return { t: 0, col: c.fam.base, kind: 'center' };
  // thinner rims than before (was ~0.28 of the tile)
  let rim = 0;
  if (c.missN) rim = Math.max(rim, Math.max(0, 1 - fy / 0.14));
  if (c.missS) rim = Math.max(rim, Math.max(0, (fy - 0.86) / 0.14));
  if (c.missW) rim = Math.max(rim, Math.max(0, 1 - fx / 0.14));
  if (c.missE) rim = Math.max(rim, Math.max(0, (fx - 0.86) / 0.14));
  if (c.kind === 'corner') {
    if (c.missN && c.missE) rim = Math.max(rim, Math.max(0, 1 - Math.hypot(1 - fx, fy) / 0.28));
    if (c.missN && c.missW) rim = Math.max(rim, Math.max(0, 1 - Math.hypot(fx, fy) / 0.28));
    if (c.missS && c.missE) rim = Math.max(rim, Math.max(0, 1 - Math.hypot(1 - fx, 1 - fy) / 0.28));
    if (c.missS && c.missW) rim = Math.max(rim, Math.max(0, 1 - Math.hypot(fx, 1 - fy) / 0.28));
  }
  const col = c.kind === 'corner' ? c.fam.corner : rim > 0.55 ? c.fam.edge : c.fam.fringe;
  return { t: Math.min(1, rim * 0.65), col, kind: c.kind };
}

export function ensureTileMask(world) {
  const n = world.ground.length;
  if (!world.tileMask || world.tileMask.length !== n) {
    world.tileMask = new Uint8Array(n);
  }
  return world.tileMask;
}

export function refreshTileMaskRegion(world, tx0, ty0, tx1, ty1, mapW, mapH) {
  const mask = ensureTileMask(world);
  const x0 = Math.max(0, tx0 - 1), y0 = Math.max(0, ty0 - 1);
  const x1 = Math.min(mapW - 1, tx1 + 1), y1 = Math.min(mapH - 1, ty1 + 1);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      mask[ty * mapW + tx] = computeTileMask(world.ground, tx, ty, mapW, mapH);
    }
  }
}

export function refreshTileMaskAll(world, mapW, mapH) {
  ensureTileMask(world);
  refreshTileMaskRegion(world, 0, 0, mapW - 1, mapH - 1, mapW, mapH);
}

export function paintWithAutotile(world, tx, ty, groundValue, mapW, mapH) {
  const idx = ty * mapW + tx;
  world.ground[idx] = groundValue;
  refreshTileMaskRegion(world, tx, ty, tx, ty, mapW, mapH);
}
