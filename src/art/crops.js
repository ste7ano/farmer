// Crop growth-stage sprites (top-down, drawn over tilled soil) and inventory
// item icons. Every stage is distinct artwork, not a scaled sprite (art bible / brief §8).

import { Pix, mix, shade } from '../gfx/px.js';
import { Rng, hash2 } from '../core/rng.js';
import { PAL } from './palette.js';

const LEAF = ['#3f6d2e', '#578f3b', '#6fae4a', '#8cc45c'].map((h) => {
  const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
});

// small leaf rosette helper
function rosette(p, cx, cy, r, n, seed, rampMax = 3) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + hash2(i, seed, 3) * 0.8;
    const lx = cx + Math.cos(a) * r, ly = cy + Math.sin(a) * r * 0.9;
    const tone = LEAF[1 + Math.floor(hash2(i, seed, 7) * rampMax)];
    p.line(cx, cy, Math.round(lx), Math.round(ly), tone);
    p.put(Math.round(lx), Math.round(ly), LEAF[Math.min(3, rampMax)]);
  }
  p.put(cx, cy, LEAF[0]);
}

function seedStage(seed) {
  const p = new Pix(16, 16);
  const rng = new Rng(seed);
  for (let i = 0; i < 4; i++) p.put(rng.int(4, 11), rng.int(4, 11), [206, 178, 128], 220);
  return p.toCanvas();
}

function sproutStage(seed) {
  const p = new Pix(16, 16);
  const rng = new Rng(seed);
  for (let i = 0; i < 3; i++) {
    const x = rng.int(4, 11), y = rng.int(4, 11);
    p.put(x, y, LEAF[2]); p.put(x, y - 1, LEAF[3]);
    if (rng.chance(0.5)) p.put(x + 1, y, LEAF[1]);
  }
  return p.toCanvas();
}

function genCropStages(def, seed) {
  const stages = [seedStage(seed), sproutStage(seed + 1)];
  // young
  {
    const p = new Pix(16, 16);
    rosette(p, 5, 6, 2.2, 4, seed + 2);
    rosette(p, 11, 10, 2.2, 4, seed + 3);
    stages.push(p.toCanvas());
  }
  // mature
  {
    const p = new Pix(16, 16);
    rosette(p, 5, 5, 3.2, 5, seed + 4);
    rosette(p, 11, 10, 3.4, 5, seed + 5);
    rosette(p, 6, 12, 2.4, 4, seed + 6);
    stages.push(p.toCanvas());
  }
  // ready: crop-specific payload
  {
    const p = new Pix(16, 16);
    def.ready(p, seed + 7);
    p.outline(PAL.foliageOutline, 0.45, seed);
    stages.push(p.toCanvas());
  }
  return stages;
}

