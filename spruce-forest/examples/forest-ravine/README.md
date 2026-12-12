# Hollow Brook

Choose **Scenes → Ravine** to walk the branching cut. A 100-spruce stand follows the shoulders of Hollow Brook. A fallen stem crosses the western fork. The northern draw begins at a requested depth of 0.5 m, the main ravine deepens to 3.5 m, and a terrace marks the southern stand edge. The eastern bluff receives the downstream channel. A second document uses seed 4323, with a tighter gully system and a west-facing scarp. [Hollow Brook](../../index.html?scene=forest-ravine) · [Second site](../../index.html?scene=forest-gully)

The default Ravine starts at standing eye height inside the two-sided hollow way at station 81 m. A saved `incision` integrates the aftermath of runoff over Hollow Brook stations 73–111 m. This scene retains the R5 bed, banks, living turf, litter, stand positions and player camera. Its ten rim trees have collars fitted to the finished terrain. The natural undercuts in this corridor are too low to stand beneath. Set `incision.forcing` to zero, or append `&incision=0`, to visit the corridor's pre-event grade. `&erosion=0` loads the artist scene with its original stand and spawn. [Integration and verification](../../review/bank-erosion/release/README.md)

### Walk above or under the bank

Choose **Scenes → Ravine · under the overhang** and hold W to walk beneath a true earth roof. Choose **Ravine · top of the overhang** and hold W to walk its upper surface. These entries use the same saved stress-fixture terrain and differ in their selected walking surface. Both take their eye height from intersections with the actual ground mesh. The historical `&erosion=stress` control remains available at its original spawn. [Under the overhang](../../index.html?scene=forest-ravine-passage) · [On the roof](../../index.html?scene=forest-ravine-passage&view=upper) · [Saved passage document](passage.json)

## Author a cut

Open **Edit ground → Landform** (N), select a type, click successive centreline points and press Enter. In Select mode choose a centreline point and change its depth. The equal-scale section and plan update while you edit. Drag a point to move it. **Branch** starts a gully at the selected point. **Apply & reopen** rebuilds the playable terrain, collision, trees and ground cover. Export JSON saves the entire ground document.

The following entry can be added to a version 1 ground document.

```json
{
  "id": "spring-cut",
  "type": "gully",
  "centerline": [[-18, 8], [-12, 12], [-5, 15]],
  "depth": [0.5, 1.1, 1.8],
  "width": 6,
  "floorWidth": 0.45,
  "sideSlope": [41, 32],
  "slumps": 0.55,
  "roughness": 0.4,
  "meander": 0.3,
  "seed": 37,
  "stream": true
}
```

Distances use metres. A scalar depth applies to all points. A depth array has one value per point in the range 0.3–4. A width sets the nominal top width, and side slopes are in degrees. Meander, roughness, slumps and sideGullies accept values from zero to one. For a bank or edge, the line follows the crest and `side` chooses the low side. The stream flag marks a damp bed. Use a fitted pond, lake or bog for a water surface.

Ravines grade along the channel. The effective depth therefore also depends on the surrounding terrain, tributary connections and road fills. To open a drain, end it at lower ground or a receiving channel. A road crossing retains its grade above the excavation. Author bridge timber in the ordinary props layer to place a rigid stem across two rims.

## Inspect the result

```js
const g = __engine.inspect().ground;
const brook = g.landforms.find(row => row.id === 'hollow-brook');
const section = g.landform.section(brook.id, 0.8 * brook.length);
console.log(brook.depthRange, brook.joins, brook.drainage, g.landform.crossings);
console.log(section.bed, section.depthLeft, section.depthRight, section.profile);
```

`g.height(x,z)` samples the drawn triangles. `g.landform.at(x,z)` returns local material and habitat weights. `&landforms=0` loads the same document with its landforms disabled. For engineering inspection, `__engine.debug.isolate('terrain')` draws the terrain, and `__engine.debug.isolate(null)` restores the ordinary scene.

## Walk under the north shelf

The saved start is on the ravine floor facing the projecting north bank. At standing height, WASD follows the terrain underfoot. Walk toward the recess to pass under the brow. The same keys follow the turf when the player starts on the rim. E and Q move the inspection camera vertically.

In **Edit ground**, select the Hollow Brook centreline point near (28, 15) and adjust **Lip projection**, **Lip thickness** or **Undercut length**. The inspector previews the folded section. **Apply & reopen** rebuilds the terrain and player collision. On another point, **Add undercut here** creates an editable reach. `station` measures arc length in metres along the fitted centreline. Left and right follow the drawing direction. A single-sided bank uses its authored low side.

The saved `north-shelf` requests a 2.4 m projection and a 0.7 m lip over a 17 m reach. Both dimensions vary along the face and the ends blend into the bank. `south-pocket` is shallower. For a paired heightfield comparison, load the same scene with `&undercuts=0`. That switch preserves the saved document and the underlying earthworks.


Hollow Brook’s two saved undercuts model a past runoff event. The Landform inspector’s bank model and runoff multiplier rebuild the bank when applied. In the ground JSON an undercut opts in with `"erosion": {"forcing": 1}`. The optional `cohesion` and `rootStrength` multipliers default to one, and `seed` selects a different realization. Set `forcing` to zero to inspect the initial shoulder before runoff. Omit the erosion object to author the hand-built profile. Append `&erosion=0` to the scene URL to view the hand-built control with the same trees and materials.

The column below lies on the revised two-metre path where the floor and turf both support the player.

```js
const g = __engine.inspect().ground;
const [x, z] = [31.8362729, 16.0370936];
const surfaces = g.collision.surfacesAt(x, z); // ascending, floor / underside / crown
const down = g.collision.raycast([x, 5, z], [0, -1, 0], 12);
const foot = g.collision.supportAt(x, z, -2);
const eye = [x, foot.point[1] + g.collision.eyeHeight, z];
const nextEye = g.collision.walk(eye, [0.1, 0]);
```

Hits include the world point, wound face normal, distance and terrain triangle index. `g.height(x,z)` gives topmost support for placement. A host walking inside a layered column uses `supportAt` with its current foot elevation and allowed step. The reusable `createCliffChart` takes a toe position, horizontal outward direction, toe-to-crest width, length, projection and lip thickness in metres. Attach the resulting chart to the host terrain contributor’s `undercuts` array before calling `makeTerrain`. The open side follows `outward`, and the crest lies one `width` inland from `toe`. The source example in `scripts/overhang/coast.mjs` uses it on a dry oblique coastal bluff. The source review includes all three measured transverse sections in `review/overhang/sections.svg`.
