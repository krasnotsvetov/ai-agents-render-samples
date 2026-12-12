// A short eroded lake bank (t85b): wave-undercut cohesive soil with a broken,
// root-bound turf lip, built into the terrain triangles on a fitted lake shore.
//
// Document (opt-in, per water body):
//   water.bodies[i].shore.erodedBanks = [{at:[x,z], length?, height?, retreat?,
//     lip?, notch?, blocks?, deposit?, seed?, enabled?}]
// `at` is any point near the shoreline. The bank follows the fitted contour
// for `length` metres centred on it and grades back to the untouched shore over
// a further 1.4-2.6 m at each end. Omit the list (or set enabled:false) and
// the shore is byte-identical to a document without it.
//
// Profile, landward from the open water (all at full amplitude):
//   * the submerged bed keeps its basin; failed material settles as a low
//     apron of fines and a few clods of turf at the foot (`deposit`, `blocks`);
//   * the old gentle ramp between the waterline and the face is cut to a
//     wet bench a few centimetres under the water;
//   * the waves sap a recessed notch at the waterline (`notch`), so the soil
//     above it overhangs the wet toe;
//   * a steep cohesive face of a few decimetres (`height` above the water,
//     limited to 0.16 m of fill above the existing rim);
//   * a thin root-bound turf mat projects over the face (`lip`). Tension
//     cracks split it into blocks that rotate outward; gaps are failure scars
//     with the crest set back and the fallen block lying in the water below.
// As on the ravine (src/bankRelief.js) the existing refined vertices of a band
// are redistributed by arc length along each new section, so the face gets
// as many rows as the bed. Every point moves by (new - old) at its section
// parameter, which is an exact identity where the bank has faded out.
import {sdfAt} from '../lake.js';
import {fields, finite, seed32} from '../documentFields.js';
import {hasher, noise1, noise2, fbm1, untangle, sectionOpenness, relaxFrame} from '../bankRelief.js';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const lerp=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};

export const ERODED_BANK_DEFAULTS=Object.freeze({length:7,height:.5,retreat:.32,lip:1,notch:1,blocks:1,deposit:1});
const KEYS=['at','length','height','retreat','lip','notch','blocks','deposit','seed','enabled'];

export function validateErodedBanks(list,path) {
  if(!Array.isArray(list) || list.length>8)throw new TypeError(path+' must be an array of at most 8 banks');
  list.forEach((b,k)=>{
    const p=path+'['+k+']';
    fields(b,p,KEYS);
    if(!Array.isArray(b.at) || b.at.length!==2)throw new TypeError(p+'.at must be [x,z]');
    finite(b.at[0],p+'.at[0]');finite(b.at[1],p+'.at[1]');
    if('length' in b)finite(b.length,p+'.length',1.5,24);
    if('height' in b)finite(b.height,p+'.height',.12,1.2);
    if('retreat' in b)finite(b.retreat,p+'.retreat',0,1.2);
    for(const key of ['lip','notch','blocks','deposit'])if(key in b)finite(b[key],p+'.'+key,0,2);
    if('seed' in b)seed32(b.seed,p+'.seed');
    if('enabled' in b && typeof b.enabled!=='boolean')throw new TypeError(p+'.enabled must be a boolean');
  });
}

// The fitted contour (signed distance 0) through the requested point, as a
// polyline ordered so that the inland normal is (tz,-tx).
function traceShore(body,at,back,ahead) {
  const sd=(x,z)=>sdfAt(body,x,z);
  const grad=(x,z)=>{const e=.04;return [(sd(x+e,z)-sd(x-e,z))/(2*e),(sd(x,z+e)-sd(x,z-e))/(2*e)];};
  const project=(x,z)=>{
    for(let k=0;k<8;k++){
      const s=sd(x,z),[gx,gz]=grad(x,z),g2=gx*gx+gz*gz;
      if(g2<1e-8)break;
      x-=s*gx/g2;z-=s*gz/g2;
      if(Math.abs(s)<1e-4)break;
    }
    return [x,z];
  };
  const p0=project(at[0],at[1]);
  const step=.08;
  const walk=(dir,length)=>{
    const pts=[];let p=p0;
    for(let d=step;d<=length+1e-9;d+=step){
      const [gx,gz]=grad(p[0],p[1]),g=Math.hypot(gx,gz)||1;
      const nx=-gx/g,nz=-gz/g;            // inland
      p=project(p[0]-nz*dir*step,p[1]+nx*dir*step);
      pts.push(p);
    }
    return pts;
  };
  return {start:[...walk(-1,back).reverse(),p0,...walk(1,ahead)],center:p0};
}

