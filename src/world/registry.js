// Shared content registry — runtime + editor discover definitions from one place.

import { ZONE, GROUND } from './map.js';

/** Gameplay zone definitions that actually affect behavior. */
export const ZONE_DEFS = [
  { id: 'meadow', zone: ZONE.MEADOW, name: 'Meadow', gameplay: 'ambience', search: 'zone meadow' },
  { id: 'farm', zone: ZONE.FARM, name: 'Owned Farmland', gameplay: 'tillable', search: 'zone farm owned tillable' },
  { id: 'village', zone: ZONE.VILLAGE, name: 'Village', gameplay: 'npc_pop', search: 'zone village' },
  { id: 'forest', zone: ZONE.FOREST, name: 'Forest', gameplay: 'ambience_forest', search: 'zone forest' },
  { id: 'pasture', zone: ZONE.PASTURE, name: 'Pasture', gameplay: 'animal_habitat', search: 'zone pasture habitat' },
  { id: 'pen', zone: ZONE.PEN, name: 'Animal Pen', gameplay: 'animal_habitat', search: 'zone pen' },
  { id: 'field', zone: ZONE.FIELD, name: 'Crop Field', gameplay: 'field', search: 'zone field crop' },
  { id: 'town', zone: ZONE.TOWN, name: 'Town', gameplay: 'npc_pop', search: 'zone town' },
];

/** Extra authored zone overlays (not tile-zone enum) stored in editorZones / farmParcels. */
export const SPECIAL_ZONE_KINDS = [
  { id: 'owned', name: 'Player Owned Parcel', kind: 'parcel', owned: true, searchable: true },
  { id: 'expandable', name: 'Expandable Parcel', kind: 'parcel', expandable: true },
  { id: 'nobuild', name: 'No-Build Area', kind: 'nobuild' },
  { id: 'restricted', name: 'Restricted Access', kind: 'restricted' },
  { id: 'fishing', name: 'Fishing Area', kind: 'fishing' },
  { id: 'npc_pop', name: 'NPC Population', kind: 'npcPop' },
  { id: 'habitat', name: 'Animal Habitat', kind: 'habitat' },
];

export const VEG_DENSITY = {
  sparse: { mult: 0.35, spacing: 28, cluster: 1, understory: 0.15, label: 'Sparse' },
  light: { mult: 0.55, spacing: 22, cluster: 1, understory: 0.25, label: 'Light' },
  medium: { mult: 1.0, spacing: 16, cluster: 2, understory: 0.4, label: 'Medium' },
  dense: { mult: 1.55, spacing: 12, cluster: 3, understory: 0.55, label: 'Dense' },
  veryDense: { mult: 2.2, spacing: 9, cluster: 4, understory: 0.7, label: 'Very dense' },
};

export const FOREST_PRESETS = {
  dense_deciduous: {
    name: 'Dense deciduous', density: 1.4, r: 14,
    trees: ['oak', 'maple', 'birch'], treeW: [0.45, 0.35, 0.2],
    scale: [0.85, 1.25], understory: 0.55, sapling: 0.25, logs: 0.12, rocks: 0.1, edgeFalloff: 0.65,
  },
  light_woodland: {
    name: 'Light woodland', density: 0.65, r: 12,
    trees: ['birch', 'oak', 'pine'], treeW: [0.4, 0.35, 0.25],
    scale: [0.7, 1.05], understory: 0.35, sapling: 0.2, logs: 0.06, rocks: 0.08, edgeFalloff: 0.85,
  },
  mixed: {
    name: 'Mixed forest', density: 1.1, r: 13,
    trees: ['oak', 'pine', 'maple', 'birch'], treeW: [0.3, 0.3, 0.2, 0.2],
    scale: [0.8, 1.2], understory: 0.5, sapling: 0.22, logs: 0.1, rocks: 0.12, edgeFalloff: 0.7,
  },
  conifer: {
    name: 'Conifer area', density: 1.25, r: 13,
    trees: ['pine', 'fir', 'oak'], treeW: [0.55, 0.3, 0.15],
    scale: [0.9, 1.3], understory: 0.4, sapling: 0.18, logs: 0.08, rocks: 0.15, edgeFalloff: 0.6,
  },
  forest_edge: {
    name: 'Forest edge', density: 0.8, r: 11,
    trees: ['birch', 'oak', 'maple'], treeW: [0.4, 0.35, 0.25],
    scale: [0.55, 1.0], understory: 0.7, sapling: 0.35, logs: 0.05, rocks: 0.06, edgeFalloff: 1.0,
  },
};

/**
 * Build editor catalog entries from art libs + shared defs.
 * Keeps hand-authored tools minimal; content comes from registries.
 */
export function discoverContent(art) {
  const trees = [];
  const props = [];
  const buildings = [];
  const deposits = [];
  if (art?.trees) {
    for (const [species, variants] of Object.entries(art.trees)) {
      if (!Array.isArray(variants)) continue;
      variants.forEach((spec, vi) => {
        trees.push({ id: `tree_${species}_${vi}`, name: `${species} ${vi + 1}`, kind: 'tree', species, vi, spec, search: `tree ${species}` });
      });
    }
  }
  if (art?.props) {
    for (const [kind, variants] of Object.entries(art.props)) {
      if (kind.startsWith('deposit')) {
        (variants || []).forEach((stages, vi) => {
          deposits.push({
            id: `dep_${kind}_${vi}`, name: `${kind} ${vi + 1}`, kind: 'deposit',
            sizeKey: kind, vi, spec: stages[0], stages, search: `stone rock deposit ${kind}`,
          });
        });
        continue;
      }
      if (!Array.isArray(variants)) continue;
      variants.forEach((spec, vi) => {
        props.push({
          id: `prop_${kind}_${vi}`, name: `${kind} ${vi + 1}`, kind: 'prop',
          propKind: kind, vi, spec, search: `prop ${kind}`,
        });
      });
    }
  }
  if (art?.buildings) {
    for (const [key, spec] of Object.entries(art.buildings)) {
      if (key === 'houses' && Array.isArray(spec)) {
        spec.forEach((s, i) => {
          buildings.push({ id: `bld_house${i}`, name: `house${i}`, kind: 'building', key: `house${i}`, spec: s, search: 'building house town' });
        });
        continue;
      }
      if (!spec || !spec.canvas) continue;
      buildings.push({ id: `bld_${key}`, name: key, kind: 'building', key, spec, search: `building ${key}` });
    }
  }
  return { trees, props, buildings, deposits, zones: ZONE_DEFS, specialZones: SPECIAL_ZONE_KINDS, forests: FOREST_PRESETS, vegDensity: VEG_DENSITY };
}

export function knownBuildingKeys(art) {
  const keys = new Set();
  if (!art?.buildings) return keys;
  for (const k of Object.keys(art.buildings)) {
    if (k === 'houses') art.buildings.houses.forEach((_, i) => keys.add(`house${i}`));
    else keys.add(k);
  }
  return keys;
}

export function knownTreeSpecies(art) {
  return new Set(Object.keys(art?.trees || {}));
}

export function knownPropKinds(art) {
  return new Set(Object.keys(art?.props || {}));
}

export { GROUND, ZONE };
