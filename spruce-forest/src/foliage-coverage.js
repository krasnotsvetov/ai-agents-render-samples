// Use this mask in a 4×-MSAA fragment output with fixed-function A2C disabled.
// A stable primitive seed separates the coverage of overlapping sparse shoots.
// At alpha=.25 four layers then present the expected (1-.75^4) coverage rather
// than repeatedly hitting the same one of the pixel's four visibility samples.
export const FOLIAGE_COVERAGE_WGSL = /* wgsl */ `
fn foliageHash(value: u32) -> u32 {
  var x = value ^ (value >> 16u);
  x *= 0x7feb352du;
  x = (x ^ (x >> 15u)) * 0x846ca68bu;
  return x ^ (x >> 16u);
}
fn coverageLayer(seed:u32)->u32 {return seed^(u32(frame.screen.z)*0x9e3779b1u);}
fn foliageMask4(alpha: f32, pixel: vec2u, layer: u32) -> u32 {
  if (alpha >= 1.0) { return 15u; }
  if (alpha <= 0.0) { return 0u; }
  let basis = foliageHash(layer);
  let p = pixel + vec2u(basis, basis >> 4u);
  // Spatial stratification rounds fractional sample counts without an alpha cutoff.
  let q = p.x ^ p.y;
  let bayer = ((q & 1u) << 3u) | ((p.y & 1u) << 2u) |
              (q & 2u) | ((p.y >> 1u) & 1u);
  let count = u32(4.0 * alpha + (f32(bayer) + 0.5) / 16.0);
  if (count == 0u) { return 0u; }
  if (count >= 4u) { return 15u; }
  let h = foliageHash(basis ^ ((pixel.x & 7u) + 8u * (pixel.y & 7u)));
  let first = h & 3u;
  let bit = 1u << first;
  if (count == 1u) { return bit; }
  let second = (first + 1u + ((h >> 2u) % 3u)) & 3u;
  let pair = bit | (1u << second);
  if (count == 2u) { return pair; }
  let rest = 15u ^ pair;
  let low = rest & (~rest + 1u);
  return pair | select(low, rest ^ low, (h & 0x80000000u) != 0u);
}
`;
