// World document format — the single source of truth for map authoring.
// Gameplay loads this; the Map Editor mutates and saves it.

import { TILE, MAP_W, MAP_H, WORLD_W, WORLD_H, GROUND, ZONE, SpatialGrid, fieldAt } from './map.js';
import { Rng, hash2, fbm2 } from '../core/rng.js';
import { validateInteriors, encodeInterior } from './interiors.js';
import { ensureTrafficGraph, graphFromLoops, validateTrafficGraph } from './traffic.js';
import { refreshTileMaskAll } from './autotile.js';
import { validateParcels } from './parcels.js';

export const WORLD_DOC_VERSION = 2;
export const WORLD_STORAGE_KEY = 'aldervale.world.official';
export const WORLD_BACKUP_PREFIX = 'aldervale.world.backup.';
export const WORLD_BACKUP_COUNT = 3;

const FW = MAP_W + 1, FH = MAP_H + 1;

// -------------------------------------------------------------- binary helpers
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
function f32ToB64(f32) { return u8ToB64(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength)); }
function b64ToF32(b64) {
  const u8 = b64ToU8(b64);
  return new Float32Array(u8.buffer, u8.byteOffset, u8.byteLength >> 2);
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

function polyDist(pts, x, y) {
  let best = Infinity, bestT = 0, acc = 0, total = 0;
  for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1e-6;
    let t = ((x - x0) * dx + (y - y0) * dy) / (len * len);
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (x0 + dx * t), y - (y0 + dy * t));
    if (d < best) { best = d; bestT = (acc + t * len) / (total || 1); }
    acc += len;
  }
  return { d: best, t: bestT };
}
function offsetPolyline(pts, off) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1e-6;
    out.push([pts[i][0] - dy / len * off, pts[i][1] + dx / len * off]);
  }
  return out;
}
function makeField() { return new Float32Array(FW * FH); }

// -------------------------------------------------------------- capture
export function captureWorldDocument(world, meta = {}) {
  const buildings = world.buildings.map((b, i) => ({
    id: b.id ?? `b${i}`,
    key: b.key,
    x: b.x, y: b.y,
    interact: b.interact || null,
    label: b.label || null,
    shopId: b.shopId || null,
    interiorId: b.interiorId || null,
    entryMarker: b.entryMarker || null,
    returnMarkerId: b.returnMarkerId || null,
    ownerNpcId: b.ownerNpcId || null,
    name: b.name || null,
    facing: b.facing ?? null,
  }));
  const trees = world.trees.map((t) => ({
    id: t.id,
    species: t.species,
    vi: t.vi,
    x: t.x, y: t.y,
    mirror: !!t.mirror,
    hp: t.hp,
  }));
  const props = world.props.filter((p) => !p.removed).map((p, i) => {
    const base = {
      id: p.id ?? (p.depId != null ? `dep${p.depId}` : p.gatherId != null ? `g${p.gatherId}` : `p${i}`),
      kind: p.kind,
      vi: p.vi ?? 0,
      x: p.x, y: p.y,
    };
    if (p.mineable) {
      base.mineable = true;
      base.depId = p.depId;
      base.hp = p.hp;
      base.maxHp = p.maxHp;
      base.yield = p.yield;
      base.sizeKey = p.stages ? (p.maxHp >= 6 ? 'depositL' : p.maxHp >= 4 ? 'depositM' : 'depositS') : 'depositM';
    }
    if (p.gather) base.gather = { ...p.gather, gatherId: p.gatherId };
    if (p.inWater) base.inWater = true;
    if (p.noColl) base.noColl = true;
    return base;
  });
  const fences = world.fences.map((f) => ({
    style: f.style, orient: f.orient, tx: f.tx, ty: f.ty,
  }));

  return {
    version: WORLD_DOC_VERSION,
    meta: {
      name: meta.name || 'Official Starting Map',
      seed: meta.seed ?? 20260719,
      mapW: MAP_W, mapH: MAP_H, tile: TILE,
      playerSpawn: (() => {
        if (meta.playerSpawn != null) return meta.playerSpawn;
        const m = (world.editorMarkers || []).find((x) => x.type === 'playerSpawn');
        return m ? [m.x, m.y] : null;
      })(),
      savedAt: Date.now(),
    },
    roads: structuredClone(world.roads || []),
    streets: structuredClone(world.streets || []),
    water: {
      ponds: structuredClone(world.pondBlobs || []),
      stream: structuredClone(world.stream || null),
    },
    parkingRects: structuredClone(world.parkingRects || []),
    plazaRects: structuredClone(world.plazaRects || []),
    crosswalks: structuredClone(world.crosswalks || []),
    trafficLoops: structuredClone(world.trafficLoops || []),
    trafficGraph: structuredClone(ensureTrafficGraph(world)),
    walkLoops: structuredClone(world.walkLoops || []),
    penRects: structuredClone(world.penRects || []),
    homes: structuredClone(world.homes || {}),
    fieldRects: structuredClone(world.fieldRects || []),
    plotRects: structuredClone(world.plotRects || []),
    farmParcels: structuredClone(world.farmParcels || []),
    wildSpawns: structuredClone(world.wildSpawns || []),
    npcSpawns: structuredClone(world.npcSpawns || []),
    npcPopZones: structuredClone(world.npcPopZones || []),
    displayCars: (world.displayCars || []).map((c) => ({
      model: c.model, color: c.color, x: c.x, y: c.y, ang: c.ang || 0,
    })),
    interiors: (() => {
      const out = {};
      const src = world.interiors || world.sourceDoc?.interiors || {};
      for (const [id, doc] of Object.entries(src)) {
        out[id] = doc.ground instanceof Uint8Array ? encodeInterior(doc) : structuredClone(doc);
      }
      return out;
    })(),
    buildings, trees, props, fences,
    ground: rleU8(world.ground),
    zone: rleU8(world.zone),
    solid: rleU8(world.solid),
    tileMask: world.tileMask ? rleU8(world.tileMask) : null,
    pathF: f32ToB64(world.pathF),
    waterF: f32ToB64(world.waterF),
    rutF: f32ToB64(world.rutF),
    floorF: f32ToB64(world.floorF),
    asphF: f32ToB64(world.asphF),
    markers: structuredClone(world.editorMarkers || []),
    editorZones: structuredClone(world.editorZones || []),
    roadStyles: structuredClone(world.roadStyles || []),
    waterBodies: structuredClone(world.waterBodies || []),
  };
}

