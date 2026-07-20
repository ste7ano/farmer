// Buildings are roof-first (true top-down, art bible §7). A parameterized gable
// roof generator produces tiled/plank/metal roofs with ridge, eaves, chimneys and
// skylights; buildings compose a main roof plus optional lean-to extensions.

import { Pix, makeCanvas, mix, shade } from '../gfx/px.js';
import { Rng, hash2 } from '../core/rng.js';
import { PAL, SHADOW_ALPHA } from './palette.js';

const ROOF_KITS = {
  terra: { light: PAL.terraLight, mid: PAL.terraMid, dark: PAL.terraDark, grid: true },
  slate: { light: PAL.slateLight, mid: PAL.slateMid, dark: PAL.slateDark, grid: true },
  metal: { light: PAL.metalLight, mid: PAL.metalMid, dark: PAL.metalDark, grid: false },
};

// Draw a gable roof into p at (x0,y0)-(x0+w,y0+h). Ridge runs along the long axis.
function drawRoof(p, x0, y0, w, h, kit, seed, opts = {}) {
  const vertRidge = opts.vertRidge !== undefined ? opts.vertRidge : w < h;
  const K = ROOF_KITS[kit];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x0 + x, py = y0 + y;
      let sunSide, distEave;
      if (vertRidge) {                 // ridge is vertical -> slopes face E/W
        sunSide = x >= w / 2;          // east slope catches upper-right sun
        distEave = Math.min(x, w - 1 - x);
      } else {                         // ridge horizontal -> slopes face N/S
        sunSide = y < h / 2;           // north slope catches the sun
        distEave = Math.min(y, h - 1 - y);
      }
      let col = sunSide ? K.light : K.mid;
      // eaves band
      if (distEave === 0) col = shade(K.dark, 0.9);
      else if (distEave === 1) col = K.dark;
      // gable ends slightly darker
      const distEnd = vertRidge ? Math.min(y, h - 1 - y) : Math.min(x, w - 1 - x);
      if (distEnd === 0) col = shade(col, 0.72);

      if (K.grid) {
        // tile courses: lines parallel to ridge every 4px, staggered joints every 3px
        const along = vertRidge ? y : x;
        const across = vertRidge ? x : y;
        if (across % 4 === 3) col = shade(col, 0.82);
        if ((along + (Math.floor(across / 4) % 2) * 2) % 4 === 3) col = shade(col, 0.88);
        // weathered tiles
        const hv = hash2(px, py, seed);
        if (hv < 0.025) col = mix(col, K.dark, 0.6);
        else if (hv > 0.985) col = mix(col, [255, 255, 255], 0.14);
      } else {
        // corrugated metal: stripes perpendicular to ridge
        const across = vertRidge ? y : x;
        if (across % 3 === 1) col = shade(col, 0.86);
        if (hash2(px, py, seed) < 0.02) col = mix(col, [120, 90, 70], 0.4); // rust flecks
      }
      p.put(px, py, col);
    }
  }
  // ridge with enhanced detail
  if (vertRidge) {
    const rx = x0 + Math.floor(w / 2);
    for (let y = 0; y < h; y++) {
      p.put(rx, y0 + y, K.dark);
      p.put(rx - 1, y0 + y, mix(K.light, [255, 255, 255], 0.20));
      // Subtle ridge cap highlight every few pixels
      if (y % 3 === 0) p.put(rx - 1, y0 + y, mix(K.light, [255, 255, 255], 0.28), 180);
    }
  } else {
    const ry = y0 + Math.floor(h / 2);
    for (let x = 0; x < w; x++) {
      p.put(x0 + x, ry, K.dark);
      p.put(x0 + x, ry - 1, mix(K.light, [255, 255, 255], 0.20));
      // Subtle ridge cap highlight every few pixels
      if (x % 3 === 0) p.put(x0 + x, ry - 1, mix(K.light, [255, 255, 255], 0.28), 180);
    }
  }
}

