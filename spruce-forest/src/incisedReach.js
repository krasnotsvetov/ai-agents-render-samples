// One high-discharge episode in an existing graded valley. The wet bed,
// banks and transported sediment share a fixed, local finite-volume grid.
// Heights are metres, plan areas are m², and the ledger contains m³ solid.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const lerp=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,x) {
  const t=clamp((x-a)/(b-a),0,1);
  return t*t*(3-2*t);
}
function heterogeneity(x,seed) {
  function hash(k) {
    let v=Math.imul(k|0,1597334677)^Math.imul(seed|0,3812015801);
    v=Math.imul(v^(v>>>15),2246822519);
    return ((v^(v>>>13))>>>0)/4294967296;
  }
  const i=Math.floor(x);
  return lerp(hash(i),hash(i+1),smooth(0,1,x-i));
}

export function simulateIncisedReach({length,halfWidth,seed=1,forcing=1,cohesion=1,
  pitch=.12,downstreamSign=1,height,geometry=()=>({}),record=false}) {
  if(!(length>0 && halfWidth>0) || typeof height!=='function')throw Error('Incision requires a finite valley survey');
  const begin=performance.now(),solid=.64;
  const n=Math.max(9,Math.ceil(length/Math.max(.06,pitch))+1);
  const m=2*Math.max(5,Math.ceil(halfWidth/Math.max(.06,pitch)))+1;
  const ds=length/(n-1),dn=2*halfWidth/(m-1),count=n*m,steps=64,duration=15*3600;
  const field=()=>new Float64Array(count);
  const original=field(),z=field(),cut=field(),loose=field(),area=field(),rill=field();
  const texture=field(),radius=field(),talusWeight=field();
  const center=new Float64Array(n),kin=new Float64Array(n),edge=new Float64Array(n);
  const bend=new Float64Array(n),threshold=new Float64Array(n),width=new Float64Array(n);
  const exportedAt=new Float64Array(n),released=new Float64Array(n),failed=new Float64Array(n);
  const rain=field(),bed=new Float64Array(n),drive=new Float64Array(n);
  let stripped=0,slipped=0,remobilized=0,exported=0,bedTravel=0;
  function mixField(a,s,r) {
    const x=clamp(s/ds,0,n-1),y=clamp((r+halfWidth)/dn,0,m-1);
    const i=Math.min(n-2,Math.floor(x)),j=Math.min(m-2,Math.floor(y)),k=i*m+j;
    return lerp(lerp(a[k],a[k+1],y-j),lerp(a[k+m],a[k+m+1],y-j),x-i);
  }
  for(let i=0;i<n;i++){
    const s=i*ds,g=geometry(s)||{},k=i*m;
    bend[i]=clamp(-(g.curvature||0),-.55,.55);
    // Ends connect to the undisplaced upstream and downstream surveyed bed.
    edge[i]=smooth(0,Math.min(.18*length,4.0),s)*smooth(0,Math.min(.20*length,5.4),length-s);
    let minimum=Infinity;
    for(let j=0;j<m;j++){
      const r=j*dn-halfWidth;
      original[k+j]=z[k+j]=height(s,r);
      if(Math.abs(r)<1.15)minimum=Math.min(minimum,z[k+j]);
      // Positive lateral is section().normal (right of increasing station).
      area[k+j]=ds*dn*(i===0||i===n-1?.5:1)*(j===0||j===m-1?.5:1)*clamp(1+bend[i]*r,.24,2.4);
    }
    let mass=0,moment=0;
    for(let j=0;j<m;j++){
      const r=j*dn-halfWidth;
      if(Math.abs(r)>1.15)continue;
      const weight=Math.exp(-(z[k+j]-minimum)/.09)*(1-smooth(.70,1.15,Math.abs(r)));
      mass+=weight;moment+=weight*r;
    }
    center[i]=mass?moment/mass:0;
    kin[i]=.5+.5*heterogeneity(s/6.1,seed+57);
    threshold[i]=lerp(2.4,4.7,heterogeneity(s/3.6,seed+211))*cohesion;
  }
  // The flow core follows the surveyed low bed. Its turning radius includes
  // a station-width memory of the upstream approach; no surveyed bend is
  // allowed to shift the thalweg an entire channel width in one section.
  const cent=Float64Array.from(center);
  for(let i=0;i<n;i++) {
    let sum=0,mass=0;
    for(let q=-Math.ceil(1/ds);q<=Math.ceil(1/ds);q++) {
      const w=Math.max(0,1-Math.abs(q*ds)),j=clamp(i+q,0,n-1);
      sum+=w*cent[j];mass+=w;
    }
    const ahead=clamp(i-downstreamSign*Math.round(1.3/ds),0,n-1);
    center[i]=sum/mass+clamp(2.2*(.55*bend[i]+.45*bend[ahead]),-.43,.43);
    width[i]=clamp(halfWidth*.246,.55,1.30)*(.92+.20*kin[i])*(1+.14*Math.min(1,Math.abs(bend[i])*5));
    const s=i*ds;
    for(let j=0;j<m;j++) {
      const r=j*dn-halfWidth,k=i*m+j,side=r-center[i]>0?1:-1;
      radius[k]=Math.abs(r-center[i]);
      // Contacts of cohesive and friable glacial beds can cut obliquely
      // across the face. The field represents soil, never displacement.
      const relief=original[k]-mixField(original,s,center[i]);
      texture[k]=.62*heterogeneity((s+side*relief*.65)/2.4,seed+side*119)+
        .38*heterogeneity((s+side*relief*.90)/.78,seed+side*59);
    }
  }

  function sample(s,r) {
    const pristine={delta:0,cut:0,deposit:0,slope:0,exposure:0,disturbance:0,moisture:0,material:'intact'};
    if(s<=0 || s>=length || Math.abs(r)>=halfWidth || forcing<=0)return pristine;
    const c=mixField(cut,s,r),d=mixField(loose,s,r),delta=d-c;
    const w=smooth(.008,.20,Math.max(c,d)),axis=s/ds,i=Math.min(n-2,Math.floor(axis));
    const lateral=Math.abs(r-lerp(center[i],center[i+1],axis-i));
    const core=lerp(width[i],width[i+1],axis-i);
    const slope=Math.abs(mixField(z,s,r+.5*dn)-mixField(z,s,r-.5*dn))/dn;
    const exposure=w*smooth(.28,1.2,slope)*(1-smooth(.012,.14,d));
    const wet=w*(1-smooth(.25,1.65,lateral/core));
    const material=w===0?'intact':slope>1.0 && d<.12?'wall':
      lateral/core<.32 && slope<.62?'groove':
      lateral/core<2.1 && (slope<1.10 || d>.045)?'toe':'rim';
    return {delta,cut:c,deposit:d,slope,exposure,disturbance:w,moisture:wet*.42,material};
  }

  function section(s) {
    const v=clamp(s/ds,0,n-1),i=Math.min(n-2,Math.floor(v)),offset=lerp(center[i],center[i+1],v-i);
    const bedY=mixField(z,s,offset),side=sign=>{
      let maxSlope=0,toeN=offset,rimN=offset,steep=false;
      for(let d=dn;d<=halfWidth+Math.abs(offset);d+=dn*.5) {
        const r=offset+sign*d;
        if(Math.abs(r)>=halfWidth)break;
        const slope=sign*(mixField(z,s,r+.5*dn)-mixField(z,s,r-.5*dn))/dn;
        if(!steep && slope>.75){toeN=r;steep=true;}
        if(steep && slope>.75 && mixField(cut,s,r)>.04)rimN=r;
        maxSlope=Math.max(maxSlope,slope);
      }
      const toeY=mixField(z,s,toeN),rimY=mixField(z,s,rimN);
      return {toeN,toeY,rimN,rimY,maxSlope,relief:rimY-bedY};
    };
    return {center:offset,bedY,left:side(-1),right:side(1)};
  }
  function ledger(){
    let resting=0,native=0;
    for(let k=0;k<count;k++){resting+=area[k]*loose[k];native+=area[k]*cut[k];}
    return {units:'m3 solid',porosity:1-solid,hydraulic:stripped*solid,failed:slipped*solid,
      cut:native*solid,deposited:resting*solid,remobilized:remobilized*solid,exported:exported*solid,
      residual:(native-resting-exported)*solid,transportMomentM4:bedTravel*solid};
  }
  const snapshots=[];
  function save(step,stage) {
    if(!record)return;
    const sections=[];
    for(const f of [.18,.37,.57,.79]) {
      const s=f*length;
      sections.push({s,profile:Array.from({length:m},(_,j)=>mixField(z,s,j*dn-halfWidth)),...section(s)});
    }
    snapshots.push({step,hours:step/steps*duration/3600,stage,ledger:ledger(),sections});
  }
  save(0,0);
  function release(k,i,amount,failure) {
    if(!(amount>0))return;
    const dust=Math.min(loose[k],amount),bare=amount-dust;
    loose[k]-=dust;cut[k]+=bare;z[k]-=amount;
    const volume=area[k]*amount;
    released[i]+=volume;remobilized+=area[k]*dust;
    if(failure){slipped+=area[k]*bare;failed[i]+=volume;}else stripped+=area[k]*bare;
  }

  // Route hillslope runoff inward over the actual current surface. Erosion
  // grows where neighboring strips feed the same low notch. Bifurcation uses
  // continuous downstream fractions and conserves the contributing area.
  function accumulateRain() {
    rain.fill(0);
    for(const sign of [-1,1]) {
      for(let p=0;p<(m-1)/2;p++) {
        const j=sign<0?p:m-1-p,dest=j-sign;
        for(let i=1;i<n-1;i++) {
          const k=i*m+j,kn=i*m+dest;
          const local=dn*(.6+.8*texture[k]);
          rain[k]+=local;
          const lateral=(z[k]-z[kn])/dn;
          const across=(z[kn+m]-z[kn-m])/(2*ds);
          const shift=clamp(-across*dn/(ds*Math.max(.09,lateral)),-.96,.96);
          rain[kn]+=(1-Math.abs(shift))*rain[k];
          rain[kn+Math.sign(shift)*m]+=Math.abs(shift)*rain[k];
        }
      }
    }
    for(let k=0;k<count;k++)rill[k]=smooth(1.25,2.8,rain[k]/Math.max(.2,halfWidth-radius[k]+.35));
  }
  const direction=downstreamSign>=0?1:-1;
  for(let step=1;step<=steps && forcing>0;step++) {
    const u=(step-.5)/steps;
    const stage=Math.sin(Math.PI*u)**1.35;
    const dt=duration/steps;
    if(step%5===1)accumulateRain();
    released.fill(0);failed.fill(0);
    for(let i=0;i<n;i++)bed[i]=mixField(z,i*ds,center[i]);
    for(let i=1;i<n-1;i++) {
      const s=i*ds;
      const downstream=clamp(i+direction*Math.ceil(.85/ds),0,n-1);
      const gradient=(bed[i]-bed[downstream])/Math.max(ds,Math.abs(i-downstream)*ds);
      // A local bed break steepens the upstream water surface and feeds its
      // own headward recession. At the next step it is the evolved bed grade.
      drive[i]=(.86+.49*smooth(.018,.40,gradient))*(.91+.18*(direction>0?s/length:1-s/length));
      for(let j=1;j<m-1;j++){
        const k=i*m+j,r=j*dn-halfWidth,side=Math.sign(r-center[i]),q=radius[k]/width[i];
        if(edge[i]===0)continue;
        const confinement=1-smooth(.79*halfWidth,.99*halfWidth,Math.abs(r));
        const turn=clamp(bend[i]*side*3.4,-.36,.36);
        const wetted=1/(1+(q/(1+.24*turn))**10);
        const slot=.045*Math.exp(-.5*(q/.17)**2);
        // Flood pulses detach above local critical shear; bankside runoff
        // acts only on already-cut faces with an upslope drainage supply.
        const stress=forcing*edge[i]*stage*drive[i]*23*(wetted+slot);
        const bareRate=4.5e-6*(.86+.25*kin[i])*(1+.18*(texture[k]-.5));
        const critical=threshold[i]*(.88+.25*texture[k]);
        const waterCut=dt*bareRate*Math.max(0,stress-critical);
        const wetLoose=dt*1.1e-5*Math.max(0,stress-1.6);
        const face=Math.abs(z[k+1]-z[k-1])/(2*dn);
        const wetFace=edge[i]*stage*forcing*smooth(.92,1.35,q)*smooth(.35,1.4,face)*smooth(.04,.40,cut[k]+cut[k-signOrOne(side)]);
        const runoffCut=dt*3.5e-5*wetFace*rill[k]*confinement;
        const amount=loose[k]>0?Math.min(loose[k],wetLoose)+waterCut*Math.max(0,1-loose[k]/Math.max(.00001,wetLoose)):waterCut;
        release(k,i,confinement*(amount+runoffCut),false);
      }
    }
    // A bank retreats into its intact shoulder where loss of its toe makes
    // the local face steeper than a cohesive, moisture-weakened failure
    // plane. Sweep from bed to rim so a new toe loss propagates upslope.
    for(let i=1;i<n-1;i++) {
      const axis=clamp(Math.round((center[i]+halfWidth)/dn),1,m-2);
      for(const sign of [-1,1])for(let j=axis+sign;j>0 && j<m-1;j+=sign) {
        const k=i*m+j,kd=k-sign;
        const yielded=smooth(.015,.18,cut[kd]+cut[k]);
        if(!yielded)continue;
        const q=radius[k]/width[i],turn=clamp(bend[i]*sign*3.4,-.36,.36);
        const resistance=clamp((2.55+1.72*texture[k])*(.78+.22*cohesion)*(1-.13*stage)*(1+.18*turn),.85,4.7);
        // Basal granular debris takes a gentler slope near the wetted foot.
        const repose=.21+.44*smooth(.42,1.05,q);
        const footAngle=lerp(repose,resistance,smooth(.90,1.65,q));
        const nativeGradient=(original[k]-original[kd])/dn;
        const limit=Math.max(nativeGradient,loose[k]>.04?.69:footAngle);
        const excess=z[k]-z[kd]-dn*limit;
        release(k,i,Math.max(0,excess)*(.44+.30*stage)*yielded,true);
      }
    }
    let load=0;
    for(let b=0;b<n;b++) {
      const i=direction>0?b:n-1-b;
      load+=released[i];
      if(!(load>0))continue;
      // Coarse failed soil drops locally, fine particles travel through
      // successive stations. Strong shear keeps the center preferentially
      // clear; toes and bend shadows collect spread-out granular mantles.
      const close=failed[i]*(.30-.13*stage);
      const settling=(1-Math.exp(-ds/(12+34*stage*drive[i])))*load;
      let budget=Math.min(load,edge[i]*(close+settling)),total=0;
      const bedY=bed[i];
      for(let j=1;j<m-1;j++){
        const k=i*m+j,r=j*dn-halfWidth,q=radius[k]/width[i];
        const rise=z[k]-bedY;
        const side=Math.sign(r-center[i]),shadow=1-clamp(bend[i]*side*4,-.42,.42);
        const toe=Math.exp(-.5*((q-1.10)/.50)**2)*(1-smooth(.46,1.30,rise));
        const room=Math.max(0,.35-loose[k]);
        talusWeight[k]=toe*room*shadow*area[k]*smooth(.02,.23,cut[k]);
        total+=talusWeight[k];
      }
      if(total>0 && budget>0)for(let j=1;j<m-1;j++) {
        const k=i*m+j;
        const v=Math.min(budget*talusWeight[k]/total,Math.max(0,.35-loose[k])*area[k]);
        loose[k]+=v/area[k];z[k]+=v/area[k];load-=v;
      }
      bedTravel+=Math.max(0,load)*(b===n-1?0:ds);
    }
    exported+=load;exportedAt[direction>0?n-1:0]+=load;
    if(step===16 || step===32 || step===48 || step===steps)save(step,step===steps?0:stage);
  }
  if(forcing<=0)save(steps,0);
  const actualLedger=ledger();
  return {sample,section,snapshots,ledger:actualLedger,grid:{stations:n,lateral:m,ds,dn,steps,durationHours:duration/3600},
    stats:{maxCut:cut.reduce((a,b)=>Math.max(a,b),0),elapsedMs:performance.now()-begin,downstreamSign:direction}};
}
function signOrOne(x){return x>=0?1:-1;}
