// Alder Vale — bootstrap, game loop, rendering pipeline, screens.

import { generateTreeLibrary } from './art/trees.js';
import { generatePropLibrary } from './art/props.js';
import { generateBuildingLibrary, generateTownBuildings } from './art/buildings.js';
import { generatePlayerSprites, generateAnimalSprites, generateVillagerSprites, generateVehicleSprites } from './art/chars.js';
import { generateCropArt, generateItemIcons } from './art/crops.js';
import { buildWorld, TILE, MAP_W, MAP_H, GROUND, ZONE, fieldAt, WORLD_W, WORLD_H } from './world/map.js';
import { ChunkManager, CHUNK_PX, CHUNKS_X, CHUNKS_Y } from './world/chunks.js';
import { Input } from './core/input.js';
import { Camera, ZOOM } from './core/camera.js';
import { AudioEngine } from './core/audio.js';
import { GameState } from './game/state.js';
import { Player } from './game/player.js';
import { AnimalSystem } from './game/animals.js';
import { Crafting } from './game/crafting.js';
import { TownSystem } from './game/town.js';
import { VehicleSystem } from './game/vehicle.js';
import { Weather } from './game/weather.js';
import { UI } from './ui/hud.js';
import { CROPS, ITEMS, TOOLS, ANIMALS, SHOP_STOCK, shopStockFor, RECIPES, VEHICLES, SMELTS, FUELS } from './game/data.js';
import { deliveryLot, rebuildBuildingInteract } from './world/stamp.js';
import { canFarmAt, unlockParcel, parcelAt, inSpecialZone } from './world/parcels.js';
import { hash2 } from './core/rng.js';
import { PAL } from './art/palette.js';
import {
  captureWorldDocument, instantiateWorld, loadWorldDocument, saveWorldDocument,
  clearWorldDocument, createEmptyWorld, loadWorldBackup, listWorldBackups,
} from './world/document.js';
import { instantiateInterior, findMarker, createInteriorDoc, linkBuildingInterior } from './world/interiors.js';
import { MapEditor } from './editor/editor.js';

const worldCanvas = document.getElementById('world');
const worldCtx = worldCanvas.getContext('2d', { alpha: false });
const canvas = document.getElementById('ui');          // UI / input surface (display px)
const uiCtx = canvas.getContext('2d', { alpha: true });
let ctx = worldCtx;            // active draw context (world pass vs UI pass)
let surface = worldCanvas;     // active surface for fullscreen fills

let art, world, chunks, input, cam, audio, state, player, animals, weather, ui, animalArt, playerArt;
let villagerArt, vehicleArt, crafting, town, vehicles;
let queryBuf = [];
let particles = [];                    // debris, smoke
let fadeAlpha = 0, fading = null;      // sleep fade
let sleepPending = false;
let running = true;
let editor = null;
let editorZoom = ZOOM;
let playtestFromEditor = false;
let interiorScene = null; // { id, world, returnPos, exteriorWorld }

function boot() {
  const townB = generateTownBuildings();
  art = {
    trees: generateTreeLibrary(),
    props: generatePropLibrary(),
    buildings: {
      ...generateBuildingLibrary(),
      grocery: townB.grocery, cafe: townB.cafe, seedshop: townB.seedshop,
      clinic: townB.clinic, townhall: townB.townhall, garage: townB.garage,
      dealership: townB.dealership, apt0: townB.apartments[0], apt1: townB.apartments[1],
    },
    crops: generateCropArt(),
    icons: generateItemIcons(),
  };
  playerArt = generatePlayerSprites();
  animalArt = generateAnimalSprites();
  villagerArt = generateVillagerSprites(11);
  vehicleArt = generateVehicleSprites();

  // shop icons for live animals, rendered from their sprites
  for (const t of ['chicken', 'sheep', 'cowB', 'pig']) {
    const set = animalArt[t].dirs[2];
    const fr = (set.idle && set.idle[0]) || set.walk[0];
    const c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const s = Math.min(16 / fr.width, 16 / fr.height);
    g.drawImage(fr, (16 - fr.width * s) / 2, (16 - fr.height * s) / 2, fr.width * s, fr.height * s);
    art.icons['animal_' + t] = c;
  }

  world = createGameWorld(art.trees, art.props, art.buildings);

  chunks = new ChunkManager(world);
  input = new Input(canvas);
  cam = new Camera();
  audio = new AudioEngine();
  ui = new UI(art.icons, art.crops);
  editor = new MapEditor({});
  bindEditor();

  resize();
  window.addEventListener('resize', resize);

  startNewOrIdle();
  document.getElementById('boot').style.opacity = '0';
  requestAnimationFrame(loop);
}

/** Load edited official map if present; otherwise bake from buildWorld and seed storage.
 *  buildWorld() is SEED GENERATION only — never called during normal New Game after a save exists. */
function createGameWorld(treeLib, propLib, buildingLib) {
  const saved = loadWorldDocument();
  if (saved) {
    const sizeOk = saved.meta?.mapW === MAP_W && saved.meta?.mapH === MAP_H;
    if (!sizeOk) {
      console.warn('[world] Saved map size mismatch — rebuilding official seed',
        saved.meta?.mapW, 'x', saved.meta?.mapH, '→', MAP_W, 'x', MAP_H);
    } else {
      try {
        const w = instantiateWorld(saved, treeLib, propLib, buildingLib);
        ensureDefaultInteriors(w);
        console.info('[world] Loaded official map from storage:', saved.meta?.name);
        return w;
      } catch (e) {
        console.warn('[world] Failed to load saved map, rebuilding', e);
      }
    }
  }
  const w = buildWorld(treeLib, propLib, buildingLib);
  ensureDefaultInteriors(w);
  const spawn = [48 * TILE, 56 * TILE];
  const doc = captureWorldDocument(w, { name: 'Official Starting Map', playerSpawn: spawn });
  w.sourceDoc = doc;
  w.editorMarkers = w.editorMarkers?.length ? w.editorMarkers : [
    { type: 'playerSpawn', x: spawn[0], y: spawn[1] },
    { type: 'vehicleDelivery', x: 134 * TILE, y: 72 * TILE },
  ];
  try { saveWorldDocument(doc, { backup: false }); } catch (_) { /* first-run quota */ }
  return w;
}

function rebuildWorldFromDoc(doc) {
  world = instantiateWorld(doc, art.trees, art.props, art.buildings);
  chunks = new ChunkManager(world);
  bindEditor();
}

function setEditorZoom(z) {
  const minZ = editorMinZoom();
  const maxZ = 8;
  // snap to 0.05 steps so wheel feels smooth without float noise
  editorZoom = Math.max(minZ, Math.min(maxZ, Math.round(+z * 20) / 20));
  if (editor) editor.ctx.editorZoom = editorZoom;
  resize();
}

/** Smallest zoom that still shows the full map (with a little margin). */
function editorMinZoom() {
  const pad = 0.92;
  const zx = window.innerWidth / WORLD_W;
  const zy = window.innerHeight / WORLD_H;
  return Math.max(0.12, Math.min(zx, zy) * pad);
}

function enterEditor() {
  audio.ensure();
  ui.mode = 'editor';
  editorZoom = 2;
  resize();
  if (!world.sourceDoc) {
    world.sourceDoc = captureWorldDocument(world, { name: 'Official Starting Map' });
  }
  if (!world.editorMarkers?.length) {
    world.editorMarkers = [
      { type: 'playerSpawn', x: 48 * TILE, y: 56 * TILE },
      { type: 'vehicleDelivery', x: 134 * TILE, y: 72 * TILE },
    ];
  }
  ensureDefaultInteriors(world);
  bindEditor();
  editor.enter();
}

/** Seed linked farmhouse interior if the official map has none yet. */
function ensureDefaultInteriors(w) {
  w.interiors = w.interiors || {};
  const fh = w.buildings.find((b) => b.key === 'farmhouse');
  if (fh && !fh.interiorId) {
    linkBuildingInterior(w, fh, w.interiors, { interiorId: 'farmhouse_int', name: 'Farmhouse Interior' });
    rebuildBuildingInteract(w, fh);
  }
  if (!w.farmParcels?.length) {
    w.farmParcels = [{
      id: 'farm_core', name: 'Home Farm', kind: 'owned',
      x: 32 * TILE, y: 30 * TILE, w: 40 * TILE, h: 40 * TILE,
      unlocked: true,
    }, {
      id: 'farm_expand_e', name: 'East Field', kind: 'expandable',
      x: 72 * TILE, y: 30 * TILE, w: 22 * TILE, h: 40 * TILE,
      unlocked: false, cost: 500, unlockFlag: 'farmExpandE',
    }];
  }
}

function exitEditor() {
  if (editor.dirty) editor.save(true);
  weather?.clearPreview?.();
  editor.exit();
  editorZoom = ZOOM;
  resize();
  ui.mode = 'title';
}

function startPlaytest(x, y) {
  playtestFromEditor = true;
  weather?.clearPreview?.();
  // Always capture the LIVE editor world so playtest matches what you see
  // (even if Save was skipped). Persist so New Game / reload stay in sync.
  const spawnMarker = world.editorMarkers?.find((m) => m.type === 'playerSpawn');
  const doc = captureWorldDocument(world, {
    name: world.sourceDoc?.meta?.name || 'Official Starting Map',
    playerSpawn: spawnMarker
      ? [spawnMarker.x, spawnMarker.y]
      : world.sourceDoc?.meta?.playerSpawn ?? null,
  });
  try {
    saveWorldDocument(doc);
    world.sourceDoc = doc;
    if (editor) editor.dirty = false;
  } catch (_) { /* quota — still playtest from captured doc */ }
  editor.exit();
  editorZoom = ZOOM;
  resize();
  rebuildWorldFromDoc(doc);
  startNewOrIdle();
  player.x = x; player.y = y;
  cam.follow(player.x, player.y, 1, true);
  ui.mode = 'play';
  state.toast('Playtest — Esc returns to editor');
}

function endPlaytest() {
  playtestFromEditor = false;
  enterEditor();
  if (editor.playtestReturn) {
    cam.x = editor.playtestReturn.camX;
    cam.y = editor.playtestReturn.camY;
  }
}

function resetOfficialMap() {
  clearWorldDocument();
  world = buildWorld(art.trees, art.props, art.buildings);
  world.editorMarkers = [
    { type: 'playerSpawn', x: 48 * TILE, y: 56 * TILE },
    { type: 'vehicleDelivery', x: 134 * TILE, y: 72 * TILE },
  ];
  ensureDefaultInteriors(world);
  const doc = captureWorldDocument(world, { name: 'Official Starting Map', playerSpawn: [48 * TILE, 56 * TILE] });
  world.sourceDoc = doc;
  try { saveWorldDocument(doc, { backup: false }); } catch (_) {}
  chunks = new ChunkManager(world);
  startNewOrIdle();
  bindEditor();
  editor.history.clear();
  editor.dirty = false;
  editor.toast('Reset to default official map');
  cam.x = 40 * TILE; cam.y = 40 * TILE;
}

function bindEditor() {
  editor.bind({
    art, world, chunks, input, cam, audio, ui, state, weather,
    uiCtx, uiCanvas: canvas, worldCtx,
    editorZoom, setEditorZoom, startPlaytest, exitEditor, resetOfficialMap,
    loadEditorMap, newBlankMap,
  });
}

function loadEditorMap(doc, { persist = true } = {}) {
  rebuildWorldFromDoc(doc);
  if (persist) {
    try { saveWorldDocument(doc); } catch (_) {}
  }
  startNewOrIdle();
  bindEditor();
  editor.enter();
  ui.mode = 'editor';
}

