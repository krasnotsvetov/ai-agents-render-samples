// The same local-metre centrelines shape the wood, deposited soil and debris.
// Positive angles follow the stem's cross section, from +X towards -Z.
import {TAU,clamp,rng} from './treeMath.js';

const mix=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const bell=(x,c,w)=>{const u=(x-c)/w;return Math.exp(-u*u);};

function trace(start,end,sample) {
  const count=Math.ceil((end-start)/0.045);
  return Array.from({length:count+1},(_,i)=>{
    const t=i/count,r=mix(start,end,t);
    const {angle,width,crest}=sample(t,r);
    return {r,angle,x:r*Math.cos(angle),z:-r*Math.sin(angle),width,crest};
  });
}

function lateral(ridge,size,R,major,shoulder) {
  const start=size+.065;
  const length=major?mix(.90,1.90,R()):mix(.42,.88,R());
  const end=start+length;
  const bend=mix(-.43,.43,R()), elbow=mix(-.20,.20,R()), phase=R()*TAU;
  const bendAt=mix(.17,.48,R()), crestWidth=mix(.125,.24,R())*(major?1:.69);
  const knuckleAt=mix(.55,.78,R()), knuckleWidth=mix(.091,.19,R());
  const exposed=major && R()<.79;
  const mound=R();
  const points=trace(start,end,(t)=>{
    const angle=ridge.angle+ridge.sweep*Math.exp(-t*4)*.69
      + bend*smooth(bendAt,.96,t)+elbow*Math.sin(Math.PI*t)
      +.032*Math.sin(t*7+phase)*Math.sin(Math.PI*t);
    // Older, exposed laterals narrow into a fine trailing length beyond
    // the returning knuckle. Their lee banks use this same tapered width.
    const tipTaper=exposed ? 1-.47*smooth(knuckleAt-.23,knuckleAt+.19,t) : 1;
    const width=tipTaper*(crestWidth*(1+.18*shoulder)*(1.15-.78*t)*(1+.12*Math.sin(7*t+phase))+.018);
    // The collar dives quickly. Some crest sections rise again out of the
    // mineral horizon as a single low knuckle beyond a buried interval.
    const crest=-.069-.077*t*t+(.30+.097*mound)*(major?1:.90)*Math.exp(-t*(major?5.8:8.7))
      +(major?.038:.011)*bell(t,.26+.11*mound,.17)
      +(exposed?.145+.056*mound:.023)*bell(t,knuckleAt,knuckleWidth)
      +(exposed?.042:0)*bell(t,knuckleAt+.14,.12)
      +.108*shoulder*smooth(.0,.17,t)*(1-smooth(.39,.75,t));
    return {angle,width,crest};
  });
  return {order:0,points,start,end,major};
}

function fork(primary,R) {
  const p=primary.points[Math.floor(primary.points.length*mix(.24,.45,R()))];
  const end=p.r+mix(.52,.92,R()), swing=mix(.32,.68,R())*(R()<.5?-1:1);
  const hump=mix(.045,.12,R());
  const points=trace(p.r,end,t=>({
    angle:p.angle+swing*(1-Math.exp(-2.2*t))+ .016*Math.sin(7*t),
    width:p.width*(.63-.43*t),
    crest:mix(p.crest,-.13,t)-.050*Math.sin(Math.PI*t)
      +hump*bell(t,.52,.21),
  }));
  return {order:1,points,start:p.r,end,major:false};
}

export function sampleTrunkBase(R,seed) {
  // Preserve the crown's existing growth stream while the basal system gets
  // a separate stream for root length, curvature, forks and soil emergence.
  const height=18.45+R()*2.2, size=mix(.265,.335,R());
  const lean=[.35*(R()-.5),0,.35*(R()-.5)];
  const ridges=Array.from({length:8},(_,i)=>({
    angle:TAU*(i+(R()-.5)*.62)/8,
    reach:mix(.48,1.30,R()),sweep:(R()-.5)*.48,width:mix(.16,.27,R()),
  }));
  const phase=R()*TAU, rootR=rng(Number(seed)^0x80af97);
  const ranked=[...ridges].sort((a,b)=>b.reach-a.reach);
  const majors=new Set(ranked.slice(0,4)), retained=new Set(ranked.slice(0,6));
  const roots=[];
  for(const ridge of ridges) {
    if(!retained.has(ridge)) {ridge.reach*=.18;continue;}
    const major=majors.has(ridge);
    if(!major) ridge.reach*=.72;
    // The strongest flange continues as a low shoulder before it dives
    // into the organic horizon. Other laterals retain their buried intervals.
    const shoulder=ridge===ranked[0]?1:ridge===ranked[1]?.63:0;
    const root=lateral(ridge,size,rootR,major,shoulder);
    roots.push(root);
    if(major && rootR()<.60) roots.push(fork(root,rootR));
  }
  // Two adjacent suppressed laterals can leave the bole upright all the
  // way to the soil. Continue the stronger of their stem ridges into a
  // short buttress. It goes underground before the outer debris pockets.
  const [ridge,neighbour]=ranked.slice(6);
  const separation=Math.abs(ridges.indexOf(ridge)-ridges.indexOf(neighbour));
  let basalRoots=roots;
  if(separation===1 || separation===ridges.length-1) {
    const start=size+.04,end=start+2.9*size;
    const towards=Math.atan2(Math.sin(neighbour.angle-ridge.angle),Math.cos(neighbour.angle-ridge.angle));
    const points=trace(start,end,t=>({
      angle:ridge.angle+ridge.sweep*(1-t)*.70+.32*towards*smooth(0,.72,t),
      width:size*(.65+ridge.width)*(1-.67*t),
      crest:-.14+(.14+.83*size)*(1-t)**1.85,
    }));
    basalRoots=[...roots,{order:0,major:false,start,end,points}];
  }
  return {height,size,lean,ridges,phase,roots,basalRoots};
}

export function makeRootPaths(seed=1729) {
  return sampleTrunkBase(rng(Number(seed)),seed);
}
