// Player: movement with world collision, facing, tool actions, animation state.

import { TILE, MAP_W, MAP_H, GROUND, ZONE, fieldAt } from '../world/map.js';
import { CROPS, ITEMS, TOOLS } from './data.js';

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // N E S W

export class Player {
  constructor(world, state, audio) {
    this.world = world;
    this.state = state;
    this.audio = audio;
    this.x = 48 * TILE; this.y = 56 * TILE;
    const sp = world.editorMarkers?.find((m) => m.type === 'playerSpawn')
      || (world.sourceDoc?.meta?.playerSpawn && {
        x: world.sourceDoc.meta.playerSpawn[0],
        y: world.sourceDoc.meta.playerSpawn[1],
      });
    if (sp) { this.x = sp.x; this.y = sp.y; }
    this.dir = 2;
    this.speed = 62;
    this.runSpeed = 100;
    this.moving = false;
    this.running = false;
    this.animT = 0;
    this.action = null;        // {tool, t, dur, applied}
    this.radius = 4.2;
  }

  get tileX() { return Math.floor(this.x / TILE); }
  get tileY() { return Math.floor(this.y / TILE); }

  facingTile() {
    const [dx, dy] = DIRS[this.dir];
    const fx = this.x + dx * 13, fy = this.y + dy * 13;
    return { tx: Math.floor(fx / TILE), ty: Math.floor(fy / TILE), fx, fy };
  }

  update(dt, input) {
    if (this.action) {
      this.action.t += dt;
      if (this.action.t >= this.action.dur * 0.5 && !this.action.applied) {
        this.action.applied = true;
        this.applyAction();
      }
      if (this.action.t >= this.action.dur) this.action = null;
      this.moving = false;
      return;
    }

    let mx = 0, my = 0;
    if (input.down('KeyW') || input.down('ArrowUp')) my -= 1;
    if (input.down('KeyS') || input.down('ArrowDown')) my += 1;
    if (input.down('KeyA') || input.down('ArrowLeft')) mx -= 1;
    if (input.down('KeyD') || input.down('ArrowRight')) mx += 1;
    this.moving = mx !== 0 || my !== 0;
    this.running = this.moving && (input.down('ShiftLeft') || input.down('ShiftRight')) && this.state.energy > 4;

    if (this.moving) {
      const len = Math.hypot(mx, my);
      mx /= len; my /= len;
      // facing follows dominant axis
      if (Math.abs(mx) > Math.abs(my)) this.dir = mx > 0 ? 1 : 3;
      else this.dir = my > 0 ? 2 : 0;
      const sp = (this.running ? this.runSpeed : this.speed) * (this.state.energy <= 0 ? 0.6 : 1);
      this.tryMove(mx * sp * dt, my * sp * dt);
      this.animT += dt * (this.running ? 11 : 7.5);
      // footsteps
      const g = this.world.ground[this.tileY * MAP_W + this.tileX];
      const surf = g === GROUND.PATH || g === GROUND.PEN ? 'path' : (g === GROUND.TILLED || g === GROUND.WATERED || g === GROUND.ROWS) ? 'soil' : 'grass';
      this.audio.footstep(surf, this.running);
    } else {
      this.animT = 0;
    }
  }

  tryMove(dx, dy) {
    // axis-separated movement for wall sliding
    // if already stuck inside something, allow moves that reduce overlap
    const stuck = !this.clear(this.x, this.y);
    if (dx !== 0) {
      const nx = this.x + dx;
      if (this.clear(nx, this.y) || (stuck && this._overlapScore(nx, this.y) < this._overlapScore(this.x, this.y)))
        this.x = nx;
    }
    if (dy !== 0) {
      const ny = this.y + dy;
      if (this.clear(this.x, ny) || (stuck && this._overlapScore(this.x, ny) < this._overlapScore(this.x, this.y)))
        this.y = ny;
    }
    this.x = Math.max(8, Math.min((this.world.isInterior ? this.world.w : MAP_W) * TILE - 8, this.x));
    this.y = Math.max(8, Math.min((this.world.isInterior ? this.world.h : MAP_H) * TILE - 8, this.y));
  }

