// Animals: penned farm animals, wild herds discovered in the countryside,
// leash-following, and ownership when a led animal is walked into a pen.
// Distant animals get cheap updates; koi are ambient pond wildlife.

import { TILE, MAP_W, MAP_H } from '../world/map.js';
import { Rng } from '../core/rng.js';

const rng = new Rng(777123);
const SPECIES = { pig: 'pig', pigSpot: 'pig', pigDark: 'pig', sheep: 'sheep', cowB: 'cowB', cowK: 'cowB', chicken: 'chicken' };

export class AnimalSystem {
  constructor(world, state, audio) {
    this.world = world;
    this.state = state;
    this.audio = audio;
    this.animals = [];
    this.koi = [];
    const ponds = world.pondBlobs || [];
    if (ponds.length) {
      for (let i = 0; i < 6; i++) {
        const b = ponds[i % ponds.length];
        this.koi.push({
          x: (b.x + rng.range(-3, 3)) * TILE, y: (b.y + rng.range(-3, 3)) * TILE,
          ang: rng.range(0, Math.PI * 2), speed: rng.range(4, 8), blob: b,
          turn: 0, gold: rng.chance(0.6),
        });
      }
    }
  }

  makeAnimal(type, x, y, opts = {}) {
    const a = {
      type, species: SPECIES[type] || type, x, y,
      dir: rng.int(0, 3), state: 'idle', timer: rng.range(1, 3),
      animT: 0, tx: 0, ty: 0, voiceT: rng.range(10, 50),
      led: false, owned: false, ...opts,
    };
    this.animals.push(a);
    return a;
  }

  // purchased animal: spawns inside its species pen, owned from the start
  spawn(type, homeKey) {
    const home = this.world.homes?.[homeKey];
    if (!home) return null;
    return this.makeAnimal(type, rng.range(home.x0 + 1, home.x1 - 1) * TILE,
      rng.range(home.y0 + 1, home.y1 - 1) * TILE, { homeKey, home, owned: true });
  }

  // scenery herds inside farm pens (day-1 storytelling, not owned)
  populateInitial() {
    const pen = (type, homeKey, n) => {
      const home = this.world.homes?.[homeKey];
      if (!home) return;
      for (let i = 0; i < n; i++)
        this.makeAnimal(type, rng.range(home.x0 + 1, home.x1 - 1) * TILE,
          rng.range(home.y0 + 1, home.y1 - 1) * TILE, { homeKey, home, scenery: true });
    };
    pen('sheep', 'sheepPasture', 5);
    pen('cowB', 'cowPasture', 3);
    pen('pig', 'pigPen', 2);
    pen('pigSpot', 'pigPen', 1);
    // wild herds out in the countryside
    for (const sp of this.world.wildSpawns) {
      for (let i = 0; i < sp.n; i++) {
        const type = sp.variants[i % sp.variants.length];
        const ang = rng.range(0, Math.PI * 2), rr = rng.range(0, sp.r * 0.6);
        this.makeAnimal(type, (sp.x + Math.cos(ang) * rr) * TILE, (sp.y + Math.sin(ang) * rr) * TILE,
          { wild: true, habitat: sp });
      }
    }
  }

  // ---- leash -----------------------------------------------------------------
  animalNear(px, py, maxD = 22) {
    let best = null, bestD = maxD * maxD;
    for (const a of this.animals) {
      const dd = (a.x - px) * (a.x - px) + (a.y - py) * (a.y - py);
      if (dd < bestD) { bestD = dd; best = a; }
    }
    return best;
  }

  attachLead(a, player) {
    for (const o of this.animals) o.led = false;   // one lead at a time
    a.led = true;
    a.state = 'idle';
    this.leadTarget = a;
    this.player = player;
    this.audio.play('pickup');
    this.state.toast(`Leading the ${a.species === 'cowB' ? 'cow' : a.species}. Walk it into a fenced pen.`);
  }

  detachLead() {
    if (this.leadTarget) this.leadTarget.led = false;
    this.leadTarget = null;
  }

