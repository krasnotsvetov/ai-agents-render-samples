import {createRegionQuery} from './radialRegions.js';
import {rng, clamp, TAU} from './treeMath.js';

const smooth = (a,b,x) => {
  const t=clamp((x-a)/(b-a));
  return t*t*(3-2*t);
};

// Use the plate belonging to the log prototype or to this authored butt.
// Its mineral face turns away from the stem. The open floor consequently
// extends backwards, with most dropped soil beside one end of the hinge.
export function createUprootPit(log,strength=1) {
  if(log.butt!=='uprooted' || !(strength>0)) return null;
  const [x,z]=log.a, dx=log.b[0]-x, dz=log.b[1]-z, length=Math.hypot(dx,dz);
  if(!length) return null;
  const c=dx/length,s=dz/length, R=rng(log.seed);
  const plate=log.own ? log.plate : 1.15*(log.scale??1);
  const halfLength=plate*(.82+.13*R()), halfWidth=plate*(1.10+.18*R());
  const side=R()<.5?-1:1, phase=TAU*R();
  const at=(u,v)=>[x+c*u-s*v,z+s*u+c*v];
  const floor=at(-.68*plate,side*(R()-.5)*.11*plate);
  const mound=at(-.13*plate,side*.95*halfWidth);
  // Field depth and mound height are fractions of the displaced plate. An
  // older pit partly fills, retaining a shallower mineral/organic bench.
  const age=1-.055*(log.decay-1);
  const depth=clamp(.24*plate+.74*log.radius,.20,.75)*age*(.91+.18*R());
  const moundHeight=depth*(.66+.20*R());
  // Covers the lobed rim and the spill at either end of the hinge.
  const reach=Math.max(1.405*Math.max(halfWidth,halfLength),
    Math.hypot(mound[0]-floor[0],mound[1]-floor[1])+Math.max(.53*halfLength,.46*halfWidth));
  const bounds={minX:floor[0]-reach,minZ:floor[1]-reach,maxX:floor[0]+reach,maxZ:floor[1]+reach};
  return {id:log.id??log.docId, butt:[x,z],direction:[c,s],floor,mound,halfLength,halfWidth,
    depth,moundHeight,side,phase,strength:clamp(strength),bounds};
}

function profile(p,x,z,padding=0) {
  const [c,s]=p.direction, dx=x-p.floor[0], dz=z-p.floor[1];
  const u=(c*dx+s*dz)/p.halfLength, v=(-s*dx+c*dz)/p.halfWidth;
  const a=Math.atan2(v,u), phase=p.phase;
  const rim=1+.069*Math.sin(3*a+phase)+.043*Math.cos(5*a-1.6*phase)+.028*Math.sin(8*a+.7*phase);
  const r=Math.hypot(u,v)/rim;
  const mx=x-p.mound[0], mz=z-p.mound[1];
  const m=Math.hypot((c*mx+s*mz)/(.53*p.halfLength),(-s*mx+c*mz)/(.46*p.halfWidth));
  // The headwall beside the lifted plate is steeper than the far, slumped
  // end. Preserve shelves under the root fingers and break the rim locally.
  const wall=1-smooth(.09+.26*smooth(-.32,.65,u),1,r);
  const split=.5+.5*Math.sin(4*a+phase)*Math.cos(3*a-.7*phase);
  const lip=(1-smooth(.025,.205,Math.abs(r-1.02)))*(.18+.82*split)*(.51+.49*smooth(-.5,.9,p.side*v));
  const spill=1-smooth(.03,1,m);
  const clod=Math.sin(9*u+3*v+phase)*Math.cos(6*v-2*u+.7*phase);
  const cut=p.depth*wall*(.965+.035*clod);
  const fill=p.moundHeight*(spill*(.94+.06*clod)+.22*lip);
  const exposure=clamp(.94*wall+.67*spill+.55*lip);
  // The hard grass mask stops at broken sod on the lip. For a finite
  // population texel, conservatively include its world-space support.
  const pad=padding/Math.min(p.halfWidth,p.halfLength);
  const stripped=r<=.97+pad*1.25 || m<=.82+pad*2.35;
  return {heightOffset:fill-cut,mineral:exposure,
    grassExclusion:stripped ? 1 : Math.max(spill,lip,wall),stripped,
    disturbed:r < 1.225+1.25*pad || m < 1+2.35*pad};
}