  /** Rough penetration score — lower is freer. Used to crawl out when stuck. */
  _overlapScore(nx, ny) {
    const r = this.radius;
    let score = 0;
    const hits = this.world.grid.query(nx - 40, ny - 40, nx + 40, ny + 40);
    for (const o of hits) {
      if (o.removed) continue;
      if (o.type === 'tree') {
        const d = Math.hypot(o.x - nx, o.y - ny);
        const pen = o.collR + r - d;
        if (pen > 0) score += pen;
      } else if (o.coll) {
        if (o.coll.r !== undefined) {
          const d = Math.hypot(o.x - nx, o.y - ny);
          const pen = o.coll.r + r - d;
          if (pen > 0) score += pen;
        } else {
          const cx = Math.max(o.coll.x0, Math.min(o.coll.x1, nx));
          const cy = Math.max(o.coll.y0, Math.min(o.coll.y1, ny));
          const d = Math.hypot(cx - nx, cy - ny);
          const pen = r - d;
          if (pen > 0) score += pen + 1;
        }
      }
    }
    return score;
  }

  clear(nx, ny) {
    const r = this.radius;
    const mw = this.world.isInterior ? this.world.w : MAP_W;
    const mh = this.world.isInterior ? this.world.h : MAP_H;
    for (const [ox, oy] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
      const tx = Math.floor((nx + ox) / TILE), ty = Math.floor((ny + oy) / TILE);
      if (tx < 0 || ty < 0 || tx >= mw || ty >= mh) return false;
      if (this.world.solid[ty * mw + tx]) return false;
    }
    const hits = this.world.grid.query(nx - 40, ny - 40, nx + 40, ny + 40);
    for (const o of hits) {
      if (o.removed) continue;
      if (o.type === 'tree') {
        const dd = (o.x - nx) * (o.x - nx) + (o.y - ny) * (o.y - ny);
        const rr = o.collR + r;
        if (dd < rr * rr) return false;
      } else if (o.coll) {
        if (o.coll.r !== undefined) {
          const dd = (o.x - nx) * (o.x - nx) + (o.y - ny) * (o.y - ny);
          const rr = o.coll.r + r;
          if (dd < rr * rr) return false;
        } else {
          if (nx + r > o.coll.x0 && nx - r < o.coll.x1 && ny + r > o.coll.y0 && ny - r < o.coll.y1) return false;
        }
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- actions
  useSelected() {
    const s = this.state;
    const slot = s.inventory[s.hotbarSel];
    if (!slot) return;
    const id = slot.id;

    if (id.startsWith('tool_')) {
      const tool = id.slice(5);
      const tier = s.toolTiers[tool];
      if (s.energy <= 0) { s.toast('Too exhausted...'); this.audio.play('error'); return; }
      this.action = { tool, t: 0, dur: tool === 'can' ? 0.55 : 0.45, applied: false };
      return;
    }
    const def = ITEMS[id];
    if (def?.seed) {
      const { tx, ty } = this.facingTile();
      if (s.plant(tx, ty, def.seed)) s.removeSel(1);
      return;
    }
    if (def?.edible) {
      s.energy = Math.min(s.maxEnergy, s.energy + def.energy);
      s.removeSel(1);
      this.audio.play('eat');
      s.toast(`Ate ${def.name} (+${def.energy} energy)`);
      return;
    }
    if (def?.placeable === 'fence') this.placeFence();
    else if (def?.placeable === 'path') this.placePath();
    else if (def?.placeable === 'workbench' || def?.placeable === 'furnace') this.placeStation(def.placeable);
  }

  // does anything with an actual collision shape overlap this tile (with margin)?
  tileBlocked(tx, ty, margin = 2) {
    const x0 = tx * TILE - margin, y0 = ty * TILE - margin;
    const x1 = tx * TILE + TILE + margin, y1 = ty * TILE + TILE + margin;
    const hits = this.world.grid.query(x0 - 16, y0 - 16, x1 + 16, y1 + 16);
    for (const o of hits) {
      if (o.removed) continue;
      const r = o.type === 'tree' ? o.collR : o.coll?.r;
      if (r !== undefined) {
        const cx = Math.max(x0, Math.min(x1, o.x)), cy = Math.max(y0, Math.min(y1, o.y));
        if ((o.x - cx) * (o.x - cx) + (o.y - cy) * (o.y - cy) < r * r) return true;
      } else if (o.coll) {
        if (x1 > o.coll.x0 && x0 < o.coll.x1 && y1 > o.coll.y0 && y0 < o.coll.y1) return true;
      }
    }
    return false;
  }

  placeStation(kind) {
    const s = this.state;
    let { tx, ty } = this.facingTile();
    // never place on the tile you're standing on (edge-of-tile facing glitch)
    if (tx === this.tileX && ty === this.tileY) {
      const [dx, dy] = DIRS[this.dir];
      tx += dx; ty += dy;
    }
    if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) {
      this.audio.play('error'); s.toast('Can\'t place that here.'); return;
    }
    const idx = ty * MAP_W + tx;
    const w = this.world;
    const g = w.ground[idx];
    if (w.solid[idx] || (g !== GROUND.GRASS && g !== GROUND.PATH) || s.crops.has(idx) || s.placedFences.has(idx)) {
      this.audio.play('error'); s.toast('Can\'t place that here.'); return;
    }
    if (this.tileBlocked(tx, ty)) { this.audio.play('error'); s.toast('Too crowded — clear some space first.'); return; }
    this.crafting.placeStation(kind, tx, ty, this.propLib);
    s.removeSel(1);
    this.ejectFromStations();
    if (kind === 'workbench') s.toast('Workbench placed. New recipes unlocked!');
    else s.toast('Furnace built. Feed it wood and something to smelt.');
  }

  /** Push the player out of any overlapping station collider (workbench/furnace). */
  ejectFromStations() {
    if (this.clear(this.x, this.y)) return;
    for (let dist = 4; dist <= 28; dist += 4) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const nx = this.x + dx * dist, ny = this.y + dy * dist;
        if (this.clear(nx, ny)) {
          this.x = nx; this.y = ny;
          return;
        }
      }
    }
  }

