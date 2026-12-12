import {plantForest, standFootprint} from './stand.js';
import {TAU, rng} from './treeMath.js';
import {MAX_PLAYABLE_TREES, polygonArea, ringCount} from './treeDocument.js';
import {lakeNoise} from './lake.js';

// A polygonal paint or erase stroke may be concave. Include the boundary
// and, for erase strokes, the radius of a sampled basal root disc.
function shape(spec) {
  const p = spec.polygon;
  if (!p) return {
    area: Math.PI * spec.r ** 2,
    sample: random => annulus(random, spec.x, spec.z, 0, spec.r),
    intersects: (x, z, pad = 0) => Math.hypot(x - spec.x, z - spec.z) <= spec.r + pad,
  };
  const xs = p.map(v => v[0]), zs = p.map(v => v[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  function intersects(x, z, pad = 0) {
    if (x + pad < x0 || x - pad > x1 || z + pad < z0 || z - pad > z1) return false;
    let inside = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, az] = p[j], [bx, bz] = p[i];
      const dx = bx - ax, dz = bz - az, length2 = dx * dx + dz * dz;
      if ((az > z) !== (bz > z) && x < ax + dx * (z - az) / dz) inside = !inside;
      const t = length2 ? Math.max(0, Math.min(1, ((x-ax)*dx + (z-az)*dz) / length2)) : 0;
      if ((x-ax-t*dx)**2 + (z-az-t*dz)**2 <= pad*pad) return true;
    }
    return inside;
  }
  return {area: polygonArea(p), intersects, sample(random) {
    const x = x0 + (x1-x0)*random(), z = z0 + (z1-z0)*random();
    return intersects(x,z) ? [x,z] : null;
  }};
}

function annulus(random, x, z, inner, outer) {
  const r = Math.sqrt(inner*inner + random()*(outer*outer-inner*inner)), a = TAU*random();
  return [x + r*Math.cos(a), z + r*Math.sin(a)];
}

