// Broken wood ends shared by snapped roots and broken stems.
//
// splinterEnd(): a fracture that tears along the grain. Around the break
// plane the fibre length varies in a few long splinters and many short
// teeth; the longest fibres taper inward. The flanks carry longitudinal
// (side-grain) wood, the torn core carries end grain. `kind:'decayed'`
// builds the soft rounded end of an old break with brown-rot cubical checks.
//
import {MAT,TAU,add,scale,cross,norm,rng,smooth} from './propMesh.js';

const FRESH_WOOD=[.36,.285,.185], GREY_WOOD=[.205,.195,.175], ROT_WOOD=[.215,.118,.062];
const lerp3=(a,b,t)=>a.map((x,k)=>x+(b[k]-x)*t);
export const woodColor=(decay,R=Math.random)=>{
  const v=.9+.2*R();
  return lerp3(FRESH_WOOD,GREY_WOOD,smooth(.15,.75,decay)).map(c=>c*v);
};

// frame: {p, t (outward axis), a, b (section axes)}; radius at the break.
export function splinterEnd(mesh,frame,radius,{seed=1,decay=0,sides=12,reach=1,kind='snap',rimRadius=null}={}) {
  const R=rng(seed*7919+13);
  const {p,t,a,b}=frame;
  if(kind==='decayed') return decayedEnd(mesh,frame,radius,{R,decay,sides,rimRadius});
  const wood=woodColor(decay,R);
  // Two to four long splinters plus fine teeth.
  const spikes=Array.from({length:2+Math.floor(R()*3)},()=>({at:R()*TAU,w:.25+.45*R(),h:(.6+1.9*R())*reach}));
  const tooth=Array.from({length:sides},()=>R());
  const length=ang=>{
    let L=.18+.25*tooth[Math.floor((ang/TAU)*sides)%sides];
    for(const s of spikes) {
      const d=Math.atan2(Math.sin(ang-s.at),Math.cos(ang-s.at));
      L=Math.max(L,s.h*Math.exp(-(d*d)/(s.w*s.w)));
    }
    return L*radius;
  };
  const Lmax=Math.max(...Array.from({length:sides},(_,k)=>length(TAU*k/sides)));
  const dir=ang=>add(scale(a,Math.cos(ang)),scale(b,Math.sin(ang)));
  const sideUV=(ang,s)=>[4+ang/TAU*Math.max(1,TAU*radius/.06),s/.2];
  // Ring 0: break plane just under the bark; ring 1: fibre tips; ring 2: torn core.
  const r0=[],r1=[],r1e=[],r2=[];
  for(let k=0;k<=sides;k++) {
    const ang=TAU*k/sides,d=dir(ang),L=length(ang);
    const shrink=1-.55*(L/Lmax)**1.3;
    const q0=add(p,scale(d,rimRadius ? rimRadius(ang) : radius*.965));
    const q1=add(add(p,scale(t,L)),scale(d,radius*.965*shrink*(.85+.15*R())));
    const n0=d, n1=norm(add(d,scale(t,.25)));
    const grain=.9+.2*R();
    r0.push(mesh.vertex(q0,n0,sideUV(ang,0),wood.map(c=>c*grain*.85),MAT.fracture));
    r1.push(mesh.vertex(q1,n1,sideUV(ang,L),wood.map(c=>c*grain),MAT.fracture));
    // The same tip as end grain for the core facets.
    const cx=Math.cos(ang)*shrink*.47,cy=Math.sin(ang)*shrink*.47;
    r1e.push(mesh.vertex(q1,norm(add(t,scale(d,.6))),[.5+cx,.5+cy],wood.map(c=>c*grain*.92),MAT.fracture));
    const Lc=.5*L+.15*radius*R();
    const q2=add(add(p,scale(t,Lc)),scale(d,radius*.42*shrink));
    r2.push(mesh.vertex(q2,norm(add(t,scale(d,.3))),[.5+cx*.45,.5+cy*.45],wood.map(c=>c*(.8+.15*R())),MAT.fracture));
  }
  // Separate chart vertices share exactly the same geometry at the seam.
  for(const ring of [r0,r1,r1e,r2]) {
    const first=ring[0]*12,last=ring[sides]*12;
    for(let i=0;i<6;i++) mesh.v[last+i]=mesh.v[first+i];
  }
  const center=mesh.vertex(add(p,scale(t,.25*radius+.2*radius*R())),t,[.5,.5],wood.map(c=>c*.7),MAT.fracture);
  for(let k=0;k<sides;k++) {
    mesh.oriented(r0[k],r0[k+1],r1[k]);mesh.oriented(r1[k],r0[k+1],r1[k+1]);
    mesh.oriented(r1e[k],r1e[k+1],r2[k]);mesh.oriented(r2[k],r1e[k+1],r2[k+1]);
    mesh.oriented(r2[k],r2[k+1],center);
  }
  // Detached slivers peel from the largest splinter.
  if(radius>.012) {
    const s=spikes[0],n=1+Math.floor(R()*2);
    for(let j=0;j<n;j++) {
      const ang=s.at+(R()-.5)*.6,d=dir(ang);
      const base=add(p,scale(d,radius*.9));
      const L=s.h*radius*(.9+.7*R());
      const w=radius*(.12+.12*R()),th=radius*.05;
      const tip=add(add(base,scale(t,L)),scale(d,radius*(.15+.25*R())));
      const side=norm(cross(t,d));
      const pts=[add(base,scale(side,-w)),add(base,scale(side,w)),add(base,scale(d,-th)),tip];
      const ids=pts.map((q,k)=>mesh.vertex(q,k===2?scale(d,-1):norm(add(d,scale(side,k===0?-.5:.5))),sideUV(ang,k===3?L:0),wood,MAT.fracture));
      mesh.oriented(ids[0],ids[1],ids[3]);mesh.oriented(ids[1],ids[2],ids[3]);mesh.oriented(ids[2],ids[0],ids[3]);
    }
  }
  return Lmax;
}

