import {refinePlantingTerrain} from './contactTerrain.js';
import {createTerrainCollision,createTerrainTriangleIndex} from './terrainCollision.js';
import {composeSurface} from './surfaceEdits.js';
import {standForms} from './stand.js';
import {makeContactMapper} from './contactMapper.js';
import {bakeRootBanks} from './rootDeposits.js';
import {makeGroundDebris} from './groundDebris.js';

import {createGroundField} from './groundField.js';
import {sampleRoadRelief} from './roadRelief.js';
import {groundFieldBytes} from './groundFieldBaked.js';
import {makeSubstrate} from './substrate.js';
import {SOIL} from './soilFlags.js';
const scanGround=createGroundField(groundFieldBytes);

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function noiseHash(x, z, seed) {
  let k = Math.imul(x, 0x6d2b79f5) ^ Math.imul(z, 0x165667b1) ^ seed;
  k = Math.imul(k ^ (k >>> 16), 0x45d9f3b);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const a = smooth(0, 1, x - ix), b = smooth(0, 1, z - iz);
  const x0 = noiseHash(ix, iz, seed) * (1 - a) + noiseHash(ix + 1, iz, seed) * a;
  const x1 = noiseHash(ix, iz + 1, seed) * (1 - a) + noiseHash(ix + 1, iz + 1, seed) * a;
  return x0 * (1 - b) + x1 * b;
}

const unit = (v) => {
  const inv = 1 / (Math.hypot(...v) || 1);
  return [v[0] * inv, v[1] * inv, v[2] * inv];
};
// Each crown deposits a soft, eccentric footprint. Insert its affected tiles
// once so terrain generation costs stay proportional to local tree density.
function footprintField(trees, seed, strengths, forest, landform, floorDuff = 0) {
  const buckets = new Map(), cellSize = 8;
  const key = (ix, iz) => ix + ',' + iz;
  const bankMaps = new Map(),contactMaps = new Map();
  const stamps = [];
  for (const [i, tree] of trees.entries()) {
    const amount = strengths[i];
    if (amount === 0) continue;
    const scale = tree.scale ?? 1, yaw = tree.yaw ?? 0;
    const proto = tree.prototypeIndex ?? 0;
    if (!bankMaps.has(proto)) bankMaps.set(proto,bakeRootBanks(seed + Math.imul(proto,0x68bc21eb)));
    if (!contactMaps.has(proto)) contactMaps.set(proto,makeContactMapper(seed + Math.imul(proto,0x68bc21eb)));
    const radius = scale * (3.4 + 0.94 * noiseHash(i, 2, seed));
    stamps.push({amount, index:i, sharedWith:[], x: tree.x ?? tree.pos?.[0] ?? 0, z: tree.z ?? tree.pos?.[2] ?? 0,
      radius, scale, widthX:tree.widthX??1, widthZ:tree.widthZ??1, c:Math.cos(yaw), s:Math.sin(yaw), banks:bankMaps.get(proto), map:contactMaps.get(proto),
      phase: yaw + TAU * noiseHash(i, 5, seed)});
  }
  for (const s of stamps) {
    if (landform) s.grade=landform(s.x,s.z).height;
    const reach = (forest ? 2.85 : 1.60) * s.radius * Math.max(1, s.widthX, s.widthZ);
    for (let ix = Math.floor((s.x - reach) / cellSize); ix <= Math.floor((s.x + reach) / cellSize); ix++)
      for (let iz = Math.floor((s.z - reach) / cellSize); iz <= Math.floor((s.z + reach) / cellSize); iz++) {
        const k = key(ix, iz);
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(s);
      }
  }
  const candidates = (x,z) => buckets.get(key(Math.floor(x / cellSize), Math.floor(z / cellSize)));
  // Pair only physically adjoining crowns. Evaluate the ellipse extent
  // on the line between their stems; a distant planting cannot deposit here.
  // Visiting each smaller crown's center finds all possible broader neighbors
  // through the existing influence buckets, including differently sized trees.
  if(forest)for(const a of stamps) {
    const bound=a.radius*Math.max(1,a.widthX,a.widthZ);
    for(const b of candidates(a.x,a.z)??[]) {
      const other=b.radius*Math.max(1,b.widthX,b.widthZ);
      if(other<bound || (other===bound && b.index<=a.index))continue;
      const dx=b.x-a.x,dz=b.z-a.z,dist=Math.hypot(dx,dz);
      if(dist>bound+other)continue;
      const ux=dist?dx/dist:1,uz=dist?dz/dist:0;
      const radial=s=>s.radius/Math.hypot((s.c*ux-s.s*uz)/s.widthX,(s.s*ux+s.c*uz)/s.widthZ);
      const overlap=1-smooth(.73,1,dist/(radial(a)+radial(b)));
      if(overlap>0) {
        const first=a.index<b.index?a:b,last=first===a?b:a;
        last.sharedWith.push({first,overlap});
      }
    }
  }
  let sampleId=0;
  function targetEdge(x,z) {
    let edge = Infinity;
    for (const s of candidates(x,z) ?? []) {
      const d = Math.hypot(x-s.x,z-s.z)/s.scale;
      if(d<3.8) edge=Math.min(edge,s.scale*(.105+.065*d*d));
    }
    return edge;
  }
  function mossRoom(x,z) {
    let room=1;
    for(const s of candidates(x,z)??[]) {
      const r=Math.hypot(x-s.x,z-s.z)/s.scale;
      room=Math.min(room,1-s.amount*(1-smooth(1.05,1.58,r)));
    }
    return room;
  }
  function refinementStrength(x,z) {
    let strength=0;
    for (const s of candidates(x,z) ?? []) {
      if (Math.hypot(x-s.x,z-s.z)<3.8*s.scale) strength=Math.max(strength,s.amount);
    }
    return strength;
  }
  function sample(x,z) {
    let cover=0, contact=1, mound=0, bank=0, floorWeight=0, scanRelief=0, canopy=0;
    let buttress=false, gradeWeight=0, gradeSum=0, gradeAmount=0;
    let sharedReach=0, rootRoom=1, open=1;
    const id=++sampleId;
    for (const s of candidates(x,z) ?? []) {
      const dx=x-s.x, dz=z-s.z, r=Math.hypot(dx,dz), d=r/s.radius;
      const u=(s.c*dx-s.s*dz)/(s.scale*s.widthX), v=(s.s*dx+s.c*dz)/(s.scale*s.widthZ);
      const crownDistance=Math.hypot(u,v)*s.scale/s.radius;
      if (landform) {
        // Keep the new hillside tangent level through the embedded root
        // plate. Shared margins interpolate between adjoining planting sites.
        const w=s.amount*(1-smooth(1.05,2.4,Math.hypot(u,v)));
        gradeSum+=w*s.grade;
        gradeWeight+=w;
        gradeAmount=Math.max(gradeAmount,w);
      }
      // Older humus occupies the sheltered space between neighboring
      // spruces. A single isolated canopy retains its own local drip line.
      if(forest) {
        const reach=s.amount*(1-smooth(.62,2.85,crownDistance));
        s.sampleId=id;s.localReach=reach;
        for(const {first,overlap} of s.sharedWith)if(first.sampleId===id)
          sharedReach=Math.max(sharedReach,overlap*Math.min(first.localReach,reach));
        rootRoom=Math.min(rootRoom,1-s.amount*(1-smooth(1.70,2.60,r/s.scale)));
      }
      // Floor layer (t67): stand closure from every crown within two radii.
      if(floorDuff) open*=1-.62*s.amount*(1-smooth(.7,1.95,crownDistance));
      if(crownDistance>1.60 && d>1.36) continue;
      const angle=Math.atan2(dz,dx)-s.phase;
      const shore=.94+.13*Math.sin(3*angle)+.12*Math.cos(2*angle);
      // Meter-scale drip patches and decimetre pockets of surviving sod vary
      // *within* the dripline, as well as breaking its outer edge.
      const drip=noise(.81*x+.43*dz,.81*z-.33*dx,seed+341);
      const grit=noise(x*2.7,z*2.7,seed+933);
      const patch=smooth(.19,.75,.73*drip+.27*grit);
      const fall=1-smooth(.11,shore+.14,d+.28*(.5-drip));
      const [shelter,soil,rootOcclusion,wood]=d<.80 ? s.banks(u,v) : [0,0,0,false];
      buttress ||= wood;
      const amount=s.amount, dose=amount*fall;
      floorWeight=Math.max(floorWeight,dose*smooth(.28,.92,r/s.scale));
      if(r<1.8*s.scale && dose>0) {
        const scan=s.map(u,v);
        scanRelief+=dose*scan.weight*scan.relief*s.scale*.52*smooth(.24,.54,r/s.scale);
      }
      // Shed needles spread past the outer shoots. Interlocking crowns
      // retain an organic horizon between stems, including on the coarse mesh.
      const plume=1-smooth(.40,shore+.37,crownDistance+.19*(.5-drip));
      const influence=amount*plume;
      canopy+=(1-canopy)*influence;
      // Preserve moss islands at throughfall openings. Short deposits break
      // the edges; neighbouring trees independently contribute more litter.
      const drift=smooth(.27,.73,.68*drip+.32*grit);
      const localCover=clamp(.17+.85*drift+.25*shelter+.21*(1-smooth(.18,.50,crownDistance)),0,.99);
      const protectedBed=fall*Math.min(.99,.48+.41*patch+.15*shelter);
      const driftBed=plume*localCover;
      cover+=(1-cover)*amount*(.72*protectedBed+.28*driftBed);
      bank=Math.max(bank,amount*shelter);
      const shoulder=smooth(.16,.50,r/s.scale);
      // Moss holds a porous organic layer above the compacted needle bed.
      // Shelves fork along throughfall openings and settle into the meadow
      // at their edges. The narrow woody collars keep their surveyed banks.
      const mossShelf=smooth(.41,.78,1-.75*drip-.25*grit);
      const rootMargin=smooth(1.65,2.48,r/s.scale);
      const organicDepth=rootMargin*plume*(.008+.060*mossShelf)*(.82+.26*grit);
      mound=Math.max(mound,amount*s.scale*shoulder*
        (soil+fall*(.004+.028*patch+.011*(grit-.5))+organicDepth));
      contact*=1-amount*Math.min(.92,rootOcclusion+.12*shelter);
    }
    if(sharedReach>0 && rootRoom>0) {
      // Wind-packed beds alternate with hummock tops at metre scales.
      // Keep raised wood contact inside the measured local planting.
      const shelter=rootRoom*sharedReach;
      const drift=.65*noise(.57*x,.57*z,seed+2963)+.35*noise(1.41*x,1.41*z,seed+2967);
      const older=shelter*(.19+.65*smooth(.28,.70,drift));
      cover+=(1-cover)*older;
      canopy=Math.max(canopy,.72*shelter);
      floorWeight=Math.max(floorWeight,.62*shelter);
    }
    let closure=0;
    if(floorDuff) {
      // Closed spruce canopy keeps a needle-duff and moss floor between the
      // crowns; grass, sod and meadow tone stay in the gaps (src/floor).
      closure=1-open;
      const shade=smooth(.2,.6,closure);
      canopy=Math.max(canopy,.95*shade);
      cover+=(1-cover)*Math.min(1,floorDuff)*.82*shade*(.8+.2*noise(.37*x,.37*z,seed+4271));
    }
    return {cover,contact,mound:mound+scanRelief,bank,floorWeight,canopy,closure,buttress,gradeAmount,grade:gradeWeight ? gradeSum/gradeWeight : 0};
  }
  function contactChart(x,y,z) {
    let nearest=null,d=Infinity;
    for(const s of candidates(x,z)??[]) {
      const dx=x-s.x,dz=z-s.z,r=(dx*dx+dz*dz)/(s.scale*s.scale);
      if(r<6.25 && r<d) {nearest=s;d=r;}
    }
    if(!nearest) return null;
    const s=nearest, dx=(x-s.x)/s.scale,dz=(z-s.z)/s.scale;
    const chart=s.map((s.c*dx-s.s*dz)/s.widthX,(s.s*dx+s.c*dz)/s.widthZ);
    return {...chart,weight:chart.weight*s.amount};
  }
  const strengthAt=stamps.some(stamp=>stamp.amount<1) ? refinementStrength : null;
  return {sample,targetEdge,contactChart,strengthAt,mossRoom};
}