// -------------------------------------------------------------- instantiate
export function migrateWorldDocument(doc) {
  if (!doc) return doc;
  if (doc.version === WORLD_DOC_VERSION) {
    if (!doc.trafficGraph) doc.trafficGraph = graphFromLoops(doc.trafficLoops || []);
    if (!doc.interiors) doc.interiors = {};
    if (!doc.farmParcels) doc.farmParcels = [];
    if (!doc.npcPopZones) doc.npcPopZones = [];
    if (!doc.waterBodies) doc.waterBodies = [];
    if (!doc.roadStyles) doc.roadStyles = [];
    return doc;
  }
  if (doc.version === 1) {
    doc.version = 2;
    doc.trafficGraph = graphFromLoops(doc.trafficLoops || []);
    doc.interiors = doc.interiors || {};
    doc.farmParcels = doc.farmParcels || [];
    doc.npcPopZones = doc.npcPopZones || [];
    doc.waterBodies = doc.waterBodies || [];
    doc.roadStyles = doc.roadStyles || [];
    // enrich buildings with null interior fields
    for (const b of doc.buildings || []) {
      b.interiorId = b.interiorId || null;
      b.entryMarker = b.entryMarker || null;
      b.returnMarkerId = b.returnMarkerId || null;
    }
    return doc;
  }
  return doc;
}