  // small stone chips fly on pickaxe impact (handled by main particle list)
  spawnDebris(x, y) {
    if (!this.particles) return;
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 4, y: y - 3 + (Math.random() - 0.5) * 2,
        vx: Math.cos(a) * (20 + Math.random() * 35), vy: -35 - Math.random() * 45,
        g: 180, t: 0, life: 0.45 + Math.random() * 0.3,
        col: Math.random() < 0.5 ? '#9d9a93' : '#7f7c76', size: Math.random() < 0.35 ? 2 : 1,
      });
    }
  }

  // wood chips from chopping
  spawnWoodChips(x, y) {
    if (!this.particles) return;
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 4, y: y - 2,
        vx: Math.cos(a) * (18 + Math.random() * 28), vy: -25 - Math.random() * 35,
        g: 160, t: 0, life: 0.4 + Math.random() * 0.25,
        col: Math.random() < 0.5 ? '#b4955e' : '#9a7e4e', size: 1,
      });
    }
  }

  // soil puffs from hoeing
  spawnSoilPuff(x, y) {
    if (!this.particles) return;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 6, y: y,
        vx: Math.cos(a) * (10 + Math.random() * 15), vy: -15 - Math.random() * 20,
        g: 120, t: 0, life: 0.3 + Math.random() * 0.2,
        col: Math.random() < 0.5 ? '#6d5d47' : '#5a4d3a', size: 1,
      });
    }
  }

  applyAction() {
    const s = this.state;
    const tool = this.action.tool;
    const tier = s.toolTiers[tool];
    const { tx, ty, fx, fy } = this.facingTile();
    const idx = ty * MAP_W + tx;
    const spend = () => s.spendEnergy(TOOLS[tool].energy[tier]);

    switch (tool) {
      case 'hoe': {
        const c = s.crops.get(idx);
        if (c && c.stage < 4) {
          s.crops.delete(idx); s.setGround(idx, GROUND.TILLED);
          this.audio.play('hoe'); spend();
          this.spawnSoilPuff(fx, fy);
          return;
        }
        if (s.canTillAt(tx, ty)) {
          s.till(tx, ty); spend();
          this.spawnSoilPuff(fx, fy);
        }
        else if (s.placedPath.has(idx)) {
          s.placedPath.delete(idx); s.setGround(idx, GROUND.GRASS);
          this.audio.play('hoe'); spend();
          this.spawnSoilPuff(fx, fy);
        }
        else this.audio.play('error');
        return;
      }
      case 'can': {
        if (fieldAt(this.world.waterF, fx, fy) > 0 || this.nearWaterTile(tx, ty)) {
          s.canWater = s.canWaterMax[tier];
          this.audio.play('refill');
          s.toast('Watering can refilled.');
          return;
        }
        const area = TOOLS.can.area[tier];
        let watered = 0;
        const half = Math.floor(area / 2);
        for (let dy = -half; dy <= half; dy++)
          for (let dx = -half; dx <= half; dx++) {
            const xx = tx + dx, yy = ty + dy;
            if (xx < 0 || yy < 0 || xx >= MAP_W || yy >= MAP_H) continue;
            if (s.water(xx, yy)) watered++;
          }
        if (watered > 0) { this.audio.play('water'); spend(); }
        return;
      }
      case 'axe': {
        const tree = this.findTarget('tree');
        if (tree) {
          tree.hp -= TOOLS.axe.power[tier];
          this.audio.play('chop');
          tree.shakeT = 0.25;
          spend();
          this.spawnWoodChips(tree.x, tree.y - tree.spec.h * 0.3);
          if (tree.hp <= 0) {
            tree.removed = true;
            s.removedTrees.add(tree.id);
            this.world.grid.remove(tree);
            const wood = Math.max(2, Math.round(tree.spec.size / 12));
            if (!s.addItem('wood', wood)) s.toast('Bag full — some wood was left behind.');
            s.toast(`+${wood} Wood`);
            this.audio.play('chopFall');
            // stump remains, chunk rebake clears the baked shadow
            const st = this.world.addPropFn('stump', tree.x, tree.y);
            this.world.grid.insert(st, tree.x - 7, tree.y - 7, tree.x + 7, tree.y + 7);
            s.chunksDirtyAt(tree.x, tree.y);
            // extra wood chips on fall
            for (let i = 0; i < 3; i++) this.spawnWoodChips(tree.x + (Math.random() - 0.5) * 12, tree.y);
          }
        } else this.audio.play('error');
        return;
      }
      case 'pick': {
        const rock = this.findTarget('rock');
        if (rock) {
          rock.hp -= TOOLS.pick.power[tier];
          this.audio.play('mine');
          rock.shakeT = 0.18;
          this.spawnDebris(rock.x, rock.y);
          spend();
          if (rock.hp <= 0) {
            rock.removed = true;
            if (rock.depId !== undefined) s.removedRocks.add(rock.depId);
            this.world.grid.remove(rock);
            const n = rock.yield || 3;
            if (!s.addItem('stone', n)) s.toast('Bag full — some stone was left behind.');
            s.toast(`+${n} Stone`);
            this.audio.play('rockBreak');
            s.chunksDirtyAt(rock.x, rock.y);
          } else if (rock.stages) {
            // chip a little stone off each hit, swap to the damaged artwork
            if (rock.hp % 2 === 0) { s.addItem('stone', 1); s.toast('+1 Stone'); }
            if (rock.depId !== undefined) s.depositHp.set(rock.depId, rock.hp);
            const stage = rock.hp <= rock.maxHp / 3 ? 2 : rock.hp <= (rock.maxHp * 2) / 3 ? 1 : 0;
            if (rock.spec !== rock.stages[stage]) {
              rock.spec = rock.stages[stage];
              s.chunksDirtyAt(rock.x, rock.y);   // shadow shrinks with the rock
            }
          }
        } else if (s.placedFences.has(idx)) {
          this.removeFence(idx);
          spend();
        } else this.audio.play('error');
        return;
      }
      case 'scythe': {
        let got = false;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = tx + dx, yy = ty + dy;
            if (xx >= 0 && yy >= 0 && xx < MAP_W && yy < MAP_H && s.harvest(xx, yy)) got = true;
          }
        // wild grass falls to the scythe too
        const wg = this.findTarget('wildgrass');
        if (wg) {
          wg.removed = true;
          if (wg.gatherId !== undefined) s.removedGathers.add(wg.gatherId);
          this.world.grid.remove(wg);
          s.addItem(wg.gather.item, wg.gather.n);
          s.toast(`+${wg.gather.n} ${ITEMS[wg.gather.item].name}`);
          this.audio.play('rustle');
          got = true;
        }
        if (got) spend();
        return;
      }
    }
  }

  nearWaterTile(tx, ty) {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = tx + dx, yy = ty + dy;
        if (xx >= 0 && yy >= 0 && xx < MAP_W && yy < MAP_H &&
          this.world.ground[yy * MAP_W + xx] === GROUND.WATER) return true;
      }
    return false;
  }

  findTarget(kind) {
    const { fx, fy } = this.facingTile();
    const hits = this.world.grid.query(fx - 22, fy - 22, fx + 22, fy + 22);
    let best = null, bestD = 24 * 24;
    for (const o of hits) {
      if (o.removed) continue;
      if (kind === 'tree' && o.type !== 'tree') continue;
      if (kind === 'rock' && !(o.type === 'prop' && o.mineable)) continue;
      if (kind === 'wildgrass' && o.kind !== 'wildgrass') continue;
      if (kind === 'gather' && !o.gather) continue;
      const dd = (o.x - fx) * (o.x - fx) + (o.y - fy) * (o.y - fy);
      if (dd < bestD) { bestD = dd; best = o; }
    }
    return best;
  }

  // hand-gather fallen branches and wild grass (pre-tool progression)
  tryGather() {
    const s = this.state;
    const o = this.findTarget('gather');
    if (!o) return false;
    if (!s.canFit(o.gather.item, o.gather.n)) { s.toast('Inventory is full.'); this.audio.play('error'); return true; }
    o.removed = true;
    if (o.gatherId !== undefined) s.removedGathers.add(o.gatherId);
    this.world.grid.remove(o);
    s.addItem(o.gather.item, o.gather.n);
    s.toast(`+${o.gather.n} ${ITEMS[o.gather.item].name}`);
    this.audio.play('pickup');
    if (o.kind === 'log') s.chunksDirtyAt(o.x, o.y);
    return true;
  }

  placeFence() {
    const s = this.state;
    const { tx, ty } = this.facingTile();
    const idx = ty * MAP_W + tx;
    const w = this.world;
    if (w.solid[idx] || s.placedFences.has(idx) || w.ground[idx] === GROUND.WATER || s.crops.has(idx)) { this.audio.play('error'); return; }
    if (this.tileBlocked(tx, ty, 0)) { this.audio.play('error'); s.toast('Something is in the way.'); return; }
    // orientation: connect to horizontal neighbours if present
    const orient = (s.placedFences.has(idx - 1) || s.placedFences.has(idx + 1)) ? 'h'
      : (s.placedFences.has(idx - MAP_W) || s.placedFences.has(idx + MAP_W)) ? 'v' : 'h';
    const f = { type: 'fence', style: 'wood', orient, tx, ty, x: tx * TILE, y: ty * TILE, placed: true };
    const x0 = f.x + (orient === 'h' ? 0 : 5), y0 = f.y + (orient === 'h' ? 5 : 0);
    f.coll = { x0, y0, x1: f.x + (orient === 'h' ? 16 : 11), y1: f.y + (orient === 'h' ? 11 : 16) };
    w.grid.insert(f, f.coll.x0, f.coll.y0, f.coll.x1, f.coll.y1);
    w.fences.push(f);
    s.placedFences.set(idx, { orient });
    s.removeSel(1);
    this.audio.play('place');
  }

  removeFence(idx) {
    const s = this.state;
    const w = this.world;
    const i = w.fences.findIndex((f) => f.placed && f.ty * MAP_W + f.tx === idx);
    if (i >= 0) {
      w.grid.remove(w.fences[i]);
      w.fences.splice(i, 1);
    }
    s.placedFences.delete(idx);
    s.addItem('fence', 1);
    this.audio.play('pickup');
  }

  placePath() {
    const s = this.state;
    const { tx, ty } = this.facingTile();
    const idx = ty * MAP_W + tx;
    const w = this.world;
    if (w.solid[idx] || w.ground[idx] !== GROUND.GRASS) { this.audio.play('error'); return; }
    s.placedPath.add(idx);
    s.setGround(idx, GROUND.PATH);
    // strengthen the path field locally so the baker renders it organically
    const FW = MAP_W + 1;
    for (let dy = 0; dy <= 1; dy++)
      for (let dx = 0; dx <= 1; dx++) {
        const ci = (ty + dy) * FW + (tx + dx);
        w.pathF[ci] = Math.max(w.pathF[ci], 0.72);
      }
    for (const [dx, dy] of [[-1, 0], [2, 0], [0, -1], [0, 2], [-1, -1], [2, 2], [-1, 2], [2, -1]]) {
      const cx = tx + dx, cy = ty + dy;
      if (cx >= 0 && cy >= 0 && cx <= MAP_W && cy <= MAP_H) {
        const ci = cy * FW + cx;
        w.pathF[ci] = Math.max(w.pathF[ci], 0.3);
      }
    }
    s.chunksDirtyAt(tx * TILE, ty * TILE);
    s.removeSel(1);
    this.audio.play('place');
  }
}
