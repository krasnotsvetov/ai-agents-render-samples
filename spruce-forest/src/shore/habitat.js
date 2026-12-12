// Reaches follow the arc length of the fitted contour. The same field drives
// the bank substrate, dry vegetation and the positions of waterline objects.
import {rng, clamp} from '../treeMath.js';
import {fields, finite, seed32} from '../documentFields.js';
import {validateErodedBanks} from './erodedBank.js';

export const shoreForms = ['rocky', 'reedy', 'peat', 'beach'];
export const defaultShoreWeights = Object.freeze({rocky: 1, reedy: 1, peat: .85, beach: .65});
const densities = ['reeds', 'lilies', 'boulders', 'logs'];

export function validateShore(shore, path, bog) {
  fields(shore, path, bog ? ['width', 'lobes'] : ['width', 'lobes', 'seed', 'forms', 'erodedBanks', ...densities]);
  if ('width' in shore) finite(shore.width, path + '.width', 0, 30);
  if ('lobes' in shore) finite(shore.lobes, path + '.lobes', 0, 1);
  if ('seed' in shore) seed32(shore.seed, path + '.seed');
  if ('forms' in shore) {
    fields(shore.forms, path + '.forms', shoreForms);
    for (const [k,v] of Object.entries(shore.forms)) finite(v, path + '.forms.' + k, 0);
  }
  for (const k of densities) if (k in shore) finite(shore[k], path + '.' + k, 0, 2);
  // Optional short eroded soil banks on this shore (src/shore/erodedBank.js).
  if ('erodedBanks' in shore) validateErodedBanks(shore.erodedBanks, path + '.erodedBanks');
}

export function shoreSeed(seed, key) {
  for (let i=0; i<key.length; i++) seed=Math.imul(seed^key.charCodeAt(i),16777619);
  return seed|0;
}

function shoreRing(points) {
  const arc=[0], n=points.length;
  for (let i=0; i<n; i++) {
    const [x,z]=points[i], [u,v]=points[(i+1)%n];
    arc.push(arc[i]+Math.hypot(u-x,v-z));
  }
  const length=arc[n];
  function xy(s) {
    s=((s%length)+length)%length;
    let lo=0, hi=n;
    while (lo+1<hi) {
      const mid=(lo+hi)>>1;
      if (arc[mid]<=s) lo=mid;
      else hi=mid;
    }
    const a=points[lo], b=points[(lo+1)%n], t=(s-arc[lo])/(arc[lo+1]-arc[lo] || 1);
    return [a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];
  }
  return {length, at(s) {
    const [x,z]=xy(s), a=xy(s-.65), b=xy(s+.65);
    const dx=b[0]-a[0], dz=b[1]-a[1], h=Math.hypot(dx,dz)||1;
    return {x,z,nx:dz/h,nz:-dx/h};
  }};
}

// Pre-index only the narrow strip. Even a very long shore costs O(perimeter)
// at build time and requires no search through all reaches per terrain vertex.
function nearbyField(reaches, station) {
  const pitch=5, bins=new Map(), key=(ix,iz)=>ix*131072+iz;
  for (const r of reaches) {
    const n=Math.ceil(r.length/1.1),ds=r.length/n;
    for(let i=0;i<n;i++) {
      const {x,z}=station(r.start+(i+.5)*r.length/n),point={x,z,r,ds};
      const ix=Math.floor(x/pitch),iz=Math.floor(z/pitch);
      for(let j=iz-1;j<=iz+1;j++) for(let k=ix-1;k<=ix+1;k++) {
        const id=key(k,j);
        let bucket=bins.get(id);
        if(!bucket)bins.set(id,bucket=[]);
        bucket.push(point);
      }
    }
  }
  function nearest(x,z) {
    const rows=bins.get(key(Math.floor(x/pitch),Math.floor(z/pitch)));
    let best=null, dist=25;
    if (rows) for (const p of rows) {
      const d=(p.x-x)**2+(p.z-z)**2;
      if(d<dist) { best=p.r; dist=d; }
    }
    return best;
  }
  // Integrate the four materials over a small neighbourhood of the fitted
  // contour. The compact cubic weight has zero slope at its support edge.
  // Arc-length quadrature keeps short reaches and coves in proportion.
  function mixAt(x,z) {
    const rows=bins.get(key(Math.floor(x/pitch),Math.floor(z/pitch)));
    if (!rows) return null;
    const mix={rocky:0,reedy:0,beach:0,peat:0};
    let total=0;
    for (const p of rows) {
      const dx=x-p.x,dz=z-p.z,k=1-(dx*dx+dz*dz)/16;
      if(k<=0)continue;
      const weight=p.ds*k*k*k;
      mix[p.r.form]+=weight;
      total+=weight;
    }
    if(!total)return null;
    for(const form of shoreForms)mix[form]/=total;
    return mix;
  }
  return {nearest,mixAt};
}

