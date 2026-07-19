// Town life: NPC pedestrians walking sidewalk loops with pauses, bench sits and
// simple schedules, plus traffic cars following lane loops with car-following
// and corner slowdown. Everything is loop-arclength based: cheap and stable.

import { TILE } from '../world/map.js';
import { Rng } from '../core/rng.js';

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

// distance to the next corner along the loop
function distToCorner(loop, s) {
  s = ((s % loop.total) + loop.total) % loop.total;
  for (const seg of loop.segs) {
    if (s <= seg.start + seg.len) return seg.start + seg.len - s;
  }
  return 0;
}

export class TownSystem {
  constructor(world, state, audio) {
    this.world = world;
    this.state = state;
    this.audio = audio;
    this.carLoops = world.trafficLoops.map((l) => buildLoop(l.pts, l.closed));
    this.walkLoops = world.walkLoops.map((l) => buildLoop(l.pts, l.closed));

    // ---- traffic cars: distributed around the loops
    this.cars = [];
    const models = ['compact', 'sedan', 'pickup'];
    let ci = 0;
    for (let li = 0; li < this.carLoops.length; li++) {
      const loop = this.carLoops[li];
      const count = li === 2 ? 3 : li === 0 ? 3 : 2;
      for (let i = 0; i < count; i++) {
        this.cars.push({
          loop: li, s: (loop.total / count) * i + rng.range(0, 40),
          speed: 0, cruise: rng.range(64, 82),
          model: models[ci % 3], color: (ci * 2 + li) % 3, id: ci++,
          x: 0, y: 0, ang: 0,
        });
      }
    }

    // ---- pedestrians
    this.npcs = [];
    const benches = world.props.filter((p) => p.kind === 'bench');
    for (let i = 0; i < 11; i++) {
      const li = i % this.walkLoops.length;
      this.npcs.push({
        look: i,                       // villager sprite index
        loop: li, s: rng.range(0, this.walkLoops[li].total),
        dirSign: rng.chance(0.5) ? 1 : -1,
        speed: rng.range(26, 40),
        state: 'walk', timer: rng.range(4, 14),
        x: 0, y: 0, dir: 2, animT: 0,
        benches,
        homeHour: 20.5 + rng.range(0, 2.5),  // heads in for the evening
        outHour: 7 + rng.range(0, 2),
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

    // ---------------- traffic
    for (const c of this.cars) {
      const loop = this.carLoops[c.loop];
      const pos = sampleLoop(loop, c.s);
      c.x = pos.x; c.y = pos.y;
      const inSim = c.x > simRect.x && c.x < simRect.x + simRect.w && c.y > simRect.y && c.y < simRect.y + simRect.h;
      if (!inSim) {
        // far away: coarse advance, no interactions
        c.s += c.cruise * 0.8 * dt;
        continue;
      }
      // target speed: cruise, slowed by corners, cars ahead, night, player
      let target = night ? c.cruise * 0.7 : c.cruise;
      const corner = distToCorner(loop, c.s);
      if (corner < 56) target = Math.min(target, 22 + corner * 0.7);
      // car following on the same loop + crossing yield at loop intersections
      for (const o of this.cars) {
        if (o === c) continue;
        if (o.loop === c.loop) {
          let gap = o.s - c.s;
          gap = ((gap % loop.total) + loop.total) % loop.total;
          if (gap > 0 && gap < 64) target = Math.min(target, Math.max(0, (gap - 26) * 1.4));
        } else if ((c.ignoreCrossT || 0) <= 0) {
          // physical check: another loop's car in my path ahead
          const dx = o.x - c.x, dy = o.y - c.y;
          const ahead = dx * pos.ux + dy * pos.uy;
          const side = Math.abs(-dx * pos.uy + dy * pos.ux);
          if (ahead > 0 && side < 18) {
            // right-of-way: lower id proceeds, higher id yields early
            const yieldDist = o.id < c.id ? 60 : 32;
            if (ahead < yieldDist) target = Math.min(target, Math.max(0, (ahead - 26) * 1.2));
          }
        }
      }
      // yield to the player (walking or driving) crossing ahead
      const aheadX = c.x + pos.ux * 40, aheadY = c.y + pos.uy * 40;
      const p = playerCar || this.playerRef;
      if (p) {
        const dd = Math.hypot(p.x - aheadX, p.y - aheadY);
        if (dd < 34) target = 0;
      }
      c.speed += (target - c.speed) * Math.min(1, dt * (target < c.speed ? 5 : 1.6));
      c.s += c.speed * dt;
      c.ang = Math.atan2(pos.uy, pos.ux) + Math.PI / 2;  // sprites face north
      // anti-gridlock: if stuck too long at a crossing, creep through
      c.ignoreCrossT = Math.max(0, (c.ignoreCrossT || 0) - dt);
      if (c.speed < 4 && target < 4) {
        c.stuckT = (c.stuckT || 0) + dt;
        if (c.stuckT > 4) { c.ignoreCrossT = 2; c.stuckT = 0; }
      } else c.stuckT = 0;
    }

    // ---------------- pedestrians
    for (const n of this.npcs) {
      // schedule: at night NPCs are "inside" (skip render/update)
      n.inside = h < n.outHour || h > n.homeHour;
      if (n.inside) continue;
      const loop = this.walkLoops[n.loop];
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
          // sit if a bench is close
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
