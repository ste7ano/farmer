// Central game state: inventory, money, energy, clock/day cycle, farming
// mutations (till/water/plant/harvest), world diffs and the versioned save.

import { CROPS, ITEMS, TOOLS, DAY_LENGTH_SEC, DAY_START_H, DAY_END_H, SAVE_KEY, SAVE_VERSION } from './data.js';
import { TILE, MAP_W, MAP_H, GROUND, ZONE } from '../world/map.js';
import { canFarmAt } from '../world/parcels.js';

// v1 saves predate the crafting/town update; the world layout also changed,
// so v1 tile indices no longer line up. Start those players fresh.
function migrateSave(data) {
  return null;
}

export class GameState {
  constructor(world, chunks, audio) {
    this.world = world;
    this.chunks = chunks;
    this.audio = audio;

    this.day = 1;
    this.timeMin = 6.5 * 60;             // minutes since midnight
    this.money = 150;
    this.energy = 100;
    this.maxEnergy = 100;

    this.toolTiers = { hoe: 0, can: 0, axe: 0, pick: 0, scythe: 0 };
    this.canWater = 8;
    this.canWaterMax = [8, 8];

    // start with almost nothing: a worn hoe, a tin can, a few seeds.
    // axe, pickaxe and scythe must be crafted (gather branches & wild grass first).
    this.inventory = new Array(30).fill(null);
    this.inventory[0] = { id: 'tool_hoe' };
    this.inventory[1] = { id: 'tool_can' };
    this.inventory[2] = { id: 'seed_turnip', n: 8 };
    this.inventory[3] = { id: 'seed_potato', n: 5 };
    this.hotbarSel = 0;

    // progression / recipe discovery flags
    this.flags = { gotWood: false, gotFiber: false, gotStone: false, benchBuilt: false };

    this.crops = new Map();              // tileIdx -> {id, stage, daysInStage, watered}
    this.placedPath = new Set();         // tileIdx
    this.placedFences = new Map();       // tileIdx -> {orient}
    this.removedTrees = new Set();
    this.removedRocks = new Set();       // depleted deposits (depId)
    this.removedGathers = new Set();     // gathered logs / wild grass (gatherId)
    this.depositHp = new Map();          // depId -> hp remaining
    this.tilledTiles = new Set();        // includes watered
    this.drops = [];                     // {item, x, y, t}
    this.animalsRef = null;              // wired by main (animal system)
    this.craftingRef = null;
    this.vehiclesRef = null;
    this.shipped = 0;                    // lifetime earnings for unlocks
    this.eggsReady = 0;

    this.dayJustEnded = false;
    this.messages = [];                  // transient HUD toasts
  }

  // ------------------------------------------------------------- inventory
  addItem(id, n = 1) {
    if (!id || n <= 0) return false;  // Safety check
    // discovery hooks
    if (id === 'wood' && !this.flags.gotWood) { this.flags.gotWood = true; this.toast('You can craft planks now (C).'); }
    if (id === 'fiber' && !this.flags.gotFiber) { this.flags.gotFiber = true; this.toast('Plant fiber... you could twist rope from this.'); }
    if (id === 'stone' && !this.flags.gotStone) { this.flags.gotStone = true; this.toast('Stone unlocks sturdier recipes.'); }
    const def = ITEMS[id];
    for (const s of this.inventory) {
      if (s && s.id === id && def && def.stack && s.n < def.stack) {
        const take = Math.min(n, def.stack - s.n);
        s.n += take; n -= take;
        if (n <= 0) return true;
      }
    }
    for (let i = 0; i < this.inventory.length; i++) {
      if (!this.inventory[i]) {
        this.inventory[i] = { id, n: Math.min(n, def?.stack || 1) };
        n -= this.inventory[i].n;
        if (n <= 0) return true;
      }
    }
    return false;
  }
  canFit(id, n = 1) {
    if (!id || n <= 0) return false;  // Safety check
    const def = ITEMS[id];
    let cap = 0;
    for (const s of this.inventory) {
      if (!s) cap += def?.stack || 1;
      else if (s.id === id && def?.stack) cap += Math.max(0, def.stack - (s.n || 1));
      if (cap >= n) return true;
    }
    return false;
  }
  removeSel(n = 1) {
    if (n <= 0) return;  // Safety check
    const s = this.inventory[this.hotbarSel];
    if (!s) return;
    if (s.n !== undefined) {
      s.n -= n;
      if (s.n <= 0) this.inventory[this.hotbarSel] = null;
    } else {
      this.inventory[this.hotbarSel] = null;
    }
  }
  countItem(id) {
    let n = 0;
    for (const s of this.inventory) if (s && s.id === id) n += s.n || 1;
    return n;
  }
  consumeItem(id, n) {
    for (let i = 0; i < this.inventory.length && n > 0; i++) {
      const s = this.inventory[i];
      if (!s || s.id !== id) continue;
      const take = Math.min(n, s.n || 1);
      n -= take;
      if (s.n !== undefined) {
        s.n -= take;
        if (s.n <= 0) this.inventory[i] = null;
      } else this.inventory[i] = null;
    }
  }
  hasToolItem(tool) {
    return this.inventory.some((s) => s && s.id === 'tool_' + tool);
  }
  toast(text) {
    this.messages.push({ text, t: 3.2 });
    if (this.messages.length > 4) this.messages.shift();
  }

