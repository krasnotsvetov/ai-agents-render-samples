import {fracturedEnd,strippedStub} from './treeFracture.js';
import {TAU,add,sub,scale,dot,cross,norm,mix,clamp,wrap} from './treeMath.js';
import {section,direction,surfaceSample,woodUv} from './treeAxis.js';
import {collarAttributes} from './treeMaterial.js';
import {buildCone} from './treeCones.js';
import {buildRootFlare} from './treeRoots.js';
import {fillScar} from './treeScars.js';
import {buildLeader} from './treeLeader.js';
import {corkSurface,shootShoulders} from './treeCork.js';

class WoodMesh {
  constructor() {
    this.vertices=new Float32Array(65536*12);
    this.indices=new Uint32Array(131072);
    this.nv=0; this.ni=0;
  }
  vertex(s,id) {
    if ((this.nv+1)*12>this.vertices.length) {
      const next=new Float32Array(this.vertices.length*2);
      next.set(this.vertices); this.vertices=next;
    }
    const p=this.nv*12, dst=this.vertices;
    dst[p]=s.p[0]; dst[p+1]=s.p[1]; dst[p+2]=s.p[2];
    dst[p+3]=s.n[0]; dst[p+4]=s.n[1]; dst[p+5]=s.n[2];
    dst[p+6]=s.uv[0]; dst[p+7]=s.uv[1];
    dst[p+8]=s.color[0]; dst[p+9]=s.color[1]; dst[p+10]=s.color[2];
    dst[p+11]=id;
    return this.nv++;
  }
  oriented(i,j,k) {
    if (this.ni+3>this.indices.length) {
      const next=new Uint32Array(this.indices.length*2);
      next.set(this.indices); this.indices=next;
    }
    const n=this.ni;
    this.indices[n]=i; this.indices[n+1]=j; this.indices[n+2]=k; this.ni+=3;
  }
  facing(i,j,k) {
    const v=this.vertices, p=i*12,q=j*12,r=k*12;
    const ax=v[q]-v[p], ay=v[q+1]-v[p+1], az=v[q+2]-v[p+2];
    const bx=v[r]-v[p], by=v[r+1]-v[p+1], bz=v[r+2]-v[p+2];
    return (ay*bz-az*by)*(v[p+3]+v[q+3]+v[r+3])+
            (az*bx-ax*bz)*(v[p+4]+v[q+4]+v[r+4])+
            (ax*by-ay*bx)*(v[p+5]+v[q+5]+v[r+5]);
  }
  triangle(i,j,k) {
    const s=this.facing(i,j,k);
    this.oriented(i,s>=0?j:k,s>=0?k:j);
  }
  join(outer,inner,closed=false) {
    let outward=true;
    const n=closed?outer.length:outer.length-1;
    for (let i=0;i<n;i++) {
      const j=(i+1)%outer.length;
      const a=outer[i],b=outer[j],c=inner[i],d=inner[j];
      const s0=this.facing(a,b,c),s1=this.facing(c,b,d);
      if((s0>0)!==(s1>0)) {
        const s2=this.facing(a,b,d),s3=this.facing(a,d,c);
        if((s2>0)===(s3>0)) {
          outward &&= s2>0 && s3>0;
          this.oriented(a,s2>=0?b:d,s2>=0?d:b);
          this.oriented(a,s3>=0?d:c,s3>=0?c:d);
          continue;
        }
      }
      outward &&= s0>0 && s1>0;
      this.oriented(a,s0>=0?b:c,s0>=0?c:b);
      this.oriented(c,s1>=0?b:d,s1>=0?d:b);
    }
    return outward;
  }
  finish() {
    return {vertices:this.vertices.slice(0,this.nv*12),indices:this.indices.slice(0,this.ni)};
  }
}