export const CROP_ART_DEFS = {
  turnip: {
    ready(p, seed) {
      const spots = [[5, 5], [11, 6], [7, 11], [12, 12]];
      for (const [x, y] of spots) {
        rosette(p, x, y - 2, 2.6, 4, seed + x);
        p.disc(x, y, 1.9, [232, 228, 218]);
        p.put(x, y - 1, [186, 148, 190]);
        p.put(x - 1, y, [244, 242, 236]);
      }
    },
    color: [232, 228, 218],
  },
  potato: {
    ready(p, seed) {
      rosette(p, 5, 5, 3.4, 6, seed, 2);
      rosette(p, 11, 9, 3.6, 6, seed + 1, 2);
      rosette(p, 6, 12, 2.6, 5, seed + 2, 2);
      // small white blossoms signal readiness
      p.put(5, 4, PAL.flowerWhite); p.put(12, 8, PAL.flowerWhite); p.put(7, 12, PAL.flowerWhite);
    },
    color: [197, 164, 108],
  },
  carrot: {
    ready(p, seed) {
      const spots = [[5, 5], [10, 7], [6, 11], [12, 12]];
      for (const [x, y] of spots) {
        // feathery tops
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (i - 2) * 0.5;
          p.line(x, y, Math.round(x + Math.cos(a) * 3), Math.round(y + Math.sin(a) * 3), LEAF[2]);
        }
        p.put(x, y + 1, [222, 122, 50]);   // orange crown
        p.put(x - 1, y + 1, [200, 104, 40], 200);
      }
    },
    color: [222, 122, 50],
  },
  wheat: {
    ready(p, seed) {
      const rng = new Rng(seed);
      for (let i = 0; i < 12; i++) {
        const x = rng.int(2, 13), y0 = rng.int(6, 13);
        const h = rng.int(6, 9);
        const gold = [216, 178, 90], dark = [188, 148, 66];
        for (let j = 0; j < h; j++) p.put(x, y0 - j, j < 2 ? [148, 132, 70] : (hash2(x, j, seed) > 0.5 ? gold : dark), 240);
        p.put(x - 1, y0 - h, dark); p.put(x + 1, y0 - h + 1, dark);
        p.put(x, y0 - h - 1, gold);
      }
    },
    color: [216, 178, 90],
  },
  tomato: {
    ready(p, seed) {
      rosette(p, 5, 6, 3.4, 6, seed);
      rosette(p, 11, 10, 3.4, 6, seed + 1);
      const spots = [[4, 7], [7, 5], [11, 11], [13, 8], [6, 12]];
      for (const [x, y] of spots) {
        p.disc(x, y, 1.4, [206, 74, 58]);
        p.put(x, y - 1, [232, 108, 90]);
      }
    },
    color: [206, 74, 58],
  },
  pumpkin: {
    ready(p, seed) {
      rosette(p, 4, 4, 3, 5, seed);
      rosette(p, 12, 5, 2.6, 4, seed + 1);
      // one big pumpkin + a small one
      p.disc(8, 10, 3.6, [190, 106, 42]);
      p.disc(7, 9, 2.2, [214, 128, 56]);
      p.line(8, 7, 8, 13, [160, 88, 34], 190);
      p.line(5, 10, 11, 10, [160, 88, 34], 120);
      p.put(8, 6, [104, 122, 58]);
      p.disc(13, 12, 1.8, [190, 106, 42]);
      p.put(13, 11, [214, 128, 56]);
    },
    color: [214, 128, 56],
  },
};

// ---------------------------------------------------------------- item icons (12x12)
function iconCanvas(draw) {
  const p = new Pix(12, 12);
  draw(p);
  return p.toCanvas();
}

function seedPacketIcon(tint) {
  return iconCanvas((p) => {
    p.fillRect(2, 1, 8, 10, [226, 214, 188]);
    p.fillRect(2, 1, 8, 2, tint);
    p.fillRect(2, 10, 8, 1, [196, 182, 152]);
    p.disc(6, 6, 2.2, tint);
    p.put(5, 5, mix(tint, [255, 255, 255], 0.35));
    p.outline([92, 80, 62], 0.9, 3);
  });
}

