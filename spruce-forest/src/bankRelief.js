// Three-dimensional bank faces for an incised reach (t83b).
//
// The incision event (src/incisedReach.js) resolves one height per plan
// point, so its walls are drawn as long, thin heightfield triangles. This
// chart re-parameterises each wall section in its own face frame and moves
// the existing terrain vertices onto a folded profile:
//   * the vertices of a band from the floor beside the toe to the slope
//     above the crest are redistributed by arc length along the new face,
//     so an upright 2 m wall receives as many rows as a 2 m floor;
//   * a cohesive face is steepened about its mid-height, with plan-form
//     buttresses and alcoves that turn the face direction along the reach;
//   * a root-bound turf horizon projects as a lip of a few decimetres over a
//     sapped notch. The lip is interrupted where blocks have failed; each
//     failure leaves a concave scar at the crest and a block at the toe;
//   * a face-space finite-difference rainwash model cuts rills between
//     jointed cohesive blocks. Flow follows the deepening recesses, so the
//     rills converge downward and diverge into fans on the toe apron.
// The result is real drawn and collidable geometry. Decimetre and smaller
// relief continues in the bank material (src/landformMaterial.js).

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const lerp=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};

export function hasher(seed) {
  return (i,j=0,k=0)=>{
    let v=Math.imul(i|0,1597334677)^Math.imul(j|0,3812015801)^Math.imul(k|0,2654435761)^Math.imul(seed|0,1013904223);
    v=Math.imul(v^(v>>>15),2246822519);
    v=Math.imul(v^(v>>>13),3266489917);
    return ((v^(v>>>16))>>>0)/4294967296;
  };
}
// 1D and 2D value noise in [0,1].
export function noise1(hash,x,k=0) {
  const i=Math.floor(x),t=x-i,w=t*t*(3-2*t);
  return lerp(hash(i,k,7),hash(i+1,k,7),w);
}
export function noise2(hash,x,y,k=0) {
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,a=u*u*(3-2*u),b=v*v*(3-2*v);
  return lerp(lerp(hash(i,j,k),hash(i+1,j,k),a),lerp(hash(i,j+1,k),hash(i+1,j+1,k),a),b);
}
export function fbm1(hash,x,k,octaves=3) {
  let sum=0,amp=1,norm=0,f=1;
  for(let o=0;o<octaves;o++){sum+=amp*(noise1(hash,x*f,k+31*o)-.5);norm+=amp;amp*=.5;f*=2.03;}
  return sum/norm;
}

// Alternating intact lip and failure gaps along one bank. Ends are tapered
// or blunt; the lip thickness, projection and notch depth vary per segment.
function lipPlan(hash,length,side) {
  const segments=[];
  let s=-1.5-2*hash(side,1,91);
  let n=0;
  while(s<length+3) {
    const intact=2.2+4.6*hash(side,n,92);
    const gap=.7+2.0*hash(side,n,93)**1.4;
    segments.push({start:s,end:s+intact,
      projection:.20+.22*hash(side,n,94),
      thickness:.15+.15*hash(side,n,95),
      notch:.08+.16*hash(side,n,96),
      taperA:.30+.80*hash(side,n,97)**2,taperB:.30+.80*hash(side,n,98)**2,
      scar:.20+.28*hash(side,n,99),gap,
      // Tension cracks split the mat into blocks that have begun to rotate
      // outward about the back of the notch (Thorne & Tovey 1981).
      cracks:(()=>{
        const list=[];let c=s+.45+.5*hash(side,n,141),k=0;
        while(c<s+intact-.4){list.push({at:c,w:.035+.06*hash(side,n*31+k,142),depth:.35+.55*hash(side,n*31+k,143)});
          c+=.38+.62*hash(side,n*31+k,144);k++;}
        return list;
      })(),
      tilts:Array.from({length:24},(_,k)=>.18*hash(side,n*29+k,145)**1.6)});
    s+=intact+gap;n++;
  }
  return segments;
}

// Segment crossing of a-b and c-d (proper, 2D); returns the parameter on a-b.
function crossing(a,b,c,d) {
  const rx=b[0]-a[0],ry=b[1]-a[1],sx=d[0]-c[0],sy=d[1]-c[1];
  const den=rx*sy-ry*sx;
  if(Math.abs(den)<1e-12)return null;
  const t=((c[0]-a[0])*sy-(c[1]-a[1])*sx)/den,u=((c[0]-a[0])*ry-(c[1]-a[1])*rx)/den;
  return t>1e-9 && t<1-1e-9 && u>1e-9 && u<1-1e-9 ? t : null;
}
// Remove the loops of a self-crossing section polyline in place: each loop
// between two crossing segments is replaced by their intersection point.
export function untangle(pts) {
  // Points that turn the curve straight back on itself (a lifted point
  // folded onto the collinear apron line) are spikes, not surface.
  for(let k=1;k<pts.length-1;) {
    const a=pts[k-1],b=pts[k],c=pts[k+1];
    const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-b[0],vy=c[1]-b[1];
    const lu=Math.hypot(ux,uy),lv=Math.hypot(vx,vy);
    if(lu<1e-7 || lv<1e-7 || ux*vx+uy*vy < -.9*lu*lv){pts.splice(k,1);k=Math.max(1,k-1);}
    else k++;
  }
  for(let i=0;i<pts.length-3;i++) {
    for(let j=pts.length-2;j>=i+2;j--) {
      const t=crossing(pts[i],pts[i+1],pts[j],pts[j+1]);
      if(t===null)continue;
      const a=pts[i],b=pts[i+1];
      pts.splice(i+1,j-i,[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,b[2]]);
      break;
    }
  }
  return pts;
}

