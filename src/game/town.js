// Town life: NPC pedestrians + traffic following authored lane graphs (with loop fallback).

import { TILE } from '../world/map.js';
import { Rng } from '../core/rng.js';
import { buildGraphRoutes, ensureTrafficGraph } from '../world/traffic.js';

const rng = new Rng(909090);

function buildLoop(pts, closed = true) {
  const p = pts.map(([x, y]) => [x * TILE, y * TILE]);
  const segs = [];
  let total = 0;
  const n = closed ? p.length : p.length - 1;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.001) continue;
    segs.push({ a, b, len, start: total, ux: (b[0] - a[0]) / len, uy: (b[1] - a[1]) / len });
    total += len;
  }
  return { segs, total };
}

function sampleLoop(loop, s) {
  if (!loop?.segs?.length || !loop.total) return { x: 0, y: 0, ux: 1, uy: 0, seg: null };
  s = ((s % loop.total) + loop.total) % loop.total;
  for (const seg of loop.segs) {
    if (s <= seg.start + seg.len) {
      const t = s - seg.start;
      return { x: seg.a[0] + seg.ux * t, y: seg.a[1] + seg.uy * t, ux: seg.ux, uy: seg.uy, seg };
    }
  }
  const seg = loop.segs[loop.segs.length - 1];
  return { x: seg.b[0], y: seg.b[1], ux: seg.ux, uy: seg.uy, seg };
}

function distToCorner(loop, s) {
  if (!loop?.segs?.length) return 0;
  s = ((s % loop.total) + loop.total) % loop.total;
  for (const seg of loop.segs) {
    if (s <= seg.start + seg.len) return seg.start + seg.len - s;
  }
  return 0;
}

function schedulePlace(n, h) {
  if (n.routine?.length) {
    let place = 'home';
    const sorted = [...n.routine].sort((a, b) => a.hour - b.hour);
    for (const step of sorted) {
      if (h >= step.hour) place = step.place;
    }
    return place;
  }
  if (h < n.outHour || h > n.homeHour) return 'home';
  return n.workplace || 'town';
}

function scheduleInside(n, h) {
  const place = schedulePlace(n, h);
  return place === 'home' || place === 'inside';
}

export class TownSystem {
  constructor(world, state, audio) {
    this.world = world;
    this.state = state;
    this.audio = audio;

    const graph = ensureTrafficGraph(world);
    world.trafficGraph = graph;
    const routes = buildGraphRoutes(graph);
    const loopSrc = routes.length ? routes : (world.trafficLoops || []);
    // assign per-edge speeds along the sampled route when available
    this.carLoops = loopSrc.map((l) => {
      const loop = buildLoop(l.pts, l.closed !== false);
      loop.speeds = l.speeds || null;
      if (loop.speeds && loop.segs) {
        for (let i = 0; i < loop.segs.length; i++)
          loop.segs[i].speed = loop.speeds[i] ?? loop.speeds[0] ?? 72;
      }
      return loop;
    });
    this.walkLoops = (world.walkLoops || []).map((l) => buildLoop(l.pts, l.closed));

    this.cars = [];
    const models = ['compact', 'sedan', 'pickup'];
    let ci = 0;
    for (let li = 0; li < this.carLoops.length; li++) {
      const loop = this.carLoops[li];
      if (!loop.total) continue;
      const count = Math.min(4, Math.max(1, Math.round(loop.total / 900)));
      for (let i = 0; i < count; i++) {
        const cruise = (loop.speeds && loop.speeds[0]) || rng.range(64, 82);
        this.cars.push({
          loop: li, s: (loop.total / count) * i + rng.range(0, 40),
          speed: 0, cruise,
          model: models[ci % 3], color: (ci * 2 + li) % 3, id: ci++,
          x: 0, y: 0, ang: 0,
        });
      }
    }

    this.npcs = [];
    const benches = world.props.filter((p) => p.kind === 'bench');
    const spawns = (world.npcSpawns && world.npcSpawns.length)
      ? [...world.npcSpawns]
      : Array.from({ length: Math.min(11, Math.max(1, this.walkLoops.length * 4)) }, (_, i) => ({
          look: i % 11,
          loop: i % Math.max(1, this.walkLoops.length),
          homeHour: 20.5 + (i % 5) * 0.4,
          outHour: 7 + (i % 4) * 0.4,
        }));

    for (const z of world.npcPopZones || []) {
      const dens = z.density === 'high' ? 6 : z.density === 'medium' ? 4 : z.density === 'low' ? 2 : 3;
      for (let i = 0; i < dens; i++) {
        spawns.push({
          look: (z.looks || [0, 1, 2, 3])[i % (z.looks?.length || 4)],
          loop: z.loop ?? (i % Math.max(1, world.walkLoops.length)),
          homeHour: z.activeEnd ?? 21,
          outHour: z.activeStart ?? 8,
          npcId: `${z.id || 'pop'}_${i}`,
          behavior: z.behavior || 'wander',
        });
      }
    }

    for (const s of spawns) {
      const li = Math.max(0, Math.min(this.walkLoops.length - 1, s.loop ?? 0));
      if (!this.walkLoops.length) break;
      this.npcs.push({
        npcId: s.npcId || s.id || null,
        name: s.name || null,
        look: s.look ?? 0,
        loop: li, s: rng.range(0, this.walkLoops[li].total || 1),
        dirSign: rng.chance(0.5) ? 1 : -1,
        speed: rng.range(26, 40),
        state: 'walk', timer: rng.range(4, 14),
        x: s.x || 0, y: s.y || 0, dir: 2, animT: 0,
        benches,
        homeHour: s.homeHour ?? 21,
        outHour: s.outHour ?? 7.5,
        home: s.home || null,
        workplace: s.workplace || null,
        dialogue: s.dialogue || null,
        shopRole: s.shopRole || null,
        routine: s.routine || null,
        behavior: s.behavior || 'wander',
      });
    }
  }