function produceIcon(kind) {
  return iconCanvas((p) => {
    switch (kind) {
      case 'turnip':
        p.disc(6, 7, 3.4, [236, 232, 222]);
        p.ellipse(6, 5, 3, 1.6, [186, 148, 190]);
        p.put(5, 6, [248, 246, 240]);
        p.line(6, 3, 6, 1, LEAF[2]); p.line(4, 3, 5, 2, LEAF[1]); p.line(8, 3, 7, 2, LEAF[1]);
        p.put(6, 10, [186, 148, 190]);
        break;
      case 'potato':
        p.ellipse(6, 6, 4, 3, [197, 164, 108]);
        p.put(4, 5, [172, 140, 88]); p.put(8, 7, [172, 140, 88]); p.put(6, 6, [214, 184, 128]);
        break;
      case 'carrot':
        p.line(4, 9, 8, 3, [222, 122, 50]);
        p.line(5, 9, 8, 4, [200, 104, 40]);
        p.put(4, 10, [178, 90, 34]);
        p.line(8, 2, 10, 1, LEAF[2]); p.line(9, 3, 11, 3, LEAF[1]);
        break;
      case 'wheat':
        p.line(4, 10, 6, 2, [188, 148, 66]);
        p.line(7, 10, 7, 2, [216, 178, 90]);
        p.line(9, 10, 8, 3, [188, 148, 66]);
        p.put(6, 1, [216, 178, 90]); p.put(7, 1, [216, 178, 90]); p.put(8, 2, [216, 178, 90]);
        break;
      case 'tomato':
        p.disc(6, 7, 3.4, [206, 74, 58]);
        p.put(5, 6, [232, 108, 90]); p.put(4, 6, [232, 108, 90]);
        p.put(6, 3, LEAF[1]); p.put(5, 4, LEAF[2]); p.put(7, 4, LEAF[2]);
        break;
      case 'pumpkin':
        p.disc(6, 7, 3.8, [190, 106, 42]);
        p.line(6, 4, 6, 10, [160, 88, 34], 190);
        p.line(4, 5, 4, 9, [160, 88, 34], 120);
        p.line(8, 5, 8, 9, [160, 88, 34], 120);
        p.put(5, 5, [222, 138, 64]);
        p.fillRect(6, 2, 1, 2, [104, 122, 58]);
        break;
      case 'wood':
        p.fillRect(2, 4, 8, 2, PAL.woodMid); p.fillRect(2, 4, 8, 1, PAL.woodLight);
        p.fillRect(3, 7, 8, 2, PAL.woodDark); p.fillRect(3, 7, 8, 1, PAL.woodMid);
        p.put(2, 4, PAL.woodLight); p.put(10, 8, PAL.woodDark);
        break;
      case 'plank':
        p.fillRect(1, 3, 10, 3, PAL.woodLight);
        p.fillRect(1, 3, 10, 1, [196, 164, 122]);
        p.fillRect(1, 7, 10, 3, PAL.woodMid);
        p.fillRect(1, 7, 10, 1, PAL.woodLight);
        p.put(4, 4, PAL.woodMid); p.put(8, 8, PAL.woodDark);
        break;
      case 'stick':
        p.line(3, 10, 8, 2, PAL.woodMid);
        p.line(4, 10, 9, 3, PAL.woodLight);
        p.put(8, 2, PAL.woodDark);
        break;
      case 'fiber':
        for (let i = 0; i < 4; i++) {
          p.line(3 + i * 2, 10, 2 + i * 2, 2, i % 2 ? [150, 168, 88] : [122, 144, 70]);
        }
        p.line(2, 6, 9, 5, [104, 122, 58]);
        break;
      case 'fish':
        p.disc(6, 6, 3.2, [90, 140, 180]);
        p.disc(4, 6, 1.6, [120, 170, 200]);
        p.put(8, 5, [70, 110, 150]); p.put(8, 7, [70, 110, 150]);
        p.put(3, 5, [40, 40, 50]);
        break;
      case 'rope':
        p.disc(6, 6, 3.6, [188, 156, 108]);
        p.disc(6, 6, 1.8, PAL.uiPaper);
        for (let a = 0; a < Math.PI * 2; a += 0.7)
          p.put(Math.round(6 + Math.cos(a) * 2.8), Math.round(6 + Math.sin(a) * 2.8), [150, 120, 80]);
        break;
      case 'charcoal':
        p.disc(5, 7, 2.6, [52, 48, 46]);
        p.disc(8, 5, 2.2, [66, 62, 58]);
        p.put(4, 6, [88, 84, 80]); p.put(8, 4, [88, 84, 80]);
        break;
      case 'lead':
        p.line(2, 9, 5, 3, [188, 156, 108]);
        p.line(5, 3, 9, 4, [166, 136, 92]);
        p.disc(9, 6, 1.8, PAL.slateMid);
        p.put(9, 5, PAL.slateLight);
        break;
      case 'workbench':
        p.fillRect(2, 3, 8, 5, PAL.woodLight);
        p.fillRect(2, 3, 8, 1, [196, 164, 122]);
        p.fillRect(2, 6, 8, 2, PAL.woodMid);
        p.fillRect(2, 8, 2, 3, PAL.woodDark); p.fillRect(8, 8, 2, 3, PAL.woodDark);
        p.put(4, 4, PAL.slateMid); p.put(7, 5, PAL.woodDark);
        break;
      case 'furnace':
        p.fillRect(2, 2, 8, 9, PAL.stoneMid);
        p.fillRect(2, 2, 8, 1, PAL.stoneLight);
        p.fillRect(4, 6, 4, 4, [40, 34, 30]);
        p.put(5, 8, [214, 120, 50]); p.put(6, 8, [232, 160, 70]);
        p.put(3, 4, PAL.stoneDark); p.put(8, 3, PAL.stoneLight);
        break;
      case 'stone':
        p.disc(5, 7, 2.8, PAL.stoneMid); p.put(4, 6, PAL.stoneLight);
        p.disc(8, 5, 2, PAL.stoneLight); p.put(8, 5, [222, 218, 210]);
        break;
      case 'fence':
        p.fillRect(2, 3, 1, 7, PAL.woodMid); p.fillRect(9, 3, 1, 7, PAL.woodMid);
        p.fillRect(1, 4, 10, 1, PAL.woodLight); p.fillRect(1, 7, 10, 1, PAL.woodLight);
        break;
      case 'path':
        p.disc(6, 6, 4, PAL.pathMid);
        p.put(5, 5, PAL.pathLight); p.put(7, 7, PAL.pathWorn); p.put(4, 7, PAL.pathStone);
        break;
      case 'egg':
        p.ellipse(6, 6.5, 2.6, 3.2, [240, 232, 214]);
        p.put(5, 5, [250, 246, 236]);
        break;
      case 'milk':
        p.fillRect(4, 3, 5, 7, [232, 230, 224]);
        p.fillRect(4, 3, 5, 2, PAL.slateMid);
        p.fillRect(5, 2, 3, 1, PAL.slateLight);
        break;
    }
    p.outline([70, 60, 46], 0.7, 9);
  });
}

