// Windthrown Norway spruce root plate.
//
// makeRootPlate(params) is a pure function returning mesh data in the
// plate's local frame:
//   +X  the stem axis, from the butt towards the crown;
//   YZ  the plate's disc plane (the former ground surface), +Y is "up" when
//       the plate stands vertically after a 90 degree fall;
//   the sod (former ground surface) lies at x≈0 and faces +X, the torn soil
//   and root mat (the former underside) face -X, towards the pit.
// The integrated shaft attaches at the local origin along +X.
//
// Soil uses material 10 with uv.x>=1024 (rootPlateSurfaceWGSL):
//   uv.x-1024 = soil depth below the former surface (selects the horizon),
//   uv.y    = wetness level (integer 0..8) + .01 + .98 * moss cover,
//   rgb     = baked ambient occlusion / tone multiplier.
// Roots use the spruce bark (material 0); snapped wood uses material 15.
import {PropMesh,MAT,TAU,add,sub,scale,dot,cross,norm,clamp,rng,fbm,crumb,smooth,tube,noise3} from './propMesh.js';
import {splinterEnd,woodColor,barkTint} from './brokenEnd.js';
import {stones} from '../groundStonesBaked.js';

const wrapAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));

// Plate geometry as functions of the disc polar angle θ (from +Z towards +Y).
function plateShape({diameter,thickness,decay,seed,foot=0}) {
  const R0=diameter/2;
  const ph=[0,1,2,3,4].map(k=>noise3(k*3.1,seed*.37,1.7,seed)*TAU);
  const R=rng(seed*733+5);
  // Torn bites where a block of soil broke away from the rim.
  const notches=Array.from({length:3+Math.floor(R()*3)},()=>({at:R()*TAU,w:.12+.22*R(),d:.08+.2*R()}));
  const outline=th=>{
    let k=1+.13*Math.sin(th+ph[0])+.09*Math.sin(2*th+ph[1])+.05*Math.sin(3*th+ph[2])+.035*Math.sin(5*th+ph[3])+.02*Math.sin(9*th+ph[4]);
    for(const n of notches){const d=wrapAngle(th-n.at);k-=n.d*Math.exp(-(d*d)/(n.w*n.w));}
    // `foot`: the hinge side reaches further down into the pit.
    return R0*k*(1+.06*Math.cos(2*th))*(1+foot*Math.max(0,-Math.sin(th))**1.5);
  };
  const erosion=smooth(0,1,decay);
  const sodR=th=>outline(th);
  // Mineral soil falls away below the sod lip; with age the rim recedes.
  const botR=th=>outline(th)*(.86-.30*erosion+.05*Math.sin(4*th+ph[4]));
  const rimD=th=>thickness*(.32-.12*erosion)*(1+.25*Math.sin(3*th+ph[1]));
  const T=thickness*(1-.5*erosion);
  // A lumpy root ball: thicker under the stem and along a few sinker zones.
  const ball=th=>1+.28*Math.sin(2*th+ph[2])+.18*Math.sin(3*th+ph[4]);
  const botD=(r,th)=>{
    const u=clamp(r/botR(th));
    // The polar coordinates meet at one core. Fade the angular lobes
    // toward it to keep a unique depth at the centre.
    const lobe=1+(ball(th)-1)*smooth(0,.55,u);
    return rimD(th)+(T*lobe-rimD(th))*Math.pow(1-u*u,.7);
  };
  return {R0,sodR,botR,rimD,botD,T,erosion};
}

// Point of the closed body surface for profile parameter s∈[0,3] and θ.
// Returns [r, depth] before displacement.
function profile(shape,s,th) {
  const {sodR,botR,rimD,botD}=shape;
  if(s<=1) return [sodR(th)*Math.pow(s,.85),0];
  if(s<=2) {
    const u=s-1,Rs=sodR(th),Rb=botR(th),D=rimD(th);
    // The sod slab keeps its full radius for a few centimetres, then the
    // torn mineral wall recedes; a slight belly below the lip.
    const lip=smooth(.12,.55,u);
    return [Rs+(Rb-Rs)*lip+.035*Math.sin(u*Math.PI)*(1-lip),D*Math.pow(u,1.05)];
  }
  const u=s-2,Rb=botR(th);
  const r=Rb*(1-Math.pow(u,.9));
  return [r,botD(r,th)];
}

