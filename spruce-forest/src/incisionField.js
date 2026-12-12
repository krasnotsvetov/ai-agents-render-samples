import {simulateIncisedReach} from './incisedReach.js';

// Project each world sample onto the short piece of the resolved, meandering
// axis that owns this event. Buckets keep terrain initialization local.
export function createIncision(form, spec, frameAt, incomingHeight) {
  const {start,end,halfWidth,forcing=1}=spec;
  const length=end-start, cell=halfWidth+1;
  const frames=[],buckets=new Map();
  const key=(x,z)=>Math.floor(x/cell)+','+Math.floor(z/cell);
  const frame=s=>frameAt(Math.max(start,Math.min(end,start+s)));
  const steps=Math.ceil(length/.35);
  for(let i=0;i<=steps;i++)frames.push(frame(i*length/steps));
  for(let i=0;i<steps;i++) {
    const [x,z]=frames[i].at,[xx,zz]=frames[i+1].at;
    const dx=xx-x,dz=zz-z, sq=dx*dx+dz*dz;
    if(sq<1e-10)continue;
    const segment={x,z,dx,dz,sq,i};
    for(let gx=Math.floor((Math.min(x,xx)-cell)/cell);gx<=Math.floor((Math.max(x,xx)+cell)/cell);gx++)
      for(let gz=Math.floor((Math.min(z,zz)-cell)/cell);gz<=Math.floor((Math.max(z,zz)+cell)/cell);gz++) {
        const k=gx+','+gz;
        if(!buckets.has(k))buckets.set(k,[]);
        buckets.get(k).push(segment);
      }
  }
  function coordinates(x,z) {
    const segments=buckets.get(key(x,z));
    if(!segments)return null;
    let best=null,dd=Infinity,along=0,raw=0;
    for(const seg of segments) {
      const px=x-seg.x,pz=z-seg.z;
      const t=(px*seg.dx+pz*seg.dz)/seg.sq,v=Math.min(1,Math.max(0,t));
      const d=(px-v*seg.dx)**2+(pz-v*seg.dz)**2;
      if(d<dd){best=seg;dd=d;along=v;raw=t;}
    }
    if(!best || best.i===0 && raw<0 || best.i===steps-1 && raw>1)return null;
    const side=best.dz*(x-best.x)-best.dx*(z-best.z);
    return {s:(best.i+along)*length/steps,lateral:Math.sign(side)*Math.sqrt(dd)};
  }
  const height=(s,n)=>{
    const f=frame(s);
    return incomingHeight(f.at[0]+n*f.normal[0],f.at[1]+n*f.normal[1]);
  };
  const geometry=s=>{
    const a=frame(s-.7),b=frame(s+.7),f=frame(s);
    const ds=Math.min(length,s+.7)-Math.max(0,s-.7);
    const curvature=((b.tangent[0]-a.tangent[0])*f.normal[0]+(b.tangent[1]-a.tangent[1])*f.normal[1])/ds;
    return {halfWidth,curvature,grade:(height(Math.min(length,s+.7),0)-height(Math.max(0,s-.7),0))/ds};
  };
  const options={length,halfWidth,seed:form.r.seed,forcing,downstreamSign:form.axis.forward?1:-1,height,geometry};
  const event=simulateIncisedReach(options);
  let cx=NaN,cz=NaN,cache=null;
  function sampleWorld(x,z){
    if(x===cx && z===cz)return cache;
    cx=x;cz=z;
    const p=coordinates(x,z);
    cache=p && Math.abs(p.lateral)<halfWidth ? {...p,...event.sample(p.s,p.lateral)} : null;
    return cache;
  }
  return {id:form.id,start,end,length,halfWidth,frame,geometry,height,coordinates,sampleWorld,event,options};
}
