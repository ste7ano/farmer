// Asset catalog for the Map Editor — derived from generated art libraries + shared registry.

import { GROUND, ZONE } from '../world/map.js';
import {
  discoverContent, VEG_DENSITY, FOREST_PRESETS, SPECIAL_ZONE_KINDS, ZONE_DEFS,
} from '../world/registry.js';

export function buildCatalog(art) {
  const cats = [];
  const discovered = discoverContent(art);

  cats.push({
    id: 'terrain', name: 'Terrain',
    items: [
      { id: 'g_grass', name: 'Grass', kind: 'terrain', ground: GROUND.GRASS, thumb: 'terrain' },
      { id: 'g_path', name: 'Dirt Path', kind: 'terrain', ground: GROUND.PATH, thumb: 'terrain' },
      { id: 'g_water', name: 'Water', kind: 'terrain', ground: GROUND.WATER, thumb: 'terrain' },
      { id: 'g_tilled', name: 'Tilled Soil', kind: 'terrain', ground: GROUND.TILLED, thumb: 'terrain' },
      { id: 'g_rows', name: 'Plowed Rows', kind: 'terrain', ground: GROUND.ROWS, thumb: 'terrain' },
      { id: 'g_pen', name: 'Pen Dirt', kind: 'terrain', ground: GROUND.PEN, thumb: 'terrain' },
      { id: 'g_road', name: 'Asphalt Road', kind: 'terrain', ground: GROUND.ROAD, thumb: 'terrain' },
      { id: 'g_walk', name: 'Sidewalk', kind: 'terrain', ground: GROUND.WALK, thumb: 'terrain' },
      { id: 'g_park', name: 'Parking', kind: 'terrain', ground: GROUND.PARK, thumb: 'terrain' },
      { id: 'g_plaza', name: 'Plaza', kind: 'terrain', ground: GROUND.PLAZA, thumb: 'terrain' },
    ],
  });

  const treeItems = discovered.trees.map((t) => ({
    ...t,
    search: `tree ${t.species} oak fir linden olive shrub sapling bush vegetation ${t.search || ''}`,
  }));
  cats.push({ id: 'trees', name: 'Vegetation / Trees', items: treeItems });

  const propSkip = new Set(['fenceH', 'fenceV', 'fenceCorner', 'fencePost', 'wallH', 'wallV', 'workbench', 'furnaceOff', 'furnaceLit',
    'depositL', 'depositM', 'depositS']);
  const propItems = [];
  for (const p of discovered.props) {
    if (propSkip.has(p.propKind)) continue;
    if (Array.isArray(p.spec) || (p.spec && Array.isArray(p.spec[0]))) continue;
    if (!p.spec?.canvas) continue;
    const gateish = p.propKind === 'gateH' || p.spec?.kind === 'gate';
    propItems.push({
      ...p,
      name: gateish ? `Gate #${(p.vi || 0) + 1}` : p.name,
      search: gateish
        ? `gate fence farm entrance prop ${p.propKind}`
        : `prop ${p.propKind} rock log stump reed flower barrel crate lamp bench sign planter well dealership ${p.search || ''}`,
    });
  }
  for (const d of discovered.deposits) {
    propItems.push({
      ...d,
      name: `Stone ${String(d.sizeKey || '').replace('deposit', '')} #${(d.vi || 0) + 1}`,
      search: 'deposit stone rock mine resource ' + (d.search || ''),
    });
  }
  cats.push({ id: 'props', name: 'Props / Resources', items: propItems });

  const bItems = discovered.buildings.map((b) => ({
    ...b,
    search: `building ${b.key} ${b.search || ''} farm town shop house barn cafe dealership`,
  }));
  cats.push({ id: 'buildings', name: 'Buildings', items: bItems });

  cats.push({
    id: 'fences', name: 'Fences / Gates',
    items: [
      { id: 'fence_wood_h', name: 'Wood Fence H', kind: 'fence', style: 'wood', orient: 'h', search: 'fence wood' },
      { id: 'fence_wood_v', name: 'Wood Fence V', kind: 'fence', style: 'wood', orient: 'v', search: 'fence wood' },
      { id: 'fence_stone_h', name: 'Stone Wall H', kind: 'fence', style: 'stone', orient: 'h', search: 'fence stone wall' },
      { id: 'fence_stone_v', name: 'Stone Wall V', kind: 'fence', style: 'stone', orient: 'v', search: 'fence stone wall' },
      ...(art.props?.gateH || []).map((spec, vi) => ({
        id: `gate_h_${vi}`,
        name: `Farm Gate #${vi + 1}`,
        kind: 'prop', propKind: 'gateH', vi, spec,
        search: 'gate fence farm entrance',
      })),
    ],
  });

  const forestItems = Object.entries(FOREST_PRESETS).map(([key, preset]) => ({
    id: `forest_${key}`,
    name: preset.name,
    kind: 'forestStamp',
    preset: key,
    density: preset.density,
    r: preset.r,
    search: `forest tree stamp vegetation ${preset.name} ${key}`,
  }));

  const vegDensityHint = Object.values(VEG_DENSITY).map((d) => d.label).join(' ');
  const specialZoneItems = SPECIAL_ZONE_KINDS.filter((z) => z.kind !== 'parcel' && z.kind !== 'npcPop').map((z) => ({
    id: `szone_${z.id}`,
    name: z.name,
    kind: 'specialZone',
    zoneKind: z.kind,
    zoneId: z.id,
    w: 10, h: 8,
    search: `zone special ${z.name} ${z.kind} ${z.id}`,
  }));

  cats.push({
    id: 'tools', name: 'Authoring Tools',
    items: [
      { id: 'tool_path', name: 'Path Polyline', kind: 'pathTool', search: 'path road trail dirt' },
      { id: 'tool_road', name: 'Town Road Polyline', kind: 'roadTool', search: 'road asphalt street paved curb sidewalk style' },
      { id: 'tool_road_style', name: 'Road Style Settings', kind: 'roadStyle', search: 'road width sidewalk curb markings style' },
      { id: 'tool_stream', name: 'Stream Polyline', kind: 'streamTool', waterKind: 'stream', search: 'water stream river brook' },
      { id: 'tool_river', name: 'River Polyline', kind: 'streamTool', waterKind: 'river', w: 3.2, search: 'water river wide' },
      { id: 'tool_traffic', name: 'Traffic Loop', kind: 'trafficTool', search: 'traffic car route loop' },
      { id: 'tool_traffic_node', name: 'Traffic Node', kind: 'trafficNode', search: 'traffic node waypoint graph lane' },
      { id: 'tool_traffic_connect', name: 'Connect Traffic', kind: 'trafficConnect', search: 'traffic connect edge lane graph' },
      { id: 'tool_traffic_spawn', name: 'Traffic Spawn', kind: 'trafficMarker', marker: 'spawn', search: 'traffic spawn marker' },
      { id: 'tool_traffic_despawn', name: 'Traffic Despawn', kind: 'trafficMarker', marker: 'despawn', search: 'traffic despawn marker' },
      { id: 'tool_walk', name: 'NPC Walk Loop', kind: 'walkTool', search: 'npc walk sidewalk pedestrian loop' },
      { id: 'tool_pond', name: 'Pond Stamp', kind: 'pondStamp', waterKind: 'pond', r: 8, search: 'water pond lake body' },
      { id: 'tool_pond_lg', name: 'Large Pond', kind: 'pondStamp', waterKind: 'pond', r: 14, search: 'water pond lake' },
      { id: 'tool_lake', name: 'Lake Stamp', kind: 'pondStamp', waterKind: 'lake', r: 22, search: 'water lake pond body' },
      { id: 'tool_pen', name: 'Farm Pen Stamp', kind: 'penStamp', w: 10, h: 8, search: 'pen fence farm pasture animal yard boundary' },
      { id: 'tool_parking', name: 'Parking Lot', kind: 'worldRect', listKey: 'parkingRects', w: 10, h: 8, role: 'parking', search: 'parking lot dealership stalls asphalt' },
      { id: 'tool_parking_dealer', name: 'Dealership Lot', kind: 'worldRect', listKey: 'parkingRects', w: 10, h: 12, id: 'dealership', role: 'dealership', search: 'parking dealership lot vehicle delivery' },
      { id: 'tool_plaza', name: 'Plaza', kind: 'worldRect', listKey: 'plazaRects', w: 12, h: 10, search: 'plaza town square' },
      { id: 'tool_field', name: 'Crop Field', kind: 'worldRect', listKey: 'fieldRects', w: 14, h: 12, search: 'field farmland crop rows plowed' },
      { id: 'tool_plot', name: 'Garden Plot', kind: 'worldRect', listKey: 'plotRects', w: 8, h: 6, search: 'plot garden farm tilled' },
      { id: 'tool_crosswalk', name: 'Crosswalk', kind: 'crosswalk', search: 'crosswalk crossing road marking sidewalk' },
      { id: 'tool_interior_create', name: 'Create Interior', kind: 'interiorTool', action: 'create', search: 'interior room building enter door' },
      { id: 'tool_interior_link', name: 'Link Interior', kind: 'interiorTool', action: 'link', search: 'interior link building enter existing' },
      { id: 'tool_interior_edit', name: 'Edit Interior', kind: 'interiorTool', action: 'edit', search: 'interior edit mode room' },
      { id: 'tool_interior_door', name: 'Place Door Marker', kind: 'interiorTool', action: 'doorMarker', search: 'interior door marker exit entry interact' },
      { id: 'veg_meadow', name: 'Meadow Brush', kind: 'vegBrush', mode: 'meadow', search: `vegetation meadow grass flower density ${vegDensityHint}` },
      { id: 'veg_under', name: 'Understory Brush', kind: 'vegBrush', mode: 'understory', search: `vegetation forest understory density ${vegDensityHint}` },
      { id: 'veg_flower', name: 'Wildflower Brush', kind: 'vegBrush', mode: 'flowers', search: `vegetation flower wildflower density ${vegDensityHint}` },
      { id: 'veg_shore', name: 'Pond Edge Brush', kind: 'vegBrush', mode: 'shore', search: `vegetation shore reed water density ${vegDensityHint}` },
      { id: 'veg_roadedge', name: 'Road Edge Brush', kind: 'vegBrush', mode: 'roadedge', search: `vegetation road edge density ${vegDensityHint}` },
      ...forestItems,
    ],
  });

  const zoneItems = ZONE_DEFS.map((z) => ({
    id: `zone_${z.id}`,
    name: z.name,
    kind: 'zonePaint',
    zone: z.zone,
    search: z.search || `zone ${z.name}`,
  }));

  cats.push({
    id: 'gameplay', name: 'Gameplay / Spawns',
    items: [
      { id: 'spawn_player', name: 'Player Spawn', kind: 'marker', marker: 'playerSpawn', search: 'spawn player' },
      { id: 'spawn_vehicle', name: 'Vehicle Delivery', kind: 'marker', marker: 'vehicleDelivery', search: 'spawn vehicle dealership delivery parking' },
      { id: 'spawn_npc', name: 'NPC Spawn', kind: 'npcSpawn', look: 0, loop: 0, search: 'npc spawn villager pedestrian town routine dialogue' },
      { id: 'npc_pop_zone', name: 'NPC Pop Zone', kind: 'npcPopZone', density: 'medium', activeStart: 8, activeEnd: 21, w: 12, h: 10, search: 'npc population zone density town village' },
      { id: 'spawn_pig', name: 'Pig Spawn Zone', kind: 'animalZone', species: 'pig', variants: ['pig', 'pigSpot', 'pigDark'], n: 3, r: 7, search: 'pig animal spawn' },
      { id: 'spawn_sheep', name: 'Sheep Spawn Zone', kind: 'animalZone', species: 'sheep', variants: ['sheep'], n: 3, r: 7, search: 'sheep animal spawn' },
      { id: 'spawn_cow', name: 'Cow Spawn Zone', kind: 'animalZone', species: 'cowB', variants: ['cowB', 'cowK'], n: 2, r: 8, search: 'cow animal spawn' },
      { id: 'spawn_chicken', name: 'Chicken Spawn Zone', kind: 'animalZone', species: 'chicken', variants: ['chicken'], n: 3, r: 5, search: 'chicken animal spawn' },
      { id: 'home_pig', name: 'Pig Pen Bounds', kind: 'homeRect', homeKey: 'pigPen', w: 12, h: 10, search: 'farm pen home pig boundary animal' },
      { id: 'home_sheep', name: 'Sheep Pasture Bounds', kind: 'homeRect', homeKey: 'sheepPasture', w: 24, h: 22, search: 'farm pasture home sheep boundary' },
      { id: 'home_cow', name: 'Cow Pasture Bounds', kind: 'homeRect', homeKey: 'cowPasture', w: 26, h: 22, search: 'farm pasture home cow boundary' },
      { id: 'home_coop', name: 'Coop Yard Bounds', kind: 'homeRect', homeKey: 'coopYard', w: 12, h: 10, search: 'farm coop chicken home boundary' },
      { id: 'parcel_owned', name: 'Owned Farm Parcel', kind: 'farmParcel', parcelKind: 'owned', w: 16, h: 14, search: 'farm parcel owned tillable unlock' },
      { id: 'parcel_expand', name: 'Expandable Parcel', kind: 'farmParcel', parcelKind: 'expandable', w: 14, h: 12, search: 'farm parcel expandable unlock cost' },
      { id: 'parcel_nobuild', name: 'No-Build Parcel', kind: 'farmParcel', parcelKind: 'nobuild', w: 12, h: 10, search: 'farm parcel nobuild restricted' },
      { id: 'car_compact', name: 'Display Compact', kind: 'displayCar', model: 'compact', color: 0, search: 'car vehicle display dealership parking' },
      { id: 'car_sedan', name: 'Display Sedan', kind: 'displayCar', model: 'sedan', color: 0, search: 'car vehicle display dealership parking' },
      { id: 'car_pickup', name: 'Display Pickup', kind: 'displayCar', model: 'pickup', color: 0, search: 'car vehicle display dealership parking' },
      ...zoneItems,
      { id: 'farmland_brush', name: 'Tillable Farmland', kind: 'farmlandBrush', search: 'farmland tillable farm grass zone owned land boundary' },
      ...specialZoneItems,
      { id: 'amb_water', name: 'Water Ambience', kind: 'ambienceZone', mode: 'water', r: 12, search: 'ambience audio water zone' },
      { id: 'amb_forest', name: 'Forest Ambience', kind: 'ambienceZone', mode: 'forest', r: 14, search: 'ambience audio forest zone' },
      { id: 'amb_town', name: 'Town Ambience', kind: 'ambienceZone', mode: 'town', r: 16, search: 'ambience audio town zone' },
    ],
  });

  cats.push({
    id: 'prefabs', name: 'Prefabs',
    items: [
      { id: 'prefab_place', name: 'Place Prefab…', kind: 'prefabTool', action: 'place', search: 'prefab paste cluster category' },
      { id: 'prefab_save', name: 'Save Prefab…', kind: 'prefabTool', action: 'save', search: 'prefab save category tags thumb' },
    ],
  });

  return cats;
}

