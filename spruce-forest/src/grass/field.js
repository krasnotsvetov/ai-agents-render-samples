import { SOIL } from '../soilFlags.js';
// Grass habitat field. One CPU bake per world from the shared terrain fields
// (crown litter cover, canopy, moss, stems, later the road), sampled by the
// GPU population pass. Channels (rgba8): density, height scale, dead fraction,
// shade. A second r32float grid stores the exact mesh ground height.
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function hash(x, z, seed) {
  let k = Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1) ^ seed;
  k = Math.imul(k ^ (k >>> 15), 0x85ebca6b); k = Math.imul(k ^ (k >>> 13), 0xc2b2ae35);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
}
function noise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const a = fx * fx * (3 - 2 * fx), b = fz * fz * (3 - 2 * fz);
  const h00 = hash(ix, iz, seed), h10 = hash(ix + 1, iz, seed), h01 = hash(ix, iz + 1, seed), h11 = hash(ix + 1, iz + 1, seed);
  return (h00 + (h10 - h00) * a) * (1 - b) + (h01 + (h11 - h01) * a) * b;
}
// Rotated octaves avoid axis-aligned stand outlines.
function fbm(x, z, seed) {
  const u = .8 * x + .6 * z, v = -.6 * x + .8 * z;
  return .55 * noise(x, z, seed) + .30 * noise(2.03 * u, 2.03 * v, seed + 7) + .15 * noise(4.1 * x, 4.1 * z, seed + 13);
}

export function grassHabitat({seed, half, trees, sampleStamp, mossAt, sampleSoil = null, road = null, densityAt, coverAt, grassExcluded}) {
  const stems = trees.map(t => ({x: t.x ?? 0, z: t.z ?? 0, r: .5 * (t.scale ?? 1)}));
  const cell = 6, buckets = new Map();
  for (const s of stems) {
    const k = Math.floor(s.x / cell) + ',' + Math.floor(s.z / cell);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }
  const near = (x, z) => {
    let d = Infinity, r = .5;
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const s of buckets.get((cx + i) + ',' + (cz + j)) ?? []) {
        const e = Math.hypot(x - s.x, z - s.z) - s.r;
        if (e < d) { d = e; r = s.r; }
      }
    return d;
  };
  return function habitat(x, z) {
    const st = sampleStamp(x, z);
    const lane = road?.sample(x, z) ?? null;
    // Shared soil field: duff, exposed mineral and authored pits suppress grass.
    const soil = sampleSoil ? sampleSoil(x, z, st, lane ?? undefined) : null;
    const soilGrass = soil ? soil.grassDensity : 1;
    const inside = Math.max(Math.abs(x), Math.abs(z)) < half - .2;
    // Outside the scanned floor a noise moss keeps the same patch statistics,
    // so the sward does not change character at the playable edge.
    const pseudo = .85 * smooth(.35, .75, noise(x * .37 + 3.1, z * .37, seed + 191));
    const edge = smooth(-1.5, 2.5, Math.max(Math.abs(x), Math.abs(z)) - half);
    const moss = (inside && mossAt ? mossAt(x, z, .25) : 0) * (1 - edge) + pseudo * edge;
    // Stands at several metres, gaps and thinner swards within them.
    const stand = fbm(x * .085, z * .085, seed + 101);
    const local = noise(x * .42 + .3 * stand, z * .42, seed + 131);
    const fine = noise(x * 1.3, z * 1.3, seed + 151);
    const light = 1 - clamp(st.canopy);
    // Fine grasses need light; Deschampsia persists in light shade.
    const shadeSuit = smooth(.08, .62, light);
    const litter = 1 - smooth(.30, .92, st.cover);
    const mossFactor = 1 - .7 * smooth(.3, .75, moss);
    const patch = smooth(.40, .56, .62 * stand + .26 * local + .12 * fine);
    let density = (.07 + .93 * patch) * shadeSuit * litter * mossFactor;
    const stem = near(x, z);
    // Exclusions that also bound an authored target cover.
    let keep = smooth(.05, .75, stem);
    density *= keep;
    let height = .78 + .42 * local + .30 * (1 - light) * shadeSuit;
    let dead = .10 + .45 * smooth(.45, .85, noise(x * .21, z * .21, seed + 171)) + .15 * smooth(.6, 1, light) * fine;
    if (lane) {
      // Shared road field: bare compacted ruts, a short grassy crown strip
      // where the field allows it, and rank, taller, strawier verges in the
      // open light along the running edge.
      const ed = lane.edgeDistance;
      const verge = smooth(-.15, .35, ed) * (1 - smooth(1.4, 3.2, ed));
      const bed = lane.bed ?? 0;
      density = density * (1 - bed) + bed * .95 * lane.grassDensity;
      const tread = lane.grassDensity > .5 ? 1 : smooth(.02, .5, lane.grassDensity);
      density *= tread;
      keep *= ((1 - bed) + bed * .95 * lane.grassDensity) * tread;
      density = Math.max(density, verge * .82 * shadeSuit * litter * lane.grassDensity);
      height = height * (1 - .55 * bed) + .55 * verge * shadeSuit;
      dead += .22 * verge + .15 * bed;
      if(lane.crush>0) {
        const pressed=smooth(.22,.80,lane.crush);
        height+=pressed*(.12-height);
        dead+=.15*pressed;
      }
    }
    density *= soilGrass * (densityAt?.(x, z) ?? 1);
    dead += soil?.dead ?? 0;
    // A painted meadow can increase cover on a rim or toe. Freshly
    // exposed channel faces have no rooting medium for its sward.
    if (soil?.landform?.form) keep *= 1 - soil.landform.exposedSoil;
    if (coverAt) density += keep * (1-smooth(.06,.68,soil?.mireWeight??0)) * coverAt(x, z);
    if ((soil?.landform?.form && soil.landform.exposedSoil >= .85) || grassExcluded?.(x, z)) density = 0;
    return [clamp(density), clamp(height / 2), clamp(dead), clamp(1 - light)];
  };
}