function newBlankMap() {
  const base = createEmptyWorld();
  base.editorMarkers = [{ type: 'playerSpawn', x: 40 * TILE, y: 40 * TILE }];
  const doc = captureWorldDocument(base, { name: 'New Map', playerSpawn: [40 * TILE, 40 * TILE] });
  // Do not overwrite the official map until the user explicitly Saves
  loadEditorMap(doc, { persist: false });
  editor.dirty = true;
  editor.toast('Blank map ready — Save / Save As to keep');
}

function startNewOrIdle() {
  state = new GameState(world, chunks, audio);
  player = new Player(world, state, audio);
  applyPlayerSpawn(player);
  animals = new AnimalSystem(world, state, audio);
  animals.populateInitial();
  crafting = new Crafting(world, state, audio);
  town = new TownSystem(world, state, audio);
  vehicles = new VehicleSystem(world, state, audio);
  weather = new Weather(state, audio);
  state.playerPos = player;
  state.animalsRef = animals;
  state.craftingRef = crafting;
  state.vehiclesRef = vehicles;
  player.crafting = crafting;
  player.propLib = art.props;
  player.particles = particles;
  town.playerRef = player;
  cam.follow(player.x, player.y, 1, true);
}

function applyPlayerSpawn(p) {
  const sp = world.editorMarkers?.find((m) => m.type === 'playerSpawn')
    || (world.sourceDoc?.meta?.playerSpawn && {
      x: world.sourceDoc.meta.playerSpawn[0],
      y: world.sourceDoc.meta.playerSpawn[1],
    });
  if (sp) { p.x = sp.x; p.y = sp.y; }
}

function continueGame() {
  if (!state.load()) return false;
  if (state.savedPlayer) { player.x = state.savedPlayer[0]; player.y = state.savedPlayer[1]; }
  crafting.restore(state.savedCrafting, art.props);
  animals.restore(state.savedAnimals || []);
  vehicles.restore(state.savedVehicles || []);
  // re-register player-placed fences
  for (const [idx, f] of state.placedFences) {
    const tx = idx % MAP_W, ty = Math.floor(idx / MAP_W);
    const fen = { type: 'fence', style: 'wood', orient: f.orient, tx, ty, x: tx * TILE, y: ty * TILE, placed: true };
    const x0 = fen.x + (f.orient === 'h' ? 0 : 5), y0 = fen.y + (f.orient === 'h' ? 5 : 0);
    fen.coll = { x0, y0, x1: fen.x + (f.orient === 'h' ? 16 : 11), y1: fen.y + (f.orient === 'h' ? 11 : 16) };
    world.grid.insert(fen, fen.coll.x0, fen.coll.y0, fen.coll.x1, fen.coll.y1);
    world.fences.push(fen);
  }
  // restore player-placed path fields
  const FW = MAP_W + 1;
  for (const idx of state.placedPath) {
    const tx = idx % MAP_W, ty = Math.floor(idx / MAP_W);
    for (let dy = 0; dy <= 1; dy++)
      for (let dx = 0; dx <= 1; dx++) {
        const ci = (ty + dy) * FW + (tx + dx);
        world.pathF[ci] = Math.max(world.pathF[ci], 0.72);
      }
  }
  weather.rollDay(state.day);
  cam.follow(player.x, player.y, 1, true);
  player.ejectFromStations();
  return true;
}

function resize() {
  const z = (ui?.mode === 'editor') ? editorZoom : ZOOM;
  // world art buffer = visible world pixels; style size = CSS upscale
  const vw = Math.max(1, Math.round(window.innerWidth / z));
  const vh = Math.max(1, Math.round(window.innerHeight / z));
  const dw = Math.max(1, Math.round(vw * z));
  const dh = Math.max(1, Math.round(vh * z));

  worldCanvas.width = vw;
  worldCanvas.height = vh;
  worldCanvas.style.width = dw + 'px';
  worldCanvas.style.height = dh + 'px';

  canvas.width = dw;
  canvas.height = dh;
  canvas.style.width = dw + 'px';
  canvas.style.height = dh + 'px';

  cam.resize(dw, dh, z);
  worldCtx.imageSmoothingEnabled = false;
  uiCtx.imageSmoothingEnabled = false;
}

// ============================================================== game loop
let last = performance.now();
let fpsAcc = 0, fpsN = 0, fps = 60;

function loop(now) {
  if (!running) return;
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

  update(dt);
  render(now / 1000);
  input.endFrame();
  requestAnimationFrame(loop);
}

function update(dt) {
  // UI-level input
  if (ui.mode === 'title') {
    if (input.hit('Enter')) { audio.ensure(); ui.mode = 'play'; }
    return;
  }

  if (ui.mode === 'editor') {
    editor.update(dt);
    return;
  }

  // gentle first-morning direction for brand-new farms
  if (!state.introDone && ui.mode === 'play') {
    state.introDone = true;
    if (state.day === 1 && !state.flags.gotWood) {
      state.toast('Welcome to Alder Vale. The old field is ready for seeds.');
      state.toast('Fallen branches and wild grass can be gathered with [F].');
    }
  }
  if (input.hit('Escape')) {
    audio.ensure();
    if (playtestFromEditor) { endPlaytest(); return; }
    ui.mode = ui.mode === 'play' ? 'menu' : 'play';
    audio.play('open');
  }
  if (ui.mode === 'play' && (input.hit('Tab') || input.hit('KeyI'))) { ui.mode = 'inventory'; audio.play('open'); }
  else if (ui.mode === 'inventory' && (input.hit('Tab') || input.hit('KeyI'))) ui.mode = 'play';
  if (ui.mode === 'play' && input.hit('KeyC') && !vehicles.driving) {
    ui.mode = 'craft';
    ui.craftCat = 'ALL';
    ui.craftScroll = 0;
    audio.play('open');
  } else if (ui.mode === 'craft' && input.hit('KeyC')) ui.mode = 'play';
  if ((ui.mode === 'shop' || ui.mode === 'dealer' || ui.mode === 'furnace') && input.hit('KeyF')) ui.mode = 'play';

  if (ui.mode !== 'play') {
    // world keeps breathing behind menus (animals, water), but time pauses
    animals.update(dt * 0.5, cam.rect(), player);
    return;
  }

  audio.ensure();

  // hotbar selection
  for (let i = 0; i < 10; i++) if (input.hit('Digit' + ((i + 1) % 10))) { state.hotbarSel = i; audio.play('click'); }
  if (input.mouse.wheel !== 0) {
    if (ui.mode === 'craft') ui.craftScroll = (ui.craftScroll || 0) + input.mouse.wheel;
    else { state.hotbarSel = (state.hotbarSel + input.mouse.wheel + 10) % 10; audio.play('click'); }
  }

  if (fading) {
    fading.t += dt;
    fadeAlpha = fading.t < 0.6 ? fading.t / 0.6 : fading.t < 1.1 ? 1 : Math.max(0, 1 - (fading.t - 1.1) / 0.6);
    if (fading.t >= 1.1 && sleepPending) {
      sleepPending = false;
      state.sleep(false);
      weather.rollDay(state.day);
      weather.applyRainToFarm();
    }
    if (fading.t > 1.7) fading = null;
    return;
  }

  const minBefore = state.timeMin;
  state.tickTime(dt);
  crafting.update(Math.max(0, state.timeMin - minBefore), art.props);
  if (state.dayJustEnded) {
    state.dayJustEnded = false;
    weather.rollDay(state.day);
    weather.applyRainToFarm();
  }

  // -------- driving vs on foot
  if (vehicles.driving) {
    vehicles.update(dt, input);
    const car = vehicles.driving;
    player.x = car.x; player.y = car.y;   // player rides along (for sim ranges)
    if (input.hit('KeyF') || input.hit('KeyE')) {
      if (Math.abs(car.vel) < 30) {
        const out = vehicles.exit();
        // find a clear step-out spot
        if (player.clear(out.x, out.y)) { player.x = out.x; player.y = out.y; }
        state.save();
      } else state.toast('Slow down to get out.');
    }
  } else {
    player.update(dt, input);
    // use tool / item
    if ((input.hit('Space') || input.mouse.clicked) && !player.action) player.useSelected();
    // interact
    if (input.hit('KeyF') || input.hit('KeyE')) interact();
  }
  state.playerPos = player;

  if (!interiorScene) {
    animals.update(dt, cam.rect(), player);
    town.update(dt, cam.rect(), vehicles.driving);
  }
  weather.update(dt, cam.rect());
  updateParticles(dt);

  // furnace smoke
  for (const f of crafting.furnaces) {
    if (f.lit && Math.random() < dt * 6) {
      particles.push({
        x: f.tx * TILE + 8 + (Math.random() - 0.5) * 3, y: f.ty * TILE - 4,
        vx: (Math.random() - 0.5) * 3 + weather.wind * 2, vy: -8 - Math.random() * 5,
        g: -2, t: 0, life: 2.2 + Math.random(), smoke: true, size: 1 + Math.random() * 2,
      });
    }
  }

  // audio ambience by context
  const ptx = player.tileX, pty = player.tileY;
  const zone = world.zone[pty * MAP_W + ptx];
  // smooth water proximity from the scalar field (0 far away → 1 at the shore/in water)
  const wv = fieldAt(world.waterF, player.x, player.y);
  let waterProx = wv > 0.2 ? 1
    : wv > -0.6 ? 0.55 + wv * 0.4
    : wv > -1.8 ? Math.max(0, (wv + 1.8) / 1.2) * 0.35
    : 0;
  let inForest = zone === ZONE.FOREST;
  let inTown = zone === ZONE.TOWN || zone === ZONE.VILLAGE;
  let ambGain = 1;
  let inHabitat = false;
  let inFishing = false;
  let inWeatherZone = false;
  for (const z of world.editorZones || []) {
    const kind = z.kind === 'specialZone' ? (z.zoneKind || z.zoneId || z.kind) : z.kind;
    const isAmb = kind === 'ambience' || z.mode;
    const isSpecial = ['fishing', 'forest', 'town', 'habitat', 'restricted', 'weather'].includes(kind)
      || kind === 'specialZone';
    if (!isAmb && !isSpecial && kind !== 'ambience') continue;
    let inside = false;
    if (z.r != null && !(z.w > 0)) {
      inside = Math.hypot(player.x - z.x, player.y - z.y) < (z.r || 10) * TILE;
    } else if (z.w > 0 && z.h > 0) {
      const zx = z.x ?? 0, zy = z.y ?? 0;
      inside = player.x >= zx && player.y >= zy && player.x < zx + z.w && player.y < zy + z.h;
    }
    if (!inside) continue;
    const g = z.gain != null ? z.gain : 1;
    if (z.mode === 'water' || kind === 'fishing' || z.zoneKind === 'fishing') {
      waterProx = Math.max(waterProx, 0.85 * g);
      inFishing = true;
    }
    if (z.mode === 'forest' || kind === 'forest') inForest = true;
    if (z.mode === 'town' || kind === 'town') inTown = true;
    if (kind === 'habitat') inHabitat = true;
    if (kind === 'weather') {
      const wk = z.weather || z.mode || 'fog';
      if (weather?.setLocal) weather.setLocal(wk);
      inWeatherZone = true;
    }
    if (kind === 'ambience' || z.mode) ambGain = Math.max(ambGain, g);
  }
  if (!inWeatherZone && weather?.clearLocal) weather.clearLocal();
  player._inFishingZone = inFishing;
  player._inHabitat = inHabitat;
  if (inHabitat) {
    if (!player._habitatToast || player._habitatToast < 0) {
      state.toast('Wildlife habitat');
      player._habitatToast = 4;
    }
  }
  if (player._habitatToast != null) player._habitatToast -= dt;
  // Restricted parcels + special zones — soft toast
  {
    const p = parcelAt(world.farmParcels, player.x, player.y);
    const sz = inSpecialZone(world, player.x, player.y, 'restricted');
    if ((p && p.kind === 'restricted') || sz) {
      if (!player._restrictToast || player._restrictToast < 0) {
        state.toast('Restricted area');
        player._restrictToast = 2.5;
      }
    }
    if (player._restrictToast != null) player._restrictToast -= dt;
  }
  if (player._fishCd > 0) player._fishCd -= dt;
  if (interiorScene) {
    waterProx *= 0.15;
    inForest = false;
    inTown = false;
  }
  const amb = weather.ambience(waterProx, inForest, state.hour);
  if (inTown) {
    amb.birds *= 0.35;
    amb.wind *= 0.7;
  }
  amb.wind *= ambGain;
  amb.water *= ambGain;
  amb.engine = vehicles.driving ? Math.abs(vehicles.driving.vel) / VEHICLES[vehicles.driving.model].maxSpeed : 0;
  audio.updateAmbience(amb, dt);

  // toast timers
  for (const m of state.messages) m.t -= dt;
  state.messages = state.messages.filter((m) => m.t > 0);

  const followSp = vehicles.driving ? dt * 2 : dt;
  cam.follow(player.x, player.y, followSp);
  if (!interiorScene) chunks.update(cam.rect());
}