  // ------------------------------------------------------------- clock
  tickTime(dt) {
    const minPerSec = (24 * 60) / DAY_LENGTH_SEC * (DAY_END_H - DAY_START_H) / 24;
    // scale so that one full active day (6:00-26:00) spans DAY_LENGTH_SEC
    this.timeMin += dt * ((DAY_END_H - DAY_START_H) * 60) / DAY_LENGTH_SEC;
    if (this.timeMin >= DAY_END_H * 60) {
      // passed out at 2am
      this.sleep(true);
    }
  }
  get hour() { return (this.timeMin / 60) % 24; }
  clockText() {
    let h = Math.floor(this.timeMin / 60) % 24;
    const m = Math.floor(this.timeMin % 60 / 10) * 10;
    const ap = h < 12 ? 'AM' : 'PM';
    let hh = h % 12; if (hh === 0) hh = 12;
    return `${hh}:${m.toString().padStart(2, '0')} ${ap}`;
  }

  sleep(collapsed = false) {
    // grow crops
    for (const [idx, c] of this.crops) {
      const def = CROPS[c.id];
      if (c.stage < 4 && c.watered) {
        c.daysInStage++;
        if (c.daysInStage >= def.days[c.stage]) { c.stage++; c.daysInStage = 0; }
      }
      c.watered = false;
      const g = this.world.ground[idx];
      if (g === GROUND.WATERED) this.setGround(idx, GROUND.TILLED);
    }
    // owned chickens lay eggs
    const hens = this.animalsRef ? this.animalsRef.animals.filter((a) => a.owned && a.species === 'chicken').length : 0;
    this.eggsReady += hens;
    this.day++;
    this.timeMin = DAY_START_H * 60;
    this.energy = collapsed ? Math.round(this.maxEnergy * 0.65) : this.maxEnergy;
    this.canWater = this.canWaterMax[this.toolTiers.can];
    this.dayJustEnded = true;
    this.save();
    this.toast(collapsed ? 'You collapsed from exhaustion...' : 'A new day begins.');
  }

  spendEnergy(v) {
    this.energy = Math.max(0, this.energy - v);
    return this.energy > 0;
  }

  // ------------------------------------------------------------- farming
  setGround(idx, g) {
    this.world.ground[idx] = g;
    this.chunks.markDirtyTile(idx % MAP_W, Math.floor(idx / MAP_W));
  }

  chunksDirtyAt(px, py) {
    this.chunks.markDirtyTile(Math.floor(px / TILE), Math.floor(py / TILE));
  }

  canTillAt(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return false;
    const idx = ty * MAP_W + tx;
    const w = this.world;
    if (w.solid[idx] || w.ground[idx] !== GROUND.GRASS) return false;
    if (!canFarmAt(w, this, tx, ty)) return false;
    const hits = w.grid.query(tx * TILE + 2, ty * TILE + 2, tx * TILE + 14, ty * TILE + 14);
    for (const o of hits) if (!o.removed && (o.type === 'tree' || o.coll)) return false;
    return true;
  }

  till(tx, ty) {
    const idx = ty * MAP_W + tx;
    this.setGround(idx, GROUND.TILLED);
    this.tilledTiles.add(idx);
    this.audio.play('hoe');
  }

  water(tx, ty) {
    const idx = ty * MAP_W + tx;
    const g = this.world.ground[idx];
    if (g !== GROUND.TILLED && g !== GROUND.WATERED) return false;
    if (this.canWater <= 0) { this.toast('Watering can is empty — refill at water.'); this.audio.play('error'); return false; }
    this.canWater--;
    this.setGround(idx, GROUND.WATERED);
    const c = this.crops.get(idx);
    if (c) c.watered = true;
    return true;
  }

  plant(tx, ty, cropId) {
    const idx = ty * MAP_W + tx;
    const g = this.world.ground[idx];
    if ((g !== GROUND.TILLED && g !== GROUND.WATERED) || this.crops.has(idx)) return false;
    this.crops.set(idx, { id: cropId, stage: 0, daysInStage: 0, watered: g === GROUND.WATERED });
    this.audio.play('plant');
    return true;
  }

