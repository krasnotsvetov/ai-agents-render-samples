// The backdrop has no root meshes or fine terrain patches. Deposit overlapping
// crowns into a metre-space grid shared by terrain, grass and the distant sod.
export function bakeFarCanopy(trees) {
  if (!trees?.length) return null;
  let extent = 1;
  for (const tree of trees)
    extent = Math.max(extent, Math.max(Math.abs(tree.x), Math.abs(tree.z)) + 11 * tree.scale + 4);
  const step = Math.max(2, Math.ceil(extent / 256));
  extent = Math.ceil(extent / step) * step;
  const n = 2 * extent / step + 1, cover = new Uint8Array(n * n);
  for (const tree of trees) {
    const radius = 8.5 * tree.scale, r = radius / step;
    const cx = (tree.x + extent) / step, cz = (tree.z + extent) / step;
    for (let j = Math.max(0, Math.ceil(cz-r)); j <= Math.min(n-1, Math.floor(cz+r)); j++)
      for (let i = Math.max(0, Math.ceil(cx-r)); i <= Math.min(n-1, Math.floor(cx+r)); i++) {
        const d2 = ((i-cx)**2 + (j-cz)**2) / (r*r);
        if (d2 >= 1) continue;
        const k = j*n+i;
        cover[k] += Math.round((255-cover[k]) * .84 * (1-d2)**2);
      }
  }
  function at(x,z) {
    const u = (x+extent)/step, v = (z+extent)/step;
    if (u < 0 || v < 0 || u >= n-1 || v >= n-1) return 0;
    const i = Math.floor(u), j = Math.floor(v), a = u-i, b = v-j, k = j*n+i;
    return ((1-b)*((1-a)*cover[k]+a*cover[k+1])+b*((1-a)*cover[k+n]+a*cover[k+n+1]))/255;
  }
  return {extent,step,n,cover,at};
}
