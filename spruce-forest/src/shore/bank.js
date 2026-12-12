// Individual roots, shoots, gravel and wrack anchored to the finished bank.
import {DetailMesh, addNeedle, addFragment, addScannedStone, addMoss} from '../groundDebris.js';
import {PropMesh, tube} from '../props/propMesh.js';
import {clamp, rng, TAU} from '../treeMath.js';
import {addLipRoots} from '../lipRoots.js';

function shorePath(points) {
  const stations=[0];
  for(let i=1;i<points.length;i++)
    stations.push(stations[i-1]+Math.hypot(points[i].x-points[i-1].x,points[i].z-points[i-1].z));
  const length=stations.at(-1);
  function at(s) {
    s=clamp(s,0,length);
    let lo=0, hi=stations.length-1;
    while(hi-lo>1) {
      const m=(lo+hi)>>1;
      if(stations[m]<=s)lo=m;
      else hi=m;
    }
    const a=points[lo], b=points[hi], t=(s-stations[lo])/Math.max(1e-8,stations[hi]-stations[lo]);
    const nx=a.nx+(b.nx-a.nx)*t,nz=a.nz+(b.nz-a.nz)*t,n=Math.hypot(nx,nz)||1;
    return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,nx:nx/n,nz:nz/n};
  }
  return {at,length};
}

function offset(p,u) { return [p.x+u*p.nx,p.z+u*p.nz]; }

function driftLine(mesh,path,ground,R) {
  const wav=R()*TAU;
  for(let s=.07;s<path.length;s+=.07+.12*R()) {
    const p=path.at(s), strength=Math.sin(1.7*s+wav)*.35+.6;
    for(let i=0;i<Math.floor(1+strength*9);i++) {
      const d=(R()-.37)*(.28+.38*R())+.20*Math.sin(s*.64+wav);
      const [x,z]=offset(p,d);
      addScannedStone(mesh,x,z,ground,R,.008+.078*R()**2.5);
    }
    const wrack=.26+.12*Math.sin(s*.68+wav)+.05*Math.cos(s*1.41);
    const heading=Math.atan2(p.nx,-p.nz);
    for(let i=0;i<Math.floor(4+15*strength);i++) {
      const [x,z]=offset(path.at(s+(R()-.5)*.24),wrack+(R()-.5)*(.08+.27*R()));
      if(R()<.12)addFragment(mesh,x,z,ground,R,true,heading+(R()-.5)*.75);
      else addNeedle(mesh,x,z,ground,R,heading,R());
    }
  }
}

// The fine bark chart is wrapped longitudinally. Brown, wet roots retain
// their rind even where a bared arch is exposed; they are neither pale
// fracture wood nor silvered dead crown shoots.
export function rootTube(mesh,points,radii,tone,phase,level,sides=9) {
  const scale=radii[0]*2;
  tube(mesh,points,radii,sides,(j,angle,p,n,along)=>{
    const shade=tone*(.72+.28*Math.max(0,n[1]));
    return {uv:[2048+angle*scale/.54+phase,along/.54+phase*.6],
      color:[shade,clamp((level+.14-p[1])/.13),0],mat:10};
  },{shape:(j,a)=>1+.13*Math.cos(2*a+phase+j*.018)+.073*Math.sin(3*a+phase+j*.12)+.035*Math.sin(5*a-phase)});
}

// A root's open ends disappear into the measured grade. Use the lowest
// support around its radius so a steep wall cannot reveal a cut cross-section.
export function buriedEnd(ground,x,z,radius) {
  let low=ground(x,z);
  for(let k=0;k<8;k++) {
    const a=TAU*k/8;
    low=Math.min(low,ground(x+1.25*radius*Math.cos(a),z+1.25*radius*Math.sin(a)));
  }
  return low-1.25*radius-.002;
}

// A vertical offset barely enters a steep face. Express burial perpendicular
// to the local soil, then convert it to vertical metres for the heightfield.
export function seatedRootHeight(x,z,radius,burial,ground) {
  const d=radius+.02;
  const dx=(ground(x+d,z)-ground(x-d,z))/(2*d);
  const dz=(ground(x,z+d)-ground(x,z-d))/(2*d);
  return ground(x,z)-radius*burial*Math.hypot(1,dx,dz);
}

// The woody axis rounds a sharp soil crest and disappears through it.
// A slipping face can expose a shorter section farther along the same root.
function roundCrests(points) {
  for(let pass=0;pass<2;pass++) {
    const ys=points.map(p=>p[1]);
    for(let i=1;i<points.length-1;i++)
      points[i][1]=Math.min(ys[i],.25*ys[i-1]+.5*ys[i]+.25*ys[i+1]);
  }
}

