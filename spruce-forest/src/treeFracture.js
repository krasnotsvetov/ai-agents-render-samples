import {TAU,add,sub,scale,dot,cross,norm,clamp,mix} from './treeMath.js';

const smooth = x => { x=clamp(x); return x*x*(3-2*x); };

// The fracture follows the longitudinal fibers. Across one forked split the
// wood drops a fraction of a radius. The exposed lip breaks back in several
// places around the stump, leaving projecting fibers on the opposite side.
function fractureHeight(x,y,phase) {
  const r=Math.hypot(x,y), a=Math.atan2(y,x);
  const split=y+.17*x-.13*Math.sin(3*x+phase)-.06;
  const step=.48*(smooth((split+.09)/.18)-.5);
  const cleft=-.31*Math.exp(-Math.abs(split)*14)*(1-.32*r);
  const splinters=(.53*Math.max(0,Math.cos(5*a+phase))**8+
      .33*Math.max(0,Math.sin(7*a-1.6*phase))**13)*r**2.5;
  return .73*x-.16*y+step+cleft+.10*Math.sin(6*x+phase)*Math.cos(3*y)+splinters;
}

export function fractureLip(axis,a) {
  const phase=axis.fracturePhase;
  return axis.tipRadius*fractureHeight(Math.cos(a-phase),Math.sin(a-phase),phase);
}

// A bark strip tears back longitudinally along one side of the snapped
// branch. The torn rim, its bevel and the sun-bleached xylem share vertices
// in geometric space even though their material charts differ.
export function strippedStub(mesh,axis,start,f,surfaceSample) {
  const phase=axis.fracturePhase, n=axis.nAround;
  const station = a => {
    const across=.5+.5*Math.cos(a-phase+.16*Math.sin(3*a+phase));
    const torn=.04*Math.cos(5*a-phase)+.024*Math.sin(8*a+.6*phase);
    return 1-(.07+.77*across**2.4+torn*across);
  };
  // The straight torn fibres connect the last sound ring to the splintered
  // end. Parameterizing their length on each ray keeps even a sharply bending
  // tip from doubling back across its broken lip.
  const forward=f.forward;
  const rails=Array.from({length:n+1},(_,i)=>{
    const a=TAU*i/n,bottom=surfaceSample(axis,start,a),top=surfaceSample(axis,1,a);
    const radial=add(scale(f.a,Math.cos(a)),scale(f.b,Math.sin(a)));
    return {a,bottom,top,radial};
  });
  const axial=p=>dot(sub(p,f.center),forward);
  const low=Math.max(...rails.map(r=>axial(r.bottom.p))),high=Math.min(...rails.map(r=>axial(r.top.p)));
  const first=rails.map(r=>mesh.vertex(r.bottom,axis.material));
  if(high-low<axis.tipRadius*.15) {
    // A very short fracture can retain cork all the way to its broken edge.
    mesh.join(first,rails.map(r=>mesh.vertex(r.top,axis.material)));
    return;
  }
  const seatZ=low+.30*(high-low),center=add(f.center,scale(forward,seatZ));
  const seatT=clamp(1+seatZ/axis.length,start,1);
  for(const r of rails) {
    const cut=station(r.a),t=seatT+cut*(1-seatT);
    const sound=add(center,scale(r.radial,axis.radius(seatT,r.a)));
    const cork=mix(sound,r.top.p,cut);
    const thickness=Math.min(.0022,.065*axis.radius(t,r.a));
    Object.assign(r,{sound,cork,bare:sub(cork,scale(r.radial,thickness)),cut,t});
  }
  const oxide=a=>.5+.5*Math.cos(2*a+phase+.62*Math.sin(3*a));
  function ring(at,tissue) {
    const positions=rails.map(at);
    return rails.map((r,i)=>{
      const p=positions[i];
      const around=sub(positions[(i+1)%n],positions[(i+n-1)%n]);
      const along=tissue==='bevel'?sub(r.bare,r.cork):sub(r.top.p,r.sound);
      const normal=norm(cross(around,along));
      if(tissue==='cork' || tissue==='sound') {
        const t=tissue==='sound'?seatT:r.t;
        return mesh.vertex({...surfaceSample(axis,t,r.a),p,n:normal},axis.material);
      }
      const shade=oxide(r.a),gain=tissue==='bevel'?.62:1;
      const color=[.235+.040*shade,.164+.050*shade,.099+.061*shade].map(c=>c*gain);
      const uv=[4+r.a/TAU,(tissue==='end'?1:r.t)*axis.length/.201];
      return mesh.vertex({p,n:normal,uv,color},15);
    });
  }
  // The cut lip and both shafts have a known outward winding. A thin bevel
  // follows a sawtooth edge; its two adjacent shading normals can point in
  // quite different directions. Choose its diagonal geometrically and retain
  // the cyclic winding of the underlying material boundary.
  function stitch(lower,upper,bevel=false) {
    const v=mesh.vertices;
    const pos=id=>[v[id*12],v[id*12+1],v[id*12+2]];
    const facing=(p,q,r,out)=>dot(norm(cross(sub(q,p),sub(r,p))),out);
    for(let i=0;i<n;i++) {
      const a=lower[i],b=lower[i+1],c=upper[i],d=upper[i+1];
      const p=pos(a),q=pos(b),r=pos(c),s=pos(d);
      const out=bevel?forward:norm(add(rails[i].radial,rails[i+1].radial));
      const first=Math.min(facing(p,q,r,out),facing(r,q,s,out));
      const second=Math.min(facing(p,q,s,out),facing(p,s,r,out));
      if(first>=second) {
        mesh.oriented(a,b,c);mesh.oriented(c,b,d);
      } else {
        mesh.oriented(a,b,d);mesh.oriented(a,d,c);
      }
    }
  }
  const sound=ring(r=>r.sound,'sound');
  mesh.join(first,sound);
  stitch(sound,ring(r=>r.cork,'cork'));
  const lip=ring(r=>r.cork,'bevel'), under=ring(r=>r.bare,'bevel');
  stitch(lip,under,true);
  stitch(ring(r=>r.bare,'side'),ring(r=>r.top.p,'end'));
}