// A natural fall cannot pull the ground from under previously occupied
// sites. Test only nearby indexed solids, using subcells around the actual
// lobe and spoil footprint inside the broad-phase circle.
export function pitTouchesSolids(pit,solids) {
  const {minX,minZ,maxX,maxZ}=pit.bounds;
  const reach=maxX-pit.floor[0];
  if(!solids.intersects(...pit.floor,reach)) return false;
  const n=Math.ceil((maxX-minX)/.35), step=(maxX-minX)/n, r=step*Math.SQRT1_2;
  for(let i=0;i<n;i++) for(let j=0;j<n;j++) {
    const x=minX+(i+.5)*step,z=minZ+(j+.5)*step;
    if(profile(pit,x,z,r).disturbed && solids.intersects(x,z,r))return true;
  }
  return false;
}

// The stand planner can retain the descriptors for explicit windfalls and
// add the surviving natural windfalls after the trees have been planted.
export function makeUprootField(logs,disturbance=1,road=null,existingPits=[],protectedRoot=null) {
  const pits=disturbance>0 ? existingPits.concat(logs.map(l=>createUprootPit(l,disturbance)).filter(Boolean)) : [];
  const query=createRegionQuery(pits.map(p=>({x:p.floor[0],z:p.floor[1],radius:p.bounds.maxX-p.floor[0],pit:p})));
  function gradeRoom(x,z) {
    const roadRoom=road ? smooth(.10,.95,road.edgeDistanceAt(x,z)) : 1;
    if(!protectedRoot || !roadRoom) return roadRoom;
    const {radius,feather}=protectedRoot, distance=Math.hypot(x-protectedRoot.x,z-protectedRoot.z);
    return roadRoom*smooth(radius,radius+feather,distance);
  }

  function sample(x,z) {
    const hits=query(x,z);
    if(!hits.length) return null;
    const room=gradeRoom(x,z);
    if(!room) return null;
    let cut=0,fill=0,mineral=0,grassExclusion=0;
    for(const {region:{pit}} of hits) {
      const q=profile(pit,x,z);
      const w=pit.strength*room, h=w*q.heightOffset;
      cut=Math.min(cut,h);
      fill=Math.max(fill,h);
      mineral=Math.max(mineral,w*q.mineral);
      grassExclusion=Math.max(grassExclusion,w*q.grassExclusion);
    }
    return cut||fill||mineral||grassExclusion ? {heightOffset:fill+cut,mineral,grassExclusion} : null;
  }
  function grassExcluded(x,z,padding=0) {
    const hits=query(x,z,padding);
    if(!hits.length || !gradeRoom(x,z)) return false;
    return hits.some(({region:{pit}})=>profile(pit,x,z,padding).stripped);
  }
  function pitConflicts(x,z,radius) {
    return query(x,z,radius).filter(({region:{pit}})=>profile(pit,x,z,radius).disturbed)
      .map(({region:{pit}})=>pit.id);
  }
  // Report the horizontal intrusion of the proposed excavation before the
  // road's grade priority is applied. Test only authored pits near a lane.
  function roadContacts() {
    if(!road) return [];
    const contacts=[];
    for(const pit of pits) {
      const {minX,minZ,maxX,maxZ}=pit.bounds;
      if(road.edgeDistanceAt(...pit.floor)>maxX-pit.floor[0])continue;
      let overlap=0;
      for(let x=minX;x<=maxX;x+=.08) for(let z=minZ;z<=maxZ;z+=.08) {
        const d=road.edgeDistanceAt(x,z);
        if(d < -overlap && profile(pit,x,z).mineral>.015)overlap=-d;
      }
      if(overlap>0)contacts.push({id:pit.id,kind:'log',component:'pit',target:'road',overlap});
    }
    return contacts;
  }
  function targetEdge(x,z,edge=0) {
    const hits=query(x,z,edge);
    let pitch=Infinity;
    for(const {region:{pit}} of hits) {
      // Only refine the floor/rim and lateral spill. A coarse parent may
      // enclose the entire scar, so enlarge this query by its own pitch.
      const [c,s]=pit.direction, dx=x-pit.floor[0],dz=z-pit.floor[1];
      const u=(c*dx+s*dz)/pit.halfLength,v=(-s*dx+c*dz)/pit.halfWidth;
      const mx=x-pit.mound[0],mz=z-pit.mound[1];
      const m=Math.hypot((c*mx+s*mz)/(.53*pit.halfLength),(-s*mx+c*mz)/(.46*pit.halfWidth));
      const margin=1.42*edge/Math.min(pit.halfLength,pit.halfWidth);
      if(Math.hypot(u,v)>1.405+margin && m>1+2.18*margin) continue;
      const required=m<1+2.18*margin ? clamp(pit.halfLength*.10,.085,.12) : clamp(pit.halfLength*.16,.135,.19);
      pitch=Math.min(pitch,required);
    }
    return pitch;
  }
  return {pits,sample,grassExcluded,pitConflicts,roadContacts,targetEdge};
}
