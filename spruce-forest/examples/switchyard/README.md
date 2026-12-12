# A game-owned ground scene

Build with `npm install && npm run build`, serve `dist/` over HTTP on localhost, and visit `/examples/switchyard/`. The orange survey marker is an ordinary mesh on a scene node. The game's update system rotates it. Its anchor and orientation phase live in `extras.surveyMarker`.

## Load and save

Use the engine modules and the JSON file from the same build. The host owns the canvas, game clock, and system registrations.

```js
import {createPlayground} from '../../src/playground.js';
import {importGroundDocument, exportGroundDocument, withGroundRoads}
  from '../../src/groundDocument.js';

const response = await fetch(new URL('./ground.json', import.meta.url));
if (!response.ok) throw new Error('Could not load ground.json');
const ground = importGroundDocument(await response.text());
const settings = {forest:false, trees:1, disturbance:1, seed:1729};
const app = await createPlayground(canvas, {...settings, ground});
const saved = exportGroundDocument(app.world.inspection.ground.document);
```

Import validates and snapshots a JSON object or string. It throws on invalid fields, unsupported versions or invalid feature data. Validate a proposed edit before retiring the live scene. `withGroundRoads(ground, network)` returns a new document and retains every other section, including `extras`. Passing `undefined` removes the roads override. Save the returned value or pass it to the next scene construction. Restore the same host settings when reloading. The sample's `createSwitchyard(canvas, saved, settings)` registers its game components on the new scene.

A document seed overrides the host seed for this construction, including standing spruce generation. A missing seed inherits the host seed (1729 by default). Components, functions, GPU handles and elapsed game time belong to the game. Store JSON component parameters in `extras` and restore game time using `app.setTime(seconds)` if resuming a simulation. The document getter returns a detached copy. Editing an input object or a returned copy has no effect on a running scene.

## Soil paint

World coordinates and distances are metres, with Y up. `soil.regions` is an ordered list of discs. Each has a unique string `id`, center `x,z`, positive `radius`, `feather` between zero and the radius, and `material` of `meadow`, `duff`, or `mineral`. Optional `strength` is in [0,1] and defaults to one. The center receives full strength. Paint fades smoothly to zero over the inside feather distance. Zero feather makes a hard edge. Later regions paint over earlier ones. Unpainted weight retains the seeded substrate. Planting deposits litter on this substrate and roads overlay it.

Use `soil:{regions:[]}` for unpainted terrain. Omission inherits a host soil sampler, if supplied. Practical detail depends on local triangle spacing. Sub-vertex features can disappear between samples, especially on the coarse surround. Sampling the paint field has no such minimum feature size. Region queries use a spatial index and per-overlap compositing. A CPU check compares 1,001 indexed circles to the ordered reference at every circle center.

## Roads and large props

Each network has `version:1` and an `edges` array. An edge has a unique string `id`, a positive `width` in metres, and a centerline `points:[[x,z], ...]`. The road module normalizes intersections into shared endpoints and preserves longitudinal texture station in optional `offset`. Use `roads:{version:1,edges:[]}` to clear the road. Omit `roads` to inherit the road setting. The switchyard records `trackProfile:"graded"`. Use `"woodland"` for the alternative shallow drainage profile. This setting survives replacing an entire road network. The switchyard's eastern lane ends at x = 24 m. The gravel apron and its boulder sit outside the original 30 m square.

With `props` omitted, the scene uses its seeded population. An explicit `props:{}` clears the large-prop population. To mix authored placements and deterministic scatter, provide `logs` and `stones` arrays plus `scatter`. The sample specifies multipliers for `logs`, `boulders`, and `stones`. Log positions are butt anchors with yaw in radians; a horizontal stem runs toward (cos yaw, sin yaw) in X/Z. Stone size is its diameter in metres. After construction, inspect `app.world.inspection.ground.logs` and `.stones` for their actual seated positions and dimensions. Ambient cones, root deposits and micro-debris belong to the planting system.

Editing the network regenerates the seeded population and re-seats fixed placements on the new surface. An authored prop may intentionally obstruct a road. Inspect conflicts after an edit and move that object in the document if the lane should be clear.