// An old break: the fibres have collapsed into a soft, lumpy dome of
// brown-rot wood with cubical checking. Negative U selects the procedural
// brown-rot tissue in the shader. UVs are metres around/along.
function decayedEnd(mesh,{p,t,a,b},radius,{R,decay,sides,rimRadius}) {
  const rings=6,first=mesh.count,phase=R()*TAU;
  const color=lerp3(ROT_WOOD,[.17,.13,.09],.3*R());
  for(let j=0;j<rings;j++) {
    const v=j/rings,cap=Math.sin(v*Math.PI/2);
    for(let k=0;k<=sides;k++) {
      const ang=TAU*k/sides,d=add(scale(a,Math.cos(ang)),scale(b,Math.sin(ang)));
      const lump=1+.16*Math.sin(3*ang+phase)+.09*Math.sin(7*ang+2*phase+v*3);
      const rr=(rimRadius ? rimRadius(ang) : radius*.98)*Math.cos(v*Math.PI/2)*(1-.05*v);
      const h=radius*(.15+.5*(1-decay*.4))*cap*(1+(lump-1)*(1-v));
      const q=add(add(p,scale(t,h)),scale(d,rr));
      const n=norm(add(scale(d,Math.cos(v*Math.PI/2)),scale(t,Math.sin(v*Math.PI/2)+.2)));
      mesh.vertex(q,n,[-1-ang*radius,h+(1-v)*.02],color.map(c=>c*(.85+.3*R())),MAT.fracture);
    }
  }
  const row=sides+1;
  for(let j=0;j<rings-1;j++)for(let k=0;k<sides;k++) {
    const i0=first+j*row+k;
    mesh.oriented(i0,i0+1,i0+row);mesh.oriented(i0+row,i0+1,i0+row+1);
  }
  const height=radius*(.15+.5*(1-decay*.4));
  const top=add(p,scale(t,height)),last=first+(rings-1)*row;
  for(let k=0;k<sides;k++) {
    // All wedges meet at one physical point. Each wedge has its own U at
    // the pole so the final strip does not interpolate across the seam.
    const tip=mesh.vertex(top,t,[-1-TAU*(k+.5)/sides*radius,height],color,MAT.fracture);
    mesh.oriented(last+k,last+k+1,tip);
  }
  return radius*.6;
}

// Bark ring color of the standing spruce (mat 0 multiplies its scan).
export function barkTint(decay,R) {
  const v=.92+.12*R();
  return lerp3([1.0,.93,.86],[.82,.84,.86],smooth(.3,.9,decay)).map(c=>c*v);
}
