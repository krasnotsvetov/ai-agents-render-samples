# GPU texture payloads

Each DDS file contains a DX10 BC7 texture and its complete 12-level mip chain. The three surface arrays use the same bark, woodland soil, duff, stony shoulder and compacted tread layer order as the engine. Color uses DXGI BC7_UNORM_SRGB. Normal and packed material data use BC7_UNORM. Surface photographs, licenses and preprocessing are documented in the [scan credits](../surfaces/SOURCES.md). The foliage atlas comes from this repository's procedural spruce shoot baker in the source kit (`scripts/bake-foliage.mjs`).

The offline BC7 baker in the source kit (`scripts/bake-static-maps.py`) uses Intel's CPU [ISPC Texture Compressor](https://github.com/GameTechDev/ISPCTextureCompressor) through the MIT-licensed [ispc_texcomp bindings](https://github.com/K0lb3/ispc_texcomp_py). It independently decodes each mip using [texture2ddecoder](https://github.com/K0lb3/texture2ddecoder) for measurements. The distributed DDS files contain the encoded project textures. The regular site build copies the checked-in assets and requires no encoder.

After rebaking an input atlas or surface, run the matching command from the repository root. The optional JSON report contains each source SHA-256, encoded-channel PSNR, angular error on normals and foliage coverage drift at every level.

```sh
python -m pip install Pillow numpy ispc_texcomp==1.0.1 texture2ddecoder==1.0.6
python scripts/bake-static-maps.py --group surfaces --report surfaces-quality.json
python scripts/bake-static-maps.py --group foliage --report foliage-quality.json
```

Mip generation averages radiance in linear color space and preserves average covered area in the foliage alpha channel. Covered area weights foliage radiance, mean tangent vectors and roughness. Fully transparent areas retain the source atlas's color dilation. Normal vectors remain in floating point during reduction and are normalized when each level is encoded. Material data use linear arithmetic means. Encoder profiles are `slow` for the scanned RGB channels and `alpha_slow` for the RGBA foliage textures.

With BC support, the 17 two-dimensional slices require 90.67 MiB including the smallest block-padded levels. The original, uncompressed RGBA path requires 362.67 MiB. Both paths use the same filtering and material bindings.