// A small lateral retains outer cork near its insertion. Once the parent
// chart reaches the shoulder, carry that tissue along the daughter's own
// cylindrical chart. A chart projected down the parent normal would fold
// around the shaft and stretch the bark at grazing incidence.
function forkVertex(mesh,axis,s,t,a,carry) {
  if(!carry)return mesh.vertex(s,axis.material);
  const seat=axis.receivingBark;
  const phase=a-axis.fracturePhase;
  const extent=axis.baseRadius*(8.4+2.6*Math.cos(phase)+1.4*Math.cos(3*phase+.45));
  const distance=(t-seat.start)*axis.length;
  const fraction=clamp((distance/extent-.04)/.96);
  const attr=collarAttributes(0,1,seat.tint,s.color,s.uv,s.uv,fraction);
  return mesh.vertex({...s,uv:attr.uv,color:attr.color},attr.material);
}

function slice(mesh,axis,t,n,lo=0,hi=n,carry=false) {
  const ring=[];
  for (let k=lo;k<=hi;k++) {
    const a=k*TAU/n;
    ring.push(forkVertex(mesh,axis,surfaceSample(axis,t,a),t,a,carry));
  }
  return ring;
}

// Keep the regular ring spacing on straight wood. Bowed secondary axes
// need extra stations when the centerline leaves the chord by millimetres.
function curveIntervals(axis,lo,hi) {
  const start=axis.point(lo),chord=sub(axis.point(hi),start);
  const mid=(lo+hi)*.5,delta=sub(axis.point(mid),start);
  const deviation=Math.hypot(...cross(delta,chord))/Math.max(1e-10,Math.hypot(...chord));
  const tolerance=.0012+.07*axis.radius(mid,0);
  return Math.max(1,Math.ceil(Math.sqrt(deviation/tolerance)));
}

function tube(mesh,axis,lo,hi,n,step,detail=false) {
  if (hi<=lo+1e-8) return;
  const cuts=[lo,hi];
  const seats=detail && axis.shootSeats?axis.shootSeats.filter(s=>s.t>lo && s.t<hi):[];
  // A young internode uses its actual lateral heels. Older boughs can
  // retain cork knots between them as well.
  const youngPinned=seats.length>0 && axis.radius(.5*(lo+hi),0)<=.012;
  if(detail && axis.corkAnchors && !youngPinned) axis=corkSurface(axis,lo,hi,cuts);
  if(seats.length) axis=shootShoulders(axis,seats,lo,hi,cuts);
  // Pinned stations already follow the local bow. Fill their long gaps
  // without retaining a second, nearly coincident set of regular rings.
  if(youngPinned) step*=1.28;
  if(axis.broken && hi===1) {
    const shoulder=1-3.1*axis.tipRadius/axis.length;
    if(shoulder>lo && shoulder<hi) cuts.push(shoulder);
  }
  if (axis.detailCuts) {
    for (const t of axis.detailCuts) if (t>lo && t<hi) cuts.push(t);
  }
  // Preserve bud scars and shoot seats when a shading station falls on a
  // pinned ring to within the position-welding precision at tree height.
  const extent=axis.receivingBark?.finish??0;
  let finish=extent;
  for(const fraction of [.36,.68,1]) {
    const t=extent*fraction;
    if(!extent || t<lo || t>hi)continue;
    const pinned=cuts.find(k=>Math.abs(k-t)*axis.length<.00002);
    if(pinned===undefined)cuts.push(t);
    else if(fraction===1)finish=pinned;
  }
  let carry=lo<finish;
  let previous=slice(mesh,axis,lo,n,0,n,carry);
  cuts.sort((a,b)=>a-b);
  for (let k=1;k<cuts.length;k++) {
    const a=cuts[k-1], b=cuts[k];
    const regular=Math.ceil((b-a)*axis.length/step);
    if(regular===0)continue;
    const curve=detail && axis.order===2 && axis.shootSeats?.length;
    const count=curve?Math.max(regular,curveIntervals(axis,a,b)):regular;
    for(let i=1;i<=count;i++) {
      const t=i===count?b:a+(b-a)*i/count;
      const current=slice(mesh,axis,t,n,0,n,carry);
      mesh.join(previous,current); previous=current;
      if(carry && t===finish) {
        carry=false;
        previous=slice(mesh,axis,t,n);
      }
    }
  }
}

