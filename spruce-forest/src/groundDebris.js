import {LitterContact} from './litterContact.js';
import {addUnderstory} from './groundUnderstory.js';
import {stones} from './groundStonesBaked.js';
import {turfHeight,turfMoss} from './groundTurfBaked.js';
import {mossShoots,mossTips} from './groundMossBaked.js';
import {makeRootPaths} from './rootPaths.js';
import {addScannedWindfall} from './fallenWood.js';
import {makeFallenConePlacer} from './groundCones.js';
import {TAU, clamp, cross, sub, norm as unit, rng as randomSequence} from './treeMath.js';

const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const tint = (color, scalar) => color.map(c => c * scalar);

export class DetailMesh {
  vertices = [];
  indices = [];

  vertex(p, n, uv, color, material = 4) {
    const id = this.vertices.length / 12;
    this.vertices.push(...p, ...n, ...uv, ...color, material);
    return id;
  }

  // Orient generated patches against their shading normals, including the
  // underside of scales, the pebble bases, and the two ends of broken sticks.
  triangle(a, b, c) {
    const v = this.vertices, i = a * 12, j = b * 12, k = c * 12;
    const abx = v[j] - v[i], aby = v[j + 1] - v[i + 1], abz = v[j + 2] - v[i + 2];
    const acx = v[k] - v[i], acy = v[k + 1] - v[i + 1], acz = v[k + 2] - v[i + 2];
    const facing = (aby * acz - abz * acy) * (v[i + 3] + v[j + 3] + v[k + 3])
      + (abz * acx - abx * acz) * (v[i + 4] + v[j + 4] + v[k + 4])
      + (abx * acy - aby * acx) * (v[i + 5] + v[j + 5] + v[k + 5]);
    if (facing < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  finish() {
    return {vertices: new Float32Array(this.vertices), indices: new Uint32Array(this.indices)};
  }
}

function addPebble(mesh, x, z, h, rng, scale) {
  const angle = rng() * TAU, phase = rng() * TAU;
  const wide = scale * (0.58 + rng() * 0.65), tall = scale * (0.31 + rng() * 0.39);
  const centerY = h(x, z) - tall * (0.13 + rng() * 0.37);
  const warm = rng(), grey = 0.050 + 0.102 * rng();
  const color = [grey * (1.06 + 0.19 * warm), grey, grey * (0.84 - 0.12 * warm)];
  const shape = Array.from({length: 8}, () => 0.72 + 0.48 * rng());
  let previous;
  for (let j = 0; j <= 4; j++) {
    // The top and base rings are small caps; their width avoids duplicate pole triangles.
    const lat = (j / 4 - 0.5) * Math.PI * 0.965;
    const ring = [];
    for (let i = 0; i < 8; i++) {
      const a = phase + (i + 0.20 * (j % 2)) * TAU / 8;
      const sx = Math.cos(a), sz = Math.sin(a), r = shape[i] * Math.cos(lat);
      const u = r * sx * wide, v = r * sz * scale;
      const p = [x + u * Math.cos(angle) - v * Math.sin(angle),
        centerY + tall * (Math.sin(lat) + (0.16 * Math.cos(2 * a) - 0.12 * Math.sin(a)) * r),
        z + u * Math.sin(angle) + v * Math.cos(angle)];
      const nx = sx * Math.cos(lat) / wide, nz = sz * Math.cos(lat) / scale;
      const n = unit([nx * Math.cos(angle) - nz * Math.sin(angle), Math.sin(lat) / tall, nx * Math.sin(angle) + nz * Math.cos(angle)]);
      ring.push(mesh.vertex(p, n, [0, 0], tint(color, (0.84 + 0.20 * rng()) * (0.79 + 0.26 * (0.5 + n[1] * 0.5))), 10));
    }
    if (previous) for (let i = 0; i < 8; i++) {
      const next = (i + 1) % 8;
      mesh.triangle(previous[i], previous[next], ring[i]);
      mesh.triangle(ring[i], previous[next], ring[next]);
    }
    if (j === 0 || j === 4) for (let i = 1; i < 7; i++) mesh.triangle(ring[0], ring[i], ring[i + 1]);
    previous = ring;
  }
}

// Shrink the exposed shell of a scanned mossy rock around a buried datum.
// Each vertex retains measured shape, normal and diffuse mineral/moss pigment.
export function addScannedStone(mesh,x,z,h,rng,radius) {
  const specimen=Math.floor(rng()*stones.length), first=mesh.vertices.length/12;
  const fine=radius>.042 && Math.hypot(x,z)<18;
  const shape=stones[specimen][Number(fine)];
  const tileX=168*(specimen%3)+4.5, tileY=168*Math.floor(specimen/3)+4.5;
  const yaw=rng()*TAU, c=Math.cos(yaw), s=Math.sin(yaw), base=h(x,z);
  const heightScale=.70+.32*rng(), tone=.74+.23*rng(), embed=.025+.035*rng();
  for(let i=0;i<shape.vertices.length;i+=8) {
    const v=shape.vertices, u=v[i]/127.5-1, y=v[i+1]/127.5-1, w=v[i+2]/127.5-1;
    const nx=v[i+3]/127.5-1, ny=(v[i+4]/127.5-1)/heightScale, nz=v[i+5]/127.5-1;
    const p=[x+radius*(c*u-s*w),base+radius*(heightScale*y-embed),z+radius*(s*u+c*w)];
    const normal=unit([c*nx-s*nz,ny,s*nx+c*nz]);
    const uv=[2+(tileX+159*v[i+6]/255)/1024, (tileY+159*v[i+7]/255)/1024];
    // Damp mineral and humus narrow to a band at the buried flank.
    const edge=smooth(-.003,.009,p[1]-h(p[0],p[2]));
    const wetTone=tone*(.82+.18*edge);
    mesh.vertex(p,normal,uv,[wetTone,wetTone,wetTone],10);
  }
  for(let i=0;i<shape.indices.length;i+=3) mesh.triangle(first+shape.indices[i],first+shape.indices[i+1],first+shape.indices[i+2]);
  mesh.contact?.stone(mesh.vertices,first,shape.indices,h,fine);
}

export function addTwigSegment(mesh, points, baseRadius, color, heightAt, taper = 0.84) {
  let previous, run = 0;
  for (let j = 0; j < points.length; j++) {
    const p = points[j], t = j / (points.length - 1);
    if (j > 0) run += Math.hypot(...sub(p, points[j - 1]));
    const direction = unit(sub(points[Math.min(j + 1, points.length - 1)], points[Math.max(0, j - 1)]));
    const a = unit(cross(direction, [0, 1, 0])), b = cross(direction, a);
    const ring = [], radius = baseRadius * (1 - taper * t);
    if(j>0 && mesh.contact) {
      const q=points[j-1], prevR=baseRadius*(1-taper*(j-1)/(points.length-1));
      mesh.contact.segment(q,p,prevR,radius,q[1]-heightAt(q[0],q[2]),p[1]-heightAt(p[0],p[2]));
    }
    for (let k = 0; k <= 6; k++) {
      const phi = k * TAU / 6;
      const n = a.map((v, m) => v * Math.cos(phi) + b[m] * Math.sin(phi));
      const section = radius * (1 + 0.09 * Math.cos(3 * phi + j));
      ring.push(mesh.vertex(p.map((v, m) => v + n[m] * section), n,
        [k / 6, run * 1.65], tint(color, 0.82 + 0.18 * n[1]), 13));
    }
    if (previous) for (let k = 0; k < 6; k++) {
      mesh.triangle(previous[k], ring[k], previous[k + 1]);
      mesh.triangle(previous[k + 1], ring[k], ring[k + 1]);
    }
    if (j === 0 || j === points.length - 1) {
      const endN = j === 0 ? direction.map(v => -v) : direction, cut = [];
      for (let k = 0; k < 6; k++) {
        const q = ring[k] * 12, phi = k*TAU/6;
        cut.push(mesh.vertex(mesh.vertices.slice(q, q + 3), endN, [Math.cos(phi),Math.sin(phi)], [0.25, 0.16, 0.094], 15));
      }
      for (let k = 1; k < 5; k++) mesh.triangle(cut[0], cut[k], cut[k + 1]);
    }
    previous = ring;
  }
}

// Loose needles and fresh needle-bearing fragments share a peaked needle
// cross-section. The folded edge normals still read at a grazing angle.
export function needleBlade(mesh, start, middle, end, width, color) {
  const dx = end[0] - start[0], dz = end[2] - start[2], run = Math.hypot(dx, dz);
  const sx = -dz / run, sz = dx / run, slope = (end[1] - start[1]) / run;
  const normal = unit([-dx / run * slope, 1, -dz / run * slope]);
  const vertex = (p, side, shade) => mesh.vertex(p,
    unit([normal[0] + side * sx, normal[1], normal[2] + side * sz]), [0, 0], tint(color, shade));
  const root = vertex(start, 0, 0.64), tip = vertex(end, 0, 0.87);
  const left = vertex([middle[0] - sx * width, middle[1], middle[2] - sz * width], -0.75, 0.85);
  const right = vertex([middle[0] + sx * width, middle[1], middle[2] + sz * width], 0.75, 0.92);
  const ridge = vertex([middle[0], middle[1] + width * 0.69, middle[2]], 0, 1.05);
  mesh.triangle(root, left, ridge);
  mesh.triangle(root, ridge, right);
  mesh.triangle(tip, ridge, left);
  mesh.triangle(tip, right, ridge);
}

export function addRetainedNeedles(mesh, twig, h, rng, age) {
  const a = twig.at(-2), b = twig.at(-1), run = sub(b, a), length = Math.hypot(...run);
  const yaw = Math.atan2(run[2], run[0]), count = Math.floor(length / 0.0024), phase = rng() * TAU;
  const color = [0.039 + age * 0.103, 0.062 + age * 0.027, 0.019 + age * 0.021];
  for (let i = 0; i < count; i++) {
    if (rng() < 0.23 + 0.43 * age) continue;
    const t = (i + 0.35 * rng()) / count, root = a.map((v, k) => v + run[k] * t);
    const turn = phase + i * 2.399963, spread = Math.sin(turn) * (0.68 + 0.71 * rng());
    const dir = yaw + spread, len = 0.010 + 0.014 * rng(), dx = len * Math.cos(dir), dz = len * Math.sin(dir);
    const endY = Math.max(h(root[0] + dx, root[2] + dz) + 0.0004,
      root[1] + len * (0.20 + 0.40 * Math.cos(turn)));
    const end = [root[0] + dx, endY, root[2] + dz];
    const bend = 0.13 * len * spread;
    const mid = [root[0] + dx * 0.46 - bend * Math.sin(dir),
      0.50 * (endY + root[1]) + 0.0014, root[2] + dz * 0.46 + bend * Math.cos(dir)];
    needleBlade(mesh, root, mid, end, 0.00054, tint(color, 0.71 + 0.64 * rng()));
  }
}

export function addTwig(mesh, x, z, h, rng, detailed) {
  const length = 0.13 + rng() ** 1.8 * 0.52, baseRadius = 0.0026 + length * (0.007 + 0.013 * rng());
  const a = rng() * TAU, bend = (rng() - 0.5) * 0.41, arch = length * (0.004 + 0.029 * rng());
  const weather = rng();
  const points = [];
  for (let j = 0; j < 5; j++) {
    const t = j / 4, u = x + length * t * Math.cos(a + bend * t), v = z + length * t * Math.sin(a + bend * t);
    points.push([u, h(u, v) + baseRadius * (0.64 - t * 0.54) + Math.sin(t * Math.PI) * arch, v]);
  }
  const shade = 0.68 + rng() * 0.46;
  const bark = tint([0.067 + 0.101 * weather, 0.037 + 0.091 * weather, 0.018 + 0.081 * weather], shade);
  const retained = detailed && rng() < 0.34, age = rng();
  addTwigSegment(mesh, points, baseRadius, bark, h, retained ? 0.88 : 0.31 + 0.49 * rng());
  if (retained) addRetainedNeedles(mesh, points, h, rng, age);
  for (let j = 1; j < 4; j++) {
    if (rng() < 0.38) continue;
    const p = points[j], a2 = a + (rng() < 0.5 ? -1 : 1) * (0.45 + rng() * 0.73);
    const len = length * (0.16 + 0.23 * rng());
    const endX = p[0] + len * Math.cos(a2), endZ = p[2] + len * Math.sin(a2);
    const q = [endX, h(endX, endZ) + .002 + rng() * 0.004, endZ];
    const mid = [(p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5 + 0.003, (p[2] + q[2]) * 0.5];
    const lateral = [p, mid, q];
    addTwigSegment(mesh, lateral, baseRadius * (0.44 - j * 0.065), bark, h);
    if (retained) addRetainedNeedles(mesh, lateral, h, rng, age);
  }
}

export function addNeedle(mesh, x, z, h, rng, angle, age) {
  const a = angle + (rng()-.5)*2.5 + (rng()<.5?Math.PI:0), len = 0.010 + rng() * 0.019, w = 0.00042 + rng() * 0.0005;
  const dx = Math.cos(a) * len, dz = Math.sin(a) * len, wx = -Math.sin(a) * w, wz = Math.cos(a) * w;
  const y = h(x, z) - 0.0004, end = h(x + dx, z + dz) + 0.0004;
  const midX = x + dx * 0.48 - wx, midZ = z + dz * 0.48 - wz;
  const midY = Math.max(h(midX, midZ), (y + end) / 2) + (0.6 + 1.5 * rng()) * w;
  const c = tint([0.173 - 0.108 * age, 0.086 - 0.042 * age, 0.034 - 0.010 * age], 0.66 + 0.74 * rng());
  const first = mesh.vertices.length / 12;
  needleBlade(mesh, [x, y, z], [midX, midY, midZ], [x + dx, end, z + dz], w, c);
  if (mesh.followNeedle) mesh.followNeedle(first, mesh.vertices.length / 12, h);
}

export function addGrass(mesh, x, z, h, rng) {
  const y = h(x, z) - 0.002;
  const tall = 0.046 + rng() * 0.10;
  const theme = rng(), green = [0.070 + theme * 0.07, 0.090 + theme * 0.058, 0.025 + theme * 0.021];
  const count = 6 + Math.floor(rng() * 5);
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996 + rng() * 0.71, height = tall * (0.45 + 0.75 * rng());
    const ex = Math.cos(a), ez = Math.sin(a), leaning = 0.20 + 0.83 * rng();
    const sx = x + 0.009 * ex * rng(), sz = z + 0.009 * ez * rng(), width = 0.0015 + height * 0.011;
    const blade = [];
    for (const t of [0, 0.58, 1]) {
      const r = height * (0.12 * t + leaning * t * t);
      const w = width * (1 - t);
      const n = unit([-ex * (1 - t * 0.6), 0.25 + 0.72 * t, -ez * (1 - t * 0.6)]);
      const p = [sx + ex * r, y + height * (t - t * t * leaning * 0.41), sz + ez * r];
      const c = tint(green, 0.52 + 0.58 * t);
      const left = mesh.vertex([p[0] - ez * w, p[1], p[2] + ex * w], n, [0, 0], c);
      const right = w === 0 ? left : mesh.vertex([p[0] + ez * w, p[1], p[2] - ex * w], n, [0, 0], c);
      blade.push([left, right]);
    }
    mesh.triangle(blade[0][0], blade[0][1], blade[1][0]);
    mesh.triangle(blade[1][0], blade[0][1], blade[1][1]);
    mesh.triangle(blade[1][0], blade[1][1], blade[2][0]);
  }
}

// A shed seed scale folds around its midrib. Larger bark pieces have torn
// corners, an exposed red-brown side and a grey, drier outer surface.
export function addFragment(mesh, x, z, heightAt, rng, bark, angle) {
  const length = bark ? 0.023 + 0.067*rng() : 0.015 + 0.014*rng();
  const width = length*(bark ? 0.32 + 0.39*rng() : 0.49 + 0.25*rng());
  const dx = Math.cos(angle), dz = Math.sin(angle), curl = width*(0.1+0.38*rng());
  const profile = bark ? [0.59,0.93,0.81,0.53] : [0.035,0.68,1,0.10];
  const color = bark ? [0.102,0.074,0.057] : [0.172,0.095,0.055];
  const shade = 0.59+0.93*rng();
  const edge = [];
  let previous;
  for (let j = 0; j < profile.length; j++) {
    const t = j/(profile.length-1), row = [];
    for (let k = -1; k <= 1; k++) {
      const along = length*(t-0.5+0.11*(rng()-0.5));
      const across = k*width*profile[j]*(0.39+0.16*rng());
      const u = x+dx*along-dz*across, v = z+dz*along+dx*across;
      const lift = curl*(0.55*t*t+Math.abs(k)*profile[j]*(0.40+0.32*rng()));
      const p = [u,heightAt(u,v)+lift-0.0007,v];
      const n = unit([0.38*k*dz,1,-0.38*k*dx]);
      row.push(mesh.vertex(p,n,[k,t],tint(color,shade*(0.83+0.12*k+0.16*rng())),11));
    }
    if (previous) for (let k = 0; k < 2; k++) {
      mesh.triangle(previous[k],row[k],row[k+1]);
      mesh.triangle(previous[k],row[k+1],previous[k+1]);
    }
    edge.push(row); previous=row;
  }
  if (bark) {
    // Side fibres remain visible from a grazing camera.
    const rim=[...edge[0],edge[1][2],edge[2][2],...edge[3].slice().reverse(),edge[2][0],edge[1][0]];
    const unders = rim.map(id=>{
      const i=id*12, p=mesh.vertices.slice(i,i+3);
      p[1]-=0.0015+width*.057;
      return mesh.vertex(p,[0,-1,0],[0,0],tint([0.159,0.081,0.039],shade),4);
    });
    for (let i=0;i<rim.length;i++) {
      const j=(i+1)%rim.length;
      mesh.triangle(rim[i],rim[j],unders[j]); mesh.triangle(rim[i],unders[j],unders[i]);
    }
  }
}

const smallMossTips=mossTips.filter(shoot=>shoot.indices.length<=72);
const srgbLinear=Array.from({length:256},(_,i)=>{
  const v=i/255;
  return v<0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4;
});

// A donor frond's lowest vertex can sit to one side of its anchor. On a
// steep mat use the mesh footprint to submerge that vertex by a fraction
// of a millimetre, translating the frond with its own attached leaflets.
function seatMossShoot(mesh, first, end, height) {
  const v=mesh.vertices;
  let gap=Infinity;
  for(let i=12*first;i<12*end;i+=12) {
    gap=Math.min(gap,v[i+1]-height(v[i],v[i+2]));
    if(gap<=-.0003) return;
  }
  for(let i=12*first+1;i<12*end;i+=12) v[i]-=gap+.0003;
}

// Individual shoots are silhouettes meshed from a moss specimen. Arch and
// twist the stipe and cup its lateral leaflets into different planes.
export function addMoss(mesh,x,z,h,rng,spread,coarse=false) {
  const axis = TAU*rng(), dx=Math.cos(axis), dz=Math.sin(axis);
  const count = coarse ? 2+Math.floor(2*rng()) : 11+Math.floor(10*rng()), phase=rng()*TAU;
  for (let i=0;i<count;i++) {
    const a=phase+i*2.39996+.74*(rng()-.5), r=Math.sqrt((i+.3*rng())/count);
    const u=r*Math.cos(a)*spread, v=r*Math.sin(a)*spread*.53;
    const px=x+dx*u-dz*v, pz=z+dz*u+dx*v, base=h(px,pz)-.0008;
    const yaw=a+.84*(rng()-.5)+axis, cx=Math.cos(yaw), cz=Math.sin(yaw);
    const length=(.018+.042*rng())*(1.15-.3*r), lean=.34+.7*rng();
    const shift=rng()-.5, width=.7+.57*rng(), tone=.76+.54*rng();
    const forms=coarse?smallMossTips:mossShoots;
    const form=forms[Math.floor(rng()*forms.length)];
    const first=mesh.vertices.length/12;
    for (let j=0;j<form.vertices.length;j+=6) {
      const f=form.vertices, w=(f[j]-128)/126*width, t=f[j+1]/255, relief=f[j+2]/255-.48;
      const bend=(lean*t*t+.48*Math.abs(w)*Math.abs(w)+.046*relief)*length;
      const across=(w+shift*t*t*.20)*length;
      const y=base+length*(t-.46*t*t*lean+.035*relief);
      const n=unit([cx*(.65-.50*t)-cz*w*1.6,.41+t*.60,cz*(.65-.50*t)+cx*w*1.6]);
      const color=[srgbLinear[f[j+3]]*.79,srgbLinear[f[j+4]],srgbLinear[f[j+5]]*1.12];
      mesh.vertex([px+cx*bend-cz*across,y,pz+cz*bend+cx*across],n,[0,0],tint(color,tone));
    }
    for (let j=0;j<form.indices.length;j+=3) {
      mesh.triangle(first+form.indices[j],first+form.indices[j+1],first+form.indices[j+2]);
    }
    if (mesh.followShoot) mesh.followShoot(first, mesh.vertices.length / 12, px, pz, base + .0008);
    else seatMossShoot(mesh,first,mesh.vertices.length/12,h);
  }
}

function turfField(field,u,v) {
  const x=clamp(u,0,1)*23,z=clamp(v,0,1)*23,i=Math.min(22,Math.floor(x)),j=Math.min(22,Math.floor(z));
  const ax=x-i,az=z-j,k=j*24+i;
  return ((1-az)*((1-ax)*field[k]+ax*field[k+1])+az*((1-ax)*field[k+24]+ax*field[k+25]))/255;
}

// A tuft has a visible soil edge, shallow scanned hummocks, and raised
// shoots on the mossiest parts of that same chart. All margins bury into
// the underlying terrain. The image is sampled from its own atlas subchart.
export function addTurf(mesh,x,z,h,rng,heading,size,rootCap=false) {
  const yaw=heading+.82*(rng()-.5), c=Math.cos(yaw),s=Math.sin(yaw);
  const width=size*(.40+.48*rng()), phase=TAU*rng(), turn=TAU*rng();
  const depth=.015+.027*rng(), tone=.72+.27*rng(), side=15;
  const boundary=a=>.77+.17*Math.cos(3*a+phase)+.11*Math.sin(5*a+turn)+.07*Math.cos(8*a-phase);
  function point(a,r) {
    const x0=Math.cos(a)*r*boundary(a),z0=Math.sin(a)*r*boundary(a);
    const u=.5+.485*x0, v=.5+.485*z0;
    const dx=.5*size*x0,dz=.5*width*z0, wx=x+c*dx-s*dz,wz=z+s*dx+c*dz;
    const interior=1-smooth(.32,1,r);
    const shoulder=1+.44*x0*Math.cos(turn)+.38*z0*Math.sin(turn);
    const elevation=h(wx,wz)-.003+depth*shoulder*interior*(.18+.96*turfField(turfHeight,u,v));
    return {p:[wx,elevation,wz],u,v};
  }
  const rings=[], triangles=[];
  function vertex(a,r) {
    const q=point(a,r);
    const at=mesh.vertex(q.p,[0,1,0],[-(388.5+207*q.u)/1024,(432.5+207*q.v)/1024],[tone,tone,1-smooth(.56,1,r)],10);
    return at;
  }
  const center=vertex(0,0);
  for(let row=1;row<=5;row++) {
    const ring=[];
    for(let i=0;i<side;i++)ring.push(vertex((i+.16*Math.sin(row*1.1))*TAU/side,row/5));
    const previous=rings[rings.length-1];
    for(let i=0;i<side;i++) {
      const o=(i+1)%side;
      if(previous) triangles.push(previous[i],ring[i],previous[o],previous[o],ring[i],ring[o]);
      else triangles.push(center,ring[i],ring[o]);
    }
    rings.push(ring);
  }
  // Sampled topography is centimetres tall; use geometric slope in the
  // lighting basis beneath the scanned tangent-space normal map.
  const normals=new Float32Array((mesh.vertices.length/12-center)*3);
  const v=mesh.vertices;
  for(let i=0;i<triangles.length;i+=3) {
    const ids=triangles.slice(i,i+3),p=ids.map(k=>v.slice(12*k,12*k+3));
    let n=cross(sub(p[1],p[0]),sub(p[2],p[0]));
    if(n[1]<0)n=n.map(k=>-k);
    for(const id of ids) for(let d=0;d<3;d++) normals[(id-center)*3+d]+=n[d];
    mesh.triangle(...ids);
  }
  for(let id=center;id<v.length/12;id++) {
    const k=(id-center)*3,n=unit([normals[k],normals[k+1],normals[k+2]]);
    for(let d=0;d<3;d++)v[id*12+3+d]=n[d];
  }
  if(rootCap) {
    // Bark fissures can drop several millimetres between two rim samples.
    // Close only exposed rim sections with a dark fibrous edge into the bark.
    const rim=rings.at(-1),burial=new Float32Array(rim.length);
    for(let i=0;i<rim.length;i++) {
      const j=(i+1)%rim.length,a=rim[i]*12,b=rim[j]*12;
      const dx=v[b]-v[a],dy=v[b+1]-v[a+1],dz=v[b+2]-v[a+2];
      const steps=Math.ceil(Math.hypot(dx,dz)/.001);
      let gap=0;
      for(let k=0;k<=steps;k++) {
        const t=k/steps;
        gap=Math.max(gap,v[a+1]+t*dy-h(v[a]+t*dx,v[a+2]+t*dz));
      }
      if(gap>0) {
        burial[i]=Math.max(burial[i],gap+.002);
        burial[j]=Math.max(burial[j],gap+.002);
      }
    }
    const foot=rim.map((id,i)=>{
      if(!burial[i])return id;
      const a=id*12;
      return mesh.vertex([v[a],v[a+1]-burial[i],v[a+2]],
        unit([v[a]-x,0,v[a+2]-z]),[v[a+6],v[a+7]],[tone*.62,tone*.62,0],10);
    });
    for(let i=0;i<rim.length;i++) {
      const j=(i+1)%rim.length;
      if(rim[i]!==foot[i])mesh.triangle(rim[i],foot[i],rim[j]);
      if(rim[j]!==foot[j])mesh.triangle(foot[i],foot[j],rim[j]);
    }
  }
  // Anchor groups to the interpolated top shell, including shoots close to
  // the ragged margin and old needles buried between neighbouring spears.
  const surface=(px,pz)=>{
    for(let i=0;i<triangles.length;i+=3) {
      const a=triangles[i]*12,b=triangles[i+1]*12,d=triangles[i+2]*12;
      const ex=v[b]-v[a],ez=v[b+2]-v[a+2],fx=v[d]-v[a],fz=v[d+2]-v[a+2];
      const den=ex*fz-ez*fx,xx=px-v[a],zz=pz-v[a+2];
      const u=(xx*fz-zz*fx)/den,w=(ex*zz-ez*xx)/den;
      if(u>=0&&w>=0&&u+w<=1)return Math.max(h(px,pz),v[a+1]+u*(v[b+1]-v[a+1])+w*(v[d+1]-v[a+1]));
    }
    return h(px,pz);
  };
  const shoots=7+Math.floor(10*rng());
  for(let k=0;k<shoots;k++) {
    const q=point(rng()*TAU,.23+.69*rng());
    if(rng()<.24-.21*turfField(turfMoss,q.u,q.v))continue;
    addMoss(mesh,q.p[0],q.p[2],surface,rng,.009+.019*rng(),true);
  }
  // Old falls are partly engulfed by shoots. Some fresh needles span two
  // moss lobes and leave a continuous line across the material boundary.
  const drift = yaw + rng() * TAU, age = rng(), count = 4 + Math.floor(12 * rng());
  for (let i = 0; i < count; i++) {
    const site = point(rng() * TAU, Math.sqrt(rng()));
    addNeedle(mesh, site.p[0], site.p[2], surface, rng, drift, age);
  }
}

// A moss lawn rises from several connected growing fronts. Its feet and the
// exposed soil share one continuous PBR chart in world metres. Thin tributaries
// between lobes sink below the leaf litter wherever the actual scan is brown.
function addMossLawn(mesh, emit, x, z, h, mossAt, rng) {
  const turn = rng() * TAU, cs = Math.cos(turn), sn = Math.sin(turn);
  const length = 0.78 + 0.94 * rng(), width = (0.27 + 0.50 * rng()) * Math.sqrt(length);
  const depth = 0.048 + 0.063 * rng(), phase = rng() * TAU, curl = 0.15 + 0.47 * rng();
  const along = Math.ceil(length / 0.13), across = 6, stride = across + 1;
  const chart = new Float32Array(5), nodes = [], faces = [], crests = [];
  let tallest = 0;
  for (let j = 0; j <= along; j++) {
    const t = j / along, path = (t - 0.5) * length;
    const meander = width * curl * Math.sin(4.6 * t + phase);
    const edge = 0.17 + 0.83 * Math.sin(Math.PI * t) ** 0.48;
    const fan = Math.sin(t * 12.5 + phase);
    for (let i = 0; i <= across; i++) {
      const q = 2 * i / across - 1, shear = (rng() - 0.5) * 0.035;
      const spread = 0.52 * width * edge * (1 + 0.28 * fan * q + 0.17 * Math.cos(15 * t - phase));
      const lateral = meander + (q + shear) * spread;
      const stagger = path + (rng() - 0.5) * 0.044;
      const px = x + cs * stagger - sn * lateral, pz = z + sn * stagger + cs * lateral;
      const mask = mossAt(px, pz, 0.065, chart);
      const rim = smooth(1, 0.33, Math.abs(q)) * smooth(0, 0.15, t) * smooth(1, 0.84, t);
      const ridge = 0.64 + 0.18 * Math.sin(14.3 * t + 3.9 * q + phase)
        + 0.14 * Math.cos(9.7 * t - 4.3 * q - phase);
      const growth = smooth(0.12, 0.79, mask) * rim * ridge;
      const lift = depth * growth - 0.006, y = h(px, pz) + lift;
      tallest = Math.max(tallest, lift);
      nodes.push({p:[px, y, pz], n:[0,0,0], lift, uv:[chart[0], chart[1]],
        rgb:[chart[2], chart[3] * (1 - 0.08 * growth), chart[4]]});
    }
  }
  if (tallest < 0.010) return;
  function face(a, b, c) {
    const na = nodes[a], nb = nodes[b], nc = nodes[c];
    if (Math.max(na.lift, nb.lift, nc.lift) < 0.001) return;
    const n = cross(sub(nb.p, na.p), sub(nc.p, na.p));
    const sign = n[1] < 0 ? -1 : 1;
    for (const point of [na, nb, nc]) {
      for (let k = 0; k < 3; k++) point.n[k] += sign * n[k];
    }
    faces.push(a, b, c);
    if (Math.min(na.lift, nb.lift, nc.lift) > 0.010) crests.push(a, b, c);
  }
  for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) {
    const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
    if ((j + i) % 2 === 0) { face(a,c,b); face(b,c,d); }
    else { face(a,d,b); face(a,c,d); }
  }
  emit('mossLawn', () => {
    for (const node of nodes) {
      if (node.n[1] > 0) node.id = mesh.vertex(node.p, unit(node.n), node.uv, node.rgb, 3);
    }
    for (let k = 0; k < faces.length; k += 3) {
      mesh.triangle(nodes[faces[k]].id, nodes[faces[k+1]].id, nodes[faces[k+2]].id);
    }
    // Trace short groups along the crown of the mat. Root each arched shoot
    // to the actual facets, so it remains seated under oblique examination.
    const counts = Math.min(7, Math.floor(crests.length / 14)), offset = Math.floor(rng() * crests.length / 3);
    for (let k = 0; k < counts; k++) {
      const index = 3 * ((offset + Math.floor(k * crests.length / (3 * counts))) % (crests.length / 3));
      const a = nodes[crests[index]].p, b = nodes[crests[index + 1]].p, c = nodes[crests[index + 2]].p;
      const rx = (a[0] + b[0] + c[0]) / 3, rz = (a[2] + b[2] + c[2]) / 3;
      const n = cross(sub(b, a), sub(c, a));
      const surface = (px, pz) => a[1] - (n[0] * (px-a[0]) + n[2] * (pz-a[2])) / n[1];
      addMoss(mesh, rx, rz, surface, rng, 0.006, true);
    }
  });
}

function rootPockets(tree, paths, rng) {
  const scale=tree.scale??1, yaw=tree.yaw??0, c=Math.cos(yaw), s=Math.sin(yaw);
  const tx=tree.x??0, tz=tree.z??0;
  return paths.map((root, index)=>{
    const i=Math.floor((.23+.62*rng())*(root.points.length-2)), p=root.points[i], b=root.points[i+1];
    const tangent=Math.atan2(b.z-p.z,b.x-p.x);
    // Use the lee shoulder of the deposited soil bank. A little scour can
    // leave a pocket on the opposite side of the same lateral.
    const side=index%3===0?-1:1;
    const offset=side*(rng()<.18?-1:1)*(.05+p.width*(.62+.49*rng()));
    const u=(p.x-offset*Math.sin(tangent))*(tree.widthX??1);
    const v=(p.z+offset*Math.cos(tangent))*(tree.widthZ??1);
    return {x:tx+scale*(c*u+s*v), z:tz+scale*(c*v-s*u), tangent:tangent-yaw,
      spread:(.09+.22*rng())*scale};
  });
}

function spot(p,rng,spread) {
  const a=TAU*rng(), r=spread*Math.sqrt(rng());
  const u=Math.cos(a)*r, v=Math.sin(a)*r*.60, c=Math.cos(p.tangent),s=Math.sin(p.tangent);
  return [p.x+c*u-s*v,p.z+s*u+c*v];
}

// Move a rigid prop as a unit until its lowest protrusion touches the actual
// triangulated floor. The jagged tips of an open cone determine its support.
function seat(mesh,start,h,burial) {
  const v=mesh.vertices;
  let gap=Infinity;
  for (let i=start*12;i<v.length;i+=12) gap=Math.min(gap,v[i+1]-h(v[i],v[i+2]));
  for (let i=start*12+1;i<v.length;i+=12) v[i]-=gap+burial;
}

// Keep only moss top faces in small XZ buckets. A prop receives the upper
// envelope where two patches overlap; hidden faces and shoots cannot lift it.
class MossSupport {
  faces = [];
  buckets = new Map();

