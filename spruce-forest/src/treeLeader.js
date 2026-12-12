import {TAU,add,sub,scale,dot,cross,norm,rng} from './treeMath.js';
import {section,direction,surface} from './treeAxis.js';

// The central leader carries needles even between bud whorls. Grow them on
// the trunk itself so the final flush keeps normal-size blades as crown sprays
// get shorter. This shaft also gives the slender apex a continuous silhouette.
export function buildLeader(mesh,trunk,seed,simplified=false) {
  const random=rng(seed^0x24b101), length=1.12;
  const count=simplified?260:450;
  const rotation=random()*TAU;
  for(let i=0;i<count;i++) {
    const h=(i+0.12+0.72*random())/count;
    const t=1-(1-h)*length/trunk.length, frame=section(trunk,t);
    const angle=rotation+i*2.39996323+(random()-0.5)*0.28;
    const radial=direction(frame,angle);
    const forward=norm(add(scale(radial,0.65+0.28*random()),scale(frame.forward,0.32+0.86*h*h)));
    const root=surface(trunk,t,angle);
    const tip=add(root,scale(forward,(0.017+random()*0.010)*(1-0.42*h*h*h)));
    const side=norm(cross(forward,frame.forward)), face=norm(cross(forward,side));
    const radius=(0.00072+0.00030*random())*(simplified?1.32:1);
    const shade=(0.78+0.34*random())*(0.78+0.22*h);
    const color=[(0.050+0.023*h)*shade,(0.107+0.052*h)*shade,(0.040+0.017*h)*shade];
    const base=mesh.vertex({p:root,n:scale(forward,-1),uv:[0,0],color},2);
    const apex=mesh.vertex({p:tip,n:forward,uv:[0,1],color},2);
    const center=add(root,scale(sub(tip,root),0.45)),ring=[];
    for(const n of [side,face,scale(side,-1),scale(face,-1)]) {
      const r=radius*(Math.abs(dot(n,side))>.5?1:.76);
      ring.push(mesh.vertex({p:add(center,scale(n,r)),n,uv:[0,0.45],color},2));
    }
    for(let k=0;k<4;k++) {
      const next=(k+1)%4;mesh.triangle(base,ring[k],ring[next]);mesh.triangle(apex,ring[k],ring[next]);
    }
  }
}