function updateParticles(dt) {
  for (const p of particles) {
    p.t += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += (p.g || 0) * dt;
    if (p.smoke) p.vx += (Math.random() - 0.5) * 6 * dt;
  }
  particles = particles.filter((p) => p.t < p.life);
  player.particles = particles;
}

function enterInterior(z) {
  const building = world.buildings.find((b) => b.id === z.buildingId);
  const iid = z.interiorId || building?.interiorId;
  if (!iid) { state.toast('Door is locked (no interior linked).'); return; }
  const doc = world.interiors?.[iid] || world.sourceDoc?.interiors?.[iid];
  if (!doc) { state.toast(`Missing interior "${iid}"`); return; }
  const iw = instantiateInterior(doc, art.props);
  // Authored interact markers inside the interior (bed, shop counter, etc.)
  for (const m of iw.markers || []) {
    if (m.type === 'interact' && m.interact) {
      iw.interactZones.push({
        kind: m.interact, label: m.label || m.interact,
        shopId: m.shopId || null,
        x: m.x - 10, y: m.y - 8, w: 20, h: 18,
      });
    }
  }
  // Migrate older interiors that lack a bed interact marker
  if (!(iw.markers || []).some((m) => m.type === 'interact' && m.interact === 'sleep')
      && !iw.interactZones.some((z) => z.kind === 'sleep')) {
    const bed = { id: 'bed', type: 'interact', interact: 'sleep', label: 'Bed', x: 6 * TILE + 8, y: 4 * TILE + 8 };
    iw.markers.push(bed);
    iw.interactZones.push({ kind: 'sleep', label: 'Bed', x: bed.x - 10, y: bed.y - 8, w: 20, h: 18 });
  }
  interiorScene = {
    id: iid,
    world: iw,
    returnPos: { x: player.x, y: player.y },
    exteriorWorld: world,
  };
  player.world = iw;
  const entryId = z.entryMarker || building?.entryMarker || 'entry';
  const entry = findMarker(iw.markers, entryId);
  if (entry) { player.x = entry.x; player.y = entry.y; }
  else { player.x = (iw.w * TILE) / 2; player.y = (iw.h * TILE) / 2; }
  cam.follow(player.x, player.y, 1, true);
  audio.play('open');
  state.toast(iw.name || 'Inside');
}

function exitInterior(z) {
  if (!interiorScene) return;
  const ext = interiorScene.exteriorWorld;
  const destId = z.destMarker;
  player.world = ext;
  // world module var stays exterior; only player.world swapped during interior
  const m = (ext.editorMarkers || []).find((x) => x.id === destId);
  if (m) {
    player.x = m.x; player.y = m.y;
  } else if (interiorScene.returnPos) {
    player.x = interiorScene.returnPos.x;
    player.y = interiorScene.returnPos.y + 18;
  }
  if (z.facing != null) player.dir = z.facing;
  interiorScene = null;
  cam.follow(player.x, player.y, 1, true);
  audio.play('open');
  state.toast('Outside');
}

function interact() {
  const zones = interiorScene ? interiorScene.world.interactZones : world.interactZones;
  for (const z of zones) {
    if (player.x > z.x && player.x < z.x + z.w && player.y > z.y - 8 && player.y < z.y + z.h + 8) {
      switch (z.kind) {
        case 'enter':
          enterInterior(z);
          return;
        case 'exit':
          exitInterior(z);
          return;
        case 'sleep':
          fading = { t: 0 };
          sleepPending = true;
          audio.play('sleep');
          return;
        case 'shop':
          ui.mode = 'shop';
          ui.shopTab = 'buy';
          ui.shopId = z.shopId || 'general';
          audio.play('open');
          return;
        case 'dealer':
          ui.mode = 'dealer';
          audio.play('open');
          return;
        case 'flavor':
          state.toast('Smells like fresh coffee and warm pastry.');
          return;
        case 'coop':
          if (state.eggsReady > 0) {
            state.addItem('egg', state.eggsReady);
            state.toast(`Collected ${state.eggsReady} egg${state.eggsReady > 1 ? 's' : ''}.`);
            state.eggsReady = 0;
            audio.play('egg');
          } else state.toast('No eggs right now.');
          return;
        case 'barn':
          state.toast('The barn smells of hay.');
          return;
      }
    }
  }
  if (interiorScene) {
    // bed / sleep marker inside
    return;
  }
  const { tx: ftx, ty: fty } = player.facingTile();
  const stHere = crafting.stationAt(ftx, fty) || crafting.stationAt(player.tileX, player.tileY);
  if (stHere) {
    if (stHere.kind === 'workbench') { ui.mode = 'craft'; ui.craftCat = 'ALL'; ui.craftScroll = 0; audio.play('open'); }
    else { ui.mode = 'furnace'; ui.furnaceRef = stHere.prop.furnace; audio.play('open'); }
    return;
  }
  const car = vehicles.carNear(player.x, player.y);
  if (car) { vehicles.enter(car); return; }
  // Prefer fishing before gather/animals when in a fishing zone near water
  if (tryFish()) return;
  const a = animals.animalNear(player.x, player.y);
  if (a) {
    if (a.led) { animals.detachLead(); state.toast('You unclip the lead.'); return; }
    const sel = state.inventory[state.hotbarSel];
    if (sel && sel.id === 'lead' && !a.owned) {
      animals.attachLead(a, player);
      return;
    }
    const snd = { sheep: 'baa', cowB: 'moo', pig: 'oink', chicken: 'cluck' }[a.species];
    if (snd) audio.play(snd);
    return;
  }
  if (player.tryGather()) return;
  // Expandable farm parcel unlock
  tryUnlockNearbyParcel();
}

function tryFish() {
  const inFish = player._inFishingZone
    || !!inSpecialZone(world, player.x, player.y, 'fishing');
  if (!inFish) return false;
  const wv = fieldAt(world.waterF, player.x, player.y);
  if (wv < -0.4) {
    state.toast('Find deeper water to fish');
    audio.play('error');
    return true;
  }
  if ((player._fishCd || 0) > 0) {
    state.toast('Wait a moment…');
    return true;
  }
  if (!state.addItem('fish', 1)) {
    state.toast('Inventory full');
    audio.play('error');
    return true;
  }
  player._fishCd = 4;
  state.toast('Caught a river fish!');
  audio.play('coin');
  return true;
}

function tryUnlockNearbyParcel() {
  const parcels = world.farmParcels || [];
  for (const p of parcels) {
    if (p.kind !== 'expandable' || p.unlocked) continue;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    if (Math.hypot(player.x - cx, player.y - cy) > Math.max(p.w, p.h) * 0.6 + 24) continue;
    const cost = p.cost || 0;
    if (cost && state.money < cost) {
      state.toast(`Need $${cost} to unlock ${p.name || 'parcel'}`);
      audio.play('error');
      return;
    }
    if (unlockParcel(world, state, p.id)) {
      state.toast(`Unlocked ${p.name || 'farm parcel'}${cost ? ` (−$${cost})` : ''}`);
      audio.play('coin');
      chunks.markDirtyRegion?.(
        Math.floor(p.x / TILE), Math.floor(p.y / TILE),
        Math.ceil((p.x + p.w) / TILE), Math.ceil((p.y + p.h) / TILE)
      );
      // fallback dirty
      for (let ty = Math.floor(p.y / TILE); ty < Math.ceil((p.y + p.h) / TILE); ty++)
        for (let tx = Math.floor(p.x / TILE); tx < Math.ceil((p.x + p.w) / TILE); tx++)
          chunks.markDirtyTile(tx, ty);
    }
    return;
  }
}

// ============================================================== rendering
function beginWorldPass() {
  ctx = worldCtx;
  surface = worldCanvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#1a2416';
  ctx.fillRect(0, 0, surface.width, surface.height);
  ctx.setTransform(1, 0, 0, 1, -cam.x, -cam.y);
  ctx.imageSmoothingEnabled = false;
}

function beginUIPass() {
  ctx = uiCtx;
  surface = canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
}

