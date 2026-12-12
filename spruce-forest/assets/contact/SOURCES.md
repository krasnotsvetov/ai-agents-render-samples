# Ground contact materials

| Source | Artist | Contribution |
| --- | --- | --- |
| [Tree Stump 01](https://polyhaven.com/a/tree_stump_01) | Rob Tuytel | Top-down lower bark, exposed roots, debris, moss, soil, physical height and shading normals |
| [Pine Roots](https://polyhaven.com/a/pine_roots) | Rob Tuytel | An unbroken moss-and-needle substrate patch from the A mesh |
| [Forest Leaves 02](https://polyhaven.com/a/forest_leaves_02) | Rob Tuytel | Moss hummock color, roughness, AO, tangent normals and displacement |
| [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01) | Kless Gyzen | Scanned rock forms 01 and 03 with moss, mineral colors and normals |
| [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02) | Kless Gyzen | Scanned rock forms 08, 09, 12 and 10 with moss, mineral colors and normals |

All five Poly Haven sources use the [CC0 1.0 public-domain dedication](https://creativecommons.org/publicdomain/zero/1.0/). The engine uses scaled-down rock shells with buried edges. The downloaded glTF is in metres. Only the small baked derivatives ship. [Poly Haven license](https://polyhaven.com/license)

## Rebuild

Run `python scripts/contact-bake/bake.py` with NumPy, SciPy, Pillow and opencv-python installed, plus `curl` and a C compiler. It fetches the published 2K glTF, geometry and textures, verifies the digests from each source manifest, projects the scans on the CPU, and runs the matching geometry-field baker. Downloaded data and intermediates go to `.tmp/contact-bake/`. The build itself uses the checked-in assets. Baker in the source kit (`scripts/contact-bake/bake.py`)

## Runtime chart

The 1024² collar covers a 1.72 × 1.72 m donor region from (−0.86, −0.86) glTF XZ. U increases along +X. PNG rows and V increase along +Z. Each ray selects the highest triangle, then reconstructs its UV and normal frame. The cut stump at and above 0.185 m and the outer scan boundary are excluded and feathered. The height field, material mask and vertex-to-source mapping share this projection.

`collar-color.png` holds sRGB diffuse RGB and linear roughness A. `collar-properties.png` holds linear tangent normal XY in RG, AO in B and reconstructed fine relief in A. The geometry supplies broad relief. Its PBR chart supplies finer shading relative to a donor height smoothed over 18 mm. The small height residual comes from integrating scan-normal slopes and decodes as `(255*A−128)*0.012/127` metres.

The turf uses a 0.2742 m square chart at atlas pixels x=388…595 and y=432…639 inside the excluded cut-top region. Padding isolates its mip edges from the collar. The moss scan's displacement selects the underlying pine needles in low pockets, and the same mask combines the PBR channels. Low-resolution fields of the finished turf drive its geometry and the distribution of upright moss shoots.

## Scanned fallen branches

Rico Cilliers’ *Dry Branches Medium 01* supplies three dry, broken specimens. The source does not identify a tree species. Its longest axes measure 0.78, 1.04 and 1.30 m in the glTF. The playground uses smaller, rigid copies among the deposited windfalls. The original UV charts register diffuse pigment, roughness, normal detail and ambient visibility on their scanned silhouettes. [Asset](https://polyhaven.com/a/dry_branches_medium_01) · [Poly Haven CC0 license](https://polyhaven.com/license)

Run `python3 scripts/contact-bake/fallen-wood.py` from the repository with NumPy, SciPy, Pillow, curl, Node and npm available. The baker verifies the 1K glTF, geometry and texture digests, simplifies the UV-mapped specimens with meshoptimizer 0.22.0, fits stable support planes and extracts separate cross-sections through their forks. It writes the quantized forms to `src/fallenWoodBaked.js` and the two 512 × 512 PBR patches to `.tmp/fallen-wood/`. The shared prop atlas places these patches at pixel (0, 512). Four replicated edge texels separate neighboring atlas regions.

## Scanned fallen spruce cone

The near fallen cone uses **Spruce Cone** by Jakob Waldhäusl (PineLodge), published April 24, 2022 under CC BY 4.0. Waldhäusl recorded 235 photographs at 24 MP and reconstructed the specimen with RealityCapture. The source identifies a spruce common in Central European forests and describes its broken tip. Its elongated cylindrical body and thin, notched scales are consistent with Norway spruce. The source record identifies the genus only. The original model and its license are available on [Sketchfab](https://sketchfab.com/3d-models/spruce-cone-87334b3f6c4f43e2b470961a86d52322). The input copy is distributed in [Objaverse](https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-132/87334b3f6c4f43e2b470961a86d52322.glb). [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

The offline baker welds the source's packaging seams, reduces 149,948 triangles to 3,545, unwraps the result and reprojects the photograph and high-resolution surface normals from the nearest similarly oriented source triangles. A fitted directional term reduces light baked into the measured pigment. Roughness is estimated. Local ambient visibility is integrated over 96 directions against the original scan, weighted by the surface cosine. The 512 × 1024 image region has dilated gutters and sits on the right half of the litter material. The engine varies the roll and pigment and plants the rigid 10–16 cm specimen on its lowest supporting scales. Rebuild the isolated mesh and mapped images with `python scripts/bake-cone.py --out .tmp/cone-bake`.

## Shared litter material

Six stone shells use two mesh resolutions with 45 or 193 vertices. Each has a 160 × 160 projected mineral-and-moss surface within its 168-pixel tile. The stone, wood and cone charts share a 1024 × 1024 layer in the existing contact arrays. The color map has photographic sRGB reflectance and linear roughness in alpha. The linear properties map contains tangent normal XY and ambient visibility.

After the three individual bakes, assemble their images with `python scripts/contact-bake/debris-atlas.py .tmp/contact-bake .tmp/fallen-wood .tmp/cone-bake assets/contact`. Copy the baked cone module from the cone bake into `src/`. All game assets are checked in.

## Windthrown spruce root plate

Four CC0 Poly Haven scans supply the mineral horizon, crumbled humus, moss and needle litter on the torn root ball. The 0.62 m crops share registered diffuse, roughness, normal, occlusion and height channels. The two PNGs are the retained t40 bake. [Excavated Soil Wall](https://polyhaven.com/a/excavated_soil_wall) · [Forest Ground 06](https://polyhaven.com/a/forest_ground_06) · [Forest Leaves 02](https://polyhaven.com/a/forest_leaves_02) · [Forest Ground 03](https://polyhaven.com/a/forrest_ground_03) · [CC0 license](https://polyhaven.com/license) · Rebuild script in the source kit (`scripts/rootplate-bake/bake.py`)

The opt-in mire maps adapt Yuri Ischenko's *Sphagnum papillosum 3* photograph (2020) under CC BY 4.0. The bake crops, rotates, blends, de-lights and recolours the shoots, estimates normals and packs them with procedural peat fibre detail. See the [recipe](../../src/mire/MATERIAL.md), [source photograph](https://commons.wikimedia.org/wiki/File:Sphagnum_papillosum_3.jpg) and [licence](https://creativecommons.org/licenses/by/4.0/).