  // does a pen contain this point?
  penAt(x, y) {
    const tx = x / TILE, ty = y / TILE;
    for (const [key, r] of Object.entries(this.world.homes)) {
      if (tx > r.x0 && tx < r.x1 && ty > r.y0 && ty < r.y1) return { key, r };
    }
    return null;
  }

  update(dt, camRect, player) {
    for (const a of this.animals) {
      const onScreen = a.x > camRect.x - 64 && a.x < camRect.x + camRect.w + 64 &&
        a.y > camRect.y - 64 && a.y < camRect.y + camRect.h + 64;

      // habitat zones: wild animals idle longer / move slower
      if (player?._inHabitat && a.wild && !a.led) {
        a._habitatCalm = true;
      } else {
        a._habitatCalm = false;
      }

      // ---------- led: follow the player, settle into pens
      if (a.led && player) {
        const dx = player.x - a.x, dy = player.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d > 300) {
          // lead slips if left too far behind
          a.led = false;
          this.leadTarget = null;
          this.state.toast('The lead slipped loose!');
        } else if (d > (a.state === 'walk' ? 20 : 34)) {
          // hysteresis: don't flip walk/idle when hovering at the lead's length
          const sp = Math.min(84, 30 + d * 0.6);
          const nx = a.x + (dx / d) * sp * dt, ny = a.y + (dy / d) * sp * dt;
          // simple obstacle slide: axis-separated like the player
          if (this.clearFor(a, nx, a.y)) a.x = nx;
          if (this.clearFor(a, a.x, ny)) a.y = ny;
          a.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
          a.state = 'walk';
          a.animT += dt * 6;
        } else {
          a.state = 'idle';
          a.animT += dt * 2.4;
        }
        // arrived in a pen -> become a farm animal
        const pen = this.penAt(a.x, a.y);
        if (pen) {
          a.led = false;
          a.wild = false;
          a.owned = true;
          a.habitat = null;
          a.homeKey = pen.key;
          a.home = pen.r;
          this.leadTarget = null;
          this.audio.play('coin');
          this.state.toast(`The ${a.species === 'cowB' ? 'cow' : a.species} settles into its new home!`);
        }
        continue;
      }

      // ---------- ambient behavior
      if (!onScreen) {
        // distant: advance timers only (cheap virtual sim)
        a.timer -= dt;
        if (a.timer <= 0) { a.state = 'idle'; a.timer = rng.range(3, 8); }
        continue;
      }

      a.timer -= dt;
      a.animT += dt * (a.state === 'walk' ? 6 : a.state === 'sleep' ? 0.8 : 2.4);

      if (a.timer <= 0) {
        const r = rng.next();
        const canSleep = a.species === 'pig';
        if (canSleep && a.state !== 'sleep' && r < 0.1) {
          a.state = 'sleep'; a.timer = rng.range(10, 20);
        } else if (r < 0.36) {
          a.state = 'idle'; a.timer = rng.range(2.5, 6);
        } else if (r < 0.72) {
          a.state = 'eat'; a.timer = rng.range(4, 9);
        } else {
          a.state = 'walk'; a.timer = rng.range(2, 5);
          if (a.home) {
            a.tx = rng.range(a.home.x0 + 0.8, a.home.x1 - 0.8) * TILE;
            a.ty = rng.range(a.home.y0 + 0.8, a.home.y1 - 0.8) * TILE;
          } else if (a.habitat) {
            const ang = rng.range(0, Math.PI * 2), rr = rng.range(0, a.habitat.r * 0.8);
            a.tx = (a.habitat.x + Math.cos(ang) * rr) * TILE;
            a.ty = (a.habitat.y + Math.sin(ang) * rr) * TILE;
          } else {
            a.tx = a.x + rng.range(-40, 40); a.ty = a.y + rng.range(-40, 40);
          }
        }
      }
      if (a.state === 'walk') {
        const dx = a.tx - a.x, dy = a.ty - a.y;
        const d = Math.hypot(dx, dy);
        if (d < 3) { a.state = 'idle'; a.timer = rng.range(1, 3); }
        else {
          let sp = a.species === 'chicken' ? 16 : a.species === 'pig' ? 13 : 10;
          if (a._habitatCalm) sp *= 0.55;
          const nx = a.x + dx / d * sp * dt, ny = a.y + dy / d * sp * dt;
          if (this.clearFor(a, nx, ny)) { a.x = nx; a.y = ny; }
          else { a.state = 'idle'; a.timer = rng.range(0.5, 1.5); }
          a.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
        }
      }
      if (onScreen) {
        a.voiceT -= dt;
        if (a.voiceT <= 0) {
          a.voiceT = rng.range(18, 75);
          const snd = { sheep: 'baa', cowB: 'moo', pig: 'oink', chicken: 'cluck' }[a.species];
          if (snd) this.audio.play(snd);
        }
      }
    }

