import {bogRegion,inRegion} from './spatial.js';
import {finite,fields,seed32} from '../documentFields.js';
import {createRegionQuery} from '../radialRegions.js';
import {standFootprint} from '../stand.js';

const clamp=x=>Math.min(1,Math.max(0,x));
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};

export function readMireOptions(value,worldSeed) {
  if(value===undefined)return null;
  fields(value,'ground.extras.mire',['seed','strength','shrubs']);
  if ('seed' in value) seed32(value.seed,'ground.extras.mire.seed');
  if ('strength' in value) finite(value.strength,'ground.extras.mire.strength',0,1);
  if ('shrubs' in value) finite(value.shrubs,'ground.extras.mire.shrubs',0,2);
  return {seed:value.seed??worldSeed,strength:value.strength??1};
}

function hash(x,z,seed) {
  let k=Math.imul(x,0x632be5ab)^Math.imul(z,0x85157af5)^seed;
  k=Math.imul(k^(k>>>16),0x21f0aaad);
  k=Math.imul(k^(k>>>15),0x735a2d97);
  return ((k^(k>>>15))>>>0)/4294967296;
}

function noise(x,z,seed) {
  const i=Math.floor(x),j=Math.floor(z);
  const a=ramp(0,1,x-i),b=ramp(0,1,z-j);
  const lo=(1-a)*hash(i,j,seed)+a*hash(i+1,j,seed);
  const hi=(1-a)*hash(i,j+1,seed)+a*hash(i+1,j+1,seed);
  return lo*(1-b)+hi*b;
}

// Dense compact crowns break the ridge crests. Evaluate overlapping
// elliptical cushions on a jittered lattice in world metres.
function cushions(x,z,seed) {
  const u=x*.84+z*.55,v=z*.84-x*.55;
  const i=Math.floor(u/1.26),j=Math.floor(v/1.15);
  let top=0;
  for(let dz=-1;dz<=1;dz++) for(let dx=-1;dx<=1;dx++) {
    const s=i+dx,t=j+dz;
    const px=(s+.1+.8*hash(s,t,seed))*1.26;
    const pz=(t+.1+.8*hash(s,t,seed+7))*1.15;
    const r=hash(s,t,seed+13);
    const a=(u-px)/(.40+.42*r),b=(v-pz)/(.35+.35*hash(s,t,seed+27));
    top=Math.max(top,ramp(1,0,a*a+b*b)*(.45+.55*r));
  }
  return top;
}

// Filter the generator's categorical habitat boundaries over a 32 cm ground
// footprint. Cache world-lattice corners so repeated height/material/plant
// probes see the same bands. Most cells are in one habitat.
function filteredZones(bogs,fallbackSeed,worldSeed) {
  if(!bogs?.length)return null;
  const cells=new Map(),pitch=.32;
  const sites=bogs.map(bog=>({bog,region:bogRegion(bog)}));
  const outside={zone:'forest',seed:fallbackSeed};
  function corner(i,j) {
    const key=i+','+j;
    const cached=cells.get(key);
    if(cached)return cached;
    const x=i*pitch,z=j*pitch;
    let nearest=Infinity,zone='forest',seed=fallbackSeed,owner='',lagg=3,pool=Infinity;
    for(const {bog,region} of sites) {
      if(region && !inRegion(region,x,z))continue;
      const q=bog.zones.at(x,z);
      if(q && (q.d<nearest || (q.d===nearest && bog.id<owner))) {
        nearest=q.d;zone=q.zone;pool=q.dp;owner=bog.id;
        seed=bog.seed===undefined ? fallbackSeed : bog.seed^fallbackSeed^worldSeed;
        lagg=bog.zones.widths?.lagg??3;
      }
    }
    if(nearest===Infinity)return outside;
    // The lagg is a strip of transitional ground on both sides of the fit.
    // Taller sedges follow damp runs through it, and retreat at open pools.
    const rel=nearest/Math.max(.5,lagg);
    const reach=1.04+.48*noise(x*.31,z*.31,seed+311);
    const forest=ramp(-.10,reach,rel);
    const margin=(1-forest)*ramp(-Math.min(2.4,.70*lagg),0,nearest)*ramp(.3,1.1,pool);
    const entry={zone,seed,rel:Math.min(2,rel),forest,margin};
    cells.set(key,entry);
    return entry;
  }
  const seedAt=(x,z)=>corner(Math.round(x/pitch),Math.round(z/pitch)).seed;
  function weightsAt(x,z) {
    const u=x/pitch,v=z/pitch,i=Math.floor(u),j=Math.floor(v);
    const a=ramp(0,1,u-i),b=ramp(0,1,v-j);
    const weights={pool:0,mat:0,hollow:0,lawn:0,hummock:0,lagg:0,forest:0};
    // Transfer continuous cover first, leaving the categorical pool, mat
    // and inner habitats in charge of their part of each lattice corner.
    function add(c,w) {
      const forest=c.forest??1,margin=c.margin??0;
      weights.forest+=w*forest;
      weights.lagg+=w*margin;
      weights[c.zone]+=w*Math.max(0,1-forest-margin);
    }
    add(corner(i,j),(1-a)*(1-b));add(corner(i+1,j),a*(1-b));
    add(corner(i,j+1),(1-a)*b);add(corner(i+1,j+1),a*b);
    return weights;
  }
  // Signed position across the lagg (bilinear over the same corners).
  function marginAt(x,z) {
    const u=x/pitch,v=z/pitch,i=Math.floor(u),j=Math.floor(v);
    const a=u-i,b=v-j,r=c=>c.rel??2;
    return (1-b)*((1-a)*r(corner(i,j))+a*r(corner(i+1,j)))+b*((1-a)*r(corner(i,j+1))+a*r(corner(i+1,j+1)));
  }
  return {weightsAt,seedAt,marginAt};
}