// Successive square strips reuse the perimeter of the playable grid. Their
// endpoints always include its four corners, even as the side density drops.
function planSurround(half, steps, spacing, road, landformRadius, forestEdge = 0) {
  const rings = [];
  let vertexCount = (steps + 1) ** 2, indexCount = steps ** 2 * 6;
  let previous = steps, distance = 0;
  while (distance < Math.max(1050, forestEdge-half)) {
    const medium=landformRadius && half+distance<landformRadius+20;
    distance += medium ? Math.min(1.8,Math.max(spacing,1+.07*distance)) :
      Math.max(spacing * 1.15, Math.min(115, 0.19 * distance + 1));
    const radius = half + distance;
    const anchors=Array.from({length:4},(_,side)=>{
      const points=(road?.boundaryStations?.(side,radius)??[])
        .filter(q=>Number.isFinite(q) && Math.abs(q)<radius-.03).sort((a,b)=>a-b);
      return points.filter((q,i)=>i===0 || q-points[i-1]>.005);
    });
    const pitch=medium ? Math.min(1.8,spacing+.07*distance) : spacing+.115*distance;
    // Bound the vertex budget even for a graph far from world origin.
    const mediumLimit=landformRadius>70 ? 384 : 120;
    const targetCount=clamp(Math.ceil(2 * radius / pitch), 24, Math.max(steps,medium ? mediumLimit : 0));
    const count=Math.max(targetCount,...anchors.map(row=>row.length+3));
    rings.push({radius, count, previous, anchors, firstVertex: vertexCount, firstIndex: indexCount});
    vertexCount += 4 * count;
    indexCount += 12 * (count + previous);
    previous = count;
  }
  return {rings, vertexCount, indexCount};
}

function borderVertex(side, i, steps) {
  const stride = steps + 1;
  if (side === 0) return i;
  if (side === 1) return i * stride + steps;
  if (side === 2) return steps * stride + steps - i;
  return (steps - i) * stride;
}

function ringVertex(ring, side, i) {
  return ring.firstVertex + (side * ring.count + i) % (4 * ring.count);
}