function sourceSeed(spec, worldSeed) {
  if (spec.seed !== undefined) return spec.seed;
  let h = worldSeed;
  for (const c of spec.id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  return h;
}

function specimen(x, z, random, spec, seed) {
  // Neighbours share some of the height of their cohort. Independent annual
  // growth, genotype, yaw and width keep distant ridgelines irregular.
  const cohort = lakeNoise(x/19, z/19, seed);
  const mix = spec.ageMix ?? {mature:.77, young:.17, recruit:.06};
  const mature = mix.mature ?? 0, young = mix.young ?? 0;
  const age = random()*(mature + young + (mix.recruit ?? 0));
  const bounds = age < mature ? [.72, 1.48] : age < mature+young ? [.32, .78] : [.10, .36];
  const lo = Math.max(spec.minScale ?? 0, bounds[0]), hi = Math.max(lo, bounds[1]);
  const scale = spec.scale ?? (lo + (hi-lo)*(.52*random()+.48*cohort));
  const prototypeIndex = scale < .30 ? 3 : scale < .65 ? 2 : random() < .46 ? 1 : random() < .6 ? 0 : 2;
  const shade = .8 + .29*random(), warm = random() - .5;
  return {x,z,scale,prototypeIndex,yaw:TAU*random(),widthX:.83+.37*random(),widthZ:.83+.37*random(),
    leanX:spec.lean?.[0] ?? (random()-.5)*.064, leanZ:spec.lean?.[1] ?? (random()-.5)*.064,
    tint:[shade*(1+.19*warm),shade,shade*(1-.23*warm)], spacing:.82+3.3*scale};
}

function stemGrid() {
  const cells = new Map(), cell = 8;
  function insert(t) {
    const key = Math.floor(t.x / cell) + ',' + Math.floor(t.z / cell);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(t);
  }
  function fits(t) {
    const i = Math.floor(t.x / cell), j = Math.floor(t.z / cell);
    for (let u = i-1; u <= i+1; u++) for (let v = j-1; v <= j+1; v++) {
      for (const q of cells.get(u + ',' + v) ?? []) {
        const sapling = t.prototypeIndex === 3 || q.prototypeIndex === 3;
        const distance = (sapling ? .27 : .5)*(q.spacing+t.spacing);
        if ((q.x-t.x)**2 + (q.z-t.z)**2 < distance**2) return false;
      }
    }
    return true;
  }
  return {insert, fits};
}

export function planAuthoredStand(section, count, seed, road, reserves, requestedCount, bogSites) {
  const {stand, farRing, instances = [], regions = [], exclude = []} = section;
  const center = stand?.center ?? [0,0], budget = requestedCount ?? stand?.count ?? MAX_PLAYABLE_TREES;
  const exclusion = exclude.map(shape), grid = stemGrid(), roots = standFootprint(seed);
  function fits(t, additional) {
    if (!grid.fits(t)) return false;
    const edge = road?.edgeDistanceAt?.(t.x,t.z) ?? road?.sample(t.x,t.z).edgeDistance ?? Infinity;
    if (edge < 1.5 + 2.3*t.scale) return false;
    if (bogSites) {
      const site = bogSites.site(t.x,t.z,.35*t.scale);
      if (!site.ok) return false;
      if (site.stunt) { t.scale *= site.stunt; t.stunted = true; }
    }
    const rim=t.bankRoots && reserves?.bankRootTest?.(t.x,t.z,t.scale);
    const blocked = (x,z,r) => (bogSites ? bogSites.blocked(x,z,r) : rim ? reserves.bankIntersects(x,z,r) : reserves?.intersects(x,z,r)) ||
      additional?.(x,z,r) || exclusion.some(s => s.intersects(x,z,r));
    const reach = roots.reach(t);
    return !blocked(t.x,t.z,.35*t.scale) &&
      !((bogSites?.near(t.x,t.z,reach) || blocked(t.x,t.z,reach)) && roots.visit(t,blocked));
  }
  const target = requestedCount ?? stand?.count ?? count;
  let trees;
  if (!instances.length && !regions.length && !exclusion.length && !stand?.center && !stand?.radius) {
    // Adding a backdrop alone must preserve every playable transform.
    trees = plantForest(target, seed, Math.min(target,4), road, reserves);
    trees.forEach(grid.insert);
  } else {
    trees = plantForest(1,seed,1);
    grid.insert(trees[0]);
    const add = t => {
      if (!fits(t)) return false;
      trees.push(t); grid.insert(t); return true;
    };
    for (const s of instances) {
      if (trees.length >= budget) break;
      const key = sourceSeed(s, seed);
      add({...specimen(s.x,s.z,rng(key),s,key), ...(s.bankRoots?{bankRoots:true}:{}), id:s.id});
    }
    for (const s of regions) {
      if (trees.length >= budget) break;
      const region = shape(s), key = sourceSeed(s,seed), random = rng(key);
      const count = Math.min(budget-trees.length, Math.round(region.area*s.density/100));
      let accepted = 0;
      for (let i=0; accepted<count && i<count*36; i++) {
        const p = region.sample(random);
        if (p && add({...specimen(...p,random,s,key),region:s.id})) accepted++;
      }
    }
    const stop = Math.min(budget, stand || requestedCount !== undefined ? target : trees.length + count - 1);
    if (!stand?.center && !stand?.radius && trees.length < stop) {
      // Each accepted fill tree passes fits() at its final bog stature.
      const stockReserves = bogSites ? {size:1,intersects:bogSites.blocked} : reserves;
      const stock = plantForest(target,seed,Math.min(target,4),road,stockReserves);
      for (const t of stock.slice(1)) {
        if (trees.length >= stop) break;
        add(t);
      }
    }
    if (trees.length < stop) {
      const key = seed ^ 0x4ab3e711, random = rng(key);
      const radius = stand?.radius ?? Math.max(12, Math.sqrt(38*target/Math.PI));
      const attempts = 64*(stop-trees.length);
      for (let i=0; i<attempts && trees.length<stop; i++) {
        const p = annulus(random,...center,0,radius);
        add(specimen(...p,random,{},key));
      }
    }
  }
  // Natural props and their excavation stamps have been committed by the
  // time this is called. Ring sites never displace a playable prop or tree.
  function plantRing(additional) {
    const far = [];
    if (!farRing || !farRing.density) return far;
    const key = farRing.seed ?? (seed ^ 0x78b344e1), random = rng(key), count = ringCount(farRing);
    const spec = {ageMix:{mature:.90,young:.1},minScale:.58};
    for (let i=0; far.length<count && i<count*24; i++) {
      const p = annulus(random,...center,farRing.inner,farRing.outer);
      const t = specimen(...p,random,spec,key);
      if (!fits(t,additional)) continue;
      t.farOnly = true;
      far.push(t); grid.insert(t);
    }
    return far;
  }
  return {trees, plantRing};
}