function inside(shape,p,margin) {
  const d=-p[0],r=Math.hypot(p[1],p[2]),th=Math.atan2(p[1],p[2]);
  if(d<margin) return false;
  if(d<=shape.rimD(th)) {
    const u=d/shape.rimD(th),Rs=shape.sodR(th),Rb=shape.botR(th);
    return r<Rs+(Rb-Rs)*smooth(.12,.55,u)-margin;
  }
  return r<shape.botR(th)-margin && d<shape.botD(r,th)-margin;
}

// The fraction stays inside [.01,.99] so interpolation never wraps the level.
const soilUV=(depth,wet,moss)=>[1024+Math.max(0,depth),Math.round(clamp(wet)*8)+.01+.98*clamp(moss)];

const PLATE_DECAY=[0,0,.2,.45,.7,.95];

// Both detail levels sample the same displaced body and structural roots.
// The hinge extends down into the excavation. There is no separate rim skirt.
export function makeLogRootPlate(R,plate,decay,buttRadius) {
  const size=plate?.radiusZ??1.1;
  const thickness=.42+.22*R(),seed=Math.floor(R()*1e6);
  return makeRootPlate({diameter:2*size*.98,thickness,decay:PLATE_DECAY[decay]??.2,
    seed,buttRadius,lift:.2*size,foot:.22});
}

