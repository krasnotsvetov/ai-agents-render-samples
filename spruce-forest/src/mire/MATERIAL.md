# Raised Sphagnum and wet peat

The living carpet follows the same per-vertex moss and cover weights as the physical cushions. Near the player, bent world-space charts show clusters of small branches around their central growing tips. The chart spans 23.5 cm, with about sixteen growing tips across it. On the lower, uncolonized parts of the mire the material exposes dark humic sediment, punctuated with residual curved plant fibres. Increasing the fibre content increases both diffuse reflectance and roughness. The ground mesh supplies the large-scale normals. Mipmapped tangent normals supply the pores, leaves and fibres at walking distance.

## Source and reproduction

The two bundled maps in `assets/contact/mire-*.png` use a photograph of *Sphagnum papillosum* by Yuri Ischenko, taken in 2020 and published under Creative Commons Attribution 4.0 International. The bake transforms cropped shoot clusters, suppresses broad lighting gradients, compresses highlights, recolours tissue and estimates local slope from the photograph. The peat fibre pattern is procedural. The normal reconstruction is an estimate from one photograph. [Original and credit](https://commons.wikimedia.org/wiki/File:Sphagnum_papillosum_3.jpg) · [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)

Download the original photograph and run the bake from the repository root with Python, Pillow, NumPy and SciPy installed.

```sh
curl -L 'https://upload.wikimedia.org/wikipedia/commons/1/1f/Sphagnum_papillosum_3.jpg' -o .tmp/sphagnum-papillosum.jpg
python scripts/mire/bake-material.py .tmp/sphagnum-papillosum.jpg
```

The reproducible seed lays out 272 registered source crops with interlocking margins. Colour RGB holds the moss pigment in sRGB. Colour alpha holds a linear peat-fibre signal. Properties RG and BA encode signed tangent normals of moss and peat, respectively. Both maps use the existing material arrays, and the renderer binds the additional layer only for active mire scenes. The moss-shoot and peat-fibre channels share a chart and have separately filtered normals. Blends retain the sediment's lower roughness at glancing incidence.

The Helsinki field guide shows bronze, yellow-green and red-brown moss carpets and contrasts the drier hummocks with hollow and pool assemblages. The UBC macro series shows the tightly overlapping short upper branches and papery, rounded branch tips. Both served as visual references. [Laine et al., *Sphagnum Mosses*, pp. 16–17 and 24 onward](https://blogs.helsinki.fi/peatlanders/files/2018/09/Esite_Sphagnum1.pdf) · [UBC, *Sphagnum papillosum*](https://blogs.ubc.ca/biology321/?page_id=2826)

The close tier adds seeded colonies of 12 to 24 physically modelled moss heads. Each head has a raised central bud and five to seven curved branch ends with convex flanks. Growth favours live moss tops and breaks up across the wetter fringe. Every head has a buried branch base on the finished terrain. The spatial index selects local colonies for the visible pass. Their geometry settles into the underlying carpet between 1.5 and 3.55 m at the reference field of view. Both use the same pigment chart at the same world location. Fine papery leaf scales remain photographic at close range. At distances beyond the close tier the large hummocks still occlude one another and the filtered pigment and normals describe the smaller heads.
