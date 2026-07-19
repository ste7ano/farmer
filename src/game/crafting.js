// Crafting + stations. Recipes come from data.js; discovery is driven by simple
// progression flags (first wood, first fiber, first stone, workbench built).
// Placed workbenches unlock station recipes; furnaces smelt over game time.

import { RECIPES, SMELTS, FUELS, ITEMS } from './data.js';
import { TILE, MAP_W } from '../world/map.js';

export class Crafting {
  constructor(world, state, audio) {
    this.world = world;
    this.state = state;
    this.audio = audio;
    this.stations = [];      // {kind, tx, ty, prop}
    this.furnaces = [];      // {tx, ty, input, fuel, out, burnLeft, burnMax, progress, prop}
  }

  // ---- discovery -----------------------------------------------------------
  unlocked(recipe) {
    const f = this.state.flags;
    switch (recipe.unlock) {
      case 'start': return true;
      case 'plank': return f.gotWood;
      case 'fiber': return f.gotFiber;
      case 'stone': return f.gotStone;
      case 'bench': return f.benchBuilt;
      default: return false;
    }
  }

  visibleRecipes(atBench) {
    return RECIPES.filter((r) => this.unlocked(r) && (atBench || r.station === null));
  }

  nearWorkbench(px, py) {
    for (const s of this.stations) {
      if (s.kind !== 'workbench') continue;
      if (Math.hypot(s.tx * TILE + 8 - px, s.ty * TILE + 8 - py) < 42) return true;
    }
    return false;
  }

  canAfford(recipe) {
    for (const [id, n] of Object.entries(recipe.cost))
      if (this.state.countItem(id) < n) return false;
    return true;
  }

  craft(recipe) {
    const s = this.state;
    if (!this.canAfford(recipe)) { this.audio.play('error'); return false; }
    // never let outputs vanish into a full inventory (consuming cost frees slots,
    // so check fit as-if the cost is already gone: cost items always free >= what
    // the output needs for same-item recipes; a conservative direct check is fine)
    for (const [id, n] of Object.entries(recipe.out)) {
      if (!id.startsWith('tool_') && !s.canFit(id, n)) {
        s.toast('Not enough room in your bag.');
        this.audio.play('error');
        return false;
      }
    }
    for (const [id, n] of Object.entries(recipe.cost)) s.consumeItem(id, n);
    for (const [id, n] of Object.entries(recipe.out)) {
      if (id.startsWith('tool_')) {
        const tool = recipe.tool[0], tier = recipe.tool[1];
        s.toolTiers[tool] = Math.max(s.toolTiers[tool], tier);
        if (!s.hasToolItem(tool)) s.addItem('tool_' + tool, 1);
        s.toast(`Crafted ${recipe.name}.`);
      } else {
        s.addItem(id, n);
      }
    }
    if (recipe.id === 'workbench') s.flags.benchBuilt = true;
    this.audio.play('craft');
    return true;
  }

  // ---- placed stations -----------------------------------------------------
  placeStation(kind, tx, ty, propLib) {
    const spec = kind === 'workbench' ? propLib.workbench[0] : propLib.furnaceOff[0];
    const x = tx * TILE + 8, y = ty * TILE + 8;
    const prop = {
      type: 'prop', kind, spec, x, y, station: true,
      coll: { x0: x - spec.collW / 2, y0: y - spec.collH / 2, x1: x + spec.collW / 2, y1: y + spec.collH / 2 },
    };
    this.world.props.push(prop);
    this.world.grid.insert(prop, x - spec.w / 2, y - spec.h / 2, x + spec.w / 2, y + spec.h / 2);
    const st = { kind, tx, ty, prop };
    this.stations.push(st);
    if (kind === 'furnace') {
      const f = { tx, ty, input: null, fuel: null, out: null, burnLeft: 0, burnMax: 1, progress: 0, prop };
      this.furnaces.push(f);
      prop.furnace = f;
    }
    if (kind === 'workbench') this.state.flags.benchBuilt = true;
    this.state.chunksDirtyAt(x, y);   // bake its shadow
    this.audio.play('place');
    return st;
  }

  removeStation(prop) {
    this.world.grid.remove(prop);
    prop.removed = true;
    this.stations = this.stations.filter((s) => s.prop !== prop);
    this.furnaces = this.furnaces.filter((f) => f.prop !== prop);
  }

  stationAt(tx, ty) {
    return this.stations.find((s) => Math.abs(s.tx - tx) <= 1 && Math.abs(s.ty - ty) <= 1) || null;
  }

  // ---- furnace simulation (dt in game minutes) ------------------------------
  update(gameMin, propLib) {
    for (const f of this.furnaces) {
      const wasLit = f.burnLeft > 0;
      let remaining = gameMin;
      while (remaining > 0) {
        if (f.burnLeft <= 0) {
          // ignite new fuel only if there is something to smelt
          if (f.input && f.input.n > 0 && f.fuel && f.fuel.n > 0 && SMELTS[f.input.id]) {
            f.burnMax = FUELS[f.fuel.id] || 30;
            f.burnLeft = f.burnMax;
            f.fuel.n--;
            if (f.fuel.n <= 0) f.fuel = null;
          } else break;
        }
        const step = Math.min(remaining, f.burnLeft);
        f.burnLeft -= step;
        remaining -= step;
        if (f.input && f.input.n > 0 && SMELTS[f.input.id]) {
          f.progress += step;
          const need = SMELTS[f.input.id].time;
          while (f.progress >= need && f.input && f.input.n > 0) {
            f.progress -= need;
            const outId = SMELTS[f.input.id].out;
            if (!f.out) f.out = { id: outId, n: 0 };
            if (f.out.id === outId && f.out.n < (ITEMS[outId].stack || 99)) {
              f.out.n++;
              f.input.n--;
              if (f.input.n <= 0) { f.input = null; f.progress = 0; }
            } else break;
          }
        } else {
          f.progress = 0;
        }
      }
      const lit = f.burnLeft > 0;
      if (lit !== wasLit) {
        f.prop.spec = lit ? propLib.furnaceLit[0] : propLib.furnaceOff[0];
      }
      f.lit = lit;
    }
  }

  // ---- save / load -----------------------------------------------------------
  serialize() {
    return {
      stations: this.stations.map((s) => ({ kind: s.kind, tx: s.tx, ty: s.ty })),
      furnaces: this.furnaces.map((f) => ({
        tx: f.tx, ty: f.ty, input: f.input, fuel: f.fuel, out: f.out,
        burnLeft: f.burnLeft, burnMax: f.burnMax, progress: f.progress,
      })),
    };
  }
  restore(data, propLib) {
    if (!data) return;
    for (const s of data.stations || []) this.placeStation(s.kind, s.tx, s.ty, propLib);
    for (const fd of data.furnaces || []) {
      const f = this.furnaces.find((x) => x.tx === fd.tx && x.ty === fd.ty);
      if (f) Object.assign(f, { input: fd.input, fuel: fd.fuel, out: fd.out, burnLeft: fd.burnLeft, burnMax: fd.burnMax, progress: fd.progress });
    }
    this.update(0, propLib);
  }
}