function makeRootPlate({diameter,thickness,decay,seed,buttRadius:rb,lift,foot}) {
  // Built around the disc centre. The final shift places the butt at the origin.
  const by=-lift;
  const R=rng(seed*977+3);
  const shape=plateShape({diameter,thickness,decay,seed,foot});
  const mesh=new PropMesh();
  const wet=1-.8*smooth(0,.6,decay);
  const mossCover=.25+.75*smooth(.15,.8,decay);
  const far=new PropMesh();
  function farVertex(id) {
    const result=far.count;
    for(let i=0;i<12;i++) far.v.push(mesh.v[id*12+i]);
    return result;
  }

  // ---- lateral root architecture (disc polar coordinates) ----
  const roots=[];
  const mains=9+Math.floor(R()*5);
  function addRoot(path,radius,kind) {roots.push({path,radius,kind});}
  function grow(start,dir,r0,depth0,order,beyond) {
    // dir: angle in the disc; walks outwards, meandering, slowly tapering,
    // and ends `beyond` metres past the torn rim where it snapped.
    const pts=[],rad=[];
    let [y,z]=start,ang=dir,len=0;
    const taper=.75+.6*R(),wob=R()*100,step=.05;
    const dive=.05+.14*R();
    let lastD=depth0;
    while(len<6) {
      const r=Math.hypot(y,z),th=Math.atan2(y,z);
      const radius=Math.max(.003,r0*Math.exp(-len/taper));
      const over=r-shape.sodR(th);
      // Near the butt the main roots ride over the sod as buttresses.
      let d=order===0?-radius*.55+(dive+radius)*smooth(.0,.55,len):depth0;
      if(over>0) d=lastD;
      const q=[-d,y,z];
      // Beyond the rim a free root sags under its own weight (local -Y).
      if(over>0) q[1]-=.18*over*over/(radius*25+.15);
      pts.push(q);rad.push(radius);lastD=d;
      if(over>beyond) break;
      ang+=(noise3(len*2.2,wob,order,seed)-.5)*.32;
      y+=Math.sin(ang)*step;z+=Math.cos(ang)*step;len+=step;
    }
    return {pts,rad};
  }
  for(let m=0;m<mains;m++) {
    const dir=TAU*m/mains+(R()-.5)*TAU/mains*.7;
    const r0=Math.min(.075,rb*(.2+.2*R()));
    const beyond=.03+.2*R()*(r0<.05?2:1);
    const g=grow([by+Math.sin(dir)*rb*.55,Math.cos(dir)*rb*.55],dir,r0,.08+.12*R(),0,beyond);
    addRoot(g.pts,g.rad,'main');
    // Secondary laterals branch in the disc and run to the rim.
    for(let k=1;k<g.pts.length-3;k++) {
      if(R()>.11) continue;
      const p=g.pts[k],side=R()<.5?-1:1;
      const r=Math.hypot(p[1],p[2]);
      const a2=Math.atan2(p[1],p[2]),dirB=dir+side*(.35+.6*R());
      const rr=g.rad[k]*(.35+.3*R());
      if(shape.sodR(a2)-r<.1) continue;
      const b=grow([p[1],p[2]],dirB,rr,-p[0]+(R()-.4)*.06,1,.04+.4*R()*R());
      addRoot(b.pts,b.rad,'lateral');
      // Sinkers grow down from the laterals near the butt.
    }
    // Sinkers: short, strongly tapering roots that grew down from the
    // laterals near the butt, torn off a little below the plate's underside.
    for(let k=3;k<g.pts.length;k+=3) {
      const p=g.pts[k],r=Math.hypot(p[1],p[2]),th2=Math.atan2(p[1],p[2]);
      if(r>shape.botR(th2)*.6 || R()>.3) continue;
      const bottom=shape.botD(r,th2);
      const rr=g.rad[k]*(.35+.25*R());
      const out=.03+.22*R()*R()*(1-shape.erosion*.5);
      const span=bottom+out+p[0];
      const pts=[],rad=[];
      const n=Math.max(4,Math.ceil(span/.04));
      const lean=[(R()-.5)*.5,(R()-.5)*.5],phase=R()*TAU;
      for(let j=0;j<=n;j++) {
        const t=j/n,d=-p[0]+span*t;
        const wig=.025*Math.sin(t*5+phase);
        pts.push([-d,p[1]+(lean[0]*t+wig)*span*.6,p[2]+(lean[1]*t-wig)*span*.6]);
        rad.push(Math.max(.004,rr*Math.pow(1-.7*t,1.3)));
      }
      addRoot(pts,rad,'sinker');
    }
  }
  // ---- soil body ----
  const nTh=150;
  const sod=14,rim=16,bot=18;
  const sSamples=[];
  for(let j=1;j<=sod;j++) sSamples.push(j/sod);
  for(let j=1;j<=rim;j++) sSamples.push(1+j/rim);
  for(let j=1;j<bot;j++) sSamples.push(2+j/bot);
  // Holes where stones fell out of the torn underside.
  const sockets=Array.from({length:3+Math.floor(R()*4)},()=>{
    const th=R()*TAU,r=shape.botR(th)*(.25+.65*R());
    return {p:[-shape.botD(r,th),Math.sin(th)*r,Math.cos(th)*r],radius:.035+.07*R()};
  });
  const bodyFirst=mesh.count;
  const grid=[];
  const noiseScale=1-.45*shape.erosion;
  for(let j=0;j<sSamples.length;j++) {
    const s=sSamples[j],row=[];
    for(let k=0;k<nTh;k++) {
      const th=TAU*k/nTh;
      const [r,d]=profile(shape,s,th);
      const [r2,d2]=profile(shape,Math.min(2.999,s+.01),th),[r1,d1]=profile(shape,Math.max(0,s-.01),th);
      let nr=(d2-d1),nd=-(r2-r1);const L=Math.hypot(nr,nd)||1;nr/=L;nd/=L;
      const e=[0,Math.sin(th),Math.cos(th)];
      const base=[-d,r*e[1],r*e[2]];
      const n=[-nd,nr*e[1],nr*e[2]];
      // Zone weights along the profile.
      const zSod=1-smooth(.9,1.15,s),zBot=smooth(1.85,2.2,s),zRim=1-zSod-zBot;
      const big=fbm(base,2.2,3,seed+11),mid=fbm(base,7,3,seed+23),fine=fbm(base,22,2,seed+31);
      const c=crumb(base,19,seed+41),cr=c.d2-c.d1;
      // Soil crumbs: rounded lumps separated by cracks.
      const lumps=.011*smooth(0,.35,cr)-.007*(1-smooth(0,.12,cr));
      let disp=zSod*(.018*big+.012*mid+.004*fine)
        +zRim*noiseScale*(.06*big+.035*mid+.012*fine+lumps*1.3)
        +zBot*noiseScale*(.12*fbm(base,1.3,2,seed+13)+.06*big+.03*mid+.01*fine+lumps);
      // Sod hummocks of moss.
      disp+=zSod*.025*smooth(.05,.3,fbm(base,3.5,2,seed+51));
      let ao=1,socket=0;
      for(const h of sockets) {
        const q=Math.hypot(...sub(base,h.p))/h.radius;
        if(q<1.25){const b=Math.max(0,1-q*q);socket=Math.max(socket,b);disp-=h.radius*.75*b;}
      }
      // Fine normal displacement stays below the thickness of the sod lip.
      // Keep the full face relief away from its two sharp folds.
      const lipRelief=1-.92*smooth(.83,1,s)*(1-smooth(2,2.2,s));
      const p=add(base,scale(n,disp*lipRelief));
      // Crevices and downward-facing undersides receive less sky.
      ao=clamp(.78+6*(disp-.01*(zBot+zRim))+.12*n[1])*(1-.45*socket);
      ao*=.75+.25*smooth(-.5,.3,n[1]);
      const depth=s<=1?Math.max(0,-p[0])*.3:Math.max(0,-p[0]);
      // Moss: on the old sod everywhere, on the upward-facing top rim, and
      // creeping onto the exposed mineral wall with age.
      const up=smooth(.1,.8,n[1]);
      const mossy=zSod*mossCover+(1-zSod)*mossCover*shape.erosion*(.25+.75*up)*smooth(-.1,.25,fbm(base,4,2,seed+61)+.2*shape.erosion);
      const moistTone=(.88+.24*(fbm(base,1.3,2,seed+71)+.5));
      row.push(mesh.vertex(p,n,soilUV(depth,wet,mossy),[ao*moistTone,ao*moistTone,ao*moistTone],MAT.debris));
    }
    grid.push(row);
  }
  // Two pole caps (the sod centre is hidden under the stem flare).
  const pole=(s,dir)=>{
    const [r,d]=profile(shape,s,0);
    return mesh.vertex([-d,0,0],[dir,0,0],soilUV(s<1?0:d,wet,s<1?mossCover:0),[.7,.7,.7],MAT.debris);
  };
  const p0=pole(0,1),p3=pole(3,-1);
  for(let k=0;k<nTh;k++) {
    const k1=(k+1)%nTh;
    mesh.tri(p0,grid[0][k1],grid[0][k]);
    for(let j=0;j<grid.length-1;j++) {
      const a=grid[j][k],b=grid[j][k1],c=grid[j+1][k],d=grid[j+1][k1];
      mesh.tri(a,b,c);mesh.tri(c,b,d);
    }
    mesh.tri(p3,grid.at(-1)[k],grid.at(-1)[k1]);
  }
  mesh.smoothNormals(bodyFirst,mesh.count,0);
  const bodyVertices=mesh.count;
  const coarseRows=grid.filter((row,j)=>j%3===0 || j===sod-1 || j===sod+rim-1 || j===grid.length-1)
    .map(row=>row.filter((_,k)=>k%3===0).map(farVertex));
  const front=farVertex(p0),back=farVertex(p3);
  for(let k=0;k<coarseRows[0].length;k++) {
    const next=(k+1)%coarseRows[0].length;
    far.tri(front,coarseRows[0][next],coarseRows[0][k]);
    for(let j=1;j<coarseRows.length;j++) {
      const a=coarseRows[j-1],b=coarseRows[j];
      far.tri(a[k],a[next],b[k]);far.tri(b[k],a[next],b[next]);
    }
    far.tri(back,coarseRows.at(-1)[k],coarseRows.at(-1)[next]);
  }

  far.smoothNormals();

  // ---- roots lying in the torn face, walked on the displaced soil grid ----
  const surfaceAt=(sv,th)=>{
    let j=0;while(j<sSamples.length-2 && sSamples[j+1]<sv) j++;
    const t=clamp((sv-sSamples[j])/(sSamples[j+1]-sSamples[j]));
    const kf=((th/TAU)%1+1)%1*nTh,k0=Math.floor(kf)%nTh,k1=(k0+1)%nTh,u=kf-Math.floor(kf);
    const v=mesh.v,P=[0,0,0],N=[0,0,0];
    for(const [id,w] of [[grid[j][k0],(1-t)*(1-u)],[grid[j][k1],(1-t)*u],[grid[j+1][k0],t*(1-u)],[grid[j+1][k1],t*u]])
      for(let q=0;q<3;q++){P[q]+=v[id*12+q]*w;N[q]+=v[id*12+3+q]*w;}
    return {p:P,n:norm(N)};
  };
  // s runs 2->3 from the underside edge to its centre, 1->2 down the torn rim.
  function surfaceRoot(s0,th0,r0,step,maxLen,expose,kind,beyond) {
    const pts=[],rad=[];
    let sv=s0,th=th0,len=0,drift=(R()-.5)*.6;
    const wob=R()*50,taper=.5+.8*R();
    while(len<maxLen && sv>1.08) {
      const radius=Math.max(.0008,r0*Math.exp(-len/taper));
      const {p,n}=surfaceAt(sv,th);
      pts.push(add(p,scale(n,-radius*(1-2*expose))));rad.push(radius);
      drift+=(noise3(len*6,wob,7,seed)-.5)*.5;drift*=.9;
      // Outward is decreasing s; the metric differs on the face and the rim.
      const [rr]=profile(shape,Math.max(sv,2),th);
      const ds=sv>2?step/Math.max(.2,shape.botR(th)):step/Math.max(.05,shape.rimD(th)+.05);
      sv-=ds*Math.cos(drift);th+=step*Math.sin(drift)/Math.max(.15,rr);len+=step;
    }
    if(beyond>0 && pts.length>2) {
      // Snapped beyond the rim: continue straight, sagging slightly.
      const d=norm(sub(pts.at(-1),pts.at(-3)));let q=pts.at(-1);const r=rad.at(-1);
      for(let e=step;e<=beyond;e+=step){q=add(q,scale(d,step));q=[q[0],q[1]-.08*e*e,q[2]];pts.push(q);rad.push(r*(1-.3*e/beyond));}
    }
    if(pts.length>2) roots.push({path:pts,radius:rad,kind,surface:true});
  }
  {
    const matRoots=Math.round(70+30*R());
    for(let m=0;m<matRoots;m++) surfaceRoot(2.15+.8*R(),R()*TAU,.003+.02*R()*R()*R(),.035,4,.3+.45*R()+.25*shape.erosion,'mat',R()<.6?.04+.35*R()*R():0);
    const rootlets=Math.round((300+120*R())*(1-.7*smooth(.2,.9,decay)));
    for(let m=0;m<rootlets;m++) surfaceRoot(1.3+1.65*R(),R()*TAU,.0008+.002*R(),.02,.06+.35*R()*R(),.55+.3*R(),'rootlet',0);
  }

  // ---- roots: tubes, only where they are not deeply buried ----
  const rootTint=barkTint(decay,R).map((c,k)=>c*[.86,.74,.64][k]);
  // Fine root periderm: dark red-brown when fresh, grey-brown when old.
  const thinRoot=lerp([.095,.058,.036],[.12,.105,.088],smooth(.2,.9,decay));
  const tile=.56;
  for(const root of roots) {
    const {path,radius}=root;
    // Visible runs: keep points not buried deeper than the root itself.
    const vis=path.map((p,j)=>root.surface||!inside(shape,p,radius[j]*1.6+.02));
    let a=0;
    while(a<path.length) {
      while(a<path.length && !vis[a]) a++;
      if(a>=path.length) break;
      let b=a;while(b<path.length && vis[b]) b++;
      const s=Math.max(0,a-1),e=Math.min(path.length,b+1);
      const pts=path.slice(s,e),rad=radius.slice(s,e);
      if(pts.length>=2) {
        const end=e===path.length;
        const sides=rad[0]>.03?12:rad[0]>.012?8:5;
        const bare=decay>.35 && R()<.8*smooth(.35,.95,decay);
        const pitch=Math.min(.4,Math.max(.05,rad[0]*2.5));
        const wood=woodColor(Math.max(decay,.6),R).map(c=>c*.42);
        const res=tube(mesh,pts,rad,sides,(j,ang,p,n,along)=>bare?
          {uv:[4+ang/TAU*Math.max(1,TAU*rad[j]/.05),along/.2],color:wood.map(c=>c*.95),mat:MAT.fracture}:
          rad[0]>.02?{uv:[ang/TAU*Math.max(1,Math.round(TAU*rad[0]/pitch)),along/pitch],color:rootTint,mat:MAT.bark}:
          {uv:[ang/TAU*Math.max(1,Math.round(TAU*rad[0]/pitch)),along/pitch],color:thinRoot,mat:MAT.twigBark},
          {ref:[1,0,0],shape:(j,ang)=>1+.08*Math.sin(2*ang+j*.3)});
        // Long, thick roots still affect the silhouette in the distance.
        // Reuse positions from the actual near rings, including both ends.
        if(rad[0]>=.012 && res) {
          const selected=res.rings.filter((_,j)=>j%3===0 || j===res.rings.length-1)
            .map(ring=>[0,1,2,3,4].map(k=>farVertex(ring[Math.round(k*sides/4)])));
          for(let j=1;j<selected.length;j++) {
            const a=selected[j-1],b=selected[j];
            for(let k=0;k<4;k++) {
              far.tri(a[k],a[k+1],b[k]);far.tri(b[k],a[k+1],b[k+1]);
            }
          }
          if(end) {
            const cap=selected.at(-1);
            far.tri(cap[0],cap[1],cap[2]);far.tri(cap[0],cap[2],cap[3]);
          }
        }
        if(end && res) {
          const f=res.frames.at(-1);
          const r=rad.at(-1);
          if(r>.006) splinterEnd(mesh,{p:f.p,t:f.t,a:f.a,b:f.b},r,{
            seed:seed*13+roots.indexOf(root),decay,sides,reach:r>.03?.7:.45,
            rimRadius:ang=>r*(1+.08*Math.sin(2*ang+(rad.length-1)*.3))
          });
          else {
            const tip=mesh.vertex(add(f.p,scale(f.t,r*.5)),f.t,[.5,.5],wood,MAT.fracture);
            const ring=res.rings.at(-1);
            for(let k=0;k<sides;k++) mesh.oriented(ring[k],ring[k+1],tip);
          }
        }
      }
      a=b;
    }
  }

  // ---- embedded stones ----
  {
    const count=3+Math.floor(R()*5);
    for(let m=0;m<count;m++) {
      const th=R()*TAU,r=shape.botR(th)*(.2+.85*R());
      const s=r<shape.botR(th)?2+(1-r/shape.botR(th)):1.5;
      const [pr,pd]=profile(shape,Math.min(2.95,s),th);
      const at=[-pd,Math.sin(th)*pr,Math.cos(th)*pr];
      const out=[-1,.25*Math.sin(th),.25*Math.cos(th)];
      addStone(mesh,at,norm(out),.04+.09*R()*R(),R,.35+.25*R(),wet);
    }
  }

  // ---- fine hair roots hanging from the underside and rim ----
  {
    const hairs=Math.round((420+160*R())*(1-.75*smooth(.2,.9,decay)));
    const hairColor=lerp([.11,.075,.05],[.16,.15,.14],smooth(.2,.9,decay));
    for(let h=0;h<hairs;h++) {
      const th=R()*TAU,s=1.25+1.6*Math.pow(R(),.8);
      const {p:base,n}=surfaceAt(s,th);
      // Limp fine roots: leave the soil along the normal, then hang and curl.
      const len=.05+.32*R()*R(),stiff=.15*R();
      const pts=[],rad=[],steps=7,r0=.0008+.0014*R();
      const bend=[(R()-.5)*.4,(R()-.5)*.4,(R()-.5)*.4],curl=R()*TAU,wav=4+6*R();
      const side=norm(cross(n,[0,1,0.001]));
      for(let j=0;j<=steps;j++) {
        const t=j/steps;
        let q=add(add(base,scale(n,-.015+len*Math.min(t,.35)*(.5+.5*stiff))),scale(bend,len*t));
        q=add(q,scale(side,.025*len*Math.sin(t*wav+curl)*t/Math.max(.05,len)));
        q[1]-=len*Math.pow(t,1.4)*(1-stiff);
        pts.push(q);rad.push(r0*(1-.6*t));
      }
      tube(mesh,pts,rad,3,(j,ang,p,n,along)=>({uv:[ang/TAU,along/.05],color:hairColor,mat:MAT.twigBark}),{});
    }
  }

  for(const piece of [mesh,far]) for(let k=1;k<piece.v.length;k+=12) piece.v[k]+=lift;
  const out=mesh.finish('uprooted spruce plate');
  out.far=far.finish('uprooted spruce plate, distant');
  out.seatVertices=bodyVertices;
  out.allow=.8;
  return out;
}