// Hydrology supplies the wetness field and signed shore distance (+ on land).
// It also owns the water surface. The mire stamps only the finished land mesh.
export function makeMireField({options,hydrology,bogs,road,trees=[],worldSeed,solids,pits}) {
  if(!options?.strength || !hydrology)return null;
  const {seed,strength}=options,{bounds,wetnessAt,shoreDistanceAt}=hydrology;
  const regions=hydrology.regions??[bounds];
  const zonesField=filteredZones(bogs,seed,worldSeed);
  const zoneWeights=zonesField?.weightsAt;
  const seedAt=zonesField?.seedAt??(()=>seed);
  const marginAt=zonesField?.marginAt??null;
  const roots=standFootprint(worldSeed);
  const supports=createRegionQuery(trees.map(t=>{
    const radius=roots.reach(t)+.80;
    return {x:t.x,z:t.z,radius,feather:.65};
  }));
  function inBounds(x,z,padding=0) {
    return inRegion(bounds,x,z,padding) && regions.some(r=>inRegion(r,x,z,padding));
  }
  function sample(x,z) {
    if(!inBounds(x,z))return null;
    const wet=wetnessAt(x,z);
    let zones=zoneWeights?.(x,z);
    if(zones?.forest>1-1e-12 && hydrology.standalone?.some(r=>inRegion(r,x,z)))zones=null;
    const interior=zones ? 1-zones.forest : 0;
    if(wet<=.035 && interior<=0)return null;
    const shore=shoreDistanceAt(x,z);
    const lane=road?.edgeDistanceAt(x,z)??Infinity;
    let room=ramp(.23,1.4,lane);
    for(const hit of supports(x,z))room=Math.min(room,1-hit.opacity);
    if(room && solids?.size) {
      // contacts returns penetration of this padded query disc, in metres.
      for(const {overlap} of solids.contacts(x,z,.85))room=Math.min(room,ramp(.72,.12,overlap));
    }
    for(const pit of pits?.pits??[]) {
      const d=Math.hypot(x-pit.floor[0],z-pit.floor[1])-(pit.bounds.maxX-pit.floor[0]);
      room=Math.min(room,ramp(.12,.75,d));
    }
    const outer=zones?.forest??0;
    const envelope=zones ? interior*(.78+.22*wet) : ramp(.035,.41,wet);
    const weight=strength*envelope*room;
    if(weight<1e-8)return null;
    const localSeed=seedAt(x,z);
    const u=.91*x+.415*z,v=.91*z-.415*x;
    const drift=noise(.22*u,.31*v,localSeed+381);
    const string=noise(.47*u+.92*drift,.93*v-.78*drift,localSeed+97);
    const rise=ramp(.29,.77,.24*drift+.76*string);
    const heads=cushions(x,z,localSeed+802);
    const d=Math.max(0,shore)*(.83+.38*drift);
    // Standalone pools provide the hydrologic gradient. A fitted bog
    // supplies explicit habitat bands and widths from its landform planner.
    const mat=zones?.mat ?? ramp(-.02,.16,shore)*(1-ramp(.16,.55,d));
    const hollow=zones?.hollow ?? ramp(.1,.45,d)*(1-ramp(1.0,2.1,d));
    const lawn=zones?.lawn ?? ramp(1.0,2.1,d)*(1-ramp(3.3,5.1,d));
    const raised=zones?.hummock ?? ramp(3.3,5.1,d);
    const margin=zones?.lagg ?? 1-ramp(.04,.31,wet);
    const hummock=clamp((.69*rise+.54*heads)*(.24+.62*lawn+1.00*raised+.48*margin));
    const moss=clamp(mat*(.42+.4*heads)+ramp(-.02,.46,shore)*
      ramp(.11,.51,hummock+.22*drift+.11*lawn-.12*wet));
    // Keep an undisturbed strip around each actual pool and never lower
    // a contour. Shallow shelves still show the dark saturated substrate.
    const reliefRoom=ramp(.28,1.0,shore);
    const relief=weight*reliefRoom*(-.032+.32*hummock+.018*moss);
    const zone=shore<0?'pool':mat>.48?'mat':hollow>.48?'hollow':
      raised>.48?'hummock':margin>.5?'lagg':'lawn';
    return {seed:localSeed,weight,wetness:wet,shore,moss,hummock,relief,mat,hollow,lawn,margin,zone,outer};
  }
  function targetEdge(x,z,edge=0) {
    if(!inBounds(x,z,edge))return Infinity;
    if(edge>.7)return .65;
    const w=wetnessAt(x,z);
    if((w<=.015 && (!zoneWeights || zoneWeights(x,z).forest>.99)) || shoreDistanceAt(x,z)<-.30-edge)return Infinity;
    return .19+.08*(1-ramp(.03,.4,w));
  }
  // The relief above is fixed before triangulation. Materials and roots can
  // then read capillary wetness at the *finished* bed elevation without
  // feeding a later surface sample back into the carving pass.
  function lift(field,x,z,bed) {
    const table=hydrology.tableAt?.(x,z);
    if(!Number.isFinite(table))return field.relief;
    // Protect the finished bed around the real inundation boundary, including
    // low areas whose level contour deviates from the authored outline.
    const bank=ramp(.035,.16,bed-table);
    if(bank===0 || field.relief===0)return 0;
    // The difference between two signed distances changes by at most
    // twice the horizontal travel. Leave crossing faces, including their
    // nominally dry vertices, on the original triangulated basin.
    const spacing=hydrology.tableSeparationAt?.(x,z,bed)??Infinity;
    return field.relief*bank*ramp(.90,1.70,spacing);
  }
  function onGround(heightAt) {
    function habitat(x,z,elevation) {
      const field=sample(x,z);
      if(!field)return null;
      const levelWet=wetnessAt(x,z,elevation===undefined ? heightAt : ()=>elevation);
      const saturation=clamp(levelWet);
      const moss=clamp(field.moss-.20*Math.max(0,saturation-field.wetness)*(1-field.hummock));
      // Vertex byte for the surface shader: high nibble live moss cover,
      // low nibble the cushion/hummock crest (hollow 0 .. crest 15).
      const crest=clamp(field.hummock*(1-.55*field.margin)+.25*field.margin*(1-saturation));
      const code=(Math.round(moss*15)<<4)|Math.round(crest*15);
      return {...field,wetness:saturation,moss,crest,code};
    }
    return {seed,seedAt,marginAt,strength,bounds,regions,sample:habitat,targetEdge,inBounds};
  }
  return {seed,seedAt,marginAt,strength,bounds,regions,sample,targetEdge,inBounds,onGround,lift};
}
