import {TAU, clamp, norm, rng as randomSequence} from './treeMath.js';
import {sorrelLeaflets} from './woodSorrelBaked.js';

// Decode the optical samples once. The existing ground mesh carries the
// resulting geometry, diffuse reflectance and roughness without another atlas.
const srgb = x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
const blades = sorrelLeaflets.map(({vertices, indices}) => {
  const values = new Float32Array(vertices.length);
  for (let i = 0; i < values.length; i += 8) {
    values[i] = vertices[i] / 220 - .10;
    values[i+1] = (vertices[i+1] - 128) / 115;
    values[i+2] = (vertices[i+2] - 128) / 126;
    values[i+3] = (vertices[i+3] - 128) / 126;
    for (let c = 4; c < 7; c++) values[i+c] = srgb(vertices[i+c] / 255);
    values[i+7] = vertices[i+7] / 255;
  }
  return {values,indices};
});

function petiole(mesh, start, tip, radius, heading) {
  // A slender, bending, three-sided petiole has a common root and pulvinus.
  const sides = 3;
  const first = mesh.vertices.length / 12;
  for (let j = 0; j < 3; j++) {
    const t = j * .5, bend = t * (.45 + .55*t);
    const x = start[0] + (tip[0]-start[0])*bend;
    const y = start[1] + (tip[1]-start[1])*t;
    const z = start[2] + (tip[2]-start[2])*bend;
    const r = radius * (j===2 ? 1.22 : 1-.36*t);
    for (let i = 0; i < sides; i++) {
      const a = heading + TAU*i/sides, dx = Math.cos(a), dz = Math.sin(a);
      mesh.vertex([x+r*dx,y,z+r*dz], [dx,0,dz], [0,0],
        [.057+.012*t,.058+.054*t,.026+.007*t], 4);
    }
    if (j>0) {
      for (let k=0;k<sides;k++) {
        const a = first+(j-1)*sides+k, b = first+(j-1)*sides+(k+1)%sides;
        mesh.triangle(a,b,a+sides);
        mesh.triangle(b,b+sides,a+sides);
      }
    }
  }
  const cap = mesh.vertex(tip,[0,1,0],[0,0],[.083,.112,.032],4);
  for (let k=0;k<sides;k++) mesh.triangle(first+2*sides+k,first+2*sides+(k+1)%sides,cap);

}

function compoundLeaf(mesh, x, z, supportHeight, r, vigor, yaw, pigment) {
  const height = (.033 + .068*vigor) * (.79 + .28*r());
  const length = (.0086 + .0106*vigor) * (.85 + .25*r());
  const lean = (.09 + .42*r()) * height;
  const px = x+lean*Math.cos(yaw), pz = z+lean*Math.sin(yaw);
  const bottom = supportHeight(x,z) - .0028;
  const top = Math.max(bottom+height, supportHeight(px,pz)+length*.60);
  const tip = [px,top,pz];
  petiole(mesh,[x,bottom,z],tip,.00050+.00036*vigor,yaw);
  const turn = r()*TAU;
  const tilt = -.14 + .40*r();
  const posture = .16 + .53*r();

  for (let j = 0; j < 3; j++) {
    const {values,indices} = blades[Math.floor(r()*blades.length)];
    const angle = turn+j*TAU/3+(r()-.5)*.11;
    const c = Math.cos(angle), s = Math.sin(angle), span = length*(.89+.19*r());
    const slope = tilt+(r()-.5)*.21;
    const fold = posture*(.71+.53*r()), curl = .09+.13*r();
    const first = mesh.vertices.length/12;
    for (let i = 0; i < values.length; i+=8) {
      const u = values[i], v = values[i+1];
      // The two halves bend down on either side of the midrib. Rolled
      // margins and a slight sag break coplanarity near the distal notch.
      const y = slope*u-curl*u*u-fold*Math.abs(v)+.20*v*v;
      const sx = -slope + 2*curl*u + .42*values[i+2];
      const sz = fold*Math.sign(v)-.40*v + .42*values[i+3];
      const n = norm([c*sx-s*sz,1,s*sx+c*sz]);
      mesh.vertex([px+span*(c*u-s*v),top+span*y,pz+span*(s*u+c*v)],n,
        [u,-2-values[i+7]], [values[i+4]*pigment,values[i+5]*pigment,values[i+6]*pigment],4);
    }
    for (let i = 0; i < indices.length; i+=3) {
      mesh.triangle(first+indices[i],first+indices[i+1],first+indices[i+2]);
    }
  }
}