export function fitShoreHabitat(fit, shore={}, baseHeight) {
  if (fit.type==='bog' || !fit.outline.length) return null;
  const weights=shore.forms??defaultShoreWeights;
  const keys=shoreForms.filter(f=>weights[f]>0);
  if (!keys.length) return null;
  const ring=shoreRing(fit.outline), seed=shoreSeed(shore.seed??fit.seed,fit.id);
  const random=rng(seed), n=Math.max(1,Math.min(180,Math.round(ring.length/14)));
  const spans=Array.from({length:n},()=>.65+.70*random());
  const unit=ring.length/spans.reduce((a,b)=>a+b), reaches=[];
  let start=random()*ring.length;
  for (let i=0; i<n; i++) {
    const length=spans[i]*unit, p=ring.at(start+length*.5);
    const {x,z,nx,nz}=p, bank=fit.zones.at(x,z).bank;
    const slope=(baseHeight(x+nx*3,z+nz*3)-baseHeight(x-nx*2,z-nz*2))/5;
    let fetch=0;
    for(const angle of [-.65,0,.65]) {
      const dx=nx*Math.cos(angle)-nz*Math.sin(angle), dz=nz*Math.cos(angle)+nx*Math.sin(angle);
      for(let d=1;d<65 && fit.inside(x-dx*d,z-dz*d);d+=2) fetch+=2/3;
    }
    const exposed=clamp(fetch/55), steep=clamp(Math.abs(slope)*6);
    const affinity={rocky:.9*steep+.85*exposed+(bank==='rock'?.55:0),
      reedy:1.55*(1-exposed)+.35*(1-steep)+(bank==='reed'?.7:0),
      peat:.7*(1-exposed)+.6*steep+(bank==='plain'?.45:0),
      beach:.85*exposed+.9*(1-steep)+(bank==='sand'?.55:0)};
    const scores=Object.fromEntries(keys.map(k=>[k,affinity[k]+random()*.65]));
    reaches.push({...p,id:fit.id+'/reach/'+i,body:fit.id,start,length,level:fit.level,slope,fetch,scores});
    start+=length;
  }
  // Distribute the requested mix over available metres. Assign high affinity
  // sites first and let accumulated length steer the remaining assignments.
  const largest=Math.max(...keys.map(k=>weights[k]));
  const total=keys.reduce((s,k)=>s+weights[k]/largest,0);
  const remaining=Object.fromEntries(keys.map(k=>[k,ring.length*(weights[k]/largest)/total]));
  const ranked=reaches.flatMap(r=>keys.map(k=>({r,k,score:r.scores[k]}))).sort((a,b)=>b.score-a.score);
  for (const {r,k} of ranked) {
    if(r.form || remaining[k]<r.length*.45) continue;
    r.form=k;remaining[k]-=r.length;
  }
  for (const r of reaches) {
    if(!r.form) {const k=keys.reduce((a,b)=>remaining[a]>=remaining[b]?a:b);r.form=k;remaining[k]-=r.length;}
    delete r.scores;
  }
  const {nearest:near,mixAt}=nearbyField(reaches,ring.at);
  return {reaches,station:ring.at,near,mixAt,seed,shore,beachAt(x,z) {
    const m=mixAt(x,z);
    return m ? m.beach+.35*m.rocky : 0;
  }};
}