  harvest(tx, ty) {
    const idx = ty * MAP_W + tx;
    const c = this.crops.get(idx);
    if (!c || c.stage < 4) return false;
    const def = CROPS[c.id];
    if (!this.canFit('crop_' + c.id)) { this.toast('Inventory is full.'); this.audio.play('error'); return false; }
    this.addItem('crop_' + c.id, 1);
    if (def.regrow) {
      c.stage = 3;
      c.daysInStage = -def.regrow + def.days[3];
    } else {
      this.crops.delete(idx);
    }
    this.audio.play('harvest');
    this.toast(`+1 ${def.name}`);
    return true;
  }

  // ------------------------------------------------------------- economy
  sellSelected() {
    const s = this.inventory[this.hotbarSel];
    if (!s) return;
    const def = ITEMS[s.id];
    if (!def || !def.sell || s.id.startsWith('tool_')) return;
    this.money += def.sell;
    this.shipped += def.sell;
    this.removeSel(1);
    this.audio.play('coin');
  }

  // ------------------------------------------------------------- save/load
  save() {
    try {
      const data = {
        v: SAVE_VERSION,
        day: this.day, timeMin: this.timeMin, money: this.money, energy: this.energy,
        toolTiers: this.toolTiers, canWater: this.canWater,
        inventory: this.inventory, hotbarSel: this.hotbarSel,
        flags: this.flags,
        crops: [...this.crops.entries()],
        placedPath: [...this.placedPath],
        placedFences: [...this.placedFences.entries()],
        removedTrees: [...this.removedTrees],
        removedRocks: [...this.removedRocks],
        removedGathers: [...this.removedGathers],
        depositHp: [...this.depositHp.entries()],
        tilled: [...this.tilledTiles].map((i) => [i, this.world.ground[i]]),
        shipped: this.shipped, eggsReady: this.eggsReady,
        player: this.playerPos ? [this.playerPos.x, this.playerPos.y] : null,
        crafting: this.craftingRef ? this.craftingRef.serialize() : null,
        animals: this.animalsRef ? this.animalsRef.serialize() : [],
        vehicles: this.vehiclesRef ? this.vehiclesRef.serialize() : [],
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch { /* storage unavailable; play session-only */ }
  }

  static hasSave() {
    try {
      const d = JSON.parse(localStorage.getItem(SAVE_KEY));
      return !!d && d.v === SAVE_VERSION;
    } catch { return false; }
  }
  static clearSave() {
    try { localStorage.removeItem(SAVE_KEY); } catch { }
  }

  load() {
    let data;
    try { data = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return false; }
    if (!data) return false;
    if (data.v !== SAVE_VERSION) data = migrateSave(data);
    if (!data) return false;
    try {
      this.day = data.day; this.timeMin = data.timeMin; this.money = data.money; this.energy = data.energy;
      this.toolTiers = data.toolTiers; this.canWater = data.canWater;
      this.inventory = data.inventory; this.hotbarSel = data.hotbarSel;
      this.flags = data.flags || this.flags;
      this.crops = new Map(data.crops);
      this.placedPath = new Set(data.placedPath);
      this.placedFences = new Map(data.placedFences);
      this.removedTrees = new Set(data.removedTrees);
      this.removedRocks = new Set(data.removedRocks);
      this.removedGathers = new Set(data.removedGathers || []);
      this.depositHp = new Map(data.depositHp || []);
      this.shipped = data.shipped || 0;
      this.eggsReady = data.eggsReady || 0;
      for (const [idx, g] of data.tilled) {
        this.world.ground[idx] = g;
        this.tilledTiles.add(idx);
      }
      // apply world removals / damage
      for (const t of this.world.trees) if (this.removedTrees.has(t.id)) { t.removed = true; this.world.grid.remove(t); }
      for (const p of this.world.props) {
        if (p.mineable && p.depId !== undefined) {
          if (this.removedRocks.has(p.depId)) { p.removed = true; this.world.grid.remove(p); }
          else if (this.depositHp.has(p.depId)) {
            p.hp = this.depositHp.get(p.depId);
            const stage = p.hp <= p.maxHp / 3 ? 2 : p.hp <= (p.maxHp * 2) / 3 ? 1 : 0;
            p.spec = p.stages[stage];
          }
        }
        if (p.gather && p.gatherId !== undefined && this.removedGathers.has(p.gatherId)) {
          p.removed = true;
          this.world.grid.remove(p);
        }
      }
      this.savedCrafting = data.crafting;
      this.savedAnimals = data.animals || [];
      this.savedVehicles = data.vehicles || [];
      this.savedPlayer = data.player;
      return true;
    } catch { return false; }
  }
}