  hour() { return this.state.timeMin / 60; }

  update(dt, camRect, playerCar) {
    const h = this.hour();
    const night = h < 6.5 || h > 21.5;
    const simRect = {
      x: camRect.x - 700, y: camRect.y - 700,
      w: camRect.w + 1400, h: camRect.h + 1400,
    };

    for (const c of this.cars) {
      const loop = this.carLoops[c.loop];
      if (!loop?.total) continue;
      const pos = sampleLoop(loop, c.s);
      c.x = pos.x; c.y = pos.y;
      const inSim = c.x > simRect.x && c.x < simRect.x + simRect.w && c.y > simRect.y && c.y < simRect.y + simRect.h;
      if (!inSim) {
        c.s += c.cruise * 0.8 * dt;
        continue;
      }
      let cruise = (pos.seg && pos.seg.speed) || c.cruise;
      let target = night ? cruise * 0.7 : cruise;
      const corner = distToCorner(loop, c.s);
      if (corner < 56) target = Math.min(target, 22 + corner * 0.7);
      for (const o of this.cars) {
        if (o === c) continue;
        if (o.loop === c.loop) {
          let gap = o.s - c.s;
          gap = ((gap % loop.total) + loop.total) % loop.total;
          if (gap > 0 && gap < 64) target = Math.min(target, Math.max(0, (gap - 26) * 1.4));
        } else if ((c.ignoreCrossT || 0) <= 0) {
          const dx = o.x - c.x, dy = o.y - c.y;
          const ahead = dx * pos.ux + dy * pos.uy;
          const side = Math.abs(-dx * pos.uy + dy * pos.ux);
          if (ahead > 0 && side < 18) {
            const yieldDist = o.id < c.id ? 60 : 32;
            if (ahead < yieldDist) target = Math.min(target, Math.max(0, (ahead - 26) * 1.2));
          }
        }
      }
      const aheadX = c.x + pos.ux * 40, aheadY = c.y + pos.uy * 40;
      const p = playerCar || this.playerRef;
      if (p) {
        const dd = Math.hypot(p.x - aheadX, p.y - aheadY);
        if (dd < 34) target = 0;
      }
      c.speed += (target - c.speed) * Math.min(1, dt * (target < c.speed ? 5 : 1.6));
      c.s += c.speed * dt;
      c.ang = Math.atan2(pos.uy, pos.ux) + Math.PI / 2;
      c.ignoreCrossT = Math.max(0, (c.ignoreCrossT || 0) - dt);
      if (c.speed < 4 && target < 4) {
        c.stuckT = (c.stuckT || 0) + dt;
        if (c.stuckT > 4) { c.ignoreCrossT = 2; c.stuckT = 0; }
      } else c.stuckT = 0;
    }

    for (const n of this.npcs) {
      const place = schedulePlace(n, h);
      n.inside = place === 'home' || place === 'inside';
      n.schedulePlace = place;
      if (n.inside) continue;
      // Prefer authored workplace / cafe markers as pause targets when schedule says so
      if ((place === 'shop' || place === 'cafe' || place === n.workplace) && n.state === 'walk') {
        const target = this.world.buildings?.find((b) =>
          (place === 'shop' && (b.interact === 'shop' || b.shopId))
          || (place === 'cafe' && (b.key === 'cafe' || b.interact === 'flavor'))
          || (n.workplace && (b.id === n.workplace || b.key === n.workplace || b.name === n.workplace))
        );
        if (target && Math.hypot((target.x + (target.spec?.w || 0) / 2) - n.x, (target.y + (target.spec?.h || 0) / 2) - n.y) < 48) {
          n.state = 'pause';
          n.timer = Math.max(n.timer, 3);
        }
      }
      const loop = this.walkLoops[n.loop];
      if (!loop?.total) continue;
      const pos = sampleLoop(loop, n.s * 1);
      n.x = pos.x; n.y = pos.y;
      const inSim = n.x > simRect.x && n.x < simRect.x + simRect.w && n.y > simRect.y && n.y < simRect.y + simRect.h;
      n.timer -= dt;
      if (!inSim) { if (n.timer <= 0) n.timer = rng.range(4, 12); continue; }

      if (n.timer <= 0) {
        const r = rng.next();
        if (n.state === 'walk' && r < 0.3) {
          n.state = 'pause'; n.timer = rng.range(2, 7);
        } else if (n.state === 'walk' && r < 0.42) {
          const b = n.benches.find((bb) => Math.hypot(bb.x - n.x, bb.y - n.y) < 40);
          if (b) { n.state = 'sit'; n.sitX = b.x; n.sitY = b.y - 3; n.timer = rng.range(8, 20); }
          else { n.state = 'pause'; n.timer = rng.range(2, 5); }
        } else {
          n.state = 'walk'; n.timer = rng.range(6, 16);
          if (rng.chance(0.15)) n.dirSign *= -1;
        }
      }
      if (n.state === 'walk') {
        n.s += n.speed * n.dirSign * dt;
        n.animT += dt * 7;
        const ux = pos.ux * n.dirSign, uy = pos.uy * n.dirSign;
        n.dir = Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? 1 : 3) : (uy > 0 ? 2 : 0);
      } else {
        n.animT = 0;
        if (n.state === 'sit') { n.x = n.sitX; n.y = n.sitY; n.dir = 2; }
      }
    }
  }
}
