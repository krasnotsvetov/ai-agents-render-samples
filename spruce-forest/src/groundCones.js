import {TAU,clamp,cross,norm as unit} from './treeMath.js';
import {coneScan} from './groundConeBaked.js';

const tint = (color,k) => color.map(v=>v*k);
const scanView = new DataView(coneScan.data.buffer, coneScan.data.byteOffset, coneScan.data.byteLength);
const normalOffset = 6 * coneScan.count, uvOffset = 9 * coneScan.count;
const indexOffset = 13 * coneScan.count;

export function addCone(mesh, x, z, heightAt, rng, angle, plantedLength, radius, canopy) {
  const length = clamp(plantedLength, .10, .16);
  const c = Math.cos(angle), s = Math.sin(angle), base = heightAt(x,z);
  const slope = (heightAt(x+c*length,z+s*length)-base)/length;
  const axis = unit([c,slope,s]), side = [-s,0,c], up = cross(side,axis);
  const roll = TAU*rng(), cs = Math.cos(roll), sn = Math.sin(roll);
  const width = 1.28*radius, axialNormal = width/(length*coneScan.radiusToLength);
  // Older, dry scales lighten across the ribs. The sheltered side and the
  // underside retain a darker, warmer stain after contact with moist duff.
  const wear=rng(), drying=.72*rng()+.28*(1-canopy);
  const gain=(.29+.59*drying)*(.87+.22*wear);
  const color=[gain,gain*(.60+.23*drying),gain*(.65+.22*wear)];
  const fold=clamp((.80-drying)/.62), first = mesh.vertices.length/12;
  // The scanned margins overhang the scale beneath them. Fit a rigid, rolled
  // specimen against the terrain, with the existing placement pass finding
  // the lowest supported point on its complete, transformed surface.
  for(let i=0;i<coneScan.count;i++) {
    const u0=scanView.getInt16(6*i,true)/32767;
    const t=scanView.getInt16(6*i+2,true)/32767;
    const v0=scanView.getInt16(6*i+4,true)/32767;
    const r=Math.max(.001,Math.hypot(u0,v0)), rx=u0/r, rz=v0/r;
    // The attachment stays on the spindle while the free margin folds
    // inward and towards the tip. Use the same deformation on the normals.
    const q=clamp((r-.32)/.65), free=q*q*(3-2*q), gradient=6*q*(1-q)/.65;
    const scale=1-.19*fold*free;
    const liftAxis=.028*fold, end=4*t*(1-t);
    const run=length*(t+liftAxis*end*free);
    const px=width*scale*u0,pz=width*scale*v0;
    const across=cs*px-sn*pz, lift=sn*px+cs*pz;
    const p=[x+axis[0]*run+side[0]*across+up[0]*lift,
      base+width+axis[1]*run+up[1]*lift,
      z+axis[2]*run+side[2]*across+up[2]*lift];
    const nx=scanView.getInt8(normalOffset+3*i), nz=scanView.getInt8(normalOffset+3*i+2);
    const ny=scanView.getInt8(normalOffset+3*i+1)*axialNormal/(1+liftAxis*4*(1-2*t)*free);
    const radial=(nx*rx+nz*rz-ny*(length/width)*liftAxis*end*gradient)/(scale-.19*fold*r*gradient);
    const tangential=(nz*rx-nx*rz)/scale;
    const localX=radial*rx-tangential*rz,localZ=radial*rz+tangential*rx;
    const nr=cs*localX-sn*localZ, nh=sn*localX+cs*localZ;
    const normal=unit([side[0]*nr+axis[0]*ny+up[0]*nh,axis[1]*ny+up[1]*nh,
      side[2]*nr+axis[2]*ny+up[2]*nh]);
    const u=scanView.getUint16(uvOffset+4*i,true)/65535;
    const v=scanView.getUint16(uvOffset+4*i+2,true)/65535;
    const flank=clamp(.5+.5*lift/width);
    const dry=.74+.26*flank;
    mesh.vertex(p,normal,[2.5+.5*u,v],tint(color,dry),10);
  }
  for(let i=0;i<coneScan.indexCount;i+=3) {
    const off=indexOffset+2*i;
    mesh.triangle(first+scanView.getUint16(off,true),first+scanView.getUint16(off+2,true),
      first+scanView.getUint16(off+4,true));
  }
}