function cap(mesh,axis,n) {
  const t=1, f=section(axis,t);
  if(axis.broken) return fracturedEnd(mesh,axis,f,n);
  const color=axis.color(t,0),id=axis.material;
  const center=mesh.vertex({p:f.center,n:f.forward,uv:[0.5,0.5],color},id);
  const ring=[];
  for (let i=0;i<n;i++) {
    const a=i*TAU/n, d=direction(f,a);
    ring.push(mesh.vertex({p:add(f.center,scale(d,axis.radius(t,a))),n:f.forward,
      uv:[0.5+0.5*Math.cos(a),0.5+0.5*Math.sin(a)],color},id));
  }
  for (let i=0;i<n;i++) mesh.triangle(center,ring[i],ring[(i+1)%n]);
}

// A regular, cylindrical shaft is opened around each insertion in its own angular
// and longitudinal coordinates. The aperture and the child shaft are bridged
// by a short tangent fillet. The shaft continues through the rest of the band.
function holeDimensions(parent,attachment) {
  const {t,angle,child}=attachment, r=parent.radius(t,angle);
  if(attachment.scar) return {da:attachment.scar.wide/r,dt:attachment.scar.tall/parent.length};
  const outward=direction(section(parent,t),angle);
  const emergence=Math.max(0.43,dot(section(child,0).forward,outward));
  const size=child.baseRadius;
  const primary=child.order===1 && child.baseRadius>.009;
  const lateral=child.order===2 && parent.material===0 && child.material===1 && child.length>19*size;
  return {da:Math.min(1.05,(primary?1.77:lateral?1.80:1.52)*size/r),
    dt:(primary?2.16:lateral?2.90:1.55)*size/(parent.length*emergence)};
}

// Triangulate an annulus in the parent's unwrapped surface coordinates.
// Advancing along either boundary is allowed only if that triangle faces
// outward. The lowest aspect-ratio path keeps thin, oblique slots from
// folding back over themselves at one of their long sides.
function stitchPatch(mesh,outer,inner,permissive) {
  const N=outer.length,M=inner.length,stride=M+1;
  const score=new Float64Array((N+1)*stride),choice=new Uint8Array(score.length);
  const start=Math.floor(outer[0].phi*M/TAU);
  const v=mesh.vertices;
  function cost(a,b,c,checkNormal) {
    const dx=b.x-a.x,dy=b.y-a.y,ex=c.x-a.x,ey=c.y-a.y;
    const area=dx*ey-dy*ex;
    if(area<=1e-12)return Infinity;
    if(checkNormal) {
      const i=a.id*12,j=b.id*12,k=c.id*12;
      const ux=v[j]-v[i],uy=v[j+1]-v[i+1],uz=v[j+2]-v[i+2];
      const vx=v[k]-v[i],vy=v[k+1]-v[i+1],vz=v[k+2]-v[i+2];
      const orient=(uy*vz-uz*vy)*(v[i+3]+v[j+3]+v[k+3])+
             (uz*vx-ux*vz)*(v[i+4]+v[j+4]+v[k+4])+
             (ux*vy-uy*vx)*(v[i+5]+v[j+5]+v[k+5]);
      if(orient<=0)return Infinity;
    }
    const fx=c.x-b.x,fy=c.y-b.y;
    return (dx*dx+dy*dy+ex*ex+ey*ey+fx*fx+fy*fy)/area;
  }
  for(const checkNormal of permissive?[true,false]:[true]) for(const phase of [start,(start+1)%M,(start+M-1)%M]) {
    score.fill(Infinity);score[0]=0;
    for(let i=0;i<=N;i++) for(let j=0;j<=M;j++) {
      const k=i*stride+j, base=score[k];if(!Number.isFinite(base))continue;
      const a=outer[i%N],b=inner[(phase+j)%M];
      if(i<N) {
        const c=base+cost(a,outer[(i+1)%N],b,checkNormal);
        if(c<score[k+stride]) {score[k+stride]=c;choice[k+stride]=1;}
      }
      if(j<M) {
        const c=base+cost(a,inner[(phase+j+1)%M],b,checkNormal);
        if(c<score[k+1]) {score[k+1]=c;choice[k+1]=2;}
      }
    }
    if(!Number.isFinite(score[score.length-1]))continue;
    let i=N,j=M;
    while(i>0||j>0) {
      if(choice[i*stride+j]===1) {
        mesh.triangle(outer[(i-1)%N].id,outer[i%N].id,inner[(phase+j)%M].id);i--;
      } else {
        mesh.triangle(outer[i%N].id,inner[(phase+j)%M].id,inner[(phase+j-1)%M].id);j--;
      }
    }
    return true;
  }
  if(permissive) throw Error("Could not triangulate bark insertion");
  return false;
}

