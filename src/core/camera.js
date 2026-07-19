// Smooth-follow camera with pixel-snapped output and clamped world bounds.

import { WORLD_W, WORLD_H } from '../world/map.js';

export class Camera {
  constructor() {
    this.x = 0; this.y = 0;             // world px, top-left
    this.scale = 2;                     // screen px per art px
    this.targetScale = 2;
    this.vw = 0; this.vh = 0;           // view size in world px
    this.sw = 0; this.sh = 0;           // screen size
  }

  resize(sw, sh) {
    this.sw = sw; this.sh = sh;
    this.vw = sw / this.scale; this.vh = sh / this.scale;
  }

  zoom(dir) {
    const steps = [1.5, 2, 2.5, 3];
    let i = steps.indexOf(this.targetScale);
    if (i < 0) i = 1;
    i = Math.max(0, Math.min(steps.length - 1, i + dir));
    this.targetScale = steps[i];
  }

  follow(px, py, dt, snap = false) {
    // smooth scale
    if (Math.abs(this.scale - this.targetScale) > 0.001) {
      this.scale += (this.targetScale - this.scale) * Math.min(1, dt * 6);
      if (Math.abs(this.scale - this.targetScale) < 0.004) this.scale = this.targetScale;
      this.resize(this.sw, this.sh);
    }
    const tx = px - this.vw / 2, ty = py - this.vh / 2;
    if (snap) { this.x = tx; this.y = ty; }
    else {
      const k = Math.min(1, dt * 7.5);
      this.x += (tx - this.x) * k;
      this.y += (ty - this.y) * k;
    }
    this.x = Math.max(0, Math.min(WORLD_W - this.vw, this.x));
    this.y = Math.max(0, Math.min(WORLD_H - this.vh, this.y));
  }

  rect() { return { x: this.x, y: this.y, w: this.vw, h: this.vh }; }
}
