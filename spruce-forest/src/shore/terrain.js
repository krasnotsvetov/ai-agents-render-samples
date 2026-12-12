// A cross-section through the fitted basin in metres. The signed distance
// and the water level come from the very surface used by the optical pass.
import {lakeNoise,sdfAt} from '../lake.js';
import {createErodedBankChart} from './erodedBank.js';

const clamp=t=>Math.max(0,Math.min(1,t));
function smooth(a,b,x) {
  const t=clamp((x-a)/(b-a));
  return t*t*(3-2*t);
}
const width=2.7;

function fittedBank(fit,body,field) {
  const {minX,minZ,maxX,maxZ}=body.bounds;
  const bounds={minX:minX-width,minZ:minZ-width,maxX:maxX+width,maxZ:maxZ+width};
  const seed=fit.shoreHabitat.seed;
  const others=field.lakes.filter(l=>l!==body && l.bounds.minX<bounds.maxX+width && l.bounds.maxX>bounds.minX-width &&
    l.bounds.minZ<bounds.maxZ+width && l.bounds.maxZ>bounds.minZ-width);
  function section(x,z) {
    const d=-sdfAt(body,x,z);
    if(Math.abs(d)>=width)return null;
    const m=fit.shoreHabitat.mixAt(x,z);
    if(!m)return null;
    let room=field.room(x,z);
    // Let existing earthwork carry the saddle between two close basins.
    // Avoid applying two different water levels to the same point.
    for(const other of others)room*=smooth(0,.7,-sdfAt(other,x,z)-d);
    if(room===0)return null;
    const weight=room*(1-smooth(.94,width,Math.abs(d)));
    const block=lakeNoise(x*.48,z*.48,seed+7);
    const erosion=lakeNoise(x*1.17,z*1.17,seed+19);
    const grain=lakeNoise(x*4.2,z*4.2,seed+3)-.5;
    const slump=smooth(.43,.75,erosion)*(1-.38*block);
    const scallop=.48*(block-.5)+.115*(erosion-.5)+.024*grain;
    // A slipped tongue occupies the foot, while its head cuts farther
    // inland. The water intersects different parts of these two slopes.
    const u=d-scallop-.19*slump;
    // Slipped windows interrupt firmer root-bound peat. At firm sites
    // the flooded toe rises into the face over only a few centimetres.
    const firm=smooth(.15,.83,block);
    const halfFace=.084+.24*(1-firm)+.31*slump;
    const face=2*smooth(-halfFace,halfFace,u)-1;
    const berm=smooth(.015,.37,u)*(1-smooth(.47,1.56,u));
    const apron=slump*(1-smooth(.16,.76,Math.abs(u+.33)));
    const peat=.138*u+(.105+.193*firm)*(1-.62*slump)*face
      +(.047+.073*erosion)*(1-.55*slump)*berm+.085*apron;
    // Shallow tilted benches down to a second submerged break, with
    // cobble pockets at the beach and a short rock step around headlands.
    const terrace=2*smooth(-.30,.26,u+.11*erosion)-1;
    const toe=1-smooth(-.96,-.55,u+.20*block);
    const rock=.23*u+(.065+.087*block)*terrace-(.06+.10*erosion)*toe;
    const beach=(.101+.048*block)*u+.032*berm-.061*toe;
    const reed=.085*u-.019*toe;
    const rel=m.peat*peat+m.rocky*rock+m.beach*beach+m.reedy*reed
      +grain*(.018*m.peat+.031*m.rocky+.015*m.beach);
    const target=body.level+Math.max(-body.maxDepth,rel);
    const exposed=m.peat*(1-smooth(.18,.67,Math.abs(u)))+m.rocky*.26;
    // The local intact turf lies above both the flooded toe and the
    // old basin on a raised bank. Measure soil horizons from that turf.
    const organicCap=(.105+.193*firm)*(1-.62*slump)+(.047+.073*erosion)*(1-.55*slump);
    const crest=.055+m.peat*organicCap+m.rocky*(.10+.087*block);
    const mineral=(.80*m.beach+.68*m.rocky+m.peat*(.12*toe+.19*apron))*weight;
    return {d,weight,target,horizonY:body.level+crest,formDepth:2*crest,exposed:exposed*weight,mineral,
      peat:m.peat*weight,wet:(1-smooth(.02,.36,rel))*weight,
      rim:m.peat*berm*weight, toe:(m.peat+.6*m.rocky)*toe*weight};
  }
  let lastX,lastZ,last;
  function sample(x,z) {
    if(lastX!==x || lastZ!==z){lastX=x;lastZ=z;last=section(x,z);}
    return last;
  }
  // Optional short eroded banks (src/shore/erodedBank.js): folded relief
  // charts on this finished shore and the exposed-soil material they need.
  const charts=(fit.shoreHabitat.shore?.erodedBanks??[]).filter(b=>b.enabled!==false)
    .map((b,k)=>createErodedBankChart(body,b,{id:fit.id+'/eroded/'+k,seed:seed+101*k}));
  function bankMaterial(x,z,m) {
    for(const chart of charts) {
      const b=chart.materialAt(x,z);
      if(!b)continue;
      const w=b.weight;
      // Plan-only terms first (they reach the vertex heights through the
      // micro relief, so they must not depend on the prepared profile).
      const exposed=w*smooth(-.75,-.3,b.n)*(1-smooth(.3,.6,b.n));
      m={exposedSoil:0,exposure:0,peat:0,mineral:0,horizonY:body.level,formDepth:0,wet:0,rim:0,toe:0,stream:0,...m};
      m.exposedSoil=Math.max(m.exposedSoil,exposed);
      m.exposure=Math.max(m.exposure,exposed);
      m.toe=Math.max(m.toe,w*smooth(-.9,-.4,b.n)*(1-smooth(.1,.55,b.n)));
      if(b.top!==null && b.face!==null) {
        // The prepared profile: soil horizons from the surviving turf, the
        // eroded-wall material on the face, the wet bench and the clods.
        const near=b.face;
        m.form='bank';
        // Only the face, its notch and the lip: the bench keeps the shore's
        // own wet mud and the turf behind the crest the forest floor.
        m.incision=w*smooth(-.42,-.16,near)*(1-smooth(.10,.30,near));
        m.exposure=Math.max(m.exposure,m.incision);
        m.failure=w*b.failure;
        m.horizonY=m.horizonY+(b.top-m.horizonY)*w;
        // Measure the wall's foot well below the toe: its debris apron is
        // the wet bench under water, not pale fines on the face.
        m.formDepth=m.formDepth+(b.top-body.level+.45-m.formDepth)*w;
        m.wet=Math.max(m.wet,w*smooth(-.5,-.2,near)*(1-smooth(.05,.25,near)));
        m.peat=Math.max(m.peat,.6*w);
      }
    }
    return m;
  }
  return {id:fit.id+'/shore',kind:'shore',stage:'finish',order:40,retain:true,bounds,
    ...(charts.length ? {reliefCharts:charts,hasIncision:true} : {}),
    apply(x,z,height) {
      const s=sample(x,z);
      if(!s)return height;
      // The author may have chosen a steep or deep bowl. Merge the toe
      // into that bed before the submerged bank can fill in its drop.
      const bed=smooth(.36,.86,body.level-height)*smooth(.12,.54,-s.d);
      return height+(s.target-height)*s.weight*(1-bed);
    },
    edgeAt(x,z,faceSize=0) {
      // The distance field is 1-Lipschitz. Include the parent face's
      // footprint so a coarse triangle cannot step across an entire cove.
      const d=Math.abs(sdfAt(body,x,z));
      const closest=Math.max(0,d-faceSize);
      if(closest>width)return Infinity;
      if(closest>1.3)return .52;
      if(closest>.56)return .27;
      const m=fit.shoreHabitat.mixAt(x,z);
      if(!m)return .34;
      return .23-.162*m.peat-.061*m.rocky;
    },
    materialAt(x,z) {
      const s=sample(x,z);
      const m=s && {exposedSoil:s.exposed,exposure:s.exposed,peat:s.peat,mineral:s.mineral,
        horizonY:s.horizonY,formDepth:s.formDepth,wet:s.wet,rim:s.rim,toe:s.toe,stream:0};
      return charts.length ? bankMaterial(x,z,m) ?? m : m;
    }
  };
}

export function fittedShoreContributors(water,lake) {
  const out=[];
  if(!water || !lake)return out;
  for(const fit of water.bodies) {
    if(!fit.shoreHabitat)continue;
    const body=lake.lakes.find(l=>l.body===fit.id);
    if(body)out.push(fittedBank(fit,body,lake));
  }
  return out;
}
