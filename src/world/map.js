// World seed authoring (buildWorld). Runtime gameplay loads world DOCUMENTS —
// this file's buildWorld() is only for first-run seed / Reset Map, never a
// parallel live world that overrides authored saves.
//
// Compact Alder Vale — 176×120 tiles (was 320×224). Layout west→east:
// forest/stream · farm · pond · village · town.

import { Rng, hash2, fbm2 } from '../core/rng.js';

export const TILE = 16;
export const MAP_W = 176, MAP_H = 120;
export const WORLD_W = MAP_W * TILE, WORLD_H = MAP_H * TILE;

export const GROUND = { GRASS: 0, PATH: 1, WATER: 2, TILLED: 3, WATERED: 4, PEN: 5, ROWS: 6, ROAD: 8, WALK: 9, PARK: 10, PLAZA: 11 };
export const ZONE = { MEADOW: 0, FARM: 1, VILLAGE: 2, FOREST: 3, PASTURE: 4, PEN: 5, FIELD: 6, TOWN: 7 };

const FW = MAP_W + 1, FH = MAP_H + 1;

function makeField() { return new Float32Array(FW * FH); }

export function fieldAt(f, px, py) {
  const x = Math.max(0, Math.min(MAP_W - 0.001, px / TILE));
  const y = Math.max(0, Math.min(MAP_H - 0.001, py / TILE));
  const xi = x | 0, yi = y | 0, xf = x - xi, yf = y - yi;
  const i = yi * FW + xi;
  const a = f[i], b = f[i + 1], c = f[i + FW], d = f[i + FW + 1];
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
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

// -------------------------------------------------------------- spatial grid
export class SpatialGrid {
  constructor(cell = 64) {
    this.cell = cell;
    this.map = new Map();
  }
  key(cx, cy) { return cx * 4096 + cy; }
  insert(obj, x0, y0, x1, y1) {
    obj._b = [x0, y0, x1, y1];
    const c = this.cell;
    for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++)
      for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++) {
        const k = this.key(cx, cy);
        let arr = this.map.get(k);
        if (!arr) { arr = []; this.map.set(k, arr); }
        arr.push(obj);
      }
  }
  remove(obj) {
    if (!obj._b) return;
    const [x0, y0, x1, y1] = obj._b;
    const c = this.cell;
    for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++)
      for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++) {
        const arr = this.map.get(this.key(cx, cy));
        if (arr) {
          const i = arr.indexOf(obj);
          if (i >= 0) arr.splice(i, 1);
        }
      }
  }
  query(x0, y0, x1, y1, out = []) {
    out.length = 0;
    const c = this.cell;
    for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++)
      for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++) {
        const arr = this.map.get(this.key(cx, cy));
        if (arr) for (const o of arr) if (!o._seen) { o._seen = true; out.push(o); }
      }
    for (const o of out) o._seen = false;
    return out;
  }
}

