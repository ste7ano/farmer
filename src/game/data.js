// Data-driven definitions: crops, items, tools, recipes, animals, vehicles,
// shop stock. Gameplay code reads these tables; no per-item logic elsewhere.

export const CROPS = {
  turnip:  { name: 'Turnip',  days: [1, 1, 1, 1], seedCost: 12,  sell: 34,  unlockDay: 0 },
  potato:  { name: 'Potato',  days: [1, 2, 1, 2], seedCost: 18,  sell: 58,  unlockDay: 0 },
  carrot:  { name: 'Carrot',  days: [1, 1, 2, 1], seedCost: 15,  sell: 46,  unlockDay: 0 },
  wheat:   { name: 'Wheat',   days: [1, 2, 2, 1], seedCost: 10,  sell: 40,  unlockDay: 3 },
  tomato:  { name: 'Tomato',  days: [2, 2, 2, 2], seedCost: 28,  sell: 92,  unlockDay: 6, regrow: 2 },
  pumpkin: { name: 'Pumpkin', days: [2, 2, 3, 3], seedCost: 45,  sell: 175, unlockDay: 10 },
};

export const ITEMS = {
  wood:     { name: 'Log',      sell: 3,  stack: 99 },
  plank:    { name: 'Plank',    sell: 2,  stack: 99 },
  stick:    { name: 'Stick',    sell: 1,  stack: 99 },
  stone:    { name: 'Stone',    sell: 4,  stack: 99 },
  fiber:    { name: 'Plant Fiber', sell: 1, stack: 99 },
  fish:     { name: 'River Fish', sell: 18, stack: 99 },
  rope:     { name: 'Rope',     sell: 6,  stack: 99 },
  charcoal: { name: 'Charcoal', sell: 14, stack: 99 },
  lead:     { name: 'Lead',     sell: 10, stack: 8, lead: true },
  egg:      { name: 'Egg',      sell: 22, stack: 99 },
  milk:     { name: 'Milk',     sell: 55, stack: 99 },
  fence:    { name: 'Fence Rail', sell: 4, stack: 99, placeable: 'fence' },
  path:     { name: 'Path Dirt',  sell: 1, stack: 99, placeable: 'path', cost: 3 },
  workbench:{ name: 'Workbench', sell: 10, stack: 4, placeable: 'workbench' },
  furnace:  { name: 'Furnace',   sell: 14, stack: 4, placeable: 'furnace' },
};
for (const [id, c] of Object.entries(CROPS)) {
  ITEMS['seed_' + id] = { name: c.name + ' Seeds', sell: Math.floor(c.seedCost * 0.5), stack: 99, seed: id };
  ITEMS['crop_' + id] = { name: c.name, sell: c.sell, stack: 99, edible: true, energy: 18 };
}

// two crafted tiers: 0 = wooden, 1 = stone
export const TOOLS = {
  hoe:    { name: 'Hoe',          energy: [4, 2.6],   tiers: ['Wooden', 'Stone'] },
  can:    { name: 'Watering Can', energy: [2, 2],     tiers: ['Tin', 'Tin'], area: [1, 1] },
  axe:    { name: 'Axe',          energy: [5, 3.4],   tiers: ['Wooden', 'Stone'], power: [1, 2] },
  pick:   { name: 'Pickaxe',      energy: [5, 3.4],   tiers: ['Wooden', 'Stone'], power: [1, 2] },
  scythe: { name: 'Scythe',       energy: [2, 1.4],   tiers: ['Wooden', 'Stone'] },
};

// ------------------------------------------------------------------ crafting
// unlock: 'start' | 'plank' | 'fiber' | 'stone' | 'bench' (needs placed workbench
// to CRAFT, discovery listed separately). station: null = hand, 'bench'.
export const RECIPES = [
  { id: 'plank',    name: 'Planks',        cat: 'BUILDING', out: { plank: 4 },  cost: { wood: 1 },              station: null,   unlock: 'start' },
  { id: 'stick',    name: 'Sticks',        cat: 'BUILDING', out: { stick: 4 },  cost: { plank: 2 },             station: null,   unlock: 'plank' },
  { id: 'rope',     name: 'Rope',          cat: 'UTILITY',  out: { rope: 1 },   cost: { fiber: 3 },             station: null,   unlock: 'fiber' },
  { id: 'workbench',name: 'Workbench',     cat: 'BUILDING', out: { workbench: 1 }, cost: { plank: 6, stick: 2 },station: null,   unlock: 'plank' },
  { id: 'axe_w',    name: 'Wooden Axe',    cat: 'TOOLS',    out: { tool_axe: 1 },   cost: { plank: 3, stick: 2 }, station: 'bench', unlock: 'bench', tool: ['axe', 0] },
  { id: 'pick_w',   name: 'Wooden Pickaxe',cat: 'TOOLS',    out: { tool_pick: 1 },  cost: { plank: 3, stick: 2 }, station: 'bench', unlock: 'bench', tool: ['pick', 0] },
  { id: 'hoe_w',    name: 'Wooden Hoe',    cat: 'TOOLS',    out: { tool_hoe: 1 },   cost: { plank: 2, stick: 2 }, station: 'bench', unlock: 'bench', tool: ['hoe', 0] },
  { id: 'scythe_w', name: 'Wooden Scythe', cat: 'TOOLS',    out: { tool_scythe: 1 },cost: { plank: 2, stick: 2 }, station: 'bench', unlock: 'bench', tool: ['scythe', 0] },
  { id: 'axe_s',    name: 'Stone Axe',     cat: 'TOOLS',    out: { tool_axe: 1 },   cost: { stone: 3, stick: 2 }, station: 'bench', unlock: 'stone', tool: ['axe', 1] },
  { id: 'pick_s',   name: 'Stone Pickaxe', cat: 'TOOLS',    out: { tool_pick: 1 },  cost: { stone: 3, stick: 2 }, station: 'bench', unlock: 'stone', tool: ['pick', 1] },
  { id: 'hoe_s',    name: 'Stone Hoe',     cat: 'TOOLS',    out: { tool_hoe: 1 },   cost: { stone: 2, stick: 2 }, station: 'bench', unlock: 'stone', tool: ['hoe', 1] },
  { id: 'scythe_s', name: 'Stone Scythe',  cat: 'TOOLS',    out: { tool_scythe: 1 },cost: { stone: 2, stick: 2 }, station: 'bench', unlock: 'stone', tool: ['scythe', 1] },
  { id: 'furnace',  name: 'Furnace',       cat: 'BUILDING', out: { furnace: 1 },  cost: { stone: 8 },           station: 'bench', unlock: 'stone' },
  { id: 'lead',     name: 'Lead',          cat: 'UTILITY',  out: { lead: 1 },   cost: { rope: 2, stick: 1 },    station: 'bench', unlock: 'bench' },
  { id: 'fence',    name: 'Fence Rails',   cat: 'FARMING',  out: { fence: 2 },  cost: { plank: 1, stick: 2 },   station: 'bench', unlock: 'bench' },
  { id: 'path',     name: 'Path Dirt',     cat: 'FARMING',  out: { path: 4 },   cost: { stone: 2 },             station: null,   unlock: 'stone' },
];