function toolIcon(kind, tier = 0) {
  // tier 0 = wooden head, tier 1 = stone head
  const metal = tier === 0 ? PAL.woodLight : PAL.stoneMid;
  const metalHi = tier === 0 ? [196, 164, 122] : PAL.stoneLight;
  return iconCanvas((p) => {
    switch (kind) {
      case 'hoe':
        p.line(3, 10, 8, 2, PAL.woodMid);
        p.fillRect(7, 1, 3, 2, metal); p.put(7, 1, metalHi);
        break;
      case 'can':
        p.fillRect(4, 5, 5, 5, metal);
        p.fillRect(4, 5, 5, 1, metalHi);
        p.line(3, 6, 1, 4, metal);
        p.put(1, 3, metalHi);
        p.line(9, 6, 10, 5, metal);
        break;
      case 'axe':
        p.line(4, 10, 8, 3, PAL.woodMid);
        p.fillRect(5, 1, 3, 4, metal);
        p.put(5, 1, metalHi); p.put(5, 2, metalHi);
        break;
      case 'pick':
        p.line(6, 10, 6, 3, PAL.woodMid);
        p.line(2, 4, 10, 4, metal);
        p.put(2, 5, metal); p.put(10, 5, metal); p.put(3, 4, metalHi);
        break;
      case 'scythe':
        p.line(7, 10, 7, 3, PAL.woodMid);
        p.line(7, 2, 2, 4, metal);
        p.put(6, 2, metalHi);
        break;
    }
    p.outline([70, 60, 46], 0.75, 4);
  });
}

export function generateCropArt() {
  const stages = {};
  let seed = 3300;
  for (const id of Object.keys(CROP_ART_DEFS)) {
    stages[id] = genCropStages(CROP_ART_DEFS[id], seed);
    seed += 97;
  }
  return stages;
}

export function generateItemIcons() {
  const icons = {};
  const tints = {
    turnip: [186, 148, 190], potato: [172, 140, 88], carrot: [222, 122, 50],
    wheat: [216, 178, 90], tomato: [206, 74, 58], pumpkin: [190, 106, 42],
  };
  for (const id of Object.keys(tints)) {
    icons['seed_' + id] = seedPacketIcon(tints[id]);
    icons['crop_' + id] = produceIcon(id);
  }
  for (const k of ['wood', 'stone', 'fence', 'path', 'egg', 'milk', 'plank', 'stick', 'fiber', 'fish', 'rope', 'charcoal', 'lead', 'workbench', 'furnace'])
    icons[k] = produceIcon(k);
  for (const t of ['hoe', 'can', 'axe', 'pick', 'scythe'])
    for (let tier = 0; tier < 2; tier++) icons[`tool_${t}_${tier}`] = toolIcon(t, tier);
  // the tin watering can keeps a metal look at both tiers
  icons['tool_can_0'] = icons['tool_can_1'] = (() => {
    const metal = PAL.slateMid, metalHi = PAL.slateLight;
    const p = new Pix(12, 12);
    p.fillRect(4, 5, 5, 5, metal);
    p.fillRect(4, 5, 5, 1, metalHi);
    p.line(3, 6, 1, 4, metal);
    p.put(1, 3, metalHi);
    p.line(9, 6, 10, 5, metal);
    p.outline([70, 60, 46], 0.75, 4);
    return p.toCanvas();
  })();
  return icons;
}
