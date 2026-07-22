// Map Editor — WYSIWYG world builder using the live game renderer.

import { TILE, MAP_W, MAP_H, WORLD_W, WORLD_H, GROUND, ZONE } from '../world/map.js';
import {
  captureWorldDocument, saveWorldDocument, loadWorldDocument,
  validateWorldDocument, WORLD_DOC_VERSION, WORLD_STORAGE_KEY, clearWorldDocument,
  loadWorldBackup, listWorldBackups,
} from '../world/document.js';
import { buildCatalog, filterCatalog, makeThumb } from './catalog.js';
import { History } from './history.js';
import { ZOOM } from '../core/camera.js';
import { PAL } from '../art/palette.js';
import {
  stampPathBrush, erasePathBrush, stampWaterBrush, stampAsphaltBrush,
  stampRoadPolyline, stampStreetPolyline, stampPond, stampStreamPolyline,
  stampPenFences, rebuildPathFields, rebuildStreetFields, rebuildWaterFields,
  reclassifyGroundRegion, rebuildBuildingSolid, rebuildBuildingInteract,
  stampStreetIntersections,
} from '../world/stamp.js';
import {
  createInteriorDoc, linkBuildingInterior, encodeInterior, instantiateInterior, INT_FLOOR,
} from '../world/interiors.js';
import {
  ensureTrafficGraph, addTrafficNode, connectTrafficNodes, removeTrafficNode,
  disconnectTrafficEdge, addOppositeLane, pickTrafficEdge, autoConnectNearby,
} from '../world/traffic.js';
import { VEG_DENSITY, FOREST_PRESETS } from '../world/registry.js';
import { refreshTileMaskRegion } from '../world/autotile.js';

const BRUSH_SIZES = [1, 3, 5, 9, 15];
const PREFAB_KEY = 'aldervale.editor.prefabs';
const MAPS_INDEX_KEY = 'aldervale.world.maps';
const DRAFT_KEY = 'aldervale.world.draft';
const LAYER_LABELS = ['Layers OFF', 'Layer tint', 'Isolate ground', 'Isolate props', 'Isolate buildings', 'Isolate canopies'];
const INTERACT_CYCLE = [null, 'sleep', 'shop', 'dealer', 'coop', 'barn', 'flavor', 'enter'];
const PLACE_CYCLE = ['home', 'shop', 'cafe', 'town'];
const VEG_MIX_PRESETS = {
  all: null,
  grass: ['wildgrass'],
  flowers: ['flowerbed'],
  rocks: ['rockS', 'rockWarm'],
  under: ['mushroom', 'log', 'stump', 'wildgrass'],
  shore: ['reeds', 'rockWarm'],
};

export class MapEditor {
  constructor(ctx) {
    this.ctx = ctx; // game context bag filled by main
    this.active = false;
    this.tool = 'select';
    this.brushSize = 1;
    this.brushIndex = 0;
    this.catalog = [];
    this.collapsed = new Set();
    this.search = '';
    this.selectedAsset = null;
    this.selection = [];
    this.drag = null; // { mode, ox, oy, sx, sy, startObjs }
    this.marquee = null;
    this.history = new History();
    this.showCollisions = false;
    this.showGrid = true;
    this.showMarkers = true;
    this.showLayers = false;
    this.showRoutes = true;
    this.snap = 'free'; // free | tile | half
    this.randomVariant = true;
    this.layerMode = 0; // 0 off … isolate modes
    this.status = 'Map Editor';
    this.panelLeft = true;
    this.panelRight = true;
    this.thumbs = new Map();
    this.autosaveT = 0;
    this.dirty = false;
    this.playtestReturn = null;
    this.hoverTile = null;
    this.scrollLib = 0;
    this.msg = null;
    this.msgT = 0;
    this.previewHour = null;
    this.previewWeather = null;
    this.openCats = new Set(['terrain', 'trees', 'buildings', 'gameplay', 'tools', 'prefabs']);
    this.clipboard = null;
    this.prefabs = loadPrefabs();
    this.prefabCategoryFilter = '';
    this.poly = null; // { kind:'path'|'road'|'traffic'|…, pts:[] }
    this.hideLayers = { ground: false, props: false, buildings: false, canopies: false };
    this.editingInteriorId = null; // null = exterior
    this._exteriorSnapshot = null;
    this.vegDensity = 'medium';
    this.vegSpacingOverride = null;
    this.vegClusterOverride = null;
    this.vegUnderstoryOverride = null;
    this.vegMix = 'all';
    this.vegVariantFilter = null;
    this.validateReport = null;
    this.roadWidth = 2.0;
    this.roadSidewalk = true;
    this.roadCurb = true;
    this.roadMarkings = true;
    this.waterWidth = 2.0;
    this.showYSortLabels = false;
    this.trafficConnectFrom = null;
    this.shoreReeds = true;
  }

  bind(bag) {
    Object.assign(this.ctx, bag);
    this.catalog = buildCatalog(bag.art);
    this.thumbs.clear();
  }

  enter() {
    this.active = true;
    this.selection = [];
    this.tool = 'select';
    this.status = 'Editing: ' + (this.ctx.world.sourceDoc?.meta?.name || 'Official Starting Map');
    this.toast('Map Editor — WASD pan · wheel zoom · click to edit');
    ensureTrafficGraph(this.ctx.world);
    // free camera near farm
    const cam = this.ctx.cam;
    cam.x = 40 * TILE; cam.y = 40 * TILE;
    this.checkDraftRecovery();
  }

