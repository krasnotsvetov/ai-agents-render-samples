// Initial boundary condition for one past high-flow event. All distances in
// metres, bankward positive inland, alongFlow positive with chart strike.
// The strongest surveyed tributary jet or parent-flow deflection supplies
// the pulse; its bankward momentum decays across and along the channel.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function lobe(x) {
  if(x<=0)return 1;
  if(x>=1)return 0;
  return (1-x*x)**2;
}

export function prepareRunoff(rows,{survey,length,width,pulse='channel'}) {
  if(!survey?.flow || !survey?.height)throw Error('Bank runoff requires a local grade and channel survey');
  const sites=rows.map(row=>{
    const f=survey.flow(row.s),floor=survey.height(row.s,0);
    const rise=Math.max(0,survey.height(row.s,width)-floor);
    // The first intersections with the incoming toe and middle grade locate
    // an obstruction in the pre-event earth. A stranded upland ridge behind
    // the bank cannot supply momentum aimed at its channelward surface.
    const n=Math.max(12,Math.ceil(width/.10));
    let nose=width,mid=width,last=floor;
    for(let k=1;k<=n;k++){
      const r=width*k/n,y=survey.height(row.s,r);
      if(y>last)for(const [fraction,done] of [[.20,nose!==width],[.55,mid!==width]]) {
        const h=floor+fraction*rise;
        if(!done && last<=h && y>=h) {
          const at=width*(k-1+(h-last)/(y-last))/n;
          if(fraction===.20)nose=at;else mid=at;
        }
      }
      last=y;
      if(mid!==width && nose!==width)break;
    }
    const slope=clamp(.35*rise/Math.max(.05,mid-nose),0,6);
    return {s:row.s,flow:f,nose,slope,rise,bankward:0,main:0,feeder:0};
  });
  const direction=sites.reduce((sum,p)=>sum+(p.flow.alongFlow??0),0);
  const downstreamSign=direction===0 ? (rows.at(-1).floor<=rows[0].floor?1:-1) : Math.sign(direction);
  const q=sites.map(p=>p.s);
  let best=-1,sourceIndex=0,sourceKind='none';
  for(let i=0;i<sites.length;i++) {
    const p=sites[i],f=p.flow,w=Math.max(.15,f.channelWidth);
    // Over one measured channel width, which way does the submerged toe
    // face? Using a metric window makes the incoming incidence grid-stable.
    const radius=Math.max(1,Math.round((.5*w)*(rows.length-1)/length));
    const a=sites[Math.max(0,i-radius)],b=sites[Math.min(sites.length-1,i+radius)];
    const toeGradient=(b.nose-a.nose)/Math.max(.001,b.s-a.s);
    p.bankward=clamp((f.bankward-f.alongFlow*toeGradient)/Math.hypot(1,toeGradient),-1,1);
    const gap=Math.max(0,(f.signedOffset??f.channelDistance)+p.nose);
    const normalGrade=p.slope/Math.hypot(1,p.slope);
    // The turning angle over one channel width supplements incoming
    // incidence on an outside bend. A contacting shallow slope presents
    // a smaller projected area to the current.
    const deflection=clamp(p.bankward+Math.max(0,f.outerCurvature??0)*w,0,1);
    p.main=normalGrade*deflection*lobe(Math.max(0,gap-.5*w)/(1.65*w));
    // A transverse feeder diffuses as it crosses the main channel and can
    // only hit the face while its jet is still coherent. The feeder bank
    // (measured from the chart toe) and inland toe position bound its reach.
    if(Number.isFinite(f.tributaryDistance) && f.tributaryId) {
      const feederPath=f.tributaryDistance+p.nose;
      p.feeder=normalGrade*Math.max(0,f.tributaryBankward)*
        lobe(Math.max(0,feederPath-.5*w)/(2.15*w));
    }
    const m=Math.max(p.feeder,p.main);
    if(m>best){best=m;sourceIndex=i;sourceKind=p.feeder>=p.main?'tributary':'main';}
  }
  const src=sites[sourceIndex],w=Math.max(.15,src.flow.channelWidth);
  // One incoming event: retain the selected connected approach, not every
  // nearby feature in the editor footprint. The lateral footprint starts
  // narrower upstream and extends downstream as momentum turns along bank.
  // The supplied hydrograph sets peak event magnitude. Geometry selects
  // where that magnitude arrives. Negligible incidence carries no impulse.
  if(best<1e-6)sourceKind='none';
  const peak=pulse==='full' || sourceKind!=='none' ? 1 : 0;
  const upLength=1.55*w,downLength=2.65*w;
  const stations=sites.map((p,i)=>{
    const down=(p.s-src.s)*downstreamSign;
    const spread=lobe(Math.abs(down)/(down<0?upLength:downLength));
    const incident=sourceKind==='tributary' && p.flow.tributaryId===src.flow.tributaryId ? p.feeder :
      sourceKind==='main' ? p.main : 0;
    // Once deflected, a portion of the approaching jet is carried downstream.
    // The upstream half must be reached by the original current itself.
    const momentum=down>0 ? Math.max(incident,.66*best*lobe(down/downLength)) : incident;
    const local=sourceKind!=='none' ? peak*spread*Math.min(1,momentum/best) : 0;
    const press=pulse==='full' ? peak : local;
    // Runoff here is the spatial multiplier of the already separate delayed
    // water source in the erosion solver, sharing this event's inlet.
    const runoff=pulse==='full' ? peak : sourceKind!=='none' ? peak*spread*Math.min(1,incident/best) : 0;
    return {pressure:press,runoff,source:press===0?'dry':pulse==='full'?'full':
      down>w && momentum>incident?'downstream':sourceKind};
  });
  const ds=length/(rows.length-1);
  const sectors=[];
  for(let i=0;i<stations.length;i++) {
    const from=i===0?q[i]:q[i]-.5*ds,to=i===stations.length-1?q[i]:q[i]+.5*ds;
    const kind=stations[i].source,prior=sectors.at(-1);
    if(prior?.source===kind)prior.end=to;
    else sectors.push({source:kind,start:from,end:to});
  }
  const footprint=sectors.filter(p=>p.source!=='dry').reduce((n,p)=>n+p.end-p.start,0);
  return {stations,downstreamSign,sectors,footprint,peak,source:{kind:sourceKind,station:src.s,
    tributaryId:sourceKind==='tributary'?src.flow.tributaryId:null,channelWidth:w,nose:src.nose,
    incident:best,upstreamLength:upLength,downstreamLength:downLength}};
}
