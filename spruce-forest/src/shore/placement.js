import {rng, TAU} from '../treeMath.js';
import {PropFootprints} from '../props/footprints.js';
import {shoreSeed} from './habitat.js';

const offset=(p,d,along=0)=>({x:p.x+d*p.nx-along*p.nz,z:p.z+d*p.nz+along*p.nx});
const hasWater=(w,body)=>w?.body===body;

// The terrain microrelief moves the real waterline away from the plan.
// Find a wet-to-dry crossing with the correct surface owner and a bed at
// the water elevation. Reject grid-skirt boundaries and overlapping lakes.
function contactStation(p,body,level,terrain,banks=null) {
  function wet(d) {
    const {x,z}=offset(p,d);
    return hasWater(terrain.waterAt(x,z),body);
  }
  const atZero=wet(0), sign=atZero?1:-1;
  let a=0, b=.32*sign;
  for (;Math.abs(b)<=5.3;b+=.32*sign) {
    if(wet(b)!==atZero) break;
    a=b;
  }
  if(Math.abs(b)>5.3) return null;
  let lo=atZero?a:b, hi=atZero?b:a;
  for(let i=0;i<10;i++) {
    const mid=(lo+hi)*.5;
    if(wet(mid)) lo=mid;
    else hi=mid;
  }
  const q=offset(p,(lo+hi)*.5);
  // At an eroded bank (src/shore/erodedBank.js) the waterline lies under
  // the overhanging turf: the top surface there is the lip, not the water.
  if(Math.abs(terrain.groundHeight(q.x,q.z)-level)>.009 && !banks?.some(c=>c.inBank(q.x,q.z,.05))) return null;
  return {...p,...q};
}

function stoneBar(ctx) {
  const {r,random,at,stones,terrain,clear,reserve,config,seedFor}=ctx;
  const density=config.boulders??1;
  if(!density) return;
  const rocky=r.form==='rocky';
  const pockets=Math.max(1,Math.round(r.length/(rocky?4.8:5.5)));
  for(let j=0;j<pockets;j++) {
    const p=at((j+.15+random()*.7)/pockets);
    if(!p) continue;
    const spread=.65+1.6*random();
    const count=Math.ceil(density*(rocky?9:7));
    for(let i=0;i<count;i++) {
      const hero=rocky && i===0, diameter=hero ? 1.15+1.9*random() : (rocky?.08:.055)+(rocky?.95:.23)*random()**2;
      if(hero && random()>density) continue;
      const d=hero?-.15-random()*.8:(random()-.61)*spread*2;
      const q=offset(p,d,(random()+random()-1)*spread*1.6);
      if(!clear(q,.42*diameter)) continue;
      const water=terrain.waterAt(q.x,q.z);
      if((water&&!hasWater(water,r.body)) || (water?.depth??0)>Math.max(.7,diameter*.95)) continue;
      const id=r.id+'/stone/'+j+'/'+i;
      stones.push({...q,id,body:r.body,diameter,level:r.level,seed:seedFor(id),depth:water?.depth??0});
      reserve(q,.42*diameter);
    }
  }
}

function layLog(ctx) {
  const {r,random,at,logs,terrain,clear,reserve,config,seedFor}=ctx;
  if(random()>Math.min(1,(config.logs??1)*r.length/(r.form==='peat'?15:48))) return;
  for(let k=0;k<8;k++) {
    const p=at(.15+.7*random());
    if(!p) continue;
    const a=offset(p,.8+1.6*random()), b=offset(p,-2.2-3.1*random(),(random()-.5)*8);
    const wet=terrain.waterAt(b.x,b.z);
    if(terrain.waterAt(a.x,a.z) || !hasWater(wet,r.body) || wet.depth<.13 || wet.depth>1.3) continue;
    const path=Array.from({length:16},(_,i)=>({x:a.x+(b.x-a.x)*i/15,z:a.z+(b.z-a.z)*i/15}));
    if(path.some(q=>!clear(q,.52))) continue;
    const id=r.id+'/wood';
    logs.push({id,body:r.body,a:[a.x,a.z],b:[b.x,b.z],level:r.level,decay:2+Math.floor(random()*4),seed:seedFor(id)});
    for(const q of path) reserve(q,.45);
    break;
  }
}

function mineralOrPeatEdge(ctx) {
  const {r,at,banks,clear,seedFor}=ctx;
  // Keep gaps in the roots and wrack where local clearance or water contact fails.
  const path=[];
  function finish() {
    if(path.length>3) {
      const id=r.id+'/bank/'+path[0].i;
      banks.push({id,body:r.body,form:r.form,path:path.slice(),level:r.level,seed:seedFor(id)});
    }
    path.length=0;
  }
  const n=Math.max(1, Math.ceil(r.length/.62));
  for(let i=1;i<n;i++) {
    const p=at(i/n), prev=path.at(-1);
    if(!p || !clear(p,.35)) {finish();continue;}
    if(prev && Math.hypot(p.x-prev.x,p.z-prev.z)>1.35) finish();
    path.push({...p,i});
  }
  finish();
}

