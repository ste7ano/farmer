// Weather: daily condition, rain particle pool, drifting fog, day/night tint.

import { Rng, fbm2 } from '../core/rng.js';
import { DAY_START_H } from './data.js';

const MAX_DROPS = 340;

export class Weather {
  constructor(state, audio) {
    this.state = state;
    this.audio = audio;
    this.kind = 'clear';           // clear | cloudy | rain | storm | fog
    this.wind = 0.3;
    this.drops = [];
    for (let i = 0; i < MAX_DROPS; i++) this.drops.push({ x: 0, y: 0, v: 0, live: false, splash: 0 });
    this.fogT = 0;
    this.previewLock = false;
    this.rollDay(1);
  }

  rollDay(day) {
    if (this.previewLock) return; // editor weather preview must not be overwritten mid-session
    const rng = new Rng(881100 + day * 37);
    const r = rng.next();
    if (r < 0.52) this.kind = 'clear';
    else if (r < 0.72) this.kind = 'cloudy';
    else if (r < 0.87) this.kind = 'rain';
    else if (r < 0.94) this.kind = 'storm';
    else this.kind = 'fog';
    this.wind = rng.range(0.15, this.kind === 'storm' ? 1 : 0.6);
    this.rainLevel = this.kind === 'rain' ? 0.5 : this.kind === 'storm' ? 1 : 0;
  }

  /** Editor-only preview — locked until clearPreview(). */
  setPreview(kind) {
    this.previewLock = true;
    this.kind = kind;
    this.rainLevel = kind === 'rain' ? 0.5 : kind === 'storm' ? 1 : 0;
    if (kind === 'clear' || kind === 'fog' || kind === 'cloudy') {
      for (const d of this.drops) d.live = false;
    }
  }

  clearPreview() {
    if (!this.previewLock) return;
    this.previewLock = false;
    this.rollDay(this.state?.day || 1);
  }

  /** Authored weather-zone pocket (gameplay) — does not lock editor preview. */
  setLocal(kind) {
    if (this.previewLock) return;
    if (!this._savedKind) {
      this._savedKind = this.kind;
      this._savedRain = this.rainLevel;
    }
    this.kind = kind;
    this.rainLevel = kind === 'rain' ? 0.5 : kind === 'storm' ? 1 : 0;
  }

  clearLocal() {
    if (this.previewLock || !this._savedKind) return;
    this.kind = this._savedKind;
    this.rainLevel = this._savedRain;
    this._savedKind = null;
    this._savedRain = null;
  }

  // rain waters every tilled tile overnight-style, applied when day starts
  applyRainToFarm() {
    if (this.rainLevel <= 0) return;
    const s = this.state;
    for (const idx of s.tilledTiles) {
      if (s.world.ground[idx] === 3 /* TILLED */) s.setGround(idx, 4 /* WATERED */);
      const c = s.crops.get(idx);
      if (c) c.watered = true;
    }
  }

  update(dt, camRect) {
    if (this.rainLevel > 0) {
      const want = Math.floor(MAX_DROPS * this.rainLevel);
      let live = 0;
      for (const d of this.drops) {
        if (!d.live) continue;
        live++;
        if (d.splash > 0) {
          d.splash -= dt;
          if (d.splash <= 0) d.live = false;
          continue;
        }
        d.x += this.wind * 26 * dt;
        d.y += d.v * dt;
        if (d.y >= d.ey) d.splash = 0.12;
      }
      let spawn = Math.min(10, want - live);
      for (const d of this.drops) {
        if (spawn <= 0) break;
        if (d.live) continue;
        d.live = true; d.splash = 0;
        d.x = camRect.x + Math.random() * (camRect.w + 80) - 40;
        d.y = camRect.y - 20 + Math.random() * camRect.h * 0.3;
        d.ey = camRect.y + Math.random() * camRect.h;
        d.v = 300 + Math.random() * 120;
        spawn--;
      }
    } else {
      for (const d of this.drops) d.live = false;
    }
    this.fogT += dt * (0.5 + this.wind);
  }

  // ambience levels for the audio engine, given player context
  ambience(nearWater, inForest, hour) {
    const night = hour < 5.5 || hour > 20.5;
    const dawnDusk = (hour > 5 && hour < 8) || (hour > 18 && hour < 21);
    // nearWater is 0..1 proximity (not a hard on/off)
    const water = Math.max(0, Math.min(1, nearWater));
    return {
      wind: this.wind * (this.kind === 'storm' ? 1 : 0.7),
      water,
      rain: this.rainLevel,
      birds: night ? 0 : (inForest ? 1 : 0.45) * (this.rainLevel > 0 ? 0.15 : dawnDusk ? 1 : 0.6),
      crickets: night ? (this.rainLevel > 0 ? 0.2 : 0.8) : 0,
    };
  }

  // ------- day/night multiply tint (never a flat blue overlay: warm dawn/dusk,
  // cool but readable night, per art bible §14-15)
  lightTint(hour) {
    const stops = [
      [0.0, [96, 116, 172]],     // deep night
      [4.5, [96, 116, 172]],
      [6.0, [190, 168, 176]],    // pre-dawn violet
      [7.5, [255, 236, 210]],    // warm morning
      [10.0, [255, 255, 250]],   // clean day
      [15.5, [255, 253, 246]],
      [17.5, [255, 234, 198]],   // golden hour
      [19.0, [232, 182, 158]],   // sunset
      [20.5, [150, 144, 186]],   // dusk
      [22.0, [100, 120, 176]],   // night
      [24.0, [96, 116, 172]],
    ];
    let a = stops[0], b = stops[stops.length - 1];
    for (let i = 0; i < stops.length - 1; i++) {
      if (hour >= stops[i][0] && hour <= stops[i + 1][0]) { a = stops[i]; b = stops[i + 1]; break; }
    }
    const t = (hour - a[0]) / Math.max(0.001, b[0] - a[0]);
    let col = [
      a[1][0] + (b[1][0] - a[1][0]) * t,
      a[1][1] + (b[1][1] - a[1][1]) * t,
      a[1][2] + (b[1][2] - a[1][2]) * t,
    ];
    // overcast flattens the light
    if (this.kind === 'cloudy' || this.rainLevel > 0) {
      const g = (col[0] + col[1] + col[2]) / 3;
      const k = this.rainLevel > 0 ? 0.55 : 0.3;
      col = [col[0] + (g - col[0]) * k, col[1] + (g - col[1]) * k, col[2] + (g - col[2]) * k];
      col = col.map((c) => c * (this.rainLevel > 0 ? 0.88 : 0.95));
    }
    return col;
  }

  // how dark is it? 0 day .. 1 night (for window lights, fireflies)
  darkness(hour) {
    if (hour >= 7 && hour <= 17.5) return 0;
    if (hour >= 21 || hour < 4.5) return 1;
    if (hour < 7) return 1 - (hour - 4.5) / 2.5;
    return (hour - 17.5) / 3.5;
  }
}