export function fracturedEnd(mesh,axis,f,n) {
  const phase=axis.fracturePhase, tip=axis.tipRadius;
  const pale=[.266,.193,.128], dark=[.098,.070,.047];
  function sample(q,a) {
    const x=q*Math.cos(a-phase), y=q*Math.sin(a-phase);
    const radius=q*axis.radius(1,a);
    const radial=add(scale(f.a,Math.cos(a)),scale(f.b,Math.sin(a)));
    return add(f.center,add(scale(radial,radius),scale(f.forward,tip*fractureHeight(x,y,phase))));
  }
  function vertex(q,a) {
    const x=q*Math.cos(a-phase), y=q*Math.sin(a-phase), p=sample(q,a);
    const radial=sub(sample(q+.004,a),sample(q-.004,a));
    const around=sub(sample(q,a+.006),sample(q,a-.006));
    const normal=q>0?norm(cross(radial,around)):
      norm(cross(sub(sample(.015,0),sample(.015,Math.PI)),sub(sample(.015,TAU*.25),sample(.015,TAU*.75))));
    const rim=smooth((q-.82)/.18);
    const weather=.94+.09*Math.sin(3.2*x-2*y+phase)+.055*Math.cos(8*y-phase);
    const color=pale.map((c,k)=>(c+(dark[k]-c)*rim)*weather);
    return mesh.vertex({p,n:normal,uv:[.5+x*Math.min(.47,tip/.0366),.5+y*Math.min(.47,tip/.0366)],color},15);
  }
  const rings=[];
  for(const q of [1,.92,.78,.62,.46,.30,.15]) {
    const ring=Array.from({length:n},(_,i)=>vertex(q,TAU*i/n));
    if(rings.length) {
      const outer=rings[rings.length-1];
      for(let i=0;i<n;i++) {
        const j=(i+1)%n;
        mesh.oriented(outer[i],outer[j],ring[i]);
        mesh.oriented(ring[i],outer[j],ring[j]);
      }
    }
    rings.push(ring);
  }
  const inner=rings[rings.length-1],middle=vertex(0,0);
  for(let i=0;i<n;i++) mesh.oriented(middle,inner[i],inner[(i+1)%n]);
}

export const fractureWGSL = /* wgsl */ `
fn fractureTissue(uv:vec2f,tint:vec3f,world:vec3f,n:vec3f)->Surface {
  let side=uv.x>2.0;
  let coord=select(uv,vec2f(uv.x-4.0,uv.y),side);
  let tissue=woodTissueMap(coord,dpdx(coord),dpdy(coord),!side);
  let shade=clamp(tissue.rgb/.25,vec3f(.17),vec3f(2.4));
  let height=tissue.a*select(.00065,.0018,side);
  let px=dpdx(world);let py=dpdy(world);
  let rx=cross(py,n);let ry=cross(n,px);
  let det=dot(px,rx);
  let slope=(rx*dpdx(height)+ry*dpdy(height))/(select(-1.0,1.0,det>=0.0)*max(1e-14,abs(det)));
  let grainNormal=normalize(n-slope*min(1.0,1.1/max(.001,length(slope))));
  return Surface(tint*shade,grainNormal,.78+.15*tissue.a,.86+.14*tissue.a,0,1,1);
}
`;