// Ambient visibility across a section polyline (cosine-weighted, 2D).
export function sectionOpenness(points,i) {
  if(i===0 || i===points.length-1)return 1;
  const a=points[i-1],b=points[i+1],[x,y]=points[i];
  const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  if(length<1e-6)return 1;
  const tx=dx/length,ty=dy/length;
  let visible=0,total=0;
  for(let k=0;k<12;k++) {
    const angle=Math.PI*((k+.5)/12-.5),w=Math.cos(angle),u=Math.sin(angle);
    const rx=-ty*w+tx*u,ry=tx*w+ty*u;
    let blocked=false;
    for(let j=1;j<points.length;j++) {
      if(j===i || j===i+1)continue;
      const [x0,y0]=points[j-1],[x1,y1]=points[j];
      const sx=x1-x0,sy=y1-y0,det=rx*sy-ry*sx;
      if(Math.abs(det)<1e-9)continue;
      const ox=x0-x,oy=y0-y;
      const distance=(ox*sy-oy*sx)/det,v=(ox*ry-oy*rx)/det;
      if(distance>.004 && v>=0 && v<=1){blocked=true;break;}
    }
    if(!blocked)visible+=w;
    total+=w;
  }
  return visible/total;
}

export const BANK_RELIEF_DEFAULTS=Object.freeze({
  pitch:.045,          // terrain edge inside the band, m
  upright:.80,         // fraction of the wall run removed about mid-height
  lip:1,               // scale of the projecting turf lip
  rills:1,             // scale of the rainwash cut
  blocks:1,            // scale of jointed block relief
  plan:1,              // scale of plan-form buttresses and alcoves
  talus:1,             // scale of toe deposits
});

// The incision's axis is a polyline: its normal turns in steps and the
// nearest-segment projection jumps across the bisector on the inside of each
// bend. Lateral displacement along such a frame folds and tears a strongly
// varying face. The relief works in a relaxed frame instead: the same
// stations on a Gaussian-smoothed axis (sigma 0.8 m) with a continuous
// projection (the root of (p - at(s)).tangent(s) between bracketing stations).
export function relaxFrame(reach,ds,stations,sigma=.8) {
  const raw=[];
  for(let i=0;i<stations;i++)raw.push(reach.frame(Math.min(reach.length,i*ds)));
  const at=new Float64Array(stations*2),tan=new Float64Array(stations*2);
  const w=Math.ceil(3*sigma/ds),kernel=[];
  for(let q=-w;q<=w;q++)kernel.push(Math.exp(-.5*(q*ds/sigma)**2));
  for(let i=0;i<stations;i++) {
    let x=0,z=0,m=0;
    for(let q=-w;q<=w;q++){const j=i+q;if(j<0||j>=stations)continue;const k=kernel[q+w];x+=k*raw[j].at[0];z+=k*raw[j].at[1];m+=k;}
    at[2*i]=x/m;at[2*i+1]=z/m;
  }
  for(let i=0;i<stations;i++) {
    const a=Math.max(0,i-1),b=Math.min(stations-1,i+1);
    let tx=at[2*b]-at[2*a],tz=at[2*b+1]-at[2*a+1];const l=Math.hypot(tx,tz)||1;
    tan[2*i]=tx/l;tan[2*i+1]=tz/l;
  }
  // Same handedness as the incision frame.
  const f0=raw[Math.floor(stations/2)],hand=Math.sign(f0.tangent[0]*f0.normal[1]-f0.tangent[1]*f0.normal[0])||1;
  const frame=s=>{
    const q=clamp(s/ds,0,stations-1),i=Math.min(stations-2,Math.floor(q)),t=q-i;
    const x=lerp(at[2*i],at[2*i+2],t),z=lerp(at[2*i+1],at[2*i+3],t);
    let tx=lerp(tan[2*i],tan[2*i+2],t),tz=lerp(tan[2*i+1],tan[2*i+3],t);const l=Math.hypot(tx,tz)||1;tx/=l;tz/=l;
    return {at:[x,z],tangent:[tx,tz],normal:[-hand*tz,hand*tx]};
  };
  // Coarse buckets of every third station for the nearest-station search.
  const cell=1.5,reachOut=reach.halfWidth+1.5,buckets=new Map(),key=(a,b)=>a+','+b;
  for(let i=0;i<stations;i+=3) {
    const x=at[2*i],z=at[2*i+1];
    for(let a=Math.floor((x-reachOut)/cell);a<=Math.floor((x+reachOut)/cell);a++)
      for(let b=Math.floor((z-reachOut)/cell);b<=Math.floor((z+reachOut)/cell);b++) {
        const k=key(a,b);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(i);
      }
  }
  const g=(x,z,s)=>{const f=frame(s);return (x-f.at[0])*f.tangent[0]+(z-f.at[1])*f.tangent[1];};
  function coordinates(x,z) {
    const list=buckets.get(key(Math.floor(x/cell),Math.floor(z/cell)));
    if(!list)return null;
    let best=-1,dd=Infinity;
    for(const i of list){const d=(x-at[2*i])**2+(z-at[2*i+1])**2;if(d<dd){dd=d;best=i;}}
    if(best<0 || dd>reachOut*reachOut)return null;
    let lo=Math.max(0,best-4)*ds,hi=Math.min(stations-1,best+4)*ds;
    let glo=g(x,z,lo),ghi=g(x,z,hi);
    if(glo<0 && lo<=0 || ghi>0 && hi>=(stations-1)*ds)return null;   // beyond the ends
    if(glo<0 || ghi>0) {
      // Not bracketed locally (a tight bend): fall back to the nearest station.
      const s=best*ds,f=frame(s);
      return {s,lateral:(x-f.at[0])*f.normal[0]+(z-f.at[1])*f.normal[1]};
    }
    for(let k=0;k<26;k++){const m=.5*(lo+hi),gm=g(x,z,m);if(gm>0)lo=m;else hi=m;}
    const s=.5*(lo+hi),f=frame(s);
    return {s,lateral:(x-f.at[0])*f.normal[0]+(z-f.at[1])*f.normal[1]};
  }
  return {frame,coordinates,raw};
}

