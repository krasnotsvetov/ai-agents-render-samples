# Registered shrub leaf tissue

| Runtime map | Field photograph and credit | License |
| --- | --- | --- |
| willow.png | *Salix aurita 003*, photographed 26 August 2007 by Willow. The map uses the broad mature blade hanging below the left part of the branch. [Original file and author page](https://commons.wikimedia.org/wiki/File:Salix_aurita_003.jpg) | The author offers multiple licenses. This derivative uses [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/). |
| bilberry.png | *Vaccinium myrtillus*, photographed 24 June 2017 by Patrick Alexander near Jicarita Peak, Sangre de Cristo Mountains, New Mexico. The map uses the central upright blade. [Original file and observation](https://commons.wikimedia.org/wiki/File:Vaccinium_myrtillus_-_Flickr_-_aspidoscelis_(3).jpg) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

Both 256 × 256 RGBA maps register the photographed blade to the generated lamina. The left edge, midrib and right edge of each blade were traced at successive stations. The uppermost row follows the petiole, the lowermost row the apex. All rows sample inside the photographed edge. The chart fills the margins so the filtered edge retains leaf pigment.

RGB stores relative pigment in linear data channels, with 128 near the mean. The bake decodes source sRGB, subtracts broad exposure in log space and compresses bright high-frequency flecks. Alpha stores a lightly smoothed, band-limited relief estimate from registered tissue tone. Height, surface roughness and transmission are approximations. The lens and single illumination direction limit recovery of pigment independent of specular reflection.

The reproducible CPU bake downloads the two originals and verifies their SHA-256 hashes. Requires Python, Pillow, NumPy and curl.

```sh
python scripts/shrub-study/bake-leaf-tissue.py --out assets/bushes --source-dir .tmp/leaf-donors --proof .tmp/leaf-registration.jpg
```
