// Master palette (art bible §4). Every asset pulls colors from here.
import { parseHex } from '../gfx/px.js';

const P = (s) => parseHex(s);

export const PAL = {
  // meadow / ground
  grass:      P('#74ad47'),
  grassDark:  P('#6fa743'),
  grassLight: P('#79b34b'),
  grassWorn:  P('#8fae55'),
  grassDry:   P('#a8bd63'),
  forestFloor:P('#5d8f3d'),
  forestDeep: P('#4c7a33'),
  tuftDark:   P('#4f7d33'),
  tuftLight:  P('#93c25c'),
  flowerWhite:P('#efe9d8'),
  flowerYellow:P('#e8c95a'),
  flowerRed:  P('#c65b4e'),
  flowerViolet:P('#9d7fc2'),

  // foliage ramps (dark -> light)
  oak:    ['#2c4f26', '#3a6a2f', '#4d8b3c', '#63a94b', '#82c45f'].map(P),
  linden: ['#4e6e2a', '#6c8f36', '#8fb044', '#aecb52', '#c7dd66'].map(P),
  olive:  ['#3d5a30', '#52753c', '#6d9448', '#86ad55'].map(P),
  fir:    ['#1f3d26', '#2c5433', '#3a6c41', '#4d8551'].map(P),
  foliageOutline: P('#20361c'),

  // paths / soil
  pathFringe: P('#d4c09a'),
  pathLight:  P('#dbc094'),
  pathMid:    P('#cfa878'),
  pathWorn:   P('#b99167'),
  pathStone:  P('#a5825c'),
  pathMoist:  P('#9d7c55'),
  soilTilled: P('#8a6242'),
  soilTilledDark: P('#7a5539'),
  soilWet:    P('#5f4530'),
  fieldRow:   P('#6a4a32'),
  fieldRowDark: P('#5a3e29'),
  penDirt:    P('#8d6a49'),
  penDirtDark:P('#7d5c3e'),

  // water
  waterRim:   P('#b5d7e4'),
  waterShallow:P('#8bbcd6'),
  waterMid:   P('#6b9fc2'),
  waterDeep:  P('#527fa8'),
  waterSparkle:P('#dceef4'),
  shoreOutline:P('#8fb8c8'),

  // materials
  woodLight:  P('#8a6a48'),
  woodMid:    P('#6e5238'),
  woodDark:   P('#57402c'),
  woodOutline:P('#3c2d1e'),
  stoneLight: P('#b0aca1'),
  stoneMid:   P('#948f84'),
  stoneDark:  P('#767268'),
  stoneOutline:P('#43403a'),
  rockWarm:   P('#c0a186'),
  rockWarmDark:P('#a3856c'),

  // roofs
  terraLight: P('#b2563e'),
  terraMid:   P('#9e4936'),
  terraDark:  P('#7c3929'),
  slateLight: P('#7e8894'),
  slateMid:   P('#6a7480'),
  slateDark:  P('#565f6a'),
  metalLight: P('#b7babf'),
  metalMid:   P('#999da3'),
  metalDark:  P('#7d8187'),
  chimney:    P('#8d8579'),

  // characters
  skin:       P('#e0b389'),
  skinShade:  P('#c69670'),
  hair:       P('#6b4a2e'),
  shirt:      P('#4e7fa3'),
  shirtDark:  P('#3d6684'),
  pants:      P('#5c4a38'),
  hat:        P('#c9a86a'),
  hatDark:    P('#ab8c52'),

  // animals
  wool:       P('#ece7da'),
  woolShade:  P('#cfc8b6'),
  cowWhite:   P('#e8e4d8'),
  cowBrown:   P('#8a5c3d'),
  pigPink:    P('#e3a893'),
  pigDark:    P('#c78d77'),
  henOrange:  P('#c8763a'),
  henDark:    P('#a35d2c'),
  comb:       P('#c94f43'),

  // ui
  uiPaper:    P('#e9dcc0'),
  uiPaperDark:P('#d9c9a6'),
  uiWood:     P('#6e5238'),
  uiWoodDark: P('#57402c'),
  uiInk:      P('#3a3226'),
  uiAccent:   P('#b2563e'),
  uiGold:     P('#d9a84e'),
  uiGoldDark: P('#b58734'),

  // town surfaces
  asphalt:    P('#5b5e62'),
  asphaltDark:P('#4e5155'),
  asphaltLight:P('#686b6f'),
  curb:       P('#b9b5a8'),
  sidewalk:   P('#b3af9f'),
  sidewalkDark:P('#a49f8e'),
  paver:      P('#c0b5a0'),
  paverDark:  P('#a89d88'),
  marking:    P('#d8d4c4'),

  shadow:     P('#1d3a24'),
  night:      P('#2a3c5e'),
};

// Shadow constants (art bible §2)
export const SHADOW_ALPHA = 56;   // ~22%
export const SHADOW_DX = -3;
export const SHADOW_DY = 3;
