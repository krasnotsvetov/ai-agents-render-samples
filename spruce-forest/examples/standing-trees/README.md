# Standing spruce examples

[lake.json](lake.json) plants 100 playable spruces around the fitted 93 × 67 m lake. Sixteen pinned spruces follow the inlets and points. Fourteen smaller stems form six groups beside them, ranging from young recruits to mid-height trees. Five seeded regions fill out the banks and western road approach. An exclusion polygon keeps low boughs off the walking line. The backdrop starts 100 m from the stand centre and extends to 214 m. [bog.json](bog.json) places 100 playable spruces along the bog margin, nearby ridges and road, with an 81–196 m backdrop.

Both files contain the optional `trees` section of a version 1 ground document. To walk either layout, run the matching command from the repo root, open the corresponding showcase URL and choose **Edit ground → Import JSON → Apply & reopen**.

```sh
node scripts/trees/export-example.mjs lake forest-lake-100.json
node scripts/trees/export-example.mjs bog forest-bog-100.json
```

In **Trees** (`F`), set the density in stems per 100 m², click a polygon around a new grove and press Enter. **Erase polygon** clears a defined area, including previously painted growth. **Place tree** sets a single stem position. **Select** (`V`) lets you move or delete the selected tree or region. Use **Export JSON** to save the complete scene.

## Document fields

| Field | Effect |
|---|---|
| `stand.count` | Number of playable stems including the hero at the origin. An explicit host count or URL `trees=` takes precedence. The playable budget is at most 1,000. |
| `stand.center`, `stand.radius` | An optional `[x,z]` centre and radius for distributed stand growth. They use world metres. |
| `regions` | Ordered groves. Each has a unique string `id`, a circle `{x,z,r}` or `polygon: [[x,z], ...]`, and a `density`. Optional `ageMix` gives relative weights for `mature`, `young` and `recruit`. `minScale` sets the minimum initial stature. Hydrology can stunt bog-margin trees. A signed 32-bit `seed` fixes the sample. |
| `instances` | Individual `{id,x,z}` stems. `scale` controls stature, `seed` controls form and yaw, and optional `lean: [dx,dz]` gives horizontal displacement per vertical metre. Instances take priority over region growth, followed by stand fill. |
| `exclude` | Circle or polygon clearings with the same shape format as a region. Road, fitted water/shore, protected hero and prop reservations also affect planting. |
| `farRing` | `{inner,outer,density,seed}` scatters additional distant stems between two radii around `stand.center` (default origin). Each uses the renderer’s existing multi-view whole-spruce impostor. Keep the inner radius beyond the play area and expected lateral excursions. |

An individual stem can be skipped if its base would overlap a reservation or an earlier stem. The saved source retains its exact requested location. Use `__engine.inspect().ground.trees.counts` for the realised playable and distant counts. The example is deterministic across export and reopen.

## Reproduce the checks

`node scripts/trees/check-examples.mjs` measures mature playable stems within 28 m of the fitted shoreline in 16 sectors. It checks every fitted shoreline sample’s nearest mature playable spruce, road clearance, spacing, roots against the wet margin, authored props and physical pits. Run `node scripts/trees/check-placement.mjs --legacy-scenes` for the fixed construction digests and `node scripts/trees/check-editor.mjs` for draft history and import/export.

`node scripts/trees/check-road-crowns.mjs` measures distance to the rendered spruce shoot bounds at 29 eye positions along the 14 m road section. Supply two section JSON paths to compare placements. The source kit includes the shore layout in `review/standing-trees/layout.png` and the measured road clearances in `review/standing-trees/road-crowns.json`.

For the native comparison, stage a built control site, a built candidate, `scripts/trees`, `scripts/forest-lake/box/png.mjs` and the two section files on the hardware box. The driver mounts the public scene using the same source document in each build. It records startup, WebGPU errors, per-view p95, fitted shore coverage, distant tree seating, and 1920 × 1080 frames. The lateral camera translates 3 m with a fixed view direction.

```sh
TREE_WALK=1 node scripts/trees/capture.mjs /work/base /work/site /work/fixed /work/sections stock1000,authored100,ring100,bog100,editor /work/bench/box/ground.mjs
```

After download, analyze the native pair with `node scripts/trees/parallax.mjs fixed`. It matches textured image patches in both directions. The no-ring and ring-on class/depth frames label the observed near and distant features. Use `node scripts/trees/analyze-walk.mjs fixed/walk100 fixed/walkring100` to apply the existing ground walk detector to the matched 600-frame, 14 m routes at 60 simulation steps per second. The walk follows the authored road centreline, with the ground benchmark’s fixed wind time and every-fourth-frame ID mask.