function aperture(mesh,axis,item,lo,hi,n,k0,k1,da,dt,rows,attempt=0) {
  const startV=mesh.nv,startI=mesh.ni;
  const {t,child}=item;
  let angle=item.angle;
  const left=k0*TAU/n, right=k1*TAU/n;
  while(angle<=left) angle+=TAU;
  while(angle>=right) angle-=TAU;
  const hx=Math.max(0.007,Math.min(da,(angle-left)*0.90,(right-angle)*0.90));
  const hy=Math.min(dt,(t-lo)*0.91,(hi-t)*0.91);
  const outline=[];
  for(let k=k0;k<=k1;k++) outline.push([k*TAU/n,lo]);
  for(let i=1;i<rows;i++) outline.push([right,lo+(hi-lo)*i/rows]);
  for(let k=k1;k>=k0;k--) outline.push([k*TAU/n,hi]);
  for(let i=rows-1;i>0;i--) outline.push([left,lo+(hi-lo)*i/rows]);

  const boundary=outline.map(([a,y])=>({
    phi:wrap(Math.atan2((y-t)/hy,(a-angle)/hx)),x:(a-angle)/hx,y:(y-t)/hy,
    id:mesh.vertex(surfaceSample(axis,y,a),axis.material),
  })).sort((a,b)=>a.phi-b.phi);

  // Equal-angle sampling resolves the rounded upper and lower shoulders,
  // independent of where the angular cells on the parent happen to end.
  const sides=item.scar?48:child.baseRadius>0.025?32:16;
  const primary=!item.scar && child.order===1 && child.baseRadius>.009;
  const secondary=!item.scar && child.order===2 && child.baseRadius>.0065 && axis.baseRadius>.018;
  const grown=secondary && axis.material===0 && child.material===1 && child.length>19*child.baseRadius;
  const raised=primary || secondary;
  const hole=[],middle=[],middleChart=[],rim=[];
  for(let i=0;i<sides;i++) {
    const phi=TAU*i/sides;
    // The compressed grain runs farther up the stem than beneath the bough.
    // The upper shoulder narrows and leans sideways with the local bark ridge.
    const up=Math.max(0,Math.sin(phi));
    const dx=hx*(Math.cos(phi)*(primary?1-.19*up*up:grown?1-.33*up*up:1)+
      ((primary?.12:grown?.095:0)*Math.sin(child?.fracturePhase??0)*up*up));
    const dy=hy*Math.sin(phi)*(!up?(primary?.77:grown?.64:1):1);
    const xDistance=Math.abs(dx)<1e-10?Infinity:(dx>0?right-angle:left-angle)/dx;
    const yDistance=Math.abs(dy)<1e-10?Infinity:(dy>0?hi-t:lo-t)/dy;
    const middleScale=0.52+0.48*Math.min(xDistance,yDistance);
    const mid=surfaceSample(axis,t+dy*middleScale,angle+dx*middleScale);
    const id=mesh.vertex(mid,axis.material);
    middle.push(id);
    middleChart.push({x:dx*middleScale/hx,y:dy*middleScale/hy,id});
    hole.push([angle+dx,t+dy]);
    rim.push(mesh.vertex(surfaceSample(axis,t+dy,angle+dx),axis.material));
  }
  if(!stitchPatch(mesh,boundary,middleChart,rows===12)) return null;
  mesh.join(middle,rim,true);
  if(item.scar) {
    fillScar(mesh,axis,item,angle,hx,hy,rim);
    return 0;
  }

  const width=child.baseRadius;
  // Buttressed roots need a longer shoulder before turning into the outgoing
  // shaft. Keep the end ring below the earliest structural fork on that axis.
  const reach=child.root?2.7+attempt*.55:primary?2.10:grown?2.35:1.52;
  const endT=Math.min(child.root?.185+attempt*.045:.15,reach*width/child.length);
  const regularT=Math.min(child.root?.198+attempt*.045:.18,endT+0.34*width/child.length);
  if(child.order===2 && axis.material===0 && child.material===1 && child.length>19*width) {
    child.receivingBark={tint:axis.color(t,angle),start:endT,finish:endT+12.6*width/child.length};
  }
  const frame=section(child,endT), branchBase=child.point(0);
  const anchorUv=woodUv(axis,t,angle);
  child.uvBase=[anchorUv[0]-0.5*child.repeats,anchorUv[1]];
  const verticalFrequency=(woodUv(child,endT+.001,0)[1]-woodUv(child,endT,0)[1])/(.001*child.length);

  const boundarySamples=hole.map(([u,v])=>{
    const start=surfaceSample(axis,v,u,true), delta=sub(start.p,branchBase);
    return {start,x:dot(delta,frame.a),y:dot(delta,frame.b)};
  });
  const signedArea=boundarySamples.reduce((sum,p,i,arr)=>{
    const q=arr[(i+1)%arr.length]; return sum+p.x*q.y-q.x*p.y;
  },0);
  if(signedArea<0) boundarySamples.reverse();
  // Keep the true projected direction around a star-shaped rim. On a
  // concave buttress, fit angular phase to the ordered boundary arclength.
  let perimeter=0;
  for(let i=0;i<boundarySamples.length;i++) {
    const p=boundarySamples[i], q=boundarySamples[(i+1)%boundarySamples.length];
    p.arc=perimeter;
    perimeter+=Math.max(1e-8,Math.hypot(q.x-p.x,q.y-p.y));
  }
  let phaseX=0,phaseY=0;
  for(const p of boundarySamples) {
    const delta=Math.atan2(p.y,p.x)-TAU*p.arc/perimeter;
    phaseX+=Math.cos(delta); phaseY+=Math.sin(delta);
  }
  const phase=Math.atan2(phaseY,phaseX);
  const angles=boundarySamples.map(p=>Math.atan2(p.y,p.x));
  const radial=angles.every((a,i)=>wrap(angles[(i+1)%angles.length]-a)<Math.PI);
  const parentDirection=section(axis,t).forward;
  const samples=boundarySamples.map(({start,arc},i)=>{
    const theta=wrap(radial?angles[i]:phase+TAU*arc/perimeter);
    const end=surfaceSample(child,endT,theta);
    const length=Math.hypot(...sub(end.p,start.p));
    const delta=sub(start.p,branchBase);
    const inward=sub(scale(delta,-1),scale(start.n,-dot(delta,start.n)));
    const turn=length*(child.root?0.32:0.49);
    const c1=add(start.p,scale(norm(inward),grown?Math.min(turn,.72*Math.hypot(...inward)):turn));
    const c2=sub(end.p,scale(frame.forward,length*(child.root?0.28:0.37)));
    const radialDir=direction(frame,theta);
    const upper=clamp(.5+.5*dot(radialDir,parentDirection));
    // Bark from the two axes bunches along the crotch and rolls over the
    // sides. The peak crosses the branch obliquely as the fibres turn.
    const ridgeAt=.45+(grown?.19:.13)*Math.cos(theta+child.fracturePhase);
    const {du,dv}=start, uu=dot(du,du), vv=dot(dv,dv), uv=dot(du,dv);
    const det=Math.max(1e-28,uu*vv-uv*uv), advance=norm(inward);
    const uDot=dot(advance,du),vDot=dot(advance,dv);
    const ray=[(vv*uDot-uv*vDot)/det,(uu*vDot-uv*uDot)/det];
    const limit=.84*Math.hypot(start.uv[0]-anchorUv[0],start.uv[1]-anchorUv[1])/Math.max(1e-8,Math.hypot(...ray));
    return {start,end,c1,c2,length,theta,upper,ridgeAt,radialDir,ray,limit};
  }).sort((a,b)=>a.theta-b.theta);

  const first=samples[0], dupEnd={...first.end,uv:[first.end.uv[0]+child.repeats,first.end.uv[1]]};
  const wrapped=[...samples,{...first,theta:first.theta+TAU,end:dupEnd}];
  const walked=wrapped.map(()=>0);
  let previousPath=wrapped.map(s=>s.start.p);
  function collarRing(progress) {
    const ring=wrapped.map(({start,end,c1,c2,upper,ridgeAt,radialDir})=>{
      const a=mix(start.p,c1,progress), b=mix(c1,c2,progress), c=mix(c2,end.p,progress);
      const left=mix(a,b,progress), right=mix(b,c,progress);
      const p=mix(left,right,progress), tangent=sub(right,left);
      if(!raised || progress===0 || progress===1) return {p,tangent};
      const x=(progress-ridgeAt)/.155;
      const shoulder=Math.sin(Math.PI*progress)**2;
      const fold=Math.exp(-x*x);
      const prominence=grown?.035+.24*upper*upper:(primary?1:.50)*(.07+.22*upper);
      const gain=width*prominence*Math.max(0,1-attempt*.5);
      const h=gain*shoulder*(.48+fold);
      const dh=gain*(Math.PI*Math.sin(2*Math.PI*progress)*(.48+fold)-shoulder*2*x*fold/.155);
      return {p:add(p,scale(radialDir,h)),tangent:add(tangent,scale(radialDir,dh/3))};
    });
    const result=wrapped.map(({start,end,length,ray,limit},i)=>{
      const {p,tangent}=ring[i];
      let n=progress===0?start.n:end.n;
      if(progress>0 && progress<1) {
        const around=sub(ring[(i+1)%sides].p,ring[(i+sides-1)%sides].p);
        n=norm(cross(around,tangent));
      }
      walked[i]+=Math.hypot(...sub(p,previousPath[i]));
      // Follow bark along the fillet at its measured pitch while the field
      // from the child takes over before opposite directions meet.
      const distance=limit*Math.tanh(walked[i]/Math.max(1e-8,limit));
      const parentUv=[start.uv[0]+ray[0]*distance,start.uv[1]+ray[1]*distance];
      const childUv=[end.uv[0],end.uv[1]-length*(1-progress)*verticalFrequency];
      const seat=child.receivingBark;
      const attr=collarAttributes(axis.material,seat?0:child.material,start.color,seat?seat.tint:end.color,
        parentUv,childUv,clamp((progress-.065)/.55));
      return mesh.vertex({p,n,uv:attr.uv,color:attr.color},attr.material);
    });
    previousPath=ring.map(q=>q.p);
    return result;
  }
  let previous=collarRing(0);
  const rings=primary?[.14,.24,.31,.38,.45,.52,.59,.67,.78,.9,1]:secondary?[.17,.32,.46,.60,.77,1]:[.2,.4,.6,.8,1];
  for(const progress of rings) {
    const next=collarRing(progress);
    const outward=mesh.join(previous,next);
    if(!outward && attempt<3 && (child.root || raised)) {
      mesh.nv=startV;mesh.ni=startI;
      return aperture(mesh,axis,item,lo,hi,n,k0,k1,da,dt,rows,attempt+1);
    }
    previous=next;
  }
  // The receiving and outgoing surfaces agree on the child chart here,
  // including its seam duplicate and the retained cork tint.
  const carry=Boolean(child.receivingBark);
  previous=wrapped.map(({end,theta})=>forkVertex(mesh,child,end,endT,theta,carry));
  const m=child.nAround;
  let ia=0, ib=Math.floor(wrapped[0].theta*m/TAU);
  const lastB=ib+m, lastA=wrapped.length-1;
  const regular=slice(mesh,child,regularT,m,0,lastB,carry);
  while(ia<lastA || ib<lastB) {
    const nextA=ia<lastA?wrapped[ia+1].theta:Infinity;
    const nextB=ib<lastB?(ib+1)*TAU/m:Infinity;
    if(nextA<=nextB) {
      mesh.triangle(previous[ia],previous[ia+1],regular[ib]);
      ia++;
    } else {
      mesh.triangle(previous[ia],regular[ib],regular[ib+1]);
      ib++;
    }
  }
  return regularT;
}