// The margin carries the baked habitat under the far grass layer (GRASS_FAR).
export const GRASS_FIELD_MARGIN = 108;
function fieldDimensions(half, margin = GRASS_FIELD_MARGIN) {
  const extent = half + margin;
  // Keep the 0.5 m habitat pitch through forest100 (extent ~203 m): a
  // coarser pitch blurs bare wheel ruts and lets grass root in them.
  const dStep = extent > 260 ? .75 : .5, hStep = extent > 260 ? .35 : .25;
  return {extent, dStep, hStep, dn:Math.ceil(2 * extent / dStep) + 1, hn:Math.ceil(2 * extent / hStep) + 1};
}

// Check the dimensions before allocating the CPU bake or replacing a live
// canvas. These are limits of the requested device and its bound resources.
export function checkGrassFieldExtent(half, limits) {
  const {dn, hn} = fieldDimensions(half);
  if (hn > limits.maxTextureDimension2D)
    throw new RangeError('Grass support needs a ' + hn + ' × ' + hn +
      ' texture. This device supports a side of ' + limits.maxTextureDimension2D +
      '. Reduce the authored extent or set grass.enabled to false.');
  const bytes = 16 + 4 * dn * dn;
  if (bytes > limits.maxStorageBufferBindingSize)
    throw new RangeError('Grass cover needs ' + bytes + ' bytes. This device supports ' +
      limits.maxStorageBufferBindingSize + ' bytes per storage binding. Reduce the authored extent or disable grass.');
}