// The root follows the face of the physical bank. Every centreline station
// samples finished terrain triangles, including the wet-to-dry transition.
function peatRoots(mesh,dressing,path,ground,bank,R) {
  const L=path.length;
  for(let s=.38+R()*.71; s<L-.7; ) {
    const span=Math.min(L-s-.24,1.35+R()*2.15), direction=R()<.5?1:-1;
    const phase=R()*TAU,r=.029+.046*R()**1.4;
    const across0=.46+.42*R(),across1=-.21+.28*R();
    const shoulder=.27+.08*Math.sin(phase),toe=.73+.07*Math.cos(phase);
    const knuckle=(t,center,width)=>Math.exp(-((t-center)**2)/(width*width));
    const tone=.79+.35*R();
    const count=Math.ceil(span/.09)+1,points=[],radii=[];
    const station=t=>s+span*(direction===1?t:1-t);
    const across=t=>across0*(1-t)+across1*t
      +(.08+.14*Math.cos(phase))*Math.sin(Math.PI*t)+.032*Math.sin(TAU*t+phase);
    for(let i=0;i<count;i++) {
      const t=i/(count-1), a=station(t), p=path.at(a);
      const [x,z]=offset(p,across(t));
      const crown=knuckle(t,shoulder,.14),outcrop=knuckle(t,toe,.12);
      const local=r*(1-.74*t)*(.89+.28*crown+.14*outcrop);
      const burial=1.56-1.42*crown-1.30*outcrop;
      let y=seatedRootHeight(x,z,local,burial,ground);
      if(i===0 || i===count-1)y=Math.min(y,buriedEnd(ground,x,z,local));
      points.push([x,y,z]);radii.push(local);
    }
    roundCrests(points);
    rootTube(mesh,points,radii,tone,phase,bank.level);
    if(R()<.62 && span>1.3) {
      const split=Math.round((count-1)*(shoulder+.08*(R()-.5))),f=split/(count-1);
      const child=[],radii2=[],reach=(.34+.42*R())*(R()<.4?-1:1);
      for(let i=0;i<10;i++) {
        const t=i/9,a=station(f)+direction*reach*t,p=path.at(a);
        const [x,z]=offset(p,across(f)-(.21+.21*t)*t-.064*Math.sin(Math.PI*t));
        const radius=radii[split]*(.54-.45*t);
        let y=seatedRootHeight(x,z,radius,.49+.86*t*t+.36*Math.sin(TAU*t),ground);
        if(i===9)y=Math.min(y,buriedEnd(ground,x,z,radius));
        child.push(i===0?points[split]:[x,y,z]);radii2.push(radius);
      }
      roundCrests(child);
      rootTube(mesh,child,radii2,tone*.94,phase+.24,bank.level);
    }
    s+=span*(.61+.82*R())+.24;
  }
  // Moss grows on the dry shoulder or on still-moist pockets along the
  // crest. Each shoot independently seats its base in its local triangle.
  for(let s=.25;s<L-.22;s+=.24+.42*R()) {
    const p=path.at(s), [x,z]=offset(p,.19+.42*R());
    if(ground(x,z)>bank.level+.035)
      addMoss(dressing,x,z,ground,R,.043+.08*R(),true);
  }
}

// Split a bank path where an eroded bank (src/shore/erodedBank.js) owns the
// face: its own lip roots replace the older face roots and shoulder moss.
function openRuns(bank,exclude) {
  if(!exclude)return [bank];
  const runs=[];let run=[];
  for(const p of bank.path) {
    if(exclude(p.x,p.z)){if(run.length)runs.push(run);run=[];}
    else run.push(p);
  }
  if(run.length)runs.push(run);
  return runs.map(path=>({...bank,path}));
}

export function buildBankDressing(banks,groundHeight,relief=null) {
  const roots=new PropMesh(), dressing=new DetailMesh(), rows=[], stats={};
  const charts=relief?.charts??[];
  const exclude=charts.length ? (x,z)=>charts.some(c=>c.inBank(x,z,.9)) : null;
  if(relief?.terrain)for(const chart of charts)addLipRoots(roots,chart,relief.terrain,stats,{scale:.32,probe:.2,key:'shoreLipRoots'});
  for(const whole of banks) for(const bank of openRuns(whole,whole.form==='peat'?exclude:null)) {
    if(bank.path.length<2)continue;
    const path=shorePath(bank.path);
    if(path.length<.28)continue;
    const random=rng(bank.seed);
    if(bank.form==='peat')peatRoots(roots,dressing,path,groundHeight,bank,random);
    if(bank.form==='beach')driftLine(dressing,path,groundHeight,random);
    let height=0;
    for(const p of bank.path) for(const distance of [.25,.55,1]) {
      height=Math.max(height,groundHeight(...offset(p,distance))-bank.level);
    }
    rows.push({id:bank.id,form:bank.form,length:path.length,height,level:bank.level});
  }
  return {roots:roots.finish('Exposed shore roots'),dressing:dressing.finish(),rows,stats};
}