function plantPocket(ctx, kind) {
  const {r,config,terrain,at,plants,clear,reserve,seedFor}=ctx;
  const random=rng(seedFor(r.id+'/'+kind));
  const pad=kind==='lily', sedge=kind==='sedge', density=(pad?config.lilies:config.reeds)??1;
  if(!density) return;
  const count=Math.max(1,Math.round(r.length/(pad?8:sedge?5:6)));
  for(let j=0;j<count;j++) {
    const p=at((j+.22+.55*random())/count);
    if(!p) continue;
    let centre=null;
    const habitat=(q)=>{
      const w=terrain.waterAt(q.x,q.z), h=terrain.groundHeight(q.x,q.z);
      if(sedge) return !w && h>=r.level && h-r.level<.85 ? {h,depth:0} : null;
      if(!hasWater(w,r.body)) return null;
      return w.depth>=(pad?.5:.1) && w.depth<=(pad?2.5:1.5) ? {h,depth:w.depth} : null;
    };
    for(let k=0;k<18;k++) {
      const d=sedge?.35+random()*1.9:pad?-.9-random()*9:-.25-random()*4.6;
      const q=offset(p,d);
      if(habitat(q)) {centre=q;break;}
    }
    if(!centre) continue;
    const rush=!pad&&!sedge&&random()<.4;
    const width=.6+1.05*random(), length=1.1+2.35*random();
    const attempts=Math.ceil((pad?47:sedge?13:27)*density);
    for(let i=0;i<attempts;i++) {
      const phi=random()*TAU, rad=Math.sqrt(random());
      const q=offset({...p,...centre},Math.cos(phi)*width*rad,Math.sin(phi)*length*rad);
      const h=habitat(q);
      if(!h) continue;
      const scale=(sedge?.7:pad?.72:.85)+.43*random()+.21*(1-rad);
      const occupied=(pad?.13:sedge?.22:.18)*scale;
      if(!clear(q,occupied)) continue;
      const id=r.id+'/'+kind+'/'+j+'/'+i;
      plants.push({...q,id,body:r.body,kind:rush?'rush':kind,depth:h.depth,
        y:pad?r.level:h.h,level:r.level,scale,yaw:TAU*random(),seed:seedFor(id)});
      reserve(q,occupied);
    }
  }
}

export function placeShore({water,lake,terrain,road,trees=[],propPlan,settings={}}) {
  const shore={reaches:[],plants:[],stones:[],logs:[],banks:[],scatter:[],lengths:{}};
  const habitats=water?.bodies.filter(f=>f.shoreHabitat && lake?.lakes.some(l=>l.body===f.id))??[];
  if(!habitats.length) return shore;
  const solids=new PropFootprints();
  const reserve=(p,r)=>solids.add({x:p.x,z:p.z,r});
  for(const tree of trees) reserve(tree,tree.scale*.65+.35);
  for(const s of propPlan?.stones??[]) reserve(s,s.d*.53);
  for(const l of propPlan?.logs??[]) {
    const [x,z]=l.a, dx=l.b[0]-x,dz=l.b[1]-z, n=Math.ceil(Math.hypot(dx,dz)/.4);
    for(let i=0;i<=n;i++) reserve({x:x+dx*i/n,z:z+dz*i/n},(l.radius??.22)+.25);
  }
  const clear=(q,r)=>Math.max(Math.abs(q.x),Math.abs(q.z))+r<terrain.half &&
    !solids.intersects(q.x,q.z,r) && (road?.edgeDistanceAt?.(q.x,q.z)??Infinity)>r+.18;
  const erodedBanks=terrain.surfaceEdits?.list.flatMap(c=>c.kind==='shore' ? c.reliefCharts??[] : [])??[];
  for (const fit of habitats) {
    const {shoreHabitat:field}=fit, config=field.shore;
    for (const reach of field.reaches) {
      const at=t=>contactStation(field.station(reach.start+reach.length*t),fit.id,fit.level,terrain,erodedBanks.length?erodedBanks:null);
      let p;
      for(const t of [.5,.4,.6,.25,.75,.1,.9]) {
        p=at(t);
        if(p) break;
      }
      if(!p) continue;
      const r={...reach,...p}, seedFor=id=>shoreSeed(field.seed,id);
      shore.reaches.push(r);
      shore.lengths[r.form]=(shore.lengths[r.form]??0)+r.length;
      const ctx={...shore,r,config,terrain,at,clear,reserve,seedFor,erodedBanks};
      if(settings.logs!==false && (r.form==='peat' || r.form==='rocky'))
        layLog({...ctx,random:rng(seedFor(r.id+'/logs'))});
      if(settings.stones!==false && (r.form==='rocky'||r.form==='beach'))
        stoneBar({...ctx,random:rng(seedFor(r.id+'/stones'))});
      if(r.form==='peat'||r.form==='beach') mineralOrPeatEdge(ctx);
      if(r.form==='reedy') {
        plantPocket(ctx,'reed');
        plantPocket(ctx,'lily');
      }
      if(r.form==='reedy'||r.form==='peat') {
        plantPocket(ctx,'sedge');
        // Feed the ordinary shrub system a dry-side region. Its own terrain,
        // basal-shoot, road, prop and trunk tests govern each establishment.
        const q=offset(p,2.1), id=r.id+'/margin';
        shore.scatter.push({...q,id,species:r.form==='peat'?'bilberry':'willow',form:'mixed',radius:2.4,
          size:r.form==='peat'?.74:.64,count:r.form==='peat'?4:2,seed:seedFor(id)});
      }
    }
  }
  return shore;
}