function drawChimney(p, x, y, seed) {
  p.fillRect(x, y, 5, 5, PAL.chimney);
  p.fillRect(x + 1, y + 1, 3, 3, shade(PAL.chimney, 0.75));
  p.fillRect(x + 2, y + 2, 1, 1, [40, 38, 34]);
  p.put(x, y, mix(PAL.chimney, [255, 255, 255], 0.28));
  p.put(x + 1, y, mix(PAL.chimney, [255, 255, 255], 0.16));
  // Brick texture hints
  if (hash2(x, y + 2, seed) < 0.5) p.put(x + 2, y + 2, shade(PAL.chimney, 0.92), 160);
  if (hash2(x, y + 3, seed + 1) < 0.5) p.put(x + 1, y + 3, shade(PAL.chimney, 0.92), 160);
  for (let i = 0; i < 5; i++) { // rim
    if (hash2(x + i, y, seed) < 0.5) p.put(x + i, y, shade(PAL.chimney, 1.14));
  }
}

function drawSkylight(p, x, y) {
  p.fillRect(x, y, 6, 4, PAL.slateDark);
  p.fillRect(x + 1, y + 1, 4, 2, [168, 198, 214]);
  p.put(x + 1, y + 1, [214, 232, 240]);
}

function bakeBuildingShadow(w, h) {
  const c = makeCanvas(w + 14, h + 14);
  const ctx = c.getContext('2d');
  ctx.fillStyle = `rgba(${PAL.shadow[0]},${PAL.shadow[1]},${PAL.shadow[2]},${SHADOW_ALPHA / 255})`;
  ctx.beginPath();
  // offset lower-left, slightly skewed like the reference
  ctx.moveTo(2, 10); ctx.lineTo(w + 2, 10); ctx.lineTo(w - 2, h + 12); ctx.lineTo(-2 + 4, h + 12);
  ctx.closePath();
  ctx.fill();
  return c;
}

function finish(p, seed, meta) {
  p.outline([44, 38, 30], 0.9, seed);
  return {
    canvas: p.toCanvas(),
    shadow: bakeBuildingShadow(p.w, p.h),
    w: p.w, h: p.h,
    ...meta,
  };
}

function genFarmhouse(seed) {
  const W = 78, H = 62, p = new Pix(W, H);
  drawRoof(p, 0, 0, 52, 62, 'terra', seed, { vertRidge: true });
  drawRoof(p, 52, 14, 26, 40, 'metal', seed + 5, { vertRidge: false });  // kitchen lean-to
  drawChimney(p, 38, 10, seed);
  drawSkylight(p, 12, 40);
  // porch step at south door
  p.fillRect(20, 59, 10, 3, PAL.woodMid);
  p.fillRect(20, 59, 10, 1, PAL.woodLight);
  return finish(p, seed, { id: 'farmhouse', door: { x: 25, y: 64 } });
}

function genBarn(seed) {
  const W = 92, H = 68, p = new Pix(W, H);
  drawRoof(p, 0, 0, 92, 54, 'terra', seed, { vertRidge: false });
  drawRoof(p, 10, 54, 72, 14, 'metal', seed + 3, { vertRidge: false }); // low south awning
  drawChimney(p, 76, 6, seed);
  drawSkylight(p, 30, 12); drawSkylight(p, 56, 12);
  return finish(p, seed, { id: 'barn', door: { x: 46, y: 70 } });
}

function genCoop(seed) {
  const W = 40, H = 34, p = new Pix(W, H);
  drawRoof(p, 0, 0, 40, 28, 'slate', seed, { vertRidge: false });
  // ramp
  p.fillRect(16, 28, 8, 6, PAL.woodMid);
  p.fillRect(16, 28, 8, 1, PAL.woodLight);
  p.fillRect(16, 33, 8, 1, PAL.woodDark);
  return finish(p, seed, { id: 'coop', door: { x: 20, y: 36 } });
}

function genShed(seed) {
  const W = 40, H = 36, p = new Pix(W, H);
  drawRoof(p, 0, 0, 40, 36, 'metal', seed, { vertRidge: true });
  return finish(p, seed, { id: 'shed', door: { x: 20, y: 38 } });
}