function render(time) {
  const view = { x: cam.x, y: cam.y, w: cam.vw, h: cam.vh };

  if (ui.mode === 'title') { renderTitle(); return; }

  beginWorldPass();

  if (interiorScene) {
    renderInterior(interiorScene.world, time);
  } else {
  // 1. ground chunks
  chunks.ensureVisible(view);
  const cx0 = Math.max(0, Math.floor(view.x / CHUNK_PX));
  const cy0 = Math.max(0, Math.floor(view.y / CHUNK_PX));
  const cx1 = Math.min(CHUNKS_X - 1, Math.floor((view.x + view.w) / CHUNK_PX));
  const cy1 = Math.min(CHUNKS_Y - 1, Math.floor((view.y + view.h) / CHUNK_PX));
  for (let cy = cy0; cy <= cy1; cy++)
    for (let cx = cx0; cx <= cx1; cx++) {
      const c = chunks.get(cx, cy);
      if (c) ctx.drawImage(c, cx * CHUNK_PX, cy * CHUNK_PX);
    }

  // 2. water animation overlay (sparkles + drifting koi)
  renderWater(view, time);

  // 3. crops (flat, on soil)
  renderCrops(view);

  // 4. gather visible objects
  const objs = world.grid.query(view.x - 100, view.y - 100, view.x + view.w + 100, view.y + view.h + 100, queryBuf);
  const flat = [], mid = [], canopies = [];
  for (const o of objs) {
    if (o.removed) continue;
    if (o.type === 'tree') canopies.push(o);
    else if (o.type === 'prop' && (o.kind === 'reeds' || o.kind === 'lilypad' || o.kind === 'mushroom' || o.kind === 'flowerbed')) flat.push(o);
    else mid.push(o);
  }

  // 5. flat props (sway near water)
  const hide = (ui.mode === 'editor' && editor.showLayers) ? editor.hideLayers : null;
  if (!hide?.props) {
    for (const o of flat) {
      const sway = o.kind === 'reeds' ? Math.sin(time * 1.6 + o.x * 0.13) * 0.9 : o.kind === 'lilypad' ? Math.sin(time * 0.9 + o.x * 0.31) * 0.6 : 0;
      ctx.drawImage(o.spec.canvas, Math.round(o.x - o.spec.w / 2 + sway), Math.round(o.y - o.spec.h / 2));
    }
  }

  // 6. mid entities y-sorted (props, fences, buildings, animals, NPCs, cars, player)
  const ents = hide?.props ? mid.filter((o) => o.type !== 'prop') : mid;
  if (hide?.buildings) {
    for (let i = ents.length - 1; i >= 0; i--) if (ents[i].type === 'building') ents.splice(i, 1);
  }
  for (const a of animals.animals)
    if (a.x > view.x - 32 && a.x < view.x + view.w + 32 && a.y > view.y - 32 && a.y < view.y + view.h + 32)
      ents.push(a);
  for (const n of town.npcs)
    if (!n.inside && n.x > view.x - 32 && n.x < view.x + view.w + 32 && n.y > view.y - 32 && n.y < view.y + view.h + 32) {
      n.entKind = 'npc';
      ents.push(n);
    }
  for (const c of town.cars)
    if (c.x > view.x - 48 && c.x < view.x + view.w + 48 && c.y > view.y - 48 && c.y < view.y + view.h + 48) {
      c.entKind = 'car';
      ents.push(c);
    }
  for (const c of vehicles.cars)
    if (c.x > view.x - 48 && c.x < view.x + view.w + 48 && c.y > view.y - 48 && c.y < view.y + view.h + 48) {
      c.entKind = 'car';
      ents.push(c);
    }
  for (const c of world.displayCars || [])
    if (c.x > view.x - 48 && c.x < view.x + view.w + 48 && c.y > view.y - 48 && c.y < view.y + view.h + 48) {
      c.entKind = 'car';
      ents.push(c);
    }
  if (ui.mode !== 'editor' && !vehicles.driving) ents.push(player);
  ents.sort((a, b) => (a.y + (a.type === 'building' ? a.spec.h : 0)) - (b.y + (b.type === 'building' ? b.spec.h : 0)));
  rebuildFenceIndex();
  for (const o of ents) {
    if (o === player) renderPlayer(time);
    else if (o.entKind === 'car') renderCar(o);
    else if (o.entKind === 'npc') renderNPC(o);
    else if (o.type === 'building') ctx.drawImage(o.spec.canvas, o.x, o.y);
    else if (o.type === 'fence') renderFence(o);
    else if (o.type === 'prop') renderProp(o, time);
    else if (o.species) renderAnimal(o);
  }

  // leash line between player and led animal
  if (animals.leadTarget && !vehicles.driving) {
    const a = animals.leadTarget;
    const midX = (player.x + a.x) / 2, midY = (player.y + a.y) / 2 + 5;   // gentle sag
    ctx.strokeStyle = 'rgba(150,118,80,0.95)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(player.x, player.y + 2);
    ctx.quadraticCurveTo(midX, midY, a.x, a.y - 2);
    ctx.stroke();
  }

  // particles: debris + smoke
  for (const p of particles) {
    const a = 1 - p.t / p.life;
    if (p.smoke) {
      ctx.fillStyle = `rgba(180,178,172,${0.35 * a})`;
      const s = p.size + p.t * 2.4;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    } else {
      ctx.fillStyle = p.col;
      ctx.globalAlpha = a;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
      ctx.globalAlpha = 1;
    }
  }

  // 7. tree canopies above everything that walks
  if (!hide?.canopies) {
    canopies.sort((a, b) => a.y - b.y);
    for (const t of canopies) {
      let alpha = 1;
      const dx = player.x - t.x, dy = player.y - t.y;
      if (dx * dx + dy * dy < (t.spec.w / 2) * (t.spec.w / 2)) alpha = 0.55;
      ctx.globalAlpha = alpha;
      let ox = 0;
      if (t.shakeT > 0) { t.shakeT -= 1 / 60; ox = Math.sin(t.shakeT * 42) * 1.6; }
      if (t.mirror) {
        ctx.save();
        ctx.scale(-1, 1);
        ctx.drawImage(t.spec.canvas, Math.round(-t.x - t.spec.w / 2 + ox), Math.round(t.y - t.spec.h / 2));
        ctx.restore();
      } else {
        ctx.drawImage(t.spec.canvas, Math.round(t.x - t.spec.w / 2 + ox), Math.round(t.y - t.spec.h / 2));
      }
      ctx.globalAlpha = 1;
    }
  }

  // 8. weather particles
  renderWeather(view, time);

  // 9. lighting (multiply tint + additive night lights)
  renderLighting(view, time);
  } // end outdoor branch

  if (ui.mode === 'editor') editor.renderWorldOverlays(view);

  beginUIPass();

  // 10. sleep fade
  if (fadeAlpha > 0) {
    ctx.fillStyle = `rgba(12,14,20,${fadeAlpha})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    fadeAlpha = fading ? fadeAlpha : 0;
  }

  // 11. UI
  if (ui.mode === 'editor') {
    editor.renderUI();
    return;
  }
  renderHUD(time);
  if (ui.mode === 'inventory') renderInventory();
  else if (ui.mode === 'shop') renderShop();
  else if (ui.mode === 'craft') renderCraft();
  else if (ui.mode === 'furnace') renderFurnace();
  else if (ui.mode === 'dealer') renderDealer();
  else if (ui.mode === 'menu') renderMenu();
}

function renderInterior(iw, time) {
  const FLOOR = ['#c4a574', '#9a9590', '#8b4a4a', '#b8b0a0', '#8a7a60'];
  const WALL = '#5a4a3a';
  for (let ty = 0; ty < iw.h; ty++) {
    for (let tx = 0; tx < iw.w; tx++) {
      const i = ty * iw.w + tx;
      if (iw.solid[i]) {
        ctx.fillStyle = WALL;
        ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        ctx.fillStyle = '#3a3028';
        ctx.fillRect(tx * TILE, ty * TILE, TILE, 3);
      } else {
        ctx.fillStyle = FLOOR[iw.ground[i] || 0] || FLOOR[0];
        ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        if (((tx + ty) & 1) === 0) {
          ctx.fillStyle = 'rgba(0,0,0,0.04)';
          ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        }
      }
    }
  }
  const ents = [...iw.props];
  if (!vehicles.driving) ents.push(player);
  ents.sort((a, b) => a.y - b.y);
  for (const o of ents) {
    if (o === player) renderPlayer(time);
    else if (o.missing) {
      ctx.fillStyle = 'rgba(220,40,40,0.85)';
      ctx.fillRect(o.x - 8, o.y - 8, 16, 16);
      ctx.fillStyle = '#fff';
      ctx.font = '8px monospace';
      ctx.fillText('?', o.x - 3, o.y + 3);
    } else if (o.spec?.canvas) {
      ctx.drawImage(o.spec.canvas, Math.round(o.x - o.spec.w / 2), Math.round(o.y - o.spec.h / 2));
    }
  }
  // door highlight
  for (const z of iw.interactZones || []) {
    ctx.strokeStyle = 'rgba(255,220,120,0.5)';
    ctx.strokeRect(z.x, z.y, z.w, z.h);
  }
}

function renderWater(view, time) {
  const tx0 = Math.max(0, Math.floor(view.x / TILE)), ty0 = Math.max(0, Math.floor(view.y / TILE));
  const tx1 = Math.min(MAP_W - 1, Math.ceil((view.x + view.w) / TILE)), ty1 = Math.min(MAP_H - 1, Math.ceil((view.y + view.h) / TILE));
  const frame = Math.floor(time * 2.2);
  ctx.fillStyle = 'rgba(220,238,244,0.85)';
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++) {
      if (world.ground[ty * MAP_W + tx] !== GROUND.WATER) continue;
      // twinkling sparkles: stable per (tile, frame slot)
      const h = hash2(tx, ty, 4000 + frame % 7);
      if (h < 0.06) {
        const px = tx * TILE + Math.floor(hash2(tx, ty, 41) * 13);
        const py = ty * TILE + Math.floor(hash2(tx, ty, 42) * 13);
        ctx.fillRect(px, py, 2, 1);
      }
      // slow ripple rings
      const h2 = hash2(tx, ty, 4400);
      if (h2 < 0.02) {
        const ph = (time * 0.35 + h2 * 50) % 1;
        if (ph < 0.7) {
          ctx.strokeStyle = `rgba(220,238,244,${0.35 * (1 - ph / 0.7)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(tx * TILE + 8, ty * TILE + 8, 2 + ph * 8, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  // koi
  for (const k of animals.koi) {
    if (k.x < view.x - 8 || k.x > view.x + view.w + 8 || k.y < view.y - 8 || k.y > view.y + view.h + 8) continue;
    const wig = Math.sin(time * 6 + k.x) * 1.2;
    ctx.save();
    ctx.translate(k.x, k.y);
    ctx.rotate(k.ang + Math.PI / 2);
    ctx.fillStyle = k.gold ? 'rgba(214,132,54,0.9)' : 'rgba(226,196,170,0.85)';
    ctx.fillRect(-1.5, -3, 3, 6);
    ctx.fillRect(-1, 3, 2 + wig * 0.3, 2);
    ctx.fillStyle = 'rgba(240,170,90,0.9)';
    ctx.fillRect(-1, -2, 2, 2);
    ctx.restore();
  }
}

function renderCrops(view) {
  const tx0 = Math.max(0, Math.floor(view.x / TILE)), ty0 = Math.max(0, Math.floor(view.y / TILE));
  const tx1 = Math.min(MAP_W - 1, Math.ceil((view.x + view.w) / TILE)), ty1 = Math.min(MAP_H - 1, Math.ceil((view.y + view.h) / TILE));
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++) {
      const c = state.crops.get(ty * MAP_W + tx);
      if (!c) continue;
      const stages = art.crops[c.id];
      ctx.drawImage(stages[c.stage], tx * TILE, ty * TILE);
    }
}

let fenceIndex = null; // rebuilt each render: tileIdx -> { h, v, style }

function rebuildFenceIndex() {
  fenceIndex = new Map();
  for (const f of world.fences) {
    if (f.removed) continue;
    const k = f.ty * MAP_W + f.tx;
    let e = fenceIndex.get(k);
    if (!e) { e = { h: false, v: false, style: f.style || 'wood' }; fenceIndex.set(k, e); }
    if (f.orient === 'h') e.h = true; else e.v = true;
    e.style = f.style || e.style;
  }
}

function fenceHas(tx, ty, orient) {
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return false;
  const e = fenceIndex.get(ty * MAP_W + tx);
  if (!e) return false;
  return orient === 'h' ? e.h : e.v;
}

/** Detect L-corner on an H segment that meets a V neighbour. */
function fenceCornerType(f) {
  if (f.orient !== 'h') return null;
  const { tx, ty } = f;
  if (fenceHas(tx, ty + 1, 'v')) {
    if (!fenceHas(tx - 1, ty, 'h')) return 'nw';
    if (!fenceHas(tx + 1, ty, 'h')) return 'ne';
  }
  if (fenceHas(tx, ty - 1, 'v')) {
    if (!fenceHas(tx - 1, ty, 'h')) return 'sw';
    if (!fenceHas(tx + 1, ty, 'h')) return 'se';
  }
  return null;
}

function renderFence(f) {
  const wood = f.style !== 'stone';
  // V segments that sit under/over an H corner are already drawn by the corner sprite
  if (f.orient === 'v') {
    const above = fenceCornerType({ ...f, orient: 'h', ty: f.ty - 1, tx: f.tx, style: f.style });
    const below = fenceCornerType({ ...f, orient: 'h', ty: f.ty + 1, tx: f.tx, style: f.style });
    if ((above === 'nw' || above === 'ne') && fenceHas(f.tx, f.ty - 1, 'h')) return;
    if ((below === 'sw' || below === 'se') && fenceHas(f.tx, f.ty + 1, 'h')) return;
  }
  const corner = fenceCornerType(f);
  if (corner) {
    const lib = wood ? art.props.fenceCorner[corner] : art.props.wallCorner[corner];
    const v = lib[Math.floor(hash2(f.tx, f.ty, 88) * lib.length)];
    ctx.drawImage(v.canvas, f.x, f.y);
    // extend the vertical arm one tile so the L visibly continues into the side run
    if (corner === 'nw' || corner === 'ne') {
      const vLib = wood ? art.props.fenceV : art.props.wallV;
      const vs = vLib[Math.floor(hash2(f.tx, f.ty + 1, 88) * vLib.length)];
      ctx.drawImage(vs.canvas, f.x + 4, f.y + 16);
    } else {
      const vLib = wood ? art.props.fenceV : art.props.wallV;
      const vs = vLib[Math.floor(hash2(f.tx, f.ty - 1, 88) * vLib.length)];
      ctx.drawImage(vs.canvas, f.x + 4, f.y - 16);
    }
    return;
  }
  const lib = wood
    ? (f.orient === 'h' ? art.props.fenceH : art.props.fenceV)
    : (f.orient === 'h' ? art.props.wallH : art.props.wallV);
  const v = lib[Math.floor(hash2(f.tx, f.ty, 88) * lib.length)];
  // H: 16x8 at y+4 · V: 8x16 at x+4 — same offset, same rail thickness
  if (f.orient === 'h') ctx.drawImage(v.canvas, f.x, f.y + 4);
  else ctx.drawImage(v.canvas, f.x + 4, f.y);
  // posts at joints — same sprite for both orientations
  if (wood && f.orient === 'h' && fenceHas(f.tx - 1, f.ty, 'h')) {
    const post = art.props.fencePost[0];
    ctx.drawImage(post.canvas, f.x - 2, f.y + 3);
  }
  if (wood && f.orient === 'v' && fenceHas(f.tx, f.ty - 1, 'v')) {
    const post = art.props.fencePost[0];
    ctx.drawImage(post.canvas, f.x + 4, f.y - 3);
  }
}

function renderPlayer(time) {
  const set = playerArt.dirs[player.dir];
  let frameCanvas;
  if (player.action) {
    const tf = player.action.t < player.action.dur * 0.35 ? 0 : player.action.t < player.action.dur * 0.7 ? 1 : 2;
    frameCanvas = set.tool[player.action.tool][tf];
  } else if (player.moving) {
    frameCanvas = set.walk[Math.floor(player.animT) % set.walk.length];
  } else {
    frameCanvas = set.idle[0];
  }
  ctx.drawImage(playerArt.shadow, Math.round(player.x - playerArt.shadow.width / 2), Math.round(player.y - playerArt.shadow.height / 2 + 3));
  ctx.drawImage(frameCanvas, Math.round(player.x - frameCanvas.width / 2), Math.round(player.y - frameCanvas.height / 2));

  // facing-tile hint (only while a tool/seed/placeable is selected)
  const slot = state.inventory[state.hotbarSel];
  if (slot && ui.mode === 'play') {
    const { tx, ty } = player.facingTile();
    ctx.strokeStyle = 'rgba(255,252,240,0.35)';
    ctx.lineWidth = 1;
    const x = tx * TILE + 0.5, y = ty * TILE + 0.5;
    ctx.beginPath();
    for (const [ax, ay, bx, by] of [[0, 0, 4, 0], [0, 0, 0, 4], [15, 0, 11, 0], [15, 0, 15, 4], [0, 15, 4, 15], [0, 15, 0, 11], [15, 15, 11, 15], [15, 15, 15, 11]]) {
      ctx.moveTo(x + ax, y + ay); ctx.lineTo(x + bx, y + by);
    }
    ctx.stroke();
  }
}

function renderAnimal(a) {
  const spr = animalArt[a.type];
  if (!spr) return;
  const set = spr.dirs[a.dir];
  let frames = a.state === 'walk' ? set.walk : a.state === 'eat' ? set.eat
    : a.state === 'sleep' && set.sleep ? set.sleep : set.idle;
  const f = frames[Math.floor(a.animT) % frames.length];
  ctx.drawImage(spr.shadow, Math.round(a.x - spr.shadow.width / 2), Math.round(a.y - spr.shadow.height / 2 + 2));
  ctx.drawImage(f, Math.round(a.x - f.width / 2), Math.round(a.y - f.height / 2));
  // sleeping pigs get a tiny drifting 'z'
  if (a.state === 'sleep') {
    const ph = (a.animT * 0.7) % 1;
    ctx.globalAlpha = 0.6 * (1 - ph);
    ctx.fillStyle = '#efe8d4';
    ctx.fillRect(Math.round(a.x + 6), Math.round(a.y - 8 - ph * 5), 2, 1);
    ctx.fillRect(Math.round(a.x + 5 + (ph > 0.5 ? 1 : 0)), Math.round(a.y - 6 - ph * 5), 1, 1);
    ctx.globalAlpha = 1;
  }
}

function renderProp(o, time) {
  let ox = 0;
  if (o.shakeT > 0) { o.shakeT -= 1 / 60; ox = Math.sin(o.shakeT * 50) * 1.4; }
  ctx.drawImage(o.spec.canvas, Math.round(o.x - o.spec.w / 2 + ox), Math.round(o.y - o.spec.h / 2));
  // lit furnace: soft ember flicker at the mouth
  if (o.furnace && o.furnace.lit) {
    const fl = 0.5 + 0.5 * Math.sin(time * 9 + o.x);
    ctx.fillStyle = `rgba(255,150,50,${0.10 + fl * 0.10})`;
    ctx.fillRect(Math.round(o.x - 5), Math.round(o.y + 3), 10, 6);
  }
}

function renderNPC(n) {
  const spr = villagerArt[n.look % villagerArt.length];
  const set = spr.dirs[n.dir];
  const frames = n.state === 'walk' ? set.walk : set.idle;
  const f = frames[Math.floor(n.animT) % frames.length];
  ctx.drawImage(spr.shadow, Math.round(n.x - spr.shadow.width / 2), Math.round(n.y - spr.shadow.height / 2 + 3));
  ctx.drawImage(f, Math.round(n.x - f.width / 2), Math.round(n.y - f.height / 2));
}

function renderCar(c) {
  const set = vehicleArt[c.model][c.color % vehicleArt[c.model].length];
  const steps = set.steps;
  const idx = ((Math.round((c.ang || 0) / (Math.PI * 2 / steps.length)) % steps.length) + steps.length) % steps.length;
  const spr = steps[idx];
  // rotated ground shadow
  ctx.save();
  ctx.translate(Math.round(c.x), Math.round(c.y) + 2);
  ctx.rotate(c.ang || 0);
  ctx.fillStyle = 'rgba(29,58,36,0.30)';
  ctx.beginPath();
  ctx.ellipse(0, 0, set.w * 0.46, set.h * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.drawImage(spr, Math.round(c.x - spr.width / 2), Math.round(c.y - spr.height / 2));
}

function renderWeather(view, time) {
  if (weather.rainLevel > 0) {
    ctx.strokeStyle = 'rgba(190,214,230,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of weather.drops) {
      if (!d.live || d.splash > 0) continue;
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - weather.wind * 3, d.y - 7);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(210,230,240,0.45)';
    for (const d of weather.drops) {
      if (!d.live || d.splash <= 0) continue;
      const r = (0.12 - d.splash) * 30;
      ctx.beginPath();
      ctx.arc(d.x, d.ey, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  if (weather.kind === 'fog') {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const g = ctx.createLinearGradient(0, 0, surface.width, surface.height);
    const w1 = 0.5 + 0.5 * Math.sin(weather.fogT * 0.3);
    g.addColorStop(0, `rgba(214,220,214,${0.16 + w1 * 0.08})`);
    g.addColorStop(0.5, `rgba(222,226,220,${0.26 - w1 * 0.06})`);
    g.addColorStop(1, `rgba(214,220,214,${0.16 + w1 * 0.08})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, surface.width, surface.height);
    ctx.setTransform(1, 0, 0, 1, -view.x, -view.y);
  }
}

function renderLighting(view, time) {
  const tint = weather.lightTint(state.hour);
  if (tint[0] < 253 || tint[1] < 253 || tint[2] < 253) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = C3(tint);
    ctx.fillRect(0, 0, surface.width, surface.height);
    ctx.globalCompositeOperation = 'source-over';
  }
  const dark = weather.darkness(state.hour);
  if (dark > 0.05) {
    ctx.setTransform(1, 0, 0, 1, -view.x, -view.y);
    ctx.globalCompositeOperation = 'lighter';
    // warm building lights spilling at doors
    for (const b of world.buildings) {
      if (b.x + b.spec.w < view.x - 40 || b.x > view.x + view.w + 40 || b.y + b.spec.h < view.y - 40 || b.y > view.y + view.h + 40) continue;
      const lx = b.x + (b.spec.door ? b.spec.door.x : b.spec.w / 2);
      const ly = b.y + (b.spec.door ? b.spec.door.y : b.spec.h);
      const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, 26);
      g.addColorStop(0, `rgba(255,180,90,${0.28 * dark})`);
      g.addColorStop(1, 'rgba(255,180,90,0)');
      ctx.fillStyle = g;
      ctx.fillRect(lx - 26, ly - 26, 52, 52);
    }
    // street lamps
    const lampObjs = world.grid.query(view.x - 60, view.y - 60, view.x + view.w + 60, view.y + view.h + 60, queryBuf);
    for (const o of lampObjs) {
      if (o.removed || o.kind !== 'lamp') continue;
      const g = ctx.createRadialGradient(o.x, o.y, 2, o.x, o.y, 40);
      g.addColorStop(0, `rgba(255,214,130,${0.30 * dark})`);
      g.addColorStop(1, 'rgba(255,214,130,0)');
      ctx.fillStyle = g;
      ctx.fillRect(o.x - 40, o.y - 40, 80, 80);
    }
    // headlights on moving cars
    const allCars = town.cars.concat(vehicles.driving ? [vehicles.driving] : []);
    for (const c of allCars) {
      if (c.x < view.x - 80 || c.x > view.x + view.w + 80 || c.y < view.y - 80 || c.y > view.y + view.h + 80) continue;
      if (Math.max(Math.abs(c.vel || 0), c.speed || 0) < 8) continue;
      const fx = Math.sin(c.ang || 0), fy = -Math.cos(c.ang || 0);
      const hx = c.x + fx * 14, hy = c.y + fy * 14;
      const g = ctx.createRadialGradient(hx, hy, 2, hx + fx * 22, hy + fy * 22, 30);
      g.addColorStop(0, `rgba(255,240,190,${0.30 * dark})`);
      g.addColorStop(1, 'rgba(255,240,190,0)');
      ctx.fillStyle = g;
      ctx.fillRect(hx - 34, hy - 34, 68 + Math.abs(fx) * 22, 68 + Math.abs(fy) * 22);
    }
    // lit furnaces glow warm
    for (const f of crafting.furnaces) {
      if (!f.lit) continue;
      const lx = f.tx * TILE + 8, ly = f.ty * TILE + 12;
      if (lx < view.x - 60 || lx > view.x + view.w + 60 || ly < view.y - 60 || ly > view.y + view.h + 60) continue;
      const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, 24);
      g.addColorStop(0, `rgba(255,150,60,${0.35 * dark})`);
      g.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(lx - 24, ly - 24, 48, 48);
    }
    // fireflies near forest/water in warm nights
    if (weather.rainLevel === 0) {
      ctx.fillStyle = `rgba(220,255,140,${0.5 * dark})`;
      for (let i = 0; i < 22; i++) {
        const fx = view.x + hash2(i, 7, 60) * view.w;
        const fy = view.y + hash2(i, 8, 61) * view.h;
        const zone = world.zone[Math.floor(fy / TILE) * MAP_W + Math.floor(fx / TILE)] || 0;
        if (zone !== ZONE.FOREST && fieldAt(world.waterF, fx, fy) < -1.5) continue;
        const blink = Math.sin(time * (1 + hash2(i, 9, 62)) * 2 + i * 2.4);
        if (blink < 0.3) continue;
        const ox = Math.sin(time * 0.6 + i * 1.7) * 6, oy = Math.cos(time * 0.44 + i * 2.3) * 5;
        ctx.fillRect(fx + ox, fy + oy, 1.4, 1.4);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}

function C3(rgb) { return `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`; }

// ============================================================== HUD & screens
function uiMouse() {
  return { x: input.mouse.x, y: input.mouse.y, clicked: input.mouse.clicked };
}

function renderHUD(time) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();

  // top-left: day/time/weather
  ui.drawPanel(ctx, 14, 14, 196, 58);
  ui.text(ctx, `Day ${state.day}`, 30, 24, 16, PAL.uiInk, 'left', true);
  ui.text(ctx, state.clockText(), 30, 44, 14, [92, 78, 56]);
  const wi = ui.weatherIcons[weather.kind] || ui.weatherIcons.clear;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(wi, 158, 26, 36, 36);

  // top-right: money
  ui.drawPanel(ctx, W - 176, 14, 162, 44);
  ctx.drawImage(ui.coin, W - 160, 26, 22, 22);
  ui.text(ctx, String(state.money), W - 130, 28, 17, PAL.uiInk, 'left', true);

  // energy bar under clock
  ui.drawPanel(ctx, 14, 78, 196, 34);
  ctx.drawImage(ui.leaf, 26, 86, 18, 18);
  const eW = 140;
  ctx.fillStyle = C3([70, 58, 42]);
  ctx.fillRect(52, 88, eW, 12);
  const ef = state.energy / state.maxEnergy;
  ctx.fillStyle = ef > 0.35 ? C3([118, 178, 82]) : ef > 0.15 ? C3([214, 168, 70]) : C3([196, 88, 68]);
  ctx.fillRect(54, 90, (eW - 4) * ef, 8);

  // watering can level (when can selected)
  const sel = state.inventory[state.hotbarSel];
  if (sel && sel.id === 'tool_can') {
    ui.drawPanel(ctx, 14, 118, 110, 30);
    ctx.drawImage(ui.droplet, 26, 124, 14, 18);
    ui.text(ctx, `${state.canWater}/${state.canWaterMax[state.toolTiers.can]}`, 48, 126, 14, PAL.uiInk, 'left', true);
  }

  // hotbar
  const slotS = 52, gap = 6;
  const hbW = 10 * slotS + 9 * gap;
  const hbX = (W - hbW) / 2, hbY = H - slotS - 18;
  for (let i = 0; i < 10; i++) {
    const x = hbX + i * (slotS + gap);
    ctx.drawImage(ui.slot, x, hbY, slotS, slotS);
    if (i === state.hotbarSel) {
      ctx.strokeStyle = C3(PAL.uiGold);
      ctx.lineWidth = 3;
      ctx.strokeRect(x + 1.5, hbY + 1.5, slotS - 3, slotS - 3);
    }
    ui.drawItem(ctx, state, state.inventory[i], x + 8, hbY + 8, slotS - 16);
    ui.text(ctx, String((i + 1) % 10), x + 5, hbY + 3, 10, [130, 112, 84]);
    if (m.clicked && m.x >= x && m.x <= x + slotS && m.y >= hbY && m.y <= hbY + slotS) {
      state.hotbarSel = i;
      audio.play('click');
    }
  }
  // selected item name
  if (sel) {
    const def = ITEMS[sel.id];
    let nm = def ? def.name : '';
    if (sel.id.startsWith('tool_')) {
      const t = sel.id.slice(5);
      nm = `${TOOLS[t].tiers[state.toolTiers[t]]} ${TOOLS[t].name}`;
    }
    ui.textShadow(ctx, nm, W / 2, hbY - 24, 14, [255, 250, 235], 'center');
  }

  // interaction prompt
  let prompt = null;
  if (vehicles.driving) {
    prompt = Math.abs(vehicles.driving.vel) < 30 ? 'Get out' : null;
  } else {
    for (const z of world.interactZones) {
      if (player.x > z.x && player.x < z.x + z.w && player.y > z.y - 8 && player.y < z.y + z.h + 8) prompt = z.label;
    }
    if (!prompt) {
      const { tx: ftx2, ty: fty2 } = player.facingTile();
      const stn = crafting.stationAt(ftx2, fty2) || crafting.stationAt(player.tileX, player.tileY);
      if (stn) prompt = stn.kind === 'workbench' ? 'Use workbench' : 'Use furnace';
      else if (vehicles.carNear(player.x, player.y)) prompt = 'Enter vehicle';
      else {
        const an = animals.animalNear(player.x, player.y);
        if (an && an.led) prompt = 'Unclip lead';
        else if (an && sel && sel.id === 'lead' && !an.owned) prompt = 'Attach lead';
        else if (player.findTarget('gather')) prompt = 'Gather';
      }
    }
  }
  if (prompt) ui.textShadow(ctx, `[F]  ${prompt}`, W / 2, H - 108, 15, [255, 250, 235], 'center');

  // toasts
  let ty = 128;
  for (const msg of state.messages) {
    const a = Math.min(1, msg.t / 0.5);
    ctx.globalAlpha = a;
    ui.textShadow(ctx, msg.text, W / 2, ty, 14, [255, 246, 224], 'center');
    ctx.globalAlpha = 1;
    ty += 22;
  }
}

function renderInventory() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  ctx.fillStyle = 'rgba(20,24,16,0.5)';
  ctx.fillRect(0, 0, W, H);

  const cols = 10, rows = 3, gap = 8;
  // shrink slots on narrow windows so the whole grid always fits
  const slotS = Math.min(56, Math.floor((W - 24 - 48 - (cols - 1) * gap) / cols));
  const pw = cols * slotS + (cols - 1) * gap + 48;
  const ph = rows * slotS + (rows - 1) * gap + 96;
  const px = (W - pw) / 2, py = (H - ph) / 2;
  ui.drawPanel(ctx, px, py, pw, ph, 3);
  ui.text(ctx, 'Inventory', px + 24, py + 18, 19, PAL.uiInk, 'left', true);
  ui.text(ctx, 'Click a slot to swap with the selected hotbar slot. Tab to close.', px + 24, py + ph - 30, 12, [120, 104, 78]);

  for (let i = 0; i < 30; i++) {
    const cx = px + 24 + (i % cols) * (slotS + gap);
    const cy = py + 52 + Math.floor(i / cols) * (slotS + gap);
    ctx.drawImage(ui.slot, cx, cy, slotS, slotS);
    if (i === state.hotbarSel) {
      ctx.strokeStyle = C3(PAL.uiGold);
      ctx.lineWidth = 3;
      ctx.strokeRect(cx + 1.5, cy + 1.5, slotS - 3, slotS - 3);
    }
    if (i < 10) {
      ctx.fillStyle = 'rgba(110,82,56,0.25)';
      ctx.fillRect(cx + 2, cy + 2, slotS - 4, slotS - 4);
    }
    ui.drawItem(ctx, state, state.inventory[i], cx + 9, cy + 9, slotS - 18);
    if (m.clicked && m.x >= cx && m.x <= cx + slotS && m.y >= cy && m.y <= cy + slotS) {
      const tmp = state.inventory[state.hotbarSel];
      state.inventory[state.hotbarSel] = state.inventory[i];
      state.inventory[i] = tmp;
      audio.play('click');
    }
  }
}

function renderShop() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  ctx.fillStyle = 'rgba(20,24,16,0.55)';
  ctx.fillRect(0, 0, W, H);

  const pw = Math.min(620, W - 24), ph = Math.min(560, H - 24);
  const px = (W - pw) / 2, py = (H - ph) / 2;
  ui.drawPanel(ctx, px, py, pw, ph, 3);
  ui.text(ctx, 'General Store', px + 26, py + 20, 20, PAL.uiInk, 'left', true);
  ctx.drawImage(ui.coin, px + pw - 130, py + 22, 20, 20);
  ui.text(ctx, String(state.money), px + pw - 104, py + 23, 16, PAL.uiInk, 'left', true);

  if (ui.button(ctx, m, px + 26, py + 52, 100, 32, 'Buy')) { ui.shopTab = 'buy'; audio.play('click'); }
  if (ui.button(ctx, m, px + 134, py + 52, 100, 32, 'Sell')) { ui.shopTab = 'sell'; audio.play('click'); }
  ctx.strokeStyle = C3(PAL.uiAccent);
  ctx.lineWidth = 2;
  ctx.strokeRect(ui.shopTab === 'buy' ? px + 27 : px + 135, py + 53, 98, 30);
  if (ui.button(ctx, m, px + pw - 120, py + 52, 94, 32, 'Close')) { ui.mode = 'play'; audio.play('click'); }

  const listY = py + 100;
  if (ui.shopTab === 'buy') {
    let y = listY;
    for (const entry of shopStockFor(ui.shopId)) {
      let name, price, icon, canBuy = true, note = '';
      if (entry.kind === 'seed') {
        const c = CROPS[entry.id];
        if (state.day < c.unlockDay) { continue; }
        name = c.name + ' Seeds'; price = c.seedCost; icon = ui.icons['seed_' + entry.id];
        note = `grows in ${c.days.reduce((a, b) => a + b, 0)}d`;
      } else if (entry.kind === 'item') {
        const it = ITEMS[entry.id];
        name = it.name; price = it.cost; icon = ui.icons[entry.id];
      } else if (entry.kind === 'animal') {
        const an = ANIMALS[entry.id];
        name = an.name; price = an.cost; icon = ui.icons['animal_' + entry.id];
        note = 'joins your farm';
      } else {
        const t = TOOLS[entry.id];
        const tier = state.toolTiers[entry.id];
        if (tier >= 2) { continue; }
        name = `${t.tiers[tier + 1]} ${t.name}`;
        price = t.upgrade[tier + 1];
        icon = ui.icons[`tool_${entry.id}_${tier + 1}`];
        note = 'tool upgrade';
      }
      if (y > py + ph - 60) break;
      ctx.fillStyle = 'rgba(110,82,56,0.12)';
      ctx.fillRect(px + 26, y, pw - 52, 40);
      if (icon) ctx.drawImage(icon, px + 34, y + 6, 28, 28);
      ui.text(ctx, name, px + 74, y + 6, 14, PAL.uiInk, 'left', true);
      if (note) ui.text(ctx, note, px + 74, y + 23, 11, [130, 112, 84]);
      ctx.drawImage(ui.coin, px + pw - 210, y + 11, 16, 16);
      ui.text(ctx, String(price), px + pw - 188, y + 11, 14, PAL.uiInk);
      const afford = state.money >= price;
      if (ui.button(ctx, m, px + pw - 120, y + 5, 86, 30, 'Buy', 12)) {
        if (!afford) { audio.play('error'); }
        else {
          state.money -= price;
          audio.play('buy');
          if (entry.kind === 'seed') state.addItem('seed_' + entry.id, 1);
          else if (entry.kind === 'item') state.addItem(entry.id, 1);
          else if (entry.kind === 'animal') {
            animals.spawn(entry.id, ANIMALS[entry.id].home);
            state.toast(`A new ${ANIMALS[entry.id].name.toLowerCase()} joins your farm.`);
          } else {
            state.toolTiers[entry.id]++;
            if (entry.id === 'can') state.canWater = state.canWaterMax[state.toolTiers.can];
            state.toast(`${TOOLS[entry.id].name} upgraded.`);
          }
        }
      }
      y += 46;
    }
  } else {
    let y = listY;
    ui.text(ctx, 'Click an item to sell one. Hold Shift to sell the stack.', px + 26, y - 22, 12, [130, 112, 84]);
    let shown = 0;
    for (let i = 0; i < state.inventory.length; i++) {
      const s = state.inventory[i];
      if (!s || s.id.startsWith('tool_')) continue;
      const def = ITEMS[s.id];
      if (!def || !def.sell) continue;
      if (y > py + ph - 60) break;
      ctx.fillStyle = 'rgba(110,82,56,0.12)';
      ctx.fillRect(px + 26, y, pw - 52, 40);
      const icon = ui.icons[s.id];
      if (icon) ctx.drawImage(icon, px + 34, y + 6, 28, 28);
      ui.text(ctx, `${def.name}  x${s.n}`, px + 74, y + 10, 14, PAL.uiInk, 'left', true);
      ctx.drawImage(ui.coin, px + pw - 240, y + 11, 16, 16);
      ui.text(ctx, `${def.sell} each`, px + pw - 218, y + 11, 13, PAL.uiInk);
      if (ui.button(ctx, m, px + pw - 120, y + 5, 86, 30, 'Sell', 12)) {
        const n = (input.down('ShiftLeft') || input.down('ShiftRight')) ? s.n : 1;
        state.money += def.sell * n;
        state.shipped += def.sell * n;
        s.n -= n;
        if (s.n <= 0) state.inventory[i] = null;
        audio.play('coin');
      }
      y += 46;
      shown++;
    }
    if (shown === 0) ui.text(ctx, 'Nothing to sell yet. Grow some crops!', px + 26, listY + 10, 14, [130, 112, 84]);
  }
}

// ---------------------------------------------------------------- crafting UI
const CRAFT_CATS = ['ALL', 'TOOLS', 'BUILDING', 'FARMING', 'UTILITY'];

function renderCraft() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  ctx.fillStyle = 'rgba(20,24,16,0.55)';
  ctx.fillRect(0, 0, W, H);

  const atBench = crafting.nearWorkbench(player.x, player.y);
  const pw = Math.min(660, W - 24), ph = Math.min(600, H - 24);
  const px = (W - pw) / 2, py = (H - ph) / 2;
  ui.drawPanel(ctx, px, py, pw, ph, 3);
  ui.text(ctx, atBench ? 'Workbench' : 'Crafting', px + 26, py + 20, 20, PAL.uiInk, 'left', true);
  if (!atBench) ui.text(ctx, 'By hand. Stand near a workbench for more recipes.', px + 26, py + 46, 12, [130, 112, 84]);
  if (ui.button(ctx, m, px + pw - 120, py + 20, 94, 32, 'Close')) { ui.mode = 'play'; audio.play('click'); }

  // category tabs
  let tx = px + 26;
  const cats = CRAFT_CATS;
  for (const cat of cats) {
    const wBtn = 30 + cat.length * 9;
    if (ui.button(ctx, m, tx, py + 66, wBtn, 30, cat, 12)) { ui.craftCat = cat; ui.craftScroll = 0; audio.play('click'); }
    if (ui.craftCat === cat) {
      ctx.strokeStyle = C3(PAL.uiAccent);
      ctx.lineWidth = 2;
      ctx.strokeRect(tx + 1, py + 67, wBtn - 2, 28);
    }
    tx += wBtn + 8;
  }

  const cat = ui.craftCat || 'ALL';
  // show every recipe; locked / bench-gated ones render at half opacity
  const list = RECIPES.filter((r) => cat === 'ALL' || r.cat === cat);
  const rowH = 52;
  const listTop = py + 110;
  const listBot = py + ph - 48;
  const visibleRows = Math.max(1, Math.floor((listBot - listTop) / rowH));
  const maxScroll = Math.max(0, list.length - visibleRows);
  ui.craftScroll = Math.max(0, Math.min(maxScroll, ui.craftScroll || 0));
  const start = ui.craftScroll | 0;
  let y = listTop;
  for (let i = start; i < list.length; i++) {
    const r = list[i];
    if (y + rowH > listBot) break;
    const unlocked = crafting.unlocked(r);
    const needsBench = r.station === 'bench' && !atBench;
    const afford = crafting.canAfford(r);
    const owned = !!(r.tool && state.toolTiers[r.tool[0]] >= r.tool[1] && state.hasToolItem(r.tool[0]));
    const available = unlocked && !needsBench && !owned;
    const dim = !unlocked || needsBench;

    ctx.save();
    if (dim) ctx.globalAlpha = 0.5;

    ctx.fillStyle = 'rgba(110,82,56,0.12)';
    ctx.fillRect(px + 26, y, pw - 52, 46);
    const outId = Object.keys(r.out)[0];
    const icon = r.tool ? ui.icons[`tool_${r.tool[0]}_${r.tool[1]}`] : ui.icons[outId];
    if (icon) ctx.drawImage(icon, px + 34, y + 8, 30, 30);
    const outN = r.out[outId];
    ui.text(ctx, r.name + (outN > 1 && !r.tool ? ` x${outN}` : ''), px + 76, y + 6, 14, PAL.uiInk, 'left', true);
    let ix = px + 76;
    for (const [id, n] of Object.entries(r.cost)) {
      const have = state.countItem(id);
      const ok = have >= n;
      const ic = ui.icons[id];
      if (ic) ctx.drawImage(ic, ix, y + 25, 16, 16);
      ui.text(ctx, `${have}/${n}`, ix + 19, y + 27, 11, ok ? [86, 118, 70] : [176, 84, 68]);
      ix += 62;
    }
    if (!unlocked) {
      const hint = ({ plank: 'gather wood', fiber: 'gather fiber', stone: 'mine stone', bench: 'build workbench' })[r.unlock] || 'locked';
      ui.text(ctx, hint, px + pw - 210, y + 15, 12, [150, 120, 90], 'right');
    } else if (needsBench) {
      ui.text(ctx, 'workbench', px + pw - 210, y + 15, 12, [150, 120, 90], 'right');
    }

    if (owned) {
      ui.text(ctx, 'Owned', px + pw - 81, y + 15, 12, [130, 112, 84], 'center');
    } else if (ui.button(ctx, m, px + pw - 128, y + 8, 94, 30, 'Craft', 12)) {
      if (!unlocked) { audio.play('error'); state.toast('Recipe not unlocked yet.'); }
      else if (needsBench) { audio.play('error'); state.toast('This needs a workbench nearby.'); }
      else {
        const reps = (input.down('ShiftLeft') || input.down('ShiftRight')) && !r.tool ? 5 : 1;
        for (let k = 0; k < reps; k++) if (!crafting.craft(r)) break;
      }
    }
    if ((!afford || !available) && !owned) {
      ctx.fillStyle = 'rgba(90,70,50,0.25)';
      ctx.fillRect(px + pw - 128, y + 8, 94, 30);
    }
    ctx.restore();
    y += rowH;
  }
  const scrollHint = maxScroll > 0 ? '  ·  scroll for more' : '';
  ui.text(ctx, 'C to close  ·  Shift-click crafts 5' + scrollHint, px + 26, py + ph - 30, 12, [120, 104, 78]);
}

// ---------------------------------------------------------------- furnace UI
function renderFurnace() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  const f = ui.furnaceRef;
  if (!f) { ui.mode = 'play'; return; }
  ctx.fillStyle = 'rgba(20,24,16,0.55)';
  ctx.fillRect(0, 0, W, H);

  const pw = 520, ph = 360;
  const px = (W - pw) / 2, py = (H - ph) / 2;
  ui.drawPanel(ctx, px, py, pw, ph, 3);
  ui.text(ctx, 'Stone Furnace', px + 26, py + 20, 20, PAL.uiInk, 'left', true);
  if (ui.button(ctx, m, px + pw - 120, py + 20, 94, 32, 'Close')) { ui.mode = 'play'; audio.play('click'); }

  const slotS = 64;
  const inX = px + 70, fuX = px + 70, outX = px + pw - 140;
  const inY = py + 90, fuY = py + 210, outY = py + 148;

  const drawStack = (stack, x, y, label) => {
    ctx.drawImage(ui.slot, x, y, slotS, slotS);
    ui.text(ctx, label, x + slotS / 2, y - 18, 12, [120, 104, 78], 'center');
    if (stack) {
      const ic = ui.icons[stack.id];
      if (ic) ctx.drawImage(ic, x + 12, y + 12, slotS - 24, slotS - 24);
      ui.textShadow(ctx, String(stack.n), x + slotS - 6, y + slotS - 16, 12, [255, 250, 235], 'right');
    }
    return m.clicked && m.x >= x && m.x <= x + slotS && m.y >= y && m.y <= y + slotS;
  };

  // INPUT slot: click to add smeltable from selected hotbar, or take back
  if (drawStack(f.input, inX, inY, 'INPUT')) {
    const sel = state.inventory[state.hotbarSel];
    if (sel && SMELTS[sel.id] && (!f.input || f.input.id === sel.id)) {
      if (!f.input) f.input = { id: sel.id, n: 0 };
      f.input.n += sel.n || 1;
      state.inventory[state.hotbarSel] = null;
      audio.play('place');
    } else if (f.input) {
      if (state.canFit(f.input.id, f.input.n)) {
        state.addItem(f.input.id, f.input.n);
        f.input = null; f.progress = 0;
        audio.play('pickup');
      } else { state.toast('Inventory is full.'); audio.play('error'); }
    } else audio.play('error');
  }
  // FUEL slot
  if (drawStack(f.fuel, fuX, fuY, 'FUEL')) {
    const sel = state.inventory[state.hotbarSel];
    if (sel && FUELS[sel.id] && (!f.fuel || f.fuel.id === sel.id)) {
      if (!f.fuel) f.fuel = { id: sel.id, n: 0 };
      f.fuel.n += sel.n || 1;
      state.inventory[state.hotbarSel] = null;
      if (!f.lit) audio.play('furnaceLight');
      else audio.play('place');
    } else if (f.fuel) {
      if (state.canFit(f.fuel.id, f.fuel.n)) {
        state.addItem(f.fuel.id, f.fuel.n);
        f.fuel = null;
        audio.play('pickup');
      } else { state.toast('Inventory is full.'); audio.play('error'); }
    } else audio.play('error');
  }
  // OUTPUT slot
  if (drawStack(f.out, outX, outY, 'OUTPUT')) {
    if (f.out) {
      if (state.canFit(f.out.id, f.out.n)) {
        state.addItem(f.out.id, f.out.n);
        state.toast(`+${f.out.n} ${ITEMS[f.out.id].name}`);
        f.out = null;
        audio.play('pickup');
      } else { state.toast('Inventory is full.'); audio.play('error'); }
    }
  }

  // progress arrow + burn meter
  const arrowX = px + 190, arrowY = py + 168;
  ctx.fillStyle = C3(PAL.uiWoodDark);
  ctx.fillRect(arrowX, arrowY, 150, 10);
  const prog = f.input && SMELTS[f.input.id] ? Math.min(1, f.progress / SMELTS[f.input.id].time) : 0;
  ctx.fillStyle = C3([214, 140, 60]);
  ctx.fillRect(arrowX + 2, arrowY + 2, 146 * prog, 6);
  ctx.beginPath();
  ctx.moveTo(arrowX + 158, arrowY - 4);
  ctx.lineTo(arrowX + 172, arrowY + 5);
  ctx.lineTo(arrowX + 158, arrowY + 14);
  ctx.closePath();
  ctx.fillStyle = C3(PAL.uiWoodDark);
  ctx.fill();
  // flame indicator under input->fuel
  const burnFrac = f.burnMax > 0 ? f.burnLeft / f.burnMax : 0;
  ui.text(ctx, f.lit ? 'Burning' : 'Cold', px + 190, py + 216, 13, f.lit ? [190, 110, 50] : [120, 104, 78], 'left', true);
  ctx.fillStyle = C3(PAL.uiWoodDark);
  ctx.fillRect(px + 190, py + 236, 120, 8);
  ctx.fillStyle = C3([222, 120, 46]);
  ctx.fillRect(px + 192, py + 238, 116 * burnFrac, 4);

  ui.text(ctx, 'Click a slot with a hotbar item selected to load it.', px + 26, py + ph - 52, 12, [120, 104, 78]);
  ui.text(ctx, 'Logs and planks smelt into charcoal. Charcoal burns longest.', px + 26, py + ph - 34, 12, [120, 104, 78]);
}

// ---------------------------------------------------------------- dealership UI
function renderDealer() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  ctx.fillStyle = 'rgba(20,24,16,0.55)';
  ctx.fillRect(0, 0, W, H);

  const pw = Math.min(700, W - 24), ph = Math.min(600, H - 24);
  const px = (W - pw) / 2, py = (H - ph) / 2;
  ui.drawPanel(ctx, px, py, pw, ph, 3);
  ui.text(ctx, 'Vale Motors', px + 26, py + 20, 20, PAL.uiInk, 'left', true);
  ui.text(ctx, '"Every road starts somewhere."', px + 26, py + 46, 12, [130, 112, 84]);
  ctx.drawImage(ui.coin, px + pw - 220, py + 24, 20, 20);
  ui.text(ctx, String(state.money), px + pw - 194, py + 25, 16, PAL.uiInk, 'left', true);
  if (ui.button(ctx, m, px + pw - 120, py + 20, 94, 32, 'Close')) { ui.mode = 'play'; audio.play('click'); }

  let y = py + 90;
  for (const [model, def] of Object.entries(VEHICLES)) {
    ctx.fillStyle = 'rgba(110,82,56,0.12)';
    ctx.fillRect(px + 26, y, pw - 52, 132);
    // preview: north-facing sprite, scaled up
    const set = vehicleArt[model][0];
    const spr = set.steps[4];   // east-facing looks best in a row
    ctx.imageSmoothingEnabled = false;
    const sc = 3;
    ctx.drawImage(spr, px + 40, y + 66 - (spr.height * sc) / 6, spr.width * sc / 1.5, spr.height * sc / 1.5);
    ui.text(ctx, def.name, px + 190, y + 12, 17, PAL.uiInk, 'left', true);
    ui.text(ctx, def.desc, px + 190, y + 36, 12, [120, 104, 78]);
    // stat pips
    let sy = y + 58;
    for (const [stat, v] of Object.entries(def.stats)) {
      ui.text(ctx, stat, px + 190, sy, 11, [130, 112, 84]);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i < v ? C3(PAL.uiAccent) : 'rgba(110,82,56,0.25)';
        ctx.fillRect(px + 260 + i * 14, sy + 3, 10, 7);
      }
      sy += 18;
    }
    ctx.drawImage(ui.coin, px + pw - 250, y + 16, 18, 18);
    ui.text(ctx, String(def.price), px + pw - 226, y + 17, 16, PAL.uiInk, 'left', true);
    const owned = vehicles.cars.some((c) => c.model === model);
    if (owned) {
      ui.text(ctx, 'In your lot', px + pw - 96, y + 58, 13, [86, 118, 70], 'center', true);
    } else if (ui.button(ctx, m, px + pw - 150, y + 50, 108, 34, 'Buy', 14)) {
      if (vehicles.buy(model, 0)) ui.mode = 'play';
    }
    y += 144;
  }
  // recovery service: tows a lost/stuck car back to the dealership lot
  if (vehicles.cars.length > 0 && y < py + ph - 46) {
    ui.text(ctx, 'Lost your car somewhere out there?', px + 26, y + 8, 12, [120, 104, 78]);
    if (ui.button(ctx, m, px + pw - 210, y, 168, 32, 'Tow to lot (150g)', 12)) {
      if (state.money >= 150) {
        state.money -= 150;
        const dest = deliveryLot(world);
        vehicles.cars.forEach((c, i) => {
          if (dest.lot) {
            c.x = (dest.lot.x0 + 2.5 + i * 2.5) * TILE;
            c.y = ((dest.lot.y0 + dest.lot.y1) / 2) * TILE;
          } else {
            c.x = dest.x + i * 40; c.y = dest.y;
          }
          c.ang = 0; c.vel = 0;
        });
        state.toast('Your vehicles were towed to the lot.');
        state.save();
        audio.play('coin');
      } else audio.play('error');
    }
  }
}

function renderMenu() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  ctx.fillStyle = 'rgba(20,24,16,0.55)';
  ctx.fillRect(0, 0, W, H);
  const pw = 360, ph = 340;
  const px = (W - pw) / 2, py = (H - ph) / 2;
  ui.drawPanel(ctx, px, py, pw, ph, 3);
  ui.text(ctx, 'Paused', px + pw / 2, py + 24, 20, PAL.uiInk, 'center', true);
  let y = py + 70;
  if (ui.button(ctx, m, px + 40, y, pw - 80, 40, 'Resume')) { ui.mode = 'play'; audio.play('click'); }
  y += 54;
  if (ui.button(ctx, m, px + 40, y, pw - 80, 40, 'Save Game')) { state.save(); state.toast('Game saved.'); audio.play('chime'); ui.mode = 'play'; }
  y += 54;
  if (ui.button(ctx, m, px + 40, y, pw - 80, 40, `Volume: ${Math.round(audio.volume * 100)}%`)) {
    audio.setVolume(audio.volume >= 0.99 ? 0 : Math.min(1, audio.volume + 0.2));
    audio.play('click');
  }
  y += 54;
  ui.text(ctx, 'WASD move · Shift run · Space/Click use', px + pw / 2, y + 6, 12, [120, 104, 78], 'center');
  ui.text(ctx, 'F interact · Tab inventory · wheel hotbar', px + pw / 2, y + 24, 12, [120, 104, 78], 'center');
  ui.text(ctx, 'Esc pause · sleep in bed at night', px + pw / 2, y + 42, 12, [120, 104, 78], 'center');
}

function renderTitle() {
  beginWorldPass();
  chunks.ensureVisible(cam.rect());
  const cx0 = Math.max(0, Math.floor(cam.x / CHUNK_PX)), cy0 = Math.max(0, Math.floor(cam.y / CHUNK_PX));
  const cx1 = Math.min(CHUNKS_X - 1, Math.floor((cam.x + cam.vw) / CHUNK_PX)), cy1 = Math.min(CHUNKS_Y - 1, Math.floor((cam.y + cam.vh) / CHUNK_PX));
  for (let cy = cy0; cy <= cy1; cy++)
    for (let cx = cx0; cx <= cx1; cx++) {
      const c = chunks.get(cx, cy);
      if (c) ctx.drawImage(c, cx * CHUNK_PX, cy * CHUNK_PX);
    }
  const view = cam.rect();
  const objs = world.grid.query(view.x - 100, view.y - 100, view.x + view.w + 100, view.y + view.h + 100, queryBuf);
  objs.sort((a, b) => a.y - b.y);
  rebuildFenceIndex();
  for (const o of objs) {
    if (o.removed) continue;
    if (o.type === 'building') ctx.drawImage(o.spec.canvas, o.x, o.y);
    else if (o.type === 'fence') renderFence(o);
    else if (o.type === 'prop') ctx.drawImage(o.spec.canvas, Math.round(o.x - o.spec.w / 2), Math.round(o.y - o.spec.h / 2));
  }
  for (const o of objs) if (!o.removed && o.type === 'tree')
    ctx.drawImage(o.spec.canvas, Math.round(o.x - o.spec.w / 2), Math.round(o.y - o.spec.h / 2));
  beginUIPass();

  const W = canvas.width, H = canvas.height;
  const m = uiMouse();
  ctx.fillStyle = 'rgba(22,30,18,0.45)';
  ctx.fillRect(0, 0, W, H);

  ui.textShadow(ctx, 'ALDER VALE', W / 2, H * 0.26, 64, [240, 230, 200], 'center');
  ui.textShadow(ctx, 'a countryside farming tale', W / 2, H * 0.26 + 78, 18, [200, 190, 160], 'center', false);

  const bw = 280, bx = (W - bw) / 2;
  let by = H * 0.48;
  if (ui.button(ctx, m, bx, by, bw, 48, 'New Game', 16)) {
    audio.ensure();
    GameState.clearSave();
    // reload latest official map + spawn
    const doc = loadWorldDocument();
    if (doc) rebuildWorldFromDoc(doc);
    startNewOrIdle();
    ui.mode = 'play';
    audio.play('chime');
  }
  by += 56;
  if (GameState.hasSave()) {
    if (ui.button(ctx, m, bx, by, bw, 48, 'Continue', 16)) {
      audio.ensure();
      if (continueGame()) { ui.mode = 'play'; audio.play('chime'); }
    }
    by += 56;
  }
  if (ui.button(ctx, m, bx, by, bw, 48, 'Map Editor', 16)) {
    enterEditor();
    audio.play('open');
  }
  ui.text(ctx, 'WASD to move · Space to use tools · F to interact', W / 2, H - 60, 13, [190, 182, 156], 'center');
}

boot();

// dev-only handle (stripped in release pass)
window.__av = {
  tp(tx, ty) { player.x = tx * TILE; player.y = ty * TILE; cam.follow(player.x, player.y, 1, true); },
  get state() { return state; }, get world() { return world; }, get cam() { return cam; },
  get crafting() { return crafting; }, get vehicles() { return vehicles; },
  get town() { return town; }, get animals() { return animals; }, get player() { return player; },
  get ui() { return ui; }, get art() { return art; }, get editor() { return editor; },
  get weather() { return weather; },
  get interior() { return interiorScene; },
  give(id, n = 1) { state.addItem(id, n); },
  hour(h) { state.timeMin = h * 60; },
  setWeather(k) {
    if (weather?.setPreview) weather.setPreview(k);
    else { weather.kind = k; weather.rainLevel = k === 'rain' ? 0.5 : k === 'storm' ? 1 : 0; }
  },
  enterInterior, exitInterior, interact,
  enterEditor, exitEditor, saveWorld: () => editor?.save(),
  listBackups: listWorldBackups, loadBackup: loadWorldBackup,
};