  add(mesh, indexStart, turf) {
    const v = mesh.vertices, indices = mesh.indices;
    for (let j = indexStart; j < indices.length; j += 3) {
      const a = 12 * indices[j], b = 12 * indices[j+1], c = 12 * indices[j+2];
      if (turf ? (v[a+11] !== 10 || v[a+6] >= 0) : v[a+11] !== 3) continue;
      const x = Math.fround(v[a]), y = Math.fround(v[a+1]), z = Math.fround(v[a+2]);
      const ex = Math.fround(v[b])-x, ey = Math.fround(v[b+1])-y, ez = Math.fround(v[b+2])-z;
      const fx = Math.fround(v[c])-x, fy = Math.fround(v[c+1])-y, fz = Math.fround(v[c+2])-z;
      const det = ex*fz-ez*fx;
      if (Math.abs(det) < 1e-12) continue;
      const index = this.faces.length;
      this.faces.push(x,y,z,ex,ey,ez,fx,fy,fz,1/det);
      const ix0 = Math.floor(4 * (x+Math.min(0,ex,fx))), ix1 = Math.floor(4 * (x+Math.max(0,ex,fx)));
      const iz0 = Math.floor(4 * (z+Math.min(0,ez,fz))), iz1 = Math.floor(4 * (z+Math.max(0,ez,fz)));
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const key = ix*65536 + iz;
        if (!this.buckets.has(key)) this.buckets.set(key,[]);
        this.buckets.get(key).push(index);
      }
    }
  }