function band(mesh,axis,items,lo,hi) {
  const n=axis.nAround;
  const slots=items.map(item=>({...holeDimensions(axis,item),item,a:wrap(item.angle)}))
    .sort((a,b)=>a.a-b.a);
  // If the shaft bows through a sparse boundary strip, all adjacent slots
  // need the same additional samples. Build the child limbs after accepting
  // one resolution for the entire band.
  const startV=mesh.nv,startI=mesh.ni;
  for(const rows of [2,6,12]) {
    const pieces=[];
    for(let i=0;i<slots.length;i++) {
      const s=slots[i];
      const prev=slots[(i+slots.length-1)%slots.length].a-(i===0?TAU:0);
      const next=slots[(i+1)%slots.length].a+(i===slots.length-1?TAU:0);
      const k0=Math.max(Math.round((s.a+prev)*n/(2*TAU)),Math.floor((s.a-s.da*1.35)*n/TAU));
      const k1=Math.min(Math.round((s.a+next)*n/(2*TAU)),Math.ceil((s.a+s.da*1.35)*n/TAU));
      const t0=aperture(mesh,axis,s.item,lo,hi,n,k0,k1,s.da,s.dt,rows);
      if(t0===null) break;
      pieces.push({k0,k1,t0,child:s.item.child});
    }
    if(pieces.length!==slots.length) {
      mesh.nv=startV;mesh.ni=startI;
      continue;
    }
    for(let i=0;i<pieces.length;i++) {
      const end=pieces[i].k1,start=pieces[(i+1)%pieces.length].k0+(i===pieces.length-1?n:0);
      if(start<=end) continue;
      let row=slice(mesh,axis,lo,n,end,start);
      for(let j=1;j<=rows;j++) {
        const next=slice(mesh,axis,j===rows?hi:lo+(hi-lo)*j/rows,n,end,start);
        mesh.join(row,next);row=next;
      }
    }
    for(const piece of pieces) if(piece.child) {
      const start=mesh.ni;
      renderStem(mesh,piece.child,piece.t0);
      // The manual eye can part a flexible twig. Its insertion collar is
      // still part of the load-bearing parent's surface.
      if(piece.child.baseRadius<.012) mesh.flexible.push([start,mesh.ni]);
    }
    return;
  }
}

