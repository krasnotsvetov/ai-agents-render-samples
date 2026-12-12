# Forest track along a boreal lake (`?scene=forest-lake`)

An authored scene in one versioned ground document, [ground.json](ground.json).
A spruce stand (1000 stems) surrounds a lake about 93 × 67 m across (4230 m² fitted)
with bays, a wooded point and a far shore that is the stand interior. An R2
woodland road runs east–west south of the lake. At a branch junction (−101, 51) the
`lake-spur` track turns north and follows the near (+z) shore to the base of the point.
A small humic pond (`road-pond`) lies beside the road further east.

Open `index.html?scene=forest-lake`. The player starts on the spur just past the
junction, with the water ahead through the trees.

## Water

`water.bodies[0]` (`forest-lake`): `type: lake`, `depth: 4.5`, `profile: shelf`,
`optics: {preset: humic}`, and the t63a shore generator
`shore: {forms: {rocky: 1.1, reedy: 1, peat: 0.8, beach: 0.5}, reeds: 1.2, lilies: 1,
boulders: 1.2, logs: 1.2, seed: 2718}`.

The drawn perimeter is the fitted shore, decimated to about 6 m spacing (requested
4290 m², fitted 4230 m², Hausdorff 2.9 m). The east end of the first drawn outline
would have needed a rim of more than 0.45 m of fill.

Shore reaches along the walk, from the junction to the point:
beach (−99, 15) → peat bank (−85, 24) → rocky (−70, 24) → reedy (−61, 12) and
(−51, 17) on the west side of the point → rocky (−43, 26) → reedy bay (−33, 28).
The far shore (z ≈ −35) is mostly rocky with peat stretches.

## Cameras (`extras.scene`)

Pose convention: `pos[1]` and `target[1]` are metres above `ground.height(x, z)` at
that x, z, not absolute heights. The host adds the ground height when it opens the scene
(`src/main.js`). `fov` is vertical, in degrees.

Tree population: `extras.scene.trees = 1000` standing stems from the stand
generator (world seed 1729). URL `trees=` overrides it.

Canonical ordinary water cameras:

| name | pos | target | what it shows |
|---|---|---|---|
| `start` | (−97.6, 1.7, 39.4) | (−29.1, 1.0, −12.1) | on the spur, the water through the trees |
| `shore-path` | (−75, 1.7, 29) | (−65, 1.0, −25) | at the near shore 6 m off the spur, past the rocky reach to the far shore |
| `across-lake` | (−57.5, 1.7, 17) | (−59, 1.0, −32) | from the point across open water to the far wooded shore |

The capture set in `scripts/forest-lake/views-lake.json` adds `landing`,
`rocky-reach`, `reeds-low` (eye 0.7 m), `far-shore` (looking back toward the
track), `east-shore` (into the sun), `west-shore`, `pond`, `road-walk` and two
overviews. The paced walk is `scripts/forest-lake/keys-lake.json`. It lasts 30 s:
along the spur, onto the point, a pan east, then a rise.

## How it was built

`sh scripts/forest-lake/build-scene.sh lake` runs `author.py`, the fitted plan,
the shore willow candidates, `prune-bushes.mjs`, `keep-first-willow.py`,
`format.py` and `check.mjs --strict`.

The site came from `lake-surround.mjs`. It fits the drawn lake at grid centres,
replants the 1000-stem stand with the real water reservation, and scores tree
density in 16 sectors of a band 4–28 m outside the shore. At the chosen centre,
(−60, 0), the sparsest sector still has 0.56 stems/100 m² (mean 1.62), so forest
comes down to every shore. Most sites leave one side open. The layout was drawn in a
local frame, then mirrored and moved there.

Willows: three candidate offsets (3, 4.5 and 6 m inland) per shore station. Rejected
candidates are pruned and the first survivor per station is kept, giving 19 authored
willows/sprouts. The shore generator adds its own margin willows and bilberry on the
reedy and peat reaches.

See [../forest-bog/README.md](../forest-bog/README.md) for the shared tool-gap list.

## Measured (L40S, 1920×1080, trunk M97, 1000 trees)

- Load: ready in 56 s, 0 console errors, 0 conflicts. Save, reopen and export give an
  identical document (15 kB).
- Fixed cameras, GPU median (p95):
  - start 3.11 (3.15) ms, shore-path 2.51 (2.58) ms, across-lake 2.02 (2.06) ms;
  - all 13 views 1.95–3.42 ms, worst p95 3.48 ms.
- Paced 30 s walk (`keys-lake.json`, 1800 slots at 60 Hz): **1 missed** (1 not
  presented, 0 late). Paced GPU busy p95 is 7.16 ms; fenced p95 is 4.07 ms.
- CPU sightlines (`lake-sightlines.py`, open-water share of the view):
  - start 0.36, shore-path 0.85, landing 0.97, across-lake 1.0;
  - walk keys 0.36–0.91 along the spur and shore, 1.0 on the point.
- The source kit includes 13 stills in `review/forest-lake/final/`, plus
  `lake.json`, `motion-lake.json`, `lake-walk-720.mp4`.

On the M97 walk, meadow showed beyond the stand at the road ends and in overviews.
The later [Trees tool](../standing-trees/README.md) can populate a distant forest ring.