// furnace: input -> output, per-item smelt time (game-min); fuel burn values
export const SMELTS = {
  wood:  { out: 'charcoal', time: 40 },
  plank: { out: 'charcoal', time: 30 },
};
export const FUELS = { plank: 30, wood: 60, stick: 12, charcoal: 180 };

export const ANIMALS = {
  chicken: { name: 'Chicken', cost: 240,  product: 'egg',  home: 'coopYard', leadable: true },
  sheep:   { name: 'Sheep',   cost: 550,  product: null,   home: 'sheepPasture', leadable: true },
  cowB:    { name: 'Cow',     cost: 900,  product: 'milk', home: 'cowPasture', leadable: true },
  pig:     { name: 'Pig',     cost: 650,  product: null,   home: 'pigPen', leadable: true },
};

export const VEHICLES = {
  compact: {
    name: 'Vale Mini', price: 4200, maxSpeed: 215, accel: 150, turn: 2.6,
    desc: 'A cheerful little runabout. Perfect first car.',
    stats: { Speed: 2, Handling: 3, Charm: 3 },
  },
  sedan: {
    name: 'Meadow GT', price: 7800, maxSpeed: 275, accel: 185, turn: 2.2,
    desc: 'Smooth and quick on the long road to town.',
    stats: { Speed: 3, Handling: 2, Charm: 2 },
  },
  pickup: {
    name: 'Harvest 4x4', price: 9600, maxSpeed: 245, accel: 170, turn: 2.0,
    desc: 'A farmer\'s pride. Feels at home on dirt roads.',
    stats: { Speed: 2, Handling: 2, Charm: 3 },
  },
};

export const SHOP_STOCK = [
  { kind: 'seed', id: 'turnip' }, { kind: 'seed', id: 'potato' }, { kind: 'seed', id: 'carrot' },
  { kind: 'seed', id: 'wheat' }, { kind: 'seed', id: 'tomato' }, { kind: 'seed', id: 'pumpkin' },
  { kind: 'item', id: 'path', price: 3 },
  { kind: 'animal', id: 'chicken' }, { kind: 'animal', id: 'sheep' },
  { kind: 'animal', id: 'cowB' }, { kind: 'animal', id: 'pig' },
];

/** Per-shop catalogs keyed by building.shopId / interact zone shopId */
export const SHOP_CATALOGS = {
  general: SHOP_STOCK,
  farm_supply: [
    { kind: 'seed', id: 'turnip' }, { kind: 'seed', id: 'potato' }, { kind: 'seed', id: 'carrot' },
    { kind: 'seed', id: 'wheat' }, { kind: 'seed', id: 'tomato' }, { kind: 'seed', id: 'pumpkin' },
    { kind: 'item', id: 'path', price: 3 },
    { kind: 'animal', id: 'chicken' }, { kind: 'animal', id: 'sheep' },
    { kind: 'animal', id: 'cowB' }, { kind: 'animal', id: 'pig' },
  ],
  grocery: [
    { kind: 'seed', id: 'turnip' }, { kind: 'seed', id: 'potato' }, { kind: 'seed', id: 'carrot' },
    { kind: 'seed', id: 'tomato' }, { kind: 'item', id: 'path', price: 3 },
  ],
};

export function shopStockFor(shopId) {
  return SHOP_CATALOGS[shopId] || SHOP_STOCK;
}

export const DAY_LENGTH_SEC = 60 * 9;
export const DAY_START_H = 6, DAY_END_H = 26;
export const SAVE_KEY = 'aldervale.save';
export const SAVE_VERSION = 3;   // v3: world dressing pass changed gatherable ids
