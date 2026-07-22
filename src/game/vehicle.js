// Player-owned vehicles: relaxed top-down driving. Cars persist, park where you
// leave them, and are bought at the town dealership. Surface type affects grip:
// asphalt is fastest, dirt roads decent, open grass slow.

import { TILE, MAP_W, MAP_H, GROUND, fieldAt } from '../world/map.js';
import { VEHICLES } from './data.js';
import { deliveryLot } from '../world/stamp.js';

export class VehicleSystem {
  constructor(world, state, audio) {
    this.world = world;
    this.state = state;
    this.audio = audio;
    this.cars = [];          // {model, color, x, y, ang, vel}
    this.driving = null;     // car currently driven
  }

  buy(model, colorIdx) {
    const def = VEHICLES[model];
    if (this.state.money < def.price) { this.audio.play('error'); return false; }
    this.state.money -= def.price;
    const dest = deliveryLot(this.world);
    const stall = this.cars.length;
    const car = {
      model, color: colorIdx ?? 0,
      x: dest.lot ? (dest.lot.x0 + 2 + (1 + stall) * 2.2) * TILE : dest.x + stall * 36,
      y: dest.lot ? ((dest.lot.y0 + dest.lot.y1) / 2) * TILE : dest.y,
      ang: 0, vel: 0,
    };
    this.cars.push(car);
    this.audio.play('coin');
    this.state.toast(`Bought the ${def.name}! It's waiting in the lot.`);
    this.state.save();
    return true;
  }

  carNear(px, py, maxD = 26) {
    let best = null, bestD = maxD * maxD;
    for (const c of this.cars) {
      const dd = (c.x - px) * (c.x - px) + (c.y - py) * (c.y - py);
      if (dd < bestD) { bestD = dd; best = c; }
    }
    return best;
  }

  enter(car) {
    this.driving = car;
    this.audio.play('doorOpen');
  }

  exit() {
    const car = this.driving;
    this.driving = null;
    car.vel = 0;
    this.audio.play('doorOpen');
    // player steps out beside the car
    const side = car.ang + Math.PI / 2;
    return { x: car.x + Math.cos(side) * 18, y: car.y + Math.sin(side) * 18 };
  }

  surfaceFactor(x, y) {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return 0.5;
    const g = this.world.ground[ty * MAP_W + tx];
    if (g === GROUND.ROAD || g === GROUND.PARK || g === GROUND.PLAZA || g === GROUND.WALK) return 1;
    if (g === GROUND.PATH || g === GROUND.PEN) return 0.86;
    if (fieldAt(this.world.floorF, x, y) > 0.3) return 0.5;
    return 0.62;
  }

  update(dt, input) {
    const car = this.driving;
    if (!car) return;
    const def = VEHICLES[car.model];
    const surf = this.surfaceFactor(car.x, car.y);
    const maxSp = def.maxSpeed * surf;

    let throttle = 0;
    if (input.down('KeyW') || input.down('ArrowUp')) throttle = 1;
    if (input.down('KeyS') || input.down('ArrowDown')) throttle = -1;
    let steer = 0;
    if (input.down('KeyA') || input.down('ArrowLeft')) steer = -1;
    if (input.down('KeyD') || input.down('ArrowRight')) steer = 1;

    if (throttle > 0) car.vel += def.accel * surf * dt;
    else if (throttle < 0) {
      if (car.vel > 5) car.vel -= def.accel * 2 * dt;            // brake
      else car.vel = Math.max(-maxSp * 0.35, car.vel - def.accel * 0.7 * dt);  // reverse
    } else {
      // engine drag
      car.vel -= Math.sign(car.vel) * Math.min(Math.abs(car.vel), (40 + Math.abs(car.vel) * 0.6) * dt);
    }
    car.vel = Math.max(-maxSp * 0.35, Math.min(maxSp, car.vel));

    // steering scales with speed (no spinning in place)
    const spN = Math.abs(car.vel) / def.maxSpeed;
    if (Math.abs(car.vel) > 4) car.ang += steer * def.turn * dt * Math.min(1, 0.3 + spN * 1.4) * Math.sign(car.vel);

    // move with collision (front/back probe points)
    const dx = Math.sin(car.ang) * car.vel * dt;    // ang 0 = north
    const dy = -Math.cos(car.ang) * car.vel * dt;
    const nx = car.x + dx, ny = car.y + dy;
    if (this.clear(nx, ny, car)) { car.x = nx; car.y = ny; }
    else {
      // soft bump: kill most velocity
      if (Math.abs(car.vel) > 60) this.audio.play('thud');
      car.vel *= -0.18;
    }
    car.x = Math.max(16, Math.min(MAP_W * TILE - 16, car.x));
    car.y = Math.max(16, Math.min(MAP_H * TILE - 16, car.y));
  }

  clear(nx, ny, car) {
    // probe nose, tail and center
    const fx = Math.sin(car.ang), fy = -Math.cos(car.ang);
    for (const t of [12, 0, -12]) {
      const px = nx + fx * t, py = ny + fy * t;
      const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return false;
      if (this.world.solid[ty * MAP_W + tx]) return false;
      const hits = this.world.grid.query(px - 24, py - 24, px + 24, py + 24);
      for (const o of hits) {
        if (o.removed) continue;
        if (o.type === 'tree') {
          const dd = (o.x - px) * (o.x - px) + (o.y - py) * (o.y - py);
          if (dd < (o.collR + 6) * (o.collR + 6)) return false;
        } else if (o.coll) {
          if (o.coll.r !== undefined) {
            const dd = (o.x - px) * (o.x - px) + (o.y - py) * (o.y - py);
            if (dd < (o.coll.r + 6) * (o.coll.r + 6)) return false;
          } else if (px + 6 > o.coll.x0 && px - 6 < o.coll.x1 && py + 6 > o.coll.y0 && py - 6 < o.coll.y1) return false;
        }
      }
    }
    return true;
  }

  serialize() {
    return this.cars.map((c) => ({ model: c.model, color: c.color, x: Math.round(c.x), y: Math.round(c.y), ang: +c.ang.toFixed(3) }));
  }
  restore(list) {
    this.cars = (list || []).map((d) => ({ model: d.model, color: d.color || 0, x: d.x, y: d.y, ang: d.ang || 0, vel: 0 }));
  }
}