function genHouse(seed, variant) {
  const rng = new Rng(seed);
  const W = 56 + (variant % 2) * 8, H = 48 + (variant % 3) * 4;
  const p = new Pix(W, H);
  const kit = variant % 3 === 2 ? 'slate' : 'terra';
  drawRoof(p, 0, 0, W, H, kit, seed, { vertRidge: variant % 2 === 1 });
  drawChimney(p, rng.int(6, W - 12), rng.int(6, 12), seed);
  if (variant % 2 === 0) drawSkylight(p, rng.int(8, W - 16), H - 14);
  p.fillRect(Math.floor(W / 2) - 5, H - 3, 10, 3, PAL.woodMid);
  return finish(p, seed, { id: 'house' + variant, door: { x: Math.floor(W / 2), y: H + 2 } });
}

function genShop(seed) {
  const W = 68, H = 52, p = new Pix(W, H);
  drawRoof(p, 0, 0, 68, 40, 'slate', seed, { vertRidge: false });
  drawChimney(p, 54, 6, seed);
  // striped awning along the south front
  for (let x = 2; x < 66; x++)
    for (let y = 40; y < 50; y++) {
      const stripe = Math.floor(x / 5) % 2 === 0;
      let col = stripe ? [196, 88, 70] : [232, 222, 200];
      if (y === 40) col = shade(col, 0.8);
      if (y >= 48) col = shade(col, 0.85);
      p.put(x, y, col);
    }
  p.fillRect(30, 50, 10, 2, PAL.woodMid);
  return finish(p, seed, { id: 'shop', door: { x: 34, y: 54 } });
}

// ---------------------------------------------------------------- town set
// Commercial flat roofs with parapets, vents and AC units; town houses keep
// gabled roofs. All still top-down, same palette and outline language.
function drawFlatRoof(p, x0, y0, w, h, tone, seed) {
  const base = tone === 'warm' ? [172, 156, 134] : tone === 'dark' ? [110, 116, 124] : [148, 150, 148];
  const dark = shade(base, 0.8), lite = shade(base, 1.14);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let col = base;
      // gravel texture
      const hv = hash2(x0 + x, y0 + y, seed);
      if (hv < 0.08) col = dark;
      else if (hv > 0.94) col = lite;
      // parapet edge
      const e = Math.min(x, w - 1 - x, y, h - 1 - y);
      if (e === 0) col = shade(base, 0.62);
      else if (e === 1) col = lite;
      else if (e === 2) col = shade(base, 0.9);
      // gentle sun gradient
      if (x > w * 0.6 && e > 2) col = shade(col, 1.05);
      p.put(x0 + x, y0 + y, col);
    }
}

function drawACUnit(p, x, y, seed) {
  p.fillRect(x, y, 7, 6, PAL.metalMid);
  p.fillRect(x, y, 7, 1, PAL.metalLight);
  p.disc(x + 3, y + 3, 2, PAL.metalDark);
  p.disc(x + 3, y + 3, 1, PAL.metalMid);
  p.put(x + 6, y + 5, shade(PAL.metalDark, 0.8));
}

function drawRoofVent(p, x, y) {
  p.fillRect(x, y, 4, 3, PAL.metalLight);
  p.fillRect(x, y + 1, 4, 1, PAL.metalMid);
  p.put(x + 1, y + 3, PAL.metalDark);
}

function genShopTown(seed, w, h, tone, awning, opts = {}) {
  const p = new Pix(w, h + (awning ? 9 : 0));
  drawFlatRoof(p, 0, 0, w, h, tone, seed);
  const rng = new Rng(seed);
  drawACUnit(p, rng.int(6, w - 14), rng.int(5, h - 12), seed);
  if (w > 44) drawRoofVent(p, rng.int(6, w - 10), rng.int(h - 16, h - 8));
  if (opts.skylight) {
    for (let i = 0; i < 3; i++) drawSkylight(p, 8 + i * 10, Math.floor(h / 2) - 2);
  }
  if (awning) {
    for (let x = 2; x < w - 2; x++)
      for (let y = h; y < h + 8; y++) {
        const stripe = Math.floor(x / 5) % 2 === 0;
        let col = stripe ? awning : [234, 226, 206];
        if (y === h) col = shade(col, 0.78);
        if (y >= h + 6) col = shade(col, 0.86);
        p.put(x, y, col);
      }
    p.fillRect(Math.floor(w / 2) - 5, h + 8, 10, 1, PAL.woodMid);
  }
  return finish(p, seed, { door: { x: Math.floor(w / 2), y: h + (awning ? 11 : 3) }, ...opts });
}