// A closed low-resolution cone keeps a lobed silhouette at stand scale.
// Alternate the raised outer margin and the indented root of each scale,
// rotating each successive tier around the woody core.
export function addDistantCone(mesh,x,z,h,rng,yaw,length,radius) {
  const c=Math.cos(yaw), s=Math.sin(yaw), baseY=h(x,z);
  const slope=(h(x+length*c,z+length*s)-baseY)/length, turn=TAU*rng();
  const open=rng(), worn=rng(), bend=.063*(rng()-.5);
  const pigment=[.128+.069*worn,.059+.055*worn,.030+.053*worn];
  function vertex(t,angle,r,shade) {
    const n=[-s*Math.cos(angle),Math.sin(angle),c*Math.cos(angle)];
    const arc=bend*length*Math.sin(t*Math.PI), u=t*length;
    const point=[x+c*u-s*arc+n[0]*r,baseY+radius+slope*u+n[1]*r,z+s*u+c*arc+n[2]*r];
    const normal=unit([n[0]+c*(t-.5)*.8,n[1],n[2]+s*(t-.5)*.8]);
    return mesh.vertex(point,normal,[angle/TAU,t],tint(pigment,shade),11);
  }
  const base=vertex(0,turn,0,.49);
  let previous;
  for(let row=0;row<6;row++) {
    const t=.07+.17*row,profile=Math.sin(Math.PI*t)**.54*(1.09-.13*t),ring=[];
    for(let k=0;k<8;k++) {
      const lifted=(k&1)===0, a=turn+(k+row*.88)*TAU/8;
      const r=radius*profile*(lifted?1.12+.20*open:.77);
      ring.push(vertex(t+(lifted?.030:-.024),a,r,lifted?1.09+.13*rng():.52+.09*rng()));
    }
    for(let k=0;k<8;k++) {
      const j=(k+1)%8;
      if(previous) {
        mesh.triangle(previous[k],ring[k],previous[j]);mesh.triangle(previous[j],ring[k],ring[j]);
      } else mesh.triangle(base,ring[k],ring[j]);
    }
    previous=ring;
  }
  const tip=vertex(1,turn,0,.80);
  for(let k=0;k<8;k++) mesh.triangle(tip,previous[k],previous[(k+1)%8]);
}

function pointSegmentSquared(x,z,s) {
  const u=clamp(((x-s.x)*s.dx+(z-s.z)*s.dz)/s.length2);
  return (x-s.x-u*s.dx)**2+(z-s.z-u*s.dz)**2;
}
function clash(a,b) {
  const ex=b.x-a.x, ez=b.z-a.z, det=a.dx*b.dz-a.dz*b.dx;
  if(Math.abs(det)>1e-12){
    const u=(ex*b.dz-ez*b.dx)/det,v=(ex*a.dz-ez*a.dx)/det;
    if(u>=0&&u<=1&&v>=0&&v<=1)return true;
  }
  const gap=(a.radius+b.radius)**2;
  return Math.min(pointSegmentSquared(a.x,a.z,b),pointSegmentSquared(a.x+a.dx,a.z+a.dz,b),
    pointSegmentSquared(b.x,b.z,a),pointSegmentSquared(b.x+b.dx,b.z+b.dz,a))<gap;
}

// All sites share the same world-XZ registry. The capsule contains the curve,
// the broadest open scales and the slope-adjusted projection of the axis.
export function makeFallenConePlacer(mesh,height,emit,half,sampleStamp) {
  const cells=new Map();
  return function place(x,z,rng,treeX,treeZ,treeScale,near) {
    const yaw=TAU*rng(),length=near?.099+.065*rng():.10+.062*rng();
    const radius=near?length*(.110+.027*rng()):.016+.008*rng();
    const dx=Math.cos(yaw)*length,dz=Math.sin(yaw)*length;
    const margin=(near?1.52:1.55)*radius+.032*length+.0015;
    for(let k=0;k<16;k++) {
      const turn=yaw+k*2.399963,reach=k?.063+.016*k:0;
      const px=x+Math.cos(turn)*reach,pz=z+Math.sin(turn)*reach;
      if(Math.hypot(px-treeX,pz-treeZ)<.38*treeScale || Math.max(Math.abs(px),Math.abs(pz))>half-.56)continue;
      const capsule={x:px,z:pz,dx,dz,length2:length*length,radius:margin};
      const ix=Math.floor(2*(px+.5*dx)),iz=Math.floor(2*(pz+.5*dz));
      let hit=false;
      for(let j=iz-1;j<=iz+1&&!hit;j++)for(let i=ix-1;i<=ix+1&&!hit;i++) {
        const neighbors=cells.get(i+','+j);if(neighbors)hit=neighbors.some(other=>clash(capsule,other));
      }
      if(hit)continue;
      const key=ix+','+iz;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(capsule);
      const build=near?addCone:addDistantCone;
      const first=mesh.vertices.length/12;
      const canopy=near ? sampleStamp(px,pz).canopy : 0;
      emit('cone',()=>build(mesh,px,pz,height,rng,yaw,length,radius,canopy));
      mesh.contact?.body(mesh.vertices,first,yaw,height);
      return;
    }
  };
}
