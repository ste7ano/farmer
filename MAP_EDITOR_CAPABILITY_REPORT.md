# Map Editor — Capability Report

Definitive reference of what exists in code right now. No proposed features.

Inspected: editor.js, catalog.js, document.js, registry.js, stamp/traffic/interiors/parcels, art libs, main.js.

**Tags:** Doc v2 · 176×120 · Authored load path · buildWorld = seed only

## At a glance

| Stat | Value |
|------|--------|
| Map size | 176×120 tiles |
| Trees | 8 spp · 69 vars |
| Props | 34 kinds |
| Buildings | 18 types |
| Forest presets | 5 |
| Veg densities | 5 |
| Animals | 4 spp · 7 art |
| Vehicles | 3 × 3 colors |

**How to use this:** Use this to plan the large official map. Sections below match the questionnaire. Limitations are listed honestly at the end — do not assume unimplemented fields work at runtime.

---

## 1. General map editor

### Lifecycle

Title → Map Editor (`enterEditor`). Exit toolbar button → silent save if dirty → title. Esc does not exit the editor (cancels poly / interior / connect / selection).

| Action | Behavior |
|--------|----------|
| Save / Ctrl+S | Writes official `aldervale.world.official` + rotates backups; requires player spawn; New Map forced to Save As |
| Save As | Named key `official.<slug>` + maps index; does NOT become active until Load |
| Load | Index 0 = official; others = named; Load writes into official storage |
| New | Blank meadow, spawn 40,40, name New Map |
| Reset Map | clearWorldDocument + buildWorld seed + save official (no backup) |
| Autosave | Every 45s if dirty → silent Save (official + draft key) |
| Draft recovery | On enter: banner Restore / Discard / Later from `aldervale.world.draft` |
| Backups | 3 slots backup.0..2; toolbar Backup = restore only |

### Stored world data (document fields)

version, meta (name/seed/mapW/mapH/tile/playerSpawn/savedAt), roads, streets, water, parking/plaza/crosswalks, trafficLoops + trafficGraph, walkLoops, pens/homes, fields/plots, farmParcels, wildSpawns, npcSpawns, npcPopZones, displayCars, interiors, buildings, trees, props, fences, RLE ground/zone/solid/tileMask, float fields pathF/waterF/rutF/floorF/asphF, markers, editorZones, waterBodies.

Size: MAP_W×MAP_H = **176×120**. Size-mismatched saves auto-rebuild seed. Large-map: chunked ground bake (28×28 tiles), spatial grid for objects. Designed for this compact map; denser/larger maps work but editor pick for overlays is still partly linear.

---

## 2. Camera & navigation

- WASD/arrows pan · Shift = faster · Space/MMB drag pan · Wheel zoom (not over panels)
- Zoom range: fit-whole-map (~0.12+) → 8× · steps 0.1 / 0.25 / 0.5 by range
- Buttons: → Farm · → Town · Fit (full map). Enter editor starts at zoom 2.
- No minimap. No coordinate goto prompt. Locate on missing ghosts centers camera.

---

## 3. Terrain tools

### Paintable grounds (catalog)

Grass, Path, Water, Tilled, Pen, Rows, Road, Walk, Park, Plaza. (No Watered brush — WATERED exists in data.)

### Tools

Paint / Eraser circular brush (sizes 1,3,5,9,15 · [ ]) · Rect fill · Flood fill (≤8000) · Zone paint (meadow/farm/village/forest/pasture/pen/field/town) · Farmland brush (tilled cluster).

### Auto-tiling

Bitmask families: grass, path, water, soil (tilled/watered/rows), road (road/walk), forest (zone hint only). Soft edge/corner blend (recently quieted — no hard sticker contours). PEN/PARK/PLAZA fall back to grass family.

Works on existing content; reclassify + tileMask refresh after organic stamps.

---

## 4–6. Paths, roads, water

### Paths (dirt)

Polyline Path tool → `roads[]` + stampRoadPolyline into pathF/ruts. Organic width/wear from seed; editor path stamp is simpler (w≈1.2). Edit: select polyline, drag vertices. Eraser/path brush for freehand. No separate gravel type — dirt path field only.

### Roads (asphalt / town)

Road polyline tool. Settings (empty selection / Road Style): width, sidewalk, curb, markings. Auto: stampStreetIntersections (junction pads + crosswalks). Markings painted in chunk bake (center dashes, edge/curb, stop lines, crosswalk bars, parking stall lines).