export function instantiateWorld(doc, treeLib, propLib, buildingLib) {
  doc = migrateWorldDocument(structuredClone(doc));
  if (!doc || doc.version !== WORLD_DOC_VERSION) throw new Error('Unsupported world document');
  const world = {
    pathF: b64ToF32(doc.pathF),
    waterF: b64ToF32(doc.waterF),
    rutF: b64ToF32(doc.rutF),
    floorF: b64ToF32(doc.floorF),
    asphF: b64ToF32(doc.asphF),
    ground: unrleU8(doc.ground, MAP_W * MAP_H),
    zone: unrleU8(doc.zone, MAP_W * MAP_H),
    solid: unrleU8(doc.solid, MAP_W * MAP_H),
    tileMask: doc.tileMask ? unrleU8(doc.tileMask, MAP_W * MAP_H) : new Uint8Array(MAP_W * MAP_H),
    trees: [], props: [], buildings: [], fences: [], interactZones: [],
    penRects: structuredClone(doc.penRects || []),
    fieldRects: structuredClone(doc.fieldRects || []),
    plotRects: structuredClone(doc.plotRects || []),
    farmParcels: structuredClone(doc.farmParcels || []),
    roads: structuredClone(doc.roads || []),
    streets: structuredClone(doc.streets || []),
    roadStyles: structuredClone(doc.roadStyles || []),
    parkingRects: structuredClone(doc.parkingRects || []),
    plazaRects: structuredClone(doc.plazaRects || []),
    crosswalks: structuredClone(doc.crosswalks || []),
    trafficLoops: structuredClone(doc.trafficLoops || []),
    trafficGraph: structuredClone(doc.trafficGraph || graphFromLoops(doc.trafficLoops || [])),
    walkLoops: structuredClone(doc.walkLoops || []),
    wildSpawns: structuredClone(doc.wildSpawns || []),
    npcSpawns: structuredClone(doc.npcSpawns || []),
    npcPopZones: structuredClone(doc.npcPopZones || []),
    pondBlobs: structuredClone(doc.water?.ponds || []),
    stream: structuredClone(doc.water?.stream || null),
    waterBodies: structuredClone(doc.waterBodies || []),
    homes: structuredClone(doc.homes || {}),
    displayCars: structuredClone(doc.displayCars || []),
    editorMarkers: structuredClone(doc.markers || []),
    editorZones: structuredClone(doc.editorZones || []),
    interiors: structuredClone(doc.interiors || {}),
    grid: new SpatialGrid(64),
    occupied: [],
    sourceDoc: doc,
    _missingDefs: [],
    _missingObjects: [],
  };

  const occupy = (x, y, r) => world.occupied.push({ x, y, r });

  for (const rec of doc.buildings || []) {
    const spec = rec.key.startsWith('house')
      ? buildingLib.houses[+rec.key.slice(5)]
      : buildingLib[rec.key];
    if (!spec) {
      console.warn('[world] Missing building definition:', rec.key);
      world._missingDefs.push(`building:${rec.key}`);
      const ghost = {
        type: 'building', id: rec.id, key: rec.key,
        x: rec.x, y: rec.y, missing: true, missingDef: rec.key,
        interact: rec.interact, interiorId: rec.interiorId,
        spec: { w: 48, h: 48, door: { x: 24, y: 48 }, canvas: null },
      };
      world.buildings.push(ghost);
      world._missingObjects.push(ghost);
      world.grid.insert(ghost, ghost.x, ghost.y, ghost.x + 48, ghost.y + 48);
      continue;
    }
    const b = {
      type: 'building', id: rec.id, key: rec.key, spec,
      x: rec.x, y: rec.y,
      interact: rec.interact || undefined,
      label: rec.label || undefined,
      shopId: rec.shopId || ({ shop: 'general', seedshop: 'farm_supply', grocery: 'grocery' }[rec.key]) || undefined,
      interiorId: rec.interiorId || undefined,
      entryMarker: rec.entryMarker || 'entry',
      returnMarkerId: rec.returnMarkerId || undefined,
      ownerNpcId: rec.ownerNpcId || undefined,
      name: rec.name || undefined,
      facing: rec.facing ?? undefined,
    };
    world.buildings.push(b);
    world.grid.insert(b, b.x, b.y, b.x + spec.w, b.y + spec.h);
    occupy(b.x + spec.w / 2, b.y + spec.h / 2, Math.max(spec.w, spec.h) / 2 + 20);
    if (rec.interact) {
      world.interactZones.push({
        kind: rec.interact, label: rec.label, buildingId: rec.id,
        shopId: b.shopId || null,
        interiorId: b.interiorId || null,
        entryMarker: b.entryMarker || 'entry',
        x: b.x + spec.door.x - 14, y: b.y + spec.door.y - 6, w: 28, h: 20,
      });
    }
  }

  let maxTreeId = 0;
  for (const rec of doc.trees || []) {
    const variants = treeLib[rec.species];
    if (!variants) {
      console.warn('[world] Missing tree definition:', rec.species);
      world._missingDefs.push(`tree:${rec.species}`);
      const ghost = {
        type: 'tree', id: rec.id, species: rec.species, vi: rec.vi | 0,
        x: rec.x, y: rec.y, missing: true, missingDef: rec.species,
        mirror: !!rec.mirror, collR: 6, hp: 1,
        spec: { w: 24, h: 32, canvas: null, size: 24, collR: 6 },
      };
      world.trees.push(ghost);
      world._missingObjects.push(ghost);
      world.grid.insert(ghost, ghost.x - 12, ghost.y - 16, ghost.x + 12, ghost.y + 16);
      continue;
    }
    const vi = Math.max(0, Math.min(variants.length - 1, rec.vi | 0));
    const spec = variants[vi];
    const t = {
      type: 'tree', id: rec.id, species: rec.species, vi, spec,
      x: rec.x, y: rec.y, mirror: !!rec.mirror,
      collR: spec.collR, hp: rec.hp ?? Math.max(2, Math.round(spec.size / 14)),
    };
    maxTreeId = Math.max(maxTreeId, (rec.id | 0) + 1);
    world.trees.push(t);
    world.grid.insert(t, t.x - spec.w / 2, t.y - spec.h / 2, t.x + spec.w / 2, t.y + spec.h / 2);
    occupy(t.x, t.y, spec.w * 0.35);
  }
  world._nextTreeId = maxTreeId;

  let maxGather = 0, maxDep = 0;
  for (const rec of doc.props || []) {
    let pr;
    if (rec.mineable || rec.kind === 'deposit') {
      const sizeKey = rec.sizeKey || 'depositM';
      const variants = propLib[sizeKey];
      if (!variants) {
        world._missingDefs.push(`prop:${sizeKey}`);
        pr = {
          type: 'prop', kind: sizeKey, id: rec.id, x: rec.x, y: rec.y,
          missing: true, missingDef: sizeKey, mineable: true,
          spec: { w: 16, h: 16, canvas: null },
        };
        world.props.push(pr);
        world._missingObjects.push(pr);
        world.grid.insert(pr, pr.x - 8, pr.y - 8, pr.x + 8, pr.y + 8);
        continue;
      }
      const vi = Math.max(0, Math.min(variants.length - 1, rec.vi | 0));
      const stages = variants[vi];
      const hp = rec.hp ?? rec.maxHp ?? 4;
      const stage = Math.min(stages.length - 1, Math.max(0, (rec.maxHp || hp) - hp));
      const spec = stages[stage] || stages[0];
      pr = {
        type: 'prop', kind: 'deposit', id: rec.id, stages, vi, spec,
        x: rec.x, y: rec.y, mineable: true,
        depId: rec.depId ?? maxDep++,
        hp, maxHp: rec.maxHp ?? hp, yield: rec.yield ?? 4,
      };
      maxDep = Math.max(maxDep, (pr.depId | 0) + 1);
      pr.coll = { r: spec.collR };
    } else {
      const variants = propLib[rec.kind];
      if (!variants || !variants.length) {
        world._missingDefs.push(`prop:${rec.kind}`);
        pr = {
          type: 'prop', kind: rec.kind || 'missing', id: rec.id,
          x: rec.x, y: rec.y, vi: rec.vi || 0,
          missing: true, missingDef: rec.kind,
          spec: { w: 16, h: 16, canvas: null },
        };
        world.props.push(pr);
        world._missingObjects.push(pr);
        world.grid.insert(pr, pr.x - 8, pr.y - 8, pr.x + 8, pr.y + 8);
        continue;
      }
      const vi = Math.max(0, Math.min(variants.length - 1, rec.vi | 0));
      const spec = variants[vi];
      pr = {
        type: 'prop', kind: rec.kind, id: rec.id, vi, spec,
        x: rec.x, y: rec.y,
        noColl: !!rec.noColl, inWater: !!rec.inWater,
      };
      if (rec.gather) {
        pr.gather = { item: rec.gather.item, n: rec.gather.n };
        pr.gatherId = rec.gather.gatherId ?? maxGather++;
        maxGather = Math.max(maxGather, (pr.gatherId | 0) + 1);
      }
      if (spec.collR) pr.coll = { r: spec.collR };
      else if (spec.collW) pr.coll = {
        x0: pr.x - spec.collW / 2, y0: pr.y - spec.collH / 2,
        x1: pr.x + spec.collW / 2, y1: pr.y + spec.collH / 2,
      };
    }
    world.props.push(pr);
    world.grid.insert(pr, pr.x - pr.spec.w / 2, pr.y - pr.spec.h / 2, pr.x + pr.spec.w / 2, pr.y + pr.spec.h / 2);
    if (pr.coll && !pr.noColl) occupy(pr.x, pr.y, Math.max(pr.spec.w, pr.spec.h) * 0.45);
  }
  world._nextGatherId = maxGather;
  world._nextDepId = maxDep;

  for (const rec of doc.fences || []) {
    const f = {
      type: 'fence', style: rec.style, orient: rec.orient,
      tx: rec.tx, ty: rec.ty, x: rec.tx * TILE, y: rec.ty * TILE,
    };
    const x0 = f.x + (f.orient === 'h' ? 0 : 5), y0 = f.y + (f.orient === 'h' ? 5 : 0);
    const x1 = f.x + (f.orient === 'h' ? 16 : 11), y1 = f.y + (f.orient === 'h' ? 11 : 16);
    f.coll = { x0, y0, x1, y1 };
    world.fences.push(f);
    world.grid.insert(f, x0, y0, x1, y1);
  }

  if (!doc.tileMask) refreshTileMaskAll(world, MAP_W, MAP_H);

  world.addPropFn = (kind, x, y, opts = {}) => {
    const variants = propLib[kind];
    const vi = Math.floor(hash2(Math.round(x), Math.round(y), 31) * variants.length);
    const spec = variants[vi];
    const pr = { type: 'prop', kind, vi, spec, x, y, ...opts };
    world.props.push(pr);
    world.grid.insert(pr, x - spec.w / 2, y - spec.h / 2, x + spec.w / 2, y + spec.h / 2);
    return pr;
  };

  return world;
}

