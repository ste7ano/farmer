// World authoring. The countryside is hand-composed (roads, water, farm, village,
// pastures, forests) — procedural helpers only execute intentional compositions
// (forest rings, hedgerows, decal budgets). Everything is deterministic.

import { Rng, hash2, fbm2 } from '../core/rng.js';

export const TILE = 16;
export const MAP_W = 320, MAP_H = 224;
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
  const rng = new Rng(20260719);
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
    occupied: [],       // {x, y, r} placement exclusion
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

  // ============================================================ ROADS
  const roads = [
    { pts: [[79, 78.5], [96, 78], [118, 77.4], [138, 78.2], [152, 81], [162, 87], [166, 95], [166.5, 106], [164, 122], [161, 138], [160, 150]], w: 1.7, wear: 0.95, ruts: true },
    { pts: [[60.5, 53], [61, 62], [64, 70], [70, 75], [79, 78.5]], w: 1.25, wear: 0.8 },
    { pts: [[70, 75], [75, 62], [77.5, 56.5]], w: 1.1, wear: 0.72 },
    { pts: [[118, 77.4], [120, 62], [124, 50], [127, 42]], w: 1.45, wear: 0.75, ruts: true },
    { pts: [[70, 80], [66, 90], [60, 100], [57, 112], [56.5, 121]], w: 0.9, wear: 0.5, taper: 0.45 },
    { pts: [[171, 100], [182, 106], [192, 113], [200, 121]], w: 0.75, wear: 0.34, taper: 0.5 },
    { pts: [[160, 150], [150, 154], [141, 156]], w: 1.1, wear: 0.6 },
    { pts: [[160, 150], [167, 146], [172, 143]], w: 1.0, wear: 0.55 },
    { pts: [[130, 140], [118, 152], [107, 162], [101, 168]], w: 0.7, wear: 0.22, taper: 0.6 },
    { pts: [[166, 95], [157, 97], [152.5, 100]], w: 0.9, wear: 0.5 },
    { pts: [[166, 100], [172, 103], [176, 105.5]], w: 0.85, wear: 0.45 },
    { pts: [[61, 70], [56, 71.5], [52.5, 72]], w: 0.75, wear: 0.4 },     // to coop
    { pts: [[58.6, 51.8], [60.5, 53]], w: 0.7, wear: 0.55 },             // doorstep spur
    // long country road east toward town: gravel with ruts, fades into the paved edge
    { pts: [[166.5, 106], [176, 110], [190, 112], [204, 108], [214, 102], [220, 98.5]], w: 1.5, wear: 0.85, ruts: true },
  ];
  world.roads = roads;

  // ---------------------------------------------------- TOWN STREETS (asphalt)
  // axis-aligned so lane markings and traffic stay clean
  const streets = [
    { pts: [[220, 98.5], [312, 98.5]], w: 2.3, axis: 'h' },      // main street
    { pts: [[252.5, 62], [252.5, 134]], w: 2.0, axis: 'v' },     // west cross
    { pts: [[284.5, 62], [284.5, 134]], w: 2.0, axis: 'v' },     // east cross
    { pts: [[248, 70.5], [308, 70.5]], w: 1.9, axis: 'h' },      // north street
    { pts: [[248, 126.5], [308, 126.5]], w: 1.9, axis: 'h' },    // south street
  ];
  world.streets = streets;
  for (const st of streets) {
    for (let cy = 0; cy < FH; cy++)
      for (let cx = 0; cx < FW; cx++) {
        const { d } = polyDist(st.pts, cx, cy);
        if (d > st.w + 2.6) continue;
        // 1.0 at asphalt edge, up to ~1.6 at center; sidewalk band below 1.0
        const v = d <= st.w ? 1 + (st.w - d) / st.w * 0.6
          : Math.max(0, 1 - (d - st.w) / 1.5);
        const i = cy * FW + cx;
        world.asphF[i] = Math.max(world.asphF[i], v);
      }
  }
  world.crosswalks = [
    { x: 252.5, y: 98.5, axis: 'v' }, { x: 284.5, y: 98.5, axis: 'v' },
    { x: 252.5, y: 70.5, axis: 'v' }, { x: 284.5, y: 126.5, axis: 'v' },
    { x: 268, y: 98.5, axis: 'h' },
  ];
  world.parkingRects = [
    { x0: 269, y0: 91, x1: 282, y1: 96 },        // shopfront lot off main street
    { x0: 240, y0: 113, x1: 250, y1: 125 },      // dealership lot (west of the cross street)
  ];
  world.plazaRects = [
    { x0: 264, y0: 102, x1: 277, y1: 112 },      // town square
  ];

  // traffic loops (tile coords), each ring inset to its own lane
  world.trafficLoops = [
    // north block ring
    { pts: [[253.1, 71.1], [283.9, 71.1], [283.9, 97.9], [253.1, 97.9]], closed: true },
    // south block ring
    { pts: [[253.1, 99.1], [283.9, 99.1], [283.9, 125.9], [253.1, 125.9]], closed: true },
    // long main-street run: out toward the countryside and back
    { pts: [[224, 97.8], [305.5, 97.8], [305.5, 99.2], [224, 99.2]], closed: true },
  ];
  // pedestrian loops on the sidewalks
  world.walkLoops = [
    { pts: [[249, 94.6], [288, 94.6], [288, 74.4], [249, 74.4]], closed: true },
    { pts: [[256, 102.4], [281, 102.4], [281, 122.6], [256, 122.6]], closed: true },
    { pts: [[288.5, 94.6], [308, 94.6], [308, 102.4], [288.5, 102.4]], closed: true },
  ];

  for (const r of roads) {
    for (let cy = 0; cy < FH; cy++)
      for (let cx = 0; cx < FW; cx++) {
        const { d, t } = polyDist(r.pts, cx, cy);
        if (d > r.w + 2.5) continue;
        let w = r.w * (r.taper ? (1 - r.taper * t) : 1);
        w += (fbm2(cx * 0.35, cy * 0.35, 3, 71) - 0.5) * 0.7;
        w = Math.max(0.35, w);
        // full-strength core, quick falloff just outside the width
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
    { x: 55, y: 134, r: 12.5 }, { x: 47, y: 128, r: 8 }, { x: 64, y: 141, r: 9.5 },
    { x: 50, y: 144, r: 7.5 }, { x: 61, y: 127, r: 6.5 },
  ];
  const stream = { pts: [[31, -2], [33, 12], [30, 26], [34, 40], [40, 55], [38, 70], [42, 86], [47, 100], [46, 112], [48, 122]], w: 2.0 };
  world.pondBlobs = pondBlobs;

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
  zoneRect(46, 42, 92, 90, ZONE.FARM);
  zoneRect(146, 80, 196, 118, ZONE.VILLAGE);
  zoneRect(240, 56, 316, 140, ZONE.TOWN);

  // ============================================================ BUILDINGS
  const addBuilding = (key, tx, ty, opts = {}) => {
    const spec = key.startsWith('house') ? buildingLib.houses[+key.slice(5)] : buildingLib[key];
    const b = { type: 'building', key, spec, x: tx * TILE, y: ty * TILE, ...opts };
    world.buildings.push(b);
    world.grid.insert(b, b.x, b.y, b.x + spec.w, b.y + spec.h);
    occupy(b.x + spec.w / 2, b.y + spec.h / 2, Math.max(spec.w, spec.h) / 2 + 20);
    // solid tiles under footprint
    for (let y = Math.floor(b.y / TILE); y <= Math.floor((b.y + spec.h - 1) / TILE); y++)
      for (let x = Math.floor(b.x / TILE); x <= Math.floor((b.x + spec.w - 1) / TILE); x++)
        if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) world.solid[y * MAP_W + x] = 1;
    if (opts.interact) {
      world.interactZones.push({
        kind: opts.interact, label: opts.label,
        x: b.x + spec.door.x - 14, y: b.y + spec.door.y - 6, w: 28, h: 20,
      });
    }
    return b;
  };
  addBuilding('farmhouse', 56, 46, { interact: 'sleep', label: 'Sleep until morning' });
  addBuilding('barn', 72, 48, { interact: 'barn', label: 'Barn storage' });
  addBuilding('coop', 60, 69, { interact: 'coop', label: 'Collect eggs' });
  addBuilding('shed', 84, 58);
  addBuilding('shop', 158, 84, { interact: 'shop', label: 'General Store' });
  addBuilding('house0', 172, 86);
  addBuilding('house1', 150, 100);
  addBuilding('house2', 170, 104);
  addBuilding('house3', 183, 94);

  // ------------------------------ TOWN buildings (fronts face the streets)
  addBuilding('seedshop', 242, 87, { interact: 'shop', label: 'Farm Supply' });
  addBuilding('cafe', 257, 88, { interact: 'flavor', label: 'The Acorn Cafe' });
  addBuilding('grocery', 264, 86, { interact: 'shop', label: 'Grocery Market' });
  addBuilding('clinic', 276, 87);
  addBuilding('apt1', 292, 86);
  addBuilding('townhall', 256, 102);
  addBuilding('apt0', 288, 103);
  addBuilding('garage', 296, 120);
  addBuilding('dealership', 244, 108, { interact: 'dealer', label: 'Vale Motors' });
  addBuilding('house0', 250, 62);
  addBuilding('house2', 262, 61);
  addBuilding('house1', 274, 62);
  addBuilding('house3', 296, 61);
  addBuilding('house1', 258, 130);
  addBuilding('house2', 272, 131);
  addBuilding('house0', 292, 130);

  // ============================================================ PENS / FIELDS / PLOTS
  world.penRects = [
    { x0: 167, y0: 137, x1: 180, y1: 148, kind: 'pen', fence: 'wood', gate: { side: 'w', at: 142 } },
    { x0: 128, y0: 152, x1: 154, y1: 176, kind: 'pasture', fence: 'stone', gate: { side: 'n', at: 141 } },
    { x0: 158, y0: 155, x1: 186, y1: 178, kind: 'pasture', fence: 'wood', gate: { side: 'n', at: 172 } },
    { x0: 57, y0: 68, x1: 70, y1: 78, kind: 'yard', fence: 'wood', gate: { side: 'n', at: 62 } },
  ];
  world.homes = {
    pigPen: { x0: 168, y0: 138, x1: 179, y1: 147 },
    sheepPasture: { x0: 129, y0: 153, x1: 153, y1: 175 },
    cowPasture: { x0: 159, y0: 156, x1: 185, y1: 177 },
    coopYard: { x0: 58, y0: 69, x1: 69, y1: 77 },
  };

  world.fieldRects = [
    { x0: 118, y0: 28, x1: 134, y1: 46 },
    { x0: 137, y0: 28, x1: 152, y1: 42 },
    { x0: 120, y0: 50, x1: 140, y1: 62 },
  ];
  for (const f of world.fieldRects) zoneRect(f.x0, f.y0, f.x1, f.y1, ZONE.FIELD);

  world.plotRects = [
    { x0: 50, y0: 58, x1: 62, y1: 67 },
    { x0: 50, y0: 70, x1: 57, y1: 80 },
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

  // ============================================================ FENCES / WALLS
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
  // farm yard boundary: partial, weathered (gaps on purpose)
  for (let x = 48; x < 90; x++) {
    if (x % 13 === 6 || (x > 76 && x < 82)) continue;   // gate + broken sections
    if (hash2(x, 1, 5) < 0.06) continue;
    addFence(x, 43, 'wood', 'h');
  }
  for (let y = 44; y < 88; y++) {
    if (hash2(2, y, 5) < 0.07) continue;
    if (y > 76 && y < 81) continue;
    addFence(47, y, 'wood', 'v');
  }
  for (let y = 44; y < 88; y++) {
    if (y >= 76 && y <= 81) continue;                    // main gate east
    if (hash2(3, y, 9) < 0.07) continue;
    addFence(90, y, 'wood', 'v');
  }
  for (let x = 48; x < 90; x++) {
    if (x >= 68 && x <= 71) continue;                    // south gap to the pond trail
    if (hash2(x, 4, 9) < 0.08) continue;
    addFence(x, 88, 'wood', 'h');
  }
  // field walls along the big plowed fields (reference: field borders)
  for (const f of world.fieldRects) {
    for (let x = f.x0 - 1; x <= f.x1; x++) { if (hash2(x, f.y0, 7) > 0.12) addFence(x, f.y0 - 1, 'stone', 'h'); }
  }

  // ============================================================ TREES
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
    // no trees on paths, roads, water, pens, fields, buildings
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

  // forest blob: rings composition (core giants -> mid -> edge shrubs)
  const forest = (cx, cy, r, seed, density = 1) => {
    const frng = new Rng(seed);
    const edgeWob = (ang) => 1 + (fbm2(Math.cos(ang) * 2 + cx * 0.01, Math.sin(ang) * 2 + cy * 0.01, 3, seed) - 0.5) * 0.7;
    const tries = Math.round(r * r * 0.18 * density);
    for (let i = 0; i < tries; i++) {
      const ang = frng.range(0, Math.PI * 2);
      const rad = Math.sqrt(frng.next()) * r * edgeWob(ang);
      const x = (cx + Math.cos(ang) * rad) * TILE, y = (cy + Math.sin(ang) * rad) * TILE;
      const rel = rad / (r * edgeWob(ang));       // 0 core .. 1 edge
      let species;
      if (rel < 0.45) species = frng.chance(0.22) ? 'oakBig' : frng.chance(0.18) ? 'fir' : 'oak';
      else if (rel < 0.75) species = frng.pick(['oak', 'olive', 'linden', 'oak']);
      else species = frng.chance(0.4) ? frng.pick(['sapling', 'shrub', 'bushY']) : frng.pick(['olive', 'linden']);
      const size = treeLib[species][0].w;
      if (!clearAt(x, y, size * 0.34)) continue;
      addTree(species, x, y, { tight: rel < 0.5 });
      // mark forest floor + zone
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
    // understory props
    const nProps = Math.round(r * density * 1.5);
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

  // --- forest placement ---
  forest(22, 90, 17, 101, 1.15);
  forest(18, 130, 15, 102, 1.1);
  forest(28, 168, 18, 103, 1.15);
  forest(14, 50, 13, 104, 1.0);
  forest(64, 106, 10, 105, 0.95);       // between farm and pond (trail cuts through)
  forest(80, 122, 9, 106, 0.9);
  forest(100, 196, 20, 107, 1.15);      // south wilderness
  forest(140, 200, 17, 108, 1.1);
  forest(60, 196, 15, 109, 1.05);
  forest(205, 60, 15, 110, 1.1);        // east border
  forest(210, 100, 13, 111, 1.05);
  forest(206, 150, 16, 112, 1.1);
  forest(180, 30, 16, 113, 1.05);       // north-east woods by the fields
  forest(60, 20, 14, 114, 1.0);
  forest(100, 12, 12, 115, 0.95);
  forest(42, 28, 11, 122, 0.95);        // riverside copse in the NW gap
  forest(16, 22, 10, 123, 0.9);
  // countryside between hamlet and town: the drive to town stays scenic
  forest(228, 66, 12, 116, 1.05);
  forest(232, 132, 12, 117, 1.0);
  forest(300, 44, 13, 118, 1.05);       // town outskirts north
  forest(302, 150, 13, 119, 1.05);      // town outskirts south
  forest(316, 100, 10, 120, 1.0);       // east border strip
  forest(226, 170, 14, 121, 1.1);

  // pond tree ring (trees cluster around water, reference behavior)
  for (let i = 0; i < 30; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const b = rng.pick(world.pondBlobs);
    const rad = b.r + rng.range(1.5, 6);
    const x = (b.x + Math.cos(ang) * rad) * TILE, y = (b.y + Math.sin(ang) * rad * 0.9) * TILE;
    if (!clearAt(x, y, 16)) continue;
    addTree(rng.pick(['oak', 'olive', 'linden', 'shrub', 'oak']), x, y);
  }

  // hedgerows along the main road (with gaps, mixed species — reference look)
  const hedge = (pts, offset, seed) => {
    const hrng = new Rng(seed);
    const line = offsetPolyline(pts, offset);
    for (let i = 0; i < line.length - 1; i++) {
      const [x0, y0] = line[i], [x1, y1] = line[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const n = Math.floor(len / 2.4);
      for (let j = 0; j < n; j++) {
        if (hrng.chance(0.4)) continue;                  // gaps
        const t = (j + hrng.range(0.1, 0.9)) / n;
        const x = (x0 + (x1 - x0) * t + hrng.range(-0.8, 0.8)) * TILE;
        const y = (y0 + (y1 - y0) * t + hrng.range(-0.8, 0.8)) * TILE;
        const sp = hrng.pick(['oak', 'olive', 'linden', 'shrub', 'bushY', 'oak']);
        if (!clearAt(x, y, treeLib[sp][0].w * 0.3)) continue;
        addTree(sp, x, y, { tight: true });
      }
    }
  };
  hedge(roads[0].pts.slice(0, 5), 3.4, 301);
  hedge(roads[0].pts.slice(1, 6), -3.6, 302);
  hedge(roads[0].pts.slice(6), 3.2, 303);
  hedge(roads[3].pts, -3.2, 304);
  // the long road to town gets flanking hedgerows: the drive should be scenic
  hedge(roads[12].pts, 3.6, 305);
  hedge(roads[12].pts, -3.8, 306);

  // lone meadow trees (sparse, eye-rest respected)
  for (let i = 0; i < 90; i++) {
    const x = rng.range(8, MAP_W - 8) * TILE, y = rng.range(8, MAP_H - 8) * TILE;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    const z = world.zone[ty * MAP_W + tx];
    if (z !== ZONE.MEADOW) continue;
    if (!clearAt(x, y, 60)) continue;                    // strong spacing in the open
    addTree(rng.pick(['oak', 'oakBig', 'linden', 'olive']), x, y);
  }
  // shrub clusters in meadow corners
  for (let i = 0; i < 40; i++) {
    const x = rng.range(8, MAP_W - 8) * TILE, y = rng.range(8, MAP_H - 8) * TILE;
    const z = world.zone[Math.floor(y / TILE) * MAP_W + Math.floor(x / TILE)];
    if (z !== ZONE.MEADOW || !clearAt(x, y, 26)) continue;
    const n = rng.int(2, 4);
    for (let j = 0; j < n; j++) {
      const xx = x + rng.range(-20, 20), yy = y + rng.range(-16, 16);
      if (clearAt(xx, yy, 10)) addTree(rng.pick(['shrub', 'bushY', 'sapling']), xx, yy, { tight: true });
    }
  }

  // a few grand pasture trees inside pastures (shade trees)
  const pastureTrees = [[134, 158], [150, 170], [163, 160], [181, 173]];
  for (const [tx, ty] of pastureTrees) {
    const x = tx * TILE, y = ty * TILE;
    if (isFree(x, y, 30)) addTree('oakBig', x, y);
  }

  // ancient oak landmark (end of the overgrown track)
  addTree('oakBig', 100 * TILE, 171 * TILE);
  for (let i = 0; i < 6; i++) {
    const a = rng.range(0, Math.PI * 2), r2 = rng.range(28, 52);
    const x = 100 * TILE + Math.cos(a) * r2, y = 171 * TILE + Math.sin(a) * r2;
    if (clearAt(x, y, 8)) addProp(rng.pick(['rockM', 'mushroom', 'rockS']), x, y);
  }

  // ============================================================ FARM & VILLAGE PROPS
  const P = (kind, tx, ty) => addProp(kind, tx * TILE, ty * TILE);
  // farmhouse surroundings
  P('woodpile', 53.4, 49); P('barrel', 62.5, 51.5); P('flowerbed', 58, 52.6); P('flowerbed', 63.5, 46.5);
  P('well', 68, 63);
  P('crate', 78.2, 54.2); P('crate', 79.6, 55.1); P('barrel', 76.6, 53.8);
  P('beebox', 87.5, 80); P('beebox', 89, 81.2);
  P('trough', 63, 72.4);
  // village
  P('flowerbed', 161.5, 90.5); P('flowerbed', 168.5, 88);
  P('barrel', 156, 88.5); P('crate', 154.6, 89.5);
  P('well', 165, 97.5);
  P('flowerbed', 152, 104.5); P('woodpile', 148.2, 103);
  P('barrel', 174.5, 108.5); P('flowerbed', 186, 98.5);
  P('crate', 176.8, 90);
  // pasture troughs
  P('trough', 140, 158); P('trough', 168, 160); P('trough', 178, 170); P('trough', 172, 140);
  // pond shore vegetation & rocks
  for (let i = 0; i < 26; i++) {
    const b = rng.pick(pondBlobs);
    const ang = rng.range(0, Math.PI * 2);
    const rad = b.r + rng.range(-0.6, 1.2);
    const x = (b.x + Math.cos(ang) * rad) * TILE, y = (b.y + Math.sin(ang) * rad) * TILE;
    const wv = fieldAt(world.waterF, x, y);
    if (wv > -0.4 && wv < 0.35) addProp(rng.pick(['reeds', 'reeds', 'rockWarm', 'rockS']), x, y, { noColl: true });
  }
  for (let i = 0; i < 12; i++) {
    const b = rng.pick(pondBlobs);
    const ang = rng.range(0, Math.PI * 2);
    const rad = rng.range(1, b.r * 0.6);
    const x = (b.x + Math.cos(ang) * rad) * TILE, y = (b.y + Math.sin(ang) * rad) * TILE;
    if (fieldAt(world.waterF, x, y) > 0.5) addProp(rng.chance(0.7) ? 'lilypad' : 'rockM', x, y, { noColl: true, inWater: true });
  }
  // stream banks: reeds, warm rocks and the odd lilypad along the whole run
  for (let i = 0; i < 260; i++) {
    const t = rng.next();
    const seg = Math.floor(t * (stream.pts.length - 1));
    const [x0, y0] = stream.pts[seg], [x1, y1] = stream.pts[Math.min(seg + 1, stream.pts.length - 1)];
    const tt = rng.next();
    const x = (x0 + (x1 - x0) * tt + rng.range(-4, 4)) * TILE, y = (y0 + (y1 - y0) * tt + rng.range(-1.5, 1.5)) * TILE;
    const wv = fieldAt(world.waterF, x, y);
    if (wv > -0.4 && wv < 0.3) {
      const k = rng.next();
      addProp(k < 0.62 ? 'reeds' : k < 0.82 ? 'rockWarm' : 'rockS', x, y, { noColl: true });
    } else if (wv > 0.55 && rng.chance(0.12)) {
      addProp('lilypad', x, y, { noColl: true, inWater: true });
    }
  }
  // grassy tussocks just up the banks (shore looks lived-in, not mowed)
  for (let i = 0; i < 60; i++) {
    const t = rng.next();
    const seg = Math.floor(t * (stream.pts.length - 1));
    const [x0, y0] = stream.pts[seg], [x1, y1] = stream.pts[Math.min(seg + 1, stream.pts.length - 1)];
    const tt = rng.next();
    const x = (x0 + (x1 - x0) * tt + rng.range(-6, 6)) * TILE, y = (y0 + (y1 - y0) * tt + rng.range(-2, 2)) * TILE;
    const wv = fieldAt(world.waterF, x, y);
    if (wv > -1.2 && wv < -0.45 && isFree(x, y, 8)) {
      const pr = addProp('wildgrass', x, y, { noColl: true });
      pr.gather = { item: 'fiber', n: 1 };
    }
  }
  // roadside pebbles & odd rocks
  for (let i = 0; i < 30; i++) {
    const x = rng.range(4, MAP_W - 4) * TILE, y = rng.range(4, MAP_H - 4) * TILE;
    const pf = fieldAt(world.pathF, x, y);
    if (pf > 0.1 && pf < 0.4 && isFree(x, y, 12)) addProp('rockS', x, y, { noColl: true });
  }
  // ============================================================ STONE DEPOSITS
  // natural mineable outcrops: clustered in forests and rocky corners, a few in
  // open meadows near the farm so early mining is reachable
  let depId = 0;
  const addDeposit = (sizeKey, x, y) => {
    const variants = propLib[sizeKey];
    const vi = Math.floor(hash2(Math.round(x), Math.round(y), 47) * variants.length);
    const stages = variants[vi];
    const spec = stages[0];
    const pr = {
      type: 'prop', kind: 'deposit', stages, vi, spec, x, y,
      mineable: true, depId: depId++,
      hp: sizeKey === 'depositL' ? 6 : sizeKey === 'depositM' ? 4 : 2,
      maxHp: sizeKey === 'depositL' ? 6 : sizeKey === 'depositM' ? 4 : 2,
      yield: sizeKey === 'depositL' ? 6 : sizeKey === 'depositM' ? 4 : 2,
    };
    world.props.push(pr);
    world.grid.insert(pr, x - spec.w / 2, y - spec.h / 2, x + spec.w / 2, y + spec.h / 2);
    pr.coll = { r: spec.collR };
    occupy(x, y, spec.w * 0.5);
    return pr;
  };
  // rocky cluster sites (composition, not uniform scatter)
  const rockSites = [
    [98, 96, 3], [44, 108, 4], [30, 150, 3], [116, 190, 4], [78, 178, 3],
    [156, 26, 3], [196, 44, 4], [210, 128, 3], [232, 96, 3], [178, 168, 3],
    [128, 88, 2], [92, 30, 3], [226, 44, 3], [244, 160, 3], [206, 76, 2],
  ];
  for (const [sx, sy, n] of rockSites) {
    for (let i = 0; i < n; i++) {
      const x = (sx + rng.range(-4, 4)) * TILE, y = (sy + rng.range(-3.5, 3.5)) * TILE;
      if (!clearAt(x, y, 16)) continue;
      addDeposit(rng.chance(0.3) ? 'depositL' : rng.chance(0.55) ? 'depositM' : 'depositS', x, y);
    }
  }

  // ============================================================ WILD GRASS (fiber)
  for (let i = 0; i < 130; i++) {
    const x = rng.range(6, MAP_W - 6) * TILE, y = rng.range(6, MAP_H - 6) * TILE;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    const z = world.zone[ty * MAP_W + tx];
    if (z !== ZONE.MEADOW && z !== ZONE.FOREST && z !== ZONE.FARM) continue;
    if (!clearAt(x, y, 9)) continue;
    const pr = addProp('wildgrass', x, y, { noColl: true });
    pr.gather = { item: 'fiber', n: 2 };
  }
  // fallen branches near forests: hand-gatherable wood before the first axe
  for (let i = 0; i < 60; i++) {
    const x = rng.range(6, MAP_W - 6) * TILE, y = rng.range(6, MAP_H - 6) * TILE;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (world.floorF[ty * FW + tx] < 0.15 && world.zone[ty * MAP_W + tx] !== ZONE.FOREST) continue;
    if (!clearAt(x, y, 10)) continue;
    const pr = addProp('log', x, y);
    pr.gather = { item: 'wood', n: 2 };
  }
  // mark authored forest logs as gatherable too
  for (const pr of world.props) if (pr.kind === 'log' && !pr.gather) pr.gather = { item: 'wood', n: 2 };

  // ============================================================ WILD ANIMALS
  world.wildSpawns = [
    { type: 'pig', variants: ['pig', 'pigSpot', 'pigDark'], x: 86, y: 128, r: 7, n: 3 },   // muddy forest edge
    { type: 'pig', variants: ['pigSpot', 'pig'], x: 122, y: 108, r: 6, n: 2 },             // meadow
    { type: 'pig', variants: ['pigDark', 'pig'], x: 122, y: 182, r: 7, n: 3 },             // south wilds
    { type: 'sheep', variants: ['sheep'], x: 104, y: 58, r: 8, n: 3 },                     // open hills
    { type: 'sheep', variants: ['sheep'], x: 210, y: 160, r: 7, n: 2 },
    { type: 'cowB', variants: ['cowB', 'cowK'], x: 186, y: 58, r: 8, n: 2 },               // open grassland
    { type: 'cowB', variants: ['cowB'], x: 232, y: 112, r: 6, n: 2 },
    { type: 'chicken', variants: ['chicken'], x: 96, y: 86, r: 5, n: 3 },                  // farm outskirts
    { type: 'chicken', variants: ['chicken'], x: 190, y: 100, r: 5, n: 2 },                // hamlet edge
  ];

  // ============================================================ TOWN DRESSING
  const townProp = (kind, tx, ty) => {
    const pr = addProp(kind, tx * TILE, ty * TILE);
    return pr;
  };
  // street lamps along main street + plaza (kept off the parking lots)
  for (const [lx, ly] of [[246, 95.4], [259, 95.4], [267.5, 95.2], [286.5, 95.4], [296, 95.4], [308, 95.4],
    [250, 102.2], [268, 101.8], [282, 102.2], [300, 102.2],
    [256, 74.2], [272, 74.2], [296, 74.2], [258, 123.2], [278, 123.2]])
    townProp('lamp', lx, ly);
  // plaza furniture
  townProp('well', 270.5, 106.5);
  townProp('bench', 266, 104); townProp('bench', 274.5, 104);
  townProp('bench', 266, 109.5); townProp('bench', 274.5, 109.5);
  townProp('planter', 265, 102.8); townProp('planter', 276, 102.8);
  townProp('planter', 265, 111); townProp('planter', 276, 111);
  // shopfront dressing
  townProp('planter', 255.5, 92.6); townProp('planter', 263, 92.4);
  townProp('bench', 279, 92.8);
  townProp('sign', 243.4, 92.4);
  townProp('crate', 266.2, 92.2); townProp('barrel', 267.6, 92.6);
  // dealership lot dressing
  townProp('dealersign', 241.6, 112.2);
  townProp('planter', 249.4, 112.6);
  // display cars parked in the lot (rendered by the vehicle renderer)
  world.displayCars = [
    { model: 'compact', color: 0, x: 242.5 * TILE, y: 116.5 * TILE, ang: Math.PI },
    { model: 'sedan', color: 0, x: 245 * TILE, y: 116.5 * TILE, ang: Math.PI },
    { model: 'pickup', color: 0, x: 247.5 * TILE, y: 116.5 * TILE, ang: Math.PI },
    { model: 'compact', color: 2, x: 243.5 * TILE, y: 121.5 * TILE, ang: 0 },
    { model: 'sedan', color: 2, x: 246.5 * TILE, y: 121.5 * TILE, ang: 0 },
    // everyday cars in the shopfront lot (stalls face north into the kerb)
    { model: 'sedan', color: 1, x: 271.4 * TILE, y: 92.6 * TILE, ang: 0 },
    { model: 'compact', color: 1, x: 274.6 * TILE, y: 92.6 * TILE, ang: 0 },
    { model: 'pickup', color: 2, x: 279.2 * TILE, y: 92.6 * TILE, ang: 0 },
  ];
  // town green trees (in planter-free corners)
  for (const [tx2, ty2] of [[247, 76], [292, 78], [310, 92], [246, 104], [282, 116], [302, 130], [262, 66], [300, 66]]) {
    const x = tx2 * TILE, y = ty2 * TILE;
    if (clearAt(x, y, 20)) addTree(rng.pick(['linden', 'oak', 'olive']), x, y);
  }

  // stable ids for gatherables so removal persists across saves
  let gatherId = 0;
  for (const pr of world.props) if (pr.gather) pr.gatherId = gatherId++;

  // starter field: a small worked plot by the farmhouse so the farm reads as
  // lived-in from day one (and shows the player where tilling happens)
  for (let ty = 54; ty <= 58; ty++)
    for (let tx = 50; tx <= 57; tx++) {
      const i = ty * MAP_W + tx;
      if (world.ground[i] !== GROUND.GRASS || world.solid[i]) continue;
      if (fieldAt(world.pathF, tx * TILE + 8, ty * TILE + 8) > 0.15) continue;
      const hits = world.grid.query(tx * TILE + 2, ty * TILE + 2, tx * TILE + 14, ty * TILE + 14);
      if (hits.some((o) => o.type === 'tree' || o.coll)) continue;
      world.ground[i] = GROUND.TILLED;
    }

  return world;
}