No dirt-vs-gravel-vs-asphalt picker beyond path vs street. No manual lane-count field — visual lanes via markings + traffic graph. T/cross/dead-end = geometric result of polylines + auto junction.

### Water

Pond / Large Pond / Lake stamps · Stream / River polylines (width toggle) · water brush via terrain paint · Shore reeds toggle · stampShoreReeds soft fringe + reed props. Assets: reeds×4, lilypad×4, shore rocks. Edit existing: re-stamp / brush; waterBodies list stored. Soft shore blend (no hard outline).

---

## 7–9. Vegetation, forest, brushes

### Trees (8 species · 69 variants)

oak(12), oakBig(9), linden(9), olive(9), fir(9), sapling(6), shrub(9), bushY(6). shrub/bushY non-choppable.

### Veg brushes

Meadow · Understory · Wildflower · Pond Edge · Road Edge. Density: sparse/light/medium/dense/veryDense. Overrides: spacing, cluster, understory ratio, mix (all/grass/flowers/rocks/under/shore). Live density preview dots.

### Forest presets (5)

| Preset | Composition |
|--------|-------------|
| dense_deciduous | oak/maple→linden/birch→olive + understory/saplings/logs/rocks |
| light_woodland | lighter density, mixed canopy |
| mixed | oak/pine→fir/maple/birch mix |
| conifer | pine→fir / fir / oak weighted |
| forest_edge | higher understory & saplings, falloff |

Auto places mature→edge trees, understory props, saplings, logs, rocks; paints FOREST zone; edgeFalloff. After stamp, objects are individually editable. Remaps maple/birch/pine names to real art keys.

---

## 10–13. Props, resources, farm, fences

### Prop categories (actual keys)

Rocks: rockS/M/L, rockWarm · Wood: stump, log, woodpile · Nature: mushroom, reeds, lilypad, wildgrass, flowerbed · Farm: trough, well, barrel, crate, beebox · Town: lamp, bench, planter, sign, dealersign · Craft: workbench, furnaceOff/Lit · Deposits: depositS/M/L (3 damage stages) · Fences: fenceH/V/Post/Corner, gateH, wallH/V/Corner.

### Resources

Chop trees (hp) · Mine deposits & mineable rocks · Gather wildgrass→fiber, log→wood when gather flag set. Editor sets gather on wildgrass/log placement; no respawn property UI — progression is placement design.

### Farm objects

farmhouse, barn, coop, shed · pens/pastures/yards via Pen Stamp · plots/fields world rects · well/trough/crate/barrel · fences/gates.

### Fences

Place wood/stone H/V + gate individually, or Farm Pen Stamp (auto perimeter + gate gap). Styles wood | stone. Orient flip with R. Collision from definitions. No freehand polyline fence tool — large pastures = pen stamp or stamp many segments.

---

## 14–17. Buildings, properties, interiors, doors

### Buildings (18 placeable keys)

Farm: farmhouse, barn, coop, shed · Houses: house0–3 · Shops: shop, seedshop, grocery, cafe · Town: clinic, townhall, garage, dealership, apt0, apt1.

### Building properties (implemented)

name · interact cycle (sleep/shop/dealer/coop/barn/flavor/enter) · shopId cycle (general/farm_supply/grocery) · interiorId · entryMarker · ownerNpcId · facing 0–3 · Link Int / Open Int. No separate inventory table editor — shopId selects code stock tables.

### Interiors

Separate interior docs in world.interiors. Create/Link/Edit tools. Default 22×16 wood floor + wall ring + entry/exit/bed. Place props/furniture; paint floor; Shift+erase walls; Place Door Marker (door/interact/entry). Sync on Exit Int / save. Interior NPC spawns stored but not spawned in gameplay currently.

### Doors workflow

1) Place/select building → Link/Create Interior → 2) Open Int, place/edit exit door destMap/destMarker → 3) Exterior return marker auto from link → 4) Play: F on enter zone → interior entry spawn → F on exit → exterior marker. Supports exterior↔interior; interior→interior via destMap id if interior exists. Validator catches missing dests.

---

## 18–20. Town, NPCs, population

Town can be built entirely in editor: streets+sidewalks+markings, buildings/shops, parking/plaza/crosswalks, lamps/benches/planters/signs, walk loops, NPC spawns, traffic graph, display cars, ambience zones, vehicle delivery marker.