/** Empty meadow world shell — used by New Map (no hardcoded bake). */
export function createEmptyWorld() {
  const world = {
    pathF: makeField(), waterF: makeField(), rutF: makeField(), floorF: makeField(),
    asphF: makeField(),
    ground: new Uint8Array(MAP_W * MAP_H),
    zone: new Uint8Array(MAP_W * MAP_H),
    solid: new Uint8Array(MAP_W * MAP_H),
    tileMask: new Uint8Array(MAP_W * MAP_H),
    trees: [], props: [], buildings: [], fences: [], interactZones: [],
    penRects: [], fieldRects: [], plotRects: [], farmParcels: [],
    roads: [], streets: [], parkingRects: [], plazaRects: [], crosswalks: [],
    trafficLoops: [], trafficGraph: emptyTrafficGraphSafe(), walkLoops: [],
    wildSpawns: [], npcSpawns: [], npcPopZones: [],
    homes: {}, pondBlobs: [], stream: null, waterBodies: [], displayCars: [],
    editorMarkers: [], editorZones: [], interiors: {},
    roadStyles: [],
    grid: new SpatialGrid(64), occupied: [],
    _nextTreeId: 1, _nextDepId: 1, _nextGatherId: 1,
    _missingDefs: [], _missingObjects: [],
  };
  world.ground.fill(GROUND.GRASS);
  world.zone.fill(ZONE.MEADOW);
  world.solid.fill(0);
  world.waterF.fill(-3);
  return world;
}