function sorrelColonies(mesh, emit, {seed, extent, mossAt, sampleStamp, supportHeight}) {
  if (!mossAt) return;
  // Existing open-ground colonies persist. Shaded, porous moss supports
  // a second set of clonal runs across the edges of deposited needle beds.
  for (const [pitch,woodland] of [[1.61,false],[.66,true]]) {
    const limit = Math.ceil(extent / pitch);
    for (let j = -limit; j <= limit; j++) for (let i = -limit; i <= limit; i++) {
      const cell = seed ^ Math.imul(i,0x85ebca77) ^ Math.imul(j,0xc2b2ae3d) ^ (woodland ? 0x52d5d7fd : 0x135e376b);
      const r = randomSequence(cell);
      const x = (i+r()-.5)*pitch, z = (j+r()-.5)*pitch;
      if (Math.max(Math.abs(x),Math.abs(z)) > extent-.36) continue;
      if (woodland) {
        const {canopy,cover}=sampleStamp(x,z);
        if (r() >= canopy*(1-cover)) continue;
      }
      const host = mossAt(x,z,.12);
      if (host < .16 || r() > .18 + .35*host) continue;
      // Short, uneven rhizome runs produce local colonies. Their persistence
      // and variation depend on world coordinates and the wet moss patches.
      const bearing = r()*TAU, a = Math.cos(bearing), b = Math.sin(bearing);
      const spread = .07+.16*r(), lean = .16+.83*r(), pigment = .80+.30*r();
      // Moist crown margins support branched rhizomes. Shoots share a
      // winding runner and grow in small fans on alternating sides of it.
      const distance=Math.hypot(x,z);
      const growth=woodland ? clamp((12-distance)/7)*(.60+.40*host) : 0;
      const heads=2+Math.floor(2.1*r()+growth*(10+9*lean));
      const reach=spread*(1+1.50*growth), bend=growth ? r()-.5 : 0;
      for (let k = 0; k < heads; k++) {
        const local = randomSequence(cell ^ Math.imul(k+1,0x41c64e6d));
        const t=k/(heads-1), along=(2*t-1)*reach;
        const arc=(.32*Math.sin(4.5*t+lean*3)+bend*t*t)*reach*growth;
        const side=(local()-.5)*spread*.71+arc;
        const hx = x+a*along-b*side, hz = z+b*along+a*side;
        const hostHere = mossAt(hx,hz,.045);
        if (hostHere < .11) continue;
        const count=1+Math.floor(1.75*local()+(growth ? growth*(1.9+3.7*local()) : 0));
        const turn = TAU*local();
        for (let m = 0; m < count; m++) {
          const px = hx+(local()-.5)*(.005+growth*.021);
          const pz = hz+(local()-.5)*(.005+growth*.021);
          const vigor = clamp(.35*lean + .30*hostHere + .47*local()+.20*growth,0,1);
          emit('woodSorrel',() => compoundLeaf(mesh,px,pz,supportHeight,local,vigor,
            turn+2.39996*m+(local()-.5)*.39,pigment*(.94+.10*local())));
        }
      }
    }
  }
}

export function addUnderstory(mesh,emit,{road,seed,forest,extent,mossAt,sampleStamp,supportHeight,addGrass}) {
  sorrelColonies(mesh,emit,{seed,extent,mossAt,sampleStamp,supportHeight});
  // Living grass is grown by the GPU understory (src/grass), not baked here.
}