### NPC spawn fields

npcId, name, look (0–10), loop index, homeHour/outHour, home, workplace, dialogue, shopRole, routine[], x/y. Routine editor: Add step (hour + place cycle home/shop/cafe/town), Edit last, Pop last, Clear. Runtime: schedule drives inside vs walk; pause near shop/cafe/workplace buildings. dialogue/shopRole not wired to UI.

### NPC pop zones

Area rect · density low/medium/high · activeStart/End · loop · spawns ambient walkers at TownSystem init.

---

## 21–25. Animals, traffic, vehicles, dealership, shops

### Animals

Species: chicken, sheep, cowB, pig (+ art cowK, pigSpot, pigDark). Catalog zones set variants/n/r. Place zone → wildSpawns. Panel: n+, r+. Individual animal place = not a catalog item (zones only).

### Traffic

Nodes (place/move/delete) · Connect (pair + opposite lane) · Spawn/Despawn markers · Edge select: speed±, opposite, disconnect · Auto-connect nearby · Visual graph overlay · Cars follow graph routes (fallback loops). Spawn rate/despawn not simulated — cars loop routes.

### Vehicles

Models: compact, sedan, pickup × 3 colors. Display cars (parked scenery). Traffic cars from TownSystem. Player buy at dealer; delivery to vehicleDelivery marker / dealership parking rect.

### Dealership

Place dealership building (interact dealer) + Dealership Lot parking rect (or Make dealership lot) + optional dealersign + display cars + vehicleDelivery marker. Movable anywhere if those pieces exist. Vehicle catalog is code (VEHICLES), not map data.

### Shops

Building interact=shop + shopId → opens shop UI with stock from shopStockFor(id). Types: general, farm_supply, grocery. Owner NPC id is metadata only today.

---

## 26–30. Parcels, zones, ambience, weather

### Farm parcels

Place owned / expandable / (kind cycle also nobuild, restricted). Props: unlock, cost, unlockFlag. Gameplay: canFarmAt respects parcels + ZONE.FARM; F near expandable unlocks for money. Default seed parcels if missing. canBuildAt exists but unused.

### Zones that actually affect gameplay

| Type | Effect |
|------|--------|
| ZONE paint farm/forest/town/… | Ground rules, ambience context, tilling fallback |
| owned / expandable parcels | Farm permissions + unlock |
| nobuild / restricted | Block till; restricted toast |
| fishing | Catch fish near water (F) |
| habitat | Toast + calmer wild animals while player inside |
| forest / town special or ambience mode | Ambience mix |
| ambience (r, gain, mode) | Gain multiply; mode water/forest/town |
| weather zone | Runtime setLocal if kind=weather — NOT in catalog |
| npc_pop | Ambient pedestrians |

Time preview: Day/Night/Morning/Evening. Weather preview: Clear/Rain/Fog (editor lock only).

Runtime supports `editorZones` with kind=weather → weather.setLocal, but there is no Weather Zone catalog item — regional weather must be hand-authored in data or added later. Ambience zones (water/forest/town) are placeable.

---

## 31–36. Spawns, prefabs, copy, placement, selection, layers

- Player spawn + vehicle delivery markers. One logical spawn (marker or meta). Playtest spawns at click.
- Prefabs: select → save (name/category/tags/thumb) → gallery place; Shift rename, Alt delete. Places as independent objects. No built-in prefab pack (user library only). Rotate/flip per object type after place.
- Copy/paste: trees/props/fences. Duplicate: buildings/trees/props. Multi-select + marquee (grid objects). Group move.
- Snap: free / tile / half. Rand variant toggle. H flip · R rotate (type-dependent).
- Layers: OFF / tint / isolate ground|props|buildings|canopies. Y-sort labels toggle. Collision overlay (C).

---

## 37–43. Collision, preview, playtest, undo, validation, missing assets

- Collisions: view toggle. Collision from object defs / solid tiles — no freeform collision paint tool.
- Playtest: captures+saves live world, exits editor, plays from click; Esc returns to editor cam. Full play systems run.
- Undo/redo: History 80. Covers most paint/place/delete/move/polylines/veg/forest. Property tweaks/flip often not undoable.

### Validate checks