function renderStem(mesh,axis,start=0) {
  const levels=axis.attachmentLevels;
  let cursor=start;
  for(let i=0;i<levels.length;i++) {
    const row=levels[i];
    const low=Math.min(...row.map(a=>a.t)), high=Math.max(...row.map(a=>a.t));
    const prev=i===0?start:0.5*(low+Math.max(...levels[i-1].map(a=>a.t)));
    const next=i===levels.length-1?1:0.5*(high+Math.min(...levels[i+1].map(a=>a.t)));
    const lo=Math.max(prev,Math.min(...row.map(a=>a.t-holeDimensions(axis,a).dt*1.7)));
    const hi=Math.min(next,Math.max(...row.map(a=>a.t+holeDimensions(axis,a).dt*1.7)));
    tube(mesh,axis,cursor,lo,axis.nAround,axis.step,true);
    band(mesh,axis,row,lo,hi);
    cursor=hi;
  }
  const stripStart=axis.broken?Math.max(.5,1-7.5*axis.tipRadius/axis.length):1;
  if(axis.broken && cursor<stripStart) {
    tube(mesh,axis,cursor,stripStart,axis.nAround,Math.min(axis.step,.075,.09*axis.length));
    strippedStub(mesh,axis,stripStart,section(axis,1),surfaceSample);
  } else tube(mesh,axis,cursor,1,axis.nAround,axis.step,true);
  cap(mesh,axis,axis.nAround);
}