export function filterCatalog(cats, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return cats;
  return cats.map((c) => ({
    ...c,
    items: c.items.filter((it) =>
      (it.name || '').toLowerCase().includes(q) ||
      (it.search || '').toLowerCase().includes(q) ||
      (it.id || '').toLowerCase().includes(q) ||
      (it.category || '').toLowerCase().includes(q) ||
      ((it.tags || []).join(' ').toLowerCase().includes(q))),
  })).filter((c) => c.items.length);
}

const TOOL_THUMB_KINDS = new Set([
  'marker', 'animalZone', 'forestStamp', 'pathTool', 'roadTool', 'trafficTool',
  'streamTool', 'walkTool', 'pondStamp', 'vegBrush', 'npcSpawn', 'penStamp',
  'ambienceZone', 'homeRect', 'worldRect', 'crosswalk', 'farmlandBrush',
  'trafficNode', 'trafficConnect', 'trafficMarker', 'interiorTool', 'farmParcel',
  'npcPopZone', 'specialZone', 'roadStyle', 'prefabTool',
]);

export function makeThumb(item, size = 48) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#2a3824';
  g.fillRect(0, 0, size, size);
  if (item.thumbData) {
    // async-loaded dataURL thumbs skipped at make time; drawn when cached
  }
  if (item.spec?.canvas) {
    const s = item.spec.canvas;
    const sc = Math.min((size - 4) / s.width, (size - 4) / s.height);
    const w = s.width * sc, h = s.height * sc;
    g.drawImage(s, (size - w) / 2, (size - h) / 2, w, h);
  } else if (item.kind === 'terrain') {
    const colors = {
      [GROUND.GRASS]: '#5a8a3e', [GROUND.PATH]: '#c2a06a', [GROUND.WATER]: '#4a8ab8',
      [GROUND.TILLED]: '#6b4a2e', [GROUND.ROWS]: '#5a3c24', [GROUND.PEN]: '#8a6a48',
      [GROUND.ROAD]: '#4a4a4e', [GROUND.WALK]: '#8a8680', [GROUND.PARK]: '#5a5a5e', [GROUND.PLAZA]: '#9a8a70',
    };
    g.fillStyle = colors[item.ground] || '#888';
    g.fillRect(4, 4, size - 8, size - 8);
  } else if (item.kind === 'fence') {
    g.fillStyle = item.style === 'stone' ? '#7a7a72' : '#8a6238';
    if (item.orient === 'h') g.fillRect(6, size / 2 - 3, size - 12, 6);
    else g.fillRect(size / 2 - 3, 6, 6, size - 12);
  } else if (item.kind === 'displayCar') {
    g.fillStyle = '#5a6a8a';
    g.fillRect(8, size / 2 - 6, size - 16, 12);
    g.fillStyle = '#c8d0e0';
    g.fillRect(12, size / 2 - 10, size - 24, 6);
  } else if (item.kind === 'farmParcel') {
    const cols = { owned: '#6a9a4a', expandable: '#c8a84a', nobuild: '#c06060' };
    g.fillStyle = cols[item.parcelKind] || '#e8c84a';
    g.fillRect(6, 6, size - 12, size - 12);
  } else if (TOOL_THUMB_KINDS.has(item.kind)) {
    g.fillStyle = item.kind === 'farmlandBrush' ? '#6a9a4a'
      : item.kind === 'trafficNode' || item.kind === 'trafficConnect' || item.kind === 'trafficMarker' ? '#e89040'
      : item.kind === 'interiorTool' ? '#80c0e0'
      : item.kind === 'npcPopZone' ? '#b080e0'
      : '#e8c84a';
    g.beginPath();
    g.arc(size / 2, size / 2, size * 0.28, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#222';
    g.font = '9px monospace';
    g.textAlign = 'center';
    const label = item.kind === 'marker' ? (item.marker === 'vehicleDelivery' ? 'V' : 'P')
      : item.kind === 'forestStamp' ? 'F'
      : item.kind === 'pathTool' ? 'Pa'
      : item.kind === 'roadTool' || item.kind === 'roadStyle' ? 'Rd'
      : item.kind === 'streamTool' ? '~'
      : item.kind === 'trafficTool' ? 'Tr'
      : item.kind === 'trafficNode' ? 'Tn'
      : item.kind === 'trafficConnect' ? 'Tc'
      : item.kind === 'trafficMarker' ? (item.marker === 'spawn' ? 'Ts' : 'Td')
      : item.kind === 'walkTool' ? 'Wk'
      : item.kind === 'pondStamp' ? (item.waterKind === 'lake' ? 'Lk' : 'Po')
      : item.kind === 'penStamp' ? 'Pn'
      : item.kind === 'npcSpawn' ? 'N'
      : item.kind === 'npcPopZone' ? 'Np'
      : item.kind === 'ambienceZone' ? 'A'
      : item.kind === 'homeRect' ? 'H'
      : item.kind === 'farmlandBrush' ? 'Fm'
      : item.kind === 'farmParcel' ? 'Fp'
      : item.kind === 'interiorTool' ? 'In'
      : item.kind === 'specialZone' ? 'Sz'
      : item.kind === 'prefabTool' ? 'Pf'
      : item.kind === 'worldRect' ? (item.role === 'dealership' ? 'DL' : item.listKey === 'fieldRects' ? 'Fd' : item.listKey === 'plazaRects' ? 'Pz' : 'Pk')
      : item.kind === 'crosswalk' ? 'X'
      : item.kind === 'vegBrush' ? '*'
      : (item.species || '?')[0].toUpperCase();
    g.fillText(label, size / 2, size / 2 + 3);
  } else if (item.kind === 'zonePaint') {
    g.fillStyle = 'rgba(80,140,200,0.55)';
    g.fillRect(4, 4, size - 8, size - 8);
  }
  return c;
}

export { VEG_DENSITY, FOREST_PRESETS, SPECIAL_ZONE_KINDS, ZONE_DEFS };
