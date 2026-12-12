import {GPUMesh} from '../engine/gpu.js';
import {intersectsBox,transformPoint} from '../engine/math.js';

function bounds(mesh) {
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],v=mesh.vertices;
  for(let i=0;i<v.length;i+=12) for(let k=0;k<3;k++) {
    lo[k]=Math.min(lo[k],v[i+k]);hi[k]=Math.max(hi[k],v[i+k]);
  }
  return {lo,hi};
}

// Integrate upper leaf area per cubic metre along five sky directions. The
// three detail levels share a light field, so tier selection keeps the depth
// and coloration of the original crown. This is baked once per genotype.
function plantSky(mesh,box) {
  const {lo,hi}=box;
  const n=14,pitch=Math.max(...hi.map((x,k)=>x-lo[k]))/(n-2);
  const origin=lo.map(x=>x-pitch*.5);
  const density=new Float32Array(n*n*n),light=new Float32Array(density.length);
  const {vertices:v,indices:t}=mesh;
  const index=(x,y,z)=>x+n*(y+n*z);
  for(let i=0;i<t.length;i+=3) {
    const a=12*t[i],b=12*t[i+1],c=12*t[i+2];
    if(v[a+11]!==2 && v[a+11]!==3) continue;
    const bx=v[b]-v[a],by=v[b+1]-v[a+1],bz=v[b+2]-v[a+2];
    const cx=v[c]-v[a],cy=v[c+1]-v[a+1],cz=v[c+2]-v[a+2];
    const area=.5*Math.hypot(by*cz-bz*cy,bz*cx-bx*cz,bx*cy-by*cx);
    const cell=k=>Math.min(n-1,Math.max(0,Math.floor(((v[a+k]+v[b+k]+v[c+k])/3-origin[k])/pitch)));
    density[index(cell(0),cell(1),cell(2))]+=area/(pitch*pitch);
  }
  const rays=[[0,1,0],[.69,.67,.26],[-.64,.72,-.26],[-.29,.66,.69],[.20,.69,-.70]];
  for(let z=0;z<n;z++) for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
    let transmission=0;
    for(const [dx,dy,dz] of rays) {
      let sum=0;
      for(let step=1;step<n*2;step++) {
        const xx=Math.round(x+dx*step),yy=Math.round(y+dy*step),zz=Math.round(z+dz*step);
        if(xx<0 || xx>=n || yy>=n || zz<0 || zz>=n) break;
        sum+=density[index(xx,yy,zz)];
      }
      transmission+=Math.exp(-.59*sum);
    }
    light[index(x,y,z)]=.36+.64*transmission/rays.length;
  }
  const grid=(value,k)=>Math.max(0,Math.min(n-1.00001,(value-origin[k])/pitch-.5));
  return (x,y,z)=>{
    const gx=grid(x,0),gy=grid(y,1),gz=grid(z,2);
    const ix=Math.floor(gx),iy=Math.floor(gy),iz=Math.floor(gz);
    const fx=gx-ix,fy=gy-iy,fz=gz-iz;
    let sum=0;
    for(let k=0;k<2;k++) for(let j=0;j<2;j++) {
      const row=index(ix,iy+j,iz+k);
      sum+=((1-fx)*light[row]+fx*light[row+1])*(j?fy:1-fy)*(k?fz:1-fz);
    }
    return sum;
  };
}

const tiers=['near','mid','far'];
const emptyPass=()=>({drawCalls:0,triangles:0,instances:0,visible:0,near:0,mid:0,far:0});

export function createBushRenderer(device,placements) {
  const prototypes=new Map();
  let bytes=0;
  const instances=placements.map(plant=>{
    let proto=prototypes.get(plant.model);
    if(!proto) {
      const model=plant.model,box=bounds(model.near);
      const sky=plantSky(model.near,box);
      proto={meshes:[]};
      for(const tier of tiers) {
        const mesh=new GPUMesh(device,plant.species+' '+plant.genotype+' '+tier,model[tier],sky,true);
        proto.meshes.push(mesh);
        bytes+=mesh.bytes;
      }
      // Coarse leaves can be broader than their near counterparts.
      for(const tier of ['mid','far']) {
        const other=bounds(model[tier]);
        for(let k=0;k<3;k++) {
          box.lo[k]=Math.min(box.lo[k],other.lo[k]);
          box.hi[k]=Math.max(box.hi[k],other.hi[k]);
        }
      }
      proto.center=box.lo.map((v,k)=>(v+box.hi[k])*.5);
      proto.extent=box.lo.map((v,k)=>(box.hi[k]-v)*.5);
      prototypes.set(model,proto);
    }
    const m=plant.matrix,e=proto.extent;
    const center=transformPoint(m,proto.center);
    const extent=[0,1,2].map(k=>Math.abs(m[k])*e[0]+Math.abs(m[4+k])*e[1]+Math.abs(m[8+k])*e[2]+.075);
    const [x,,z]=plant.pos;
    const seed=(Math.imul(Math.round(x*997),1597334677)^Math.imul(Math.round(z*991),3812015801))&0x7fffff;
    const tintFactor=(seed%257)/256-.5;
    const tint=[1+.16*tintFactor,1+.065*tintFactor,1-.10*tintFactor];
    return {proto,center,extent,m,seed,tint,size:plant.scale*(plant.species==='bilberry'?.65:1)};
  });
  const stats={placements:instances.length,genotypes:prototypes.size,bytes,main:emptyPass(),shadows:[emptyPass(),emptyPass()]};
  function collect(list,planes,eye,{shadow=false,cascade=0,screenScale=1,highest=false,ids=false}={}) {
    const pass=emptyPass(),used=new Set();
    const kind=shadow || ids ? 'bush' : layer.shadedMaterial;
    function draw(inst,tier,coverage=1,polarity=0) {
      const mesh=inst.proto.meshes[tier];
      list.add(mesh,kind,inst.m,inst.tint,1,coverage,polarity,inst.seed);
      used.add(mesh);pass[tiers[tier]]++;pass.instances++;pass.triangles+=mesh.count/3;
    }
    for(const inst of instances) {
      const {center:c,extent:e}=inst;
      if(!intersectsBox(planes,...c,...e)) continue;
      const d=Math.hypot(Math.max(0,Math.abs(eye[0]-c[0])-e[0]),Math.max(0,Math.abs(eye[1]-c[1])-e[1]),
        Math.max(0,Math.abs(eye[2]-c[2])-e[2]))/(inst.size*screenScale);
      if(shadow) {
        // A fixed physical mesh per cascade keeps moving LOD bands out of the
        // shadow map; the cascade resolution sets the smallest useful leaf.
        draw(inst,cascade===0?1:2);
      } else if(highest || d<=4.5) {
        draw(inst,0);
      } else if(d<6.5) {
        const fine=(6.5-d)/2;
        draw(inst,0,fine,1);draw(inst,1,fine,-1);
      } else if(d<=15) {
        draw(inst,1);
      } else if(d<21) {
        const fine=(21-d)/6;
        draw(inst,1,fine,1);draw(inst,2,fine,-1);
      } else if(d<=90) {
        draw(inst,2);
      } else if(d<120) {
        draw(inst,2,(120-d)/30,1);
      } else continue;
      pass.visible++;
    }
    pass.drawCalls=used.size;
    if(shadow) stats.shadows[cascade]=pass;
    else stats.main=pass;
  }
  const layer={bytes,collect,stats,shadedMaterial:'bush'};
  return layer;
}