// Restrict expensive soil queries to support texels beside registered wheel
// spans. A hard mask covers the part of a tyre bed on which the soil field
// allows no growth. It still leaves the independently authored crown and
// shoulders available to both grass populations.
function markWheelCores(road,mask,extent,step,size) {
  const support=step*.5+.066; // half a support texel + tiller cell jitter and root spread
  const reach=1.1+support, limit=extent+reach;
  const {tyres}=road.trafficPlan({minX:-limit,minZ:-limit,maxX:limit,maxZ:limit});
  const candidates=new Set();
  for(const line of tyres)for(let k=1;k<line.points.length;k++) {
    if(Math.max(line.strengths[k-1],line.strengths[k])<.80)continue;
    const [x,z]=line.points[k-1],[u,v]=line.points[k];
    const startX=Math.max(0,Math.ceil((Math.min(x,u)-reach+extent)/step));
    const endX=Math.min(size-1,Math.floor((Math.max(x,u)+reach+extent)/step));
    const startZ=Math.max(0,Math.ceil((Math.min(z,v)-reach+extent)/step));
    const endZ=Math.min(size-1,Math.floor((Math.max(z,v)+reach+extent)/step));
    for(let j=startZ;j<=endZ;j++)for(let i=startX;i<=endX;i++)candidates.add(j*size+i);
  }
  // Sample the reachable root footprint at <= 5 cm spacing. Include half
  // a sample interval at the boundary, conserving thin diagonal margins.
  const n=Math.ceil((2*support+.05)/.05),radius=support+.025;
  for(const k of candidates) {
    if(mask[k])continue;
    const x=(k%size)*step-extent, z=Math.floor(k/size)*step-extent;
    for(let j=0;j<=n && !mask[k];j++)for(let i=0;i<=n;i++) {
      const soil=road.sample(x+radius*(2*i/n-1),z+radius*(2*j/n-1));
      if(soil.wear>=.80 && soil.grassDensity<=.00001) {mask[k]=1;break;}
    }
  }
}

// Bake the habitat and terrain height grids at the pitches used by both CPU
// inspection and GPU bilinear filtering.
export function bakeGrassField({seed, half, margin = GRASS_FIELD_MARGIN, trees, sampleStamp, mossAt, sampleSoil, groundHeight, road, densityAt, coverAt, grassExcluded}) {
  const habitat = grassHabitat({seed, half, trees, sampleStamp, mossAt, sampleSoil, road, densityAt, coverAt, grassExcluded});
  const {extent, dStep, hStep, dn, hn} = fieldDimensions(half, margin);
  const density = new Uint8Array(dn * dn * 4);
  for (let j = 0; j < dn; j++) for (let i = 0; i < dn; i++) {
    const v = habitat(-extent + i * dStep, -extent + j * dStep), o = 4 * (j * dn + i);
    for (let k = 0; k < 4; k++) density[o + k] = Math.round(255 * v[k]);
  }
  const height = new Float32Array(hn * hn);
  // Nearest sampling this byte map protects every root within the support
  // texel and offsets within a 12 cm tiller cell (or a 6 cm tussock). It prevents
  // bilinear habitat interpolation from growing stems back into thin solids.
  const tyres=road?.profile==='woodland' && road.trafficPlan;
  const exclusions = grassExcluded || tyres ? new Uint8Array(hn * hn) : null;
  const padding = hStep * Math.SQRT1_2 + .12 * Math.SQRT1_2 + .006;
  for (let j = 0; j < hn; j++) for (let i = 0; i < hn; i++) {
    const x = -extent + i * hStep, z = -extent + j * hStep, k = j * hn + i;
    height[k] = groundHeight(x, z);
    if (grassExcluded?.(x, z, padding)) exclusions[k] = 1;
  }
  if(tyres)markWheelCores(road,exclusions,extent,hStep,hn);
  return {seed, extent, density, densitySize: dn, densityStep: dStep, height, heightSize: hn, heightStep: hStep, exclusions, habitat};
}