// Two rotated length scales make local rounded knolls and the farther ridges.
// They emerge gradually from whichever footprint the scene actually uses.
function hillHeight(x, z, half, seed) {
  const outside = Math.hypot(Math.max(0, Math.abs(x) - half), Math.max(0, Math.abs(z) - half));
  if (outside <= 0) return 0;
  const u = 0.85 * x + 0.53 * z, v = -0.53 * x + 0.85 * z;
  const a = noise(u * 0.0084, v * 0.0118, seed + 901);
  const b = noise(x * 0.0048 + 0.37 * a, z * 0.0065, seed + 917);
  const c = noise(u * 0.0212, v * 0.0198, seed + 923);
  const hummock = smooth(0, 25, outside) * (0.25 + 0.62 * c);
  const knoll = smooth(7, 124, outside) * (1.4 + 13.5 * a + 3.4 * (c - 0.45));
  const ridge = smooth(45, 277, outside) * (1.2 + 19.5 * b);
  return hummock + knoll + ridge;
}

// A broad cross-fall feeds a shallow, winding dry swale. Smaller gravelly
// rises make an irregular shoulder where the track cuts across the slope.
// Smooth world-space scales support the same section inside/outside the grid.
function woodlandLandform(seed,road,radius) {
  const turn=TAU*noiseHash(1,8,seed+2071);
  const c=Math.cos(turn),s=Math.sin(turn);
  const bend=4+5*noiseHash(3,8,seed+2071);
  const offset=(noiseHash(5,8,seed+2071)>.5 ? 1 : -1)*(8+4*noiseHash(6,8,seed));
  return (x,z)=>{
    const u=c*x+s*z,v=c*z-s*x;
    // The survey around the hero roots retains its original ground datum.
    const influence=smooth(2.4,7,Math.hypot(x,z))*(1-smooth(radius,radius+80,Math.max(Math.abs(x),Math.abs(z))));
    if (!influence) return {height:0,damp:0,knoll:0,influence:0};
    const channel=offset+bend*(2*noise(.061*v+.37,.83,seed+861)-1);
    const breadth=3.0+3.0*noise(.048*v,.33,seed+863);
    const bank=(u-channel)/breadth;
    const damp=Math.exp(-.65*bank*bank);
    const ridges=noise(.071*u+.27,.106*v+.75,seed+871);
    const knoll=smooth(.23,.82,ridges);
    const rolling=1.04*(noise(.041*u+.58,.047*v+.26,seed+867)-.50);
    // Compact the short undulations beneath the running course. The
    // continuous edge distance works through bends, branches and crossings.
    const room=.23+.77*smooth(.0,4.0,road.edgeDistanceAt(x,z));
    const height=rolling+room*(.32*(knoll-.48)-.40*damp);
    return {height:influence*height,damp,knoll,influence};
  };
}

// Even on sparse horizon rings, retain transverse samples of the road.
// Zipper by angular position so a densely sampled road does not drag its
// triangles across the adjoining hillside at a ring transition.
function roadStations(radius,count,anchors) {
  const regular=count-anchors.length;
  const values=Array.from({length:regular+1},(_,i)=>radius*(2*i/regular-1));
  // Offset a coincident interior regular sample to avoid a microscopic face.
  for(let i=1;i<regular;i++) {
    if(anchors.some(q=>Math.abs(q-values[i])<.025)) values[i]+=.046;
  }
  return values.concat(anchors).sort((a,b)=>a-b);
}
// Radial zippering skews a longitudinal wheel channel sideways near a
// square's corner. Where a tyre intersects consecutive rings, identify
// positions on the same physical wheel path and zip by that correspondence.
function alignTrafficRings(road,half,rings) {
  const end=Math.min(rings.at(-1).radius,half+48);
  const local=rings.filter(r=>r.radius<=end);
  if(!local.length || !road?.trafficPlan) return;
  const {tyres}=road.trafficPlan({minX:-end-2,maxX:end+2,minZ:-end-2,maxZ:end+2});
  function intersections(radius) {
    const sides=Array.from({length:4},()=>[]);
    for(const row of tyres) for(let j=1;j<row.points.length;j++) {
      const a=row.points[j-1],b=row.points[j];
      for(let side=0;side<4;side++) {
        const axis=side%2,normal=1-axis,sign=side<2?1:-1,out=axis?sign:-sign;
        const u=out*a[normal],v=out*b[normal];
        if((u<radius)===(v<radius))continue;
        const t=(radius-u)/(v-u),q=sign*(a[axis]+t*(b[axis]-a[axis]));
        if(Math.abs(q)<radius-.015)sides[side].push({q,id:row.id,
          station:row.stations[j-1]+t*(row.stations[j]-row.stations[j-1]),outward:v>u});
      }
    }
    return sides;
  }
  let r0=half,inner=intersections(half);
  for(const ring of local) {
    const r1=ring.radius,outer=intersections(r1);
    ring.align=inner.map((hits,side)=>{
      const pairs=[];
      for(const a of hits) {
        let b=null,nearest=6*(r1-r0)+1;
        for(const candidate of outer[side]) {
          const ds=Math.abs(candidate.station-a.station);
          if(candidate.id===a.id && candidate.outward===a.outward && ds<nearest){nearest=ds;b=candidate;}
        }
        if(b)pairs.push([a.q,b.q]);
      }
      if(!pairs.length)return null;
      pairs.sort((a,b)=>a[0]-b[0]);
      // Keep the continuous monotone map even where the order of turning
      // wheel lines changes at the junction between the two survey rings.
      const pivots=[[-r0,-r1]];
      for(const p of pairs) if(p[0]>pivots.at(-1)[0]+.01 && p[1]>pivots.at(-1)[1]+.01)pivots.push(p);
      pivots.push([r0,r1]);
      return q=>{
        const i=pivots.findIndex(p=>p[0]>=q);
        if(i<=0)return i===0 ? -r1 : r1;
        const [u,a]=pivots[i-1],[v,b]=pivots[i];
        return a+(b-a)*(q-u)/(v-u);
      };
    });
    r0=r1;inner=outer;
  }
}
function buildSurround(rings, steps, spacing, vertices, indices, writeSurface, height, physicalNormals) {
  for (let k = 0; k < rings.length; k++) {
    const ring = rings[k], prior = rings[k - 1], n = ring.count, previous = ring.previous;
    const r = ring.radius, interval = 2 * r / n, delta = clamp(interval * 0.45, spacing, 4);
    let at = ring.firstIndex;
    for (let side = 0; side < 4; side++) {
      const sign=side<2?1:-1, axis=side%2===0?0:2;
      const anchors=ring.anchors[side];
      const stations=anchors.length ? roadStations(r,n,anchors) : null;
      const align=stations || prior?.anchors[side].length;
      for (let i = 0; i < n; i++) {
        const q = stations ? stations[i] : -r + interval * i;
        const x = [q, r, -q, -r][side], z = [-r, q, r, -q][side];
        const id = ringVertex(ring, side, i);
        writeSurface(id, x, z, height(x, z), interval);
        if (!physicalNormals) {
          const nx = (height(x - delta, z) - height(x + delta, z)) / (2 * delta);
          const nz = (height(x, z - delta) - height(x, z + delta)) / (2 * delta);
          vertices.set(unit([nx, 1, nz]), id * 12 + 3);
        }
      }
      const inner = i => prior ? ringVertex(prior, side, i) : borderVertex(side, i, steps);
      let i = 0, j = 0;
      while (i < previous || j < n) {
        const a = inner(i), b = ringVertex(ring, side, j);
        const innerRadius=prior?.radius??spacing*steps*.5;
        const warp=ring.align?.[side];
        const innerFirst=warp && i<previous && j<n ?
          warp(sign*vertices[12*inner(i+1)+axis]) <= (stations ? stations[j+1] : r*(2*(j+1)/n-1)) :
          align && i<previous && j<n ?
          sign*vertices[12*inner(i+1)+axis]/innerRadius <= (stations ? stations[j+1]/r : 2*(j+1)/n-1) :
          (i+1)*n <= (j+1)*previous;
        if (i < previous && (j === n || innerFirst)) {
          indices[at++] = a; indices[at++] = inner(++i); indices[at++] = b;
        } else {
          indices[at++] = a; indices[at++] = ringVertex(ring, side, ++j); indices[at++] = b;
        }
      }
    }
  }
}

