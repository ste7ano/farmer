// Farm ownership parcels — data-driven till/build permissions.

import { TILE, MAP_W, MAP_H, ZONE } from './map.js';

/** @typedef {{ id:string, name?:string, kind:'owned'|'expandable'|'nobuild', x:number,y:number,w:number,h:number, unlocked?:boolean, cost?:number, unlockFlag?:string }} FarmParcel */

export function emptyParcels() {
  return [];
}

export function pointInParcel(p, px, py) {
  return px >= p.x && py >= p.y && px < p.x + p.w && py < p.y + p.h;
}

export function parcelAt(parcels, px, py) {
  for (const p of parcels || []) {
    if (pointInParcel(p, px, py)) return p;
  }
  return null;
}

/** True if pixel is inside a rectangular editor special zone of the given kind(s). */
export function inSpecialZone(world, px, py, kinds) {
  const set = Array.isArray(kinds) ? kinds : [kinds];
  for (const z of world.editorZones || []) {
    const kind = z.kind === 'specialZone' ? (z.zoneKind || z.zoneId) : z.kind;
    if (!set.includes(kind)) continue;
    if (z.r != null && !z.w) {
      if (Math.hypot(px - z.x, py - z.y) < (z.r || 10) * TILE) return z;
      continue;
    }
    const zw = z.w || ((z.x1 - z.x0) * TILE) || 0;
    const zh = z.h || ((z.y1 - z.y0) * TILE) || 0;
    const zx = z.x ?? (z.x0 != null ? z.x0 * TILE : 0);
    const zy = z.y ?? (z.y0 != null ? z.y0 * TILE : 0);
    if (zw > 0 && zh > 0 && px >= zx && py >= zy && px < zx + zw && py < zy + zh) return z;
  }
  return null;
}

/** Player may till if inside unlocked owned/expandable parcel, or ZONE.FARM (and not nobuild). */
export function canFarmAt(world, state, tx, ty) {
  const px = tx * TILE + 8, py = ty * TILE + 8;
  if (inSpecialZone(world, px, py, ['restricted', 'nobuild'])) return false;
  const p = parcelAt(world.farmParcels, px, py);
  if (p) {
    if (p.kind === 'nobuild' || p.kind === 'restricted') return false;
    if (p.kind === 'owned') return p.unlocked !== false;
    if (p.kind === 'expandable') {
      if (p.unlocked) return true;
      if (p.unlockFlag && state?.flags?.[p.unlockFlag]) return true;
      return false;
    }
  }
  return world.zone[ty * MAP_W + tx] === ZONE.FARM;
}

export function canBuildAt(world, state, tx, ty) {
  const px = tx * TILE + 8, py = ty * TILE + 8;
  if (inSpecialZone(world, px, py, ['restricted', 'nobuild'])) return false;
  const p = parcelAt(world.farmParcels, px, py);
  if (p && (p.kind === 'nobuild' || p.kind === 'restricted')) return false;
  return canFarmAt(world, state, tx, ty) || world.zone[ty * MAP_W + tx] === ZONE.FARM;
}

export function unlockParcel(world, state, parcelId) {
  const p = (world.farmParcels || []).find((x) => x.id === parcelId);
  if (!p) return false;
  if (p.cost != null && state.money < p.cost) return false;
  if (p.cost) state.money -= p.cost;
  p.unlocked = true;
  if (p.unlockFlag) state.flags[p.unlockFlag] = true;
  // paint ZONE.FARM under parcel
  const tx0 = Math.floor(p.x / TILE), ty0 = Math.floor(p.y / TILE);
  const tx1 = Math.ceil((p.x + p.w) / TILE), ty1 = Math.ceil((p.y + p.h) / TILE);
  for (let ty = ty0; ty < ty1; ty++) {
    for (let tx = tx0; tx < tx1; tx++) {
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) continue;
      world.zone[ty * MAP_W + tx] = ZONE.FARM;
    }
  }
  return true;
}

export function validateParcels(parcels, errors, warnings) {
  const ids = new Set();
  for (const p of parcels || []) {
    if (!p.id) errors.push('Farm parcel missing id');
    else if (ids.has(p.id)) errors.push(`Duplicate farm parcel id "${p.id}"`);
    ids.add(p.id);
    if (p.w <= 0 || p.h <= 0) errors.push(`Parcel ${p.id} has invalid size`);
  }
}
