# ART BIBLE — "Alder Vale" (working title)

Benchmark: reference video `ssstwitter.com_1784490799760.mp4` (frames in `reference/frames/`).
This document is binding for every asset. Deviations must be fixed, not excused.

## 1. Perspective & scale
- **True top-down (bird's-eye)** like the reference. No 3/4 building fronts; buildings read as roofs.
- Tile = **16×16 art px**. Default render scale ×2 (zoom clamp ×1.5–×3).
- Player ≈ **12×15 art px** (< 1 tile). At 1920×1080 the view shows ~60×34 tiles — the world dominates the frame, the player is small.
- Trees: shrub 20 px → mature 44–56 px → ancient 64–80 px canopies. Canopies overlap freely.

## 2. Light
- Sun from **upper-right**. All object shadows offset toward **lower-left** (−3,+3 px), soft-edged,
  color `#1d3a24` at ~22% alpha, drawn in a dedicated shadow layer (never baked into the object).
- Object shading: highlight clusters on upper-right of canopies, shadow masses lower-left interior.

## 3. Outline philosophy
- 1 px **broken outline** (~70–80% pixel coverage, seeded) on all standalone objects.
- Outline color is a very dark version of the object's own family hue (foliage `#20361c`,
  rock `#43403a`, wood `#3c2d1e`, water shore `#2e5877`) — never pure black.
- Ground tiles have **no outlines**; terrain blends via dithered scalar fields.

## 4. Master palette (ramps, not free colors)
- Meadow grass: base `#74ad47`, patch tones ±3–5% lightness (`#6fa743`/`#79b34b`), worn `#8fae55`,
  dry fringe `#a8bd63`. Forest floor: `#5d8f3d` → `#4c7a33`.
- Foliage ramps (per species, dark→light):
  - Oak:    `#2c4f26 3a6a2f 4d8b3c 63a94b 82c45f`
  - Linden (yellow-green): `#4e6e2a 6c8f36 8fb044 aecb52 c7dd66`
  - Olive/ash: `#3d5a30 52753c 6d9448 86ad55`
  - Fir (top-down rosette): `#1f3d26 2c5433 3a6c41 4d8551`
- Path/dirt: fringe `#cbb183`, light `#dbc094`, mid `#cfa878`, worn/rut `#b99167`, stone fleck `#a5825c`, moist `#9d7c55`.
- Tilled soil: `#8a6242`/`#7a5539`, watered `#5f4530`. Plowed field: `#6a4a32` rows `#5a3e29`.
- Water: rim `#b5d7e4`, shallow `#8bbcd6`, mid `#6b9fc2`, deep `#527fa8`, sparkle `#dceef4`.
- Roofs: terracotta `#b2563e / #9e4936 / ridge #7c3929`, slate `#7e8894 / #6a7480`, metal `#b7babf / #999da3`.
- Wood: `#8a6a48 / #6e5238 / #57402c`. Stone: `#b0aca1 / #948f84 / #767268`.
- UI: parchment `#e9dcc0 / #d9c9a6`, frame wood `#6e5238`, ink `#3a3226`, accent `#b2563e`.

## 5. Terrain rules
- Grass is a **field, not tiles**: base color + large low-contrast tonal patches (2-tile soft
  checker with seeded jitter) + regional meadow tints + sparse decals (tufts, clover, flowers,
  pebbles) via blue-noise placement. No visible repetition at any distance.
- Paths & water are **scalar fields** rasterized per-pixel: authored polylines/metaballs →
  distance field → thresholds with per-pixel ordered+hash dither for ragged organic edges.
  Roads get worn centers + twin wheel ruts; heavy-use paths look more worn than trails.
- Man-made areas (crop plots, plowed fields, pens) keep straight edges — intentional contrast.
- Grass encroaches on all path edges (dry fringe pixels + tuft decals over the boundary).

## 6. Tree & forest rules
- Canopy = union of 6–14 seeded leaf-cluster discs; per-pixel shading = cluster-local light
  (upper-right) + leaf-texture hash dither + interior shadow masses between clusters + broken outline.
- ≥ 4 species × ≥ 4 baked variants each × mirror = large visual pool; nearby duplicates forbidden
  by placement rules (min variant distance).
- Forests are composed: canopy giants core → mid trees → saplings/shrubs → tufts/wildflowers at
  the meadow edge. Boundaries are irregular blobs, never straight lines. Understory props
  (logs, mushrooms, stones, stumps) only inside/at forests.

## 7. Building rules
- Roof-first design: tile/plank texture, ridge lines, eaves band 2 px darker, chimney with rim
  highlight, skylights sparingly. Cast a large soft lower-left shadow.
- Every building sits in a **yard**: worn ground at doors, path connection, props (barrels,
  woodpile, crates, flowerbeds), fence lines. Never a box on plain grass.

## 8. Density zoning
- Dense: forest cores/edges, pond shores, overgrown corners. Medium: farmyard, village, roadides.
- Sparse (eye-rest): pastures, crop fields, open meadow. Decal budgets enforced per zone type.

## 9. UI
- Custom pixel 9-slice parchment panels + wood frame, pixel icons drawn by the same pipeline,
  same palette. No emojis, no HTML controls, no gradients that break pixel density.

## 10. Non-negotiables checklist (review every screenshot against reference frames)
- [ ] Grid invisible in meadows; [ ] no twin trees adjacent; [ ] path edges ragged;
- [ ] shadows all lower-left; [ ] palette ramps only; [ ] player small; [ ] eye-rest areas kept;
- [ ] junctions blend; [ ] forest edge gradient present; [ ] props tell stories.