function lerp(a,b,t){return a.map((x,k)=>x+(b[k]-x)*t);}

// A scanned stone shell (shared floor atlas, layer 1) half sunk into the
// soil at `at` with its up axis along `out`.
function addStone(mesh,at,out,radius,R,embed=.4,wet=1) {
  const specimen=Math.floor(R()*stones.length),shape=stones[specimen][1];
  const tileX=168*(specimen%3)+4.5,tileY=168*Math.floor(specimen/3)+4.5;
  const yaw=R()*TAU;
  const t0=norm(cross(out,Math.abs(out[1])<.9?[0,1,0]:[1,0,0])),t1=cross(out,t0);
  const ax=add(scale(t0,Math.cos(yaw)),scale(t1,Math.sin(yaw))),az=cross(ax,out);
  const tone=(.62+.25*R())*(1-.25*wet);
  const first=mesh.count;
  for(let i=0;i<shape.vertices.length;i+=8) {
    const v=shape.vertices,u=v[i]/127.5-1,y=v[i+1]/127.5-1,w=v[i+2]/127.5-1;
    const nx=v[i+3]/127.5-1,ny=v[i+4]/127.5-1,nz=v[i+5]/127.5-1;
    const p=add(at,add(add(scale(ax,radius*u),scale(out,radius*(y-embed))),scale(az,radius*w)));
    const n=norm(add(add(scale(ax,nx),scale(out,ny)),scale(az,nz)));
    const uv=[2+(tileX+159*v[i+6]/255)/1024,(tileY+159*v[i+7]/255)/1024];
    mesh.vertex(p,n,uv,[tone,tone*.97,tone*.94],MAT.debris);
  }
  for(let i=0;i<shape.indices.length;i+=3) mesh.tri(first+shape.indices[i],first+shape.indices[i+1],first+shape.indices[i+2]);
}
