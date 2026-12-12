import {makeRootPaths} from './rootPaths.js';
import {scanField,scanSize,scanLimit} from './contactReliefBaked.js';
import {TAU,clamp,wrap} from './treeMath.js';

const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const empty=Object.freeze({u:0,v:0,weight:0,relief:0});
const center=[-.04456,.04709], scanSpan=1.72;
// Angular maxima of the four observed donor buttresses, sampled from the
// glTF Y surface around the median centre of the upper 22 cm of the stem.
const degrees=Math.PI/180;
const nearAxes=[17,134,207,306].map(a=>a*degrees);
const farAxes=[13,132,221,316].map(a=>a*degrees);
const harmonic=(a,b)=>2*a*b/(a+b);

function axisAt(root,r) {
  const points=root.points, u=clamp((r-root.start)/(root.end-root.start))*(points.length-1);
  const i=Math.min(Math.floor(u),points.length-2);
  return mix(points[i].angle,points[i+1].angle,u-i);
}

function sampleField(u,v) {
  const x=clamp(u*scanSize-.5,0,scanSize-1.00001);
  const y=clamp(v*scanSize-.5,0,scanSize-1.00001);
  const i=Math.floor(x),j=Math.floor(y),p=2*(j*scanSize+i);
  const a=x-i,b=y-j, row=2*scanSize;
  function channel(c) {
    return mix(mix(scanField[p+c],scanField[p+c+2],a),
               mix(scanField[p+c+row],scanField[p+c+row+2],a),b);
  }
  return {u,v,weight:channel(1)/255,relief:(channel(0)-128)*scanLimit/127};
}

// Match the four structural laterals in cyclic order. Each sector uses a
// monotone cubic with shared angular derivative, so the scan flows across
// the crest of a buttress and into the cleft on either side without a seam.
export function contactMapperForRoots(roots,size) {
  const axes=roots.filter(root=>root.major).map(root=>({root,a:wrap(axisAt(root,.46))})).sort((a,b)=>a.a-b.a);
  const gaps=axes.map(({a},i)=>wrap(axes[(i+1)%4].a-a));
  let best=Infinity,rotation=0;
  for(let turn=0;turn<4;turn++) {
    const cost=gaps.reduce((sum,gap,i)=>{
      const s=(i+turn)%4, delta=wrap(farAxes[(s+1)%4]-farAxes[s]);
      return sum+Math.log(delta/gap)**2;
    },0);
    if(cost<best) {best=cost;rotation=turn;}
  }
  // Precompute the smooth polar warp. The displacement and material use the
  // same lookup. This is a per-prototype authoring cost only.
  const nr=65,na=256,reach=1.8;
  const atlas=new Float32Array(nr*na*2);
  for(let j=0;j<nr;j++) {
    const r=reach*j/(nr-1),s=Math.max(0,r-size*.96);
    // The donor and standing stem have similar diameters. Keep the scan
    // near its measured scale; distant knuckles retain their own bark chart.
    const donorR=.345+.72*s+.047*(1-Math.exp(-4*s));
    const local=axes.map(({root,a},i)=>{
      const delta=axisAt(root,r)-axisAt(root,.46);
      return a+clamp(delta,-.32*gaps[(i+3)%4],.32*gaps[i]);
    });
    const donor=axes.map((_,i)=>{
      const k=(i+rotation)%4;
      return mix(nearAxes[k],farAxes[k],smooth(.34,.55,donorR));
    });
    const secants=local.map((a,i)=>wrap(donor[(i+1)%4]-donor[i])/wrap(local[(i+1)%4]-a));
    for(let k=0;k<na;k++) {
      const a=TAU*k/na;
      let sector=0;
      while(sector<3&&wrap(a-local[sector])>=wrap(local[sector+1]-local[sector]))sector++;
      const next=(sector+1)%4,span=wrap(local[next]-local[sector]);
      const t=clamp(wrap(a-local[sector])/span),t2=t*t;
      const d0=harmonic(secants[(sector+3)%4],secants[sector])*span;
      const d1=harmonic(secants[sector],secants[next])*span;
      const angle=donor[sector]+(3-2*t)*t2*wrap(donor[next]-donor[sector])
        +d0*t*(1-t)*(1-t)-d1*t2*(1-t);
      const idx=(j*na+k)*2;
      atlas[idx]=(center[0]+donorR*Math.cos(angle))/scanSpan+.5;
      atlas[idx+1]=(center[1]-donorR*Math.sin(angle))/scanSpan+.5;
    }
  }
  return (x,z)=>{
    const r2=x*x+z*z;
    if(r2>=reach*reach || r2<.23*.23)return empty;
    const r=Math.sqrt(r2),j=r*(nr-1)/reach,i=wrap(Math.atan2(-z,x))*na/TAU;
    const a=Math.floor(i)%na,b=Math.floor(j),p=(b*na+a)*2,q=(b*na+(a+1)%na)*2;
    const dx=i-Math.floor(i),dy=j-b;
    function axis(c) {
      return mix(mix(atlas[p+c],atlas[q+c],dx),mix(atlas[p+c+2*na],atlas[q+c+2*na],dx),dy);
    }
    const u=axis(0),v=axis(1);
    if(u<=0||v<=0||u>=1||v>=1)return empty;
    const hit=sampleField(u,v);
    hit.weight*=smooth(.23,.36,r)*(1-smooth(1.38,reach,r));
    return hit;
  };
}

export function makeContactMapper(seed=1729) {
  const base=makeRootPaths(seed);
  return contactMapperForRoots(base.roots,base.size);
}