// ============================================================================
export function buildWorld(treeLib, propLib, buildingLib) {
  const rng = new Rng(20260721);
  const world = {
    pathF: makeField(), waterF: makeField(), rutF: makeField(), floorF: makeField(),
    asphF: makeField(),
    ground: new Uint8Array(MAP_W * MAP_H),
    zone: new Uint8Array(MAP_W * MAP_H),
    solid: new Uint8Array(MAP_W * MAP_H),
    trees: [], props: [], buildings: [], fences: [], interactZones: [],
    penRects: [], fieldRects: [], plotRects: [],
    streets: [], parkingRects: [], plazaRects: [], crosswalks: [],
    trafficLoops: [], walkLoops: [], wildSpawns: [],
    homes: {},
    grid: new SpatialGrid(64),
    occupied: [],
  };
  const occupy = (x, y, r) => world.occupied.push({ x, y, r });
  const isFree = (x, y, r) => {
    for (const o of world.occupied) {
      const dd = (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y);
      const rr = o.r + r;
      if (dd < rr * rr) return false;
    }
    return true;
  };

  // ============================================================ DIRT PATHS
  const roads = [
    // farm loop + yard
    { pts: [[42, 48], [48, 48], [56, 47], [64, 48], [70, 52], [72, 58]], w: 1.35, wear: 0.9, ruts: true },
    { pts: [[48, 48], [48, 56], [47, 62], [46, 68]], w: 1.1, wear: 0.75 },
    { pts: [[56, 47], [56, 40], [58, 36]], w: 1.0, wear: 0.7 },
    { pts: [[64, 48], [68, 42], [70, 38]], w: 0.95, wear: 0.65 },
    // farm → village → town country road
    { pts: [[72, 58], [82, 60], [94, 58], [106, 58], [118, 60], [128, 62]], w: 1.55, wear: 0.88, ruts: true },
    // spur to pond
    { pts: [[48, 68], [50, 76], [52, 84]], w: 0.85, wear: 0.45, taper: 0.4 },
    // spur to pastures
    { pts: [[94, 58], [96, 68], [98, 78]], w: 0.9, wear: 0.5 },
  ];
  world.roads = roads;

  // ============================================================ TOWN STREETS
  const streets = [
    { pts: [[128, 62], [170, 62]], w: 2.2, axis: 'h' },
    { pts: [[140, 44], [140, 86]], w: 1.95, axis: 'v' },
    { pts: [[156, 44], [156, 86]], w: 1.95, axis: 'v' },
    { pts: [[136, 50], [166, 50]], w: 1.8, axis: 'h' },
    { pts: [[136, 78], [166, 78]], w: 1.8, axis: 'h' },
  ];
  world.streets = streets;
  for (const st of streets) {
    for (let cy = 0; cy < FH; cy++)
      for (let cx = 0; cx < FW; cx++) {
        const { d } = polyDist(st.pts, cx, cy);
        if (d > st.w + 2.6) continue;
        const v = d <= st.w ? 1 + (st.w - d) / st.w * 0.6
          : Math.max(0, 1 - (d - st.w) / 1.5);
        const i = cy * FW + cx;
        world.asphF[i] = Math.max(world.asphF[i], v);
      }
  }
  world.crosswalks = [
    { x: 140, y: 62, axis: 'v' }, { x: 156, y: 62, axis: 'v' },
    { x: 140, y: 50, axis: 'v' }, { x: 156, y: 78, axis: 'v' },
    { x: 148, y: 62, axis: 'h' },
  ];
  world.parkingRects = [
    { x0: 148, y0: 56, x1: 154, y1: 60, id: 'shopfront', role: 'shopfront' },
    { x0: 130, y0: 68, x1: 138, y1: 78, id: 'dealership', role: 'dealership' },
  ];
  world.plazaRects = [
    { x0: 144, y0: 64, x1: 152, y1: 72 },
  ];

  world.trafficLoops = [
    { pts: [[140.6, 50.6], [155.4, 50.6], [155.4, 61.4], [140.6, 61.4]], closed: true },
    { pts: [[140.6, 62.6], [155.4, 62.6], [155.4, 77.4], [140.6, 77.4]], closed: true },
    { pts: [[130, 61.3], [168, 61.3], [168, 62.7], [130, 62.7]], closed: true },
  ];
  world.walkLoops = [
    { pts: [[137, 58.5], [160, 58.5], [160, 52.5], [137, 52.5]], closed: true },
    { pts: [[142, 64.5], [154, 64.5], [154, 74.5], [142, 74.5]], closed: true },
  ];
  world.npcSpawns = [];
  for (let i = 0; i < 8; i++) {
    const li = i % world.walkLoops.length;
    const pt = world.walkLoops[li].pts[0];
    world.npcSpawns.push({
      look: i % 11,
      loop: li,
      homeHour: 20.5 + (i % 5) * 0.45,
      outHour: 7 + (i % 4) * 0.5,
      x: pt[0] * TILE,
      y: pt[1] * TILE,
    });
  }

  for (const r of roads) {
    for (let cy = 0; cy < FH; cy++)
      for (let cx = 0; cx < FW; cx++) {
        const { d, t } = polyDist(r.pts, cx, cy);
        if (d > r.w + 2.5) continue;
        let w = r.w * (r.taper ? (1 - r.taper * t) : 1);
        w += (fbm2(cx * 0.35, cy * 0.35, 3, 71) - 0.5) * 0.7;
        w = Math.max(0.35, w);
        const s = Math.max(0, Math.min(1, (w + 0.55 - d) / 0.9)) * r.wear;
        const i = cy * FW + cx;
        world.pathF[i] = Math.max(world.pathF[i], s);
      }
    if (r.ruts) {
      for (const off of [-r.w * 0.42, r.w * 0.42]) {
        const rl = offsetPolyline(r.pts, off);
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

  // ============================================================ WATER
  const pondBlobs = [
    { x: 48, y: 90, r: 10 }, { x: 42, y: 86, r: 6.5 }, { x: 54, y: 94, r: 7 },
    { x: 45, y: 96, r: 5.5 },
  ];
  const stream = {
    pts: [[18, -1], [20, 14], [18, 28], [22, 42], [28, 56], [34, 70], [40, 80], [44, 86]],
    w: 1.85,
  };
  world.pondBlobs = pondBlobs;
  world.stream = stream;
  world.waterBodies = [
    { id: 'pond_main', kind: 'pond', x: 48, y: 90, r: 10 },
    { id: 'stream_w', kind: 'stream', pts: structuredClone(stream.pts), width: stream.w },
  ];

  for (let cy = 0; cy < FH; cy++)
    for (let cx = 0; cx < FW; cx++) {
      let v = -3;
      for (const b of pondBlobs) {
        const d = Math.hypot(cx - b.x, cy - b.y);
        v = Math.max(v, (b.r - d) / 3);
      }
      const { d } = polyDist(stream.pts, cx, cy);
      v = Math.max(v, (stream.w - d) / 1.6);
      v += (fbm2(cx * 0.3, cy * 0.3, 3, 133) - 0.5) * 0.5;
      world.waterF[cy * FW + cx] = v;
    }

  // ============================================================ ZONES
  const zoneRect = (x0, y0, x1, y1, z) => {
    for (let y = Math.max(0, y0); y < Math.min(MAP_H, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(MAP_W, x1); x++) world.zone[y * MAP_W + x] = z;
  };
  zoneRect(30, 28, 74, 72, ZONE.FARM);
  zoneRect(86, 46, 116, 76, ZONE.VILLAGE);
  zoneRect(128, 40, 172, 92, ZONE.TOWN);

  // ============================================================ BUILDINGS
  const addBuilding = (key, tx, ty, opts = {}) => {
    const spec = key.startsWith('house') ? buildingLib.houses[+key.slice(5)] : buildingLib[key];
    const b = { type: 'building', key, spec, x: tx * TILE, y: ty * TILE, id: `b_${key}_${tx}_${ty}`, ...opts };
    world.buildings.push(b);
    world.grid.insert(b, b.x, b.y, b.x + spec.w, b.y + spec.h);
    occupy(b.x + spec.w / 2, b.y + spec.h / 2, Math.max(spec.w, spec.h) / 2 + 20);
    for (let y = Math.floor(b.y / TILE); y <= Math.floor((b.y + spec.h - 1) / TILE); y++)
      for (let x = Math.floor(b.x / TILE); x <= Math.floor((b.x + spec.w - 1) / TILE); x++)
        if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) world.solid[y * MAP_W + x] = 1;
    if (opts.interact) {
      world.interactZones.push({
        kind: opts.interact, label: opts.label, buildingId: b.id, shopId: opts.shopId || null,
        x: b.x + spec.door.x - 14, y: b.y + spec.door.y - 6, w: 28, h: 20,
      });
    }
    return b;
  };

  // farm
  addBuilding('farmhouse', 38, 32, { interact: 'sleep', label: 'Sleep until morning' });
  addBuilding('barn', 54, 34, { interact: 'barn', label: 'Barn storage' });
  addBuilding('coop', 42, 52, { interact: 'coop', label: 'Collect eggs' });
  addBuilding('shed', 62, 42);

  // village
  addBuilding('shop', 92, 50, { interact: 'shop', label: 'General Store', shopId: 'general' });
  addBuilding('house0', 102, 50);
  addBuilding('house1', 90, 62);
  addBuilding('house2', 104, 62);

  // town
  addBuilding('seedshop', 132, 52, { interact: 'shop', label: 'Farm Supply', shopId: 'farm_supply' });
  addBuilding('cafe', 144, 52, { interact: 'flavor', label: 'The Acorn Cafe' });
  addBuilding('grocery', 152, 51, { interact: 'shop', label: 'Grocery Market', shopId: 'grocery' });
  addBuilding('clinic', 160, 52);
  addBuilding('townhall', 144, 64);
  addBuilding('dealership', 130, 68, { interact: 'dealer', label: 'Vale Motors' });
  addBuilding('garage', 162, 72);
  addBuilding('apt0', 160, 64);
  addBuilding('house0', 136, 40);
  addBuilding('house2', 148, 40);
  addBuilding('house1', 136, 80);
  addBuilding('house3', 150, 80);

  // ============================================================ PENS / FIELDS / PLOTS
  world.penRects = [
    { x0: 88, y0: 78, x1: 100, y1: 90, kind: 'pen', fence: 'wood', gate: { side: 'n', at: 94 } },
    { x0: 102, y0: 80, x1: 118, y1: 96, kind: 'pasture', fence: 'stone', gate: { side: 'n', at: 110 } },
    { x0: 40, y0: 52, x1: 50, y1: 60, kind: 'yard', fence: 'wood', gate: { side: 'n', at: 44 } },
  ];
  world.homes = {
    pigPen: { x0: 89, y0: 79, x1: 99, y1: 89 },
    sheepPasture: { x0: 103, y0: 81, x1: 117, y1: 95 },
    cowPasture: { x0: 103, y0: 81, x1: 117, y1: 95 },
    coopYard: { x0: 41, y0: 53, x1: 49, y1: 59 },
  };

  world.fieldRects = [
    { x0: 74, y0: 24, x1: 90, y1: 38 },
    { x0: 92, y0: 26, x1: 108, y1: 40 },
  ];
  for (const f of world.fieldRects) zoneRect(f.x0, f.y0, f.x1, f.y1, ZONE.FIELD);

  world.plotRects = [
    { x0: 34, y0: 44, x1: 44, y1: 52 },
    { x0: 52, y0: 48, x1: 60, y1: 56 },
  ];

  // ============================================================ TILE LOGIC
  for (let ty = 0; ty < MAP_H; ty++)
    for (let tx = 0; tx < MAP_W; tx++) {
      const i = ty * MAP_W + tx;
      const px = tx * TILE + 8, py = ty * TILE + 8;
      if (fieldAt(world.waterF, px, py) > 0.12) {
        world.ground[i] = GROUND.WATER;
        world.solid[i] = 1;
        continue;
      }
      const av = fieldAt(world.asphF, px, py);
      if (av > 1.0) { world.ground[i] = GROUND.ROAD; continue; }
      if (av > 0.34) { world.ground[i] = GROUND.WALK; continue; }
      if (fieldAt(world.pathF, px, py) > 0.42) world.ground[i] = GROUND.PATH;
    }
  for (const r of world.parkingRects)
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) world.ground[y * MAP_W + x] = GROUND.PARK;
  for (const r of world.plazaRects)
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) world.ground[y * MAP_W + x] = GROUND.PLAZA;
  for (const r of world.fieldRects)
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) world.ground[y * MAP_W + x] = GROUND.ROWS;
  for (const r of world.penRects.filter((p) => p.kind === 'pen'))
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) { world.ground[y * MAP_W + x] = GROUND.PEN; world.zone[y * MAP_W + x] = ZONE.PEN; }
  for (const r of world.penRects.filter((p) => p.kind === 'pasture'))
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) world.zone[y * MAP_W + x] = ZONE.PASTURE;

  // ============================================================ FENCES
  const addFence = (tx, ty, style, orient) => {
    const f = { type: 'fence', style, orient, tx, ty, x: tx * TILE, y: ty * TILE };
    world.fences.push(f);
    const x0 = f.x + (orient === 'h' ? 0 : 5), y0 = f.y + (orient === 'h' ? 5 : 0);
    const x1 = f.x + (orient === 'h' ? 16 : 11), y1 = f.y + (orient === 'h' ? 11 : 16);
    world.grid.insert(f, x0, y0, x1, y1);
    f.coll = { x0, y0, x1, y1 };
    occupy(f.x + 8, f.y + 8, 10);
  };
  for (const pen of world.penRects) {
    const g = pen.gate || {};
    for (let x = pen.x0; x < pen.x1; x++) {
      if (!(g.side === 'n' && Math.abs(x - g.at) <= 1)) addFence(x, pen.y0, pen.fence, 'h');
      if (!(g.side === 's' && Math.abs(x - g.at) <= 1)) addFence(x, pen.y1 - 1, pen.fence, 'h');
    }
    for (let y = pen.y0 + 1; y < pen.y1 - 1; y++) {
      if (!(g.side === 'w' && Math.abs(y - g.at) <= 1)) addFence(pen.x0, y, pen.fence, 'v');
      if (!(g.side === 'e' && Math.abs(y - g.at) <= 1)) addFence(pen.x1 - 1, y, pen.fence, 'v');
    }
  }
  // farm yard boundary (partial)
  for (let x = 32; x < 72; x++) {
    if (x % 11 === 5 || (x > 58 && x < 64)) continue;
    if (hash2(x, 1, 5) < 0.06) continue;
    addFence(x, 30, 'wood', 'h');
  }
  for (let y = 31; y < 70; y++) {
    if (hash2(2, y, 5) < 0.07) continue;
    if (y > 60 && y < 65) continue;
    addFence(31, y, 'wood', 'v');
  }
  for (let y = 31; y < 70; y++) {
    if (y >= 54 && y <= 60) continue; // east gate to country road
    if (hash2(3, y, 9) < 0.07) continue;
    addFence(72, y, 'wood', 'v');
  }
  for (let x = 32; x < 72; x++) {
    if (x >= 46 && x <= 50) continue; // south gap to pond trail
    if (hash2(x, 4, 9) < 0.08) continue;
    addFence(x, 70, 'wood', 'h');
  }
  for (const f of world.fieldRects) {
    for (let x = f.x0 - 1; x <= f.x1; x++) {
      if (hash2(x, f.y0, 7) > 0.12) addFence(x, f.y0 - 1, 'stone', 'h');
    }
  }

  // ============================================================ TREES / PROPS
  let treeId = 0;
  const addTree = (species, x, y, opts = {}) => {
    const variants = treeLib[species];
    const vi = Math.floor(hash2(Math.round(x), Math.round(y), 17) * variants.length);
    const spec = variants[vi];
    const t = {
      type: 'tree', id: treeId++, species, vi, spec, x, y,
      mirror: hash2(Math.round(x), Math.round(y), 23) < 0.5,
      collR: spec.collR, hp: Math.max(2, Math.round(spec.size / 14)),
    };
    world.trees.push(t);
    world.grid.insert(t, x - spec.w / 2, y - spec.h / 2, x + spec.w / 2, y + spec.h / 2);
    occupy(x, y, opts.tight ? spec.w * 0.28 : spec.w * 0.38);
    return t;
  };
  const clearAt = (x, y, r) => {
    if (fieldAt(world.pathF, x, y) > 0.18) return false;
    if (fieldAt(world.asphF, x, y) > 0.12) return false;
    if (fieldAt(world.waterF, x, y) > -0.35) return false;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (tx < 1 || ty < 1 || tx >= MAP_W - 1 || ty >= MAP_H - 1) return false;
    const g = world.ground[ty * MAP_W + tx];
    if (g === GROUND.ROWS || g === GROUND.PEN || g >= GROUND.ROAD) return false;
    const z = world.zone[ty * MAP_W + tx];
    if (z === ZONE.FIELD || z === ZONE.PEN) return false;
    for (const pr of world.parkingRects.concat(world.plazaRects))
      if (tx >= pr.x0 - 1 && tx <= pr.x1 && ty >= pr.y0 - 1 && ty <= pr.y1) return false;
    for (const pen of world.penRects)
      if (tx >= pen.x0 - 1 && tx <= pen.x1 && ty >= pen.y0 - 1 && ty <= pen.y1) return false;
    for (const p of world.plotRects)
      if (tx >= p.x0 - 1 && tx <= p.x1 && ty >= p.y0 - 1 && ty <= p.y1) return false;
    return isFree(x, y, r);
  };

  const forest = (cx, cy, r, seed, density = 1) => {
    const frng = new Rng(seed);
    const edgeWob = (ang) => 1 + (fbm2(Math.cos(ang) * 2 + cx * 0.01, Math.sin(ang) * 2 + cy * 0.01, 3, seed) - 0.5) * 0.7;
    const tries = Math.round(r * r * 0.18 * density);
    for (let i = 0; i < tries; i++) {
      const ang = frng.range(0, Math.PI * 2);
      const rad = Math.sqrt(frng.next()) * r * edgeWob(ang);
      const x = (cx + Math.cos(ang) * rad) * TILE, y = (cy + Math.sin(ang) * rad) * TILE;
      const rel = rad / (r * edgeWob(ang));
      let species;
      if (rel < 0.45) species = frng.chance(0.22) ? 'oakBig' : frng.chance(0.18) ? 'fir' : 'oak';
      else if (rel < 0.75) species = frng.pick(['oak', 'olive', 'linden', 'oak']);
      else species = frng.chance(0.4) ? frng.pick(['sapling', 'shrub', 'bushY']) : frng.pick(['olive', 'linden']);
      const size = treeLib[species][0].w;
      if (!clearAt(x, y, size * 0.34)) continue;
      addTree(species, x, y, { tight: rel < 0.5 });
      const fr = 2.2;
      for (let dy = -fr; dy <= fr; dy++)
        for (let dx = -fr; dx <= fr; dx++) {
          const fx = Math.round(x / TILE + dx), fy = Math.round(y / TILE + dy);
          if (fx < 0 || fy < 0 || fx >= FW || fy >= FH) continue;
          const d = Math.hypot(dx, dy) / fr;
          if (d <= 1) world.floorF[fy * FW + fx] = Math.min(1.6, world.floorF[fy * FW + fx] + (1 - d) * 0.55);
        }
      const zx = Math.floor(x / TILE), zy = Math.floor(y / TILE);
      if (world.zone[zy * MAP_W + zx] === ZONE.MEADOW) world.zone[zy * MAP_W + zx] = ZONE.FOREST;
    }
    const nProps = Math.round(r * density * 1.4);
    for (let i = 0; i < nProps; i++) {
      const ang = frng.range(0, Math.PI * 2);
      const rad = Math.sqrt(frng.next()) * r * 0.9;
      const x = (cx + Math.cos(ang) * rad) * TILE, y = (cy + Math.sin(ang) * rad) * TILE;
      if (!clearAt(x, y, 8)) continue;
      addProp(frng.pick(['rockS', 'rockM', 'log', 'stump', 'mushroom', 'mushroom']), x, y);
    }
  };

  const addProp = (kind, x, y, opts = {}) => {
    const variants = propLib[kind];
    if (!variants?.length) return null;
    const vi = Math.floor(hash2(Math.round(x), Math.round(y), 31) * variants.length);
    const spec = variants[vi];
    const pr = { type: 'prop', kind, vi, spec, x, y, ...opts };
    world.props.push(pr);
    world.grid.insert(pr, x - spec.w / 2, y - spec.h / 2, x + spec.w / 2, y + spec.h / 2);
    if (spec.collR || spec.collW) occupy(x, y, Math.max(spec.w, spec.h) * 0.45);
    if (spec.collR) pr.coll = { r: spec.collR };
    else if (spec.collW) pr.coll = { x0: x - spec.collW / 2, y0: y - spec.collH / 2, x1: x + spec.collW / 2, y1: y + spec.collH / 2 };
    return pr;
  };
  world.addPropFn = addProp;

  // composed forests (fewer, tighter — map is smaller)
  forest(14, 55, 12, 201, 1.1);
  forest(16, 95, 13, 202, 1.1);
  forest(36, 108, 11, 203, 1.05);
  forest(12, 24, 10, 204, 0.95);
  forest(62, 100, 9, 205, 0.95);
  forest(78, 14, 11, 206, 1.0);
  forest(118, 18, 10, 207, 0.95);
  forest(168, 30, 9, 208, 1.0);
  forest(170, 95, 10, 209, 1.05);
  forest(120, 100, 9, 210, 0.95);

  // pond ring trees
  for (let i = 0; i < 18; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const b = rng.pick(world.pondBlobs);
    const rad = b.r + rng.range(1.5, 5);
    const x = (b.x + Math.cos(ang) * rad) * TILE, y = (b.y + Math.sin(ang) * rad * 0.9) * TILE;
    if (!clearAt(x, y, 16)) continue;
    addTree(rng.pick(['oak', 'olive', 'linden', 'shrub', 'oak']), x, y);
  }

  // hedgerows along country road
  const hedge = (pts, offset, seed) => {
    const hrng = new Rng(seed);
    const line = offsetPolyline(pts, offset);
    for (let i = 0; i < line.length - 1; i++) {
      const [x0, y0] = line[i], [x1, y1] = line[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.floor(len * 1.1));
      for (let s = 0; s < steps; s++) {
        if (hrng.chance(0.28)) continue;
        const t = s / steps;
        const x = (x0 + (x1 - x0) * t) * TILE, y = (y0 + (y1 - y0) * t) * TILE;
        if (!clearAt(x, y, 10)) continue;
        addTree(hrng.pick(['shrub', 'bushY', 'sapling', 'olive']), x, y, { tight: true });
      }
    }
  };
  hedge(roads[4].pts, 2.2, 301);
  hedge(roads[4].pts, -2.2, 302);

  // farmyard props
  addProp('well', 50 * TILE, 44 * TILE);
  addProp('crate', 66 * TILE, 46 * TILE);
  addProp('barrel', 67.5 * TILE, 46.5 * TILE);
  addProp('bench', 44 * TILE, 40 * TILE);

  // shore reeds
  for (let i = 0; i < 14; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const b = rng.pick(pondBlobs);
    const rad = b.r * (0.85 + rng.range(0, 0.35));
    const x = (b.x + Math.cos(ang) * rad) * TILE, y = (b.y + Math.sin(ang) * rad) * TILE;
    if (fieldAt(world.waterF, x, y) < -0.2 || fieldAt(world.waterF, x, y) > 0.8) continue;
    addProp('reeds', x, y, { noColl: true });
  }

  // meadow flowers near farm
  for (let i = 0; i < 22; i++) {
    const x = rng.range(34, 70) * TILE, y = rng.range(34, 68) * TILE;
    if (!clearAt(x, y, 6)) continue;
    addProp(rng.pick(['wildgrass', 'flowerbed', 'mushroom', 'rockS']), x, y, { noColl: true });
  }

  // mineable stones
  for (let i = 0; i < 10; i++) {
    const x = rng.range(10, 40) * TILE, y = rng.range(70, 110) * TILE;
    if (!clearAt(x, y, 12)) continue;
    const pr = addProp(rng.pick(['rockM', 'rockWarm', 'rockS']), x, y);
    if (pr) pr.mineable = true;
  }

  // fallen gatherable wood near forests
  for (let i = 0; i < 8; i++) {
    const x = rng.range(8, 30) * TILE, y = rng.range(40, 100) * TILE;
    if (!clearAt(x, y, 10)) continue;
    const pr = addProp('log', x, y);
    if (pr) pr.gather = { item: 'wood', n: 1 };
  }

  world.wildSpawns = [
    { type: 'pig', variants: ['pig', 'pigSpot', 'pigDark'], x: 58, y: 98, r: 6, n: 3 },
    { type: 'sheep', variants: ['sheep'], x: 108, y: 88, r: 6, n: 3 },
    { type: 'chicken', variants: ['chicken'], x: 52, y: 56, r: 4, n: 3 },
  ];

  // town props
  const townProp = (kind, tx, ty) => addProp(kind, tx * TILE, ty * TILE);
  for (const [lx, ly] of [[138, 56], [148, 56], [158, 56], [138, 68], [158, 68]])
    townProp('lamp', lx, ly);
  townProp('well', 148, 68);
  townProp('bench', 145, 66); townProp('bench', 150, 66);
  townProp('planter', 144, 64.5); townProp('planter', 151, 64.5);
  townProp('sign', 133, 56);
  townProp('dealersign', 131, 68);
  townProp('crate', 146, 56.5); townProp('barrel', 147.2, 56.8);

  for (const [tx2, ty2] of [[134, 46], [162, 48], [168, 64], [134, 74], [162, 82]]) {
    const x = tx2 * TILE, y = ty2 * TILE;
    if (clearAt(x, y, 18)) addTree(rng.pick(['linden', 'oak', 'olive']), x, y);
  }

  let gatherId = 0;
  for (const pr of world.props) if (pr.gather) pr.gatherId = gatherId++;

  // starter tilled plot by farmhouse
  for (let ty = 40; ty <= 44; ty++)
    for (let tx = 34; tx <= 40; tx++) {
      const i = ty * MAP_W + tx;
      if (world.ground[i] !== GROUND.GRASS || world.solid[i]) continue;
      if (fieldAt(world.pathF, tx * TILE + 8, ty * TILE + 8) > 0.15) continue;
      const hits = world.grid.query(tx * TILE + 2, ty * TILE + 2, tx * TILE + 14, ty * TILE + 14);
      if (hits.some((o) => o.type === 'tree' || o.coll)) continue;
      world.ground[i] = GROUND.TILLED;
    }

  world._nextTreeId = treeId;
  return world;
}