function emptyTrafficGraphSafe() {
  try { return graphFromLoops([]); } catch (_) { return { nodes: [], edges: [], spawns: [], despawns: [] }; }
}

// -------------------------------------------------------------- persistence
export function saveWorldDocument(doc, { backup = true } = {}) {
  const json = JSON.stringify(doc);
  if (backup) {
    try {
      for (let i = WORLD_BACKUP_COUNT - 1; i >= 1; i--) {
        const prev = localStorage.getItem(WORLD_BACKUP_PREFIX + (i - 1));
        if (prev) localStorage.setItem(WORLD_BACKUP_PREFIX + i, prev);
      }
      const cur = localStorage.getItem(WORLD_STORAGE_KEY);
      if (cur) localStorage.setItem(WORLD_BACKUP_PREFIX + '0', cur);
    } catch (_) { /* quota */ }
  }
  localStorage.setItem(WORLD_STORAGE_KEY, json);
  return json.length;
}

export function loadWorldDocument() {
  try {
    const raw = localStorage.getItem(WORLD_STORAGE_KEY);
    if (!raw) return null;
    let doc = JSON.parse(raw);
    doc = migrateWorldDocument(doc);
    if (doc.version !== WORLD_DOC_VERSION) return null;
    return doc;
  } catch (_) { return null; }
}

export function loadWorldBackup(index = 0) {
  try {
    const raw = localStorage.getItem(WORLD_BACKUP_PREFIX + index);
    if (!raw) return null;
    return migrateWorldDocument(JSON.parse(raw));
  } catch (_) { return null; }
}