  checkDraftRecovery() {
    this.draftOffer = null;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw);
      if (!draft?.doc || !draft.savedAt) return;
      this.draftOffer = draft;
      const ageMin = Math.max(0, Math.round((Date.now() - draft.savedAt) / 60000));
      this.toast(`Autosave draft available (${ageMin}m) — Restore Draft in panel`);
    } catch (_) { /* ignore corrupt draft */ }
  }

  restoreDraftOffer() {
    if (!this.draftOffer?.doc) { this.toast('No draft to restore'); return; }
    if (this.editingInteriorId) this.exitInteriorEditor();
    this.ctx.loadEditorMap?.(this.draftOffer.doc);
    this.dirty = true;
    this.draftOffer = null;
    this.toast('Restored autosave draft');
  }

  dismissDraftOffer() {
    this.draftOffer = null;
    try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
    this.toast('Draft discarded');
  }

  exit() {
    if (this.editingInteriorId) this.exitInteriorEditor();
    this.active = false;
    this.selection = [];
    this.drag = null;
  }

  toast(t) { this.msg = t; this.msgT = 2.5; }

  getTrafficGraph() {
    const w = this.ctx.world;
    if (!w.trafficGraph) ensureTrafficGraph(w);
    return w.trafficGraph;
  }

  cycleLayers() {
    this.layerMode = (this.layerMode + 1) % LAYER_LABELS.length;
    this.showLayers = this.layerMode > 0;
    // 0 off, 1 tint all, 2 isolate ground, 3 props, 4 buildings, 5 canopies
    this.hideLayers = {
      ground: this.layerMode >= 3,
      props: this.layerMode === 2 || this.layerMode === 4 || this.layerMode === 5,
      buildings: this.layerMode === 2 || this.layerMode === 3 || this.layerMode === 5,
      canopies: this.layerMode === 2 || this.layerMode === 3 || this.layerMode === 4,
    };
    if (this.layerMode === 1) {
      this.hideLayers = { ground: false, props: false, buildings: false, canopies: false };
    }
    this.toast(LAYER_LABELS[this.layerMode]);
  }

  // -------------------------------------------------------------- interiors
  createInteriorForSelection(opts = {}) {
    const b = this.selection.find((o) => o.type === 'building');
    if (!b) { this.toast('Select a building first'); return null; }
    const w = this.exteriorWorld();
    if (!w.interiors) w.interiors = structuredClone(w.sourceDoc?.interiors || {});
    let iid = opts.interiorId;
    if (!iid && opts.pickExisting) {
      const ids = Object.keys(w.interiors || {});
      const hint = ids.length ? ids.join(', ') : '(none yet)';
      iid = prompt(`Link to existing interior id (or blank to create new):\n${hint}`, b.interiorId || '');
      if (iid === null) return null;
      iid = iid.trim() || undefined;
    }
    iid = linkBuildingInterior(w, b, w.interiors, { interiorId: iid });
    rebuildBuildingInteract(w, b);
    this.dirty = true;
    this.toast(`Linked interior "${iid}"`);
    return iid;
  }

  placeInteriorDoorMarker(wx, wy) {
    const w = this.ctx.world;
    if (!w.isInterior && !this.editingInteriorId) {
      this.toast('Open an interior to place door markers');
      return;
    }
    const id = prompt('Marker id', `door_${Date.now().toString(36).slice(-4)}`);
    if (!id) return;
    const type = prompt('Type: door | interact | entry', 'door') || 'door';
    const mk = {
      id, type,
      x: wx, y: wy,
      destMap: type === 'door' ? 'exterior' : undefined,
      destMarker: type === 'door' ? null : undefined,
      facing: 2,
      interact: type === 'interact' ? 'flavor' : undefined,
    };
    (w.editorMarkers || (w.editorMarkers = [])).push(mk);
    if (w.markers && w.markers !== w.editorMarkers) w.markers.push(mk);
    mk._editorKind = 'interiorMarker';
    this.selection = [mk];
    this.dirty = true;
    this.toast(`Placed ${type} marker "${id}"`);
  }

  exteriorWorld() {
    return this._exteriorSnapshot?.world || this.ctx.world;
  }

  openInteriorEditor(id) {
    if (!id) {
      const b = this.selection.find((o) => o.type === 'building');
      id = b?.interiorId || prompt('Interior id to edit');
      if (!id) return;
    }
    if (this.editingInteriorId) this.syncInteriorToDoc();
    const ext = this.exteriorWorld();
    if (!ext.interiors) ext.interiors = structuredClone(ext.sourceDoc?.interiors || {});
    if (!ext.interiors[id]) {
      ext.interiors[id] = createInteriorDoc(id, id);
    }
    this._exteriorSnapshot = {
      world: ext,
      cam: { x: this.ctx.cam.x, y: this.ctx.cam.y },
    };
    const iw = instantiateInterior(ext.interiors[id], this.ctx.art.props);
    iw.interiors = ext.interiors;
    iw.sourceDoc = ext.sourceDoc;
    iw.editorMarkers = iw.markers || iw.editorMarkers || [];
    this.ctx.world = iw;
    this.editingInteriorId = id;
    this.selection = [];
    this.tool = 'select';
    this.ctx.cam.x = 0;
    this.ctx.cam.y = 0;
    this.status = `Interior: ${id}`;
    this.toast(`Editing interior ${id} — Esc / Exit Interior to leave`);
  }

  syncInteriorToDoc() {
    if (!this.editingInteriorId) return;
    const iw = this.ctx.world;
    const encoded = encodeInterior({
      id: iw.id || this.editingInteriorId,
      name: iw.name || this.editingInteriorId,
      w: iw.w, h: iw.h,
      ground: iw.ground,
      solid: iw.solid,
      props: (iw.props || []).filter((p) => !p.removed).map((p) => ({
        id: p.id, kind: p.kind, vi: p.vi || 0, x: p.x, y: p.y,
      })),
      markers: iw.editorMarkers || iw.markers || [],
      npcSpawns: iw.npcSpawns || [],
    });
    const ext = this._exteriorSnapshot?.world;
    if (ext) {
      if (!ext.interiors) ext.interiors = {};
      ext.interiors[this.editingInteriorId] = encoded;
      if (ext.sourceDoc) {
        if (!ext.sourceDoc.interiors) ext.sourceDoc.interiors = {};
        ext.sourceDoc.interiors[this.editingInteriorId] = encoded;
      }
    }
  }

  exitInteriorEditor() {
    if (!this.editingInteriorId) return;
    this.syncInteriorToDoc();
    if (this._exteriorSnapshot) {
      this.ctx.world = this._exteriorSnapshot.world;
      this.ctx.cam.x = this._exteriorSnapshot.cam.x;
      this.ctx.cam.y = this._exteriorSnapshot.cam.y;
    }
    this.editingInteriorId = null;
    this._exteriorSnapshot = null;
    this.selection = [];
    this.dirty = true;
    this.status = 'Editing: ' + (this.ctx.world.sourceDoc?.meta?.name || 'Official Starting Map');
    this.toast('Back to exterior');
  }

  flipSelection() {
    if (!this.selection.length) return;
    for (const o of this.selection) {
      if (o.type === 'tree') o.mirror = !o.mirror;
      else if (o._editorKind === 'displayCar') o.ang = (o.ang || 0) + Math.PI;
    }
    this.dirty = true;
    this.toast('Flipped');
  }

  rotateSelection() {
    if (!this.selection.length) return;
    for (const o of this.selection) {
      if (o._editorKind === 'displayCar') o.ang = (o.ang || 0) + Math.PI / 2;
      else if (o._editorKind === 'crosswalk') {
        o.axis = o.axis === 'h' ? 'v' : 'h';
        this.markRectChunks(o);
      } else if (o.type === 'fence') {
        o.orient = o.orient === 'h' ? 'v' : 'h';
        this.reinsert(o);
      }
    }
    this.dirty = true;
    this.toast('Rotated');
  }

  restampOrganic(kind) {
    const w = this.ctx.world;
    if (kind === 'path' || kind === 'all') rebuildPathFields(w);
    if (kind === 'road' || kind === 'all') rebuildStreetFields(w);
    if (kind === 'stream' || kind === 'water' || kind === 'all') rebuildWaterFields(w);
    reclassifyGroundRegion(w, 0, 0, MAP_W - 1, MAP_H - 1, this.ctx.chunks);
  }

  applyWorldRectGround(rect, listKey) {
    const w = this.ctx.world;
    for (let ty = rect.y0; ty < rect.y1; ty++)
      for (let tx = rect.x0; tx < rect.x1; tx++) {
        if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) continue;
        const i = ty * MAP_W + tx;
        if (listKey === 'parkingRects') w.ground[i] = GROUND.PARK;
        else if (listKey === 'plazaRects') w.ground[i] = GROUND.PLAZA;
        else if (listKey === 'fieldRects') {
          w.zone[i] = ZONE.FIELD;
          if (w.ground[i] === GROUND.GRASS || w.ground[i] === GROUND.PATH) w.ground[i] = GROUND.ROWS;
        } else if (listKey === 'plotRects') {
          if (w.ground[i] === GROUND.GRASS) w.ground[i] = GROUND.TILLED;
          w.zone[i] = ZONE.FARM;
        }
        this.ctx.chunks.markDirtyTile(tx, ty);
      }
  }

  markRectChunks(rect) {
    if (!rect) return;
    if (rect.x0 != null) {
      for (let ty = rect.y0; ty < rect.y1; ty++)
        for (let tx = rect.x0; tx < rect.x1; tx++)
          this.ctx.chunks.markDirtyTile(tx, ty);
    } else if (rect.x != null) {
      this.ctx.chunks.markDirtyTile(Math.floor(rect.x), Math.floor(rect.y));
    }
  }

  thumb(item) {
    if (!this.thumbs.has(item.id)) this.thumbs.set(item.id, makeThumb(item, 44));
    return this.thumbs.get(item.id);
  }

  worldMouse() {
    const { input, cam, editorZoom } = this.ctx;
    const z = editorZoom || ZOOM;
    return {
      x: cam.x + input.mouse.x / z,
      y: cam.y + input.mouse.y / z,
      tx: Math.floor((cam.x + input.mouse.x / z) / TILE),
      ty: Math.floor((cam.y + input.mouse.y / z) / TILE),
      down: input.mouse.down,
      clicked: input.mouse.clicked,
    };
  }

  snapPos(x, y) {
    if (this.snap === 'tile') return { x: Math.floor(x / TILE) * TILE + TILE / 2, y: Math.floor(y / TILE) * TILE + TILE / 2 };
    if (this.snap === 'half') return { x: Math.round(x / (TILE / 2)) * (TILE / 2), y: Math.round(y / (TILE / 2)) * (TILE / 2) };
    return { x, y };
  }

  // -------------------------------------------------------------- update
  update(dt) {
    if (!this.active) return;
    const { input, cam, chunks } = this.ctx;
    const z = this.ctx.editorZoom || ZOOM;

    if (this.msgT > 0) this.msgT -= dt;

    // camera pan
    let mx = 0, my = 0;
    if (input.down('KeyW') || input.down('ArrowUp')) my -= 1;
    if (input.down('KeyS') || input.down('ArrowDown')) my += 1;
    if (input.down('KeyA') || input.down('ArrowLeft')) mx -= 1;
    if (input.down('KeyD') || input.down('ArrowRight')) mx += 1;
    if (mx || my) {
      const len = Math.hypot(mx, my) || 1;
      const speed = (input.down('ShiftLeft') || input.down('ShiftRight') ? 520 : 260) * dt * (3 / z);
      cam.x = Math.max(0, Math.min(WORLD_W - cam.vw, cam.x + (mx / len) * speed));
      cam.y = Math.max(0, Math.min(WORLD_H - cam.vh, cam.y + (my / len) * speed));
      cam.x = Math.round(cam.x); cam.y = Math.round(cam.y);
    }
    // middle-mouse / space drag pan
    if ((input.down('Space') || input.mouse.middle) && input.mouse.down) {
      if (!this._panLast) this._panLast = { x: input.mouse.x, y: input.mouse.y };
      else {
        cam.x = Math.round(Math.max(0, Math.min(WORLD_W - cam.vw, cam.x - (input.mouse.x - this._panLast.x) / z)));
        cam.y = Math.round(Math.max(0, Math.min(WORLD_H - cam.vh, cam.y - (input.mouse.y - this._panLast.y) / z)));
        this._panLast = { x: input.mouse.x, y: input.mouse.y };
      }
    } else this._panLast = null;

    // zoom via wheel when not over UI panels (fractional; can fit whole map)
    if (input.mouse.wheel && !this._overPanel) {
      const dir = input.mouse.wheel > 0 ? -1 : 1;
      const step = z <= 1 ? 0.1 : z <= 2 ? 0.25 : 0.5;
      this.ctx.setEditorZoom?.(z + dir * step);
    }

    // shortcuts
    if (input.hit('KeyS') && (input.down('ControlLeft') || input.down('ControlRight'))) { this.save(); return; }
    if (input.hit('KeyZ') && (input.down('ControlLeft') || input.down('ControlRight'))) {
      const l = this.history.undo(); if (l) this.toast('Undo: ' + l);
      return;
    }
    if ((input.hit('KeyY') && (input.down('ControlLeft') || input.down('ControlRight'))) ||
        (input.hit('KeyZ') && input.down('ShiftLeft'))) {
      const l = this.history.redo(); if (l) this.toast('Redo: ' + l);
      return;
    }
    if (input.hit('Delete') || input.hit('Backspace')) this.deleteSelection();
    if (input.hit('KeyD') && (input.down('ControlLeft') || input.down('ControlRight'))) this.duplicateSelection();
    if (input.hit('KeyC') && (input.down('ControlLeft') || input.down('ControlRight'))) this.copySelection();
    if (input.hit('KeyV') && (input.down('ControlLeft') || input.down('ControlRight'))) this.pasteClipboard();
    if (input.hit('Enter') && this.poly) this.finishPolyline();
    if (input.hit('Escape')) {
      if (this.poly) { this.poly = null; this.toast('Polyline cancelled'); }
      else if (this.editingInteriorId) this.exitInteriorEditor();
      else if (this.trafficConnectFrom) { this.trafficConnectFrom = null; this.toast('Connect cancelled'); }
      else { this.selection = []; this.selectedAsset = null; this.tool = 'select'; }
    }
    if (input.hit('Digit1')) this.tool = 'select';
    if (input.hit('Digit2')) this.tool = 'paint';
    if (input.hit('Digit3')) this.tool = 'place';
    if (input.hit('Digit4')) this.tool = 'eraser';
    if (input.hit('BracketLeft')) { this.brushIndex = Math.max(0, this.brushIndex - 1); this.brushSize = BRUSH_SIZES[this.brushIndex]; }
    if (input.hit('BracketRight')) { this.brushIndex = Math.min(BRUSH_SIZES.length - 1, this.brushIndex + 1); this.brushSize = BRUSH_SIZES[this.brushIndex]; }
    if (input.hit('KeyG')) this.showGrid = !this.showGrid;
    if (input.hit('KeyC') && !(input.down('ControlLeft') || input.down('ControlRight'))) this.showCollisions = !this.showCollisions;
    if (input.hit('KeyL')) this.cycleLayers();
    if (input.hit('KeyH') && !(input.down('ControlLeft') || input.down('ControlRight'))) this.flipSelection();
    if (input.hit('KeyR') && !(input.down('ControlLeft') || input.down('ControlRight'))) this.rotateSelection();

    chunks.update(cam.rect());

    // autosave
    this.autosaveT += dt;
    if (this.dirty && this.autosaveT > 45) { this.autosaveT = 0; this.save(true); }

    if (this._overPanel) return;
    this.handleWorldInput();
  }

  handleWorldInput() {
    const m = this.worldMouse();
    this.hoverTile = { tx: m.tx, ty: m.ty };
    const mapW = this.ctx.world.isInterior ? this.ctx.world.w : MAP_W;
    const mapH = this.ctx.world.isInterior ? this.ctx.world.h : MAP_H;
    if (m.tx < 0 || m.ty < 0 || m.tx >= mapW || m.ty >= mapH) return;

    if (this.tool === 'trafficNode' && m.clicked) {
      const g = this.getTrafficGraph();
      const n = addTrafficNode(g, m.x, m.y, 'waypoint');
      n._editorKind = 'trafficGraphNode';
      this.history.push({
        label: 'Traffic node',
        undo: () => removeTrafficNode(g, n.id),
        redo: () => { g.nodes.push(n); },
      });
      this.selection = [n];
      this.dirty = true;
      return;
    }
    if (this.tool === 'trafficConnect' && m.clicked) {
      const g = this.getTrafficGraph();
      const hit = this.pickTrafficNode(m.x, m.y);
      if (!hit) { this.toast('Click a traffic node'); return; }
      if (!this.trafficConnectFrom) {
        this.trafficConnectFrom = hit;
        this.toast(`Connect from ${hit.id} — click destination`);
      } else if (this.trafficConnectFrom.id === hit.id) {
        this.trafficConnectFrom = null;
        this.toast('Connect cancelled');
      } else {
        const fromId = this.trafficConnectFrom.id;
        const e = connectTrafficNodes(g, fromId, hit.id, { speed: 72, lane: 0 });
        const opp = addOppositeLane(g, e);
        this.history.push({
          label: 'Traffic lane pair',
          undo: () => {
            disconnectTrafficEdge(g, e.id);
            if (opp) disconnectTrafficEdge(g, opp.id);
          },
          redo: () => { g.edges.push(e); if (opp) g.edges.push(opp); },
        });
        this.trafficConnectFrom = null;
        this.dirty = true;
        this.toast(`Lanes ${fromId} ↔ ${hit.id}`);
      }
      return;
    }
    if (this.tool === 'placeDoorMarker' && m.clicked) {
      this.placeInteriorDoorMarker(m.x, m.y);
      this.tool = 'select';
      return;
    }
    if (this.tool === 'select' && m.clicked && !(this.ctx.input.down('ShiftLeft') || this.ctx.input.down('ShiftRight'))) {
      const edge = pickTrafficEdge(this.getTrafficGraph(), m.x, m.y, 12);
      if (edge && !this.pickTrafficNode(m.x, m.y)) {
        edge._editorKind = 'trafficEdge';
        this.selection = [edge];
        return;
      }
    }

    if (this.tool === 'paint' || this.tool === 'eraser') {
      if (m.down || m.clicked) this.paintAt(m.tx, m.ty, this.tool === 'eraser');
      return;
    }
    if (this.tool === 'poly') {
      if (m.clicked && this.poly) this.poly.pts.push({ x: m.x, y: m.y });
      return;
    }
    if (this.tool === 'fill' && m.clicked) {
      this.floodFill(m.tx, m.ty);
      return;
    }
    if (this.tool === 'rect') {
      if (m.clicked) this.drag = { mode: 'rect', tx0: m.tx, ty0: m.ty, tx1: m.tx, ty1: m.ty };
      if (this.drag?.mode === 'rect') {
        this.drag.tx1 = m.tx; this.drag.ty1 = m.ty;
        if (!m.down && !m.clicked) {
          this.fillRect(this.drag.tx0, this.drag.ty0, this.drag.tx1, this.drag.ty1);
          this.drag = null;
        }
      }
      return;
    }
    if (this.tool === 'place' && this.selectedAsset && m.clicked) {
      this.placeAsset(this.selectedAsset, m.x, m.y);
      return;
    }
    if (this.tool === 'select') {
      if (m.clicked) {
        // traffic node grab
        const tNode = this.pickTrafficNode(m.x, m.y);
        if (tNode && !(this.ctx.input.down('ShiftLeft') || this.ctx.input.down('ShiftRight'))) {
          this.selection = [tNode];
          this.drag = {
            mode: 'move', ox: m.x, oy: m.y,
            starts: [{ o: tNode, x: tNode.x, y: tNode.y, trafficNode: true }],
          };
          return;
        }
        // vertex grab on selected polyline
        const polySel = this.selection.find((o) => o._editorKind && o.pts);
        if (polySel?.pts) {
          for (let pi = 0; pi < polySel.pts.length; pi++) {
            const px = polySel.pts[pi][0] * TILE, py = polySel.pts[pi][1] * TILE;
            if (Math.hypot(px - m.x, py - m.y) < 10) {
              this.drag = {
                mode: 'move', ox: m.x, oy: m.y,
                starts: [{ o: polySel, pointEdit: true, pi, px: polySel.pts[pi][0], py: polySel.pts[pi][1], kind: polySel._editorKind }],
              };
              return;
            }
          }
        }
        const hit = this.pickObject(m.x, m.y);
        if (hit) {
          if (this.ctx.input.down('ShiftLeft') || this.ctx.input.down('ShiftRight')) {
            const i = this.selection.indexOf(hit);
            if (i >= 0) this.selection.splice(i, 1);
            else this.selection.push(hit);
          } else {
            this.selection = [hit];
            const isRect = hit.x0 != null || (hit._editorKind === 'farmParcel' || hit._editorKind === 'npcPopZone' || hit._editorKind === 'specialZone');
            this.drag = { mode: 'move', ox: m.x, oy: m.y, starts: this.selection.map((o) => ({
              o,
              x: o.x, y: o.y,
              tx: o.tx, ty: o.ty,
              x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1,
              w: o.w, h: o.h,
              cx: o.x, cy: o.y,
              tileSpace: !!(o._editorKind === 'animalZone' || this.ctx.world.wildSpawns?.includes(o)),
              isRect: o.x0 != null,
              isParcel: o._editorKind === 'farmParcel' || o._editorKind === 'npcPopZone' || o._editorKind === 'specialZone',
            })) };
          }
        } else {
          if (!(this.ctx.input.down('ShiftLeft') || this.ctx.input.down('ShiftRight'))) this.selection = [];
          this.marquee = { x0: m.x, y0: m.y, x1: m.x, y1: m.y };
        }
      }
      if (this.drag?.mode === 'move' && m.down) {
        const dx = m.x - this.drag.ox, dy = m.y - this.drag.oy;
        for (const s of this.drag.starts) {
          if (s.trafficNode) {
            s.o.x = s.x + dx; s.o.y = s.y + dy;
          } else if (s.pointEdit) {
            s.o.pts[s.pi][0] = s.px + dx / TILE;
            s.o.pts[s.pi][1] = s.py + dy / TILE;
          } else if (s.isParcel) {
            s.o.x = s.x + dx; s.o.y = s.y + dy;
          } else if (s.isRect || s.o.x0 != null) {
            const dtx = dx / TILE, dty = dy / TILE;
            s.o.x0 = s.x0 + dtx; s.o.y0 = s.y0 + dty;
            s.o.x1 = s.x1 + dtx; s.o.y1 = s.y1 + dty;
          } else if (s.o._editorKind === 'crosswalk') {
            s.o.x = s.cx + dx / TILE; s.o.y = s.cy + dy / TILE;
          } else if (s.o._editorKind === 'animalZone' || this.ctx.world.wildSpawns?.includes(s.o)) {
            s.o.x = s.x + dx / TILE; s.o.y = s.y + dy / TILE;
          } else if (s.o._editorKind === 'ambienceZone') {
            s.o.x = s.x + dx; s.o.y = s.y + dy;
          } else if (s.o._editorKind === 'npcSpawn') {
            s.o.x = s.x + dx; s.o.y = s.y + dy;
          } else if (s.o.type === 'fence') {
            s.o.tx = Math.round((s.x + dx) / TILE);
            s.o.ty = Math.round((s.y + dy) / TILE);
            s.o.x = s.o.tx * TILE; s.o.y = s.o.ty * TILE;
            this.reinsert(s.o);
          } else {
            const p = this.snapPos(s.x + dx, s.y + dy);
            s.o.x = p.x; s.o.y = p.y;
            if (s.o.type === 'tree' || s.o.type === 'prop' || s.o.type === 'building' || s.o.type === 'fence')
              this.reinsert(s.o);
          }
        }
      }
      if (this.drag?.mode === 'move' && !m.down) {
        const starts = this.drag.starts;
        const ends = starts.map((s) => ({
          o: s.o, x: s.o.x, y: s.o.y, tx: s.o.tx, ty: s.o.ty,
          pointEdit: s.pointEdit, pi: s.pi,
          pts: s.pointEdit ? structuredClone(s.o.pts) : null,
          x0: s.o.x0, y0: s.o.y0, x1: s.o.x1, y1: s.o.y1,
          isRect: s.isRect || s.o.x0 != null,
          trafficNode: s.trafficNode,
          isParcel: s.isParcel,
          w: s.o.w, h: s.o.h,
        }));
        const needRestamp = starts.some((s) => s.pointEdit && (s.kind === 'path' || s.kind === 'road' || s.kind === 'stream'));
        for (const s of ends) {
          if (s.o.type === 'building') {
            rebuildBuildingSolid(this.ctx.world, s.o);
            rebuildBuildingInteract(this.ctx.world, s.o);
          }
          if (s.isRect) this.markRectChunks(s.o);
        }
        if (needRestamp) {
          const kinds = new Set(starts.filter((s) => s.pointEdit).map((s) => s.kind));
          if (kinds.has('path')) this.restampOrganic('path');
          if (kinds.has('road')) this.restampOrganic('road');
          if (kinds.has('stream')) this.restampOrganic('stream');
        }
        this.history.push({
          label: 'Move',
          undo: () => {
            for (const s of starts) {
              if (s.trafficNode) { s.o.x = s.x; s.o.y = s.y; }
              else if (s.pointEdit) {
                s.o.pts[s.pi][0] = s.px; s.o.pts[s.pi][1] = s.py;
              } else if (s.isParcel) { s.o.x = s.x; s.o.y = s.y; }
              else if (s.isRect || s.o.x0 != null) {
                s.o.x0 = s.x0; s.o.y0 = s.y0; s.o.x1 = s.x1; s.o.y1 = s.y1;
                this.markRectChunks(s.o);
              } else if (s.o._editorKind === 'crosswalk') {
                s.o.x = s.cx; s.o.y = s.cy;
              } else {
                s.o.x = s.x; s.o.y = s.y;
                if (s.tx != null) { s.o.tx = s.tx; s.o.ty = s.ty; s.o.x = s.tx * TILE; s.o.y = s.ty * TILE; }
                if (s.o.type === 'tree' || s.o.type === 'prop' || s.o.type === 'building' || s.o.type === 'fence') this.reinsert(s.o);
                if (s.o.type === 'building') { rebuildBuildingSolid(this.ctx.world, s.o); rebuildBuildingInteract(this.ctx.world, s.o); }
              }
            }
            if (needRestamp) this.restampOrganic('all');
          },
          redo: () => {
            for (const s of ends) {
              if (s.trafficNode || s.isParcel) { s.o.x = s.x; s.o.y = s.y; }
              else if (s.pointEdit && s.pts) s.o.pts = structuredClone(s.pts);
              else if (s.isRect) {
                s.o.x0 = s.x0; s.o.y0 = s.y0; s.o.x1 = s.x1; s.o.y1 = s.y1;
                this.markRectChunks(s.o);
              } else {
                s.o.x = s.x; s.o.y = s.y;
                if (s.tx != null) { s.o.tx = s.tx; s.o.ty = s.ty; }
                if (s.o.type === 'tree' || s.o.type === 'prop' || s.o.type === 'building' || s.o.type === 'fence') this.reinsert(s.o);
                if (s.o.type === 'building') { rebuildBuildingSolid(this.ctx.world, s.o); rebuildBuildingInteract(this.ctx.world, s.o); }
              }
            }
            if (needRestamp) this.restampOrganic('all');
          },
        });
        this.dirty = true;
        this.drag = null;
        this.markChunksAroundSelection();
      }
      if (this.marquee) {
        this.marquee.x1 = m.x; this.marquee.y1 = m.y;
        if (!m.down && !m.clicked) {
          const x0 = Math.min(this.marquee.x0, this.marquee.x1), y0 = Math.min(this.marquee.y0, this.marquee.y1);
          const x1 = Math.max(this.marquee.x0, this.marquee.x1), y1 = Math.max(this.marquee.y0, this.marquee.y1);
          const hits = this.ctx.world.grid.query(x0, y0, x1, y1).filter((o) =>
            o.type === 'tree' || o.type === 'prop' || o.type === 'building' || o.type === 'fence');
          this.selection = hits;
          this.marquee = null;
        }
      }
    }
  }

  pickTrafficNode(x, y) {
    const g = this.ctx.world.trafficGraph;
    if (!g?.nodes?.length) return null;
    let best = null, bestD = 14;
    for (const n of g.nodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bestD) { bestD = d; best = n; }
    }
    if (best) best._editorKind = 'trafficGraphNode';
    return best;
  }

  pickObject(x, y) {
    const w = this.ctx.world;
    const tx = x / TILE, ty = y / TILE;

    // Spatial grid first for trees/props/buildings/fences (incl. missing ghosts)
    const hits = w.grid.query(x - 8, y - 8, x + 8, y + 8);
    let best = null, bestD = Infinity;
    for (const o of hits) {
      if (o.removed) continue;
      if (o.type !== 'tree' && o.type !== 'prop' && o.type !== 'building' && o.type !== 'fence') continue;
      const cx = o.type === 'building' || o.type === 'fence' ? o.x + (o.spec?.w || TILE) / 2 : o.x;
      const cy = o.type === 'building' || o.type === 'fence' ? o.y + (o.spec?.h || TILE) / 2 : o.y;
      const d = Math.hypot(cx - x, cy - y);
      if (d < bestD) { bestD = d; best = o; }
    }
    if (bestD < 28) return best;

    const tNode = this.pickTrafficNode(x, y);
    if (tNode) return tNode;

    // farm parcels / npc pop / special zones (pixel-space rects)
    for (const p of w.farmParcels || []) {
      if (x >= p.x && y >= p.y && x < p.x + p.w && y < p.y + p.h) {
        p._editorKind = 'farmParcel';
        return p;
      }
    }
    for (const z of w.npcPopZones || []) {
      const zw = z.w || 10 * TILE, zh = z.h || 8 * TILE;
      const zx = z.x ?? (z.x0 != null ? z.x0 * TILE : 0);
      const zy = z.y ?? (z.y0 != null ? z.y0 * TILE : 0);
      // w/h are pixel-space when placed from editor; tolerate legacy tile-space
      const useZw = zw < 64 ? zw * TILE : zw;
      const useZh = zh < 64 ? zh * TILE : zh;
      if (x >= zx && y >= zy && x < zx + useZw && y < zy + useZh) {
        z._editorKind = 'npcPopZone';
        if (z.x == null) { z.x = zx; z.y = zy; z.w = useZw; z.h = useZh; }
        return z;
      }
    }
    for (const z of w.editorZones || []) {
      if (z.kind === 'ambience') continue;
      const zw = z.w || ((z.x1 - z.x0) * TILE) || 10 * TILE;
      const zh = z.h || ((z.y1 - z.y0) * TILE) || 8 * TILE;
      const zx = z.x ?? (z.x0 != null ? z.x0 * TILE : 0);
      const zy = z.y ?? (z.y0 != null ? z.y0 * TILE : 0);
      if (x >= zx && y >= zy && x < zx + zw && y < zy + zh) {
        z._editorKind = 'specialZone';
        return z;
      }
    }

    // world rects (parking, plaza, fields, plots)
    for (const key of ['parkingRects', 'plazaRects', 'fieldRects', 'plotRects']) {
      for (const r of w[key] || []) {
        if (tx >= r.x0 && tx < r.x1 && ty >= r.y0 && ty < r.y1) {
          r._editorKind = key;
          return r;
        }
      }
    }
    for (const cw of w.crosswalks || []) {
      if (Math.hypot(cw.x * TILE - x, cw.y * TILE - y) < 14) {
        cw._editorKind = 'crosswalk';
        return cw;
      }
    }
    // animal zones
    for (const z of w.wildSpawns || []) {
      if (Math.hypot(z.x * TILE - x, z.y * TILE - y) < z.r * TILE) {
        z._editorKind = 'animalZone';
        return z;
      }
    }
    // ambience zones
    for (const z of w.editorZones || []) {
      if (z.kind !== 'ambience') continue;
      if (Math.hypot(z.x - x, z.y - y) < (z.r || 10) * TILE) {
        z._editorKind = 'ambienceZone';
        return z;
      }
    }
    // NPC spawn markers
    for (const n of w.npcSpawns || []) {
      const nx = n.x ?? (n.loop != null ? (w.walkLoops[n.loop]?.pts?.[0]?.[0] || 0) * TILE : 0);
      const ny = n.y ?? (n.loop != null ? (w.walkLoops[n.loop]?.pts?.[0]?.[1] || 0) * TILE : 0);
      if (n.x == null) { n.x = nx; n.y = ny; }
      if (Math.hypot(n.x - x, n.y - y) < 14) {
        n._editorKind = 'npcSpawn';
        return n;
      }
    }
    // interior door markers
    if (w.isInterior) {
      for (const mk of w.editorMarkers || w.markers || []) {
        if (Math.hypot(mk.x - x, mk.y - y) < 12) {
          mk._editorKind = 'interiorMarker';
          return mk;
        }
      }
    }
    // display cars
    for (const c of w.displayCars || []) {
      if (Math.hypot(c.x - x, c.y - y) < 18) {
        c._editorKind = 'displayCar';
        return c;
      }
    }
    // route polylines (roads, streets, traffic, walk, stream)
    const routes = [
      ...(w.roads || []).map((r) => ({ ref: r, kind: 'path' })),
      ...(w.streets || []).map((r) => ({ ref: r, kind: 'road' })),
      ...(w.trafficLoops || []).map((r) => ({ ref: r, kind: 'traffic' })),
      ...(w.walkLoops || []).map((r) => ({ ref: r, kind: 'walk' })),
    ];
    if (w.stream?.pts) routes.push({ ref: w.stream, kind: 'stream' });
    for (const wb of w.waterBodies || []) {
      if (wb.pts?.length) routes.push({ ref: wb, kind: 'stream' });
    }
    let bestRoute = null, bestRd = 18;
    for (const { ref, kind } of routes) {
      const pts = ref.pts || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const d = distToSeg(x, y, pts[i][0] * TILE, pts[i][1] * TILE, pts[i + 1][0] * TILE, pts[i + 1][1] * TILE);
        if (d < bestRd) { bestRd = d; bestRoute = ref; bestRoute._editorKind = kind; }
      }
      if (ref.closed && pts.length > 2) {
        const d = distToSeg(x, y, pts.at(-1)[0] * TILE, pts.at(-1)[1] * TILE, pts[0][0] * TILE, pts[0][1] * TILE);
        if (d < bestRd) { bestRd = d; bestRoute = ref; bestRoute._editorKind = kind; }
      }
    }
    if (bestRoute) return bestRoute;
    return null;
  }

  reinsert(o) {
    const w = this.ctx.world;
    w.grid.remove(o);
    if (o.type === 'building') w.grid.insert(o, o.x, o.y, o.x + o.spec.w, o.y + o.spec.h);
    else if (o.type === 'fence') {
      const x0 = o.x + (o.orient === 'h' ? 0 : 5), y0 = o.y + (o.orient === 'h' ? 5 : 0);
      const x1 = o.x + (o.orient === 'h' ? 16 : 11), y1 = o.y + (o.orient === 'h' ? 11 : 16);
      o.coll = { x0, y0, x1, y1 };
      w.grid.insert(o, x0, y0, x1, y1);
    } else {
      w.grid.insert(o, o.x - o.spec.w / 2, o.y - o.spec.h / 2, o.x + o.spec.w / 2, o.y + o.spec.h / 2);
    }
  }

  markChunksAroundSelection() {
    for (const o of this.selection) {
      if (o.pts) {
        for (const p of o.pts) this.ctx.chunks.markDirtyTile(Math.floor(p[0]), Math.floor(p[1]));
        continue;
      }
      if (o.x == null) continue;
      const tx = Math.floor((o._editorKind === 'animalZone' ? o.x * TILE : o.x) / TILE);
      const ty = Math.floor((o._editorKind === 'animalZone' ? o.y * TILE : o.y) / TILE);
      this.ctx.chunks.markDirtyTile(tx, ty);
    }
  }

  // -------------------------------------------------------------- terrain
  paintAt(tx, ty, erase = false) {
    const asset = this.selectedAsset;
    const w = this.ctx.world;
    const mapW = w.isInterior ? w.w : MAP_W;
    const mapH = w.isInterior ? w.h : MAP_H;

    // Interior floor / wall painting
    if (w.isInterior) {
      const r = Math.floor(this.brushSize / 2);
      const changes = [];
      const floor = erase ? INT_FLOOR.WOOD : (asset?.intFloor ?? INT_FLOOR.WOOD);
      const paintWall = asset?.kind === 'intWall' || (erase && this.ctx.input.down('ShiftLeft'));
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > (r + 0.2) * (r + 0.2) && this.brushSize > 1) continue;
          const x = tx + dx, y = ty + dy;
          if (x < 0 || y < 0 || x >= mapW || y >= mapH) continue;
          const i = y * mapW + x;
          if (paintWall || asset?.kind === 'intWall') {
            const after = erase ? 0 : 1;
            changes.push({ i, solidBefore: w.solid[i], solidAfter: after });
            w.solid[i] = after;
          } else {
            changes.push({ i, groundBefore: w.ground[i], groundAfter: floor });
            w.ground[i] = floor;
          }
        }
      if (!changes.length) return;
      this.history.push({
        label: erase ? 'Erase interior' : 'Paint interior',
        undo: () => {
          for (const c of changes) {
            if (c.groundBefore != null) w.ground[c.i] = c.groundBefore;
            if (c.solidBefore != null) w.solid[c.i] = c.solidBefore;
          }
        },
        redo: () => {
          for (const c of changes) {
            if (c.groundAfter != null) w.ground[c.i] = c.groundAfter;
            if (c.solidAfter != null) w.solid[c.i] = c.solidAfter;
          }
        },
      });
      this.dirty = true;
      return;
    }

    const ground = erase ? GROUND.GRASS : (asset?.kind === 'terrain' ? asset.ground : asset?.kind === 'zonePaint' ? null : GROUND.PATH);
    const zone = asset?.kind === 'zonePaint' ? asset.zone : null;
    const r = Math.floor(this.brushSize / 2);
    const changes = [];
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > (r + 0.2) * (r + 0.2) && this.brushSize > 1) continue;
        const x = tx + dx, y = ty + dy;
        if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue;
        const i = y * MAP_W + x;
        if (zone != null) {
          changes.push({ i, zoneBefore: w.zone[i], zoneAfter: zone, groundBefore: w.ground[i], groundAfter: w.ground[i] });
          w.zone[i] = zone;
          // Farm zone on grass is immediately tillable; clear debris solid flags on open grass
          if (zone === ZONE.FARM && w.ground[i] === GROUND.GRASS) w.solid[i] = 0;
        } else if (ground != null) {
          changes.push({ i, groundBefore: w.ground[i], groundAfter: ground, solidBefore: w.solid[i] });
          w.ground[i] = ground;
          w.solid[i] = ground === GROUND.WATER ? 1 : (w.solid[i] && ground !== GROUND.GRASS ? w.solid[i] : 0);
          if (ground === GROUND.GRASS) w.solid[i] = 0;
          this.syncFields(x, y, ground);
        }
        this.ctx.chunks.markDirtyTile(x, y);
      }
    if (!changes.length) return;
    // coalesce rapid paints into one undo every stroke start
    if (!this._paintStroke) {
      this._paintStroke = changes;
      this.history.push({
        label: erase ? 'Erase terrain' : 'Paint terrain',
        undo: () => {
          for (const c of this._paintStroke || changes) {
            if (c.groundBefore != null) { w.ground[c.i] = c.groundBefore; if (c.solidBefore != null) w.solid[c.i] = c.solidBefore; }
            if (c.zoneBefore != null) w.zone[c.i] = c.zoneBefore;
            this.ctx.chunks.markDirtyTile(c.i % MAP_W, Math.floor(c.i / MAP_W));
          }
        },
        redo: () => {
          for (const c of this._paintStroke || changes) {
            if (c.groundAfter != null) w.ground[c.i] = c.groundAfter;
            if (c.zoneAfter != null) w.zone[c.i] = c.zoneAfter;
            this.ctx.chunks.markDirtyTile(c.i % MAP_W, Math.floor(c.i / MAP_W));
          }
        },
      });
    } else {
      this._paintStroke.push(...changes);
    }
    if (!this.ctx.input.mouse.down) this._paintStroke = null;
    this.dirty = true;
    // soft field-driven edges (not square paint blocks)
    if (!erase && (ground === GROUND.PATH || ground === GROUND.WATER || ground === GROUND.ROAD || ground === GROUND.WALK || ground === GROUND.GRASS)) {
      reclassifyGroundRegion(w, tx - r - 2, ty - r - 2, tx + r + 2, ty + r + 2, this.ctx.chunks);
    }
    // discrete auto-tile adjacency mask
    refreshTileMaskRegion(w, tx - r, ty - r, tx + r, ty + r, MAP_W, MAP_H);
  }

  syncFields(tx, ty, ground) {
    const w = this.ctx.world;
    const r = Math.max(0.6, this.brushSize * 0.55);
    if (ground === GROUND.PATH) stampPathBrush(w, tx, ty, r, 0.92);
    else if (ground === GROUND.WATER) stampWaterBrush(w, tx, ty, r, 1.1);
    else if (ground === GROUND.ROAD) stampAsphaltBrush(w, tx, ty, r, false);
    else if (ground === GROUND.WALK) stampAsphaltBrush(w, tx, ty, r, true);
    else if (ground === GROUND.GRASS) erasePathBrush(w, tx, ty, r);
  }

  fillRect(tx0, ty0, tx1, ty1) {
    const x0 = Math.min(tx0, tx1), y0 = Math.min(ty0, ty1);
    const x1 = Math.max(tx0, tx1), y1 = Math.max(ty0, ty1);
    const asset = this.selectedAsset;
    if (!asset || asset.kind !== 'terrain') { this.toast('Select a terrain type first'); return; }
    const changes = [];
    const w = this.ctx.world;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue;
        const i = y * MAP_W + x;
        changes.push({ i, before: w.ground[i], after: asset.ground });
        w.ground[i] = asset.ground;
        this.syncFields(x, y, asset.ground);
        this.ctx.chunks.markDirtyTile(x, y);
      }
    this.history.push({
      label: 'Rect fill',
      undo: () => { for (const c of changes) { w.ground[c.i] = c.before; this.ctx.chunks.markDirtyTile(c.i % MAP_W, (c.i / MAP_W) | 0); } },
      redo: () => { for (const c of changes) { w.ground[c.i] = c.after; this.ctx.chunks.markDirtyTile(c.i % MAP_W, (c.i / MAP_W) | 0); } },
    });
    this.dirty = true;
  }

  floodFill(tx, ty) {
    const asset = this.selectedAsset;
    if (!asset || asset.kind !== 'terrain') { this.toast('Select terrain for fill'); return; }
    const w = this.ctx.world;
    const target = w.ground[ty * MAP_W + tx];
    if (target === asset.ground) return;
    const stack = [[tx, ty]], seen = new Set(), changes = [];
    while (stack.length && changes.length < 8000) {
      const [x, y] = stack.pop();
      const k = y * MAP_W + x;
      if (seen.has(k) || x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue;
      if (w.ground[k] !== target) continue;
      seen.add(k);
      changes.push({ i: k, before: target, after: asset.ground });
      w.ground[k] = asset.ground;
      this.syncFields(x, y, asset.ground);
      this.ctx.chunks.markDirtyTile(x, y);
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    this.history.push({
      label: 'Flood fill',
      undo: () => { for (const c of changes) { w.ground[c.i] = c.before; this.ctx.chunks.markDirtyTile(c.i % MAP_W, (c.i / MAP_W) | 0); } },
      redo: () => { for (const c of changes) { w.ground[c.i] = c.after; this.ctx.chunks.markDirtyTile(c.i % MAP_W, (c.i / MAP_W) | 0); } },
    });
    this.dirty = true;
  }

  // -------------------------------------------------------------- place / delete
  placeAsset(asset, wx, wy) {
    const w = this.ctx.world;
    const art = this.ctx.art;
    const p = this.snapPos(wx, wy);

    if (asset.kind === 'terrain' || asset.kind === 'zonePaint') {
      this.tool = asset.kind === 'zonePaint' ? 'paint' : 'paint';
      this.paintAt(Math.floor(wx / TILE), Math.floor(wy / TILE));
      return;
    }
    if (asset.kind === 'marker') {
      const markers = w.editorMarkers || (w.editorMarkers = []);
      const existing = markers.find((m) => m.type === asset.marker);
      if (existing) { existing.x = p.x; existing.y = p.y; }
      else markers.push({ type: asset.marker, x: p.x, y: p.y });
      if (asset.marker === 'playerSpawn' && w.sourceDoc) w.sourceDoc.meta.playerSpawn = [p.x, p.y];
      this.toast(asset.marker === 'playerSpawn' ? 'Player spawn set' : 'Marker set');
      this.dirty = true;
      return;
    }
    if (asset.kind === 'animalZone') {
      const z = {
        type: asset.species,
        variants: asset.variants,
        x: p.x / TILE, y: p.y / TILE,
        r: asset.r || 6, n: asset.n || 2,
      };
      w.wildSpawns.push(z);
      this.history.push({
        label: 'Add animal zone',
        undo: () => { const i = w.wildSpawns.indexOf(z); if (i >= 0) w.wildSpawns.splice(i, 1); },
        redo: () => { w.wildSpawns.push(z); },
      });
      this.dirty = true;
      this.toast('Animal spawn zone added');
      return;
    }
    if (asset.kind === 'forestStamp') {
      this.stampForest(p.x / TILE, p.y / TILE, asset.r || 12, asset.density || 1, asset.preset || null);
      return;
    }
    if (asset.kind === 'pondStamp') {
      const kind = asset.waterKind || 'pond';
      const pond = { x: p.x / TILE, y: p.y / TILE, r: asset.r || 8 };
      (this.ctx.world.pondBlobs || (this.ctx.world.pondBlobs = [])).push(pond);
      const body = {
        id: `wb_${Date.now().toString(36)}`,
        kind,
        x: pond.x, y: pond.y, r: pond.r,
      };
      (w.waterBodies || (w.waterBodies = [])).push(body);
      stampPond(this.ctx.world, pond.x, pond.y, pond.r, { lake: kind === 'lake' });
      reclassifyGroundRegion(this.ctx.world, Math.floor(pond.x - pond.r - 2), Math.floor(pond.y - pond.r - 2),
        Math.ceil(pond.x + pond.r + 2), Math.ceil(pond.y + pond.r + 2), this.ctx.chunks);
      if (this.shoreReeds) this.stampShoreReeds(pond.x * TILE, pond.y * TILE, pond.r * TILE);
      this.dirty = true;
      this.toast(`${kind} stamped`);
      return;
    }
    if (asset.kind === 'vegBrush') {
      this.stampVegBrush(p.x, p.y, asset.mode || 'meadow');
      return;
    }
    if (asset.kind === 'pathTool') { this.beginPolyline('path'); return; }
    if (asset.kind === 'roadTool') { this.beginPolyline('road'); return; }
    if (asset.kind === 'roadStyle') {
      this.tool = 'select';
      this.selection = [];
      this.selectedAsset = asset;
      this.toast(`Road style panel — w=${this.roadWidth} SW=${this.roadSidewalk ? 'Y' : 'N'} curb=${this.roadCurb ? 'Y' : 'N'} marks=${this.roadMarkings ? 'Y' : 'N'}`);
      return;
    }
    if (asset.kind === 'trafficTool') { this.beginPolyline('traffic'); return; }
    if (asset.kind === 'trafficNode') { this.tool = 'trafficNode'; this.toast('Traffic node — click to place'); return; }
    if (asset.kind === 'trafficConnect') { this.tool = 'trafficConnect'; this.trafficConnectFrom = null; this.toast('Connect — click node A then B'); return; }
    if (asset.kind === 'trafficMarker') {
      const g = this.getTrafficGraph();
      const hit = this.pickTrafficNode(p.x, p.y) || addTrafficNode(g, p.x, p.y, asset.marker);
      if (asset.marker === 'spawn') {
        if (!(g.spawns || (g.spawns = [])).some((s) => s.nodeId === hit.id))
          g.spawns.push({ nodeId: hit.id, rate: 1 });
        hit.kind = 'spawn';
      } else {
        if (!(g.despawns || (g.despawns = [])).some((d) => d.nodeId === hit.id))
          g.despawns.push({ nodeId: hit.id });
        hit.kind = 'despawn';
      }
      this.dirty = true;
      this.toast(`Traffic ${asset.marker} on ${hit.id}`);
      return;
    }
    if (asset.kind === 'streamTool') {
      this.beginPolyline(asset.waterKind === 'river' ? 'river' : 'stream');
      if (asset.w) this.waterWidth = asset.w;
      return;
    }
    if (asset.kind === 'walkTool') { this.beginPolyline('walk'); return; }
    if (asset.kind === 'interiorTool') {
      if (asset.action === 'create') {
        const iid = this.createInteriorForSelection();
        if (iid) this.openInteriorEditor(iid);
      } else if (asset.action === 'link') {
        this.createInteriorForSelection({ pickExisting: true });
      } else if (asset.action === 'edit') {
        this.openInteriorEditor();
      } else if (asset.action === 'doorMarker') {
        this.tool = 'placeDoorMarker';
        this.toast('Click to place interior door/entry marker');
      }
      return;
    }
    if (asset.kind === 'interiorMarkerTool') {
      this.placeInteriorDoorMarker(p.x, p.y);
      return;
    }
    if (asset.kind === 'prefabTool') {
      if (asset.action === 'save') this.savePrefab();
      else this.placePrefabFromList();
      return;
    }
    if (asset.kind === 'npcSpawn') {
      const spawn = {
        npcId: `npc_${Date.now().toString(36)}`,
        name: null,
        look: asset.look ?? (w.npcSpawns?.length || 0) % 11,
        loop: Math.min(asset.loop ?? 0, Math.max(0, (w.walkLoops?.length || 1) - 1)),
        homeHour: 21, outHour: 7.5,
        home: null, workplace: null, dialogue: null, shopRole: null,
        routine: [],
        x: p.x, y: p.y,
      };
      (w.npcSpawns || (w.npcSpawns = [])).push(spawn);
      this.history.push({
        label: 'NPC spawn',
        undo: () => { const i = w.npcSpawns.indexOf(spawn); if (i >= 0) w.npcSpawns.splice(i, 1); },
        redo: () => { w.npcSpawns.push(spawn); },
      });
      this.selection = [Object.assign(spawn, { _editorKind: 'npcSpawn' })];
      this.dirty = true;
      this.toast('NPC spawn placed');
      return;
    }
    if (asset.kind === 'npcPopZone') {
      const tw = (asset.w || 12) * TILE, th = (asset.h || 10) * TILE;
      const z = {
        id: `pop_${Date.now().toString(36)}`,
        x: p.x - tw / 2, y: p.y - th / 2, w: tw, h: th,
        density: asset.density || 'medium',
        activeStart: asset.activeStart ?? 8,
        activeEnd: asset.activeEnd ?? 21,
        loop: 0,
      };
      (w.npcPopZones || (w.npcPopZones = [])).push(z);
      z._editorKind = 'npcPopZone';
      this.history.push({
        label: 'NPC pop zone',
        undo: () => { const i = w.npcPopZones.indexOf(z); if (i >= 0) w.npcPopZones.splice(i, 1); },
        redo: () => { w.npcPopZones.push(z); },
      });
      this.selection = [z];
      this.dirty = true;
      this.toast('NPC pop zone placed');
      return;
    }
    if (asset.kind === 'farmParcel') {
      const tw = (asset.w || 14) * TILE, th = (asset.h || 12) * TILE;
      const parcel = {
        id: `parcel_${Date.now().toString(36)}`,
        name: asset.parcelKind || 'owned',
        kind: asset.parcelKind || 'owned',
        x: p.x - tw / 2, y: p.y - th / 2, w: tw, h: th,
        unlocked: asset.parcelKind === 'owned',
        cost: asset.parcelKind === 'expandable' ? 500 : 0,
        unlockFlag: null,
      };
      (w.farmParcels || (w.farmParcels = [])).push(parcel);
      parcel._editorKind = 'farmParcel';
      this.history.push({
        label: 'Farm parcel',
        undo: () => { const i = w.farmParcels.indexOf(parcel); if (i >= 0) w.farmParcels.splice(i, 1); },
        redo: () => { w.farmParcels.push(parcel); },
      });
      this.selection = [parcel];
      this.dirty = true;
      this.toast(`${parcel.kind} parcel placed`);
      return;
    }
    if (asset.kind === 'specialZone') {
      const tw = (asset.w || 10) * TILE, th = (asset.h || 8) * TILE;
      const z = {
        id: `sz_${Date.now().toString(36)}`,
        kind: asset.zoneKind || asset.zoneId || 'restricted',
        zoneId: asset.zoneId,
        x: p.x - tw / 2, y: p.y - th / 2, w: tw, h: th,
      };
      (w.editorZones || (w.editorZones = [])).push(z);
      z._editorKind = 'specialZone';
      this.history.push({
        label: 'Special zone',
        undo: () => { const i = w.editorZones.indexOf(z); if (i >= 0) w.editorZones.splice(i, 1); },
        redo: () => { w.editorZones.push(z); },
      });
      this.selection = [z];
      this.dirty = true;
      this.toast('Special zone placed');
      return;
    }
    if (asset.kind === 'displayCar') {
      const car = { model: asset.model || 'sedan', color: asset.color || 0, x: p.x, y: p.y, ang: Math.PI };
      (w.displayCars || (w.displayCars = [])).push(car);
      car._editorKind = 'displayCar';
      this.history.push({
        label: 'Display car',
        undo: () => { const i = w.displayCars.indexOf(car); if (i >= 0) w.displayCars.splice(i, 1); },
        redo: () => { w.displayCars.push(car); },
      });
      this.selection = [car];
      this.dirty = true;
      return;
    }
    if (asset.kind === 'ambienceZone') {
      const z = { kind: 'ambience', mode: asset.mode || 'water', x: p.x, y: p.y, r: asset.r || 12 };
      (w.editorZones || (w.editorZones = [])).push(z);
      z._editorKind = 'ambienceZone';
      this.history.push({
        label: 'Ambience zone',
        undo: () => { const i = w.editorZones.indexOf(z); if (i >= 0) w.editorZones.splice(i, 1); },
        redo: () => { w.editorZones.push(z); },
      });
      this.selection = [z];
      this.dirty = true;
      this.toast('Ambience zone added');
      return;
    }
    if (asset.kind === 'penStamp') {
      const tw = asset.w || 10, th = asset.h || 8;
      const tx = Math.floor(p.x / TILE) - Math.floor(tw / 2);
      const ty = Math.floor(p.y / TILE) - Math.floor(th / 2);
      const pen = {
        x0: tx, y0: ty, x1: tx + tw, y1: ty + th,
        kind: 'pen', fence: 'wood',
        gate: { side: 's', at: tx + Math.floor(tw / 2) },
      };
      (w.penRects || (w.penRects = [])).push(pen);
      stampPenFences(w, pen);
      this.dirty = true;
      this.toast('Farm pen stamped (gate on south)');
      return;
    }
    if (asset.kind === 'homeRect') {
      const tw = asset.w || 12, th = asset.h || 10;
      const tx = Math.floor(p.x / TILE) - Math.floor(tw / 2);
      const ty = Math.floor(p.y / TILE) - Math.floor(th / 2);
      const rect = { x0: tx, y0: ty, x1: tx + tw, y1: ty + th };
      const homes = w.homes || (w.homes = {});
      const prev = homes[asset.homeKey] ? { ...homes[asset.homeKey] } : null;
      homes[asset.homeKey] = rect;
      this.history.push({
        label: 'Home bounds ' + asset.homeKey,
        undo: () => { if (prev) homes[asset.homeKey] = prev; else delete homes[asset.homeKey]; },
        redo: () => { homes[asset.homeKey] = { ...rect }; },
      });
      this.dirty = true;
      this.toast(`${asset.homeKey} bounds set`);
      return;
    }
    if (asset.kind === 'worldRect') {
      const tw = asset.w || 10, th = asset.h || 8;
      const tx = Math.floor(p.x / TILE) - Math.floor(tw / 2);
      const ty = Math.floor(p.y / TILE) - Math.floor(th / 2);
      const listKey = asset.listKey || 'parkingRects';
      const list = w[listKey] || (w[listKey] = []);
      const rect = { x0: tx, y0: ty, x1: tx + tw, y1: ty + th };
      if (asset.id) rect.id = asset.id;
      if (asset.role) rect.role = asset.role;
      list.push(rect);
      rect._editorKind = listKey;
      this.applyWorldRectGround(rect, listKey);
      this.history.push({
        label: 'Place ' + listKey,
        undo: () => { const i = list.indexOf(rect); if (i >= 0) list.splice(i, 1); this.markRectChunks(rect); },
        redo: () => { list.push(rect); this.applyWorldRectGround(rect, listKey); },
      });
      this.selection = [rect];
      this.dirty = true;
      this.toast(listKey + ' placed');
      return;
    }
    if (asset.kind === 'crosswalk') {
      const cw = {
        x: Math.floor(p.x / TILE) + 0.5,
        y: Math.floor(p.y / TILE) + 0.5,
        axis: 'h',
      };
      (w.crosswalks || (w.crosswalks = [])).push(cw);
      cw._editorKind = 'crosswalk';
      this.history.push({
        label: 'Crosswalk',
        undo: () => { const i = w.crosswalks.indexOf(cw); if (i >= 0) w.crosswalks.splice(i, 1); },
        redo: () => { w.crosswalks.push(cw); },
      });
      this.selection = [cw];
      this.dirty = true;
      this.ctx.chunks.markDirtyTile(Math.floor(cw.x), Math.floor(cw.y));
      this.toast('Crosswalk placed (R to flip axis)');
      return;
    }
    if (asset.kind === 'farmlandBrush') {
      const r = Math.max(2, Math.floor(this.brushSize));
      const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
      const changes = [];
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > (r + 0.2) * (r + 0.2)) continue;
          const x = tx + dx, y = ty + dy;
          if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue;
          const i = y * MAP_W + x;
          if (w.solid[i]) continue;
          const hits = w.grid.query(x * TILE + 2, y * TILE + 2, x * TILE + 14, y * TILE + 14);
          if (hits.some((o) => o.type === 'building' || o.type === 'tree')) continue;
          changes.push({
            i, gBefore: w.ground[i], zBefore: w.zone[i],
            gAfter: GROUND.GRASS, zAfter: ZONE.FARM,
          });
          w.ground[i] = GROUND.GRASS;
          w.zone[i] = ZONE.FARM;
          w.solid[i] = 0;
          this.ctx.chunks.markDirtyTile(x, y);
        }
      if (!changes.length) { this.toast('No clear tiles for farmland'); return; }
      this.history.push({
        label: 'Tillable farmland',
        undo: () => {
          for (const c of changes) {
            w.ground[c.i] = c.gBefore; w.zone[c.i] = c.zBefore;
            this.ctx.chunks.markDirtyTile(c.i % MAP_W, (c.i / MAP_W) | 0);
          }
        },
        redo: () => {
          for (const c of changes) {
            w.ground[c.i] = c.gAfter; w.zone[c.i] = c.zAfter; w.solid[c.i] = 0;
            this.ctx.chunks.markDirtyTile(c.i % MAP_W, (c.i / MAP_W) | 0);
          }
        },
      });
      this.dirty = true;
      this.toast(`Farmland ${changes.length} tiles (tillable)`);
      return;
    }

    let obj = null;
    if (asset.kind === 'tree') {
      let species = asset.species, vi = asset.vi;
      if (this.randomVariant) {
        const keys = Object.keys(art.trees);
        species = asset.species; // keep species filter
        const variants = art.trees[species];
        vi = Math.floor(Math.random() * variants.length);
      }
      const spec = art.trees[species][vi];
      obj = {
        type: 'tree', id: (w._nextTreeId = (w._nextTreeId || w.trees.length) + 1),
        species, vi, spec, x: p.x, y: p.y,
        mirror: Math.random() < 0.5,
        collR: spec.collR, hp: Math.max(2, Math.round(spec.size / 14)),
      };
      w.trees.push(obj);
    } else if (asset.kind === 'prop') {
      const vi = this.randomVariant ? Math.floor(Math.random() * art.props[asset.propKind].length) : asset.vi;
      const spec = art.props[asset.propKind][vi];
      obj = { type: 'prop', kind: asset.propKind, vi, spec, x: p.x, y: p.y };
      if (asset.propKind === 'wildgrass') obj.gather = { item: 'fiber', n: 2, gatherId: (w._nextGatherId = (w._nextGatherId || 0) + 1) };
      if (asset.propKind === 'log') obj.gather = { item: 'wood', n: 2, gatherId: (w._nextGatherId = (w._nextGatherId || 0) + 1) };
      w.props.push(obj);
    } else if (asset.kind === 'deposit') {
      const stages = art.props[asset.sizeKey][asset.vi];
      const spec = stages[0];
      obj = {
        type: 'prop', kind: 'deposit', stages, vi: asset.vi, spec, x: p.x, y: p.y,
        mineable: true, depId: (w._nextDepId = (w._nextDepId || 0) + 1),
        hp: asset.sizeKey === 'depositL' ? 6 : asset.sizeKey === 'depositM' ? 4 : 2,
        maxHp: asset.sizeKey === 'depositL' ? 6 : asset.sizeKey === 'depositM' ? 4 : 2,
        yield: asset.sizeKey === 'depositL' ? 6 : asset.sizeKey === 'depositM' ? 4 : 2,
      };
      obj.coll = { r: spec.collR };
      w.props.push(obj);
    } else if (asset.kind === 'building') {
      const spec = asset.key.startsWith('house')
        ? art.buildings.houses[+asset.key.slice(5)]
        : art.buildings[asset.key];
      const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
      obj = {
        type: 'building', id: `b${Date.now()}`, key: asset.key, spec,
        x: tx * TILE, y: ty * TILE,
      };
      const defaults = {
        farmhouse: ['sleep', 'Sleep until morning', null],
        shop: ['shop', 'General Store', 'general'],
        seedshop: ['shop', 'Farm Supply', 'farm_supply'],
        grocery: ['shop', 'Grocery Market', 'grocery'],
        dealership: ['dealer', 'Vale Motors', null],
        coop: ['coop', 'Collect eggs', null],
        barn: ['barn', 'Barn storage', null],
        cafe: ['flavor', 'The Acorn Cafe', null],
      };
      if (defaults[asset.key]) {
        obj.interact = defaults[asset.key][0];
        obj.label = defaults[asset.key][1];
        if (defaults[asset.key][2]) obj.shopId = defaults[asset.key][2];
      }
      w.buildings.push(obj);
      rebuildBuildingSolid(w, obj);
      rebuildBuildingInteract(w, obj);
    } else if (asset.kind === 'fence') {
      const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
      obj = {
        type: 'fence', style: asset.style, orient: asset.orient,
        tx, ty, x: tx * TILE, y: ty * TILE,
      };
      w.fences.push(obj);
    }

    if (!obj) return;
    this.reinsert(obj);
    this.ctx.chunks.markDirtyTile(Math.floor(obj.x / TILE), Math.floor(obj.y / TILE));
    this.history.push({
      label: 'Place ' + (asset.name || asset.kind),
      undo: () => this.removeObject(obj, false),
      redo: () => this.restoreObject(obj),
    });
    this.selection = [obj];
    this.dirty = true;
  }

  removeObject(o, record = true) {
    const w = this.ctx.world;
    w.grid.remove(o);
    o.removed = true;
    if (o.type === 'tree') { const i = w.trees.indexOf(o); if (i >= 0) w.trees.splice(i, 1); }
    if (o.type === 'prop') { const i = w.props.indexOf(o); if (i >= 0) w.props.splice(i, 1); }
    if (o.type === 'building') {
      const i = w.buildings.indexOf(o); if (i >= 0) w.buildings.splice(i, 1);
      w.interactZones = w.interactZones.filter((z) => z.buildingId !== o.id);
    }
    if (o.type === 'fence') { const i = w.fences.indexOf(o); if (i >= 0) w.fences.splice(i, 1); }
    this.ctx.chunks.markDirtyTile(Math.floor(o.x / TILE), Math.floor(o.y / TILE));
    if (record) {
      this.history.push({
        label: 'Delete',
        undo: () => this.restoreObject(o),
        redo: () => this.removeObject(o, false),
      });
    }
    this.dirty = true;
  }

  restoreObject(o) {
    const w = this.ctx.world;
    o.removed = false;
    if (o.type === 'tree' && !w.trees.includes(o)) w.trees.push(o);
    if (o.type === 'prop' && !w.props.includes(o)) w.props.push(o);
    if (o.type === 'building' && !w.buildings.includes(o)) {
      w.buildings.push(o);
      rebuildBuildingSolid(w, o);
      rebuildBuildingInteract(w, o);
    }
    if (o.type === 'fence' && !w.fences.includes(o)) w.fences.push(o);
    this.reinsert(o);
    this.ctx.chunks.markDirtyTile(Math.floor(o.x / TILE), Math.floor(o.y / TILE));
    this.dirty = true;
  }

  deleteSelection() {
    if (!this.selection.length) return;
    const objs = this.selection.slice();
    const zones = [];
    const routes = [];
    const cars = [];
    const npcs = [];
    const amb = [];
    const worldRects = [];
    const crosswalks = [];
    const trafficNodes = [];
    const parcels = [];
    const popZones = [];
    const specials = [];
    for (const o of objs) {
      if (o._editorKind === 'trafficGraphNode') {
        trafficNodes.push({ o, snap: structuredClone(o) });
        removeTrafficNode(this.getTrafficGraph(), o.id);
      } else if (o._editorKind === 'farmParcel' || this.ctx.world.farmParcels?.includes(o)) {
        parcels.push(o);
        const i = this.ctx.world.farmParcels.indexOf(o); if (i >= 0) this.ctx.world.farmParcels.splice(i, 1);
      } else if (o._editorKind === 'npcPopZone' || this.ctx.world.npcPopZones?.includes(o)) {
        popZones.push(o);
        const i = this.ctx.world.npcPopZones.indexOf(o); if (i >= 0) this.ctx.world.npcPopZones.splice(i, 1);
      } else if (o._editorKind === 'specialZone') {
        specials.push(o);
        const i = this.ctx.world.editorZones.indexOf(o); if (i >= 0) this.ctx.world.editorZones.splice(i, 1);
      } else if (this.ctx.world.wildSpawns?.includes(o)) {
        zones.push(o);
        const i = this.ctx.world.wildSpawns.indexOf(o);
        if (i >= 0) this.ctx.world.wildSpawns.splice(i, 1);
      } else if (o._editorKind === 'path' || o._editorKind === 'road' || o._editorKind === 'traffic'
        || o._editorKind === 'walk' || o._editorKind === 'stream') {
        routes.push({ o, kind: o._editorKind });
        const w = this.ctx.world;
        if (o._editorKind === 'path') { const i = w.roads.indexOf(o); if (i >= 0) w.roads.splice(i, 1); }
        else if (o._editorKind === 'road') { const i = w.streets.indexOf(o); if (i >= 0) w.streets.splice(i, 1); }
        else if (o._editorKind === 'traffic') { const i = w.trafficLoops.indexOf(o); if (i >= 0) w.trafficLoops.splice(i, 1); }
        else if (o._editorKind === 'walk') { const i = w.walkLoops.indexOf(o); if (i >= 0) w.walkLoops.splice(i, 1); }
        else if (o._editorKind === 'stream') {
          if (w.stream === o) w.stream = null;
          const wi = (w.waterBodies || []).indexOf(o); if (wi >= 0) w.waterBodies.splice(wi, 1);
        }
      } else if (['parkingRects', 'plazaRects', 'fieldRects', 'plotRects'].includes(o._editorKind)) {
        worldRects.push({ o, key: o._editorKind });
        const list = this.ctx.world[o._editorKind];
        const i = list.indexOf(o); if (i >= 0) list.splice(i, 1);
        this.markRectChunks(o);
      } else if (o._editorKind === 'crosswalk' || this.ctx.world.crosswalks?.includes(o)) {
        crosswalks.push(o);
        const i = this.ctx.world.crosswalks.indexOf(o); if (i >= 0) this.ctx.world.crosswalks.splice(i, 1);
      } else if (o._editorKind === 'displayCar' || this.ctx.world.displayCars?.includes(o)) {
        cars.push(o);
        const i = this.ctx.world.displayCars.indexOf(o);
        if (i >= 0) this.ctx.world.displayCars.splice(i, 1);
      } else if (o._editorKind === 'npcSpawn' || this.ctx.world.npcSpawns?.includes(o)) {
        npcs.push(o);
        const i = this.ctx.world.npcSpawns.indexOf(o);
        if (i >= 0) this.ctx.world.npcSpawns.splice(i, 1);
      } else if (o._editorKind === 'ambienceZone' || this.ctx.world.editorZones?.includes(o)) {
        amb.push(o);
        const i = this.ctx.world.editorZones.indexOf(o);
        if (i >= 0) this.ctx.world.editorZones.splice(i, 1);
      } else this.removeObject(o, false);
    }
    if (routes.some((r) => r.kind === 'path')) this.restampOrganic('path');
    if (routes.some((r) => r.kind === 'road')) this.restampOrganic('road');
    if (routes.some((r) => r.kind === 'stream')) this.restampOrganic('stream');
    this.history.push({
      label: `Delete ${objs.length}`,
      undo: () => {
        const g = this.getTrafficGraph();
        for (const o of objs) {
          if (trafficNodes.find((t) => t.o === o)) {
            const t = trafficNodes.find((x) => x.o === o);
            if (!g.nodes.includes(o)) g.nodes.push(o);
          } else if (parcels.includes(o)) this.ctx.world.farmParcels.push(o);
          else if (popZones.includes(o)) this.ctx.world.npcPopZones.push(o);
          else if (specials.includes(o)) this.ctx.world.editorZones.push(o);
          else if (zones.includes(o)) this.ctx.world.wildSpawns.push(o);
          else if (cars.includes(o)) this.ctx.world.displayCars.push(o);
          else if (npcs.includes(o)) this.ctx.world.npcSpawns.push(o);
          else if (amb.includes(o)) this.ctx.world.editorZones.push(o);
          else if (crosswalks.includes(o)) this.ctx.world.crosswalks.push(o);
          else if (worldRects.find((r) => r.o === o)) {
            const wr = worldRects.find((r) => r.o === o);
            this.ctx.world[wr.key].push(o);
            this.markRectChunks(o);
          } else if (routes.find((r) => r.o === o)) {
            const r = routes.find((x) => x.o === o);
            const w = this.ctx.world;
            if (r.kind === 'path') w.roads.push(o);
            else if (r.kind === 'road') w.streets.push(o);
            else if (r.kind === 'traffic') w.trafficLoops.push(o);
            else if (r.kind === 'walk') w.walkLoops.push(o);
            else if (r.kind === 'stream') w.stream = o;
          } else this.restoreObject(o);
        }
        if (routes.length) this.restampOrganic('all');
      },
      redo: () => {
        for (const o of objs) {
          if (trafficNodes.find((t) => t.o === o)) removeTrafficNode(this.getTrafficGraph(), o.id);
          else if (parcels.includes(o)) {
            const i = this.ctx.world.farmParcels.indexOf(o); if (i >= 0) this.ctx.world.farmParcels.splice(i, 1);
          } else if (popZones.includes(o)) {
            const i = this.ctx.world.npcPopZones.indexOf(o); if (i >= 0) this.ctx.world.npcPopZones.splice(i, 1);
          } else if (specials.includes(o)) {
            const i = this.ctx.world.editorZones.indexOf(o); if (i >= 0) this.ctx.world.editorZones.splice(i, 1);
          } else if (zones.includes(o)) {
            const i = this.ctx.world.wildSpawns.indexOf(o);
            if (i >= 0) this.ctx.world.wildSpawns.splice(i, 1);
          } else if (cars.includes(o)) {
            const i = this.ctx.world.displayCars.indexOf(o); if (i >= 0) this.ctx.world.displayCars.splice(i, 1);
          } else if (npcs.includes(o)) {
            const i = this.ctx.world.npcSpawns.indexOf(o); if (i >= 0) this.ctx.world.npcSpawns.splice(i, 1);
          } else if (amb.includes(o)) {
            const i = this.ctx.world.editorZones.indexOf(o); if (i >= 0) this.ctx.world.editorZones.splice(i, 1);
          } else if (crosswalks.includes(o)) {
            const i = this.ctx.world.crosswalks.indexOf(o); if (i >= 0) this.ctx.world.crosswalks.splice(i, 1);
          } else if (worldRects.find((r) => r.o === o)) {
            const wr = worldRects.find((r) => r.o === o);
            const i = this.ctx.world[wr.key].indexOf(o); if (i >= 0) this.ctx.world[wr.key].splice(i, 1);
            this.markRectChunks(o);
          } else if (routes.find((r) => r.o === o)) {
            const r = routes.find((x) => x.o === o);
            const w = this.ctx.world;
            if (r.kind === 'path') { const i = w.roads.indexOf(o); if (i >= 0) w.roads.splice(i, 1); }
            else if (r.kind === 'road') { const i = w.streets.indexOf(o); if (i >= 0) w.streets.splice(i, 1); }
            else if (r.kind === 'traffic') { const i = w.trafficLoops.indexOf(o); if (i >= 0) w.trafficLoops.splice(i, 1); }
            else if (r.kind === 'walk') { const i = w.walkLoops.indexOf(o); if (i >= 0) w.walkLoops.splice(i, 1); }
            else if (r.kind === 'stream') w.stream = null;
          } else this.removeObject(o, false);
        }
        if (routes.length) this.restampOrganic('all');
      },
    });
    this.selection = [];
    this.dirty = true;
  }

  duplicateSelection() {
    if (!this.selection.length) return;
    const created = [];
    for (const o of this.selection) {
      if (o.type === 'fence') continue;
      if (o.type === 'building') {
        const clone = {
          type: 'building', id: `b${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
          key: o.key, spec: o.spec, x: o.x + 24, y: o.y + 16,
          interact: o.interact, label: o.label, shopId: o.shopId,
        };
        this.ctx.world.buildings.push(clone);
        rebuildBuildingSolid(this.ctx.world, clone);
        rebuildBuildingInteract(this.ctx.world, clone);
        this.reinsert(clone);
        created.push(clone);
        continue;
      }
      if (o.type !== 'tree' && o.type !== 'prop') continue;
      const clone = { ...o, id: (o.type === 'tree' ? (this.ctx.world._nextTreeId++) : `dup${Date.now()}${Math.random()}`), x: o.x + 16, y: o.y + 16 };
      if (o.type === 'tree') { this.ctx.world.trees.push(clone); }
      else if (o.type === 'prop') { this.ctx.world.props.push(clone); }
      this.reinsert(clone);
      created.push(clone);
    }
    if (!created.length) { this.toast('Nothing to duplicate'); return; }
    this.history.push({
      label: 'Duplicate',
      undo: () => { for (const o of created) this.removeObject(o, false); },
      redo: () => { for (const o of created) this.restoreObject(o); },
    });
    this.selection = created;
    this.dirty = true;
  }

  stampForest(cx, cy, r, density, presetKey = null) {
    const w = this.ctx.world;
    const art = this.ctx.art;
    const created = [];
    const preset = presetKey ? FOREST_PRESETS[presetKey] : null;
    const dens = preset?.density ?? density ?? 1;
    const radius = preset?.r ?? r ?? 12;
    const edgeFalloff = preset?.edgeFalloff ?? 0.7;
    const tries = Math.round(radius * radius * 0.18 * dens);
    const pickWeighted = (keys, weights) => {
      let t = Math.random(), acc = 0;
      for (let i = 0; i < keys.length; i++) {
        acc += weights[i] || (1 / keys.length);
        if (t <= acc) return keys[i];
      }
      return keys[keys.length - 1];
    };
    for (let i = 0; i < tries; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * radius;
      const rel = rad / radius;
      // edge falloff: fewer trees near edge when falloff < 1
      if (rel > edgeFalloff && Math.random() > (1 - (rel - edgeFalloff) / Math.max(0.01, 1 - edgeFalloff))) continue;
      const x = (cx + Math.cos(ang) * rad) * TILE;
      const y = (cy + Math.sin(ang) * rad) * TILE;
      let species;
      if (preset?.trees?.length) {
        species = pickWeighted(preset.trees, preset.treeW || []);
        // map friendly names to art keys if needed
        if (!art.trees[species]) {
          const alt = { maple: 'linden', pine: 'fir', birch: 'olive' }[species];
          species = art.trees[alt] ? alt : Object.keys(art.trees)[0];
        }
      } else if (rel < 0.45) species = Math.random() < 0.22 ? 'oakBig' : Math.random() < 0.18 ? 'fir' : 'oak';
      else if (rel < 0.75) species = ['oak', 'olive', 'linden', 'oak'][Math.floor(Math.random() * 4)];
      else species = Math.random() < 0.4
        ? ['sapling', 'shrub', 'bushY'][Math.floor(Math.random() * 3)]
        : ['olive', 'linden'][Math.floor(Math.random() * 2)];
      const variants = art.trees[species];
      if (!variants) continue;
      const vi = Math.floor(Math.random() * variants.length);
      const spec = variants[vi];
      const obj = {
        type: 'tree', id: (w._nextTreeId = (w._nextTreeId || w.trees.length) + 1),
        species, vi, spec, x, y, mirror: Math.random() < 0.5,
        collR: spec.collR, hp: Math.max(2, Math.round(spec.size / 14)),
      };
      w.trees.push(obj);
      this.reinsert(obj);
      created.push(obj);
      const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
      if (tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H && w.zone[ty * MAP_W + tx] === ZONE.MEADOW)
        w.zone[ty * MAP_W + tx] = ZONE.FOREST;
      this.ctx.chunks.markDirtyTile(tx, ty);
    }
    // understory / saplings / logs / rocks from preset
    if (preset) {
      const placeProp = (kind, chance) => {
        if (Math.random() > chance) return;
        if (!art.props[kind]?.length) return;
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * radius * TILE;
        const x = cx * TILE + Math.cos(ang) * rad, y = cy * TILE + Math.sin(ang) * rad;
        const vi = Math.floor(Math.random() * art.props[kind].length);
        const spec = art.props[kind][vi];
        const pr = { type: 'prop', kind, vi, spec, x, y };
        w.props.push(pr);
        this.reinsert(pr);
        created.push(pr);
      };
      const nUnder = Math.round(radius * (preset.understory || 0) * 4);
      for (let i = 0; i < nUnder; i++) placeProp('wildgrass', 0.7), placeProp('mushroom', 0.25);
      const nSap = Math.round(radius * (preset.sapling || 0) * 2);
      for (let i = 0; i < nSap; i++) {
        if (!art.trees.sapling) break;
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * radius;
        const x = (cx + Math.cos(ang) * rad) * TILE, y = (cy + Math.sin(ang) * rad) * TILE;
        const vi = Math.floor(Math.random() * art.trees.sapling.length);
        const spec = art.trees.sapling[vi];
        const obj = {
          type: 'tree', id: (w._nextTreeId = (w._nextTreeId || w.trees.length) + 1),
          species: 'sapling', vi, spec, x, y, mirror: Math.random() < 0.5,
          collR: spec.collR, hp: 1,
        };
        w.trees.push(obj); this.reinsert(obj); created.push(obj);
      }
      const nLog = Math.round(radius * (preset.logs || 0) * 2);
      for (let i = 0; i < nLog; i++) placeProp('log', 0.9), placeProp('stump', 0.4);
      const nRock = Math.round(radius * (preset.rocks || 0) * 3);
      for (let i = 0; i < nRock; i++) placeProp('rockS', 0.85);
    }
    this.history.push({
      label: `Forest stamp (${created.length})`,
      undo: () => { for (const o of created) this.removeObject(o, false); },
      redo: () => { for (const o of created) this.restoreObject(o); },
    });
    this.dirty = true;
    this.toast(`Placed ${created.length} forest objects${presetKey ? ` [${presetKey}]` : ''}`);
  }

  copySelection() {
    if (!this.selection.length) { this.toast('Nothing to copy'); return; }
    this.clipboard = this.selection.filter((o) => o.type === 'tree' || o.type === 'prop' || o.type === 'fence').map((o) => ({
      type: o.type, kind: o.kind, species: o.species, vi: o.vi, style: o.style, orient: o.orient,
      x: o.x, y: o.y, tx: o.tx, ty: o.ty, mirror: o.mirror,
      sizeKey: o.maxHp >= 6 ? 'depositL' : o.maxHp >= 4 ? 'depositM' : 'depositS',
      mineable: !!o.mineable, gather: o.gather ? { ...o.gather } : null,
    }));
    this.toast(`Copied ${this.clipboard.length}`);
  }

  pasteClipboard() {
    if (!this.clipboard?.length) { this.toast('Clipboard empty'); return; }
    const m = this.worldMouse();
    const xs = this.clipboard.map((c) => c.x), ys = this.clipboard.map((c) => c.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const created = [];
    const prevRand = this.randomVariant;
    this.randomVariant = false;
    for (const c of this.clipboard) {
      const nx = m.x + (c.x - cx), ny = m.y + (c.y - cy);
      if (c.type === 'tree') {
        const before = this.ctx.world.trees.length;
        this.placeAsset({ kind: 'tree', species: c.species, vi: c.vi, name: c.species }, nx, ny);
        if (this.ctx.world.trees.length > before) created.push(this.ctx.world.trees[this.ctx.world.trees.length - 1]);
      } else if (c.type === 'prop') {
        const before = this.ctx.world.props.length;
        const asset = c.mineable
          ? { kind: 'deposit', sizeKey: c.sizeKey || 'depositM', vi: c.vi || 0, name: 'deposit' }
          : { kind: 'prop', propKind: c.kind, vi: c.vi || 0, name: c.kind };
        this.placeAsset(asset, nx, ny);
        if (this.ctx.world.props.length > before) created.push(this.ctx.world.props[this.ctx.world.props.length - 1]);
      } else if (c.type === 'fence') {
        const before = this.ctx.world.fences.length;
        this.placeAsset({ kind: 'fence', style: c.style, orient: c.orient, name: 'fence' }, nx, ny);
        if (this.ctx.world.fences.length > before) created.push(this.ctx.world.fences[this.ctx.world.fences.length - 1]);
      }
    }
    this.randomVariant = prevRand;
    this.selection = created;
    this.toast(`Pasted ${created.length}`);
  }

  savePrefab() {
    if (!this.selection.length) { this.toast('Select objects first'); return; }
    const name = prompt('Prefab name', 'Cluster');
    if (!name) return;
    const category = prompt('Category', this.prefabCategoryFilter || 'general') || 'general';
    const tagsStr = prompt('Tags (comma-separated)', '') || '';
    const tags = tagsStr.split(',').map((t) => t.trim()).filter(Boolean);
    this.copySelection();
    let thumb = null;
    try {
      thumb = this.captureSelectionThumb();
    } catch (_) { /* optional */ }
    this.prefabs.push({
      name, category, tags, thumb,
      items: structuredClone(this.clipboard),
    });
    try { localStorage.setItem(PREFAB_KEY, JSON.stringify(this.prefabs)); } catch (_) {}
    this.toast(`Saved prefab "${name}" [${category}]`);
  }

  captureSelectionThumb() {
    const objs = this.selection.filter((o) => o.spec?.canvas || o.type === 'tree' || o.type === 'prop' || o.type === 'building');
    if (!objs.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const o of objs) {
      const w = o.spec?.w || 16, h = o.spec?.h || 16;
      const x0 = o.type === 'building' ? o.x : o.x - w / 2;
      const y0 = o.type === 'building' ? o.y : o.y - h / 2;
      minX = Math.min(minX, x0); minY = Math.min(minY, y0);
      maxX = Math.max(maxX, x0 + w); maxY = Math.max(maxY, y0 + h);
    }
    const bw = Math.max(8, Math.ceil(maxX - minX)), bh = Math.max(8, Math.ceil(maxY - minY));
    const c = document.createElement('canvas');
    const size = 64;
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#2a3824';
    g.fillRect(0, 0, size, size);
    const sc = Math.min((size - 4) / bw, (size - 4) / bh);
    for (const o of objs) {
      if (!o.spec?.canvas) continue;
      const w = o.spec.w, h = o.spec.h;
      const x0 = o.type === 'building' ? o.x : o.x - w / 2;
      const y0 = o.type === 'building' ? o.y : o.y - h / 2;
      g.drawImage(o.spec.canvas,
        2 + (x0 - minX) * sc, 2 + (y0 - minY) * sc, w * sc, h * sc);
    }
    return c.toDataURL('image/png');
  }

  placePrefabFromList() {
    if (!this.prefabs.length) { this.toast('No prefabs'); return; }
    this.prefabBrowser = true;
    this.prefabBrowserScroll = 0;
    this.toast('Click a prefab thumb in the right panel');
  }

  renderPrefabBrowser(ctx, ui, mouse, W, H, startY) {
    if (!this.prefabBrowser) return startY;
    let ry = startY;
    ui.text(ctx, 'Prefabs (click to place)', W - 200, ry, 11, [80, 60, 40], 'left', true); ry += 18;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 18, 'Close gallery', 10)) {
      this.prefabBrowser = false;
      return ry + 22;
    }
    ry += 22;
    const list = this.prefabs;
    const cols = 2, thumb = 72, gap = 8;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = W - 200 + col * (thumb + gap);
      const y = ry + row * (thumb + 28);
      if (y > H - 80) break;
      ctx.fillStyle = '#2a3424';
      ctx.fillRect(x, y, thumb, thumb);
      if (p.thumb) {
        if (!p._img) {
          p._img = new Image();
          p._img.src = p.thumb;
        }
        if (p._img.complete) ctx.drawImage(p._img, x + 2, y + 2, thumb - 4, thumb - 4);
      } else {
        ctx.fillStyle = '#6a8a4a';
        ctx.fillRect(x + 8, y + 8, thumb - 16, thumb - 16);
      }
      ui.text(ctx, p.name.slice(0, 12), x + thumb / 2, y + thumb + 10, 9, [100, 85, 65], 'center');
      if (mouse.clicked && mouse.x >= x && mouse.x < x + thumb && mouse.y >= y && mouse.y < y + thumb) {
        if (this.ctx.input.down('ShiftLeft') || this.ctx.input.down('ShiftRight')) {
          const nn = prompt('Rename prefab', p.name);
          if (nn) { p.name = nn; try { localStorage.setItem(PREFAB_KEY, JSON.stringify(this.prefabs)); } catch (_) {} }
          this.toast('Renamed prefab');
        } else if (this.ctx.input.down('AltLeft') || this.ctx.input.down('AltRight')) {
          if (confirm(`Delete prefab "${p.name}"?`)) {
            this.prefabs.splice(i, 1);
            try { localStorage.setItem(PREFAB_KEY, JSON.stringify(this.prefabs)); } catch (_) {}
            this.toast('Deleted prefab');
          }
        } else {
          this.clipboard = structuredClone(p.items);
          this.pasteClipboard();
          this.prefabBrowser = false;
          this.toast(`Placed "${p.name}"`);
        }
      }
    }
    ui.text(ctx, 'Click place · Shift rename · Alt delete', W - 200, H - 40, 9, [120, 100, 80]);
    return ry + Math.ceil(list.length / cols) * (thumb + 28);
  }

  beginPolyline(kind) {
    this.poly = { kind, pts: [] };
    this.tool = 'poly';
    this.toast(`${kind} tool — click points, Enter to finish, Esc cancel`);
  }

  finishPolyline() {
    if (!this.poly || this.poly.pts.length < 2) { this.poly = null; this.tool = 'select'; return; }
    const pts = this.poly.pts.map((p) => [p.x / TILE, p.y / TILE]);
    const w = this.ctx.world;
    const kind = this.poly.kind;
    if (kind === 'path') {
      const road = { pts, w: 1.2, wear: 0.85, ruts: true };
      w.roads.push(road);
      stampRoadPolyline(w, pts, road.w, road);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      reclassifyGroundRegion(w, Math.floor(Math.min(...xs) - 3), Math.floor(Math.min(...ys) - 3),
        Math.ceil(Math.max(...xs) + 3), Math.ceil(Math.max(...ys) + 3), this.ctx.chunks);
      this.history.push({
        label: 'Draw path',
        undo: () => { const i = w.roads.indexOf(road); if (i >= 0) w.roads.splice(i, 1); this.restampOrganic('path'); },
        redo: () => { w.roads.push(road); this.restampOrganic('path'); },
      });
    } else if (kind === 'road') {
      const st = {
        pts,
        w: this.roadWidth || 2.0,
        axis: Math.abs(pts[0][0] - pts.at(-1)[0]) > Math.abs(pts[0][1] - pts.at(-1)[1]) ? 'h' : 'v',
        style: {
          width: this.roadWidth || 2.0,
          sidewalk: !!this.roadSidewalk,
          curb: !!this.roadCurb,
          markings: !!this.roadMarkings,
        },
      };
      w.streets.push(st);
      stampStreetPolyline(w, pts, st.w, st.style);
      stampStreetIntersections(w);
      // auto-link nearby traffic nodes at junctions
      autoConnectNearby(this.getTrafficGraph(), 40);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const pad = Math.ceil(st.w) + 4;
      reclassifyGroundRegion(w, Math.floor(Math.min(...xs) - pad), Math.floor(Math.min(...ys) - pad),
        Math.ceil(Math.max(...xs) + pad), Math.ceil(Math.max(...ys) + pad), this.ctx.chunks);
      this.history.push({
        label: 'Draw road',
        undo: () => { const i = w.streets.indexOf(st); if (i >= 0) w.streets.splice(i, 1); this.restampOrganic('road'); },
        redo: () => { w.streets.push(st); this.restampOrganic('road'); },
      });
    } else if (kind === 'traffic') {
      const loop = { pts, closed: true };
      w.trafficLoops.push(loop);
      // also seed graph nodes once (don't rebuild every frame)
      const g = this.getTrafficGraph();
      const nodeIds = [];
      for (const pt of pts) {
        const n = addTrafficNode(g, pt[0] * TILE, pt[1] * TILE, 'waypoint');
        nodeIds.push(n.id);
      }
      for (let i = 0; i < nodeIds.length; i++)
        connectTrafficNodes(g, nodeIds[i], nodeIds[(i + 1) % nodeIds.length]);
      this.history.push({
        label: 'Traffic loop',
        undo: () => {
          const i = w.trafficLoops.indexOf(loop); if (i >= 0) w.trafficLoops.splice(i, 1);
          for (const id of nodeIds) removeTrafficNode(g, id);
        },
        redo: () => { w.trafficLoops.push(loop); },
      });
      this.toast('Traffic loop + graph nodes added');
    } else if (kind === 'walk') {
      const loop = { pts, closed: true };
      w.walkLoops.push(loop);
      this.history.push({
        label: 'Walk loop',
        undo: () => { const i = w.walkLoops.indexOf(loop); if (i >= 0) w.walkLoops.splice(i, 1); },
        redo: () => { w.walkLoops.push(loop); },
      });
      this.toast('NPC walk loop added');
    } else if (kind === 'stream' || kind === 'river') {
      const ww = kind === 'river' ? (this.waterWidth || 3.2) : (this.waterWidth || 2.0);
      const body = {
        id: `wb_${Date.now().toString(36)}`,
        kind,
        pts: structuredClone(pts),
        width: ww,
        w: ww,
      };
      (w.waterBodies || (w.waterBodies = [])).push(body);
      const prev = w.stream;
      w.stream = { pts, w: ww };
      stampStreamPolyline(w, pts, ww);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      reclassifyGroundRegion(w, Math.floor(Math.min(...xs) - 3), Math.floor(Math.min(...ys) - 3),
        Math.ceil(Math.max(...xs) + 3), Math.ceil(Math.max(...ys) + 3), this.ctx.chunks);
      if (this.shoreReeds) {
        for (let i = 0; i < pts.length; i += 2) {
          this.stampShoreReeds(pts[i][0] * TILE, pts[i][1] * TILE, ww * TILE * 1.2);
        }
      }
      this.history.push({
        label: kind === 'river' ? 'River' : 'Stream',
        undo: () => {
          w.stream = prev;
          const i = w.waterBodies.indexOf(body); if (i >= 0) w.waterBodies.splice(i, 1);
          this.restampOrganic('stream');
        },
        redo: () => {
          w.stream = { pts, w: ww };
          w.waterBodies.push(body);
          this.restampOrganic('stream');
        },
      });
      this.toast(`${kind} stamped (w=${ww})`);
    }
    this.dirty = true;
    this.poly = null;
    this.tool = 'select';
  }

  stampShoreReeds(wx, wy, r) {
    const art = this.ctx.art;
    const w = this.ctx.world;
    const ctx0 = Math.floor(wx / TILE), cty0 = Math.floor(wy / TILE);
    const radT = Math.max(2, Math.ceil(r / TILE) + 1);
    // Soft shore ring: water fringe into grass, then autotile/mask refresh
    const ringR = Math.max(1.2, r / TILE);
    for (let a = 0; a < Math.PI * 2; a += 0.35) {
      const sx = wx / TILE + Math.cos(a) * ringR;
      const sy = wy / TILE + Math.sin(a) * ringR;
      stampWaterBrush(w, sx, sy, 1.1, 0.35);
    }
    reclassifyGroundRegion(w, ctx0 - radT - 1, cty0 - radT - 1, ctx0 + radT + 1, cty0 + radT + 1, this.ctx.chunks);
    refreshTileMaskRegion(w, ctx0 - radT, cty0 - radT, ctx0 + radT, cty0 + radT, MAP_W, MAP_H);

    if (!art.props?.reeds?.length) return;
    const n = Math.max(3, Math.round(r / 10));
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = r * (0.7 + Math.random() * 0.4);
      const x = wx + Math.cos(ang) * rad, y = wy + Math.sin(ang) * rad;
      const vi = Math.floor(Math.random() * art.props.reeds.length);
      const spec = art.props.reeds[vi];
      const pr = { type: 'prop', kind: 'reeds', vi, spec, x, y, noColl: true };
      w.props.push(pr);
      this.reinsert(pr);
    }
  }

  stampVegBrush(wx, wy, mode) {
    const art = this.ctx.art;
    const w = this.ctx.world;
    const created = [];
    const dens = VEG_DENSITY[this.vegDensity] || VEG_DENSITY.medium;
    const spacing = this.vegSpacingOverride || dens.spacing;
    const cluster = this.vegClusterOverride || dens.cluster || 2;
    const underRatio = this.vegUnderstoryOverride ?? dens.understory ?? 0.4;
    const baseN = mode === 'meadow' ? 8 : mode === 'understory' ? 12 : mode === 'flowers' ? 10 : mode === 'shore' ? 9 : 7;
    const n = Math.max(1, Math.round(baseN * dens.mult * cluster));
    const r = Math.max(spacing * 0.45, (this.brushSize * TILE) * 0.85);
    const placed = [];
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * r;
      const x = wx + Math.cos(ang) * rad, y = wy + Math.sin(ang) * rad;
      // min spacing vs already placed this stroke
      if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < spacing * 0.55)) continue;
      let kind;
      if (mode === 'meadow') {
        kind = Math.random() < underRatio * 0.5 ? 'mushroom'
          : Math.random() < 0.55 ? 'wildgrass'
            : Math.random() < 0.5 ? 'flowerbed' : 'rockS';
      } else if (mode === 'understory') {
        const pool = Math.random() < underRatio
          ? ['mushroom', 'wildgrass', 'log', 'stump']
          : ['rockS', 'log', 'stump', 'wildgrass'];
        kind = pool[Math.floor(Math.random() * pool.length)];
      } else if (mode === 'flowers') kind = 'flowerbed';
      else if (mode === 'shore') kind = Math.random() < 0.65 ? 'reeds' : 'rockWarm';
      else kind = Math.random() < 0.5 ? 'rockS' : 'wildgrass';
      const mixKinds = VEG_MIX_PRESETS[this.vegMix];
      if (mixKinds?.length) kind = mixKinds[Math.floor(Math.random() * mixKinds.length)];
      if (!art.props[kind]) continue;
      const variants = art.props[kind];
      const allowed = this.vegVariantFilter;
      let vi = Math.floor(Math.random() * variants.length);
      if (allowed?.length) vi = allowed[Math.floor(Math.random() * allowed.length)] % variants.length;
      const spec = variants[vi];
      const pr = { type: 'prop', kind, vi, spec, x, y, noColl: kind === 'reeds' || kind === 'wildgrass' || kind === 'flowerbed' || kind === 'mushroom' };
      if (kind === 'wildgrass') pr.gather = { item: 'fiber', n: 1, gatherId: (w._nextGatherId = (w._nextGatherId || 0) + 1) };
      w.props.push(pr);
      this.reinsert(pr);
      created.push(pr);
      placed.push({ x, y });
    }
    this.history.push({
      label: 'Veg brush',
      undo: () => { for (const o of created) this.removeObject(o, false); },
      redo: () => { for (const o of created) this.restoreObject(o); },
    });
    this.dirty = true;
  }

  saveAs() {
    const name = prompt('Save map as', this.ctx.world.sourceDoc?.meta?.name || 'My Map');
    if (!name) return;
    const doc = captureWorldDocument(this.ctx.world, { name, playerSpawn: this.ctx.world.sourceDoc?.meta?.playerSpawn });
    doc.meta.name = name;
    const key = WORLD_STORAGE_KEY + '.' + name.replace(/\W+/g, '_').toLowerCase();
    try {
      localStorage.setItem(key, JSON.stringify(doc));
      const idx = JSON.parse(localStorage.getItem(MAPS_INDEX_KEY) || '[]');
      if (!idx.includes(name)) idx.push(name);
      localStorage.setItem(MAPS_INDEX_KEY, JSON.stringify(idx));
      // named save only — does not replace the official active map
      this.ctx.world.sourceDoc = doc;
      this.dirty = false;
      this.toast(`Saved as "${name}" (Load to make active)`);
    } catch (e) { this.toast('Save As failed: ' + e.message); }
  }

  loadNamedMap() {
    const idx = JSON.parse(localStorage.getItem(MAPS_INDEX_KEY) || '[]');
    const names = ['(official/active)', ...idx];
    const pick = prompt(`Load map:\n${names.map((n, i) => `${i}: ${n}`).join('\n')}\nEnter index`, '0');
    if (pick == null) return;
    const i = +pick;
    let doc;
    if (i === 0) doc = loadWorldDocument();
    else {
      const name = idx[i - 1];
      const raw = localStorage.getItem(WORLD_STORAGE_KEY + '.' + name.replace(/\W+/g, '_').toLowerCase());
      doc = raw ? JSON.parse(raw) : null;
    }
    if (!doc) { this.toast('Map not found'); return; }
    this.ctx.loadEditorMap?.(doc);
    this.toast('Loaded ' + (doc.meta?.name || 'map'));
  }

  newBlankMap() {
    if (!confirm('Create a blank meadow map? Unsaved edits will be lost.')) return;
    this.ctx.newBlankMap?.();
  }

  applyTimePreview(h) {
    this.previewHour = h;
    if (this.ctx.state) this.ctx.state.timeMin = h * 60;
    this.toast(`Time preview ${h}:00`);
  }

  applyWeatherPreview(k) {
    this.previewWeather = k;
    const w = this.ctx.weather;
    if (w?.setPreview) w.setPreview(k);
    else if (w) {
      w.kind = k;
      w.rainLevel = k === 'rain' ? 0.5 : k === 'storm' ? 1 : 0;
    }
    this.toast(`Weather: ${k}`);
  }

  // -------------------------------------------------------------- save / validate / playtest
  save(silent = false) {
    if (this.editingInteriorId) this.syncInteriorToDoc();
    const world = this.exteriorWorld();
    const mapName = world.sourceDoc?.meta?.name || 'Official Starting Map';
    // Never silently overwrite the official map with a blank/new scratch map
    if (!silent && (mapName === 'New Map' || /^Blank/i.test(mapName))) {
      this.toast('Use Save As for new maps (won’t overwrite Official)');
      this.saveAs();
      return;
    }
    const spawnMarker = world.editorMarkers?.find((m) => m.type === 'playerSpawn');
    const doc = captureWorldDocument(world, {
      name: mapName,
      playerSpawn: spawnMarker
        ? [spawnMarker.x, spawnMarker.y]
        : world.sourceDoc?.meta?.playerSpawn ?? null,
    });
    if (!doc.meta.playerSpawn && !(doc.markers || []).some((m) => m.type === 'playerSpawn')) {
      this.toast('Cannot save: missing player spawn');
      return;
    }
    try {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ savedAt: Date.now(), doc }));
      } catch (_) { /* draft optional */ }
      const n = saveWorldDocument(doc);
      world.sourceDoc = doc;
      this.dirty = false;
      if (!silent) {
        try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
        this.toast(`Saved (${Math.round(n / 1024)} KB)`);
      } else this.toast('Autosaved');
    } catch (e) {
      this.toast('Save failed: ' + e.message);
    }
  }

  validate() {
    if (this.editingInteriorId) this.syncInteriorToDoc();
    const doc = captureWorldDocument(this.exteriorWorld(), this.exteriorWorld().sourceDoc?.meta || {});
    const r = validateWorldDocument(doc, this.ctx.art);
    this.validateReport = r;
    if (r.ok) this.toast('Valid' + (r.warnings.length ? ` · ${r.warnings.length} warnings` : ''));
    else this.toast(`Errors: ${r.errors.length} — see panel`);
    return r;
  }

  jumpToValidationIssue(msg) {
    const w = this.exteriorWorld();
    // Missing def: "Missing tree def \"foo\" at …" or similar — try find ghosts
    const ghost = [...(w.trees || []), ...(w.props || []), ...(w.buildings || [])].find((o) => o.missing || o.missingDef);
    if (ghost && /missing/i.test(msg)) {
      this.selection = [ghost];
      this.ctx.cam.x = Math.max(0, ghost.x - 80);
      this.ctx.cam.y = Math.max(0, ghost.y - 60);
      this.toast('Selected missing object');
      return;
    }
    // Door / marker references
    const m = /"([^"]+)"/.exec(msg);
    if (m) {
      const id = m[1];
      const mk = (w.editorMarkers || []).find((x) => x.id === id);
      if (mk) {
        this.selection = [Object.assign(mk, { _editorKind: 'interiorMarker' })];
        this.ctx.cam.x = Math.max(0, mk.x - 80);
        this.ctx.cam.y = Math.max(0, mk.y - 60);
        this.toast('Jumped to ' + id);
        return;
      }
      const b = (w.buildings || []).find((x) => x.interiorId === id || x.id === id || x.key === id);
      if (b) {
        this.selection = [b];
        this.ctx.cam.x = Math.max(0, b.x - 80);
        this.ctx.cam.y = Math.max(0, b.y - 60);
        this.toast('Jumped to building');
        return;
      }
    }
    this.toast(msg.slice(0, 60));
  }

  restoreBackup() {
    const list = listWorldBackups();
    if (!list.length) { this.toast('No backups found'); return; }
    const lines = list.map((b) => `${b.index}: ${b.name || 'map'} (${new Date(b.savedAt || 0).toLocaleString()})`).join('\n');
    const pick = prompt(`Restore backup:\n${lines}\nEnter index`, String(list[0].index));
    if (pick == null) return;
    const doc = loadWorldBackup(+pick);
    if (!doc) { this.toast('Backup not found'); return; }
    if (this.editingInteriorId) this.exitInteriorEditor();
    this.ctx.loadEditorMap?.(doc);
    this.toast('Restored backup ' + pick);
  }

  playtest() {
    const m = this.worldMouse();
    this.playtestReturn = { camX: this.ctx.cam.x, camY: this.ctx.cam.y };
    // startPlaytest captures + saves live world
    this.ctx.startPlaytest?.(m.x, m.y);
  }

  // -------------------------------------------------------------- UI
  renderUI() {
    const { ui, input } = this.ctx;
    const ctx = this.ctx.uiCtx;
    const W = this.ctx.uiCanvas.width, H = this.ctx.uiCanvas.height;
    const mouse = { x: input.mouse.x, y: input.mouse.y, clicked: input.mouse.clicked };
    this._overPanel = mouse.x < 230 || mouse.x > W - 220 || mouse.y < 48;

    // top toolbar
    ui.drawPanel(ctx, 0, 0, W, 44, 1);
    ui.text(ctx, 'MAP EDITOR', 10, 12, 13, PAL.uiInk, 'left', true);
    let bx = 110;
    const btn = (label, fn) => {
      if (ui.button(ctx, mouse, bx, 6, Math.max(54, label.length * 7 + 12), 30, label, 11)) { fn(); }
      bx += Math.max(54, label.length * 7 + 12) + 4;
    };
    btn('Save', () => this.save());
    btn('Save As', () => this.saveAs());
    btn('Load', () => this.loadNamedMap());
    btn('New', () => this.newBlankMap());
    btn('Undo', () => { const l = this.history.undo(); if (l) this.toast('Undo: ' + l); });
    btn('Redo', () => { const l = this.history.redo(); if (l) this.toast('Redo: ' + l); });
    btn('Validate', () => this.validate());
    btn('Playtest', () => this.playtest());
    btn('Prefab', () => this.savePrefab());
    btn('Backup', () => this.restoreBackup());
    if (this.editingInteriorId) btn('Exit Int', () => this.exitInteriorEditor());
    btn('Reset Map', () => {
      if (confirm('Reset official map to the code-authored default? Unsaved editor changes will be lost.')) {
        this.ctx.resetOfficialMap?.();
      }
    });
    btn('Exit', () => this.ctx.exitEditor?.());

    bx = W - 420;
    const tools = [['select', '1 Sel'], ['paint', '2 Paint'], ['place', '3 Place'], ['eraser', '4 Erase'], ['rect', 'Rect'], ['fill', 'Fill']];
    for (const [id, lab] of tools) {
      const on = this.tool === id;
      ctx.globalAlpha = on ? 1 : 0.65;
      if (ui.button(ctx, mouse, bx, 6, 58, 30, lab, 11)) this.tool = id;
      ctx.globalAlpha = 1;
      bx += 62;
    }

    // left library
    const lh = H - 44;
    ui.drawPanel(ctx, 0, 44, 220, lh, 1);
    ui.text(ctx, 'Assets', 10, 54, 13, PAL.uiInk, 'left', true);
    // search box (click to focus — simple: type when hovering)
    ctx.fillStyle = '#efe6d0';
    ctx.fillRect(8, 74, 204, 24);
    ui.text(ctx, this.search || 'Search…', 14, 78, 12, this.search ? PAL.uiInk : [140, 120, 90]);
    if (mouse.x >= 8 && mouse.x <= 212 && mouse.y >= 74 && mouse.y <= 98 && mouse.clicked) {
      const q = prompt('Search assets', this.search || '');
      if (q != null) this.search = q;
    }

    // snap / brush
    ui.text(ctx, `Brush ${this.brushSize}  Snap:${this.snap}`, 10, 104, 11, [100, 85, 65]);
    if (ui.button(ctx, mouse, 8, 120, 64, 22, 'Brush+', 11)) {
      this.brushIndex = Math.min(BRUSH_SIZES.length - 1, this.brushIndex + 1);
      this.brushSize = BRUSH_SIZES[this.brushIndex];
    }
    if (ui.button(ctx, mouse, 76, 120, 64, 22, 'Brush−', 11)) {
      this.brushIndex = Math.max(0, this.brushIndex - 1);
      this.brushSize = BRUSH_SIZES[this.brushIndex];
    }
    if (ui.button(ctx, mouse, 144, 120, 68, 22, this.snap, 11)) {
      this.snap = this.snap === 'free' ? 'tile' : this.snap === 'tile' ? 'half' : 'free';
    }

    const cats = filterCatalog(this.catalog, this.search);
    let y = 150 - this.scrollLib;
    for (const cat of cats) {
      if (y > 44 && y < H) {
        const open = this.openCats.has(cat.id);
        if (ui.button(ctx, mouse, 6, y, 208, 22, `${open ? '▾' : '▸'} ${cat.name} (${cat.items.length})`, 11)) {
          if (open) this.openCats.delete(cat.id); else this.openCats.add(cat.id);
        }
      }
      y += 26;
      if (!this.openCats.has(cat.id)) continue;
      let col = 0;
      for (const item of cat.items) {
        const ix = 8 + col * 52, iy = y;
        if (iy > 40 && iy < H - 50) {
          const th = this.thumb(item);
          ctx.drawImage(th, ix, iy);
          if (this.selectedAsset === item) {
            ctx.strokeStyle = '#e8b84a';
            ctx.lineWidth = 2;
            ctx.strokeRect(ix - 1, iy - 1, 46, 46);
          }
          if (mouse.clicked && mouse.x >= ix && mouse.x <= ix + 44 && mouse.y >= iy && mouse.y <= iy + 44) {
            this.selectedAsset = item;
            if (item.kind === 'terrain' || item.kind === 'zonePaint') this.tool = 'paint';
            else if (item.kind === 'trafficNode') this.tool = 'trafficNode';
            else if (item.kind === 'trafficConnect') { this.tool = 'trafficConnect'; this.trafficConnectFrom = null; }
            else this.tool = 'place';
          }
        }
        col++;
        if (col >= 4) { col = 0; y += 52; }
      }
      if (col !== 0) y += 52;
      y += 8;
    }
    // wheel scroll library
    if (mouse.x < 220 && input.mouse.wheel) this.scrollLib = Math.max(0, this.scrollLib + input.mouse.wheel * 40);

    // right properties
    ui.drawPanel(ctx, W - 210, 44, 210, lh, 1);
    ui.text(ctx, 'Properties', W - 200, 54, 13, PAL.uiInk, 'left', true);
    let ry = 80;
    const sel = this.selection[0];
    if (!sel) {
      ui.text(ctx, this.selectedAsset ? this.selectedAsset.name : 'Nothing selected', W - 200, ry, 12, [110, 95, 75]);
      ry += 28;
      ui.text(ctx, `Tool: ${this.tool}`, W - 200, ry, 12, [110, 95, 75]); ry += 20;
      ui.text(ctx, `Zoom: ${(this.ctx.editorZoom || ZOOM).toFixed(2)}x`, W - 200, ry, 12, [110, 95, 75]); ry += 20;
      if (this.editingInteriorId) {
        ui.text(ctx, `Interior: ${this.editingInteriorId}`, W - 200, ry, 11, [80, 140, 180]); ry += 18;
      }
      if (this.hoverTile) ui.text(ctx, `Tile ${this.hoverTile.tx},${this.hoverTile.ty}`, W - 200, ry, 12, [110, 95, 75]);
      ry += 22;
      // veg density always available
      ui.text(ctx, `Veg dens: ${VEG_DENSITY[this.vegDensity]?.label || this.vegDensity}`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
      const densKeys = Object.keys(VEG_DENSITY);
      for (let i = 0; i < densKeys.length; i++) {
        const k = densKeys[i];
        const bx = W - 200 + (i % 3) * 62;
        const by = ry + Math.floor(i / 3) * 22;
        if (ui.button(ctx, mouse, bx, by, 58, 20, VEG_DENSITY[k].label.slice(0, 5), 9)) {
          this.vegDensity = k; this.toast('Veg density: ' + VEG_DENSITY[k].label);
        }
      }
      ry += 48;
      const dens = VEG_DENSITY[this.vegDensity] || VEG_DENSITY.medium;
      ui.text(ctx, `spc ${this.vegSpacingOverride || dens.spacing} · cl ${this.vegClusterOverride || dens.cluster} · und ${((this.vegUnderstoryOverride ?? dens.understory) * 100) | 0}%`,
        W - 200, ry, 9, [110, 95, 75]); ry += 16;
      if (ui.button(ctx, mouse, W - 200, ry, 58, 18, 'Spc−', 9)) {
        this.vegSpacingOverride = Math.max(6, (this.vegSpacingOverride || dens.spacing) - 2);
      }
      if (ui.button(ctx, mouse, W - 138, ry, 58, 18, 'Spc+', 9)) {
        this.vegSpacingOverride = Math.min(40, (this.vegSpacingOverride || dens.spacing) + 2);
      }
      if (ui.button(ctx, mouse, W - 76, ry, 56, 18, 'Cl±', 9)) {
        const c = this.vegClusterOverride || dens.cluster || 2;
        this.vegClusterOverride = c >= 5 ? 1 : c + 1;
      }
      ry += 22;
      if (ui.button(ctx, mouse, W - 200, ry, 180, 18, 'Understory ratio ±', 9)) {
        const u = this.vegUnderstoryOverride ?? dens.understory ?? 0.4;
        this.vegUnderstoryOverride = u >= 0.85 ? 0.1 : +(u + 0.15).toFixed(2);
      }
      ry += 22;
      ui.text(ctx, `Veg mix: ${this.vegMix}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
      if (ui.button(ctx, mouse, W - 200, ry, 180, 18, 'Cycle veg mix', 9)) {
        const keys = Object.keys(VEG_MIX_PRESETS);
        this.vegMix = keys[(keys.indexOf(this.vegMix) + 1) % keys.length];
        this.toast('Veg mix: ' + this.vegMix);
      }
      ry += 22;
      ui.text(ctx, `Road w:${this.roadWidth} sw:${this.roadSidewalk ? 'Y' : 'N'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
      if (ui.button(ctx, mouse, W - 200, ry, 58, 20, 'W−', 10)) this.roadWidth = Math.max(1, +(this.roadWidth - 0.25).toFixed(2));
      if (ui.button(ctx, mouse, W - 138, ry, 58, 20, 'W+', 10)) this.roadWidth = Math.min(5, +(this.roadWidth + 0.25).toFixed(2));
      if (ui.button(ctx, mouse, W - 76, ry, 58, 20, 'SW', 10)) this.roadSidewalk = !this.roadSidewalk;
      ry += 22;
      if (ui.button(ctx, mouse, W - 200, ry, 86, 20, `Curb:${this.roadCurb ? 'Y' : 'N'}`, 10)) this.roadCurb = !this.roadCurb;
      if (ui.button(ctx, mouse, W - 108, ry, 86, 20, `Mark:${this.roadMarkings ? 'Y' : 'N'}`, 10)) this.roadMarkings = !this.roadMarkings;
      ry += 24;
      if (ui.button(ctx, mouse, W - 200, ry, 86, 20, `WaterW ${this.waterWidth}`, 9)) {
        this.waterWidth = this.waterWidth >= 3.5 ? 1.5 : +(this.waterWidth + 0.5).toFixed(1);
      }
      if (ui.button(ctx, mouse, W - 108, ry, 86, 20, `Reeds:${this.shoreReeds ? 'Y' : 'N'}`, 9)) this.shoreReeds = !this.shoreReeds;
    } else {
      const label = sel._editorKind || sel.type || 'obj';
      ui.text(ctx, `${label}${sel.kind ? ':' + sel.kind : ''}${sel.key ? ':' + sel.key : ''}${sel.species ? ':' + sel.species : ''}${sel.model ? ':' + sel.model : ''}`,
        W - 200, ry, 11, PAL.uiInk, 'left', true);
      ry += 22;
      if (sel.missing || sel.missingDef) {
        ui.text(ctx, `MISSING: ${sel.missingDef || '?'}`, W - 200, ry, 11, [220, 60, 160]); ry += 18;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 22, 'Locate', 10)) {
          this.ctx.cam.x = Math.max(0, sel.x - 80);
          this.ctx.cam.y = Math.max(0, sel.y - 60);
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 22, 'Replace', 10)) {
          const kind = prompt('Replace with kind/species/key', sel.missingDef || '');
          if (kind) {
            if (sel.type === 'tree') {
              const variants = this.ctx.art.trees[kind];
              if (variants?.length) {
                sel.species = kind; sel.vi = 0; sel.spec = variants[0];
                sel.missing = false; sel.missingDef = null;
                this.reinsert(sel); this.dirty = true;
              } else this.toast('Unknown tree species');
            } else if (sel.type === 'prop') {
              const variants = this.ctx.art.props[kind];
              if (variants?.length && !Array.isArray(variants[0])) {
                sel.kind = kind; sel.vi = 0; sel.spec = variants[0];
                sel.missing = false; sel.missingDef = null;
                this.reinsert(sel); this.dirty = true;
              } else this.toast('Unknown prop kind');
            } else if (sel.type === 'building') {
              const spec = kind.startsWith('house')
                ? this.ctx.art.buildings.houses?.[+kind.slice(5)]
                : this.ctx.art.buildings[kind];
              if (spec) {
                sel.key = kind; sel.spec = spec;
                sel.missing = false; sel.missingDef = null;
                rebuildBuildingSolid(this.ctx.world, sel);
                rebuildBuildingInteract(this.ctx.world, sel);
                this.reinsert(sel); this.dirty = true;
              } else this.toast('Unknown building key');
            }
          }
        }
        ry += 26;
      }
      if (sel.pts) {
        ui.text(ctx, `polyline ${sel.pts.length} pts — drag vertices`, W - 200, ry, 11, [110, 95, 75]); ry += 20;
      } else if (sel.x != null) {
        ui.text(ctx, `x ${sel.x | 0}  y ${sel.y | 0}`, W - 200, ry, 12, [110, 95, 75]); ry += 18;
        if (this.showYSortLabels) {
          ui.text(ctx, `Y-sort ${sel.y | 0}`, W - 200, ry, 11, [180, 140, 80]); ry += 16;
        }
      }
      if (sel.type === 'tree') {
        ui.text(ctx, `mirror: ${sel.mirror ? 'yes' : 'no'} (H flip)`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
        ui.text(ctx, `variant: ${sel.species} #${(sel.vi ?? 0) + 1}`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 24, 'Flip H', 11)) { sel.mirror = !sel.mirror; this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 24, 'Variant+', 11)) {
          const variants = this.ctx.art.trees[sel.species];
          if (variants?.length) {
            sel.vi = ((sel.vi ?? 0) + 1) % variants.length;
            sel.spec = variants[sel.vi];
            sel.collR = sel.spec.collR;
            this.reinsert(sel);
            this.dirty = true;
          }
        }
        ry += 28;
      }
      if (sel.type === 'building') {
        ui.text(ctx, `name: ${sel.name || sel.key || '—'}`, W - 200, ry, 11, [110, 95, 75]); ry += 16;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Set name', 10)) {
          const n = prompt('Building name', sel.name || sel.key || '');
          if (n != null) { sel.name = n || undefined; this.dirty = true; }
        }
        ry += 24;
        ui.text(ctx, `interact: ${sel.interact || '—'}`, W - 200, ry, 11, [110, 95, 75]); ry += 16;
        ui.text(ctx, `interior: ${sel.interiorId || '—'}  entry:${sel.entryMarker || 'entry'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        ui.text(ctx, `ownerNpc: ${sel.ownerNpcId || '—'}  face:${sel.facing ?? '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        if (sel.interact === 'shop' || sel.interact === 'enter' || sel.shopId) {
          ui.text(ctx, `shopId: ${sel.shopId || '—'}`, W - 200, ry, 11, [110, 95, 75]); ry += 16;
        }
        if (ui.button(ctx, mouse, W - 200, ry, 180, 22, 'Cycle interact', 11)) {
          const i = INTERACT_CYCLE.indexOf(sel.interact || null);
          sel.interact = INTERACT_CYCLE[(i + 1) % INTERACT_CYCLE.length] || undefined;
          rebuildBuildingInteract(this.ctx.world, sel);
          this.dirty = true;
        }
        ry += 26;
        if (sel.interact === 'shop' || sel.key === 'shop' || sel.key === 'seedshop' || sel.key === 'grocery') {
          if (ui.button(ctx, mouse, W - 200, ry, 180, 22, 'Cycle shopId', 11)) {
            const opts = [null, 'general', 'farm_supply', 'grocery'];
            const i = opts.indexOf(sel.shopId || null);
            sel.shopId = opts[(i + 1) % opts.length] || undefined;
            rebuildBuildingInteract(this.ctx.world, sel);
            this.dirty = true;
          }
          ry += 26;
        }
        if (ui.button(ctx, mouse, W - 200, ry, 86, 22, 'Link Int', 10)) {
          this.selection = [sel];
          this.createInteriorForSelection({ pickExisting: true });
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 22, 'Open Int', 10)) {
          if (sel.interiorId) this.openInteriorEditor(sel.interiorId);
          else this.toast('No interior linked');
        }
        ry += 26;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Set entryMarker', 10)) {
          const v = prompt('entryMarker id inside interior', sel.entryMarker || 'entry');
          if (v != null) { sel.entryMarker = v || 'entry'; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Set ownerNpcId', 10)) {
          const v = prompt('ownerNpcId', sel.ownerNpcId || '');
          if (v != null) { sel.ownerNpcId = v || undefined; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, `Facing ${sel.facing ?? '—'} +`, 10)) {
          sel.facing = ((sel.facing ?? 0) + 1) % 4;
          this.dirty = true;
        }
        ry += 24;
      }
      if (sel._editorKind === 'displayCar') {
        if (ui.button(ctx, mouse, W - 200, ry, 180, 24, 'Rotate 90°', 11)) {
          sel.ang = (sel.ang || 0) + Math.PI / 2; this.dirty = true;
        }
        ry += 28;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 24, 'Cycle color', 11)) {
          sel.color = ((sel.color || 0) + 1) % 3; this.dirty = true;
        }
        ry += 30;
      }
      if (sel._editorKind === 'npcSpawn') {
        ui.text(ctx, `id:${sel.npcId || '—'} name:${sel.name || '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        ui.text(ctx, `look ${sel.look} loop ${sel.loop} home ${sel.homeHour} out ${sel.outHour}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        ui.text(ctx, `home:${sel.home || '—'} work:${sel.workplace || '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        ui.text(ctx, `shopRole:${sel.shopRole || '—'} dlg:${sel.dialogue ? 'yes' : '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'look+', 10)) { sel.look = ((sel.look || 0) + 1) % 11; this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'loop+', 10)) {
          sel.loop = ((sel.loop || 0) + 1) % Math.max(1, this.ctx.world.walkLoops?.length || 1);
          this.dirty = true;
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Edit id', 10)) {
          const v = prompt('npcId', sel.npcId || ''); if (v != null) { sel.npcId = v || undefined; this.dirty = true; }
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Edit name', 10)) {
          const v = prompt('name', sel.name || ''); if (v != null) { sel.name = v || undefined; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Home+', 10)) { sel.homeHour = ((sel.homeHour || 21) + 1) % 24; this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Out+', 10)) { sel.outHour = ((sel.outHour || 7.5) + 0.5) % 24; this.dirty = true; }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Home place', 9)) {
          const v = prompt('home place', sel.home || 'home'); if (v != null) { sel.home = v || null; this.dirty = true; }
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Workplace', 9)) {
          const v = prompt('workplace', sel.workplace || 'shop'); if (v != null) { sel.workplace = v || null; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Dialogue', 9)) {
          const v = prompt('dialogue key', sel.dialogue || ''); if (v != null) { sel.dialogue = v || null; this.dirty = true; }
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Shop role', 9)) {
          const v = prompt('shopRole', sel.shopRole || ''); if (v != null) { sel.shopRole = v || null; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 22, 'Add routine step', 10)) {
          if (!sel.routine) sel.routine = [];
          const hour = +(prompt('Hour (0-23)', String((sel.routine.at(-1)?.hour ?? 8) + 2)) || 10);
          const lastPlace = sel.routine.at(-1)?.place || 'home';
          const pi = PLACE_CYCLE.indexOf(lastPlace);
          const place = PLACE_CYCLE[(pi + 1) % PLACE_CYCLE.length];
          sel.routine.push({ hour, place });
          this.dirty = true;
          this.toast(`Routine + ${hour}:00 @ ${place}`);
        }
        ry += 26;
        if (sel.routine?.length) {
          ui.text(ctx, `routine: ${sel.routine.map((r) => `${r.hour}@${r.place}`).join(', ')}`, W - 200, ry, 9, [110, 95, 75]);
          ry += 18;
          if (ui.button(ctx, mouse, W - 200, ry, 86, 18, 'Edit last', 9)) {
            const last = sel.routine.at(-1);
            const hour = +(prompt('Hour', String(last.hour)) ?? last.hour);
            const place = prompt('Place (home/shop/cafe/town)', last.place) || last.place;
            last.hour = hour; last.place = place;
            this.dirty = true;
          }
          if (ui.button(ctx, mouse, W - 108, ry, 86, 18, 'Pop last', 9)) {
            sel.routine.pop();
            this.dirty = true;
          }
          ry += 22;
          if (ui.button(ctx, mouse, W - 200, ry, 180, 18, 'Clear routine', 9)) {
            sel.routine = [];
            this.dirty = true;
          }
          ry += 22;
        }
      }
      if (sel._editorKind === 'npcPopZone') {
        ui.text(ctx, `dens ${sel.density} ${sel.activeStart}-${sel.activeEnd} loop ${sel.loop ?? 0}`, W - 200, ry, 10, [110, 95, 75]); ry += 18;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Dens+', 10)) {
          const opts = ['low', 'medium', 'high'];
          sel.density = opts[(opts.indexOf(sel.density || 'medium') + 1) % opts.length];
          this.dirty = true;
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Loop+', 10)) {
          sel.loop = ((sel.loop || 0) + 1) % Math.max(1, this.ctx.world.walkLoops?.length || 1);
          this.dirty = true;
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Start+', 10)) { sel.activeStart = ((sel.activeStart ?? 8) + 1) % 24; this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'End+', 10)) { sel.activeEnd = ((sel.activeEnd ?? 21) + 1) % 24; this.dirty = true; }
        ry += 26;
      }
      if (sel._editorKind === 'farmParcel') {
        ui.text(ctx, `${sel.kind} unlock $${sel.cost || 0} flag:${sel.unlockFlag || '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        ui.text(ctx, `unlocked: ${sel.unlocked ? 'yes' : 'no'}`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Toggle unlock', 9)) { sel.unlocked = !sel.unlocked; this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Set cost', 9)) {
          const v = prompt('Unlock cost', String(sel.cost || 0));
          if (v != null) { sel.cost = +v || 0; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Set unlockFlag', 10)) {
          const v = prompt('unlockFlag', sel.unlockFlag || '');
          if (v != null) { sel.unlockFlag = v || null; this.dirty = true; }
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, `Kind: ${sel.kind}`, 10)) {
          const opts = ['owned', 'expandable', 'nobuild', 'restricted'];
          sel.kind = opts[(opts.indexOf(sel.kind) + 1) % opts.length];
          this.dirty = true;
        }
        ry += 26;
      }
      if (sel._editorKind === 'specialZone') {
        ui.text(ctx, `zone ${sel.kind} / ${sel.zoneKind || sel.zoneId || '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Cycle zone kind', 10)) {
          const opts = ['restricted', 'fishing', 'forest', 'town', 'habitat', 'nobuild'];
          const cur = sel.kind === 'specialZone' ? (sel.zoneKind || 'restricted') : sel.kind;
          const next = opts[(opts.indexOf(cur) + 1) % opts.length];
          sel.kind = next;
          sel.zoneKind = next;
          this.dirty = true;
        }
        ry += 26;
      }
      if (sel._editorKind === 'trafficGraphNode') {
        ui.text(ctx, `node ${sel.id} kind:${sel.kind || 'waypoint'}`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
        const g = this.getTrafficGraph();
        const isSpawn = (g.spawns || []).some((s) => s.nodeId === sel.id);
        const isDespawn = (g.despawns || []).some((d) => d.nodeId === sel.id);
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, isSpawn ? '−Spawn' : '+Spawn', 9)) {
          if (isSpawn) g.spawns = g.spawns.filter((s) => s.nodeId !== sel.id);
          else (g.spawns || (g.spawns = [])).push({ nodeId: sel.id, rate: 1 });
          sel.kind = isSpawn ? 'waypoint' : 'spawn';
          this.dirty = true;
        }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, isDespawn ? '−Despawn' : '+Despawn', 9)) {
          if (isDespawn) g.despawns = g.despawns.filter((d) => d.nodeId !== sel.id);
          else (g.despawns || (g.despawns = [])).push({ nodeId: sel.id });
          sel.kind = isDespawn ? 'waypoint' : 'despawn';
          this.dirty = true;
        }
        ry += 26;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Auto-connect nearby', 10)) {
          const added = autoConnectNearby(g, 48);
          this.dirty = true;
          this.toast(`Added ${added.length} junction lanes`);
        }
        ry += 26;
      }
      if (sel._editorKind === 'trafficEdge') {
        ui.text(ctx, `lane ${sel.from}→${sel.to} L${sel.lane|0}`, W - 200, ry, 11, [110, 95, 75]); ry += 16;
        ui.text(ctx, `speed ${sel.speed|0}`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Spd−', 10)) { sel.speed = Math.max(20, (sel.speed|0) - 8); this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Spd+', 10)) { sel.speed = Math.min(120, (sel.speed|0) + 8); this.dirty = true; }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Add opposite lane', 10)) {
          const opp = addOppositeLane(this.getTrafficGraph(), sel);
          this.dirty = true;
          this.toast(opp ? `Opposite ${opp.id}` : 'Already has opposite');
        }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Disconnect edge', 10)) {
          const g = this.getTrafficGraph();
          const snap = structuredClone(sel);
          disconnectTrafficEdge(g, sel.id);
          this.history.push({
            label: 'Disconnect lane',
            undo: () => { g.edges.push(snap); },
            redo: () => disconnectTrafficEdge(g, snap.id),
          });
          this.selection = [];
          this.dirty = true;
          this.toast('Edge removed');
        }
        ry += 26;
      }
      if (sel._editorKind === 'ambienceZone' || (sel.kind === 'ambience')) {
        ui.text(ctx, `ambience ${sel.mode} r=${sel.r||10} gain=${sel.gain??1}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'r−', 10)) { sel.r = Math.max(4, (sel.r||10) - 1); this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'r+', 10)) { sel.r = Math.min(40, (sel.r||10) + 1); this.dirty = true; }
        ry += 24;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'gain−', 10)) { sel.gain = Math.max(0.2, +((sel.gain??1) - 0.1).toFixed(1)); this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'gain+', 10)) { sel.gain = Math.min(2, +((sel.gain??1) + 0.1).toFixed(1)); this.dirty = true; }
        ry += 26;
      }
      if (sel._editorKind === 'interiorMarker') {
        ui.text(ctx, `marker ${sel.id} type:${sel.type}`, W - 200, ry, 11, [110, 95, 75]); ry += 16;
        if (sel.type === 'door') {
          ui.text(ctx, `dest ${sel.destMap || '—'} / ${sel.destMarker || '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 16;
          if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Edit destMap', 10)) {
            const v = prompt('destMap', sel.destMap || 'exterior'); if (v != null) { sel.destMap = v; this.dirty = true; }
          }
          ry += 24;
          if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Edit destMarker', 10)) {
            const v = prompt('destMarker', sel.destMarker || ''); if (v != null) { sel.destMarker = v || null; this.dirty = true; }
          }
          ry += 24;
        }
      }
      if (sel.x0 != null) {
        ui.text(ctx, `${sel._editorKind || 'rect'} ${sel.x0|0},${sel.y0|0}→${sel.x1|0},${sel.y1|0}`, W - 200, ry, 10, [110, 95, 75]); ry += 18;
        if (sel.role || sel.id) {
          ui.text(ctx, `id:${sel.id || '—'} role:${sel.role || '—'}`, W - 200, ry, 10, [110, 95, 75]); ry += 18;
        }
        if (sel._editorKind === 'parkingRects' && ui.button(ctx, mouse, W - 200, ry, 180, 22, 'Make dealership lot', 10)) {
          sel.id = 'dealership'; sel.role = 'dealership'; this.dirty = true;
        }
        if (sel._editorKind === 'parkingRects') ry += 26;
      }
      if (sel._editorKind === 'crosswalk') {
        ui.text(ctx, `crosswalk axis ${sel.axis}`, W - 200, ry, 11, [110, 95, 75]); ry += 18;
        if (ui.button(ctx, mouse, W - 200, ry, 180, 22, 'Flip axis', 11)) {
          sel.axis = sel.axis === 'h' ? 'v' : 'h'; this.dirty = true;
        }
        ry += 26;
      }
      if (this.ctx.world.wildSpawns?.includes(sel)) {
        ui.text(ctx, `zone ${sel.type} n=${sel.n} r=${sel.r}`, W - 200, ry, 11, [110, 95, 75]); ry += 20;
        if (ui.button(ctx, mouse, W - 200, ry, 86, 24, 'n+', 11)) { sel.n = (sel.n || 1) + 1; this.dirty = true; }
        if (ui.button(ctx, mouse, W - 108, ry, 86, 24, 'r+', 11)) { sel.r = (sel.r || 5) + 1; this.dirty = true; }
        ry += 30;
      }
      if (ui.button(ctx, mouse, W - 200, ry, 86, 26, 'Delete', 12)) this.deleteSelection();
      if (ui.button(ctx, mouse, W - 108, ry, 86, 26, 'Duplicate', 12)) this.duplicateSelection();
      ry += 36;
    }

    // draft recovery banner (non-blocking)
    if (this.draftOffer) {
      ui.drawPanel(ctx, W / 2 - 200, 52, 400, 52, 1);
      ui.text(ctx, 'Autosave draft available', W / 2 - 190, 58, 12, [80, 60, 40], 'left', true);
      if (ui.button(ctx, mouse, W / 2 - 190, 76, 110, 22, 'Restore Draft', 10)) this.restoreDraftOffer();
      if (ui.button(ctx, mouse, W / 2 - 70, 76, 110, 22, 'Discard', 10)) this.dismissDraftOffer();
      if (ui.button(ctx, mouse, W / 2 + 50, 76, 110, 22, 'Later', 10)) this.draftOffer = null;
    }

    // validation report
    if (this.validateReport && (!this.validateReport.ok || this.validateReport.warnings?.length)) {
      const errs = this.validateReport.errors || [];
      const warns = this.validateReport.warnings || [];
      const lines = [...errs.map((e) => ({ t: e, err: true })), ...warns.slice(0, 4).map((e) => ({ t: e, err: false }))];
      const panelH = Math.min(160, 28 + lines.length * 18);
      ui.drawPanel(ctx, W / 2 - 220, H - panelH - 8, 440, panelH, 1);
      ui.text(ctx, errs.length ? `Validation · ${errs.length} errors` : 'Validation warnings', W / 2 - 210, H - panelH, 11, errs.length ? [200, 60, 60] : [160, 120, 60], 'left', true);
      if (ui.button(ctx, mouse, W / 2 + 140, H - panelH, 60, 18, 'Clear', 9)) this.validateReport = null;
      let vy = H - panelH + 22;
      for (let i = 0; i < Math.min(lines.length, 6); i++) {
        const line = lines[i];
        const short = line.t.length > 52 ? line.t.slice(0, 50) + '…' : line.t;
        ui.text(ctx, short, W / 2 - 210, vy, 9, line.err ? [180, 50, 50] : [120, 100, 70]);
        if (ui.button(ctx, mouse, W / 2 + 140, vy - 2, 60, 16, 'Go', 8)) this.jumpToValidationIssue(line.t);
        vy += 18;
      }
    }

    // toggles
    ry = H - 220;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Grid: ${this.showGrid ? 'ON' : 'OFF'}`, 11)) this.showGrid = !this.showGrid;
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Collisions: ${this.showCollisions ? 'ON' : 'OFF'}`, 11)) this.showCollisions = !this.showCollisions;
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Markers: ${this.showMarkers ? 'ON' : 'OFF'}`, 11)) this.showMarkers = !this.showMarkers;
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Routes: ${this.showRoutes ? 'ON' : 'OFF'}`, 11)) this.showRoutes = !this.showRoutes;
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Layers: ${['OFF', 'TINT', 'GND', 'PROP', 'BLD', 'CAN'][this.layerMode]}`, 11)) this.cycleLayers();
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Y labels: ${this.showYSortLabels ? 'ON' : 'OFF'}`, 11)) this.showYSortLabels = !this.showYSortLabels;
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 22, `Rand variant: ${this.randomVariant ? 'ON' : 'OFF'}`, 11)) this.randomVariant = !this.randomVariant;
    ry += 24;
    if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Day', 10)) this.applyTimePreview(12);
    if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Night', 10)) this.applyTimePreview(22);
    ry += 22;
    if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Morning', 10)) this.applyTimePreview(7);
    if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Evening', 10)) this.applyTimePreview(18);
    ry += 22;
    if (ui.button(ctx, mouse, W - 200, ry, 86, 20, 'Clear', 10)) this.applyWeatherPreview('clear');
    if (ui.button(ctx, mouse, W - 108, ry, 86, 20, 'Rain', 10)) this.applyWeatherPreview('rain');
    ry += 22;
    if (ui.button(ctx, mouse, W - 200, ry, 180, 20, 'Fog preview', 10)) this.applyWeatherPreview('fog');
    ry += 22;
    if (this.prefabs.length && ui.button(ctx, mouse, W - 200, ry, 180, 20, `Place prefab (${this.prefabs.length})`, 10)) {
      this.placePrefabFromList();
    }
    ry += 24;
    ry = this.renderPrefabBrowser(ctx, ui, mouse, W, H, ry);

    // bottom status
    ui.drawPanel(ctx, 220, H - 28, W - 430, 28, 1);
    const ht = this.hoverTile;
    ui.text(ctx, `${this.status}${this.dirty ? ' •' : ''}  |  ${ht ? `tile ${ht.tx},${ht.ty}` : ''}  |  sel ${this.selection.length}  |  ${this.msg && this.msgT > 0 ? this.msg : 'H flip · R rotate · L layers · Ctrl+S'}`,
      228, H - 22, 11, [100, 85, 65]);

    // jump buttons
    if (ui.button(ctx, mouse, W - 200, H - 56, 58, 24, '→ Farm', 10)) {
      this.ctx.cam.x = 36 * TILE; this.ctx.cam.y = 36 * TILE;
    }
    if (ui.button(ctx, mouse, W - 138, H - 56, 58, 24, '→ Town', 10)) {
      this.ctx.cam.x = 140 * TILE; this.ctx.cam.y = 52 * TILE;
    }
    if (ui.button(ctx, mouse, W - 76, H - 56, 54, 24, 'Fit', 10)) {
      // zoom out to show the whole map
      const zx = this.ctx.uiCanvas.width / WORLD_W;
      const zy = this.ctx.uiCanvas.height / WORLD_H;
      const fit = Math.max(0.12, Math.min(zx, zy) * 0.92);
      this.ctx.setEditorZoom?.(fit);
      this.ctx.cam.x = 0;
      this.ctx.cam.y = 0;
      this.toast('Fit whole map');
    }
  }

  // editor overlays drawn in WORLD space (called during world pass)
  renderWorldOverlays(view) {
    if (!this.active) return;
    const ctx = this.ctx.worldCtx;
    if (this.showGrid) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      const x0 = Math.floor(view.x / TILE) * TILE, y0 = Math.floor(view.y / TILE) * TILE;
      ctx.beginPath();
      for (let x = x0; x < view.x + view.w; x += TILE) { ctx.moveTo(x + 0.5, view.y); ctx.lineTo(x + 0.5, view.y + view.h); }
      for (let y = y0; y < view.y + view.h; y += TILE) { ctx.moveTo(view.x, y + 0.5); ctx.lineTo(view.x + view.w, y + 0.5); }
      ctx.stroke();
    }
    if (this.showCollisions) {
      ctx.strokeStyle = 'rgba(255,60,60,0.55)';
      ctx.fillStyle = 'rgba(255,60,60,0.12)';
      const objs = this.ctx.world.grid.query(view.x - 40, view.y - 40, view.x + view.w + 40, view.y + view.h + 40);
      for (const o of objs) {
        if (o.removed) continue;
        if (o.coll?.r) {
          ctx.beginPath(); ctx.arc(o.x, o.y, o.coll.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        } else if (o.coll) {
          ctx.fillRect(o.coll.x0, o.coll.y0, o.coll.x1 - o.coll.x0, o.coll.y1 - o.coll.y0);
          ctx.strokeRect(o.coll.x0, o.coll.y0, o.coll.x1 - o.coll.x0, o.coll.y1 - o.coll.y0);
        } else if (o.type === 'building') {
          ctx.strokeRect(o.x, o.y, o.spec.w, o.spec.h);
        } else if (o.collR) {
          ctx.beginPath(); ctx.arc(o.x, o.y, o.collR, 0, Math.PI * 2); ctx.stroke();
        }
      }
    }
    // missing definition ghosts — magenta diamonds
    const missing = this.ctx.world._missingObjects || [];
    for (const o of missing) {
      if (o.removed) continue;
      const cx = o.type === 'building' ? o.x + (o.spec?.w || 24) / 2 : o.x;
      const cy = o.type === 'building' ? o.y + (o.spec?.h || 24) / 2 : o.y;
      ctx.fillStyle = 'rgba(255,0,200,0.85)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 8); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx, cy + 8); ctx.lineTo(cx - 8, cy);
      ctx.closePath(); ctx.fill();
    }
    // also scan live objects tagged missing
    for (const list of [this.ctx.world.trees, this.ctx.world.props, this.ctx.world.buildings]) {
      for (const o of list || []) {
        if (!o.missing || missing.includes(o)) continue;
        const cx = o.type === 'building' ? o.x + (o.spec?.w || 24) / 2 : o.x;
        const cy = o.type === 'building' ? o.y + (o.spec?.h || 24) / 2 : o.y;
        ctx.fillStyle = 'rgba(255,0,200,0.85)';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 8); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx, cy + 8); ctx.lineTo(cx - 8, cy);
        ctx.closePath(); ctx.fill();
      }
    }
    if (this.showMarkers) {
      for (const m of this.ctx.world.editorMarkers || []) {
        ctx.fillStyle = 'rgba(255,220,80,0.9)';
        ctx.beginPath(); ctx.arc(m.x, m.y, 5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#222';
        ctx.font = '8px monospace';
        ctx.fillText(m.type === 'playerSpawn' ? 'P' : m.type === 'vehicleDelivery' ? 'V' : m.type === 'door' ? 'D' : '?', m.x - 2, m.y + 3);
      }
      for (const z of this.ctx.world.wildSpawns || []) {
        ctx.strokeStyle = 'rgba(120,200,255,0.7)';
        ctx.beginPath();
        ctx.arc(z.x * TILE, z.y * TILE, z.r * TILE, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(120,200,255,0.85)';
        ctx.font = '8px monospace';
        ctx.fillText(`${z.type}×${z.n}`, z.x * TILE - 10, z.y * TILE);
      }
      for (const n of this.ctx.world.npcSpawns || []) {
        const nx = n.x ?? 0, ny = n.y ?? 0;
        ctx.fillStyle = 'rgba(180,120,255,0.9)';
        ctx.beginPath(); ctx.arc(nx, ny, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '7px monospace';
        ctx.fillText('N' + (n.look ?? 0), nx - 4, ny + 2);
      }
      for (const z of this.ctx.world.npcPopZones || []) {
        ctx.strokeStyle = 'rgba(180,100,255,0.7)';
        ctx.strokeRect(z.x, z.y, z.w || 10 * TILE, z.h || 8 * TILE);
        ctx.fillStyle = 'rgba(180,100,255,0.85)';
        ctx.font = '8px monospace';
        ctx.fillText(`pop ${z.density || ''}`, z.x + 2, z.y + 10);
      }
      const parcelCols = {
        owned: 'rgba(80,180,80,0.55)',
        expandable: 'rgba(200,170,60,0.55)',
        nobuild: 'rgba(200,70,70,0.55)',
      };
      for (const p of this.ctx.world.farmParcels || []) {
        ctx.strokeStyle = parcelCols[p.kind] || 'rgba(120,200,100,0.6)';
        ctx.fillStyle = (parcelCols[p.kind] || 'rgba(120,200,100,0.6)').replace('0.55', '0.12').replace('0.6', '0.12');
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = parcelCols[p.kind] || '#8c8';
        ctx.font = '8px monospace';
        ctx.fillText(p.kind + (p.unlocked === false ? ' locked' : ''), p.x + 2, p.y + 10);
      }
      for (const z of this.ctx.world.editorZones || []) {
        if (z.kind === 'ambience') {
          ctx.strokeStyle = z.mode === 'water' ? 'rgba(80,160,220,0.7)' : z.mode === 'forest' ? 'rgba(80,180,100,0.7)' : 'rgba(200,160,80,0.7)';
          ctx.beginPath();
          ctx.arc(z.x, z.y, (z.r || 10) * TILE, 0, Math.PI * 2);
          ctx.stroke();
        } else if (z.w) {
          ctx.strokeStyle = 'rgba(220,100,100,0.7)';
          ctx.strokeRect(z.x, z.y, z.w, z.h);
          ctx.fillStyle = 'rgba(220,100,100,0.85)';
          ctx.font = '8px monospace';
          ctx.fillText(z.kind || 'zone', z.x + 2, z.y + 10);
        }
      }
      for (const [key, r] of Object.entries(this.ctx.world.homes || {})) {
        ctx.strokeStyle = 'rgba(120,220,140,0.75)';
        ctx.strokeRect(r.x0 * TILE, r.y0 * TILE, (r.x1 - r.x0) * TILE, (r.y1 - r.y0) * TILE);
        ctx.fillStyle = 'rgba(120,220,140,0.9)';
        ctx.font = '8px monospace';
        ctx.fillText(key, r.x0 * TILE + 2, r.y0 * TILE + 10);
      }
      const rectColors = {
        parkingRects: 'rgba(100,140,200,0.7)',
        plazaRects: 'rgba(200,180,100,0.7)',
        fieldRects: 'rgba(160,120,60,0.7)',
        plotRects: 'rgba(140,100,60,0.7)',
      };
      for (const [key, col] of Object.entries(rectColors)) {
        for (const r of this.ctx.world[key] || []) {
          ctx.strokeStyle = col;
          ctx.strokeRect(r.x0 * TILE, r.y0 * TILE, (r.x1 - r.x0) * TILE, (r.y1 - r.y0) * TILE);
          ctx.fillStyle = col;
          ctx.font = '8px monospace';
          ctx.fillText(r.id || r.role || key.replace('Rects', ''), r.x0 * TILE + 2, r.y0 * TILE + 10);
        }
      }
      for (const cw of this.ctx.world.crosswalks || []) {
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.strokeRect(cw.x * TILE - 8, cw.y * TILE - 8, 16, 16);
        ctx.fillStyle = '#fff';
        ctx.font = '7px monospace';
        ctx.fillText('X' + (cw.axis || ''), cw.x * TILE - 6, cw.y * TILE + 3);
      }
    }
    // traffic graph (do not rebuild — use existing)
    if (this.showRoutes || this.showMarkers) {
      const g = this.ctx.world.trafficGraph;
      if (g?.nodes?.length) {
        const byId = new Map(g.nodes.map((n) => [n.id, n]));
        const spawnSet = new Set((g.spawns || []).map((s) => s.nodeId));
        const despawnSet = new Set((g.despawns || []).map((d) => d.nodeId));
        ctx.lineWidth = 1.5;
        for (const e of g.edges || []) {
          const a = byId.get(e.from), b = byId.get(e.to);
          if (!a || !b) continue;
          ctx.strokeStyle = 'rgba(255,140,60,0.85)';
          ctx.beginPath();
          ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
          ctx.stroke();
          // arrow head
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const ax = b.x - Math.cos(ang) * 8, ay = b.y - Math.sin(ang) * 8;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(ax + Math.cos(ang + 2.5) * 6, ay + Math.sin(ang + 2.5) * 6);
          ctx.lineTo(ax + Math.cos(ang - 2.5) * 6, ay + Math.sin(ang - 2.5) * 6);
          ctx.closePath();
          ctx.fillStyle = 'rgba(255,140,60,0.9)';
          ctx.fill();
        }
        for (const n of g.nodes) {
          const isSpawn = spawnSet.has(n.id) || n.kind === 'spawn';
          const isDespawn = despawnSet.has(n.id) || n.kind === 'despawn';
          ctx.fillStyle = isSpawn ? 'rgba(60,220,100,0.95)' : isDespawn ? 'rgba(220,60,60,0.95)' : 'rgba(255,180,80,0.9)';
          ctx.beginPath(); ctx.arc(n.x, n.y, 5, 0, Math.PI * 2); ctx.fill();
          if (this.trafficConnectFrom?.id === n.id) {
            ctx.strokeStyle = '#fff';
            ctx.stroke();
          }
        }
      }
    }
    // selection boxes
    ctx.strokeStyle = '#f0c040';
    ctx.lineWidth = 1;
    for (const o of this.selection) {
      if (o.pts) {
        ctx.strokeStyle = '#fff060';
        ctx.beginPath();
        o.pts.forEach((p, i) => {
          const x = p[0] * TILE, y = p[1] * TILE;
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        if (o.closed) ctx.closePath();
        ctx.stroke();
        for (const p of o.pts) {
          ctx.fillStyle = '#fff060';
          ctx.fillRect(p[0] * TILE - 3, p[1] * TILE - 3, 6, 6);
        }
      } else if (o._editorKind === 'trafficGraphNode') {
        ctx.strokeStyle = '#fff060';
        ctx.beginPath(); ctx.arc(o.x, o.y, 8, 0, Math.PI * 2); ctx.stroke();
      } else if (o._editorKind === 'farmParcel' || o._editorKind === 'npcPopZone' || o._editorKind === 'specialZone') {
        ctx.strokeRect(o.x, o.y, o.w || 16, o.h || 16);
      } else if (o.type === 'building') ctx.strokeRect(o.x - 1, o.y - 1, o.spec.w + 2, o.spec.h + 2);
      else if (o.type === 'fence') ctx.strokeRect(o.x, o.y, TILE, TILE);
      else if (o._editorKind === 'displayCar') ctx.strokeRect(o.x - 12, o.y - 8, 24, 16);
      else if (o.x0 != null) ctx.strokeRect(o.x0 * TILE, o.y0 * TILE, (o.x1 - o.x0) * TILE, (o.y1 - o.y0) * TILE);
      else if (o._editorKind === 'crosswalk') ctx.strokeRect(o.x * TILE - 10, o.y * TILE - 10, 20, 20);
      else if (o.spec) ctx.strokeRect(o.x - o.spec.w / 2 - 1, o.y - o.spec.h / 2 - 1, o.spec.w + 2, o.spec.h + 2);
      else if (o.x != null) ctx.strokeRect(o.x - 6, o.y - 6, 12, 12);
      if (this.showYSortLabels && o.y != null) {
        ctx.fillStyle = '#ffe8a0';
        ctx.font = '8px monospace';
        ctx.fillText(`y${o.y | 0}`, o.x | 0, (o.y | 0) - 10);
      }
    }
    if (this.marquee) {
      const x = Math.min(this.marquee.x0, this.marquee.x1), y = Math.min(this.marquee.y0, this.marquee.y1);
      const w = Math.abs(this.marquee.x1 - this.marquee.x0), h = Math.abs(this.marquee.y1 - this.marquee.y0);
      ctx.strokeStyle = 'rgba(240,200,80,0.9)';
      ctx.strokeRect(x, y, w, h);
    }
    if (this.drag?.mode === 'rect') {
      const x0 = Math.min(this.drag.tx0, this.drag.tx1) * TILE, y0 = Math.min(this.drag.ty0, this.drag.ty1) * TILE;
      const x1 = (Math.max(this.drag.tx0, this.drag.tx1) + 1) * TILE, y1 = (Math.max(this.drag.ty0, this.drag.ty1) + 1) * TILE;
      ctx.strokeStyle = 'rgba(100,200,255,0.9)';
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }
    if (this.poly?.pts?.length) {
      ctx.strokeStyle = '#6cf';
      ctx.beginPath();
      this.poly.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.stroke();
      for (const p of this.poly.pts) {
        ctx.fillStyle = '#6cf';
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
    }
    // authored routes
    if (this.showRoutes || this.showMarkers) {
      const drawPoly = (pts, color, closed) => {
        if (!pts?.length) return;
        ctx.strokeStyle = color;
        ctx.beginPath();
        pts.forEach((p, i) => {
          const x = p[0] * TILE, y = p[1] * TILE;
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        if (closed && pts.length > 1) ctx.closePath();
        ctx.stroke();
      };
      for (const r of this.ctx.world.roads || []) drawPoly(r.pts, 'rgba(180,140,80,0.55)', false);
      for (const r of this.ctx.world.streets || []) drawPoly(r.pts, 'rgba(90,90,100,0.7)', false);
      for (const loop of this.ctx.world.trafficLoops || []) drawPoly(loop.pts, 'rgba(255,140,60,0.45)', loop.closed);
      for (const loop of this.ctx.world.walkLoops || []) drawPoly(loop.pts, 'rgba(160,100,255,0.65)', loop.closed);
      if (this.ctx.world.stream?.pts) drawPoly(this.ctx.world.stream.pts, 'rgba(60,140,220,0.7)', false);
      for (const wb of this.ctx.world.waterBodies || []) {
        if (wb.pts) drawPoly(wb.pts, 'rgba(40,120,200,0.65)', false);
        else if (wb.r) {
          ctx.strokeStyle = 'rgba(40,120,200,0.65)';
          ctx.beginPath();
          ctx.arc(wb.x * TILE, wb.y * TILE, wb.r * TILE, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    if (this.showLayers) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(view.x + 8, view.y + 8, 140, 42);
      ctx.fillStyle = '#ffe8a0';
      ctx.font = '9px monospace';
      ctx.fillText('LAYER ' + LAYER_LABELS[this.layerMode], view.x + 12, view.y + 22);
      ctx.fillStyle = '#8cf';
      ctx.fillText('ground / props / bld / canopy', view.x + 12, view.y + 36);
    }
    // brush preview
    if ((this.tool === 'paint' || this.tool === 'eraser') && this.hoverTile) {
      const r = Math.floor(this.brushSize / 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.strokeRect((this.hoverTile.tx - r) * TILE, (this.hoverTile.ty - r) * TILE, this.brushSize * TILE, this.brushSize * TILE);
    }
    // veg brush live preview dots
    if (this.tool === 'place' && this.selectedAsset?.kind === 'vegBrush' && this.hoverTile) {
      const dens = VEG_DENSITY[this.vegDensity] || VEG_DENSITY.medium;
      const m = this.worldMouse();
      const r = Math.max(dens.spacing * 0.5, (this.brushSize * TILE) * 0.9 * (16 / dens.spacing));
      const n = Math.max(3, Math.round(6 * dens.mult));
      ctx.fillStyle = 'rgba(120,220,100,0.55)';
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2;
        const rad = r * (0.3 + (i % 3) * 0.25);
        ctx.beginPath();
        ctx.arc(m.x + Math.cos(ang) * rad, m.y + Math.sin(ang) * rad, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(120,220,100,0.4)';
      ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

function distToSeg(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - x0) * dx + (py - y0) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

function loadPrefabs() {
  try { return JSON.parse(localStorage.getItem(PREFAB_KEY) || '[]'); } catch (_) { return []; }
}