## Verify placement and masks

From the repository root, run `node scripts/ground-document/check.mjs`, `node scripts/ground-document/check-soil.mjs`, and `node scripts/ground-document/check-terrain.mjs`. The latter reads the actual terrain index and vertex buffers, including interpolated heights and the mineral channel used by the fragment shader. At seed 5941 the duff center had a litter weight of 0.9414 and the gravel center had a mineral weight of 1.0. Against a control with the same triangulation, these paints displaced the surface by −8.78 mm and −10.13 mm. All 1,205 tested road-bed vertices retained their height and mineral weight under paint at the junction. Adding the bank access spur to a 100-tree stand cleared a previously occupied stem location.

For runtime observability, `app.world.inspection.ground.height(x,z)` follows the actual triangle surface. `sampleSoil(x,z)` returns litter and mineral blend inputs plus the authored-soil grass factor. `sample(x,z)` adds canopy and height and multiplies that grass factor by the road response. These continuous material fields can differ from vertex-interpolated shading inside a face. `siteStrengths` lists the effective disturbance of each planted tree.

## Grass rules

Omit `grass` to inherit the game's grass switch and seed. Use `grass:{}`, `grass:{regions:[]}`, or `grass:{enabled:false}` for an empty grass layer. Use `{enabled:true}` to enable ordinary habitat. Supplying a seed, density, or nonempty region list enables custom grass unless `enabled:false` is set. The optional signed 32-bit seed controls grass alone.

`density` is a nonnegative multiplier of naturally suitable growth. Its default is one. Regions use the same ID, center, radius, feather and painting order as soil. Each interpolates from the prior multiplier to its own `density`. Zero clears a patch. A value above one increases growth in suitable habitat. To paint isolated banks, set the background to zero and give the banks positive densities. The switchyard clears the area around (18, −5), increases growth at (−7, −5.4), and adds a verge centered at (20, 10.5).

The grass generator bakes support heights every 0.25 m and habitat every 0.5 or 0.75 m across the origin-centered terrain plus a 45 m margin. A device with an 8,192-texel 2D limit can hold a support field for a terrain half-extent up to 978.875 m. Storage-binding capacity is checked separately. For a larger authored footprint, construction raises a `RangeError` with the required dimension and the device limit before replacing the canvas. Use smaller sites or disable the grass field. CPU paint queries and JSON files do not allocate these grids.

A road that overlaps another centerline collinearly is invalid. The fixed central spruce also needs 2 m of clearance from an authored road edge. The prop validator reports out-of-range dimensions or scatter multipliers on import.

Explicit prop anchors expand the terrain to include their reach. An explicit `props.scatter` population uses the composed terrain extent. With `props` omitted, the natural prop population retains its normal stand domain. Ambient micro-debris uses its own `ambientRadius`, and tree-local deposits follow their individual trees.

The schema accepts up to 32 authored logs and 512 authored stones per document. A CPU import exercised both limits together and rejected a 33rd log or a 513th stone. Log length is 3–20 m, butt radius 0.08–0.45 m, stone diameter 0.05–1.6 m, and explicit X/Z coordinates range from −10,000 to 10,000 m. Device limits for the enabled habitat grids can be reached sooner. Authored IDs must be unique across logs and stones. The generator assigns stable IDs to unnamed items. To check incursions, use `app.world.inspection.ground.conflicts`. Each row supplies the authored ID, kind and a measured overlap in metres inside the nominal running surface, sampled on the projected near-detail mesh with a 1 mm subdivision tolerance. A changed road can move the seated height and tilt of fixed placements.

## Edit the sample and verify it

Open the playground's **Edit ground** panel, choose **Import JSON**, and load the supplied ground.json. Draw or connect a spoke and choose **Export JSON**. Pass that exported file back to `createSwitchyard` to recreate the game object and update system with the edited roads. See `ROADS.md` in the source kit for road editor directions.

The authored source is 1,349 bytes and its engine export is 2,731 bytes. Native evidence includes the complete reload and edit observations, actual submitted grass counts, construction and GPU times, and the empty and default scene controls. The source kit includes the results and frames in `review/switchyard/README.md`.
