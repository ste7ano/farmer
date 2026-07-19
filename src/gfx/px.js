// Low-level pixel-art surface. All sprites and tiles are authored through this:
// direct pixel writes into an ImageData buffer, then baked to a canvas once.

import { hash2 } from '../core/rng.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function parseHex(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export class Pix {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  clear() { this.data.fill(0); }

  put(x, y, rgb, a = 255) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    const d = this.data;
    if (a >= 255 || d[i + 3] === 0) {
      d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = Math.max(d[i + 3], a);
    } else {
      const t = a / 255;
      d[i] = d[i] * (1 - t) + rgb[0] * t;
      d[i + 1] = d[i + 1] * (1 - t) + rgb[1] * t;
      d[i + 2] = d[i + 2] * (1 - t) + rgb[2] * t;
      d[i + 3] = Math.min(255, d[i + 3] + a);
    }
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    const i = (y * this.w + x) * 4;
    const d = this.data;
    return d[i + 3] === 0 ? null : [d[i], d[i + 1], d[i + 2], d[i + 3]];
  }

  alpha(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.data[(y * this.w + x) * 4 + 3];
  }

  fillRect(x0, y0, w, h, rgb, a = 255) {
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) this.put(x, y, rgb, a);
  }

  disc(cx, cy, r, rgb, a = 255) {
    const r2 = r * r;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r2) this.put(x, y, rgb, a);
      }
  }

  ellipse(cx, cy, rx, ry, rgb, a = 255) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.put(x, y, rgb, a);
      }
  }

  line(x0, y0, x1, y1, rgb, a = 255) {
    x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.put(x0, y0, rgb, a);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  // Broken 1px outline around all opaque pixels. coverage 0..1 controls how
  // dashed it looks; seed varies the gaps per sprite (art bible §3).
  outline(rgb, coverage = 0.78, seed = 1) {
    const add = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.alpha(x, y) > 40) continue;
        const n = this.alpha(x, y - 1) > 40 || this.alpha(x, y + 1) > 40 ||
                  this.alpha(x - 1, y) > 40 || this.alpha(x + 1, y) > 40;
        if (n && hash2(x, y, seed) < coverage) add.push(x, y);
      }
    for (let i = 0; i < add.length; i += 2) this.put(add[i], add[i + 1], rgb, 235);
  }

  toCanvas() {
    const c = makeCanvas(this.w, this.h);
    const ctx = c.getContext('2d');
    const img = new ImageData(this.data, this.w, this.h);
    ctx.putImageData(img, 0, 0);
    return c;
  }
}

// Mix two [r,g,b] colors.
export function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function shade(rgb, f) {
  return [rgb[0] * f, rgb[1] * f, rgb[2] * f];
}
