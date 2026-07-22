// Smooth-follow camera. Zoom is fixed at 3×; world draws 1:1 into an art buffer
// that is nearest-neighbor upscaled to the display (no fractional DPI shimmer).

import { WORLD_W, WORLD_H } from '../world/map.js';

export const ZOOM = 3;

export class Camera {
  constructor() {
    this.x = 0; this.y = 0;   // world px, top-left (integer art pixels)
    this.scale = 1;           // art-buffer draw scale (always 1)
    this.vw = 0; this.vh = 0; // view size in art px
    this.sw = 0; this.sh = 0; // display canvas size in CSS/buffer px
    this.activeZoom = ZOOM;   // play = 3; editor may zoom from ~fit-map up to 8x
  }

  // dw/dh must be exact multiples of activeZoom
  resize(dw, dh, zoom = this.activeZoom) {
    this.activeZoom = zoom;
    this.sw = dw;
    this.sh = dh;
    this.vw = dw / zoom;
    this.vh = dh / zoom;
    this.scale = 1;
  }

  follow(px, py, dt, snap = false) {
    const tx = px - this.vw / 2, ty = py - this.vh / 2;
    if (snap) { this.x = tx; this.y = ty; }
    else {
      const k = Math.min(1, dt * 7.5);
      this.x += (tx - this.x) * k;
      this.y += (ty - this.y) * k;
    }
    this.x = Math.max(0, Math.min(Math.max(0, WORLD_W - this.vw), this.x));
    this.y = Math.max(0, Math.min(Math.max(0, WORLD_H - this.vh), this.y));
    this.x = Math.round(this.x);
    this.y = Math.round(this.y);
  }

  rect() { return { x: this.x, y: this.y, w: this.vw, h: this.vh }; }
}
