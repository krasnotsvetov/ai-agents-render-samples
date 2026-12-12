# Norway spruce shoot measurements

Oleksandr Borysenko, Petr Lukeš, Tomáš Hanousek, Lucie Homolová, Růžena Janoutová, Mirjam Uusõue, Steffen Noe and Jan Pisek published *A dataset of detailed 3-dimensional surface geometry, optical properties of Scots pine and Norway spruce shoots*, version 1 (2025). They acquired aligned needle and twig surfaces using blue-light photogrammetry at sites in Czechia and Estonia. The runtime shoot layouts and optical colors are adaptations of the Norway spruce subset. [Original dataset](https://doi.org/10.17632/h39f9t7fjg.1) · [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)

| Sample | Crown position and age | Stem length | Fitted blades | Median blade length |
|---|---|---:|---:|---:|
| CZ2_0T | Upper, current year | 56.55 mm | 88 | 13.9 mm |
| CZ2_0B | Lower, current year | 44.85 mm | 76 | 13.0 mm |
| CZ2_2B | Lower, two years | 73.75 mm | 104 | 16.3 mm |
| EE1_1B | Lower, one year | 49.80 mm | 81 | 8.2 mm |
| CZ1_0B | Lower, current year | 60.28 mm | 121 | 11.8 mm |
| CZ1_1T | Upper, one year | 61.75 mm | 147 | 9.1 mm |

The offline fit finds connected needle surfaces and orients each one from its woody insertion toward its tip. It discards small fragments and components with ambiguous dimensions. The fitter stores the insertion angle and distance along the mother twig, axial shape and transverse dimensions of each blade. The meshes in the playground use these measurements on procedurally grown twigs. Rebuilding the compact layout module from the unzipped source data requires NumPy, SciPy, colour-science and PyMeshLab 2025.7.post1.

```sh
python scripts/fit-spruce-shoot.py /path/to/Norway_Spruce src/foliage-scans.js
node scripts/bake-foliage.mjs
python scripts/bake-static-maps.py --group foliage
```

The fitter integrates the published 1 nm reflectance spectra over 400–780 nm under standard D65 daylight using the CIE 1931 two-degree observer, then transforms XYZ to linear sRGB. Across all 18 spruce samples, median needle reflectance is (0.085, 0.114, 0.062) and median woody reflectance is (0.212, 0.126, 0.067). The renderer reserves part of needle reflectance for the cuticular highlight and models the visible stomatal bands separately.

The same integration over the published needle transmittance spectra gives median red and green factors of 0.052 and 0.103. The model uses 0.004 for blue after conversion to display primaries. It uses this spectrum for opposite-side illumination in both live shading and the forest capture.

Across the nine upper-crown samples, spiral insertions often produced a comb-shaped blade distribution. For CZ2_0T, counting around the twig's four axial quadrants gave 26/23/21/18 insertions and 25/29/18/16 root-to-tip transverse directions. Two other current upper-crown shoots, CZ1_0T and EE1_0T, had corresponding blade-direction counts of 22/76/11/7 and 36/35/21/21. Each sample uses the fitter's budward Z and principal transverse X frame. The sun-exposed template favors CZ2_0T on terminal growth. It varies the rotation of the needle ranks among daughter shoots while retaining the broad plan of the branch. Shaded templates keep closer alignment among the ranks.

## Reduced scan surfaces

Close foliage uses each accepted blade's measured mesh. The offline fitter uses PyMeshLab 2025.7.post1 to close source scan holes and reduce each surface toward 16 triangles with topology-preserving quadric edge collapses. It quantizes shoot-local offsets to 0.01 mm and keeps normals and tissue coordinates at each vertex. To attach the reduced blade, the generator extends its basal face into the woody twig, forming a triangular cushion with a buried heel.

The reduction shrinks the transverse profile. A CPU raster comparison against the original scans from 22 orthographic views calibrated a 1.22× restoration about the curved blade centerline. The compact five-vertex mesh uses a separate breadth multiplier for each of the six source shoots. The calibration measures binary projected area at 32 pixels per millimetre in matching poses.

## Needle packing and bud profiles

Across all eighteen Norway spruce specimens, the fitted needle counts range from 12.4 to 23.8 per centimetre of woody axis. The retained components account for 91.5–100.0% of each specimen’s measured needle surface area. Lower-crown CZ1_0B provides a particularly dense, broad current flush with 20.1 needles/cm. Its transverse directional second moment is 0.134, compared with 0.288 for CZ2_0T, where zero denotes the absence of a two-ranked bias. The CZ1_0B needles also lean predominantly toward one side. Upper-crown CZ1_1T supplies 23.8 shorter needles/cm on the previous year’s extension. The four earlier specimens remain in the library. Real shoots within the dataset include upward and comb-like distributions alongside these broader forms.

On the two newest sections, insertions follow the original physical axial pitch. The model ends the specimen at its bud and crops its basal interval on short flushes. A longer flush extends the same measured pattern from a rotated adjoining interval. The older portions of a mother branch have progressively fewer surviving blades. For the new specimens, 22-view raster comparisons give the compact blade breadth multipliers 1.82 and 1.63 in the order shown above.

The fine lateral buds use radial profiles measured across six twig scan tips. The profile windows are 1.45–4.90 mm long and capture both nearly flush apices and developed buds. Their proportions and calibre follow the measured terminal growth and supporting twig. The main continuing shoot retains its larger structural bud socket.