// Bind the finished, seated prop projections and the stripped pit floor before
// baking either the live field or a draft grass region. Padding is in metres.
export function setGroundGrassExclusions(terrain, solids, uproots) {
  const hasSolids = solids?.size > 0;
  const hasPits = !!uproots?.pits.length;
  if (hasSolids || hasPits) {
    terrain.grassExcluded = (x, z, padding = 0) =>
      (hasSolids && solids.intersects(x, z, padding)) || (hasPits && uproots.grassExcluded(x, z, padding));
  } else {
    terrain.grassExcluded = null;
  }
}

// Production construction route shared by the standalone game and editor.
export function buildSceneGrassField(settings, terrain, trees, road) {
  if (settings.grass === false) return null;
  const {half, sampleStamp, mossAt, sampleSoil, groundHeight} = terrain;
  return bakeGrassField({seed:settings.grassRules?.seed ?? settings.seed, densityAt:settings.grassRules?.densityAt,
    coverAt:settings.grassRules?.coverAt, grassExcluded:terrain.grassExcluded, half, trees, road, sampleStamp, mossAt, sampleSoil, groundHeight});
}

// The same habitat for other grass rules on this world's terrain, stems and
// road, e.g. an editor's unapplied draft. Returns the final cover (0..1).
export function sceneGrassProbe(settings, terrain, trees, road) {
  return rules => {
    if (!rules.enabled) return () => 0;
    const habitat = grassHabitat({seed:rules.seed, half:terrain.half, trees, road, sampleStamp:terrain.sampleStamp,
      mossAt:terrain.mossAt, sampleSoil:terrain.sampleSoil, densityAt:rules.densityAt, coverAt:rules.coverAt, grassExcluded:terrain.grassExcluded});
    return (x, z) => habitat(x, z)[0];
  };
}

// Storage-buffer copy of the habitat for terrain shading (shared material
// field). Header (16 words): grass [extent, step, size, enabled], substrate
// [enabled, fine extent, step, size, offset, coarse extent, step, size,
// offset], and optional far canopy [extent, step, offset]. The grids follow
// in header order. Far canopy occupancy uses the red byte of each word.
// 0-15: grass density, substrate levels and far canopy; 16-23: the landform
// material grid (src/landformMaterial.js); 24: relief-faced banks present.
const HEADER = 25;
export function packGrassCover(field, substrate = null, farCanopy = null, landform = null) {
  const n = field ? field.densitySize : 0;
  const levels = substrate?.levels ?? [];
  const out = new Uint32Array(HEADER + n * n + levels.reduce((t, l) => t + l.n * l.n, 0) + (farCanopy?.cover.length ?? 0) + (landform?.words.length ?? 0) + (landform?.peatWords?.length ?? 0) + (landform?.cutWords?.length ?? 0) + 1);
  const head = new Float32Array(out.buffer, 0, HEADER);
  head.set(field ? [field.extent, field.densityStep, n, 1] : [1, 1, 1, 0]);
  if (field) out.set(new Uint32Array(field.density.buffer, field.density.byteOffset, n * n), HEADER);
  let offset = HEADER + n * n;
  if (levels.length === 2) {
    head[4] = 1;
    levels.forEach((l, k) => { head.set([l.extent, l.step, l.n, offset], 5 + 4 * k); out.set(l.words, offset); offset += l.n * l.n; });
  }
  if (farCanopy) {
    head.set([farCanopy.extent, farCanopy.step, offset], 13);
    out.set(farCanopy.cover, offset);
    offset += farCanopy.cover.length;
  }
  if (landform) {
    const cutOffset = offset + landform.words.length + (landform.peatWords?.length ?? 0);
    // A folded ravine uses the high bit for cut membership and the lower
    // seven for the surveyed bank. The signed offset selects that encoding.
    const cutMode = landform.cutWords ? (landform.hasErosion ? -cutOffset : cutOffset) : landform.hasCuts ? 2 : 1;
    head.set([landform.minX, landform.minZ, landform.step, landform.nx, landform.nz, offset, cutMode], 16);
    if (landform.cutWords) out.set(landform.cutWords, cutOffset);
    out.set(landform.words, offset);
    if (landform.relief) head[24] = 1;
    if (landform.peatWords) {
      head[23] = offset + landform.words.length;
      out.set(landform.peatWords, offset + landform.words.length);
    }
  }
  return out;
}