export function listWorldBackups() {
  const out = [];
  for (let i = 0; i < WORLD_BACKUP_COUNT; i++) {
    try {
      const raw = localStorage.getItem(WORLD_BACKUP_PREFIX + i);
      if (!raw) continue;
      const doc = JSON.parse(raw);
      out.push({ index: i, name: doc.meta?.name, savedAt: doc.meta?.savedAt, bytes: raw.length });
    } catch (_) { /* skip */ }
  }
  return out;
}

export function clearWorldDocument() {
  localStorage.removeItem(WORLD_STORAGE_KEY);
}

export function validateWorldDocument(doc, art = null) {
  const errors = [], warnings = [];
  if (!doc) { errors.push('No world document'); return { ok: false, errors, warnings }; }
  doc = migrateWorldDocument(structuredClone(doc));
  if (doc.version !== WORLD_DOC_VERSION) errors.push(`Bad version ${doc.version}`);
  const spawn = doc.meta?.playerSpawn;
  const hasMarker = (doc.markers || []).some((m) => m.type === 'playerSpawn');
  const hasSpawnCoords = Array.isArray(spawn) && spawn.length >= 2 && spawn[0] != null && spawn[1] != null;
  if (!hasMarker && !hasSpawnCoords) errors.push('Missing player spawn');
  else if (!hasMarker) warnings.push('No playerSpawn marker (meta-only spawn)');
  if (!(doc.buildings || []).some((b) => b.key === 'farmhouse')) warnings.push('No farmhouse');
  if (!(doc.buildings || []).some((b) => b.interact === 'dealer')) warnings.push('No dealership interact');
  if (!(doc.trafficLoops || []).length && !(doc.trafficGraph?.nodes || []).length) warnings.push('No traffic routes');
  if (!(doc.walkLoops || []).length) warnings.push('No NPC walk loops');
  for (const t of doc.trees || []) {
    if (!t.species) errors.push(`Tree ${t.id} missing species`);
    if (t.x < 0 || t.y < 0 || t.x > WORLD_W || t.y > WORLD_H) errors.push(`Tree ${t.id} out of bounds`);
    if (art?.trees && t.species && !art.trees[t.species]) {
      errors.push(`Missing definition tree:${t.species} (object ${t.id} at ${Math.round(t.x)},${Math.round(t.y)})`);
    }
  }
  for (const b of doc.buildings || []) {
    if (!b.key) errors.push('Building missing key/definition');
    if (b.x < 0 || b.y < 0 || b.x > WORLD_W || b.y > WORLD_H) errors.push(`Building ${b.key} out of bounds`);
    if (b.interact === 'shop' && !b.shopId) warnings.push(`Shop building ${b.key || b.id} missing shopId`);
    if (art?.buildings && b.key) {
      const ok = b.key.startsWith('house')
        ? art.buildings.houses?.[+b.key.slice(5)]
        : art.buildings[b.key];
      if (!ok) errors.push(`Missing definition building:${b.key} (object ${b.id} at ${Math.round(b.x)},${Math.round(b.y)})`);
    }
  }
  for (const p of doc.props || []) {
    if (!p.kind && !p.mineable) warnings.push('Prop missing kind');
    if (art?.props && p.kind && !p.mineable && !art.props[p.kind]) {
      errors.push(`Missing definition prop:${p.kind} (object ${p.id} at ${Math.round(p.x)},${Math.round(p.y)})`);
    }
  }
  for (const loop of doc.trafficLoops || []) {
    if (!loop.pts || loop.pts.length < 2) errors.push('Traffic loop has < 2 points');
  }
  for (const loop of doc.walkLoops || []) {
    if (!loop.pts || loop.pts.length < 2) errors.push('Walk loop has < 2 points');
  }
  for (const s of doc.npcSpawns || []) {
    if (s.loop == null || s.loop < 0 || s.loop >= (doc.walkLoops || []).length)
      errors.push(`NPC spawn references missing walk loop ${s.loop}`);
  }
  for (const c of doc.displayCars || []) {
    if (!c.model) warnings.push('Display car missing model');
  }
  validateTrafficGraph(doc.trafficGraph || graphFromLoops(doc.trafficLoops || []), errors, warnings);
  validateInteriors(doc, errors, warnings);
  validateParcels(doc.farmParcels, errors, warnings);
  return { ok: errors.length === 0, errors, warnings };
}

// Re-export stamp helpers for editor field painting
export { polyDist, offsetPolyline, makeField, FW, FH, f32ToB64, b64ToF32, rleU8, unrleU8 };