  height(x, z, soil) {
    const bin = this.buckets.get(Math.floor(4*x)*65536 + Math.floor(4*z));
    if (!bin) return soil;
    const f = this.faces;
    let top = soil;
    for (const i of bin) {
      const dx = x-f[i], dz = z-f[i+2];
      const u = (dx*f[i+8]-dz*f[i+6]) * f[i+9];
      const v = (f[i+3]*dz-f[i+5]*dx) * f[i+9];
      if (u >= -1e-7 && v >= -1e-7 && u+v <= 1.0000001) top = Math.max(top, f[i+1]+u*f[i+4]+v*f[i+7]);
    }
    return top;
  }
}

// Keep the returned sampler independent of the temporary geometry builder.
function mossHeights(soilHeight) {
  const lawns = new MossSupport(), turf = new MossSupport();
  const lawnHeight = (x,z) => lawns.height(x,z,soilHeight(x,z));
  const groundHeight = (x,z) => turf.height(x,z,lawnHeight(x,z));
  return {lawns,turf,lawnHeight,groundHeight};
}

export function makeGroundDebris({road, trees, logsEnabled=true, stonesEnabled=true, forest, half, ambientRadius, strengths, seed, groundHeight:soilHeight, sampleStamp, mossAt, onDetail}) {
  const mesh = new DetailMesh(), contact = new LitterContact(), paths = new Map(), pending = [], anchors = [];
  const {lawns,turf,lawnHeight,groundHeight} = mossHeights(soilHeight);
  // Fine shoots are rigid around their attachment. Lift each whole shoot
  // once the tops of all intersecting mats, including planted turf, exist.
  mesh.followShoot = (first,end,x,z,base) => anchors.push([first,end,x,z,base]);
  mesh.followNeedle = (first,end,h) => {
    for (let i=first;i<end;i++) {
      const x=mesh.vertices[12*i], z=mesh.vertices[12*i+2];
      anchors.push([i,i+1,x,z,h(x,z)]);
    }
  };
  function emit(kind,generate) {
    if((kind==='stone' && !stonesEnabled) || (kind==='windfall' && !logsEnabled)) return;
    const start=mesh.vertices.length/12, firstIndex=mesh.indices.length;
    generate();
    if (kind==='cone') seat(mesh,start,groundHeight,.0018);
    else if (kind==='mossLawn') lawns.add(mesh,firstIndex,false);
    else if (kind==='moss' && mesh.followShoot) turf.add(mesh,firstIndex,true);
    if (onDetail) onDetail(kind,start,mesh.vertices.length/12);
  }
  const placeCone = makeFallenConePlacer(mesh,groundHeight,emit,half,sampleStamp);
  function pebble(x,z,rng,radius) {
    emit('stone',()=>addPebble(mesh,x,z,groundHeight,rng,radius));
  }
  if (mossAt) {
    // Stratify potential lawns, then let registered moss, exposure and duff
    // decide where they emerge. Every candidate has its own persistent seed.
    const bound = Math.min(half, 16) - 0.95, pitch = 1.22;
    const count = Math.floor(bound / pitch);
    for (let j = -count; j <= count; j++) for (let i = -count; i <= count; i++) {
      const lawn = randomSequence(seed ^ Math.imul(i, 0x85ebca77) ^ Math.imul(j, 0xc2b2ae3d) ^ 0x6231c94b);
      const x = (i + lawn() - 0.5) * pitch, z = (j + lawn() - 0.5) * pitch;
      const mask = Math.max(mossAt(x,z,0.12), mossAt(x+.28,z-.19,0.12), mossAt(x-.23,z+.26,0.12));
      const density = (0.42 + 0.58 * smooth(0.18, 0.71, mask)) * (1 - 0.43 * smooth(5, 15, Math.hypot(x,z)));
      if (mask > 0.15 && lawn() < density) addMossLawn(mesh, emit, x, z, soilHeight, mossAt, lawn);
    }
  }
  for (const [index,tree] of trees.entries()) {
    const amount = strengths[index];
    if (amount === 0) continue;
    const tx=tree.x??0, tz=tree.z??0, scale=tree.scale??1;
    const local=Math.hypot(tx,tz)<14, hero=index===0;
    const prototype=tree.prototypeIndex??0;
    if (!paths.has(prototype)) paths.set(prototype,makeRootPaths(seed+Math.imul(prototype,0x68bc21eb)).roots);
    const siteSeed=seed^Math.imul(index+1,0xab71cd29);
    const rng=randomSequence(siteSeed);
    const pockets=rootPockets(tree,paths.get(prototype),rng);
    // Material accumulates in protected strips beside roots and in a few
    // broader drifts below the crown. Leave open ground between these sites.
    for (let i=0;i<5;i++) {
      const a=TAU*rng(), r=scale*(1.2+2.25*rng());
      pockets.push({x:tx+r*Math.cos(a),z:tz+r*Math.sin(a),
        tangent:a+(rng()-.5)*2.8,spread:scale*(.18+.53*rng())});
    }
    function scatter(kind,count,draw) {
      const candidates=randomSequence(siteSeed^Math.imul(kind+2,0x9e3779b1));
      for (let i=0;i<count;i++) {
        const chance=candidates(), item=randomSequence(candidates()*4294967296);
        if (chance>=amount) continue;
        let p=pockets[Math.floor(item()*pockets.length)];
        let [x,z]=spot(p,item,p.spread);
        if(kind===7) {
          // A neighbouring recruit can occupy an outer drift. Keep the
          // fragment's complete fan clear of stems even at mixed strengths.
          let clear=false;
          for(let attempt=0;attempt<6 && !clear;attempt++) {
            p=pockets[pockets.length-5+Math.floor(5*item())];
            [x,z]=spot(p,item,p.spread);
            clear=trees.every(tree=>Math.hypot(x-(tree.x??0),z-(tree.z??0))>.59+.31*(tree.scale??1));
          }
          if(!clear)continue;
        }
        if (!local && !hero && (kind===0 || kind===6) && Math.hypot(x-tx,z-tz)<.38*scale) {
          // Follow the same pocket away from the stem when it lands inside
          // the collar. Accumulations stay irregular across the stand.
          x=p.x+(p.x-tx)*.43; z=p.z+(p.z-tz)*.43;
        }
        if (Math.hypot(x-tx,z-tz)<.38*scale || Math.max(Math.abs(x),Math.abs(z))>half-.56) continue;
        // Fallen limbs and moss turfs belong to intact forest floor. Small
        // seated needles and pebbles may settle in compacted material.
        if(road && (kind===7 || kind===5) && road.sample(x,z).edgeDistance<.9) continue;
        if(road?.profile==='woodland') {
          // A wheel scatters loose organic litter, while the central strip
          // and shoulder catch it. Use a separate variate for each item.
          const lane=road.sample(x,z);
          if(lane.bed && randomSequence(siteSeed^Math.imul(i+1,0x632be5ab)^kind)() <
            lane.bed*lane.wear*(kind===2 ? .77 : .93)) continue;
        }
        draw(x,z,item,p,i);
      }
    }
    if (local || hero) scatter(5,hero?17:2,(x,z,r,p)=>{
      const bank=sampleStamp(x,z).bank, count=1+(r()<.34+.42*bank?1:0)+(r()<.28*bank?1:0);
      const size=.21+.21*r(), side=(r()<.5?-1:1);
      for(let j=0;j<count;j++) {
        const d=j*size*(.40+.21*r()), yaw=p.tangent+(r()-.5)*.49;
        const u=x+side*d*Math.cos(yaw),v=z+side*d*Math.sin(yaw);
        emit('moss',()=>addTurf(mesh,u,v,lawnHeight,r,yaw,size*(.72+.48*r())));
      }
    });
    pending.push(() => {
      // Geometric detail thins outside the playable clearing. Sparse larger
      // props and a deposited pocket still follow each individual tree.
      // A fraction of the existing falls break farther out on a main limb.
      // Keep those broader fragments in the same seeded outer-crown drifts.
      const windfalls=hero?7:local?1:Number(randomSequence(siteSeed^0xe3a7f601)()<.16);
      scatter(1,(hero?33:local?5:1)-windfalls,(x,z,r)=>emit('twig',()=>addTwig(mesh,x,z,groundHeight,r,local || hero)));
      const specimenKey=Math.floor(randomSequence(siteSeed^0xcc43cf5f)()*65536);
      scatter(7,windfalls,(x,z,r,p,i)=>{
        if((specimenKey+i)%(local||hero?2:6)===0) {
          const specimen=((specimenKey>>>3)+i)%3;
          emit('windfall',()=>addScannedWindfall(mesh,x,z,groundHeight,r,p.tangent,specimen));
        } else emit('twig',()=>addTwig(mesh,x,z,groundHeight,r,local || hero));
      });
      scatter(2,hero?16:local?2:1,(x,z,r)=>{
        if(!sampleStamp(x,z).buttress)
          emit('stone',()=>addScannedStone(mesh,x,z,groundHeight,r,.018+.097*r()**1.65));
      });
      if (!local && !hero) {
        scatter(0,1,(x,z,r)=>placeCone(x,z,r,tx,tz,scale,false));
        scatter(6,1,(x,z,r,p)=>{
          const spread=.018+.035*r();
          emit('moss',()=>addMoss(mesh,x,z,groundHeight,r,spread,true));
          const count=2+Math.floor(4*r()), age=r();
          for(let i=0;i<count;i++) {
            const [u,v]=spot({...p,x,z},r,spread*1.6);
            emit('needle',()=>addNeedle(mesh,u,v,groundHeight,r,p.tangent,age));
          }
        });
        return;
      }
      scatter(0,hero?20:3,(x,z,r)=>placeCone(x,z,r,tx,tz,scale,true));
      scatter(3,hero?83:9,(x,z,r,p)=>{
        const age=r(), n=6+Math.floor(13*r()), drift=.016+.073*r();
        for (let i=0;i<n;i++) {
          const [u,v]=spot({...p,x,z},r,drift);
          emit('needle',()=>addNeedle(mesh,u,v,groundHeight,r,p.tangent,age));
        }
      });
      scatter(4,hero?83:10,(x,z,r,p)=>{
        const bark=r()<.39;
        emit(bark?'bark':'scale',()=>addFragment(mesh,x,z,groundHeight,r,bark,p.tangent+(r()-.5)*3.9));
      });
    });
  }
  mesh.followShoot = null;
  mesh.followNeedle = null;
  for (const [first,end,x,z,base] of anchors) {
    const lift = groundHeight(x,z) - base;
    for (let i=first;i<end;i++) mesh.vertices[12*i+1] += lift;
    if(end-first>1) seatMossShoot(mesh,first,end,groundHeight);
  }
  mesh.contact = contact;
  for (const deposit of pending) deposit();

  const rng=randomSequence(seed^0x62e385f1);
  const scatterExtent=Math.min(half-.24,ambientRadius ?? (forest?19:half));
  for (let i=0; stonesEnabled && i<(forest?235:180); i++) {
    const x=(2*rng()-1)*scatterExtent, z=(2*rng()-1)*scatterExtent;
    const radius=.013+.125*rng()**3, original=mesh.vertices.length, indices=mesh.indices.length;
    const r=randomSequence(seed^Math.imul(i+1,0x4ab561c7));
    // A passing wheel seats or dislodges proud stones. Consume the same
    // random draws so rejection in a rut never relocates distant clutter.
    const lane=road?.sample(x,z);
    const threshold=road?.profile==='woodland' ? .055-.040*lane.bed*lane.wear : .055;
    const cleared=lane && radius>threshold && lane.edgeDistance<radius;
    if(r()<sampleStamp(x,z).cover || cleared) {
      addPebble(mesh,x,z,groundHeight,rng,radius);
      mesh.vertices.length=original; mesh.indices.length=indices;
      if(!cleared) emit('stone',()=>addScannedStone(mesh,x,z,groundHeight,r,radius));
    } else pebble(x,z,rng,radius);
  }
  addUnderstory(mesh,emit,{road,seed,forest,extent:scatterExtent,mossAt,sampleStamp,
    supportHeight:groundHeight,addGrass});
  return {...mesh.finish(), supportHeight:groundHeight, litterField:contact.pack()};
}
