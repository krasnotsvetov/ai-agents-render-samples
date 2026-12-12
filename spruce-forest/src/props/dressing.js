import {DetailMesh,addTurf,addNeedle,addFragment} from '../groundDebris.js';
import {rng} from '../treeMath.js';

// Contact dressing: what gathers where a downed stem or a stone meets the
// floor. Moss and soil turves (the scanned stump-base chart) bury their rims
// into the duff along the stem's bearing line and around the stone's
// outline; shed needles drift against the windward side; older stems drop
// curled bark plates beside them. Everything uses the finished terrain height.

// A light turf for the forest: 25 vertices on the same scanned chart, a
// dark soil rim and a mossy centre, its edge buried a few millimetres.
function lightTurf(mesh,x,z,h,R,yaw,size) {
  const c=Math.cos(yaw),s=Math.sin(yaw),width=size*(.45+.4*R()),phase=R()*6.283,tone=.72+.27*R();
  const u0=R()*.3,v0=R()*.3,span=.7;
  const at=(a,r)=>{
    const b=r*(.8+.14*Math.cos(3*a+phase)+.08*Math.sin(5*a-phase));
    const x0=Math.cos(a)*b,z0=Math.sin(a)*b,dx=.5*size*x0,dz=.5*width*z0;
    const wx=x+c*dx-s*dz,wz=z+s*dx+c*dz,lift=(1-r*r)*(.008+.012*R());
    const u=u0+span*(.5+.5*x0),v=v0+span*(.5+.5*z0);
    return mesh.vertex([wx,h(wx,wz)-.003+lift,wz],[0,1,0],[-(388.5+207*u)/1024,(432.5+207*v)/1024],[tone,tone,1-Math.min(1,Math.max(0,(r-.55)/.45))],10);
  };
  const center=at(0,0),inner=[],outer=[],n=12;
  for(let i=0;i<n;i++){const a=i*6.283/n;inner.push(at(a,.55));outer.push(at(a+.26,1));}
  for(let i=0;i<n;i++){
    const j=(i+1)%n;
    mesh.triangle(center,inner[i],inner[j]);
    mesh.triangle(inner[i],outer[i],inner[j]);
    mesh.triangle(inner[j],outer[i],outer[j]);
  }
}

// The bearing samples come from the posed stone/terrain intersection.
function footRadius(stone,angle) {
  const ring=stone.ring;
  if(!ring?.length) return stone.outline??stone.radius;
  const t=(angle/(2*Math.PI)+2)%1*ring.length;
  const i=Math.floor(t),a=ring[i],b=ring[(i+1)%ring.length];
  const radius=p=>p?Math.hypot(p[0]-stone.pos[0],p[2]-stone.pos[2]):stone.outline;
  return radius(a)+(radius(b)-radius(a))*(t-i);
}

export function dressProps({logs,stones,groundHeight,seed,forest=false}) {
  const mesh=new DetailMesh();
  const R=rng((seed^0x1b873593)>>>0);
  const h=groundHeight;
  const turf=forest?lightTurf:addTurf;
  for(const log of logs) {
    const turfChance=[0,.30,.45,.60,.75,.85][log.decay]??.3;
    const bark=log.decay===2||log.decay===3;
    const line=log.centerline;
    for(let i=0;i<line.length-1;i++) {
      const a=line[i].pos,b=line[i+1].pos,r=line[i].radius;
      const dx=b[0]-a[0],dz=b[2]-a[2],l=Math.hypot(dx,dz)||1,ux=dx/l,uz=dz/l,yaw=Math.atan2(dz,dx);
      for(let k=0;k<2;k++) {
        const t=(k+R())*.5,x=a[0]+dx*t,z=a[2]+dz*t,y=a[1]+(b[1]-a[1])*t;
        const clearance=y-r-h(x,z);
        if(clearance>.06) continue;
        for(const side of [-1,1]) {
          const off=r*(.55+.25*R())+.02;
          const px=x-uz*off*side,pz=z+ux*off*side;
          if(R()<turfChance*(forest?.6:1)) turf(mesh,px,pz,h,R,yaw,.22+.30*R()+.4*r);
          const needles=(log.decay<=2?12:6)>>(forest?1:0);
          for(let n=0;n<needles;n++) {
            const d=off-.02+.18*R()**2.2;
            addNeedle(mesh,x-uz*d*side+(R()-.5)*.3*ux,z+ux*d*side+(R()-.5)*.3*uz,h,R,yaw+Math.PI/2,R());
          }
          if(bark&&R()<.35) {
            const d=off+.05+.35*R();
            addFragment(mesh,x-uz*d*side,z+ux*d*side,h,R,true,R()*Math.PI*2);
          }
        }
      }
    }
  }
  for(const s of stones) {
    const boulder=s.kind==='boulder';
    const ring=boulder?Math.floor(R()*2):0;
    const outline=s.outline??s.radius;
    for(let k=0;k<ring;k++) {
      const a=(k+.5*R())*Math.PI*2/ring;
      const d=footRadius(s,a)*(.95+.12*R());
      turf(mesh,s.pos[0]+Math.cos(a)*d,s.pos[2]+Math.sin(a)*d,h,R,a+Math.PI/2,boulder?.2+.25*R()+.15*outline:.10+.08*R());
    }
    const needles=(boulder?40:4)>>(forest?1:0);
    const gx=h(s.pos[0]+.3,s.pos[2])-h(s.pos[0]-.3,s.pos[2]),gz=h(s.pos[0],s.pos[2]+.3)-h(s.pos[0],s.pos[2]-.3);
    const upA=Math.atan2(gz,gx);
    for(let n=0;n<needles;n++) {
      // Litter drifts against the uphill face.
      const a=R()<.6?upA+(R()-.5)*2.2:R()*Math.PI*2,d=footRadius(s,a)*(1.0+.35*R()**1.5)+.01;
      addNeedle(mesh,s.pos[0]+Math.cos(a)*d,s.pos[2]+Math.sin(a)*d,h,R,a+Math.PI/2,R());
    }
  }
  return mesh.finish();
}