function renderSimple(mesh,axis,depth=0) {
  if(axis.receivingBark)axis={...axis,receivingBark:undefined};
  const n=depth===0?20:depth===1?6:4;
  // Even a short pendant can curve sharply. Four intervals preserve its line
  // through the attachment points when its thin wood approaches a pixel wide.
  const step=depth===0?0.65:Math.min(depth===1?0.36:0.30,axis.length*0.26);
  // Sample the same curved stem at each lateral insertion in both meshes.
  // The simplified polygon retains its four or six sides and its wood radius.
  const stations=axis.shootSeats?.map(seat=>seat.t)??[];
  if(axis.leaderSeats) stations.push(...axis.leaderSeats);
  const simplified=stations.length?{...axis,detailCuts:[...(axis.detailCuts??[]),...stations]}:axis;
  tube(mesh,simplified,axis.baseT??0,1,n,step);
  if(axis.broken) cap(mesh,axis,n);
  for(const row of axis.attachmentLevels) {
    for(const a of row) if(a.child) renderSimple(mesh,a.child,depth+1);
  }
}

export function buildWood(trunk,cones=[],seed=0) {
  const mesh=new WoodMesh();
  mesh.flexible=[];
  const rootJoin=buildRootFlare(mesh,trunk);
  const rootIndexCount=mesh.ni;
  renderStem(mesh,trunk,trunk.baseT);
  const stemIndexCount=mesh.ni;
  for(const cone of cones) buildCone(mesh,cone,true);
  buildLeader(mesh,trunk,seed);
  const wood={...mesh.finish(),rootJoin,rootIndexCount,stemIndexCount,flexible:mesh.flexible};
  const simplified=new WoodMesh();
  const midJoin=buildRootFlare(simplified,trunk,true);
  const midRootCount=simplified.ni;
  renderSimple(simplified,trunk);
  for(const cone of cones) buildCone(simplified,cone,false);
  buildLeader(simplified,trunk,seed,true);
  return {wood,woodMid:{...simplified.finish(),rootJoin:midJoin,rootIndexCount:midRootCount}};
}

// A detached woody axis such as a downed stem: its branch stubs keep the
// collars, stripped bark and fracture lips of standing wood. The callback
// appends end pieces to both the detailed and the simplified mesh.
export function buildStemWood(axis,append) {
  const mesh=new WoodMesh();
  mesh.flexible=[];
  renderStem(mesh,axis,axis.baseT??0);
  append?.(mesh,true);
  const simplified=new WoodMesh();
  renderSimple(simplified,axis);
  append?.(simplified,false);
  return {wood:{...mesh.finish(),flexible:mesh.flexible},woodMid:simplified.finish()};
}
export {WoodMesh,renderStem,renderSimple};
