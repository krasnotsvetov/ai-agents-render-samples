// Bog-side ecology defaults generated from a bog body (perimeter, zones and
// seed): willow stools spaced along the lagg ring and bog bilberry on the
// hummocks, written as ordinary t55 bush scatter rules with zone filters,
// plus the share of stunted margin spruce kept by the water-body planner.
// Nothing is hand placed: the same body and seed always give the same rules.
function ringLength(ring) {
  let n=0;
  for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];n+=Math.hypot(b[0]-a[0],b[1]-a[1]);}
  return n;
}
function pointAt(ring,s) {
  for(let i=0;i<ring.length;i++) {
    const a=ring[i],b=ring[(i+1)%ring.length],l=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(l===0)continue;
    if(s<=l || i===ring.length-1){const t=Math.min(1,s/Math.max(l,1e-9));
      return {p:[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],d:[(b[0]-a[0])/l,(b[1]-a[1])/l]};}
    s-=l;
  }
}
function rand(seed) {
  let s=seed|0;
  return ()=>{s=Math.imul(s^(s>>>15),0x2c1b3c6d);s=Math.imul(s^(s>>>12),0x297a2d39);s^=s>>>15;return (s>>>0)/4294967296;};
}
// Only derived scatter carries an owner. The non-JSON key keeps saved shrub
// rules in their ordinary document format.
export const fittedBogOwner=Symbol('fitted bog owner');
export const BOG_ECOLOGY_DEFAULTS={willowSpacing:7,bilberryPerArea:1/22,marginTrees:.3};
export function bogEcology(body,options={}) {
  const o={...BOG_ECOLOGY_DEFAULTS,...options};
  const ring=body.outline??body.perimeter, seed=(body.seed??1)^0x5f3759df, random=rand(seed);
  const lagg=body.zones?.widths?.lagg??body.zones?.laggWidth??3;
  let area=0,cx=0,cz=0;
  for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length],c=a[0]*b[1]-b[0]*a[1];area+=c;cx+=(a[0]+b[0])*c;cz+=(a[1]+b[1])*c;}
  const sign=Math.sign(area);
  cx/=3*area;cz/=3*area;area=Math.abs(area/2);
  const length=ringLength(ring), scatter=[];
  // Winding gives the outward edge normal even along a concave inlet.
  const stations=Math.max(3,Math.round(length/o.willowSpacing));
  for(let k=0;lagg>0 && k<stations;k++) {
    const {p,d}=pointAt(ring,(k+.5*random())*length/stations);
    const n=[sign*d[1],-sign*d[0]];
    const off=lagg*(.35+.35*random());
    scatter.push({id:body.id+'-lagg-willow-'+k,species:'willow',x:+(p[0]+n[0]*off).toFixed(2),z:+(p[1]+n[1]*off).toFixed(2),
      radius:+(lagg*.6).toFixed(2),count:random()<.35?2:1,zones:['lagg'],size:+(.62+.3*random()).toFixed(2),
      form:'mixed',seed:(seed+k*7919)|0});
  }
  const rx=Math.sqrt(area/Math.PI);
  scatter.push({id:body.id+'-hummock-bilberry',species:'bilberry',x:+cx.toFixed(2),z:+cz.toFixed(2),radius:+(rx*1.1).toFixed(2),
    count:Math.max(4,Math.round(area*o.bilberryPerArea)),zones:['hummock'],size:.72,form:'mixed',seed:(seed^0x1b873593)|0});
  return {scatter,marginTrees:o.marginTrees,sign};
}

// A local authored rule replaces the default for its species and habitat.
// Resolve against the live fits: an editor repair can move the drawn shore,
// and disabled or infeasible bodies have no living margin.
export function withBogEcology(settings,bogs=[]) {
  const ground=settings.ground,mire=ground?.extras?.mire;
  if(!bogs.length || settings.water===false || settings.bushes===false ||
     mire?.strength===0 || mire?.shrubs===0)return settings;
  const scatter=ground?.bushes?.scatter??[];
  const ids=new Set([...scatter,...(ground?.bushes?.instances??[])].map(s=>s.id));
  const options={bilberryPerArea:BOG_ECOLOGY_DEFAULTS.bilberryPerArea*(mire?.shrubs??1)};
  const extra=[];
  for(const body of bogs) {
    if(body.type!=='bog' || !body.outline?.length)continue;
    const laggWidth=body.zones.widths.lagg;
    const authored=scatter.filter(rule=>rule.zones?.length)
      .map(rule=>({rule,distance:body.distance(rule.x,rule.z)}));
    for(const rule of bogEcology(body,options).scatter) {
      const zone=rule.zones[0];
      const reach=zone==='lagg' ? 1.3*laggWidth : 0;
      if(ids.has(rule.id) || authored.some(({rule:s,distance})=>
        s.species===rule.species && s.zones.includes(zone) && distance<=s.radius+reach))continue;
      extra.push({...rule,[fittedBogOwner]:body.id});
      ids.add(rule.id);
    }
  }
  if(!extra.length)return settings;
  return {...settings,ground:{...ground,bushes:{...ground?.bushes,scatter:[...scatter,...extra]}}};
}
