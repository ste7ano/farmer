// Canvas UI: hand-drawn pixel panels, hotbar, clock, money, energy, inventory,
// shop and pause menu. Immediate-mode with mouse hit testing. No DOM, no emojis.

import { PAL } from '../art/palette.js';
import { ITEMS, CROPS, TOOLS, ANIMALS, SHOP_STOCK } from '../game/data.js';
import { Pix, makeCanvas } from '../gfx/px.js';

const C = (rgb) => `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;

// pre-baked 9-slice parchment panel pieces
function bakePanel() {
  const p = new Pix(24, 24);
  p.fillRect(2, 2, 20, 20, PAL.uiPaper);
  // wood frame
  for (let i = 0; i < 24; i++) {
    for (const [x, y] of [[i, 0], [i, 23], [0, i], [23, i]]) p.put(x, y, PAL.uiWoodDark);
    for (const [x, y] of [[i, 1], [i, 22], [1, i], [22, i]]) p.put(x, y, PAL.uiWood);
  }
  // inner shade + corner studs
  for (let i = 2; i < 22; i++) { p.put(i, 2, PAL.uiPaperDark); p.put(2, i, PAL.uiPaperDark); }
  for (const [x, y] of [[1, 1], [22, 1], [1, 22], [22, 22]]) p.put(x, y, PAL.uiGoldDark);
  return p.toCanvas();
}

function bakeSlot() {
  const p = new Pix(18, 18);
  p.fillRect(1, 1, 16, 16, PAL.uiPaperDark);
  for (let i = 0; i < 18; i++) {
    p.put(i, 0, PAL.uiWood); p.put(i, 17, [232, 220, 196]);
    p.put(0, i, PAL.uiWood); p.put(17, i, [232, 220, 196]);
  }
  p.put(0, 0, PAL.uiWoodDark); p.put(17, 17, [240, 230, 208]);
  return p.toCanvas();
}

function bakeCoin() {
  const p = new Pix(9, 9);
  p.disc(4, 4, 3.6, PAL.uiGoldDark);
  p.disc(4, 4, 2.9, PAL.uiGold);
  p.put(3, 3, [246, 228, 160]);
  p.put(2, 2, [232, 210, 140], 180);
  p.put(5, 5, PAL.uiGoldDark);
  p.put(4, 4, [196, 152, 76]);
  // Etched circle detail
  for (let a = 0; a < 8; a++) {
    const x = Math.round(4 + Math.cos(a * Math.PI / 4) * 2.2);
    const y = Math.round(4 + Math.sin(a * Math.PI / 4) * 2.2);
    p.put(x, y, PAL.uiGoldDark, 120);
  }
  p.outline([120, 90, 40], 0.9, 2);
  return p.toCanvas();
}

function bakeEnergyLeaf() {
  const p = new Pix(9, 9);
  p.disc(4, 5, 3, PAL.oak[3]);
  p.disc(5, 4, 2, PAL.oak[4]);
  // Leaf highlights
  p.put(5, 3, [Math.min(255, PAL.oak[4][0] + 25), Math.min(255, PAL.oak[4][1] + 25), Math.min(255, PAL.oak[4][2] + 15)]);
  p.put(3, 5, [Math.max(0, PAL.oak[3][0] - 15), Math.max(0, PAL.oak[3][1] - 15), Math.max(0, PAL.oak[3][2] - 10)]);
  p.line(4, 8, 5, 2, PAL.oak[1]);
  p.put(5, 5, PAL.oak[2], 200);
  p.outline(PAL.foliageOutline, 0.9, 3);
  return p.toCanvas();
}

function bakeDroplet() {
  const p = new Pix(7, 9);
  p.disc(3, 5, 2.6, PAL.waterMid);
  p.put(3, 1, PAL.waterMid); p.put(3, 2, PAL.waterMid);
  p.put(2, 4, PAL.waterRim);
  p.outline(PAL.shoreOutline, 0.9, 4);
  return p.toCanvas();
}

function bakeWeatherIcons() {
  const mk = (fn) => { const p = new Pix(12, 12); fn(p); return p.toCanvas(); };
  return {
    clear: mk((p) => {
      p.disc(6, 6, 3.4, PAL.uiGold);
      p.disc(5, 5, 1.6, [240, 220, 156]);
      for (let a = 0; a < 8; a++) {
        const x = 6 + Math.round(Math.cos(a * Math.PI / 4) * 5), y = 6 + Math.round(Math.sin(a * Math.PI / 4) * 5);
        p.put(x, y, PAL.uiGoldDark);
      }
    }),
    cloudy: mk((p) => {
      p.disc(4, 6, 2.6, [214, 214, 210]);
      p.disc(7, 5, 3, [230, 230, 226]);
      p.disc(9, 7, 2.2, [214, 214, 210]);
      p.fillRect(2, 7, 9, 2, [222, 222, 218]);
    }),
    rain: mk((p) => {
      p.disc(5, 4, 2.6, [180, 186, 196]);
      p.disc(8, 4, 2.4, [196, 200, 208]);
      p.fillRect(3, 4, 7, 2, [188, 192, 202]);
      p.put(4, 8, PAL.waterMid); p.put(6, 10, PAL.waterMid); p.put(8, 8, PAL.waterMid);
    }),
    storm: mk((p) => {
      p.disc(5, 4, 2.6, [130, 136, 150]);
      p.disc(8, 4, 2.4, [150, 154, 166]);
      p.fillRect(3, 4, 7, 2, [140, 144, 158]);
      p.put(6, 7, PAL.uiGold); p.put(5, 8, PAL.uiGold); p.put(6, 9, PAL.uiGold); p.put(5, 10, PAL.uiGold);
    }),
    fog: mk((p) => {
      for (let y = 3; y < 10; y += 2)
        for (let x = 2; x < 10; x++) if ((x + y) % 3 !== 0) p.put(x, y, [208, 210, 206]);
    }),
  };
}

export class UI {
  constructor(icons, cropArt) {
    this.icons = icons;
    this.cropArt = cropArt;
    this.panel = bakePanel();
    this.slot = bakeSlot();
    this.coin = bakeCoin();
    this.leaf = bakeEnergyLeaf();
    this.droplet = bakeDroplet();
    this.weatherIcons = bakeWeatherIcons();
    this.mode = 'title';          // title | play | inventory | shop | menu
    this.hot = null;
    this.clicks = [];
    this.shopTab = 'buy';
    this.shopScroll = 0;
  }

  // 9-slice
  drawPanel(ctx, x, y, w, h, s = 2) {
    const p = this.panel, e = 6 * s;
    const sx = (px, py, pw, ph, dx, dy, dw, dh) => ctx.drawImage(p, px, py, pw, ph, x + dx, y + dy, dw, dh);
    sx(0, 0, 6, 6, 0, 0, e, e); sx(18, 0, 6, 6, w - e, 0, e, e);
    sx(0, 18, 6, 6, 0, h - e, e, e); sx(18, 18, 6, 6, w - e, h - e, e, e);
    sx(6, 0, 12, 6, e, 0, w - 2 * e, e); sx(6, 18, 12, 6, e, h - e, w - 2 * e, e);
    sx(0, 6, 6, 12, 0, e, e, h - 2 * e); sx(18, 6, 6, 12, w - e, e, e, h - 2 * e);
    sx(6, 6, 12, 12, e, e, w - 2 * e, h - 2 * e);
  }

  text(ctx, str, x, y, size = 13, col = PAL.uiInk, align = 'left', bold = false) {
    ctx.font = `${bold ? '700' : '400'} ${size}px "Trebuchet MS", Verdana, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = C(col);
    ctx.fillText(str, x, y);
  }

  textShadow(ctx, str, x, y, size, col, align = 'left', bold = true) {
    ctx.font = `${bold ? '700' : '400'} ${size}px "Trebuchet MS", Verdana, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(28,26,20,0.75)';
    ctx.fillText(str, x + 1, y + 1);
    ctx.fillStyle = C(col);
    ctx.fillText(str, x, y);
  }

  button(ctx, mouse, x, y, w, h, label, size = 13) {
    const over = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
    const pressed = over && mouse.clicked;
    const offset = pressed ? 1 : 0;
    ctx.fillStyle = over ? C([130, 100, 70]) : C(PAL.uiWood);
    ctx.fillRect(x, y + offset, w, h);
    // Button highlight
    if (over) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(x + 2, y + offset + 2, w - 4, Math.max(1, h * 0.3));
    }
    ctx.strokeStyle = C(PAL.uiWoodDark);
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.fillStyle = C(over ? [255, 244, 220] : PAL.uiPaper);
    ctx.font = `700 ${size}px "Trebuchet MS", Verdana, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 1);
    return over && mouse.clicked;
  }

  itemIcon(id) {
    if (id.startsWith('tool_')) return this.icons[id + '_0'];   // tier resolved by caller when needed
    return this.icons[id];
  }

  drawItem(ctx, state, slotObj, x, y, size) {
    if (!slotObj) return;
    let icon;
    if (slotObj.id.startsWith('tool_')) {
      const tool = slotObj.id.slice(5);
      icon = this.icons[`tool_${tool}_${state.toolTiers[tool]}`];
    } else icon = this.icons[slotObj.id];
    if (icon) ctx.drawImage(icon, x, y, size, size);
    if (slotObj.n !== undefined && slotObj.n > 1) {
      this.textShadow(ctx, String(slotObj.n), x + size + 2, y + size - 10, 11, [255, 250, 235], 'right');
    }
  }
}