function surroundHeight(x, z, rings, vertices, indices, offset) {
  let r = Math.max(Math.abs(x), Math.abs(z));
  const last = rings[rings.length - 1];
  if (r > last.radius) {
    const correction = last.radius / r;
    x *= correction; z *= correction; r = last.radius;
  }
  const ring = rings.find(s => s.radius >= r) ?? last;
  const side = Math.abs(z) >= Math.abs(x) ? (z < 0 ? 0 : 2) : (x > 0 ? 1 : 3);
  const indexCount = 3 * (ring.previous + ring.count), start = ring.firstIndex + side * indexCount;
  // Each side is monotone along its transverse axis. Numerical noise at a
  // shared diagonal is harmless because its two triangles have one edge.
  const transverse = side === 0 ? x : side === 1 ? z : side === 2 ? -x : -z;
  const coordinate = side % 2, sign = side < 2 ? 1 : -1;
  let bestHeight = 0, leastOutside = Infinity;
  const first=offset ? offset(start) : start, end=offset ? offset(start+indexCount) : start+indexCount;
  for (let i = first; i < end; i += 3) {
    const ia = indices[i] * 12, ib = indices[i+1] * 12, ic = indices[i+2] * 12;
    const axis = coordinate * 2;
    const ta = sign * vertices[ia + axis], tb = sign * vertices[ib + axis], tc = sign * vertices[ic + axis];
    if (transverse < Math.min(ta, tb, tc) - 0.0002 || transverse > Math.max(ta, tb, tc) + 0.0002) continue;
    const ex = vertices[ib] - vertices[ia], ez = vertices[ib+2] - vertices[ia+2];
    const fx = vertices[ic] - vertices[ia], fz = vertices[ic+2] - vertices[ia+2];
    const dx = x - vertices[ia], dz = z - vertices[ia+2], det = ex * fz - ez * fx;
    const b = (dx * fz - dz * fx) / det, c = (ex * dz - ez * dx) / det, a = 1 - b - c;
    const outside = -Math.min(a, b, c);
    if (outside < leastOutside) {
      bestHeight = a * vertices[ia+1] + b * vertices[ib+1] + c * vertices[ic+1];
      if (outside < 1e-8) return bestHeight;
      leastOutside = outside;
    }
  }
  return bestHeight;
}

// Sub-grid soil regions need extra vertices at their boundaries in a coarse
// stand. Rasterize just the feathered annulus into the existing grid once.
function soilRefinement(regions,half,steps,spacing) {
  const edges=new Float32Array(steps*steps).fill(Infinity);
  for(const {x,z,radius,feather=0} of regions) {
    const reach=radius+spacing, core=radius-feather-spacing;
    const pitch=Math.max(.055,Math.min(.18*radius,.24*feather));
    const cell=v=>clamp(Math.floor((v+half)/spacing),0,steps-1);
    for(let j=cell(z-reach);j<=cell(z+reach);j++) for(let i=cell(x-reach);i<=cell(x+reach);i++) {
      const d=Math.hypot((i+.5)*spacing-half-x,(j+.5)*spacing-half-z);
      if(d<core || d>reach) continue;
      edges[j*steps+i]=Math.min(edges[j*steps+i],pitch);
    }
  }
  return (x,z)=>{
    const i=clamp(Math.floor((x+half)/spacing),0,steps-1),j=clamp(Math.floor((z+half)/spacing),0,steps-1);
    return edges[j*steps+i];
  };
}

function reliefAt(x, z, seed) {
  return 0.080 * noise(x * 0.117, z * 0.117, seed + 31)
    + 0.033 * noise(x * 0.48, z * 0.48, seed + 76)
    + 0.010 * noise(x * 1.67, z * 1.67, seed + 97);
}

// Macro height of the terrain before any water body: relief, the woodland
// landform (with its graded road course) and the road's own height offset.
// Excludes centimetre micro-relief and tree footprints. Planners fit water
// bodies on it; their earthwork is an additive delta on the final surface.
export function makeBaseHeight({road = null, seed = 1, extent = 30, surface = null} = {}) {
  const half = Math.max(1, extent) / 2;
  const roadHalf = Number.isFinite(road?.extent) ? road.extent * .5 : 0;
  const landformRadius = road?.profile === 'woodland' ? Math.max(70, roadHalf + 45) : 0;
  const landform = landformRadius ? woodlandLandform(seed, road, landformRadius) : null;
  const datum = reliefAt(0, 0, seed);
  return (x, z) => {
    let h = reliefAt(x, z, seed) - datum;
    if (landform) h += landform(x, z).height;
    const lane = road?.sample(x, z);
    if (lane?.heightOffset) h += lane.heightOffset;
    if (Math.max(Math.abs(x), Math.abs(z)) > half) h += hillHeight(x, z, half, seed);
    // Base-stage surface contributors (landforms, src/surfaceEdits.js).
    if (surface) h = surface.apply(x, z, h);
    return h;
  };
}

