# Forest road skirting a wooded bog (`?scene=forest-bog`)

The scene is one versioned ground document, [ground.json](ground.json). Its sister
scene is [`?scene=forest-lake`](../forest-lake/README.md).

- **Stand.** 800 spruces, world seed 331.
- **Roads.** An R2 woodland two-track runs north–south (`forest-road-north` and
  `forest-road-south`). It has a branch junction at (8, 20) and a 2.6 m `bog-spur` to a
  gravel landing at the bog's edge.
- **Bog.** `water.bodies[0]` (`spruce-bog`): `type: bog`, a 20-point perimeter around
  (39, 58), `optics: bogpool`, `pools.coverage: 0.3`, `zones.hummockiness: 0.7` and
  `marginTrees: 0.45`. The fit reserves the stand and stunts the lagg and hummock spruce.
- **Shrubs.** The fitted bog zones drive them:
  - `lagg-willow`: 44 willows in the lagg and mat;
  - `lagg-willow-low`: 30 low willows in open form, in the lagg and lawn;
  - `hummock-bilberry`: 320 bilberry plants on hummocks;
  - 12 shade bilberry carpets under the spruces along the roads;
  - two framing willows at the landing.
- **Props.** Nine authored windfalls with mixed butt types and decay stages, and eight
  stones. Natural log scatter is turned down to 0.07, so the landmarks don't repeat.

The sun comes from the west-north-west (a renderer constant). The bog lies east of the
road, so the road skirts its west edge and the views look east at a lit far bank. The
player starts on the main track just before the junction, facing the spur and the bog.

`extras.scene` holds the host settings: `trees` (a URL `&trees=` overrides it), `start`
and named `views`. `pos[1]` and `target[1]` are metres above `ground.height(x, z)`, and
`fov` is vertical, in degrees.

## Measured (L40S, 1920×1080, trunk M97)

**forest-bog**
- Load: ready in 62 s, 0 console errors, 0 conflicts. Save, reopen and export give an
  identical document (12 kB).
- Fixed cameras, GPU median: 2.20–4.02 ms; the worst p95 is 4.08 ms (overview).
  - start 3.79 ms, junction 3.63 ms, spur 3.44 ms;
  - landing 2.27 ms, pool-low 2.20 ms, bilberry-close 3.98 ms.
- Paced walk (30 s, 1800 slots at 60 Hz): **3 missed** (3 not presented, 0 late).
  GPU busy p95 is 4.78 ms fenced and 7.1 ms paced.
- In the source kit, `review/forest-bog/final/` contains stills, `motion-bog.json`,
  `bog-walk-720.mp4`. The video was recorded on M91.

**forest-lake** (1000 trees)
- Load: ready in 56 s, 0 errors, 0 conflicts; save and reopen give an identical document (15 kB).
- Fixed cameras, GPU median: 1.95–3.42 ms; the worst p95 is 3.48 ms.
  - start 3.11 ms, shore-path 2.51 ms, across-lake 2.02 ms.
- Paced walk: **1 missed of 1800**. GPU busy p95 is 4.07 ms fenced and 7.16 ms paced.
- The lake measurements and frames are in the source kit under `review/forest-lake/final/`.

## How it was built (CPU first, then one GPU pass per milestone)

`sh scripts/forest-lake/build-scene.sh bog|lake` runs these steps:

1. `author.py` composes the document from a few layout decisions.
2. `plan.mjs` resolves the document exactly as the host does
   (`resolveGroundSettings` → `prepareRoadScene` → `planGroundScene`) and dumps:
   stems, the road mask, logs, stones, fitted bodies, shore reaches and shrubs.
3. `author.py --fitted` places margin shrubs from the fitted shore.
4. `prune-bushes.mjs` and `keep-first-willow.py` drop the shrubs the placement rules reject.
5. `format.py` formats the document.
6. `check.mjs --strict` checks:
   - lossless import and export;
   - no hero, pit or road conflicts;
   - no stem on the road;
   - no stem in water;
   - every authored item placed;
   - the start pose on a road;
   - a junction.

The site and stand choices came from these tools:

- `seed-scan.mjs` and `site-scan.mjs` pick the bog seed.
- `lake-scan.mjs` finds where a large basin fits the landform.
- `lake-surround.mjs` replants the stand with the real water reservation and scores
  forest in 16 sectors around the shore.
- `sightlines.mjs` (bog) and `lake-sightlines.py` (lake) measure the open-water share
  of each camera and walk key, which drives where the cameras and the walk go.
- `map.py` draws top-down maps.

GPU work uses `box/capture-bog.mjs` (stills, fixed-camera timings, inspection,
round trip), `box/motion.mjs` (paced 60 Hz walk with missed slots) and
`box/walk-video.mjs`.

## M97 authoring observations

The M97 scene author recorded the following limitations and workarounds. The
subsequent [Trees tool and examples](../standing-trees/README.md) support individual
stems, groves, exclusions and a separate distant ring.

1. **Standing trees on M97.** The stand grew around the hero at the origin. Its
   host count (`extras.scene.trees`) was capped at 1,000. The author used
   `lake-surround.mjs` to find a site with generated woodland around the water.
   The 100-tree trial left part of the far bank open.
2. **Backdrop on M97.** Meadow showed beyond the stand from the road ends and
   elevated views. The later Trees tool added a configurable far ring.
3. **One seed drives everything.** `ground.seed` sets the hero, the stand, the
   terrain, grass and scattered props. A different stand also means a different
   landform and lake fit.
4. **The stand reflows globally.** The generator always plants the requested count.
   Every reservation (road, water, authored log) moves stems to the edge, so the
   layout must be re-planned after each edit.
5. **No viewpoints or player start in the schema.** They live in
   `extras.scene.start` and `extras.scene.views`, and the scene URL applies the start.
6. **Regions are discs only.** Soil, grass and shrub scatter take circles. Bog zones
   help on a bog. A lake has no shore band for shrubs, so its willows are candidates
   offset along the fitted shore normal, pruned against the placement rules.
7. **Shore forms cannot be pinned to a place.** `body.shore.forms` are perimeter
   shares. The generator assigns reaches by exposure, slope and fetch. A beach at the
   landing or rocks on the point can only be encouraged through the outline shape and
   `shore.seed`.
8. **A drawn perimeter is not what you get.** The fit trims ground that would need
   more than 0.45 m of fill or 0.6 m of cut. For forest-lake, the decimated fitted
   shore was adopted as the perimeter, so requested and fitted agree (Hausdorff 2.9 m).
9. **Prop scatter is uniform over the terrain.** It has only global multipliers, so
   natural logs and boulders also appear in the meadow. Logs are set to 0.07.
10. **Lighting is not part of the scene.** The sun is a renderer constant, so the
    views were composed around it.