export function createBankRelief(reach,options={}) {
  const opt={...BANK_RELIEF_DEFAULTS,...options};
  const length=reach.length,halfWidth=reach.halfWidth,seed=(options.seed??reach.options?.seed??1)|0;
  const hash=hasher(seed*7919+83);
  const ds=.03,stations=Math.ceil(length/ds)+1;
  const samples=192;            // points per drawn section after re-parameterisation
  // Smoothed toe and crest per side from the incision's own section survey.
  const relaxed=relaxFrame(reach,ds,stations);
  const raw={left:[],right:[]};
  for(let i=0;i<stations;i++) {
    const sec=reach.event.section(i*ds),o=relaxed.raw[i],r=relaxed.frame(i*ds);
    // Survey lateral offsets measured from the incision axis, re-measured
    // from the relaxed axis along its normal.
    const remeasure=(row,sign)=>{
      const conv=n=>{const x=o.at[0]+sign*Math.abs(n)*o.normal[0],z=o.at[1]+sign*Math.abs(n)*o.normal[1];
        return Math.max(0,sign*((x-r.at[0])*r.normal[0]+(z-r.at[1])*r.normal[1]));};
      return {...row,toeN:conv(row.toeN),rimN:conv(row.rimN)};
    };
    raw.left.push(remeasure(sec.left,-1));raw.right.push(remeasure(sec.right,1));
  }
  function smoothed(rows,key,window) {
    const out=new Float64Array(rows.length),w=Math.round(window/ds);
    for(let i=0;i<rows.length;i++) {
      let sum=0,mass=0;
      for(let q=-w;q<=w;q++){const j=clamp(i+q,0,rows.length-1),k=1-Math.abs(q)/(w+1);sum+=k*rows[j][key];mass+=k;}
      out[i]=sum/mass;
    }
    return out;
  }
  const frames={};
  for(const [name,sign] of [['left',-1],['right',1]]) {
    const rows=raw[name];
    frames[name]={sign,toeN:smoothed(rows,'toeN',.6).map(Math.abs),rimN:smoothed(rows,'rimN',.6).map(Math.abs),
      toeY:smoothed(rows,'toeY',.4),rimY:smoothed(rows,'rimY',.4),lips:lipPlan(hash,length,sign>0?2:1)};
  }
  // Band limits per station (absolute lateral distance).
  for(const f of Object.values(frames)) {
    f.inner=new Float64Array(stations);f.outer=new Float64Array(stations);f.amp=new Float64Array(stations);
    for(let i=0;i<stations;i++) {
      const s=i*ds;
      f.inner[i]=Math.max(.30,f.toeN[i]-.62);
      f.outer[i]=Math.min(halfWidth-.25,f.rimN[i]+1.55);
      const rise=f.rimY[i]-f.toeY[i];
      f.amp[i]=smooth(.55,1.25,rise)*smooth(.6,2.6,s)*smooth(.6,2.6,length-s);
    }
  }
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let s=0;s<=length;s+=.25) for(const fr of [reach.frame(s),relaxed.frame(s)]) {
    for(const n of [-halfWidth,halfWidth]) {
      const x=fr.at[0]+n*fr.normal[0],z=fr.at[1]+n*fr.normal[1];
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
    }
  }
  const bounds={id:reach.id+'/relief',minX:minX-.8,maxX:maxX+.8,minZ:minZ-.8,maxZ:maxZ+.8};

  function bandAt(x,z,pad=0) {
    const c=relaxed.coordinates(x,z);
    if(!c)return null;
    const f=c.lateral<0 ? frames.left : frames.right;
    const q=clamp(c.s/ds,0,stations-1),i=Math.min(stations-2,Math.floor(q)),t=q-i;
    const inner=lerp(f.inner[i],f.inner[i+1],t),outer=lerp(f.outer[i],f.outer[i+1],t);
    const n=Math.abs(c.lateral);
    if(n<inner-pad || n>outer+pad)return null;
    if(Math.max(f.amp[i],f.amp[i+1])<=0)return null;
    return {s:c.s,lateral:c.lateral,n,f,i,t,inner,outer};
  }

  // -------- face-space rainwash and jointed block model (per side) --------
  const dv=.03,vMax=3.0,nv=Math.round(vMax/dv)+1,nsFace=stations;
  function faceModel(f) {
    const H=new Float32Array(nsFace*nv),S=new Float32Array(nsFace*nv);
    const cutSum=new Float64Array(nsFace);
    const lipTop=new Float32Array(nsFace);
    const side=f.sign>0?2:1;
    // Jittered sites of cohesive blocks: somewhat taller than wide.
    const cellS=.46,cellV=.58;
    const site=(a,b)=>[(a+.15+.7*hash(a,b,11+side))*cellS,(b+.15+.7*hash(a,b,13+side))*cellV];
    for(let i=0;i<nsFace;i++) {
      const s=i*ds,rise=f.rimY[i]-f.toeY[i];
      lipTop[i]=Math.max(.2,rise);
      for(let j=0;j<nv;j++) {
        const v=j*dv;
        // Two nearest block sites.
        const a0=Math.floor(s/cellS),b0=Math.floor(v/cellV);
        let d1=Infinity,d2=Infinity,best=null;
        for(let a=a0-1;a<=a0+1;a++)for(let b=b0-1;b<=b0+1;b++) {
          const [ps,pv]=site(a,b),d=Math.hypot(s-ps,(v-pv)*.82);
          if(d<d1){d2=d1;d1=d;best=[a,b];}else if(d<d2)d2=d;
        }
        const edge=d2-d1;
        const offset=(hash(best[0],best[1],17+side)-.42)*.10;
        const crack=hash(best[0],best[1],19+side);
        const k=i*nv+j;
        // Cohesive zones show larger, prouder blocks; friable zones crumble.
        const cohesive=smooth(.3,.75,noise1(hash,s/2.6,25+side));
        H[k]=opt.blocks*(.4+.9*cohesive)*(offset*smooth(0,.07,edge)-.035*(.4+crack)*Math.exp(-edge/.022))
          +.045*fbm1(hash,s/1.15,27+side)+.025*(noise2(hash,s*.9,v*.7,33+side)-.5)
          +.022*(noise2(hash,s*3.1,v*2.3,23+side)-.5)+.012*(noise2(hash,s*9.7,v*7.9,29+side)-.5);
        S[k]=(.65+.75*hash(best[0],best[1],31+side))*(1-.45*Math.exp(-edge/.03));
      }
    }
    // Rain on the face plus concentrated inflow over the crest. Water leaves
    // the rim where the lip has failed or the turf is lowest. Each failure
    // scar is an amphitheatre: it funnels the inflow toward its axis and
    // releases it to spread again on the lower face.
    const inflow=new Float32Array(nsFace);
    const gaps=f.lips.map(g=>({c:g.end+.5*g.gap+.25*g.gap*(hash(side,Math.round(g.end*10),43)-.5),w:.5*g.gap+.35}));
    for(let i=0;i<nsFace;i++) {
      const s=i*ds,lip=lipMask(f,s);
      let funnel=0;
      for(const g of gaps){const u=(s-g.c)/g.w;if(Math.abs(u)<3)funnel=Math.max(funnel,Math.exp(-u*u));}
      // An intact lip sheds part of the water from its nose clear of the wall.
      inflow[i]=.15+(1-lip.intact)*(.3+1.6*funnel*funnel);
      const top=lipTop[i];
      for(let j=0;j<nv;j++) {
        const v=j*dv;
        H[i*nv+j]-=.13*funnel*smooth(.15,1,v/top)*(1-smooth(top-.05,top+.2,v));
      }
    }
    // Runoff leaves the rim through irregularly spaced low points of the
    // turf. Each outlet carries its own catchment, so flutes differ in width,
    // depth and spacing; none repeats at a fixed pitch.
    for(let k=0,s=.3*hash(side,0,45);s<length;k++) {
      const q=(.9+5.5*hash(side,k,46)**2.2)*(1+.8*(1-lipMask(f,s).intact)),w=.08+.10*hash(side,k,47);
      const lo=Math.max(0,Math.floor((s-3*w)/ds)),hi=Math.min(nsFace-1,Math.ceil((s+3*w)/ds));
      for(let i=lo;i<=hi;i++)inflow[i]+=q*Math.exp(-(((i*ds-s)/w)**2));
      s+=.45+1.5*hash(side,k,48)**1.6;
    }
    const Q=new Float32Array(nsFace*nv),next=new Float32Array(nsFace);
    const iterations=48,K=.0021*opt.rills;
    for(let it=0;it<iterations;it++) {
      Q.fill(0);
      // Route from the top row downward through the three lower neighbours.
      for(let j=nv-1;j>=0;j--) {
        const v=j*dv;
        for(let i=0;i<nsFace;i++) {
          const top=lipTop[i];
          if(v>top)continue;
          const k=i*nv+j;
          Q[k]+=.02+(v+dv>top ? inflow[i] : 0);
        }
        if(j===0)break;
        next.fill(0);
        for(let i=0;i<nsFace;i++) {
          const k=i*nv+j,q=Q[k];
          if(!q)continue;
          let hmin=Infinity;
          for(let o=-1;o<=1;o++){const ii=clamp(i+o,0,nsFace-1);hmin=Math.min(hmin,H[ii*nv+j-1]);}
          let w0=0,w=[0,0,0];
          for(let o=-1;o<=1;o++){const ii=clamp(i+o,0,nsFace-1);w[o+1]=Math.exp(-(H[ii*nv+j-1]-hmin)/.010)*(o?1:1.25);w0+=w[o+1];}
          for(let o=-1;o<=1;o++)next[clamp(i+o,0,nsFace-1)]+=q*w[o+1]/w0;
        }
        for(let i=0;i<nsFace;i++)Q[i*nv+j-1]+=next[i];
      }
      // Cut by stream power on the steep face; nothing on the apron.
      for(let i=0;i<nsFace;i++) {
        const top=lipTop[i];
        for(let j=1;j<nv;j++) {
          const v=j*dv;
          if(v>top)break;
          const k=i*nv+j;
          const face=smooth(.10,.45,v)*(1-smooth(top-.25,top,v));
          const e=K*Math.max(0,Math.sqrt(Q[k])-1.8)*face/S[k];
          if(!e)continue;
          // The cut widens with the flow: a rounded channel, not a slit.
          const half=Math.min(8,1+Math.floor(Math.sqrt(Q[k])*1.1));
          for(let o=-half;o<=half;o++) {
            const ii=clamp(i+o,0,nsFace-1),kk=ii*nv+j,w=Math.cos(.5*Math.PI*o/(half+.5))**2;
            const cap=Math.max(0,1-Math.max(0,-H[kk])/.46)**2;
            H[kk]-=e*w*cap;cutSum[ii]+=e*w*cap*dv;
          }
        }
      }
      // Rounded interfluves: weak diffusion along the face.
      if(it%3===2) for(let i=1;i<nsFace-1;i++)for(let j=1;j<nv-1;j++) {
        const k=i*nv+j;
        const lap=(H[k-nv]+H[k+nv]-2*H[k])*.5+(H[k-1]+H[k+1]-2*H[k])*.5;
        H[k]+=.08*lap;
      }
    }
    // Sediment from the rills spreads as a fan on the apron below them.
    const fan=new Float32Array(nsFace),wFan=Math.round(.28/ds);
    for(let i=0;i<nsFace;i++) {
      let sum=0,mass=0;
      for(let q=-wFan;q<=wFan;q++){const j=clamp(i+q,0,nsFace-1),k=Math.exp(-((q*ds/.16)**2));sum+=k*cutSum[j];mass+=k;}
      fan[i]=sum/mass;
    }
    return {H,fan,lipTop};
  }

  // Intact lip weight and parameters at a station.
  function lipMask(f,s) {
    for(const g of f.lips) {
      if(s<g.start-.01 || s>g.end+g.gap+.01)continue;
      if(s<=g.end) {
        const a=smooth(0,g.taperA,s-g.start),b=smooth(0,g.taperB,g.end-s);
        // Broken lips: metre-scale swell, decimetre crumbs and bitten notches.
        const vary=Math.max(.15,.72+.45*noise1(hash,s/.9,57)+.30*(noise1(hash,s/.21,58)-.5)-.45*smooth(.72,.9,noise1(hash,s/.37,56)));
        // Open crack recess and the smoothed outward rotation of each block.
        let crack=0,block=0,tilt=0;
        for(const c of g.cracks) {
          crack=Math.max(crack,c.depth*Math.max(0,1-Math.abs(s-c.at)/c.w)**.6);
          if(s>c.at)block++;
        }
        tilt=g.tilts[Math.min(block,g.tilts.length-1)];
        for(const [k,c] of g.cracks.entries()) {
          const t=smooth(-c.w,c.w,s-c.at);
          if(Math.abs(s-c.at)<c.w)tilt=lerp(g.tilts[Math.min(k,23)],g.tilts[Math.min(k+1,23)],t);
        }
        return {intact:a*b,projection:g.projection*vary,thickness:g.thickness*(.85+.3*noise1(hash,s/1.3,59)),
          notch:g.notch*(.7+.6*noise1(hash,s/.7,61)),scar:0,crack,tilt};
      }
      const u=clamp((s-g.end)/g.gap,0,1);
      return {intact:0,projection:0,thickness:g.thickness,notch:g.notch*.5,scar:g.scar*Math.sin(Math.PI*u)**.7,failed:u};
    }
    return {intact:0,projection:0,thickness:.3,notch:.1,scar:0};
  }

  // Plan-form and face-direction variation.
  function planOffset(f,s) {
    const k=f.sign>0?3:5;
    return opt.plan*(.20*fbm1(hash,s/3.4,70+k)+.09*fbm1(hash,s/1.3,80+k));
  }
  function twist(f,s){return .5*fbm1(hash,s/4.1,90+(f.sign>0?1:0));}

  // ---------------- profile construction ----------------
  function prepare(heightAt,context={}) {
    const begin=performance.now();
    const trees=(context.trees??[]).filter(t=>t.x>=bounds.minX-2 && t.x<=bounds.maxX+2 && t.z>=bounds.minZ-2 && t.z<=bounds.maxZ+2);
    const sides=[frames.left,frames.right];
    const stems=trees.map(t=>({x:t.x,z:t.z,y:heightAt(t.x,t.z),r:.30*(t.scale??1)}));
    const profileStep=.1,profileStations=Math.ceil(length/profileStep)+1,across=96;
    for(const f of sides) {
      // Original heights along each band at coarse stations.
      f.base=new Float32Array(profileStations*(across+1));
      for(let i=0;i<profileStations;i++) {
        const s=Math.min(length,i*profileStep),fr=relaxed.frame(s);
        const q=clamp(s/ds,0,stations-1),k=Math.min(stations-2,Math.floor(q)),t=q-k;
        const inner=lerp(f.inner[k],f.inner[k+1],t),outer=lerp(f.outer[k],f.outer[k+1],t);
        for(let j=0;j<=across;j++) {
          const n=f.sign*lerp(inner,outer,j/across);
          f.base[i*(across+1)+j]=heightAt(fr.at[0]+n*fr.normal[0],fr.at[1]+n*fr.normal[1]);
        }
      }
      f.face=faceModel(f);
      f.lipBack=new Float32Array(stations).fill(NaN);f.lipNose=new Float32Array(stations).fill(NaN);f.lipY=new Float32Array(stations).fill(NaN);
      f.points=new Float32Array(stations*samples*2);
      f.open=new Float32Array(stations*samples);
    }
    const baseAt=(f,s,p)=>{
      const q=clamp(s/profileStep,0,profileStations-1),i=Math.min(profileStations-2,Math.floor(q)),t=q-i;
      const r=clamp(p,0,1)*across,j=Math.min(across-1,Math.floor(r)),u=r-j,w=across+1;
      const a=lerp(f.base[i*w+j],f.base[i*w+j+1],u),b=lerp(f.base[(i+1)*w+j],f.base[(i+1)*w+j+1],u);
      return lerp(a,b,t);
    };
    const faceH=(f,i,v)=>{
      const r=clamp(v/dv,0,nv-1),j=Math.min(nv-2,Math.floor(r)),u=r-j,H=f.face.H;
      return lerp(H[i*nv+j],H[i*nv+j+1],u);
    };
    let folded=0,maxProjection=0;
    const dense=[];
    for(const f of sides) for(let i=0;i<stations;i++) {
      const s=i*ds,amp=f.amp[i];
      const inner=f.inner[i],outer=f.outer[i];
      const toeN=f.toeN[i],rimN=Math.max(f.rimN[i],toeN+.25),toeY=f.toeY[i],rimY=Math.max(f.rimY[i],toeY+.2);
      const W=rimN-toeN,R=rimY-toeY;
      const p0=(toeN-inner)/(outer-inner),p1=(rimN-inner)/(outer-inner);
      const C=p=>[lerp(inner,outer,p),baseAt(f,s,p)];
      // Tree stems keep their own ground. The lip yields to the root-bound
      // crest near a stem; every displaced point fades by its 3D distance.
      const fr=relaxed.frame(s);
      const near=[];
      for(const t of stems) {
        const along=(t.x-fr.at[0])*fr.normal[1]-(t.z-fr.at[1])*fr.normal[0];
        if(Math.abs(along)<2.2)near.push(t);
      }
      const keepAt=(n,y)=>{
        let k=1;
        if(!near.length)return k;
        const x=fr.at[0]+f.sign*n*fr.normal[0],z=fr.at[1]+f.sign*n*fr.normal[1];
        for(const t of near)k=Math.min(k,smooth(.30,1.05,Math.hypot(x-t.x,y-t.y,z-t.z)-t.r));
        return k;
      };
      const crestKeep=(()=>{
        let k=1;
        const x=fr.at[0]+f.sign*rimN*fr.normal[0],z=fr.at[1]+f.sign*rimN*fr.normal[1];
        for(const t of near)k=Math.min(k,smooth(.55,1.45,Math.hypot(x-t.x,z-t.z)-t.r));
        return k;
      })();
      const a=amp;
      const lip=lipMask(f,s);
      // A lip needs an upright wall of standing height beneath it.
      const lipW=a*opt.lip*lip.intact*crestKeep*smooth(1.0,1.5,R);
      const T=lip.thickness,P=lip.projection*lipW,N=lip.notch*lipW,notchH=.16+.5*lip.notch;
      const k=opt.upright*(.78+.44*(noise1(hash,s/2.3,101+f.sign)-.5));
      const plan=planOffset(f,s)*a,turn=twist(f,s)*a;
      const scar=lip.scar*a*crestKeep;
      // Upright transform of the original wall: n' = n + shift(eta).
      const shift=eta=>a*k*W*(.5-eta)+plan+turn*(eta-.5)*R*.35;
      const pts=[];
      // 1. Floor pad beside the toe, recessed toward the toe.
      for(let j=0;j<=10;j++) {
        const p=p0*j/10,[n,y]=C(p);
        pts.push([n+shift(0)*smooth(0,1,j/10)*keepAt(n,y),y,0]);
      }
      const fanH=Math.min(.30,f.face.fan[i]*.9)*opt.talus*a;
      const blockH=opt.talus*a*(lip.failed!==undefined ? .30*Math.sin(Math.PI*clamp(lip.failed*1.1-.05,0,1))**.8*(.6+.4*noise1(hash,s/.5,121)) : 0);
      const apronH=Math.min(.55,.06*a+fanH+blockH);
      // 2. Wall from toe to the notch base, with face-space relief.
      const crestY=rimY-scar*.55;
      const wallTop=Math.max(.25,crestY-toeY-(T+notchH)*lipW-.08*scar);
      const steps=Math.max(6,Math.ceil(wallTop/.04));
      // The original wall, followed by height (first crossing from the toe).
      const wallN=[],wallY=[];
      for(let j=0;j<=48;j++){const [n,y]=C(lerp(p0,p1,j/48));wallN.push(n);wallY.push(y);}
      const nAt=y=>{
        if(y<=wallY[0])return wallN[0];
        for(let j=1;j<=48;j++)if(wallY[j]>=y){const u=(y-wallY[j-1])/Math.max(1e-6,wallY[j]-wallY[j-1]);return lerp(wallN[j-1],wallN[j],u);}
        return wallN[48]+(y-wallY[48])*.4;
      };
      for(let j=1;j<=steps;j++) {
        const v=wallTop*j/steps;
        const eta=v/R,n=nAt(toeY+v);
        // Flutes run out into the toe apron instead of ending on a line.
        const relief=faceH(f,i,v)*a*smooth(apronH-.10,apronH+.35,v);
        const scarCut=scar*smooth(.45,1,v/wallTop)**1.5;
        pts.push([n+(shift(eta)-relief+scarCut)*keepAt(n,toeY+v),toeY+v,1]);
      }
      // 3. Notch, lip underside, nose and top. Collapses to a rounded crest.
      const top=pts[pts.length-1];
      const cKeep=keepAt(rimN,rimY);
      const cN=rimN+(shift(1)+scar)*cKeep;      // upright crest line
      const baseN=Math.max(top[0],cN);
      const lipBase=crestY-T*lipW;
      // An open tension crack cuts the nose back between rotated blocks.
      const crack=(lip.crack??0)*lipW;
      const nose=Math.min(cN,baseN)-P*(1-crack);
      const sag=.04*lipW*(noise1(hash,s/.6,111)-.5);
      // Outward rotation about the back of the notch: the nose drops.
      const hinge=baseN+N*.85;
      const drop=q=>(lip.tilt??0)*lipW*Math.max(0,hinge-q[0]);
      // Ragged root-mat nose: centimetre crumbs at several scales along it.
      const crumbAt=k=>lipW*(.05*(noise1(hash,s/.23+k*1.7,113)-.5)+.035*(noise1(hash,s/.09+k*2.9,115)-.5));
      const crumb=crumbAt(0);
      if(lipW>.05){f.lipBack[i]=hinge;f.lipNose[i]=nose;f.lipY[i]=lipBase-(lip.tilt??0)*lipW*(hinge-nose)*.5;}
      // Sapped notch and a nearly flat underside with a crisp edge. The
      // nose is a recessed beard of root-bound crumbs under a turf fringe
      // that overhangs it by a few centimetres and catches the light.
      const fringe=lipW*(.025+.03*noise1(hash,s/.31,117));
      const lipPts=[
        [baseN+N*.5,lerp(top[1],lipBase,.5)],
        [baseN+N,lipBase-.04*lipW],
        [hinge,lipBase+.005],
        [lerp(hinge,nose,.5),lipBase+.015*lipW+sag],
        [nose+.045*lipW+crumb,lipBase+.02*lipW+sag],
        [nose+.02*lipW+crumbAt(1),lerp(lipBase,crestY,.4)],
        [nose+crumbAt(2)*.6,lerp(lipBase,crestY,.68)],
        [nose-fringe,lerp(lipBase,crestY,.80)],
        [nose-fringe*.8,lerp(lipBase,crestY,.94)],
        [nose+.02*lipW,crestY+.004*lipW]];
      for(const q of lipPts)pts.push([q[0],q[1]-drop(q),2]);
      const padStart=C(Math.min(.99,p1+.12/(outer-inner)));
      const padN=Math.min(nose+.12+.06*lipW,padStart[0]+(shift(1)+scar)*keepAt(padStart[0],padStart[1])-.03);
      pts.push([padN,crestY+.005-drop([padN]),2]);
      // 4. The slope above, easing back to the original surface.
      const startP=Math.min(.99,p1+.12/(outer-inner));
      for(let j=0;j<=14;j++) {
        const p=lerp(startP,1,j/14),[n,y]=C(p);
        const fade=1-smooth(0,1,j/14);
        const lift=(crestY-rimY)*(1-smooth(0,.6,j/14));
        pts.push([n+(shift(1)*fade+scar*(1-smooth(0,.45,j/14)))*keepAt(n,y),y+lift,3]);
      }
      // 5. Toe apron: talus from failures and fans from rills, at repose.
      if(apronH>.005) {
        const wallN=pts[11][0];
        const floorY=C(0)[1];
        const repose=Math.max(.62+.25*noise1(hash,s/.8,123),(toeY+apronH-floorY)/Math.max(.1,wallN-inner-.12));
        const lump=blockH>.03 ? blockH*(.7*(noise1(hash,s/.27,125)-.5)+.4*(noise1(hash,s/.11,126)-.5)) : 0;
        for(const q of pts) {
          if(q[2]>1)continue;
          const d=wallN-q[0];
          // Fallen blocks keep a rounded, lumpy crown before the slope.
          const crown=blockH*.25*Math.exp(-(((d-.25)/.18)**2))*(.5+noise1(hash,s/.19+Math.max(0,d)*3,127));
          const surface=toeY+apronH+lump+crown-d*repose;
          if(q[1]<surface)q[1]=lerp(q[1],surface,keepAt(q[0],q[1]));
        }
      }
      // Fold check and lip extent.
      if(lipW>.2 && P>0) {
        folded++;
        maxProjection=Math.max(maxProjection,baseN+N-nose);
      }
      // A drawn section must be a simple curve: an apron lifted over a
      // fluted toe or a band that starts behind a faded toe can make the
      // polyline cross itself, which emits flipped, interpenetrating
      // triangles. Cut every loop at its crossing (keeps the outer surface).
      untangle(pts);
      // Re-parameterise by weighted arc length. Bands near the edges keep
      // the host grid density so the welded border triangles stay regular.
      // The metric runs from lateral distance (an exact identity on the
      // original profile, so a fading relief never slides vertices) to
      // weighted arc length as the relief reaches full amplitude.
      const out=f.points,o=i*samples*2;
      const mix=smooth(.02,.5,a);
      if(mix<=0 || toeN<inner+.05) {
        for(let q=0;q<samples;q++){const [n,y]=C(q/(samples-1));out[o+2*q]=n;out[o+2*q+1]=y;}
      } else {
        const arc=[0];
        for(let j=1;j<pts.length;j++) {
          const d=Math.hypot(pts[j][0]-pts[j-1][0],pts[j][1]-pts[j-1][1]);
          const w=pts[j][2]===0||pts[j][2]===3 ? .55 : 1;
          arc.push(arc[j-1]+lerp(Math.abs(pts[j][0]-pts[j-1][0]),d*w,mix));
        }
        const total=arc[arc.length-1];
        let j=0;
        for(let q=0;q<samples;q++) {
          const target=total*q/(samples-1);
          while(j<arc.length-2 && arc[j+1]<target)j++;
          const u=arc[j+1]>arc[j] ? (target-arc[j])/(arc[j+1]-arc[j]) : 0;
          out[o+2*q]=lerp(pts[j][0],pts[j+1][0],u);
          out[o+2*q+1]=lerp(pts[j][1],pts[j+1][1],u);
        }
      }
      // Pin the first and last samples to the host band edges.
      out[o]=inner;out[o+1]=C(0)[1];
      out[o+2*samples-2]=outer;out[o+2*samples-1]=C(1)[1];
      if(i%2===0)dense.push([f,i]);
    }
    // Ambient openness through each drawn section (every second station).
    for(const [f,i] of dense) {
      const o=i*samples*2,poly=[];
      for(let q=0;q<samples;q+=4)poly.push([-f.points[o+2*q],f.points[o+2*q+1]]);
      const open=poly.map((_,k)=>sectionOpenness(poly,k));
      for(let q=0;q<samples;q++) {
        const r=q/4,k=Math.min(open.length-2,Math.floor(r));
        const v=lerp(open[k],open[k+1],r-k);
        f.open[i*samples+q]=v;
        if(i+1<stations)f.open[(i+1)*samples+q]=v;
      }
    }
    for(const f of sides) for(let i=1;i<stations-1;i+=2)
      for(let q=0;q<samples;q++)f.open[i*samples+q]=.5*(f.open[(i-1)*samples+q]+f.open[(i+1)*samples+q]);

    let last=null;
    function map(x,y,z) {
      last=null;
      const b=bandAt(x,z);
      if(!b)return null;
      const {f,i,t,inner,outer,n}=b;
      const p=(n-inner)/(outer-inner);
      const r=p*(samples-1),q=Math.min(samples-2,Math.floor(r)),u=r-q;
      const P=f.points,oa=i*samples*2,ob=(i+1)*samples*2;
      const at=(o,k)=>lerp(P[o+2*q+k],P[o+2*q+2+k],u);
      const nn=lerp(at(oa,0),at(ob,0),t),yy=lerp(at(oa,1),at(ob,1),t);
      // Keep the vertex's own micro relief at the welded band edges.
      const edge=1-smooth(0,.10,Math.min(n-inner,outer-n));
      const by=baseAt(f,b.s,p);
      const ny=yy+edge*(y-by);
      const fr=relaxed.frame(b.s),dn=f.sign*(nn-n);
      last={f,i,t,q,u};
      return [x+dn*fr.normal[0],ny,z+dn*fr.normal[1]];
    }
    map.openness=(x,z)=>{
      if(!last)return 1;
      const {f,i,t,q,u}=last,O=f.open;
      const at=o=>lerp(O[o+q],O[o+q+1],u);
      const v=lerp(at(i*samples),at((i+1)*samples),t);
      return .55+.45*Math.min(1,v*1.15);
    };
    map.stats={ms:performance.now()-begin,foldedStations:folded,maxProjection};
    map.section=(side,s)=>{
      const f=side==='left'?frames.left:frames.right,i=clamp(Math.round(s/ds),0,stations-1),o=i*samples*2,pts=[];
      for(let q=0;q<samples;q++)pts.push([f.points[o+2*q],f.points[o+2*q+1]]);
      return {s:i*ds,sign:f.sign,toeN:f.toeN[i],rimN:f.rimN[i],toeY:f.toeY[i],rimY:f.rimY[i],points:pts,lip:lipMask(f,i*ds)};
    };
    // Intact lip reaches clear of stems, for cameras and contact checks.
    map.lips=()=>sides.flatMap(f=>f.lips.map(g=>{
      let best=null;
      for(let s=Math.max(.5,g.start);s<=Math.min(length-.5,g.end);s+=ds) {
        const i=Math.round(s/ds),o=i*samples*2;
        let lo=Infinity,hi=-Infinity;
        for(let q=0;q<samples;q++){const n=f.points[o+2*q];if(f.points[o+2*q+1]>f.rimY[i]-.6){lo=Math.min(lo,n);hi=Math.max(hi,n);}}
        const reach=f.rimN[i]-lo;
        if(!best || reach>best.reach)best={s:i*ds,reach,nose:lo};
      }
      return best && {side:f.sign<0?'left':'right',start:g.start,end:g.end,...best};
    }).filter(Boolean));
    map.underside=(side,s)=>{
      const f=side==='left'?frames.left:frames.right,i=clamp(Math.round(s/ds),0,stations-1);
      if(!Number.isFinite(f.lipNose[i]))return null;
      return {backN:f.lipBack[i],noseN:f.lipNose[i],y:f.lipY[i],depth:f.lipBack[i]-f.lipNose[i]};
    };
    map.lipSpans=()=>sides.flatMap(f=>{
      const spans=[];let start=-1;
      for(let i=0;i<=stations;i++) {
        const on=i<stations && f.lipBack[i]-f.lipNose[i]>.12;
        if(on && start<0)start=i;
        if(!on && start>=0){if(i-start>3)spans.push({side:f.sign<0?'left':'right',start:start*ds,end:(i-1)*ds});start=-1;}
      }
      return spans;
    });
    chart.lastMap=map;
    map.face=side=>({...(side==='left'?frames.left:frames.right).face,ds,dv,nv,stations});
    return map;
  }
  const chart={id:reach.id+'/relief',kind:'bank-relief',bounds,projection:1,pitch:opt.pitch,length,reach,frame:relaxed.frame,coordinates:relaxed.coordinates,
    contains:(x,z,pad=0)=>!!bandAt(x,z,pad),prepare,lastMap:null};
  return chart;
}