Player spawn · farmhouse/dealer/traffic/walk warnings · OOB/missing art trees/buildings/props · shop without shopId · loop length · NPC loop index · traffic graph (bad refs, spawn/despawn, dead-ends, disconnected) · interiors (door dests, return paths, duplicate markers) · parcels ids/size.

Missing defs: ghost objects (pink MISSING), validate errors, Locate/Replace/Delete — raw entry kept until deleted.

---

## 44–46. Performance, registration, shortcuts

Chunks 28×28 lazy bake · spatial grid object queries · traffic overlay linear · pickObject grid-first then linear overlays. Measured earlier ~5–8ms for 200 picks on official density. Map 176×120 is the design target.

New trees/props/buildings: add to art generators → discoverContent auto-lists most. Manual catalog still needed for tools, fences, terrain, zones, animal zones, deposits skip list exceptions.

### Shortcuts

WASD/arrows pan · Shift fast/multi · Space/MMB pan · Wheel zoom · Ctrl+S save · Ctrl+Z/Y undo/redo · Del delete · Ctrl+D duplicate · Ctrl+C/V copy/paste · Enter finish poly · Esc cancel · 1–4 tools · [ ] brush · G grid · C collisions · L layers · H flip · R rotate

---

## 47. Current official map honesty

**Authored path:** Normal New Game loads localStorage world document via instantiateWorld. Does NOT call buildWorld if a matching-size save exists.

buildWorld remains seed for first-run, size mismatch, load failure, and Reset Map only. Defaults still code-seeded if missing: farmhouse interior link, default farm parcels. Shop stock tables, vehicle defs, animal shop defs remain in game data — not map-authored. Traffic cars / town NPCs constructed at runtime from authored loops/spawns/graph.

---

## 48. Exact asset inventory

| Category | Count / keys |
|----------|--------------|
| Trees | 8 species · 69 variants |
| Props (top-level keys) | 34 (incl. deposits, fences, town, farm) |
| Flat prop variants (approx) | 85+ arrays; corners nested |
| Deposits | 11 variants × 3 stages |
| Buildings placeable | 18 keys (farm 4 + houses 4 + shop + town 9) |
| Forest presets | 5 |
| Veg densities | 5 |
| GROUND types | 11 values (10 painted) |
| ZONE_DEFS | 8 |
| Special zone kinds | 7 placeable (+ ambience; weather runtime-only) |
| Animals | 4 data · 7 sprites |
| Vehicles | 3 models |
| NPC looks | 11 (look 0–10) |

---

## 49. Recommended heavy use for a large official map

- **Forests:** forest presets + manual thin/prune + understory brush + edge falloff
- **Countryside:** dirt path polylines + meadow/flower brushes + rock/log props + stream/pond
- **Farm:** buildings + pen stamps + parcels + tilled plots + player spawn
- **Town:** road polylines (W/SW/curb/marks) + intersections + buildings/shops + street furniture + walk loops + NPCs + traffic graph
- **Detail:** prefabs for yard clusters / street corners; copy-paste tree/prop clusters
- **Progression:** parcels expandable, mineable rocks/deposits placement, animal zones, fishing zones
- **Life:** important NPC routines + pop zones + ambience zones (farm/forest/water/town)
- **Always:** Validate, Fit zoom reviews, Playtest From Here, Save + Backup restore drill

---

## 50. CURRENT MAP EDITOR LIMITATIONS

These are real gaps — not TODOs disguised as features.

- Map size fixed at 176×120 in code — not resizable in editor UI
- Traffic spawn/despawn/rate authored but cars just loop routes
- NPC dialogue/shopRole/interior NPC spawns not fully gameplay-wired
- Shop inventories = code tables keyed by shopId, not map-edited stock lists
- Vehicle catalog hardcoded; dealership sells all VEHICLES
- canBuildAt unused; restricted = soft toast, not hard wall
- Copy/paste limited (no buildings/zones); many property edits lack undo
- Pond/pen/marker placements often not in undo history
- No gravel-as-distinct surface; path vs asphalt only
- Fence mass-draw = pen stamp or many clicks — no fence polyline
- Autosave writes official map (use Save As for experiments)
- Habitat calms animals only while the player stands in the zone
- No weather-region catalog tool (runtime supports kind=weather if hand-authored)
- No minimap; overlay pick still linear for zones/routes
- Forest preset names maple/birch/pine remap to linden/olive/fir art

---

Source: live codebase inspection · Alder Vale · Map Editor capability report
