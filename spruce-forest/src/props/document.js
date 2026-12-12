// Ground document section for downed stems and stones (ground.props, v1).
//
// {
//   scatter: true | false | {logs, boulders, stones},  // seeded natural set; multipliers 0..4
//   logs:   [{id?, x, z, yaw, length, radius?, decay?, butt?}],
//   stones: [{id?, x, z, diameter, moss?}]
// }
// x, z in world metres; yaw in radians (the stem runs from (x, z) toward
// (x + cos yaw, z + sin yaw)); length 3..20 m; radius is the butt radius
// 0.08..0.45 m (default 0.2); decay 1..5 (default 2); butt 'snapped' or
// 'uprooted' (default 'snapped'); stone diameter 0.05..1.6 m (>= 0.45 is a
// boulder); moss 0..1. Explicit items are seated exactly where given.
// Omitting ground.props keeps the scene's seeded set; `scatter: true` keeps
// exactly that set beside explicit items, multipliers spread it over the whole
// playable patch. A props object without `scatter` holds only its explicit
// items, so {} clears the floor of props. The natural set is planned without
// the explicit items; pieces an explicit item covers are left out, the rest
// keep their place, shape and IDs.
import {fields} from '../documentFields.js';

const fail=(path,what)=>{throw new TypeError('ground.props'+path+' '+what);};
const num=(v,path,lo,hi)=>{if(!Number.isFinite(v)||v<lo||v>hi)fail(path,`must be a number in [${lo}, ${hi}]`);return v;};
const MAX_LOGS=32, MAX_STONES=512;

export function readPropsDocument(props) {
  if(props===undefined) return {scatter:{logs:1,boulders:1,stones:1},logs:[],stones:[]};
  fields(props,'ground.props',['scatter','logs','stones']);
  const {logs=[],stones=[]}=props;
  if(!Array.isArray(logs)||logs.length>MAX_LOGS) fail('.logs',`must be an array of at most ${MAX_LOGS}`);
  if(!Array.isArray(stones)||stones.length>MAX_STONES) fail('.stones',`must be an array of at most ${MAX_STONES}`);
  let scatter={logs:0,boulders:0,stones:0};
  if(props.scatter===true) scatter={logs:1,boulders:1,stones:1};
  else if('scatter' in props && props.scatter!==false) {
    fields(props.scatter,'ground.props.scatter',['logs','boulders','stones']);
    for(const k of Object.keys(scatter)) scatter[k]=k in props.scatter?num(props.scatter[k],'.scatter.'+k,0,4):1;
  }
  const ids=new Set();
  function idOf(item,path) {
    if(!('id' in item)) return undefined;
    if(typeof item.id!=='string' || !item.id.trim() || ids.has(item.id))
      fail(path+'.id','must be a unique nonempty string');
    ids.add(item.id);
    return item.id;
  }
  const doc={scatter,
    logs:logs.map((l,i)=>{
      const p=`.logs[${i}]`;
      fields(l,'ground.props'+p,['id','x','z','yaw','length','radius','decay','butt']);
      const {yaw=0,radius=.2,decay=2,butt='snapped'}=l;
      if(butt!=='snapped'&&butt!=='uprooted') fail(p+'.butt','must be snapped or uprooted');
      if(!Number.isInteger(decay)||decay<1||decay>5) fail(p+'.decay','must be an integer 1..5');
      return {id:idOf(l,p),x:num(l.x,p+'.x',-1e4,1e4),z:num(l.z,p+'.z',-1e4,1e4),
        yaw:num(yaw,p+'.yaw',-100,100),length:num(l.length,p+'.length',3,20),radius:num(radius,p+'.radius',.08,.45),decay,butt};
    }),
    stones:stones.map((s,i)=>{
      const p=`.stones[${i}]`;
      fields(s,'ground.props'+p,['id','x','z','diameter','moss']);
      const {moss=.4}=s;
      return {id:idOf(s,p),x:num(s.x,p+'.x',-1e4,1e4),z:num(s.z,p+'.z',-1e4,1e4),
        diameter:num(s.diameter,p+'.diameter',.05,1.6),moss:num(moss,p+'.moss',0,1)};
    })};
  // Reserve named placements first. A sparse item keeps its deterministic
  // fallback ID even when a different placement has claimed its usual name.
  for(const [kind,items] of [['log',doc.logs],['stone',doc.stones]])
    items.forEach((v,i)=>{
      const prefix=kind==='stone' && v.diameter>=.45 ? 'boulder' : kind;
      if(v.id===undefined) v.id=allocatePropId(prefix+i,ids);
    });
  return doc;
}

export function allocatePropId(base,ids) {
  let id=base;
  for(let n=1;ids.has(id);n++) id=base+'-'+n;
  ids.add(id);
  return id;
}

export const plateRadius = radius => Math.min(1.5,.9+1.4*radius);

// The seed, bark displacement and final ground pitch are unknown at document
// import. Enclose the requested axis plus its decay-specific bough reach.
// Old stems keep short stubs, fresh stems retain the full branching crown.
export function propsBounds(section,{logs:logsEnabled=true,stones:stonesEnabled=true}={}) {
  const doc=readPropsDocument(section);
  const logs=logsEnabled ? doc.logs : [], stones=stonesEnabled ? doc.stones : [];
  if(!logs.length&&!stones.length) return null;
  let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
  function include(x,z,r) {
    minX=Math.min(minX,x-r); maxX=Math.max(maxX,x+r);
    minZ=Math.min(minZ,z-r); maxZ=Math.max(maxZ,z+r);
  }
  for(const l of logs) {
    const stub=[0,12.6,.504,.28,.126,.07][l.decay];
    const reach=stub+Math.max(.7,2*l.radius);
    include(l.x,l.z,reach);
    include(l.x+l.length*Math.cos(l.yaw),l.z+l.length*Math.sin(l.yaw),reach);
    // The torn root ball and lateral roots can reach beyond the nominal disc.
    if(l.butt==='uprooted') include(l.x,l.z,1.7*plateRadius(l.radius)+.2);
  }
  // Registered masters fit a sphere of radius 1.12 before uniform scaling.
  for(const s of stones) include(s.x,s.z,.56*s.diameter);
  return {minX,minZ,maxX,maxZ};
}