function genTownHall(seed) {
  const W = 86, H = 62, p = new Pix(W, H);
  drawRoof(p, 0, 0, W, 50, 'slate', seed, { vertRidge: false });
  // central clock cupola
  p.disc(W / 2, 25, 8, PAL.stoneMid);
  p.disc(W / 2, 25, 6.4, PAL.stoneLight);
  p.disc(W / 2, 25, 3.4, [232, 226, 208]);
  p.put(W / 2, 24, PAL.uiInk); p.put(W / 2 + 1, 25, PAL.uiInk);
  drawChimney(p, 10, 8, seed);
  // grand entrance steps
  p.fillRect(W / 2 - 9, 50, 18, 4, PAL.stoneLight);
  p.fillRect(W / 2 - 11, 54, 22, 4, PAL.stoneMid);
  p.fillRect(W / 2 - 13, 58, 26, 4, PAL.stoneDark);
  return finish(p, seed, { id: 'townhall', door: { x: W / 2, y: H + 2 } });
}

function genGarage(seed) {
  const W = 60, H = 44, p = new Pix(W, H);
  drawRoof(p, 0, 0, W, 38, 'metal', seed, { vertRidge: false });
  // wide roller door apron at the south
  p.fillRect(6, 38, 30, 6, [130, 132, 136]);
  for (let x = 6; x < 36; x += 3) p.fillRect(x, 38, 1, 6, [110, 112, 116]);
  p.fillRect(42, 38, 12, 6, PAL.metalDark);
  return finish(p, seed, { id: 'garage', door: { x: 21, y: H + 2 } });
}

function genDealership(seed) {
  // showroom: big glass-front flat roof + service wing
  const W = 96, H = 58, p = new Pix(W, H);
  drawFlatRoof(p, 0, 0, 64, 50, 'light', seed);
  // glass atrium band across the front (reads as skylight strip)
  for (let x = 4; x < 60; x++)
    for (let y = 40; y < 48; y++) {
      let col = (x + y) % 7 < 3 ? [150, 190, 208] : [126, 168, 190];
      if (y === 40 || y === 47) col = [86, 96, 104];
      p.put(x, y, col);
    }
  drawFlatRoof(p, 64, 8, 32, 42, 'dark', seed + 7);
  drawACUnit(p, 70, 14, seed);
  drawACUnit(p, 20, 8, seed + 1);
  // rooftop sign panel
  p.fillRect(8, 2, 40, 8, [232, 224, 204]);
  p.fillRect(8, 2, 40, 1, [246, 240, 224]);
  p.fillRect(9, 9, 40, 1, [150, 142, 124]);
  p.fillRect(12, 4, 8, 4, PAL.uiAccent);          // logo block
  p.fillRect(23, 4, 20, 2, [120, 112, 96]);       // lettering band
  p.fillRect(23, 7, 14, 1, [150, 142, 124]);
  return finish(p, seed, { id: 'dealership', door: { x: 32, y: H + 4 } });
}

export function generateTownBuildings() {
  let s = 51000;
  return {
    grocery: genShopTown(s += 97, 64, 44, 'warm', [126, 152, 108], { id: 'grocery' }),
    cafe: genShopTown(s += 97, 44, 36, 'light', [196, 110, 88], { id: 'cafe' }),
    seedshop: genShopTown(s += 97, 52, 40, 'warm', [110, 140, 168], { id: 'seedshop' }),
    clinic: genShopTown(s += 97, 56, 42, 'light', null, { id: 'clinic', skylight: true }),
    townhall: genTownHall(s += 97),
    garage: genGarage(s += 97),
    dealership: genDealership(s += 97),
    apartments: [
      genShopTown(s += 97, 70, 52, 'dark', null, { id: 'apt0', skylight: true }),
      genShopTown(s += 97, 58, 56, 'warm', null, { id: 'apt1' }),
    ],
  };
}

export function generateBuildingLibrary() {
  let s = 22000;
  return {
    farmhouse: genFarmhouse(s += 97),
    barn: genBarn(s += 97),
    coop: genCoop(s += 97),
    shed: genShed(s += 97),
    houses: [genHouse(s += 97, 0), genHouse(s += 97, 1), genHouse(s += 97, 2), genHouse(s += 97, 3)],
    shop: genShop(s += 97),
  };
}
