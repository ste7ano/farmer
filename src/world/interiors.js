// Authored interiors — small maps linked from exterior doors via data, not hardcoded IDs.

import { TILE, SpatialGrid } from './map.js';

export const INT_FLOOR = {
  WOOD: 0, STONE: 1, RUG: 2, TILE: 3, DIRT: 4,
};

function u8ToB64(u8) {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < u8.length; i += step)
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + step, u8.length)));
  return btoa(s);
}
function b64ToU8(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
function rleU8(u8) {
  const out = [];
  let i = 0;
  while (i < u8.length) {
    const v = u8[i];
    let n = 1;
    while (i + n < u8.length && u8[i + n] === v && n < 65535) n++;
    out.push(v, n & 255, n >> 8);
    i += n;
  }
  return u8ToB64(Uint8Array.from(out));
}
function unrleU8(b64, len) {
  const src = b64ToU8(b64);
  const out = new Uint8Array(len);
  let oi = 0;
  for (let i = 0; i < src.length; ) {
    const v = src[i++], n = src[i++] | (src[i++] << 8);
    out.fill(v, oi, oi + n);
    oi += n;
  }
  return out;
}

/** Create a blank interior document. */
export function createInteriorDoc(id, name, w = 22, h = 16) {
  const ground = new Uint8Array(w * h);
  const solid = new Uint8Array(w * h);
  ground.fill(INT_FLOOR.WOOD);
  for (let x = 0; x < w; x++) { solid[x] = 1; solid[(h - 1) * w + x] = 1; }
  for (let y = 0; y < h; y++) { solid[y * w] = 1; solid[y * w + (w - 1)] = 1; }
  const dx = (w / 2) | 0;
  solid[(h - 1) * w + dx] = 0;
  solid[(h - 1) * w + dx - 1] = 0;
  return {
    id,
    name: name || id,
    w, h,
    ground: rleU8(ground),
    solid: rleU8(solid),
    props: [],
    markers: [
      { id: 'entry', type: 'spawn', x: dx * TILE + 8, y: (h - 3) * TILE + 8 },
      {
        id: 'exit', type: 'door',
        x: dx * TILE + 8, y: (h - 1) * TILE + 4,
        destMap: 'exterior', destMarker: null, facing: 2,
      },
      // Default bed interact — data-driven, not hardcoded per building key
      { id: 'bed', type: 'interact', interact: 'sleep', label: 'Bed', x: 6 * TILE + 8, y: 4 * TILE + 8 },
    ],
    npcSpawns: [],
  };
}

export function decodeInterior(doc) {
  const w = doc.w || 22, h = doc.h || 16;
  return {
    id: doc.id,
    name: doc.name || doc.id,
    w, h,
    ground: typeof doc.ground === 'string' ? unrleU8(doc.ground, w * h) : new Uint8Array(doc.ground),
    solid: typeof doc.solid === 'string' ? unrleU8(doc.solid, w * h) : new Uint8Array(doc.solid),
    props: structuredClone(doc.props || []),
    markers: structuredClone(doc.markers || []),
    npcSpawns: structuredClone(doc.npcSpawns || []),
  };
}

export function encodeInterior(live) {
  return {
    id: live.id,
    name: live.name,
    w: live.w, h: live.h,
    ground: rleU8(live.ground instanceof Uint8Array ? live.ground : Uint8Array.from(live.ground)),
    solid: rleU8(live.solid instanceof Uint8Array ? live.solid : Uint8Array.from(live.solid)),
    props: structuredClone(live.props || []),
    markers: structuredClone(live.markers || []),
    npcSpawns: structuredClone(live.npcSpawns || []),
  };
}

/** Build a lightweight interior world for collision / rendering / editing. */
export function instantiateInterior(doc, propLib) {
  const live = decodeInterior(doc);
  const world = {
    ...live,
    isInterior: true,
    trees: [], buildings: [], fences: [],
    interactZones: [],
    props: [],
    grid: new SpatialGrid(32),
    editorMarkers: live.markers,
  };
  for (const rec of live.props || []) {
    const variants = propLib?.[rec.kind];
    if (!variants?.length) {
      world.props.push({
        type: 'prop', kind: rec.kind || 'missing', id: rec.id,
        x: rec.x, y: rec.y, vi: rec.vi || 0,
        missing: true, missingDef: rec.kind,
        spec: { w: 16, h: 16, canvas: null },
      });
      continue;
    }
    const vi = Math.max(0, Math.min(variants.length - 1, rec.vi | 0));
    const spec = variants[vi];
    const pr = { type: 'prop', kind: rec.kind, id: rec.id, vi, spec, x: rec.x, y: rec.y };
    if (spec.collR) pr.coll = { r: spec.collR };
    world.props.push(pr);
    world.grid.insert(pr, pr.x - spec.w / 2, pr.y - spec.h / 2, pr.x + spec.w / 2, pr.y + spec.h / 2);
  }
  for (const m of live.markers || []) {
    if (m.type === 'door') {
      world.interactZones.push({
        kind: 'exit',
        markerId: m.id,
        destMap: m.destMap || 'exterior',
        destMarker: m.destMarker,
        facing: m.facing ?? 2,
        x: m.x - 10, y: m.y - 8, w: 20, h: 18,
        label: 'Exit',
      });
    }
  }
  return world;
}

export function findMarker(markers, id) {
  return (markers || []).find((m) => m.id === id);
}

export function validateInteriors(doc, errors, warnings) {
  const interiors = doc.interiors || {};
  const markerIds = new Set();
  for (const m of doc.markers || []) {
    if (m.id) {
      if (markerIds.has(m.id)) errors.push(`Duplicate exterior marker id "${m.id}"`);
      markerIds.add(m.id);
    }
  }
  for (const b of doc.buildings || []) {
    if (b.interact === 'enter' || b.interiorId) {
      const iid = b.interiorId;
      if (!iid) {
        errors.push(`Building ${b.key || b.id} has enter interact but no interiorId`);
        continue;
      }
      const interior = interiors[iid];
      if (!interior) {
        errors.push(`Building ${b.key || b.id} references missing interior "${iid}"`);
        continue;
      }
      const entryId = b.entryMarker || 'entry';
      const markers = interior.markers || [];
      if (!markers.some((m) => m.id === entryId)) {
        errors.push(`${b.key || b.id} door references missing destination marker ${entryId} in interior ${iid}`);
      }
      const exit = markers.find((m) => m.type === 'door');
      if (exit) {
        if (!exit.destMarker) warnings.push(`Interior ${iid} exit door missing destMarker (return path)`);
        else if (!markerIds.has(exit.destMarker) && exit.destMap === 'exterior') {
          errors.push(`Interior ${iid} exit references missing exterior marker "${exit.destMarker}"`);
        }
      } else {
        warnings.push(`Interior ${iid} has no exit door`);
      }
    }
  }
  for (const [iid, interior] of Object.entries(interiors)) {
    const ids = new Set();
    for (const m of interior.markers || []) {
      if (!m.id) { errors.push(`Interior ${iid} has marker without id`); continue; }
      if (ids.has(m.id)) errors.push(`Interior ${iid} duplicate marker id "${m.id}"`);
      ids.add(m.id);
      if (m.type === 'door') {
        if (!m.destMap) errors.push(`Interior ${iid} door ${m.id} missing destination map`);
        if (m.destMap && m.destMap !== 'exterior' && !interiors[m.destMap]) {
          errors.push(`Interior ${iid} door ${m.id} references missing destination map "${m.destMap}"`);
        }
      }
    }
  }
}

/** Link a building to a new or existing interior + exterior return marker. */
export function linkBuildingInterior(world, building, interiors, opts = {}) {
  const iid = opts.interiorId || `${building.key || building.id}_int`;
  if (!interiors[iid]) {
    interiors[iid] = createInteriorDoc(iid, opts.name || `${building.key || 'Building'} Interior`);
  }
  const returnId = opts.returnMarkerId || `${iid}_door`;
  const doorX = building.x + (building.spec?.door?.x ?? building.spec.w / 2);
  const doorY = building.y + (building.spec?.door?.y ?? building.spec.h);
  world.editorMarkers = world.editorMarkers || [];
  let m = world.editorMarkers.find((x) => x.id === returnId);
  if (!m) {
    m = { type: 'doorReturn', id: returnId, x: doorX, y: doorY + 12 };
    world.editorMarkers.push(m);
  } else {
    m.x = doorX; m.y = doorY + 12;
  }
  const exit = (interiors[iid].markers || []).find((x) => x.type === 'door');
  if (exit) {
    exit.destMap = 'exterior';
    exit.destMarker = returnId;
  }
  building.interiorId = iid;
  building.entryMarker = 'entry';
  building.interact = 'enter';
  building.returnMarkerId = returnId;
  return iid;
}