    for (const k of this.koi) {
      k.turn -= dt;
      if (k.turn <= 0) { k.turn = rng.range(1.5, 4); k.targetAng = k.ang + rng.range(-1.6, 1.6); }
      if (k.targetAng !== undefined) k.ang += (k.targetAng - k.ang) * Math.min(1, dt * 1.5);
      k.x += Math.cos(k.ang) * k.speed * dt;
      k.y += Math.sin(k.ang) * k.speed * dt;
      const dx = k.x - k.blob.x * TILE, dy = k.y - k.blob.y * TILE;
      if (Math.hypot(dx, dy) > k.blob.r * TILE * 0.55) {
        k.targetAng = Math.atan2(-dy, -dx) + rng.range(-0.4, 0.4);
      }
    }
  }

  clearFor(a, nx, ny) {
    const tx = Math.floor(nx / TILE), ty = Math.floor(ny / TILE);
    if (tx < 1 || ty < 1 || tx >= MAP_W - 1 || ty >= MAP_H - 1) return false;
    if (this.world.solid[ty * MAP_W + tx]) return false;
    const hits = this.world.grid.query(nx - 24, ny - 24, nx + 24, ny + 24);
    for (const o of hits) {
      if (o.removed) continue;
      // a led animal may pass over its own kind; only hard obstacles block
      if (o.type === 'tree') {
        const dd = (o.x - nx) * (o.x - nx) + (o.y - ny) * (o.y - ny);
        if (dd < (o.collR + 4) * (o.collR + 4)) return false;
      } else if (o.coll) {
        // fences: allow crossing while led (the player guides it through the gate side)
        if (o.type === 'fence' && a.led) continue;
        if (o.coll.r !== undefined) {
          const dd = (o.x - nx) * (o.x - nx) + (o.y - ny) * (o.y - ny);
          if (dd < (o.coll.r + 4) * (o.coll.r + 4)) return false;
        } else if (nx + 4 > o.coll.x0 && nx - 4 < o.coll.x1 && ny + 4 > o.coll.y0 && ny - 4 < o.coll.y1) return false;
      }
    }
    return true;
  }

  // ---- save / load -------------------------------------------------------------
  serialize() {
    return this.animals.filter((a) => !a.scenery).map((a) => ({
      type: a.type, x: Math.round(a.x), y: Math.round(a.y),
      owned: a.owned, wild: a.wild || false, homeKey: a.homeKey || null,
    }));
  }
  restore(list) {
    // remove default wild herds, then rebuild from save
    this.animals = this.animals.filter((a) => a.scenery);
    for (const d of list) {
      const opts = { owned: d.owned, wild: d.wild };
      if (d.homeKey && this.world.homes[d.homeKey]) { opts.homeKey = d.homeKey; opts.home = this.world.homes[d.homeKey]; }
      else if (d.wild) {
        // reattach to nearest habitat
        let best = null, bestD = Infinity;
        for (const sp of this.world.wildSpawns) {
          const dd = Math.hypot(sp.x * TILE - d.x, sp.y * TILE - d.y);
          if (dd < bestD) { bestD = dd; best = sp; }
        }
        opts.habitat = best;
      }
      this.makeAnimal(d.type, d.x, d.y, opts);
    }
  }
}
