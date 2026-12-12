// A dry, once-flooded bank. At each station the solid extends inland of a
// moving front at each elevation. Sections can have multiple hits on a
// vertical ray. Positive outward sediment flux leaves at the downstream end.
import {surveyedProfile} from './bankSurveyProfile.js';
import {prepareRunoff} from './bankRunoff.js';
import {noise3} from './props/propMesh.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mix = (a,b,t) => a+(b-a)*t;
const smooth = (a,b,x) => {
  const t = clamp((x-a)/(b-a),0,1);
  return t*t*(3-2*t);
};
const layers = ['bedrock','till','sand','rootmat'];
const duration = 10*3600;
const steps = 48;
const unitWeight = 17500; // moist bulk N/m³
const porosity = .36; // constant for all parcels; report m³ of mineral + organic solid

function hydrograph(t) {
  return smooth(0,.24,t)*(1-smooth(.53,1,t))*(.92+.08*Math.sin(2.4*Math.PI*t));
}

/**
 * datum(s) surveys [floor,crest] in world metres. s is measured along strike
 * from the middle, t traces the exposed surface from the bed to the plateau.
 * The sampling closure only interpolates tables; all erosion is done here.
 */
export function simulateBankErosion({
  length,width,projection,thickness,seed,datum,pitch=.10,forcing=1,
  cohesion=1,rootStrength=1,uniform=false,record=false,survey=null,pulse='channel',
}) {
  const began=performance.now();
  const ns=clamp(Math.ceil(length/pitch),2,1600);
  const ds=length/ns;
  const rows=[];
  const strata=(s,y,r,k)=>noise3(s,y,r,seed+k);
  let maxRise=0;
  for(let i=0;i<=ns;i++) {
    const s=i*ds-.5*length;
    const [floor,crest]=datum(s);
    const rise=Math.max(.001,crest-floor);
    maxRise=Math.max(maxRise,rise);
    const deep=strata(.22*s,.32,.6,43);
    const roots=strata(.35*s,.3,.2,53);
    const wash=strata(.53*s,.55,.3,2);
    const ground=strata(.73*s,.7,.5,50);
    const health=smooth(.20,.80,roots);
    const profile=survey ? surveyedProfile(survey,s,width,pitch) : null;
    const h=profile ? profile.h : rise;
    const crestNoise=strata(1.05*s,.75,.19,88);
    const tall=smooth(1.35,2.85,rise);
    const shoulder=clamp(.61+.36*health+.18*(ground-.5)+.16*(crestNoise-.5),.50,.97);
    const cap=Math.min(.38*h,thickness*(.42+.24*health+.14*ground));
    // The exposed bank follows an old, uneven scarp in plan. Locate its
    // toe by the metre-scale contact between compact and mobile horizons.
    const rib=strata(.74*s,.32,.6,68);
    const foot=profile ? profile.foot : width*(.315+.25*(deep-.45)+.16*(ground-.5)+.095*(rib-.5));
    // On shallow sites the toe and upper grade join on a broader slope.
    const flank=width*(.077+.064*deep+.19*(1-tall));
    rows.push({s,floor,rise,h,profile,shoulder,cap,foot,flank,health,wash,deep,ground,
      area:ds*(i===0||i===ns?.5:1),failed:0, minFS:Infinity, peakWater:0,
      source:0,fall:0,flowFactor:.62+.68*deep+.28*wash,
      attack:smooth(0,Math.min(1.4,.15*length),length/2-Math.abs(s))});
  }
  const nh=clamp(Math.ceil(maxRise/pitch),10,256);
  const nr=clamp(Math.ceil(width/pitch),12,480);
  // Orient the load sweep by the surveyed bed elevations at both ends.
  const runoff = survey ? prepareRunoff(rows,{survey,length,width,pulse}) : null;
  const downstreamSign=runoff?.downstreamSign ?? (rows[ns].floor<=rows[0].floor ? 1 : -1);
  if(runoff)for(let i=0;i<rows.length;i++)rows[i].pulse=runoff.stations[i];
  const downstream=downstreamSign===1 ? rows : rows.slice().reverse();
  // The flow core cannot follow an abrupt landward indentation. An exposed
  // upstream spur casts a recirculation zone whose boundary widens gradually
  // downstream. The same zone can shadow lower and middle elevations.
  function flowBoundary() {
    let edge=downstream[0].foot;
    for(const row of downstream) {
      const wall=row.front[Math.round(.18*nh)];
      edge=Math.min(wall,edge+.17*ds);
      row.shadow=wall-edge;
      const front=row.front[0];
      let armoring=0;
      for(let k=1;k<nr && k*row.dr<front;k++) {
        const setback=(front-k*row.dr)/Math.max(.35,.25*row.h);
        const near=Math.exp(-(setback*setback));
        armoring+=near*(row.blocks[k]+.6*row.grains[k])*row.dr;
      }
      row.armoring=armoring;
    }
  }
  function bedHeight(row,r) {
      // The reference bed rises onto the uncut scarp. This vertical shear of
      // the section (unit Jacobian) preserves eroded and deposited volumes.
      if(row.profile)return row.profile.bedHeight(r);
      const u=r/width;
      return Math.min(.09*row.rise,.29)*u*(1-u)*4*(.54+.62*row.ground);
    }
  const exposure=(row,j)=>row.h/nh*(j===0||j===nh?.5:1);
  for(const row of rows) {
    const {s,h,foot,flank}=row;
    const arr=n=>new Float64Array(n);
    row.front=arr(nh+1); row.initial=arr(nh+1);
    row.critical=arr(nh+1); row.erodibility=arr(nh+1); row.material=new Uint8Array(nh+1);
    row.seep=arr(nh+1);
    row.grains=arr(nr+1); row.blocks=arr(nr+1); row.organic=arr(nr+1); row.washWeights=arr(nr+1);
    row.dr=width/nr;
    row.base=Float64Array.from({length:nr+1},(_,k)=>row.floor+bedHeight(row,k*row.dr));
    for(let j=0;j<=nh;j++) {
      const u=j/nh,y=h*u;
      // Horizontally discontinuous compact lenses crop out of a weaker
      // matrix. Oblique perched flow paths follow the permeability contrast.
      // The bank-to-plateau shoulder is part of the eroding front, sampled
      // in height. Curvature turns a steep initial grade onto the hillside.
      const bend=clamp((u-row.shoulder+.075)/(1-row.shoulder+.075),0,1);
      const above=bend*bend*(.35+.65*bend);
      const flankRun=flank*(.35+1.6*(1-row.health));
      const lip=foot+flankRun*u+.13*(row.ground-.5)*Math.sin(2.6*u)
        +.10*Math.min(1,h)*Math.sin(Math.PI*u)*(strata(1.35*s,1.8*y,.3,52)-.5);
      const initial=row.profile ? row.profile.radius(u) : mix(lip,width,above);
      row.initial[j]=row.front[j]=initial;
    }
  }

  // Cache the pre-event upland as a radial profile. Roots follow its top,
  // so an upper horizon can pinch out at the back of a newly eroded recess.
  for(const row of rows) {
    row.surface=new Float64Array(nr+1);
    let j=0;
    for(let k=0;k<=nr;k++) {
      const r=k*row.dr;
      while(j<nh && row.initial[j+1]<r)j++;
      const part=j===nh ? 0 : clamp((r-row.initial[j])/Math.max(.001,row.initial[j+1]-row.initial[j]),0,1);
      const upper=row.profile ? row.profile.surface(r)-row.profile.bedHeight(r) : row.h*(j+part)/nh;
      row.surface[k]=Math.max(row.h*row.shoulder,upper);
    }
    row.rootFactor=new Float64Array(nh+1);
  }
  function expose(row,j) {
    const {s,h}=row,u=j/nh,y=h*u,r=row.front[j];
    const inland=Math.max(0,r-row.initial[j]);
    const q=clamp(r/row.dr,0,nr),k=Math.min(nr-1,Math.floor(q));
    const surface=mix(row.surface[k],row.surface[k+1],q-k);
    const capRatio=smooth(-.10,.09,y-surface+row.cap);
    const lens=strata(.52*s,.65,.60+.68*inland,83);
    const bedElevation=h*(.12+.32*lens+.08*row.deep);
    const bed=smooth(.58,.85,lens)*(1-smooth(.025,.16,Math.abs(y-bedElevation)));
    const till=smooth(.18,.75,strata(.46*s+.24*y,1.3*y,.2+.42*inland,91));
    const rock=Math.max(bed,.34*(1-smooth(.015,.09,u))*smooth(.43,.88,lens));
    const channel=strata(.76*s+.36*y,.3*y,.5+.28*inland,51);
    row.seep[j]=smooth(.6,.9,channel);
    row.material[j]=capRatio>.5 ? 3 : rock>.35 ? 0 : till>.64 ? 1 : 2;
    row.rootFactor[j]=capRatio;
    row.critical[j]=uniform ? 4.5 : mix(2+4.1*till+45*rock,17+11*row.health,capRatio)*cohesion;
    row.erodibility[j]=uniform ? 5.3e-6 : mix((4.8e-6+3.1e-6*(1-till))*(1-.94*rock),8e-7,capRatio);
  }
  for(const row of rows)for(let j=0;j<=nh;j++)expose(row,j);
  let hydraulic=0, collapsed=0, exported=0, transported=0;
  let apronStability;
  const snapshots=[];
  function ledgerOf() {
    let bed=0,blocks=0,removal=0;
    for(const row of rows) {
      for(let j=0;j<=nh;j++) removal+=(row.front[j]-row.initial[j])*exposure(row,j)*row.area;
      for(let k=1;k<nr;k++) {
        blocks+=row.blocks[k]*row.dr*row.area;
        bed+=row.grains[k]*row.dr*row.area;
      }
    }
    const solid=1-porosity;
    return {hydraulic:hydraulic*solid,failed:collapsed*solid,cut:removal*solid,
      deposited:(bed+blocks)*solid,loose:bed*solid,blocks:blocks*solid,exported:exported*solid,
      mobile:0,residual:(removal-bed-blocks-exported)*solid,
      transportMomentM4:transported*solid, units:'m3 solid',porosity};
  }

  function sampler(input) {
    // Reconstruct a finite fracture flank along strike rather than a vertical
    // cut at the first failed cell. Exchange eroded volume across adjacent
    // slices at each elevation; geometry, sampling pitch and budget stay coupled.
    const list=input.map(r=>({...r,front:r.front.slice(),material:r.material.slice(),
      seep:r.seep.slice(),rootFactor:r.rootFactor.slice(),
      critical:r.critical.slice(),erodibility:r.erodibility.slice()}));
    const maxLength=Math.min(.56,thickness*.84);
    const cycles=Math.max(1,Math.ceil((maxLength/ds)**2));
    const dt=Math.min(.18,maxLength*maxLength/(8*cycles*ds*ds));
    const delta=new Float64Array(list.length*(nh+1));
    for(let pass=0;pass<cycles;pass++) {
      delta.fill(0);
      for(let i=1;i<list.length;i++) {
        const a=list[i-1],b=list[i];
        const va=a.area*a.h,vb=b.area*b.h;
        for(let j=0;j<=nh;j++) {
          const difference=(a.front[j]-a.initial[j])-(b.front[j]-b.initial[j]);
          const shared = !survey || a.pulse.pressure>0 && b.pulse.pressure>0;
          const volume=shared ? dt*difference*Math.min(va,vb) : 0;
          delta[(i-1)*(nh+1)+j]-=volume/va;
          delta[i*(nh+1)+j]+=volume/vb;
        }
      }
      for(let i=0;i<list.length;i++)for(let j=0;j<=nh;j++)list[i].front[j]+=delta[i*(nh+1)+j];
    }

    for(const row of list) {
      // The finite-width crack can expose a different parcel at the same
      // height. Refresh material IDs on the final surface, in private tables.
      for(let j=0;j<=nh;j++)expose(row,j);
      // A rooted mat bends beyond its last supported soil. The flexural
      // scaling uses unsupported span³/thickness² with a bounded strain.
      // Apply the same vertical translation to both faces of the cap in a
      // given ray; an attached prism keeps its cross-sectional area.
      let back=-Infinity,hinge=0;
      for(let j=Math.max(1,Math.floor(.22*nh));j<=Math.floor((row.shoulder-.05)*nh);j++) {
        if(row.front[j]>back){back=row.front[j];hinge=j;}
      }
      let nose=back;
      for(let j=hinge+1;j<=nh;j++)nose=Math.min(nose,row.front[j]);
      row.hinge=hinge;row.back=back;row.nose=nose;
      const span=back-nose;
      row.sag=Math.min(.14*row.h,.09+.12*row.cap,
        .010*(1.60-.52*row.health)*span**3/Math.max(.06,row.cap**2));
    }
    function at(row,t,floorRadius) {
      if(row.profile) {
        const p=row.profile,r=t*width;
        if(r<p.foot) {
          const radius=r*row.front[0]/p.foot;
          const k=clamp(radius/row.dr,0,nr), a=Math.min(nr-1,Math.floor(k)),u=k-a;
          const loose=mix(row.grains[a],row.grains[a+1],u), block=mix(row.blocks[a],row.blocks[a+1],u);
          const rooted=loose<.14 && block>.09 && mix(row.organic[a],row.organic[a+1],u)>.035 ? .3+.7*row.health : 0;
          return {radial:radius,height:p.surface(r)+p.bedHeight(radius)-p.bedHeight(r)+loose+block,
            layer:block>Math.max(.055,.7*loose)?'block':loose>.028?'deposit':'sand',deposit:loose+block,
            rooted,moisture:clamp(.19+.26*row.peakWater+.08*row.wash,0,1)};
        }
        const u=p.elevation(r),q=u*nh,k=Math.min(nh-1,Math.floor(q)),w=q-k,j=Math.round(q);
        const retreat=mix(row.front[k]-row.initial[k],row.front[k+1]-row.initial[k+1],w);
        const radius=r+retreat;
        const arm=clamp((row.back-radius)/Math.max(.001,row.back-row.nose),0,1);
        const sag=q>row.hinge ? row.sag*arm*arm : 0;
        return {radial:radius,height:p.surface(r)-sag,layer:layers[row.material[j]],deposit:0,
          rooted:row.material[j]===3 ? row.health : 0,
          moisture:clamp(.11+.26*row.peakWater*(1-u)+.18*row.seep[j]*(1-u*u),0,1)};
      }
      if(t<.32) {
        const radial=floorRadius;
        const k=clamp(radial/row.dr,0,nr), a=Math.min(nr-1,Math.floor(k)),u=k-a;
        const loose=mix(row.grains[a],row.grains[a+1],u), block=mix(row.blocks[a],row.blocks[a+1],u);
        return {radial,height:bedHeight(row,radial)+loose+block,layer:block>Math.max(.055,.7*loose)?'block':loose>.028?'deposit':'sand',
          deposit:loose+block,rooted:loose<.14 && block>.09 && mix(row.organic[a],row.organic[a+1],u)>.035 ? .3+.7*row.health : 0, moisture:clamp(.19+.26*row.peakWater+.08*row.wash,0,1)};
      }
      const face=(t-.32)/.68;
      const q=clamp(face,0,1)*nh, k=Math.min(nh-1,Math.floor(q)),u=q-k;
      const j=Math.round(q), material=row.material[j],z=q/nh;
      const radial=mix(row.front[k],row.front[k+1],u);
      const arm=clamp((row.back-radial)/Math.max(.001,row.back-row.nose),0,1);
      const sag=q>row.hinge ? row.sag*arm*arm : 0;
      return {radial,height:row.h*z+bedHeight(row,radial)-sag,
        layer:layers[material],deposit:0,rooted:material===3?row.health:0,
        moisture:clamp(.11+.26*row.peakWater*(1-z)+.18*row.seep[j]*(1-z*z),0,1)};
    }
    return (s,t)=>{
      const q=clamp((s/length+.5)*ns,0,ns), i=Math.min(ns-1,Math.floor(q)),u=q-i;
      // The deposited bed uses a rectilinear metric. Sample the same physical
      // transverse coordinate in both station tables when the toe meanders.
      const floorRadius=t<.32 ? mix(list[i].front[0],list[i+1].front[0],u)*(t/.32) : 0;
      const a=at(list[i],t,floorRadius),b=at(list[i+1],t,floorRadius);
      if(survey) {
        const inputRadius=t*width;
        const deltaRadial=mix(a.radial-inputRadius,b.radial-inputRadius,u);
        const deltaHeight=mix(a.height-list[i].profile.surface(inputRadius),b.height-list[i+1].profile.surface(inputRadius),u);
        const deposit=mix(a.deposit,b.deposit,u);
        const disturbance=smooth(.001,.12,Math.max(Math.abs(deltaRadial),Math.abs(deltaHeight),deposit));
        return {radial:inputRadius+deltaRadial,height:survey.height(s,inputRadius)-survey.height(s,0)+deltaHeight,
          deltaRadial,deltaHeight,disturbance,deposit,layer:u<.5?a.layer:b.layer,
          rooted:mix(a.rooted,b.rooted,u),moisture:mix(a.moisture,b.moisture,u)};
      }
      return {radial:mix(a.radial,b.radial,u),height:mix(a.height,b.height,u),layer:u<.5?a.layer:b.layer,
        deposit:mix(a.deposit,b.deposit,u),rooted:mix(a.rooted,b.rooted,u),moisture:mix(a.moisture,b.moisture,u)};
    };
  }
  function bookmark(step,stage) {
    if(!record || step%12)return;
    const state=rows.map(r=>({...r,front:r.front.slice(),material:r.material.slice(),seep:r.seep.slice(),blocks:r.blocks.slice(),grains:r.grains.slice(),organic:r.organic.slice()}));
    snapshots.push({step,hours:step/steps*duration/3600,stage,ledger:ledgerOf(),sample:sampler(state)});
  }
  bookmark(0,0);
  for(let step=1;step<=steps;step++) {
    const stage=forcing*hydrograph(step/steps);
    flowBoundary();
    for(const row of rows) {
      row.source=0; row.fall=0;
      const {h}=row;
      const level=h*(.88+.34*row.health)*stage;
      const shear=22.5*stage*(row.pulse?.pressure ?? 1)*row.attack*row.flowFactor*(.87+.13*smooth(1.3,2.75,h));
      row.peakWater=Math.max(row.peakWater,stage);
      for(let j=0;j<=nh;j++) {
        const y=h*j/nh, u=j/nh;
        expose(row,j);
        const wet=smooth(-.015,.17,level-y);
        const jet=.86+.62*row.seep[j];
        // Late hillside drainage is concentrated into oblique low-cohesion
        // tracks exposed above the water surface. The toe flow is separate.
        const runoff=forcing*(row.pulse?.runoff ?? 1)*row.attack*row.seep[j]**2*(1-row.health)*hydrograph(Math.max(0,step/steps-.07));
        const cavity=Math.exp(-row.shadow/(.15+.15*stage+.35*u*u));
        // A 0.24 m² toe-debris section per metre of bank reduces near-bed shear by one e-fold.
        const armor=Math.exp(-row.armoring/.24*(1-smooth(.10,.74,u)));
        const tau=shear*(.18+.82*cavity)*armor*wet*jet*(.96+.12*Math.sin(Math.PI*u))+18*runoff*smooth(.42,.85,u);
        const cut=row.front[j]-row.initial[j];
        // An enlarging reentrant is progressively sheltered from main flow.
        const shelter=Math.exp(-cut/Math.max(.08,Math.min(projection,.20+.48*row.h)*(.63+.45*row.seep[j])));
        const dr=row.erodibility[j]*Math.max(0,tau*shelter-row.critical[j])*(duration/steps);
        const retreat=Math.min(Math.max(0,.97*width-row.front[j]),dr);
        row.front[j]+=retreat;
        row.source+=retreat*exposure(row,j)*row.area;
      }
      hydraulic+=row.source;
      if(row.source===0 || !forcing)continue;
      // Test nested mineral cantilevers before testing the full turf cap.
      // A hard-to-erode lens can still fracture in bending. For a unit
      // along-bank strip the section modulus is D²/6. The overturning moment
      // integrates the unsupported material's weight times its lever arm.
      const dz=h/nh;
      for(let hinge=1;hinge<nh-2;hinge++) {
        const back=row.front[hinge];
        if(row.front[hinge-1]>back || row.front[hinge+1]>=back)continue;
        let tip=hinge+1;
        while(tip<nh-1 && row.front[tip+1]<row.front[tip])tip++;
        if(row.material[tip]===3)continue;
        // Beyond the nose, find the return toward load-bearing material.
        let end=tip;
        while(end<nh-1 && row.front[end+1]>row.front[end] && row.front[end+1]<back && row.material[end+1]!==3)end++;
        if(end===tip && tip===hinge+1)continue;
        const depth=(end-hinge)*dz;
        let torque=0,strength=0;
        for(let j=hinge+1;j<=end;j++) {
          const arm=Math.max(0,back-row.front[j]);
          torque+=.5*unitWeight*arm*arm*dz;
          const tension=uniform ? 5700 : row.material[j]===0 ? 72000 : row.material[j]===1 ? 5700 : 2100;
          strength+=tension*dz;
        }
        const resistance=cohesion*strength*depth/6;
        if(torque<=resistance)continue;
        // Break the part exceeding its flexural span; a compressed remnant
        // remains attached at the bank. Detached mineral crumbles into load.
        const safeRatio=Math.sqrt(resistance/torque);
        for(let j=hinge+1;j<=end;j++) {
          const retreat=(1-safeRatio)*Math.max(0,back-row.front[j]);
          row.front[j]+=retreat;
          const volume=retreat*exposure(row,j)*row.area;
          row.source+=volume;collapsed+=volume;
        }
      }
      // Vertical shear of the unsupported prism, tested where flow has cut
      // deepest beneath the cap. Resistance and weight are N per bank metre.
      let back=-Infinity,hinge=0;
      for(let j=Math.max(1,Math.floor(.18*nh));j<=Math.floor((row.shoulder-.08)*nh);j++) {
        if(row.front[j]>back) {back=row.front[j];hinge=j;}
      }
      let sectionArea=0,resistance=0,moment=0,tensileSum=0,attachedDepth=0;
      for(let j=hinge+1;j<=nh;j++) {
        const depth=exposure(row,j);
        const projection=back-row.front[j];
        if(projection<=0)continue;
        sectionArea+=projection*depth;
        attachedDepth+=depth;
        moment+=.5*unitWeight*projection*projection*depth;
        const tensile=uniform ? 40000 : 2300+row.rootFactor[j]*(3600+105000*rootStrength*row.health**3);
        tensileSum+=tensile*depth;
        const c=uniform ? 12000 : (2600+4200*row.deep+row.rootFactor[j]*rootStrength*37500*row.health**2);
        resistance+=c*cohesion*(1-.21*stage)*depth;
      }
      const weight=unitWeight*sectionArea;
      const fs=weight>0 ? Math.min(resistance/weight,cohesion*tensileSum*attachedDepth/(6*moment)) : Infinity;
      row.minFS=Math.min(row.minFS,fs);
      if(fs>=1)continue;
      // Upper pieces break back on a steep failure plane. Its inclination
      // rises with root cohesion; intersect it with the original upland.
      sectionArea=0;
      const slope=.19+.57*(1-row.health);
      for(let j=hinge+1;j<=nh;j++) {
        const fracture=Math.min(.97*width,back+(j-hinge)*h/nh*slope);
        const cut=Math.max(0,fracture-row.front[j]);
        row.front[j]+=cut;
        sectionArea+=cut*exposure(row,j);
      }
      row.failed++;
      row.fall=sectionArea*row.area;
      collapsed+=row.fall;
      // A portion of the slab stays coherent after striking the opposite
      // side of the foot. Its exterior wedge is tilted toward the channel.
      const intact=row.fall*(.35+.37*row.health);
      const runout=(.24+.32*stage)*Math.sqrt(sectionArea);
      const reach=Math.min(row.front[0]-.36*row.cap,back-.28*row.cap)-runout;
      const blockWidth=Math.min(.78*row.front[0],clamp(Math.sqrt(sectionArea)*1.6,.33,1.95));
      const landing=clamp(reach,.54*blockWidth,row.front[0]-.53*blockWidth-1.6*row.dr);
      // A sub-section of a toppled mat has finite thickness and tilt. Soil
      // which cannot fit below that envelope fragments on impact.
      const slabHeight=Math.min(.46*h,1.12*row.cap+.22*blockWidth);
      let sum=0;
      const weights=new Float64Array(nr+1);
      for(let k=1;k<nr;k++) {
        const d=(k*row.dr-landing)/blockWidth;
        const bevel=1-smooth(.33,.56,Math.abs(d));
        weights[k]=bevel*(1+.65*d)*(1-smooth(row.front[0]-2*row.dr,row.front[0]-row.dr,k*row.dr));
        sum+=weights[k]*row.dr;
      }
      let landed=0;
      if(sum)for(let k=1;k<nr;k++) {
        const requested=intact/row.area*weights[k]/sum;
        const offered=Math.max(0,slabHeight-row.blocks[k]);
        const added=Math.min(requested,offered);
        landed+=added*row.area*row.dr;
        row.blocks[k]+=added;
        const tilt=(k*row.dr-landing)/blockWidth;
        // A toppled slab exposes its former upper skin on the landward half.
        // Subsequent mineral overburden masks a previously deposited skin.
        if(added>.01)row.organic[k]=tilt>-.06 && tilt<.35 ? Math.min(added,row.cap) : 0;
      }
      row.source+=row.fall-landed;
    }
    // Quasi-steady plug transport in each hydrograph interval. Advective
    // survival exp(-ds/L) integrates a settling loss over a station. All
    // load entering the downstream boundary is counted as export.
    let load=0;
    for(const row of downstream) {
      const travel=.42+98*stage**1.8*row.flowFactor;
      const escape=Math.exp(-row.area/travel);
      const local=row.source*(1-Math.exp(-.5*row.area/travel))+load*(1-escape);
      load+=row.source-local;
      transported+=load*row.area;
      const localArea=local/row.area;
      let norm=0;
      const toe=row.front[0];
      const spread=.24+.37*stage+.18*row.wash;
      // Settling concentrates in the flow shadow of the current bank foot
      // and the upstream flank of any already-fallen block.
      for(let k=1;k<nr;k++) {
        const r=k*row.dr;
        const shadow=Math.exp(-.5*((r-toe+spread)/spread)**2);
        const lee=3.0*row.blocks[k];
        row.washWeights[k]=(shadow+lee)*(1-smooth(toe-2*row.dr,toe-row.dr,r))*smooth(0,.15,r);
        norm+=row.washWeights[k]*row.dr;
      }
      if(norm>0)for(let k=1;k<nr;k++)row.grains[k]+=localArea*row.washWeights[k]/norm;
      else load+=local;
    }
    exported+=load;
    // Two-dimensional gravity relaxation on the emerged bed. Fines roll
    // above their repose angle. A steeper unsupported coherent edge shears
    // and joins those loose grains. The fixed boundary passes no sediment.
    const active=rows.map(r=>Math.min(nr-1,Math.floor(r.front[0]/r.dr)-1));
    function slip(a,k,b,l,spacing) {
      const dh=a.base[k]+a.grains[k]+a.blocks[k]-b.base[l]-b.grains[l]-b.blocks[l];
      if(Math.abs(dh)<=.7*spacing)return;
      const high=dh>0?a:b,low=dh>0?b:a;
      const hi=dh>0?k:l,lo=dh>0?l:k;
      const ratio=high.area/low.area;
      const loose=Math.min(high.grains[hi],(Math.abs(dh)-.70*spacing)/(1+ratio));
      high.grains[hi]-=loose;low.grains[lo]+=loose*ratio;
      const fracture=(Math.abs(dh)-loose*(1+ratio)-1.45*spacing)/(1+ratio);
      if(fracture<=0)return;
      const chips=Math.min(high.blocks[hi],fracture);
      high.blocks[hi]-=chips;low.grains[lo]+=chips*ratio;
      if(chips>.025)high.organic[hi]=0;
    }
    for(let sweep=0;sweep<4;sweep++)for(let i=0;i<rows.length;i++) {
      const row=rows[i];
      for(let k=1;k<active[i];k++)slip(row,k,row,k+1,row.dr);
      if(i+1<rows.length)for(let k=1;k<=Math.min(active[i],active[i+1]);k++)slip(row,k,rows[i+1],k,ds);
    }
    if(step===steps)settleApron(active);
    bookmark(step,stage);
  }
  // At drawdown, relax both diagonals of every quadrilateral. This bounds
  // the length of the 2-D gradient at all four corners of each bilinear cell.
  // Stable cohesive blocks and exposed substrate can support a steeper face.
  function settleApron(active) {
    // The undraped cut meets the bed along an irregular, freshly scoured
    // contact. A heap ending at the last finite-volume cell cannot jump to
    // zero at that line. Route its loose excess across the emerged toe.
    const zLimit=rows.map((r,i)=>Float64Array.from({length:nr+1},(_,k)=>
      k===0 || k>active[i] ? r.base[k] : Infinity));
    const dr=rows[0].dr,diagonal=Math.hypot(dr,ds);
    for(let d=0;d<4;d++) {
      const along=d%2 ? -1 : 1,across=d<2 ? 1 : -1;
      for(let ii=0;ii<rows.length;ii++) {
        const i=along>0 ? ii : rows.length-1-ii;
        for(let kk=1;kk<=active[i];kk++) {
          const k=across>0 ? kk : active[i]-kk+1;
          const previous=i-along;
          let limit=zLimit[i][k-across]+.56*dr;
          if(previous>=0 && previous<rows.length)limit=Math.min(limit,
            zLimit[previous][k]+.56*ds,zLimit[previous][k-across]+.56*diagonal);
          zLimit[i][k]=Math.min(zLimit[i][k],limit);
        }
      }
    }
    let routed=0;
    for(const row of downstream) {
      const i=Math.round((row.s+.5*length)/ds);
      const cellArea=row.area*row.dr;
      let room=0;
      for(let k=1;k<=active[i];k++) {
        const capacity=Math.max(0,zLimit[i][k]-row.base[k]-row.blocks[k]);
        const over=Math.max(0,row.grains[k]-capacity);
        row.grains[k]-=over;routed+=over*cellArea;
        room+=Math.max(0,capacity-row.grains[k])*cellArea;
      }
      const filled=Math.min(room,routed);
      for(let k=1;k<=active[i] && filled>0;k++) {
        const capacity=Math.max(0,zLimit[i][k]-row.base[k]-row.blocks[k]);
        row.grains[k]+=Math.max(0,capacity-row.grains[k])*(filled/room);
      }
      routed-=filled;
    }
    exported+=routed;
    const total=(a,k)=>a.base[k]+a.blocks[k]+a.grains[k];
    // A moving mixture settles at a slightly lower dynamic friction angle.
    const repose=.70, target=.62;
    let sweep=0,worst=0,fixedFaces=0,looseFaces=0;
    let pureMax=0,pureCount=0;
    let maxExcess,audit=false;
    do {
      maxExcess=0;worst=0;fixedFaces=0;looseFaces=0;pureMax=0;pureCount=0;
      const relax=(a,k,b,l)=>{
        const h0=total(a,k),h1=total(a,l),h2=total(b,k);
        const grad=Math.hypot((h1-h0)/a.dr,(h2-h0)/ds);
        const pure=Math.max(a.blocks[k],a.blocks[l],b.blocks[k])<.001 &&
          Math.min(a.grains[k],a.grains[l],b.grains[k])>.001;
        if(pure){pureCount++;pureMax=Math.max(pureMax,grad);}
        const hi=h0>=h1 && h0>=h2 ? 0 : h1>=h2 ? 1 : 2;
        const lo=h0<=h1 && h0<=h2 ? 0 : h1<=h2 ? 1 : 2;
        const high=hi===2?b:a,low=lo===2?b:a;
        const hk=hi===1?l:k,lk=lo===1?l:k;
        if(high.grains[hk]<1e-7){fixedFaces++;return;}
        looseFaces++;worst=Math.max(worst,grad);
        if(audit || grad<=target)return;
        // Transfer between extreme corners, preserving the unequal endpoint
        // cell areas. The diagonal is included when both legs fall.
        const relief=total(high,hk)-total(low,lk);
        const ratio=high.area/low.area;
        const shift=Math.min(high.grains[hk],.73*relief*(1-target/grad)/(1+ratio));
        high.grains[hk]-=shift;low.grains[lk]+=shift*ratio;
        if(pure && grad>repose)maxExcess=Math.max(maxExcess,grad-repose);
      };
      for(let i=0;i<rows.length-1;i++) {
        const a=rows[i],b=rows[i+1],end=Math.min(active[i],active[i+1]);
        for(let k=1;k<end;k++) {
          relax(a,k,b,k+1);relax(b,k+1,a,k);
          relax(a,k+1,b,k);relax(b,k,a,k+1);
        }
      }
      if(audit)break;
      sweep++;
      audit=maxExcess<=1e-6 || sweep>=300;
    } while(true);
    apronStability={reposeTangent:repose,maxLooseGradient:pureMax,
      maxLooseSlopeDegrees:Math.atan(pureMax)*180/Math.PI,looseTriangles:pureCount,
      maxMixedGradient:worst,mixedOrLooseTriangles:looseFaces,
      anchoredOrBareTriangles:fixedFaces,settlingSweeps:sweep};
  }
  const factors=rows.map(r=>r.minFS).filter(Number.isFinite);
  return {sample:sampler(rows),snapshots,ledger:ledgerOf(),runoff,
    grid:{stations:ns+1,levels:nh+1,apron:nr+1,downstreamSign,pitch,stationPitch:ds,maxLevelPitch:maxRise/nh,steps,durationHours:duration/3600},
    stats:{apronStability,failedLength:rows.reduce((n,r)=>n+(r.failed?r.area:0),0),minSafety:factors.length?Math.min(...factors):null,
      maxRetreat:Math.max(...rows.map(r=>Math.max(...r.front.map((v,j)=>v-r.initial[j])))),
      elapsedMs:performance.now()-began}};
}
