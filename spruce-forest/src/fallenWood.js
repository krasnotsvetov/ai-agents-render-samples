import {fallenWood} from './fallenWoodBaked.js';
import {TAU,clamp,cross,norm} from './treeMath.js';

// Fit a support plane to the low surface of a rigid branch on the finished
// terrain and moss mesh. Minimizing the height of its mass centre allows it
// to settle against a second support on the other side of a hummock.
function supportFrame(form,x,z,heightAt,length,yaw) {
  const c=Math.cos(yaw),s=Math.sin(yaw),scale=length/32767,raw=form.vertices;
  const probes=form.probes.map(id=>{
    const j=id*8, along=scale*raw[j], side=scale*raw[j+2];
    return [along,side,heightAt(x+c*along-s*side,z+s*along+c*side)-scale*raw[j+1]];
  });
  const lift=(pitch,roll)=>{
    let top=-Infinity;
    for(const [u,v,h] of probes)top=Math.max(top,h-pitch*u-roll*v);
    return top;
  };
  let pitch=0,roll=0,best=lift(0,0);
  for(const step of [.25,.12,.06,.03]) {
    const p0=pitch,r0=roll;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const p=p0+i*step,r=r0+j*step,required=lift(p,r);
      if(required<best){best=required;pitch=p;roll=r;}
    }
  }
  const along=norm([c,pitch,s]),up=norm(cross([-s,roll,c],along)),side=cross(along,up);
  return [along,up,side];
}

export function addScannedWindfall(mesh,x,z,h,rng,heading,specimen) {
  const form=fallenWood[specimen], length=(.265+.235*rng())*(specimen===2?.94:1);
  const yaw=heading+(rng()-.5)*2.5+(rng()<.5?Math.PI:0);
  const [a,b,c]=supportFrame(form,x,z,h,length,yaw);
  const rotate=(u,v,w)=>[u*a[0]+v*b[0]+w*c[0],u*a[1]+v*b[1]+w*c[1],u*a[2]+v*b[2]+w*c[2]];
  const position=(p,q,r)=>{
    const [dx,dy,dz]=rotate(p*length,q*length,r*length);
    return [x+dx,dy,z+dz];
  };
  const raw=form.vertices,first=mesh.vertices.length/12,gain=.76+.22*rng();
  const floor=[];
  let offset=-Infinity;
  for(let i=0;i<raw.length;i+=8){
    const p=position(raw[i]/32767,raw[i+1]/32767,raw[i+2]/32767);
    const y=h(p[0],p[2]);
    floor.push(y);offset=Math.max(offset,y-p[1]);
    const n=rotate(raw[i+3]/32767,raw[i+4]/32767,raw[i+5]/32767);
    const u=form.uv[i+6]/65535, v=form.uv[i+7]/65535;
    mesh.vertex(p,n,[2+(4+504*u)/1024,(516+504*v)/1024],[gain,gain*.975,gain*.94],10);
  }
  // The actual lowest vertex seats a few millimetres into compressed duff.
  offset-=.0024+.011*length;
  for(let j=0;j<floor.length;j++) {
    const i=12*(first+j),v=mesh.vertices;
    v[i+1]+=offset;
    const wet=clamp((v[i+1]-floor[j])/.011),gain=.73+.27*wet*(2-wet);
    for(let k=8;k<11;k++)v[i+k]*=gain;
  }
  for(let i=0;i<form.indices.length;i+=3) {
    mesh.triangle(first+form.indices[i],first+form.indices[i+1],first+form.indices[i+2]);
  }
  if(!mesh.contact)return;
  // Separate cross-sections describe two limbs across the hole of a fork.
  const sections=form.sections.map(([u,top,w,r])=>{
    const q=position(u,top,w);q[1]+=offset;
    const radius=length*r,altitude=q[1]-h(q[0],q[2])-.66*radius;
    return {q,radius,altitude};
  });
  for(let i=0;i<form.links.length;i+=2) {
    const from=sections[form.links[i]],to=sections[form.links[i+1]];
    mesh.contact.segment(from.q,to.q,from.radius,to.radius,from.altitude,to.altitude);
  }
}
