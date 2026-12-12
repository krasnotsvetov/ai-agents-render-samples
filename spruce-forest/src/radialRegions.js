// Circle bounds prune distant paint without enumerating the world area of a
// region. The painter's order is independent of the spatial partition.
const empty = Object.freeze([]);

function buildIndex(regions) {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const {x,z,radius} of regions) {
    left = Math.min(left,x-radius);
    right = Math.max(right,x+radius);
    bottom = Math.min(bottom,z-radius);
    top = Math.max(top,z+radius);
  }
  const bounds = {left,bottom,right,top};
  if (regions.length <= 8) return {...bounds, regions};
  const axis = right-left >= top-bottom ? 'x' : 'z';
  regions.sort((a,b) => a[axis]-b[axis]);
  const mid = Math.floor(regions.length/2);
  return {...bounds, first: buildIndex(regions.slice(0,mid)), last: buildIndex(regions.slice(mid))};
}

function overlaps(node,x,z,hits,padding) {
  if (x < node.left-padding || x > node.right+padding || z < node.bottom-padding || z > node.top+padding) return;
  if (!node.regions) {
    overlaps(node.first,x,z,hits,padding);
    overlaps(node.last,x,z,hits,padding);
    return;
  }
  for (const region of node.regions) {
    const distance = Math.hypot(x-region.x,z-region.z);
    if (distance >= region.radius+padding) continue;
    const t = region.feather ? Math.min(1,(region.radius+padding-distance)/region.feather) : 1;
    hits.push({region, opacity: (region.strength ?? 1)*t*t*(3-2*t)});
  }
}

// Soil and grass supply validated JSON records. Clone every region once so
// subsequent edits to the author's document cannot change a mounted field.
export function createRegionQuery(regions = []) {
  const active = regions.filter(r => (r.strength ?? 1) > 0).map(region => Object.freeze(structuredClone(region)));
  if (!active.length) return () => empty;
  const order = new Map(active.map((region,i) => [region,i]));
  const root = buildIndex(active);
  return (x,z,padding=0) => {
    const hits = [];
    overlaps(root,x,z,hits,padding);
    if (hits.length > 1) hits.sort((a,b) => order.get(a.region)-order.get(b.region));
    return hits;
  };
}