function polylineReach(points,halfWidth,id) {
  const arc=[0];
  for(let i=1;i<points.length;i++)arc.push(arc[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
  const length=arc.at(-1);
  function frame(s) {
    s=clamp(s,0,length);
    let i=0;
    while(i<arc.length-2 && arc[i+1]<s)i++;
    const a=points[i],b=points[i+1],t=(s-arc[i])/Math.max(1e-9,arc[i+1]-arc[i]);
    const tx=b[0]-a[0],tz=b[1]-a[1],l=Math.hypot(tx,tz)||1;
    return {at:[lerp(a[0],b[0],t),lerp(a[1],b[1],t)],tangent:[tx/l,tz/l],normal:[tz/l,-tx/l]};
  }
  return {id,length,halfWidth,frame};
}

// Intact lip segments and failure gaps along the short bank.
function lipPlan(hash,length) {
  const segments=[];
  let s=.35+.6*hash(1,1,91),n=0;
  while(s<length+2) {
    const intact=1.1+2.3*hash(1,n,92);
    const gap=.35+.75*hash(1,n,93)**1.3;
    const cracks=[];
    for(let c=s+.28+.3*hash(1,n,141),k=0;c<s+intact-.22;k++){
      cracks.push({at:c,w:.035+.04*hash(1,n*31+k,142),depth:.3+.6*hash(1,n*31+k,143)});
      c+=.26+.42*hash(1,n*31+k,144);
    }
    segments.push({start:s,end:s+intact,gap,cracks,
      projection:.07+.12*hash(1,n,94),thickness:.075+.075*hash(1,n,95),notch:.025+.05*hash(1,n,96),
      taperA:.15+.45*hash(1,n,97)**2,taperB:.15+.45*hash(1,n,98)**2,scar:.10+.16*hash(1,n,99),
      tilts:Array.from({length:24},(_,k)=>.22*hash(1,n*29+k,145)**1.5)});
    s+=intact+gap;n++;
  }
  return segments;
}

export function createErodedBankChart(body,spec,{id,seed=1}={}) {
  const opt={...ERODED_BANK_DEFAULTS,...spec};
  const hash=hasher((spec.seed??seed)*7919+457);
  const level=body.level;
  const core=opt.length;
  // Irregular ends: the two grades differ in length.
  const fadeA=1.4+1.2*hash(3,1,11),fadeB=1.4+1.2*hash(3,2,11),margin=.7;
  const {start:shoreLine}=traceShore(body,spec.at,margin+fadeA+core/2,margin+fadeB+core/2);
  const halfWidth=2.1,inner=-.85,outer=1.65;
  const reach=polylineReach(shoreLine,halfWidth,id);
  const length=reach.length;
  const ds=.03,stations=Math.ceil(length/ds)+1,samples=176;
  const relaxed=relaxFrame(reach,ds,stations,.7);
  const lips=lipPlan(hash,length);
  // Interrupted exposure: one or two old slumps inside the reach have graded
  // back to a low, re-vegetated slope, so the bank shows as separate scarps.
  const windows=[];
  {
    const count=core>4.5 ? 1+Math.round(hash(4,0,1)) : 0;
    for(let k=0;k<count;k++)windows.push({c:margin+fadeA+core*(count===1 ? .38+.24*hash(4,k,2) : (k+.25+.5*hash(4,k,2))/count),
      half:.45+.4*hash(4,k,3),depth:.72+.2*hash(4,k,4)});
  }
  const ampAt=s=>{
    let a=smooth(margin,margin+fadeA,s)*smooth(length-margin,length-margin-fadeB,s);
    for(const w of windows)a*=1-w.depth*smooth(w.half+.55,w.half*.35,Math.abs(s-w.c));
    return a;
  };
  const amp=new Float64Array(stations),ampNear=new Float64Array(stations);
  for(let i=0;i<stations;i++)amp[i]=ampAt(i*ds);
  // Refinement reach: amplitude anywhere within 0.6 m along the bank.
  {
    const k=Math.round(.6/ds);
    for(let i=0;i<stations;i++){let m=0;for(let j=Math.max(0,i-k);j<=Math.min(stations-1,i+k);j++)m=Math.max(m,amp[j]);ampNear[i]=m;}
  }
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let s=0;s<=length;s+=.1){
    const f=relaxed.frame(s);
    for(const n of [inner-.3,outer+.3]){
      const x=f.at[0]+n*f.normal[0],z=f.at[1]+n*f.normal[1];
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
    }
  }
  const bounds={id:id+'/relief',minX:minX-.5,maxX:maxX+.5,minZ:minZ-.5,maxZ:maxZ+.5};

  function bandAt(x,z,pad=0) {
    if(x<bounds.minX-pad || x>bounds.maxX+pad || z<bounds.minZ-pad || z>bounds.maxZ+pad)return null;
    const c=relaxed.coordinates(x,z);
    if(!c)return null;
    const n=c.lateral;
    if(n<inner-pad || n>outer+pad)return null;
    const q=clamp(c.s/ds,0,stations-1),i=Math.min(stations-2,Math.floor(q)),t=q-i;
    if(Math.max(amp[i],amp[i+1])<=.03 && (pad<=0 || ampNear[i]<=.03))return null;
    return {s:c.s,n,i,t,amp:lerp(amp[i],amp[i+1],t)};
  }

  function lipMask(s) {
    for(const g of lips) {
      if(s<g.start-.01 || s>g.end+g.gap+.01)continue;
      if(s<=g.end) {
        const a=smooth(0,g.taperA,s-g.start),b=smooth(0,g.taperB,g.end-s);
        const vary=Math.max(.2,.74+.42*noise1(hash,s/.7,57)+.28*(noise1(hash,s/.17,58)-.5)-.4*smooth(.72,.9,noise1(hash,s/.31,56)));
        let crack=0,block=0;
        for(const c of g.cracks){crack=Math.max(crack,c.depth*Math.max(0,1-Math.abs(s-c.at)/c.w)**.6);if(s>c.at)block++;}
        let tilt=g.tilts[Math.min(block,23)];
        for(const [k,c] of g.cracks.entries())
          if(Math.abs(s-c.at)<c.w)tilt=lerp(g.tilts[Math.min(k,23)],g.tilts[Math.min(k+1,23)],smooth(-c.w,c.w,s-c.at));
        return {intact:a*b,projection:g.projection*vary,thickness:g.thickness*(.85+.3*noise1(hash,s/1.1,59)),
          notch:g.notch*(.7+.6*noise1(hash,s/.6,61)),scar:0,crack,tilt};
      }
      const u=clamp((s-g.end)/g.gap,0,1);
      return {intact:0,projection:0,thickness:g.thickness,notch:g.notch*.5,scar:g.scar*Math.sin(Math.PI*u)**.7,failed:u,tilt:0,crack:0};
    }
    return {intact:0,projection:0,thickness:.1,notch:.04,scar:0,tilt:0,crack:0};
  }

  // Clods of failed turf at the foot: one or two below each gap, a few
  // smaller crumbs along intact reaches. Elliptic, flattened, partly awash.
  const clods=[];
  for(const [k,g] of lips.entries()) {
    const centre=g.end+.5*g.gap;
    const count=1+Math.round(1.2*hash(5,k,1));
    for(let c=0;c<count;c++)clods.push({s:centre+(hash(5,k,2+c)-.5)*.8*g.gap,off:.10+.30*hash(5,k,4+c),
      ra:.08+.09*hash(5,k,6+c),rn:.06+.07*hash(5,k,8+c),h:.045+.055*hash(5,k,10+c),turn:hash(5,k,12+c)-.5,
      tilt:(hash(5,k,14+c)-.5)*.5,tiltDir:hash(5,k,16+c)*6.283});
    for(let c=0;c<3;c++)if(hash(6,k,c)<.45)clods.push({s:g.start+(g.end-g.start)*hash(6,k,3+c),off:.05+.22*hash(6,k,6+c),
      ra:.04+.05*hash(6,k,9+c),rn:.035+.035*hash(6,k,12+c),h:.025+.035*hash(6,k,15+c),turn:hash(6,k,18+c)-.5,
      tilt:(hash(6,k,20+c)-.5)*.6,tiltDir:hash(6,k,22+c)*6.283});
  }

  // Station parameters exported for materials, dressing and inspection.
  const face={nF:new Float32Array(stations).fill(NaN),yTop:new Float32Array(stations).fill(NaN),
    nW:new Float32Array(stations).fill(NaN),lipBack:new Float32Array(stations).fill(NaN),
    lipNose:new Float32Array(stations).fill(NaN),lipY:new Float32Array(stations).fill(NaN),
    notchDepth:new Float32Array(stations)};
  const points=new Float32Array(stations*samples*2),base=new Float32Array(stations*samples*2),open=new Float32Array(stations*samples).fill(1);

  function prepare(heightAt) {
    const begin=performance.now();
    const profileStep=.06,profileStations=Math.ceil(length/profileStep)+1,across=140;
    const grid=new Float32Array(profileStations*(across+1));
    for(let i=0;i<profileStations;i++) {
      const fr=relaxed.frame(Math.min(length,i*profileStep));
      for(let j=0;j<=across;j++) {
        const n=lerp(inner,outer,j/across);
        grid[i*(across+1)+j]=heightAt(fr.at[0]+n*fr.normal[0],fr.at[1]+n*fr.normal[1]);
      }
    }
    const baseAt=(s,n)=>{
      const q=clamp(s/profileStep,0,profileStations-1),i=Math.min(profileStations-2,Math.floor(q)),t=q-i;
      const r=clamp((n-inner)/(outer-inner),0,1)*across,j=Math.min(across-1,Math.floor(r)),u=r-j,w=across+1;
      return lerp(lerp(grid[i*w+j],grid[i*w+j+1],u),lerp(grid[(i+1)*w+j],grid[(i+1)*w+j+1],u),t);
    };
    let built=0,maxProjection=0,maxNotch=0,maxFace=0;
    for(let i=0;i<stations;i++) {
      const s=i*ds,a=amp[i];
      const C=n=>baseAt(s,n);
      const o=i*samples*2;
      for(let q=0;q<samples;q++){const n=lerp(inner,outer,q/(samples-1));base[o+2*q]=n;base[o+2*q+1]=C(n);}
      const identity=()=>points.set(base.subarray(o,o+2*samples),o);
      if(a<=0){identity();continue;}
      // Waterline (first crossing from the water side) and existing crest.
      let nW=NaN;
      for(let n=inner;n<outer-.6;n+=.01)if(C(n)>=level && C(n+.12)>=level){nW=n;break;}
      if(!Number.isFinite(nW)){identity();continue;}
      let nC=nW,yC=C(nW);
      for(let n=nW;n<=Math.min(outer-.75,nW+2.1);n+=.02)if(C(n)>yC){yC=C(n);nC=n;}
      const rim=yC-level;
      // A bank needs a few decimetres of ground above the water.
      const w=a*smooth(.10,.22,rim);
      if(w<=.001){identity();continue;}
      const lip=lipMask(s);
      const H=opt.height*(.66+.62*noise1(hash,s/1.9,201));
      const yTop=yC+clamp(level+H-yC,0,.18)*w;
      const retreat=opt.retreat*(.45+.75*noise1(hash,s/1.6,203)+.4*(noise1(hash,s/.55,204)-.5));
      const scar=(lip.scar??0)*w;
      let nF=clamp(nW+retreat*w+scar,nW-.05,Math.max(nW,nC-.32));
      nF+=.06*fbm1(hash,s/.8,205)*w;
      // Intact turf top: nearly level behind the face, joining the old rim.
      const topAt=n=>{
        const old=C(n);
        if(n<=nC)return lerp(old,Math.max(old,yTop-.11*(nC-n)),w);
        return old+(yTop-yC)*(1-smooth(nC,nC+1.0,n));
      };
      const yF=topAt(nF)-.55*scar;
      const faceH=yF-level;
      if(faceH<.08){identity();continue;}
      const tb=(.025+.04*noise1(hash,s/1.3,207))*w;                 // water depth over the wet bench
      const bedAt=n=>{
        const old=C(n),target=level-tb-.18*Math.max(0,nF-n);
        const reachIn=smooth(inner+.05,inner+.65,n);
        let y=old>target ? lerp(old,target,w*reachIn) :
          old+w*reachIn*.6*opt.deposit*(target-old)*(1-smooth(.35,1.25,nF-n));
        // Settled clods of turf and soil, rounded, partly awash.
        for(const c of clods) {
          const du=(s-c.s),dn=(n-(nF-c.off));
          const cu=du*Math.cos(c.turn)+dn*Math.sin(c.turn),cn=-du*Math.sin(c.turn)+dn*Math.cos(c.turn);
          // A torn block: steep sides, a tilted, lumpy top.
          const r=(Math.abs(cu/c.ra)**3.2+Math.abs(cn/c.rn)**3.2);
          if(r<1){
            const lean=1+c.tilt*(Math.cos(c.tiltDir)*cu/c.ra+Math.sin(c.tiltDir)*cn/c.rn);
            y=Math.max(y,target+c.h*opt.blocks*w*Math.min(1,(1-r)*3.5)*lean*(.82+.3*noise2(hash,s*14,n*14,211)));
          }
        }
        return y+.008*w*(noise2(hash,s*6.1,n*6.1,213)-.5);
      };
      const pts=[];
      // 1. Bed, deposition and the wet bench up to the toe.
      const bedSteps=Math.max(4,Math.ceil((nF-inner)/.04));
      for(let j=0;j<=bedSteps;j++){const n=lerp(inner,nF,j/bedSteps);pts.push([n,j===bedSteps?Math.min(bedAt(n),level-tb):bedAt(n),0]);}
      // 2. Wave-cut notch at the waterline (recessed wet toe).
      const intact=lip.intact??0;
      const Nd=w*opt.notch*(.035+.075*noise1(hash,s/.9,215))*(.45+.55*intact)*smooth(.12,.25,faceH);
      const top0=Math.min(level+.13,level+.55*faceH);
      if(Nd>.004) {
        const yb=level-tb;
        for(const [u,v] of [[.30,.12],[.72,.38],[1,.62],[.82,.84],[.36,.97]])
          pts.push([nF+u*Nd,lerp(yb,top0,v),1]);
      }
      // 3. The cohesive face from the notch to the turf, battered slightly.
      const lipW=w*opt.lip*intact*smooth(.16,.30,faceH);
      const T=lip.thickness,P=lip.projection*lipW,N=lip.notch*lipW;
      const wallTop=Math.max(top0+.03,yF-T*lipW-.6*N);
      const lean=lerp(.16,.75,smooth(0,.12,scar));                // a failure scar is a slope, not a wall
      const steps=Math.max(3,Math.ceil((wallTop-top0)/.022));
      for(let j=0;j<=steps;j++) {
        const y=lerp(top0,wallTop,j/steps),v=y-level;
        const relief=w*opt.blocks*(.022*(noise2(hash,s*4.3,v*3.1,221)-.5)+.012*(noise2(hash,s*11,v*9,223)-.5)
          +.03*(noise1(hash,s/.45,225)-.5)*smooth(.25,.7,noise1(hash,s/1.7,227)));
        pts.push([nF+(y-top0)*lean+relief,y,1]);
      }
      // 4. Sapped notch under the mat, flat underside, ragged nose, turf top.
      const last=pts.at(-1);
      const baseN=last[0];
      const lipBase=yF-T*lipW;
      const crack=(lip.crack??0)*lipW;
      const nose=baseN-P*(1-crack);
      const hinge=baseN+N*.85;
      const drop=q=>(lip.tilt??0)*lipW*Math.max(0,hinge-q);
      const crumb=k=>lipW*(.03*(noise1(hash,s/.17+k*1.7,231)-.5)+.02*(noise1(hash,s/.07+k*2.9,233)-.5));
      const fringe=lipW*(.018+.022*noise1(hash,s/.27,235));
      const sag=.02*lipW*(noise1(hash,s/.5,237)-.5);
      const lipPts=[
        [baseN+N*.5,lerp(last[1],lipBase,.5)],
        [baseN+N,lipBase-.03*lipW],
        [hinge,lipBase+.004],
        [lerp(hinge,nose,.5),lipBase+.012*lipW+sag],
        [nose+.03*lipW+crumb(0),lipBase+.016*lipW+sag],
        [nose+.014*lipW+crumb(1),lerp(lipBase,yF,.4)],
        [nose+crumb(2)*.6,lerp(lipBase,yF,.68)],
        [nose-fringe,lerp(lipBase,yF,.82)],
        [nose-fringe*.8,lerp(lipBase,yF,.95)],
        [nose+.015*lipW,yF+.003*lipW]];
      for(const q of lipPts)pts.push([q[0],q[1]-drop(q[0]),2]);
      if(lipW>.05){face.lipBack[i]=hinge;face.lipNose[i]=nose;face.lipY[i]=lipBase-(lip.tilt??0)*lipW*(hinge-nose)*.5;}
      // 5. Turf top back to the untouched ground.
      const topStart=Math.max(nose+.10,baseN+.06);
      const topSteps=Math.max(6,Math.ceil((outer-topStart)/.05));
      for(let j=0;j<=topSteps;j++) {
        const n=lerp(topStart,outer,j/topSteps);
        const settle=smooth(topStart+.3,topStart,n);                  // the rotated block's back joins the crest
        pts.push([n,lerp(topAt(n),yF,settle*.6)-drop(n)*settle,3]);
      }
      untangle(pts);
      // Arc-length redistribution with more rows on the face.
      const mix=smooth(.02,.5,w);
      const arc=[0];
      for(let j=1;j<pts.length;j++){
        const d=Math.hypot(pts[j][0]-pts[j-1][0],pts[j][1]-pts[j-1][1]),k=pts[j][2]===0||pts[j][2]===3?.5:1;
        arc.push(arc[j-1]+lerp(Math.abs(pts[j][0]-pts[j-1][0]),d*k,mix));
      }
      const total=arc.at(-1);
      let j=0;
      for(let q=0;q<samples;q++) {
        const target=total*q/(samples-1);
        while(j<arc.length-2 && arc[j+1]<target)j++;
        const u=arc[j+1]>arc[j]?(target-arc[j])/(arc[j+1]-arc[j]):0;
        points[o+2*q]=lerp(pts[j][0],pts[j+1][0],u);
        points[o+2*q+1]=lerp(pts[j][1],pts[j+1][1],u);
      }
      points[o]=inner;points[o+1]=base[o+1];
      points[o+2*samples-2]=outer;points[o+2*samples-1]=base[o+2*samples-1];
      face.nF[i]=nF;face.yTop[i]=yF;face.nW[i]=nW;face.notchDepth[i]=Nd;
      built++;maxProjection=Math.max(maxProjection,P);maxNotch=Math.max(maxNotch,Nd);maxFace=Math.max(maxFace,faceH);
      // Cosine-weighted openness of the drawn section (every second station).
      if(i%2===0) {
        const poly=[];
        for(let q=0;q<samples;q+=4)poly.push([points[o+2*q],points[o+2*q+1]]);
        const op=poly.map((_,k)=>sectionOpenness(poly,k));
        for(let q=0;q<samples;q++){const r=q/4,k=Math.min(op.length-2,Math.floor(r));open[i*samples+q]=lerp(op[k],op[k+1],r-k);}
      }
    }
    for(let i=1;i<stations-1;i+=2)for(let q=0;q<samples;q++)open[i*samples+q]=.5*(open[(i-1)*samples+q]+open[(i+1)*samples+q]);
    if((stations-1)%2===1)for(let q=0;q<samples;q++)open[(stations-1)*samples+q]=open[(stations-2)*samples+q];

    let last=null;
    function map(x,y,z) {
      last=null;
      const b=bandAt(x,z);
      if(!b)return null;
      const {i,t,n}=b;
      const r=(n-inner)/(outer-inner)*(samples-1),q=Math.min(samples-2,Math.floor(r)),u=r-q;
      const at=(A,o,k)=>lerp(A[o+2*q+k],A[o+2*q+2+k],u);
      const oa=i*samples*2,ob=(i+1)*samples*2;
      const dn=lerp(at(points,oa,0)-at(base,oa,0),at(points,ob,0)-at(base,ob,0),t);
      const dy=lerp(at(points,oa,1)-at(base,oa,1),at(points,ob,1)-at(base,ob,1),t);
      if(dn===0 && dy===0)return null;
      last={i,t,q,u};
      const fr=relaxed.frame(b.s);
      return [x+dn*fr.normal[0],y+dy,z+dn*fr.normal[1]];
    }
    map.openness=()=>{
      if(!last)return 1;
      const {i,t,q,u}=last,at=o=>lerp(open[o+q],open[o+q+1],u);
      return .55+.45*Math.min(1,lerp(at(i*samples),at((i+1)*samples),t)*1.15);
    };
    map.stats={ms:performance.now()-begin,stations:built,maxProjection,maxNotch,maxFace};
    map.section=(side,s)=>{
      const i=clamp(Math.round(s/ds),0,stations-1),o=i*samples*2,pts=[],old=[];
      for(let q=0;q<samples;q++){pts.push([points[o+2*q],points[o+2*q+1]]);old.push([base[o+2*q],base[o+2*q+1]]);}
      return {s:i*ds,amp:amp[i],nF:face.nF[i],nW:face.nW[i],yTop:face.yTop[i],notch:face.notchDepth[i],points:pts,base:old,lip:lipMask(i*ds)};
    };
    map.underside=(side,s)=>{
      const i=clamp(Math.round(s/ds),0,stations-1);
      if(!Number.isFinite(face.lipNose[i]))return null;
      return {backN:face.lipBack[i],noseN:face.lipNose[i],y:face.lipY[i],depth:face.lipBack[i]-face.lipNose[i]};
    };
    map.lipSpans=()=>{
      const spans=[];let startI=-1;
      for(let i=0;i<=stations;i++) {
        const on=i<stations && face.lipBack[i]-face.lipNose[i]>.06;
        if(on && startI<0)startI=i;
        if(!on && startI>=0){if(i-startI>3)spans.push({side:'right',start:startI*ds,end:(i-1)*ds});startI=-1;}
      }
      return spans;
    };
    map.lips=()=>map.lipSpans().map(sp=>{
      let best=null;
      for(let s=sp.start;s<=sp.end;s+=ds){const u=map.underside('right',s);if(u && (!best || u.depth>best.reach))best={s,reach:u.depth,nose:u.noseN};}
      return {...sp,...best};
    });
    chart.lastMap=map;
    return map;
  }

  // Material weights by plan position only (independent of the prepared
  // profile, so the terrain heights sampled by prepare stay consistent).
  function materialAt(x,z) {
    const b=bandAt(x,z);
    if(!b || b.amp<=0)return null;
    return {weight:b.amp*smooth(inner,inner+.5,b.n)*smooth(outer,outer-.6,b.n),n:b.n,s:b.s,
      top:Number.isFinite(face.yTop[b.i]) ? face.yTop[b.i] : null,
      failure:(()=>{const l=lipMask(b.s);return l.failed===undefined ? 0 : Math.sin(Math.PI*l.failed)**.7;})(),
      face:Number.isFinite(face.nF[b.i]) ? b.n-face.nF[b.i] : null};
  }
  const worldAt=(s,n)=>{const f=relaxed.frame(s);return [f.at[0]+n*f.normal[0],f.at[1]+n*f.normal[1]];};
  const chart={id:id+'/relief',kind:'shore-bank',worldAt,bounds,projection:1,pitch:.058,windows,length,reach,level,
    frame:relaxed.frame,coordinates:relaxed.coordinates,
    contains:(x,z,pad=0)=>!!bandAt(x,z,pad),inBank:(x,z,pad=0)=>{const b=bandAt(x,z,pad);return !!b && b.amp>0;},
    prepare,materialAt,lastMap:null,spec:opt,face};
  return chart;
}
