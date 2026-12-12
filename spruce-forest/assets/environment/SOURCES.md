# Daylight probe

Greg Zaal photographed **Kloofendal 48d Partly Cloudy**, and Jarod Guest edited its sky-only version. Poly Haven releases the HDR under CC0. The panorama contains a clear solar core at 47.99° elevation. [Source asset](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) · [License](https://polyhaven.com/license)

The CPU bake reads the 1K Radiance HDR, SHA-256 `fd94c84997b8a3c353b62c2125a9b44e19509956986a126e472684432a02d798`. A sample of the surrounding sky replaces the solar disk. The renderer evaluates direct sun separately with shadow maps. The bake aligns the glow with the scene sun, models the reflected lower hemisphere as forest-floor bounce, and normalizes upward diffuse luminance to 0.62 in scene units. [Source HDR](https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_48d_partly_cloudy_puresky_1k.hdr)

`kloofendal.env` contains a 256-pixel half-float cubemap, nine cosine-convolved spherical-harmonic coefficients and a 128 × 128 half-float split-sum DFG lookup. Cube levels 1–8 are independently convolved by GGX importance sampling. The DFG integrates the same height-correlated Smith visibility used by the direct-light shader.

To regenerate, run `python scripts/bake-environment.py` with NumPy, FFmpeg and curl installed. The normal static-site build uses the checked-in bake.
