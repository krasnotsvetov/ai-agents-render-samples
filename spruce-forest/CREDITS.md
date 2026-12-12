# Credits

The scene uses scans, photographs and datasets by the people below. All of them were adapted: cropped, resampled, de-lit, recolored, fitted, decimated and baked into the engine's texture maps, meshes and data files. Everything else (the engine, the tree and terrain generators, the editor) was written for this project.

## Attribution licenses

| Used for | Source | Author | License |
|---|---|---|---|
| Spruce shoot layouts and needle optics (`src/foliage-scans.js`, `src/foliage-reduced.js`) and the foliage maps derived from them (`assets/foliage-color.png`, `assets/foliage-normal.png`, `assets/bc7/foliage-*.dds`) | [A dataset of detailed 3-dimensional surface geometry, optical properties of Scots pine and Norway spruce shoots, v1](https://doi.org/10.17632/h39f9t7fjg.1) | Oleksandr Borysenko, Petr Lukeš, Tomáš Hanousek, Lucie Homolová, Růžena Janoutová, Mirjam Uusõue, Steffen Noe, Jan Pisek | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Spruce bark (`assets/surfaces/bark-*.jpg` and the bark layers in `assets/bc7/surfaces-*.dds`) | [Slovak normal cropped dataset, v1](https://doi.org/10.5281/zenodo.14228004) | Gokul Kottilapurath Surendran, Martin Mokroš | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Fallen spruce cone (`src/groundConeBaked.js`, cone region of `assets/contact/debris-*.png`) | [Spruce Cone](https://sketchfab.com/3d-models/spruce-cone-87334b3f6c4f43e2b470961a86d52322) | Jakob Waldhäusl (PineLodge) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Sphagnum moss on the bog (`assets/contact/mire-*.png`) | [Sphagnum papillosum 3](https://commons.wikimedia.org/wiki/File:Sphagnum_papillosum_3.jpg) | Yuri Ischenko | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Willow leaf (`assets/bushes/willow.png`) | [Salix aurita 003](https://commons.wikimedia.org/wiki/File:Salix_aurita_003.jpg) | Willow | [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/) (one of the author's offered licenses) |
| Bark micro-detail (`assets/surfaces/bark-micro.png`) | [BarkNet 1.0](https://doi.org/10.5281/zenodo.11508014) | Université Laval | MIT, notice in [`assets/surfaces/bark-micro-LICENSE.txt`](assets/surfaces/bark-micro-LICENSE.txt) |

## Public domain and CC0

[Poly Haven](https://polyhaven.com/license) (CC0):
- Ground and roads: [Forest Ground 03](https://polyhaven.com/a/forrest_ground_03), [Forest Ground 06](https://polyhaven.com/a/forest_ground_06) and [Forest Leaves 02](https://polyhaven.com/a/forest_leaves_02) by Rob Tuytel (Forest Ground 06 by Charlotte Baglioni). Also [Brown Mud Dry](https://polyhaven.com/a/brown_mud_dry) and [Mossy Rock](https://polyhaven.com/a/mossy_rock) by Rob Tuytel, and [Stony Dirt Path](https://polyhaven.com/a/stony_dirt_path) by eye-candy.xyz.
- Roots, stumps and soil: [Tree Stump 01](https://polyhaven.com/a/tree_stump_01) and [Pine Roots](https://polyhaven.com/a/pine_roots) by Rob Tuytel, and [Excavated Soil Wall](https://polyhaven.com/a/excavated_soil_wall) by Amal Kumar.
- Stones:
  - [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01) and [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02) by Kless Gyzen;
  - [Boulder 01](https://polyhaven.com/a/boulder_01) by Rico Cilliers;
  - [Rock 07](https://polyhaven.com/a/rock_07) and [Rock 09](https://polyhaven.com/a/rock_09) by Jenelle van Heerden;
  - [Stone 01](https://polyhaven.com/a/stone_01) by Dario Barresi and Rico Cilliers.
- Fallen wood:
  - [Dry Branches Medium 01](https://polyhaven.com/a/dry_branches_medium_01) by Rico Cilliers;
  - [Dead Tree Trunk 02](https://polyhaven.com/a/dead_tree_trunk_02) by Jenelle van Heerden and Rico Cilliers;
  - [Raw Plank Wall](https://polyhaven.com/a/raw_plank_wall) by Dimitrios Savva;
  - [Rough Wood](https://polyhaven.com/a/rough_wood) by Rob Tuytel.
- Plants: [Moss 01](https://polyhaven.com/a/moss_01) by Rob Tuytel and [Shrub Sorrel 01](https://polyhaven.com/a/shrub_sorrel_01) by Rico Cilliers.
- Sky: [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) by Greg Zaal and Jarod Guest.

[ambientCG](https://docs.ambientcg.com/license/) (CC0): [Ground 067](https://ambientcg.com/a/Ground067), [Ground 068](https://ambientcg.com/a/Ground068), [Ground 071](https://ambientcg.com/a/Ground071), [Ground 076](https://ambientcg.com/a/Ground076), [Moss 001](https://ambientcg.com/a/Moss001).

Wikimedia Commons:
- [Vaccinium myrtillus](https://commons.wikimedia.org/wiki/File:Vaccinium_myrtillus_-_Flickr_-_aspidoscelis_(3).jpg) by Patrick Alexander (CC0);
- [Nuphar lutea leaf](https://commons.wikimedia.org/wiki/File:Nuphar_lutea_leaf.JPG) by Roger Griffith (public domain);
- [Reaction Wood of Picea Abies](https://commons.wikimedia.org/wiki/File:Reaction_Wood_of_Picea_Abies.jpg) by Torbjörn Axelson (public domain).

## Code

The small "hash without sine" functions in `src/surfaces.js` and `src/roadImpressions.js` follow David Hoskins' well-known shader hash (MIT).