export function makeTerrain({farCanopy = null, mire = null, road = null, lake = null, water = null, uprootField = null, logsEnabled = true, stonesEnabled = true, soilAt, soilRegions = [], surfaceEdits = null, forest = false, extent = 30, ambientRadius, seed = 1, disturbance = 1, plantingInfluence, onDetail, floorDuff = 0, trees = [{x: 0, z: 0, scale: 1}]} = {}) {
  const amount = clamp(Number(disturbance), 0, 1);
  // Preserve descriptor order: its index seeds both the stamp and its litter.
  const strengths = trees.map((tree, i) => {
    const factor = Number(plantingInfluence?.(tree, i) ?? tree.influence ?? 1);
    if (!Number.isFinite(factor)) throw new TypeError('Expected finite planting influence');
    return amount * clamp(factor, 0, 1);
  });
  const planted = strengths.some(strength => strength > 0);
  const width = Math.max(1, extent), half = width / 2;
  const steps = 2 * Math.ceil(Math.min(forest ? 80 : 64, width / (forest ? 1.4 : 0.5)));
  const stride = steps + 1, spacing = width / steps;
  const roadHalf=Number.isFinite(road?.extent) ? road.extent*.5 : 0;
  const landformRadius=road?.profile==='woodland' ? Math.max(70,roadHalf+45) : 0;
  const landform=landformRadius ? woodlandLandform(seed,road,landformRadius) : null;
  const surround = planSurround(half, steps, spacing, road,landformRadius,farCanopy?.extent);
  const vertices = new Float32Array(surround.vertexCount * 12), indices = new Uint32Array(surround.indexCount);
  const {sample:sampleNear,targetEdge:treeEdge,contactChart,strengthAt:treeStrength,mossRoom} = footprintField(trees, seed, strengths, forest, landform, forest ? floorDuff : 0);
  const sampleStamp = farCanopy ? (x,z) => {
    const stamp = sampleNear(x,z), shade = farCanopy.at(x,z);
    stamp.cover += (1-stamp.cover)*shade;
    stamp.canopy += (1-stamp.canopy)*shade;
    return stamp;
  } : sampleNear;


  // Keep the entire bed and feathered shoulder resolved even where the stand
  // grid is several metres wide. The extra margin catches crossing faces.
  const travelled=!!road?.trafficAt && road.profile==='woodland';
  const roadEdge = (x,z,faceSize=spacing) => {
    const edge=road.edgeDistanceAt(x,z);
    if(edge>1.15+(travelled ? faceSize : spacing)) {
      // A very remote authored road can span a coarse grid. Keep the
      // walking-distance landform resolved around that finite corridor.
      return landformRadius>70 && spacing>1.8 && edge<60+spacing ? 1.8 : Infinity;
    }
    if(road.atMouth?.(x,z) && edge<1.1) return .06;
    if(travelled) return .36+.29*smooth(.35,1.15+faceSize,edge);
    return .094+.35*smooth(.15,1.15+spacing,edge);
  };
  // Select a wheel-aligned metric locally on the authored way. Flat parts
  // of the bed can use a longer triangle while the sidewall and spoil lip
  // stay resolved across travel. Horizon rings keep their original budget.
  const travelMetric=travelled ? (x,z)=>{
    if(road.atMouth?.(x,z))return null;
    const travel=road.trafficAt(x,z);
    if(!travel) return null;
    const [tx,tz]=travel.tangent;
    const span=Math.min(1,travel.width/3);
    const fromWheel=Math.abs(travel.wheelOffset)/span;
    const flank=smooth(.07,.19,fromWheel)*(1-smooth(.48,.75,fromWheel));
    const across=Math.max(.035,span*(.19-.135*flank));
    return {tx,tz,invAlong:1/.45,invAcross:1/across};
  } : null;
  const regions=soilAt ? soilRegions.filter(r=>(r.strength??1)>0) : [];
  const soilEdge=regions.length ? soilRefinement(regions,half,steps,spacing) : null;
  // Fitted water bodies (src/bogFit.js): shore and pool banks resolved.
  const waterEdge=water ? (x,z)=>Math.max(.3,water.earthwork.edgeAt(x,z)) : null;
  // Shared surface contributors (landforms, shores): their walls and rims
  // ask for short edges. The current face size widens the band it covers.
  const edits=surfaceEdits;
  const charts=edits?.list.flatMap(c=>[...(c.reliefCharts??[]),...(c.undercuts??[])]).filter(c=>c.projection>0);
  const folds=charts?.length ? charts : null;
  function chartEdge(x,z,edge=0) {
    let pitch=Infinity;
    for(const chart of folds) if(chart.contains(x,z,edge))
      pitch=Math.min(pitch,chart.pitch ?? (chart.erosion ? .06 : Math.max(.055,Math.min(.15,.024*chart.width))));
    return pitch;
  }
  // The water fitter sampled the base-stage cuts. Its delta is relative to
  // that cut bed, so adding it before the absolute cut would apply the
  // excavation twice or hide a shallow basin at a tributary mouth.
  const baseEdits=edits && (water || lake) ? composeSurface(edits,'base') : null;
  const preWater=water && baseEdits;
  const postWater=preWater ? composeSurface(edits,'finish') : edits;
  const editEdge=edits ? (x,z,edge=0)=>edits.inside(x,z,2) ? edits.edgeAt(x,z,.5*edge) : Infinity : null;
  const featureEdge=(x,z,edge)=>Math.min(folds?chartEdge(x,z,edge):Infinity,road?roadEdge(x,z,edge):Infinity,soilEdge?.(x,z)??Infinity,lake?lake.targetEdge(x,z):Infinity,waterEdge?.(x,z)??Infinity,editEdge?.(x,z,edge)??Infinity);
  const targetEdge=road || soilEdge || lake || water || edits ? (x,z,edge)=>Math.min(treeEdge(x,z),featureEdge(x,z,edge)) : treeEdge;
  const strengthAt=(road || soilEdge || lake || water || edits) && treeStrength ?
    (x,z)=>Number.isFinite(featureEdge(x,z)) ? 1 : treeStrength(x,z) : treeStrength;
  const pits=amount>0 && uprootField?.pits.some(({bounds:b})=>
    b.maxX>=-half && b.minX<=half && b.maxZ>=-half && b.minZ<=half) ? uprootField : null;
  const retainFace=road || soilEdge || pits || mire || lake || water || folds || edits?.retain ? (x,z)=>
    (road && road.edgeDistanceAt(x,z)<(landformRadius>70 && spacing>1.8 ? 60 : 1.1)+spacing) ||
    (folds && Number.isFinite(chartEdge(x,z,spacing))) ||
    (!!edits?.retain && edits.inside(x,z) && edits.retain(x,z)) ||
    Number.isFinite(lake?.targetEdge(x,z)) || Number.isFinite(waterEdge?.(x,z) ?? Infinity) ||
    Number.isFinite(soilEdge?.(x,z)) || Number.isFinite(mire?.targetEdge(x,z,spacing)) || Number.isFinite(pits?.targetEdge(x,z,spacing)) : null;

  // The hero's datum is ground level in both modes. Keep the larger forest
  // shallow enough that a scaled, embedded root flare contacts every site.
  const relief = (x, z) => reliefAt(x, z, seed);
  const datum = relief(0, 0);
  const substrateAt=SOIL.mosaic ? makeSubstrate({seed,sampleStamp,landform,road,relief,mossRoom,soilAt,forest,scarAt:pits ? (x,z)=>pits.sample(x,z) : null}) : null;
  function naturalPatch(x,z,interval,authored=true) {
    const u = x * 0.5 + 0.58 * noise(x * 0.18, z * 0.18, seed + 181)
      + 0.11 * noise(x * 0.51, z * 0.51, seed + 183);
    const v = z * 0.5 + 0.61 * noise(x * 0.16, z * 0.16, seed + 233)
      + 0.12 * noise(x * 0.53, z * 0.53, seed + 235);
    const wet = 0.68 * noise(x * 0.132, z * 0.132, seed + 811)
      + 0.32 * noise(x * 0.401, z * 0.401, seed + 823);
    // An old organic horizon persists between the trees. Moss gains ground
    // on raised pockets at decimetre scales, with litter in their hollows.
    const pocket = noise(x * 1.46, z * 1.46, seed + 829);
    const humus = 0.15 + 0.37 * smooth(0.28, 0.79, wet) + 0.25 * (pocket - 0.5);
    // Average unresolved metre-scale pockets into broad swales as mesh
    // sampling coarsens. This keeps individual triangles out of the color.
    const distant = smooth(1.7, 9.5, interval);
    const swale = 0.22 + 0.18 * smooth(0.30, 0.82, noise(x * 0.011, z * 0.012, seed + 842));
    let substrate=humus+(swale-humus)*distant;
    const site=landform?.(x,z);
    if(site?.influence) {
      // Sods colonize the damp bottom. Raised and better-drained patches
      // retain a thinner mat of turf, exposing the organic floor between them.
      const organic=.52+.35*site.knoll-.58*site.damp;
      substrate+=site.influence*(organic-.46);
      substrate=clamp(substrate,.035,.94);
    }
    const soil=authored ? soilAt?.(x,z) : null;
    let bareMineral=0, grassDensity=1;
    if(soil) {
      // Preserve the measured seat under existing roots. Away from the
      // stem, authored substrates accept the normal overlying needle fall.
      const room=mossRoom(x,z);
      substrate+=room*(soil.duff*(1-substrate)-soil.meadow*substrate);
      bareMineral=room*soil.mineral;
      grassDensity=1-.65*soil.duff-.92*soil.mineral;
    }
    return {u,v,substrate,distant,bareMineral,grassDensity,site};
  }
  function baseDisplacement(p,interval) {
    // Limit displacements to the terrain grid's measured footprint. Filter
    // moss cushions on the coarse surround before they become subtriangle.
    const attenuation=1-smooth(.5,2.1,interval);
    if(!attenuation) return 0;
    const field=scanGround(p.u,p.v,p.substrate,interval);
    return attenuation*(.65*field.height+.009*field.moss);
  }
  const baseDatum=baseDisplacement(naturalPatch(0,0,0,false),spacing);
  function substrateTone(x,z,distant,canopy) {
    const macro = 0.77 + 0.34 * noise(x * 0.27, z * 0.27, seed + 103)
      + 0.13 * (noise(x * 1.14, z * 1.14, seed + 115) - 0.5);
    const meadow = 0.89 + 0.24 * noise(x * 0.014, z * 0.013, seed + 161);
    // Damp humus absorbs more light where the surviving sod is sheltered.
    // Neighbouring crowns share this variation in world space.
    const wet=.63*noise(x*.38,z*.38,seed+317)+.37*noise(x*1.35,z*1.35,seed+319);
    const tone=(macro+(meadow-macro)*distant)*(1-canopy*(.085+.23*wet));
    // The substrate mosaic now carries the metre-scale value variation.
    return substrateAt ? 1+SOIL.tone*(tone-1) : tone;
  }
  // The graded running course replaces the authored mineral bed. Outside
  // it the planted cover attenuates underlying exposed earth.
  const mineralAt=(patch,cover,lane)=>(lane?.mineral??0)+patch.bareMineral*(1-cover)*(1-(lane?.bed??0));
  if(lake) lake.resolveLevels((x,z)=>{
    let elevation=relief(x,z)-datum;
    const site=landform?.(x,z);
    if(site) {const {grade,gradeAmount}=sampleStamp(x,z);elevation+=site.height+gradeAmount*(grade-site.height);}
    if (baseEdits) elevation=baseEdits.apply(x,z,elevation);
    return elevation-baseDatum;
  });
  let gridTop = -Infinity;
  function writeSurface(id, x, z, elevation, interval = 0, target = vertices) {
    const stamp=sampleStamp(x, z);
    const {cover, contact, mound, floorWeight, canopy, grade, gradeAmount} = stamp;
    const patch=naturalPatch(x,z,interval);
    const {u,v,substrate,distant,site}=patch;
    if (site) elevation+=site.height+gradeAmount*(grade-site.height);
    const activeEdit=edits?.inside(x,z);
    const preCut=elevation;
    if (activeEdit && preWater) elevation=preWater.apply(x,z,elevation);
    if (water) elevation+=water.earthwork.delta(x,z);
    let edit=null;
    if (activeEdit) {
      edit=edits.materialAt(x,z,preWater ? preCut : elevation);
      if (postWater) elevation=postWater.apply(x,z,elevation);
    }
    let litter = substrate + (1 - substrate) * cover;
    let tone=substrateTone(x,z,distant,canopy);
    if (edit) {
      // Needle litter and fines collect at the toe and on the floor; a damp
      // floor is darker. Exposed faces are shaded from the shared field.
      litter+=(1-litter)*Math.min(1,.75*edit.toe+.35*edit.wet)*(1-edit.exposedSoil);
      tone*=1-.16*edit.wet-.06*edit.stream;
    }
    // Integrate photographic height on the same rotated charts as shading.
    // The local footprint exposes sod hummocks and shallow needle hollows.
    let micro=baseDisplacement(patch,Math.max(spacing,interval));
    if (edit) micro*=1-edit.exposedSoil;
    if(floorWeight>0) {
      const field=scanGround(u,v,litter,Math.min(spacing,targetEdge(x,z)));
      micro+=floorWeight*(1.55*field.height+.022*field.moss-micro);
    }
    const lane=road?.sample(x,z);
    // Lakes: wave-washed gravel and sand on gentle shores (src/lake.js).
    const shore=lake?.shape(x,z,0,0);
    let mineral=Math.max(mineralAt(patch,cover,lane),edit?.mineral??0);
    if(shore) mineral=Math.max(mineral,.8*shore.beach);
    let surface=mound+micro;
    if(mineral>0) {
      // The short transverse edges resolve aggregate at the wheel, while
      // dense planting patches can resolve it away from the driving lines.
      const compaction=lane?.compaction??0;
      const coarsePitch=Math.max(.094,Math.min(spacing,targetEdge(x,z)));
      const pitch=interval ? Math.max(.094,interval) : coarsePitch+compaction*(.094-coarsePitch);
      const seal=compaction*(.58+.20*(lane?.damp??0));
      const gravel=sampleRoadRelief(u,v,pitch,mineral)*(1-seal);
      surface+=(lane?.heightOffset??0)-(lane?.bed??0)*mound+mineral*(gravel-micro);
    } else if(lane?.heightOffset) surface+=lane.heightOffset;
    if(substrateAt && SOIL.relief>0) {
      // Moss and lichen cushions stand a few centimetres proud of the sod,
      // scrapes sit lower. Only where the base grid resolves metre patches
      // (not tree refinement, so planting stays continuous in strength).
      const resolved=1-smooth(.6,1.5,interval || spacing);
      if(resolved>0) {
        const lift=([moss,lichen,humus,thatch])=>.045*moss+.040*lichen-.035*humus+.015*thatch;
        // Under a crown the tree's own duff seat owns the micro-relief.
        let cushion=lift(substrateAt(x,z,stamp,lane))*(1-Math.max(cover,floorWeight));
        // A partly planted tree morphs from the unplanted mosaic, like the
        // refined vertices, so its strength scales the change linearly.
        const strength=treeStrength?.(x,z) || 1;
        if(strength<1) {
          const open=lift(substrateAt(x,z,{...stamp,canopy:0,cover:0},lane,false,true));
          cushion=open+strength*(cushion-open);
        }
        surface+=SOIL.relief*resolved*(1-mineral)*(edit ? 1-edit.exposedSoil : 1)*cushion;
      }
    }
    let y=elevation + surface - baseDatum, floorLitter=litter;
    if(shore) {
      const basin=lake.shape(x,z,elevation-baseDatum,surface);
      y=basin.y;
      // Sunken needle litter and organic mud below the shelf.
      floorLitter=litter+(1-litter)*basin.submerged*(1-basin.beach);
    }
    target.set([x, y, z, 0, 1, 0, u, v, floorLitter,
      tone, contact, 3+.25*mineral], 12 * id);
    if (!interval) gridTop=Math.max(gridTop,target[12*id+1]);
  }
  let tri = 0;
  for (let j = 0; j <= steps; j++) {
    const z = -half + j * spacing;
    for (let i = 0; i <= steps; i++) {
      const x = -half + i * spacing, id = j * stride + i;
      writeSurface(id, x, z, relief(x, z) - datum);
      if (i < steps && j < steps) {
        indices.set([id, id + stride, id + 1, id + 1, id + stride, id + stride + 1], tri);
        tri += 6;
      }
    }
  }
  const yAt = (i, j) => vertices[(clamp(j, 0, steps) * stride + clamp(i, 0, steps)) * 12 + 1];
  for (let j = 0; j <= steps; j++) for (let i = 0; i <= steps; i++) {
    const nx = (yAt(i - 1, j) - yAt(i + 1, j)) / (spacing * (i > 0 && i < steps ? 2 : 1));
    const nz = (yAt(i, j - 1) - yAt(i, j + 1)) / (spacing * (j > 0 && j < steps ? 2 : 1));
    vertices.set(unit([nx, 1, nz]), (j * stride + i) * 12 + 3);
  }

  const outerHeight = (x, z) => relief(x, z) - datum + hillHeight(x, z, half, seed);
  if(travelled) alignTrafficRings(road,half,surround.rings);
  buildSurround(surround.rings, steps, spacing, vertices, indices, writeSurface, outerHeight,!!landform);

  function writeRefined(target,id,x,z) {
    writeSurface(id,x,z,relief(x,z)-datum,0,target);
    const strength=strengthAt?.(x,z) ?? 1;
    if (strength>=1) return;
    // Inserting a vertex reveals another sample of the natural floor. Morph
    // it from the coarse face beneath it so an infinitesimal planting cannot
    // introduce several millimetres of old relief or a new moss/sod patch.
    const u=(x+half)/spacing,v=(z+half)/spacing;
    const i=clamp(Math.floor(u),0,steps-1),j=clamp(Math.floor(v),0,steps-1);
    const a=u-i,b=v-j,base=j*stride+i,upper=a+b>=1;
    const p=(upper ? base+stride+1 : base)*12,q=(base+1)*12,r=(base+stride)*12;
    const wp=upper ? a+b-1 : 1-a-b,wq=upper ? 1-b : a,wr=upper ? 1-a : b;
    const offset=id*12;
    for(const k of [1,3,4,5,6,7,8,9,10]) {
      const coarse=wp*vertices[p+k]+wq*vertices[q+k]+wr*vertices[r+k];
      // The geometric-normal pass blends the fine normal after triangulation.
      target[offset+k]=k>=3 && k<=5 ? coarse : coarse+strength*(target[offset+k]-coarse);
    }
  }
  const imprint=(pits || mire) && {
    targetEdge:(x,z,edge)=>Math.min(pits?.targetEdge(x,z,edge)??Infinity,mire?.targetEdge(x,z,edge)??Infinity),
    stamp(v,i) {
      const scar=pits?.sample(v[i],v[i+2]);
      if(scar) {
        v[i+1]+=scar.heightOffset;
        v[i+8]*=1-scar.mineral;
        v[i+11]+=(3.25-v[i+11])*scar.mineral;
      }
      const patch=mire?.sample(v[i],v[i+2]);
      if(patch)v[i+1]+=mire.lift(patch,v[i],v[i+2],v[i+1]);
      if(scar || patch)gridTop=Math.max(gridTop,v[i+1]);
    }
  };
  let foldGeometry=null;
  if(folds) {
    const sample=new Float32Array(12);
    const heightAt=(x,z)=>{
      writeSurface(0,x,z,relief(x,z)-datum,0,sample);
      if(imprint) imprint.stamp(sample,0);
      return sample[1];
    };
    foldGeometry=folds.map(chart=>({chart,map:chart.prepare(heightAt,{trees})}));
  }
  const refined = planted || road || soilEdge || imprint || lake || water || edits ? refinePlantingTerrain(vertices,indices,tri,targetEdge,
    writeRefined,forest || mire ? 18 : 0,strengthAt,retainFace,!!landform,imprint,travelMetric,!!edits,foldGeometry) : null;

  const surface=refined??{vertices,indices};
  const triangleIndex=refined?.foldBounds?.length ? createTerrainTriangleIndex(surface.vertices,surface.indices,refined.foldBounds) : null;
  const finalY=imprint ? (i,j)=>surface.vertices[(j*stride+i)*12+1] : yAt;
  const surroundOffset=refined?.surroundOffset;

  // Match the exact diagonal and barycentric interpolation used by the mesh.
  const groundHeight = (x, z) => {
    if(triangleIndex?.contains(x,z)) {
      const top=triangleIndex.topAt(x,z);
      if(Number.isFinite(top)) return top;
    }
    if (Math.max(Math.abs(x), Math.abs(z)) > half) return surroundHeight(x,z,surround.rings,surface.vertices,surface.indices,surroundOffset);
    const u = clamp((x + half) / spacing, 0, steps), v = clamp((z + half) / spacing, 0, steps);
    const i = Math.min(steps - 1, Math.floor(u)), j = Math.min(steps - 1, Math.floor(v));
    const a = u - i, b = v - j;
    const face=2*(j*steps+i)+Number(a+b>=1);
    // Evaluate untouched faces identically whether a distant site is refined
    // or not. This preserves the exact contact position of ambient clutter.
    if (refined?.isSplit(face)) return refined.height(face,x,z);
    return a + b < 1
      ? (1 - a - b) * finalY(i, j) + a * finalY(i + 1, j) + b * finalY(i, j + 1)
      : (a + b - 1) * finalY(i + 1, j + 1) + (1 - a) * finalY(i, j + 1) + (1 - b) * finalY(i + 1, j);
  };

  // Walk rows of the existing height evaluator's triangulation. A long
  // diagonal traverses a narrow strip, including its finely split root banks.
  function visitGrid(p,d,r,visit) {
    const minZ=Math.min(p[2],p[2]+d[2])-r, maxZ=Math.max(p[2],p[2]+d[2])+r;
    const minX=Math.min(p[0],p[0]+d[0])-r, maxX=Math.max(p[0],p[0]+d[0])+r;
    if(Math.min(p[1],p[1]+d[1])-r<=gridTop && maxX>=-half && minX<=half) {
      const start=Math.max(0,Math.floor((minZ+half)/spacing));
      const end=Math.min(steps-1,Math.floor((maxZ+half)/spacing));
      for(let j=start;j<=end;j++) {
        let x0=minX,x1=maxX;
        if(d[2]!==0) {
          const a=(j*spacing-half-r-p[2])/d[2],b=((j+1)*spacing-half+r-p[2])/d[2];
          const xa=p[0]+d[0]*clamp(a,0,1),xb=p[0]+d[0]*clamp(b,0,1);
          x0=Math.min(xa,xb)-r;x1=Math.max(xa,xb)+r;
        }
        const left=Math.max(0,Math.floor((x0+half)/spacing));
        const right=Math.min(steps-1,Math.floor((x1+half)/spacing));
        if(left>right)continue;
        const lo=2*(j*steps+left),hi=2*(j*steps+right+1);
        if(refined)refined.visitFaces(lo,hi,visit);
        else visit(vertices,indices,lo*3,hi*3);
      }
    }
    const outer=Math.max(maxX,maxZ,-minX,-minZ);
    if(outer<=half)return;
    const inner=Math.max(0,minX,minZ,-maxX,-maxZ);
    for(const ring of surround.rings) {
      if(ring.radius>=inner) {
        const a=ring.firstIndex,b=a+12*(ring.count+ring.previous);
        visit(surface.vertices,surface.indices,surroundOffset?surroundOffset(a):a,surroundOffset?surroundOffset(b):b);
      }
      if(ring.radius>=outer)break;
    }
  }

  const visitGround=triangleIndex ? triangleIndex.combine(visitGrid) : visitGrid;
  const collision=createTerrainCollision(visitGround,groundHeight,triangleIndex);

  // The substrate relief and hummock shoots use the same material charts.
  // Read the moss area through the deposited litter at the tuft's footprint.
  const cutField=edits?.list.find(c=>c.kind==='landform');
  function mossAt(x,z,interval=.08,chart) {
    const scar=pits?.sample(x,z);
    let room=(1-(mire?.sample(x,z)?.weight??0))*mossRoom(x,z)*(road?.sample(x,z).grassDensity??1)*(1-(scar?.grassExclusion??0));
    if(room && cutField && edits.inside(x,z)) {
      const wall=cutField.materialAt(x,z,macroAt(x,z));
      if(wall) room*=(1-wall.exposedSoil)*(1-.55*wall.stream);
    }
    if(room===0 && !chart) return 0;
    const {u,v,substrate,bareMineral}=naturalPatch(x,z,0);
    const {cover,contact,canopy}=sampleStamp(x,z);
    const litter=(substrate+(1-substrate)*cover)*(1-(scar?.mineral??0));
    if(chart) chart.set([u,v,litter,substrateTone(x,z,0,canopy),contact]);
    return room*(1-bareMineral*(1-cover))*scanGround(u,v,litter,interval).moss;
  }
  // Gameplay and understory systems use the same local substrate and crown
  // deposition that generated the mesh. Height is the final triangle plane.
  function sampleSoil(x,z,stamp=sampleStamp(x,z),lane=road?.sample(x,z)) {
    const patch=naturalPatch(x,z,0);
    const mineral=mineralAt(patch,stamp.cover,lane), scar=pits?.sample(x,z);
    let grassDensity=patch.grassDensity*(1-(scar?.grassExclusion??0)),dead=0;
    if(substrateAt && SOIL.grass) {
      // Carpets of moss and lichen and bare humus leave little room for
      // grass; dry thatch is the standing-dead part of the same sward.
      const [moss,lichen,humus,thatch]=substrateAt(x,z,stamp,lane);
      grassDensity*=clamp(1-.85*moss-.9*lichen-.8*humus,0,1);
      dead=.45*thatch;
    }
    const mireWeight=mire?.sample(x,z)?.weight??0;
    grassDensity*=1-smooth(.06,.68,mireWeight);
    let litter=(patch.substrate+(1-patch.substrate)*stamp.cover)*(1-(scar?.mineral??0));
    let soilMineral=mineral+(1-mineral)*(scar?.mineral??0);
    const edit=edits?.inside(x,z) ? edits.materialAt(x,z,macroAt(x,z,stamp)) : null;
    if(!edit) return {mireWeight,litter,mineral:soilMineral,grassDensity,dead};
    // Landform faces are bare mineral soil; the damp floor and the toe hold
    // litter rather than sward. Same hints as the drawn vertices.
    litter+=(1-litter)*Math.min(1,.75*edit.toe+.35*edit.wet)*(1-edit.exposedSoil);
    soilMineral=Math.max(soilMineral,edit.mineral??edit.exposedSoil);
    grassDensity*=(1-edit.exposedSoil)*(1-.55*edit.wet)*(1-.45*edit.toe);
    return {mireWeight,litter,mineral:soilMineral,grassDensity,dead,landform:edit};
  }
  // Macro elevation before the surface contributors (as in writeSurface).
  function macroAt(x,z,stamp=null) {
    let e=Math.max(Math.abs(x),Math.abs(z))>half ? outerHeight(x,z) : relief(x,z)-datum;
    const site=landform?.(x,z);
    if(site) {const {grade,gradeAmount}=stamp??sampleStamp(x,z);e+=site.height+gradeAmount*(grade-site.height);}
    if(water && !preWater) e+=water.earthwork.delta(x,z);
    return e;
  }
  function sampleGround(x,z) {
    const stamp=sampleStamp(x,z),lane=road?.sample(x,z),soil=sampleSoil(x,z,stamp,lane);
    return {...soil,height:groundHeight(x,z),canopy:stamp.canopy,
      grassDensity:soil.grassDensity*(lane?.grassDensity??1)};
  }
  // At partial planting influence the original hillside is still exposed
  // under the root plate. Seat its downhill cut into that slope while the
  // bole stays upright. The stem datum always starts on the final triangles.
  const siteHeights=trees.map((tree,i)=>{
    if (!i) return 0;
    const x=tree.x??tree.pos?.[0]??0,z=tree.z??tree.pos?.[2]??0;
    const stem=groundHeight(x,z);
    if (!landform || strengths[i]===1) return stem;
    const scale=tree.scale??1;
    const reach=2.3*scale*Math.max(tree.widthX??1,tree.widthZ??1);
    let low=stem;
    for(let k=0;k<16;k++) {
      const angle=k*TAU/16,dx=reach*Math.cos(angle),dz=reach*Math.sin(angle);
      low=Math.min(low,groundHeight(x+dx,z+dz),groundHeight(x+.5*dx,z+.5*dz));
    }
    // The existing skirt buries its trimmed edge 90 mm in prototype
    // coordinates. Allow 25 mm for unsampled facets and bark displacement.
    const growth=standForms[tree.prototypeIndex]?.growth??1;
    const clearance=.065*scale/growth;
    return stem+(1-smooth(.9,1,strengths[i]))*Math.min(0,low+clearance-stem);
  });
  const details = makeGroundDebris({road,trees, logsEnabled,stonesEnabled,forest, half, ambientRadius, strengths, seed, groundHeight, sampleStamp, mossAt, onDetail});
  const travelSoilAt=road?.profile==='woodland' ? road.sample : null;
  const seatedMire=mire?.onGround(groundHeight);
  const mireAt=seatedMire?.sample;
  const bankMaterial=refined?.bankMaterial;
  const bankEvents=new Map(foldGeometry?.filter(f=>f.map.event).map(f=>[f.chart.id,f.map]));
  const ground={bankMaterial,mireAt,vertices:surface.vertices,indices:surface.indices,travelSoilAt};
  const terrainLod = refined?.render && {...refined.render,bankMaterial,mireAt,vertices:refined.vertices,travelSoilAt};
  return {bankEvents,surfaceEdits:edits,collision,macroAt,mire:seatedMire,siteStrengths:strengths,siteHeights,contactChart:planted?contactChart:null,terrainLod,ground, details, groundHeight,sampleGround,sampleSoil,visitGround,sampleStamp,mossAt,half,substrate:substrateAt,toneAt:(x,z)=>substrateTone(x,z,0,sampleStamp(x,z).canopy)};
}