// Only a site with backdrop trees needs their distant cover lookup.
export const grassCoverShader = (farCanopy=false) => /* wgsl */ `
@group(1) @binding(22) var<storage,read> grassCover:array<u32>;
fn coverHeader(k:u32)->f32 {return bitcast<f32>(grassCover[k]);}
fn coverGrid(xz:vec2f,extent:f32,step:f32,n:i32,offset:i32)->vec4f {
  let q=clamp((xz+extent)/step,vec2f(0),vec2f(f32(n-1))-.001);
  let i=vec2i(floor(q)); let f=q-floor(q); let o=offset+i.y*n+i.x;
  let a=unpack4x8unorm(grassCover[o]); let b=unpack4x8unorm(grassCover[o+1]);
  let c=unpack4x8unorm(grassCover[o+n]); let d=unpack4x8unorm(grassCover[o+n+1]);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
fn turfHash(p:vec2i)->f32 {
  var h=(bitcast<u32>(p.x)*0x27d4eb2du)^(bitcast<u32>(p.y)*0x165667b1u);
  h=(h^(h>>15u))*0x85ebca6bu; h=(h^(h>>13u))*0xc2b2ae35u;
  return f32((h^(h>>16u))>>8u)*(1.0/16777216.0);
}
fn turfNoise(p:vec2f)->f32 {
  let i=vec2i(floor(p)); let f=p-floor(p); let u=f*f*(3.0-2.0*f);
  return mix(mix(turfHash(i),turfHash(i+vec2i(1,0)),u.x),mix(turfHash(i+vec2i(0,1)),turfHash(i+vec2i(1,1)),u.x),u.y);
}
// Open meadow beyond the baked field: stands, gaps and straw patches at
// tens of metres, so distant slopes keep the sward's structure.
fn ${farCanopy?'openMeadow':'meadowHabitat'}(xz:vec2f)->vec4f {
  let a=turfNoise(xz*.045)*.65+turfNoise(xz*.13+3.7)*.35;
  let b=turfNoise(xz*.06+11.3)*.7+turfNoise(xz*.21)*.3;
  return vec4f(.15+.8*smoothstep(.30,.62,a),.45+.2*b,.10+.35*smoothstep(.45,.85,b),0);
}
${farCanopy ? `fn meadowHabitat(xz:vec2f)->vec4f {
  let half=coverHeader(13u); let step=coverHeader(14u);
  let shade=coverGrid(xz,half,step,i32(round(2.0*half/step))+1,i32(coverHeader(15u))).x;
  var meadow=openMeadow(xz);
  meadow.x*=1.0-shade; meadow.w=shade;
  return meadow;
}
` : ''}fn grassHabitatAt(xz:vec2f)->vec4f {
  if(coverHeader(3u)==0.0){return vec4f(0);}
  let extent=coverHeader(0u);
  let edge=max(abs(xz.x),abs(xz.y));
  let outside=smoothstep(extent-12.0,extent-1.0,edge);
  if(outside>=1.0){return substrateHabitat(meadowHabitat(xz),xz,1.0);}
  let v=coverGrid(xz,extent,coverHeader(1u),i32(coverHeader(2u)),${HEADER});
  return substrateHabitat(mix(v,meadowHabitat(xz),outside),xz,outside);
}
// Outside the baked habitat (or everywhere when the habitat ignores the
// substrate) the sward still thins over moss, lichen and humus and turns
// strawy over thatch, so far blades and turf keep the substrate mosaic.
fn substrateHabitat(habitat:vec4f,xz:vec2f,outside:f32)->vec4f {
  let k=${SOIL.grass ? 'outside' : '0.0'};
  if(coverHeader(4u)==0.0 || k<=0.0){return habitat;}
  let w=substrateAt(xz);
  var h=habitat;
  h.x*=mix(1.0,clamp(1.0-.85*w.x-.9*w.y-.8*w.z,0.0,1.0),k);
  h.z=mix(h.z,min(1.0,h.z+.45*w.w),k);
  return h;
}
// Stand colour: hair-grass stands are yellower, sod bluer; straw patches
// follow the dead fraction. Shared by far blades and the turf.
fn grassStandTone(xz:vec2f)->f32 {return turfNoise(xz*.23+5.1)*.6+turfNoise(xz*.071)*.4;}
fn grassMass(h:vec4f,xz:vec2f)->vec3f {
  let t=grassStandTone(xz);
  let live=mix(mix(vec3f(.050,.084,.032),vec3f(.068,.098,.030),t),vec3f(.046,.080,.030),h.w);
  return mix(live,vec3f(.19,.155,.095),.6*h.z);
}
struct Turf { albedo:vec3f, ao:f32, sun:f32 }
// Aggregate self-shading of the sward as seen from the eye, shared by the
// turf and the blades: up close the soil and leaf bases between blades are
// visible and dark; with distance the view grazes the sunlit canopy top, so
// the aggregate brightens. Returns (sun, ambient) multipliers.
fn swardShade(density:f32,d:f32)->vec2f {
  let seen=smoothstep(1.5,9.0,d);
  return vec2f(mix(1.0,mix(.48,.86,seen),density),mix(1.0,mix(.72,.90,seen),density));
}
// 0 on the fine substrate level (metre patches), 1 on the coarse level
// (expected shares of each substrate).
fn substrateCoarse(xz:vec2f)->f32 {
  let fineExtent=coverHeader(5u);
  return smoothstep(fineExtent-14.0,fineExtent-2.0,max(abs(xz.x),abs(xz.y)));
}
// Substrate weights (moss carpet, lichen, bare humus, dry thatch); zero
// when the mosaic is disabled. The coarse level continues to the hills.
fn substrateAt(xz:vec2f)->vec4f {
  if(coverHeader(4u)==0.0){return vec4f(0);}
  let fineExtent=coverHeader(5u);
  let coarse=coverGrid(xz,coverHeader(9u),coverHeader(10u),i32(coverHeader(11u)),i32(coverHeader(12u)));
  let edge=max(abs(xz.x),abs(xz.y));
  let blend=smoothstep(fineExtent-14.0,fineExtent-2.0,edge);
  if(blend>=1.0){return coarse;}
  let fine=coverGrid(xz,fineExtent,coverHeader(6u),i32(coverHeader(7u)),i32(coverHeader(8u)));
  return mix(fine,coarse,blend);
}
// Unresolved sward over the soil: blades fade out between start and end
// while the turf takes on the population's mean reflectance; under the
// rendered blades the soil darkens and is shaded by the leaves above it.
fn grassTurf(albedo:vec3f,world:vec3f,start:f32,end:f32)->Turf {
  let h=grassHabitatAt(world.xz);
  let d=length(world-frame.eyeTime.xyz);
  let far=smoothstep(start,end,d)${SOIL.diag&1 ? '*0.0' : ''};
  let near=1.0-smoothstep(4.0,end,d);
  let ground=albedo*mix(1.0,.72,h.x*near);
  // The resolved sward shades itself (leaf AO, sun lost between blades);
  // the unresolved turf keeps that aggregate so the far value matches.
  let shade=swardShade(h.x,d);
  return Turf(mix(ground,grassMass(h,world.xz),h.x*.92*far),shade.y,shade.x);
}
`;

export const grassCoverWGSL = grassCoverShader(false);
