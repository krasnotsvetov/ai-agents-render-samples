import {BARK_REPEAT_METERS} from './treeMaterial.js';
import {SOIL} from './soilFlags.js';

// The three arrays use identical layer order. Color is uploaded as rgba8unorm-srgb,
// tangent normals and packed AO/roughness/height as rgba8unorm. The bake flips
// image rows so unflipped WebGPU uploads retain the scan's +V tangent convention.
export const SURFACES = ["bark", "ground", "duff", "road", "tread", "rock"].map((name, layer) => ({
  name,
  layer,
  color: `assets/surfaces/${name}-color.jpg`,
  normal: `assets/surfaces/${name}-normal.jpg`,
  armh: `assets/surfaces/${name}-armh.jpg`,
  repeatMeters: layer === 0 ? BARK_REPEAT_METERS : name === "road" ? 2.17 : name === "tread" ? .325 : name === "rock" ? 1.45 : 2,
}));

export const SURFACE_WGSL = /* wgsl */ `
// UV derivatives may be calculated before branching on a material ID. In
// particular, mirrored seam vertices need the actual sign of the UV Jacobian.
fn surfaceFrame(n0: vec3f, px: vec3f, py: vec3f, ux: vec2f, uy: vec2f) -> mat3x3f {
  let n = normalize(n0);
  let det = ux.x * uy.y - ux.y * uy.x;
  let orient = select(-1.0, 1.0, det >= 0.0);
  let dpdu = (uy.y * px - ux.y * py) * orient;
  let dpdv = (ux.x * py - uy.x * px) * orient;
  let rawT = dpdu - n * dot(n, dpdu);
  let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9);
  let t = normalize(select(cross(helper, n), rawT, dot(rawT, rawT) > 1e-22));
  let b = cross(n, t) * select(-1.0, 1.0, dot(cross(n, t), dpdv) >= 0.0);
  return mat3x3f(t, b, n);
}

// Hash without Sine, after David Hoskins (MIT License).
fn surfaceHash(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q = q + dot(q, q.yzx + vec3f(33.33));
  return fract((q.x + q.y) * q.z);
}
fn surfaceNoise(p: vec3f) -> f32 {
  let cell = floor(p);
  let t = fract(p);
  let w = t * t * (3.0 - 2.0 * t);
  let a = mix(surfaceHash(cell), surfaceHash(cell + vec3f(1,0,0)), w.x);
  let b = mix(surfaceHash(cell + vec3f(0,1,0)), surfaceHash(cell + vec3f(1,1,0)), w.x);
  let c = mix(surfaceHash(cell + vec3f(0,0,1)), surfaceHash(cell + vec3f(1,0,1)), w.x);
  let d = mix(surfaceHash(cell + vec3f(0,1,1)), surfaceHash(cell + vec3f(1,1,1)), w.x);
  return mix(mix(a, b, w.y), mix(c, d, w.y), w.z);
}

struct DebrisSurface { albedo: vec3f, normal: vec3f, rough: f32 }

fn surfaceFootprint(coord: vec3f) -> f32 {
  return max(length(dpdx(coord)), length(dpdy(coord)));
}
fn filteredValueNoise(coord: vec3f, footprint: f32) -> f32 {
  // Above this footprint the filter has converged to the lattice mean.
  if (footprint >= 0.94) { return 0.5; }
  let detail = 1.0 - smoothstep(0.35, 0.94, footprint);
  return mix(0.5, surfaceNoise(coord), detail);
}
fn surfaceFilteredNoise(coord: vec3f) -> f32 {
  return filteredValueNoise(coord, surfaceFootprint(coord));
}

// Perturb a smooth stone or papery plate normal by height in metres. The
// derivatives carry physical scale across arbitrary prop orientations.
fn surfaceDebris(p: vec3f, n: vec3f, uv: vec2f, tint: vec3f, kind: u32) -> DebrisSurface {
  var albedo = tint;
  var relief = 0.0;
  var roughness = 0.81;
  if (kind == 10u) {
    let bed = surfaceFilteredNoise(p * 38.0 + vec3f(3.8, 11.6, 8.2));
    let grit = surfaceFilteredNoise(p * 215.0);
    let crystal = smoothstep(0.61, 0.78, surfaceFilteredNoise(p * 570.0 + vec3f(9.2, 1.3, 5.2)));
    albedo = tint * (0.50 + 0.64 * bed + 0.37 * grit) + crystal * vec3f(0.069, 0.064, 0.051);
    let lichen = smoothstep(0.60, 0.78, bed * 0.78 + grit * 0.22) * max(0.0, n.y);
    albedo = mix(albedo, vec3f(0.083, 0.088, 0.053) * (0.62 + 0.63 * grit), lichen * 0.58);
    roughness = 0.72 + 0.20 * bed;
    relief = 0.0027 * bed + 0.00087 * grit + 0.00024 * crystal;
  } else {
    // Radial fibres extend from each scale's attachment to its lifted lip.
    let veins = surfaceFilteredNoise(vec3f(uv.x * 17.0, uv.y * 1.9, 8.2));
    let fray = surfaceFilteredNoise(p * 540.0 + vec3f(2.5, 6.7, 1.2));
    albedo = tint * (0.67 + 0.45 * veins + 0.22 * fray);
    roughness = 0.78 + 0.14 * fray;
    relief = 0.00025 * veins + 0.00009 * fray;
  }
  let px = dpdx(p);
  let py = dpdy(p);
  let rx = cross(py, n);
  let ry = cross(n, px);
  let det = dot(px, rx);
  let signedArea = select(-1.0, 1.0, det >= 0.0) * max(abs(det), 1e-14);
  let gradient = (dpdx(relief) * rx + dpdy(relief) * ry) / signedArea;
  return DebrisSurface(albedo, normalize(n - clamp(gradient, vec3f(-0.57), vec3f(0.57))), roughness);
}

// Ground vertex channels contain litter cover, broad color multiplier, and
// contact occlusion. Both 2 m scans share the terrain UV basis. Height
// variation feathers the border along blades and needle pockets.
fn surfaceLitterBlend(cover: f32, sodHeight: f32, duffHeight: f32) -> f32 {
  let edge = 4.0 * cover * (1.0 - cover) * smoothstep(0.12, 0.28, cover)
           * (1.0 - smoothstep(0.73, 0.89, cover));
  // A raised moss tip or needle remains the upper material through most
  // of a boundary. Only surfaces at comparable elevations intermix.
  return smoothstep(0.46, 0.56, cover + 1.15 * edge * (duffHeight + 0.02 - sodHeight));
}

struct GroundPbr { color: vec3f, tangentNormal: vec3f, properties: vec3f, sunVisibility: f32 }

// Wheel pressure closes pore spaces and pushes fines into the exposed
// aggregate. Registered height keeps the tips of individual stones above
// that silt. Moist, settled fines retain a broader sky reflection than
// loose grit and have lower diffuse reflectance.
fn compactedSoil(scan:GroundPbr, pressure:f32, moisture:f32)->GroundPbr {
  let stone=smoothstep(.57,.74,scan.properties.b);
  let fill=pressure*(1.0-.70*stone);
  let luma=dot(scan.color,vec3f(.2126,.7152,.0722));
  let pigment=clamp(.65+.35*sqrt(max(luma,0.0)/.055),.65,1.50);
  let fines=vec3f(.060,.041,.025)*pigment;
  var s=scan;
  s.color=mix(scan.color,fines,fill);
  s.color*=mix(vec3f(1.0),vec3f(.46,.48,.51),moisture*fill);
  s.tangentNormal=vec3f(scan.tangentNormal.xy*(1.0-fill*(.58+.20*moisture)),scan.tangentNormal.z);
  s.properties.r=mix(scan.properties.r,.95,fill*.68);
  s.properties.g=mix(scan.properties.g,.59-.25*moisture,fill);
  s.sunVisibility=mix(scan.sunVisibility,1.0,fill*.62);
  return s;
}

fn groundSeed(node: vec2i) -> u32 {
  var h = bitcast<u32>(node.x) * 0x9e3779b1u + bitcast<u32>(node.y) * 0x85ebca77u + 0x6a09e667u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}

// The scan covers 2.17 m. The fitted displacement scale is 24 mm per unit
// sample. Cast the near eye ray against only the residual above the coarser bed
// already represented in mesh geometry. All registered maps use the same hit.
fn roadChart(colorTex:texture_2d_array<f32>, normalTex:texture_2d_array<f32>,
             propTex:texture_2d_array<f32>, smp:sampler, uv:vec2f, dx:vec2f, dy:vec2f,
             layer:i32, r:mat2x2f, size:f32, offset:vec2f, parallax:vec2f, sunRay:vec3f) -> GroundPbr {
  let repeat = select(2.17,.325,layer==4);
  let depth = select(.024,.037,layer==4);
  let scale = size * (2.0 / repeat);
  var at = r * (uv * scale) + offset;
  let ax = r * (dx * scale); let ay = r * (dy * scale);
  if (dot(parallax, parallax) > 1e-8) {
    // The relief left above the resolved stones is a thin film of grit.
    // Bound a continuous offset to 0.45 mm of vertical relief. Steep
    // sides beyond this budget remain in the measured normals and occlusion.
    let bed = textureSampleLevel(propTex,smp,at,layer,select(5.0,8.0,layer==4)).b;
    let fine = textureSampleGrad(propTex,smp,at,layer,ax,ay).b - bed;
    let residual = .00045 * tanh(fine*depth/.00045);
    at += (r*parallax)*size*residual/(repeat*.031);
  }
  let color = textureSampleGrad(colorTex,smp,at,layer,ax,ay).rgb;
  let normal = textureSampleGrad(normalTex,smp,at,layer,ax,ay).rgb*2.0-1.0;
  var props = textureSampleGrad(propTex,smp,at,layer,ax,ay).rgb;
  let near = sunRay.z*(1.0-smoothstep(.002,.016,repeat*max(length(ax),length(ay))));
  var visibility = 1.0;
  if (near>.001) {
    let ray = (r*sunRay.xy)*(size/repeat);
    var blocker = 0.0;
    for (var k=0u;k<3u;k++) {
      var riseT=array<f32,3>(.0015,.004,.009); let rise=riseT[k];
      let h=textureSampleGrad(propTex,smp,at+ray*rise,layer,ax,ay).b;
      blocker=max(blocker,((h-props.b)*depth-rise)/rise);
    }
    visibility=1.0-.55*near*smoothstep(.04,.7,blocker);
  }
  // The shoulder retains moist, loose aggregate and vegetation. Weathered
  // rock dust moderates the warm orange cast in the loose path scan.
  let tint = select(vec3f(.88,1.08,1.34),vec3f(.90,.70,.53),layer==4);
  if (layer==4) {props.g=.54+.43*props.g;}
  return GroundPbr(color*tint, vec3f(transpose(r)*normal.xy,normal.z), props, visibility);
}

fn groundChart(colorTex: texture_2d_array<f32>, normalTex: texture_2d_array<f32>,
               propTex: texture_2d_array<f32>, smp: sampler,
               uv: vec2f, dx: vec2f, dy: vec2f, cover: f32, mineral: f32, node: vec2i, parallax: vec2f, sunRay: vec3f, tread:bool) -> GroundPbr {
  let bits = groundSeed(node);
  let angle = f32(bits & 1023u) * (6.2831853 / 1024.0);
  let c = cos(angle); let s = sin(angle);
  let r = mat2x2f(c, s, -s, c);
  let size = 0.91 + f32(bits >> 26u) * (0.18 / 63.0);
  let offset = vec2f(f32((bits >> 10u) & 255u), f32((bits >> 18u) & 255u)) / 256.0;
  if (tread) {return roadChart(colorTex,normalTex,propTex,smp,uv,dx,dy,4,r,size,offset,parallax,sunRay);}
  var road:GroundPbr;
  if (mineral > 0.0) {
    road = roadChart(colorTex,normalTex,propTex,smp,uv,dx,dy,3,r,size,offset,parallax,sunRay);
    if (mineral >= .999) { return road; }
  }
  var at = r * (uv * size) + offset;
  let ax = r * (dx * size); let ay = r * (dy * size);
  // Most of a clearing is pure moss or pure litter. Read the second set of
  // maps only where the canopy stamp actually crosses between substrates.
  let layer = select(1, 2, cover >= 0.89);
  // The actual moss and soil meshes carry the broad relief. Trace just
  // the remaining fibres and mineral edges against the local 31 mm bed.
  // Search from the eye side so a steep crossing reveals its near lip.
  if (dot(parallax,parallax) > 0.00000001) {
    let dir = r * (parallax * size);
    let primary = select(1,2,cover > 0.50);
    let bed = textureSampleLevel(propTex,smp,at,primary,5.0).b;
    var upper=.18;
    var upperGap=.18-clamp(textureSampleGrad(propTex,smp,at+dir*upper,primary,ax,ay).b-bed,-.18,.18);
    var hit=-.18;
    for(var k=1;k<=4;k++) {
      let lower=.18-.09*f32(k);
      let lowerGap=lower-clamp(textureSampleGrad(propTex,smp,at+dir*lower,primary,ax,ay).b-bed,-.18,.18);
      if(lowerGap<=0.0) {
        hit=mix(lower,upper,-lowerGap/max(.00001,upperGap-lowerGap));
        break;
      }
      upper=lower;upperGap=lowerGap;
    }
    at+=dir*hit;
  }
  var col = textureSampleGrad(colorTex, smp, at, layer, ax, ay).rgb;
  var n = textureSampleGrad(normalTex, smp, at, layer, ax, ay).rgb * 2.0 - 1.0;
  var props = textureSampleGrad(propTex, smp, at, layer, ax, ay).rgb;
  var blend=f32(layer-1);
  if (cover > 0.12 && cover < 0.89) {
    let dp = textureSampleGrad(propTex, smp, at, 2, ax, ay).rgb;
    let mixLitter = surfaceLitterBlend(cover, props.b, dp.b);
    blend=mixLitter;
    if (mixLitter > 0.0) {
      col = mix(col, textureSampleGrad(colorTex, smp, at, 2, ax, ay).rgb, mixLitter);
      n = mix(n, textureSampleGrad(normalTex, smp, at, 2, ax, ay).rgb * 2.0 - 1.0, mixLitter);
      props = mix(props, dp, mixLitter);
    }
  }
  // h(Ru) has gradient transpose(R) * grad h. Return each normal in the
  // mesh's common tangent basis before feathering adjacent scan charts.
  // Trace the upper organic layer towards the sun. Millimetre offsets
  // resolve a needle crossing; wider offsets include the lip of a moss pad.
  // Stop when the pixel footprint already integrates the relief.
  let footprint=2.0*max(length(ax),length(ay));
  let detail=sunRay.z*(1.0-smoothstep(.002,.016,footprint));
  var sunVisibility=1.0;
  if (detail>.001) {
    let source=select(1,2,blend>.5);
    let heightScale=select(.125,.090,source==2);
    let stepUV=.5*size*(r*sunRay.xy);
    var blocker=0.0;
    for (var k=0u;k<3u;k++) {
      var riseT=array<f32,3>(.0028,.008,.022); let rise=riseT[k];
      let h=textureSampleGrad(propTex,smp,at+stepUV*rise,source,ax,ay).b;
      blocker=max(blocker,((h-props.b)*heightScale-rise)/rise);
    }
    sunVisibility=1.0-.76*detail*smoothstep(.04,.70,blocker);
  }
  let normal = vec3f(transpose(r) * n.xy, n.z);
  if (mineral > 0.0) {
    // Organic shelves survive above worn mineral hollows. The centered height
    // fields cut the mixing boundary around actual moss tufts and gravel.
    let level = (road.properties.b-.56535) - (props.b-.425);
    let w = smoothstep(.16,.84,mineral+2.55*mineral*(1.0-mineral)*level);
    return GroundPbr(mix(col,road.color,w),mix(normal,road.tangentNormal,w),
                     mix(props,road.properties,w),mix(sunVisibility,road.sunVisibility,w));
  }
  return GroundPbr(col, normal, props, sunVisibility);
}

fn groundCharts(colorTex: texture_2d_array<f32>, normalTex: texture_2d_array<f32>,
                 propTex: texture_2d_array<f32>, smp: sampler,
                 uv: vec2f, dx: vec2f, dy: vec2f, cover: f32, mineral: f32, parallax: vec2f, sunRay: vec3f, tread:bool) -> GroundPbr {
  // A shared hash at each triangular-lattice vertex selects its scan chart.
  // Both triangles sharing an edge use exactly the same two chart IDs there.
  let p = uv * (1.16 * select(1.0,2.0/.325,tread)) + vec2f(0.317, 0.694);
  let grid = vec2f(p.x - 0.57735027 * p.y, 1.15470054 * p.y);
  let f = fract(grid);
  let upper = f.x + f.y > 1.0;
  let origin = vec2i(floor(grid)) + select(vec2i(0), vec2i(1), upper);
  let step = select(1, -1, upper);
  let q = select(f, 1.0 - f, upper);
  var nodes = array<vec2i, 3>(origin, origin + vec2i(step, 0), origin + vec2i(0, step));
  let bary = max(vec3f(1.0 - q.x - q.y, q), vec3f(0));
  let squares = bary * bary;
  let fourths = squares * squares;
  let eighths = fourths * fourths;
  // Favor the interior of a single photograph. The 1% trim fades to zero
  // continuously, and lets interiors skip their invisible neighbors.
  let trimmed = max(eighths / dot(eighths, vec3f(1)) - 0.01, vec3f(0));
  let weights = trimmed / dot(trimmed, vec3f(1));
  var result = GroundPbr(vec3f(0), vec3f(0), vec3f(0),0.0);
  for (var k = 0u; k < 3u; k++) {
    if (weights[k] > 0.0) {
      let tile = groundChart(colorTex, normalTex, propTex, smp, uv, dx, dy, cover, mineral, nodes[k], parallax, sunRay, tread);
      result.color += tile.color * weights[k];
      result.tangentNormal += tile.tangentNormal * weights[k];
      result.properties += tile.properties * weights[k];
      result.sunVisibility += tile.sunVisibility * weights[k];
    }
  }
  return result;
}

fn surfaceGround(colorTex: texture_2d_array<f32>, normalTex: texture_2d_array<f32>,
                 propTex: texture_2d_array<f32>, smp: sampler,
                 uv: vec2f, dx: vec2f, dy: vec2f, cover: f32, mineral: f32, parallax: vec2f, sunRay: vec3f) -> GroundPbr {
  // At grazing distance a single pixel covers a large area of the scan.
  // Fade to measured tile means in linear space before the randomized chart
  // orientation itself becomes undersampled. Vertex-scale swales and the
  // terrain's geometric lighting continue through the atmospheric horizon.
  let pixelArea = abs(dx.x * dy.y - dx.y * dy.x);
  let minified = smoothstep(0.10, 0.82, pixelArea)${SOIL.diag&8 ? '*0.0' : ''};
  let litter = surfaceLitterBlend(cover, 0.42330, 0.42611);
  var mean = GroundPbr(mix(vec3f(0.05856, 0.05840, 0.02938),
                           vec3f(0.07507, 0.06226, 0.03862), litter),
                       vec3f(0, 0, 1),
                       mix(vec3f(0.73867, 0.85307, 0.42330),
                           vec3f(0.74677, 0.81720, 0.42611), litter),1.0);
  if (mineral>0.0) {
    let amount = smoothstep(.16,.84,mineral);
    let tread=smoothstep(.70,.92,mineral);
    mean.color=mix(mean.color,mix(vec3f(.07330,.05494,.03823),vec3f(.0702,.0511,.0339),tread),amount);
    mean.properties=mix(mean.properties,mix(vec3f(.88884,.87402,.56535),vec3f(.7821,.7642,.4983),tread),amount);
  }
  if (minified >= 1.0) { return mean; }
  let fine = smoothstep(.70,.92,mineral);
  var result:GroundPbr;
  if (fine < 1.0) {
    result=groundCharts(colorTex,normalTex,propTex,smp,uv,dx,dy,cover,mineral,parallax,sunRay,false);
  }
  if (fine > 0.0) {
    var packed=groundCharts(colorTex,normalTex,propTex,smp,uv,dx,dy,cover,mineral,parallax,sunRay,true);
    // Loam and pale fines occupy broader pockets in the travel lanes. Read
    // the low-frequency mineral photograph once, outside the fine chart mix.
    let baseUV=uv*(2.0/2.17);
    let broadSoil=textureSampleLevel(colorTex,smp,baseUV,3,7.0).rgb;
    let variation=clamp(dot(broadSoil,vec3f(.2126,.7152,.0722))/.056,.64,1.45);
    packed.color*=mix(1.0,variation,.68);
    if (fine >= 1.0) {result=packed;}
    else {
      let w=smoothstep(.04,.96,fine+1.9*fine*(1.0-fine)*(
        packed.properties.b-.4983-result.properties.b+.5654));
      result=GroundPbr(mix(result.color,packed.color,w),mix(result.tangentNormal,packed.tangentNormal,w),
        mix(result.properties,packed.properties,w),mix(result.sunVisibility,packed.sunVisibility,w));
    }
  }
  return GroundPbr(mix(result.color, mean.color, minified),
                   mix(result.tangentNormal, mean.tangentNormal, minified),
                   mix(result.properties, mean.properties, minified),mix(result.sunVisibility,1.0,minified));
}
`;
