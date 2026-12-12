// Runtime distance field for finite metres-based road graphs. The hierarchy
// bounds each node by its widest road so narrow and wide edges can coexist.
import {validateRoadNetwork, roadJunctions} from './roadNetwork.js';
import {networkTraffic} from './roadTraffic.js';
import {roadBed,sampleRoadProfile} from './roadProfile.js';

function hierarchy(segments) {
  if (!segments.length) return null;
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity, radius=0;
  for (const s of segments) {
    left=Math.min(left,s.x,s.endX); right=Math.max(right,s.x,s.endX);
    top=Math.min(top,s.z,s.endZ); bottom=Math.max(bottom,s.z,s.endZ);
    radius=Math.max(radius,s.edge.width*.5);
  }
  const node={left, right, top, bottom, radius};
  if (segments.length<=6) node.segments=segments;
  else {
    const splitX=right-left>bottom-top;
    segments.sort(splitX ? (a,b)=>a.x+a.endX-b.x-b.endX : (a,b)=>a.z+a.endZ-b.z-b.endZ);
    const mid=segments.length>>1;
    node.a=hierarchy(segments.slice(0,mid));
    node.b=hierarchy(segments.slice(mid));
  }
  return node;
}
function lowerBound(node,x,z) {
  const dx=Math.max(node.left-x,x-node.right,0), dz=Math.max(node.top-z,z-node.bottom,0);
  return Math.sqrt(dx*dx+dz*dz)-node.radius;
}
function fade(distance,radius) {
  const t=Math.max(0, Math.min(1,distance/radius));
  return 1-t*t*(3-2*t);
}
const noRoad=(edgeDistance,lateral)=>({edgeDistance,lateral,bed:0,wear:0,mineral:0,grassDensity:1,heightOffset:0});

export function createRoadNetwork(document,seed=1729,profile='graded') {
  const graph=validateRoadNetwork(document), junctions=roadJunctions(graph);
  const routes=new Map(), segments=[];
  const junctionRadii=new Map();
  const widths=new Map(graph.edges.map(e=>[e.id,e.width]));
  for (const j of junctions) {
    if(j.edges.length>=3) junctionRadii.set(j.point.join(','),Math.min(...j.edges.map(id=>widths.get(id)))*(profile==='woodland' ? 1.28 : .77));
  }
  const edges=graph.edges.map((source,index)=>{
    const edge={...source,index,length:0,segments:[],apronStart:junctionRadii.get(source.points[0].join(',')),
      apronEnd:junctionRadii.get(source.points.at(-1).join(','))};
    for (let i=1;i<edge.points.length;i++) {
      const [x,z]=edge.points[i-1],[endX,endZ]=edge.points[i];
      const dx=endX-x,dz=endZ-z,length=Math.hypot(dx,dz);
      if (!length) continue;
      const segment={x,z,endX,endZ,ux:dx/length,uz:dz/length,length,start:edge.length,previous:edge.segments.at(-1),edge};
      edge.segments.push(segment); segments.push(segment); edge.length+=length;
    }
    routes.set(edge.id,edge);
    return edge;
  });
  const root=hierarchy(segments.slice());
  // Every local distance minimum contributes where the bed is active. A
  // folded hairpin can have two shoulders at one point on the very same edge.
  const distances=[],advances=[],closest=[];
  let nearest=null, travel=0, best=Infinity, queryX=0,queryZ=0, collect=false;
  const shoulder=edges.reduce((max,e)=>Math.max(max,e.width*.5),1.5);
  function visit(node) {
    if (node.segments) {
      for (const s of node.segments) {
        const dx=queryX-s.x,dz=queryZ-s.z;
        const along=Math.min(s.length,Math.max(0,dx*s.ux+dz*s.uz));
        const rx=dx-along*s.ux, rz=dz-along*s.uz, radius=Math.sqrt(rx*rx+rz*rz);
        const d=radius-s.edge.width*.5, i=s.edge.index;
        if (d<best || (d===best && nearest && (i<nearest.edge.index || (i===nearest.edge.index && s.start<nearest.start)))) {
          nearest=s;travel=along;best=d;
        }
        if (collect && d<=shoulder) {
          // A clamped endpoint is a minimum on the polyline only when
          // distance increases along both adjoining segments. Its outgoing
          // segment owns the shared vertex so subdivision adds no overlays.
          if (along===s.length && s!==s.edge.segments.at(-1)) continue;
          if (along===0 && s.previous && dx*s.previous.ux+dz*s.previous.uz<0) continue;
          distances.push(radius);advances.push(along);closest.push(s);
        }
      }
      return;
    }
    const a=lowerBound(node.a,queryX,queryZ), b=lowerBound(node.b,queryX,queryZ);
    const cutoff=collect?shoulder:-Infinity;
    if (a<=b) {
      if (a<=Math.max(best,cutoff)) visit(node.a);
      if (b<=Math.max(best,cutoff)) visit(node.b);
    } else {
      if (b<=Math.max(best,cutoff)) visit(node.b);
      if (a<=Math.max(best,cutoff)) visit(node.a);
    }
  }
  function locate(x,z,profiles) {
    queryX=x;queryZ=z;collect=profiles;best=Infinity;nearest=null;
    if (profiles) distances.length=advances.length=closest.length=0;
    if(root) visit(root);
  }
  function signedRadius(x,z,s,radius) {
    return ((x-s.x)*s.uz-(z-s.z)*s.ux)<0 ? -radius : radius;
  }
  function edgeDistanceAt(x,z) {
    locate(x,z,false);
    return best;
  }
  function project(x,z) {
    locate(x,z,false);
    if (!nearest) return null;
    const s=nearest, edge=s.edge, along=s.start+travel, distance=best+edge.width*.5;
    return {edgeId:edge.id,point:[s.x+travel*s.ux,s.z+travel*s.uz],along,station:(edge.offset??0)+along,
      tangent:[s.ux,s.uz],width:edge.width,distance,lateral:signedRadius(x,z,s,distance),edgeDistance:best};
  }
  function pointAt(edgeId,along) {
    const edge=routes.get(edgeId);
    if (!edge || !Number.isFinite(along)) throw new RangeError('Expected an existing edge ID and a finite distance in metres');
    along=Math.max(0,Math.min(edge.length,along));
    let lo=0,hi=edge.segments.length-1;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (edge.segments[mid+1].start<=along) lo=mid+1; else hi=mid;
    }
    const s=edge.segments[lo], travel=along-s.start;
    return {point:[s.x+s.ux*travel,s.z+s.uz*travel], tangent:[s.ux,s.uz],along,
      station:(edge.offset??0)+along,length:edge.length,width:edge.width};
  }
  const traffic=profile==='woodland' && edges.length ? networkTraffic(seed,edges,pointAt) : null;
  function rawSample(x,z) {
    locate(x,z,true);
    if (!nearest) return noRoad(Infinity,Infinity);
    const lateral=signedRadius(x,z,nearest,best+nearest.edge.width*.5);
    const out=noRoad(best,lateral);
    let weights=0, apron=0;
    for (let i=0;i<closest.length;i++) {
      const s=closest[i],edge=s.edge,r=distances[i],a=advances[i],along=s.start+a;
      // Near the inside of a bend two adjoining chords can both have an
      // interior projection. They describe the same road section and must
      // contribute one vote to the shared grade through a junction.
      if(traffic && closest.some((other,j)=>other.edge===edge &&
        (s.previous===other || other.previous===s) &&
        (distances[j]<r || (distances[j]===r && other.start<s.start)))) continue;
      const dx=x-s.x,dz=z-s.z,perpendicular=dx*s.uz-dz*s.ux;
      // Rounded finite ends carry the wheel lines towards a soft end cap.
      // Keep the side coordinate continuous across the extension of the axis.
      const over=Math.abs(dx*s.ux+dz*s.uz-a);
      const isEnd=(a===0 && s===edge.segments[0]) || (a===s.length && s===edge.segments.at(-1));
      const cap=isEnd ? over : 0;
      const side=cap ? perpendicular : signedRadius(x,z,s,r);
      const station=(edge.offset??0)+along;
      const p=traffic ? roadBed(seed,station,side,edge.width) : sampleRoadProfile(seed,station,side,edge.width,profile);
      const support=p.support??p.bed;
      if (!support) continue;
      const endWeight=cap ? fade(cap,edge.width*.5+.8)*
        (1-(1-fade(Math.max(0,r-edge.width*.5),.8))*(1-fade(cap,.3))) : 1;
      const bed=p.bed*endWeight;
      if (!endWeight) continue;
      out.bed=Math.max(out.bed,bed);
      out.wear=Math.max(out.wear,p.wear*endWeight);
      out.mineral=Math.max(out.mineral,p.mineral*endWeight);
      out.grassDensity=Math.min(out.grassDensity,1-endWeight*(1-p.grassDensity));
      // Cross sections share a single grade. Interior samples outweigh
      // incoming feathered shoulders; intersecting lanes never add crowns.
      const weight=support*endWeight;
      const w=weight*weight;
      weights+=w;
      out.heightOffset+=p.heightOffset*endWeight*w;
      if (edge.apronStart && along<=edge.apronStart)
        apron=Math.max(apron,fade(Math.hypot(x-edge.points[0][0],z-edge.points[0][1]),edge.apronStart));
      if (edge.apronEnd && edge.length-along<=edge.apronEnd)
        apron=Math.max(apron,fade(Math.hypot(x-edge.points.at(-1)[0],z-edge.points.at(-1)[1]),edge.apronEnd));
    }
    if (weights) out.heightOffset/=weights;
    if (apron) {
      // Wheels fan out while turning. Ease the incoming ruts out over the
      // full mouth, including the branching arm's inside wheel.
      if(profile==='woodland') apron=1-(1-apron)**2;
      apron*=out.bed;
      if(traffic) out.junction=apron;
      out.heightOffset+=apron*((traffic?-.059:-.012)-out.heightOffset);
      out.grassDensity*=1-apron;
      out.mineral=Math.max(out.mineral,.87*apron);
      if(!traffic) out.wear=Math.max(out.wear,.76*apron);
    }
    return traffic && best<1.6 ? traffic.withTraffic(x,z,out) : out;
  }

  // At a trafficked junction, different wheel headings cross in the same
  // patch of soil. Keep the driven topography resolved across both directions.
  const mouths=traffic ? junctions.filter(j=>j.edges.length>=3).map(j=>{
    const [x,z]=j.point,r=1.28*Math.min(...j.edges.map(id=>widths.get(id)))+.9;
    return {x,z,endX:x,endZ:z,r,edge:{width:2*r}};
  }) : [];
  const junctionTree=hierarchy(mouths);
  function atMouth(x,z,node=junctionTree) {
    if(!node || lowerBound(node,x,z)>=0)return false;
    if(node.segments)return node.segments.some(p=>(p.x-x)**2+(p.z-z)**2<p.r*p.r);
    return atMouth(x,z,node.a)||atMouth(x,z,node.b);
  }
  // Opposing sidewalls leave a cusp if composed as point contacts. Integrate
  // the grade over a tyre contact footprint in the already disturbed apron.
  // Cache only visited 16-by-16 source patches, bounded independently of the
  // graph's extent. Every posing, stepping and material query shares the grade.
  const patches=new Map(), pitch=.145;
  let lastX=NaN,lastZ=NaN,page;
  function grade(ix,iz) {
    const x=Math.floor(ix/16),z=Math.floor(iz/16);
    if(x!==lastX || z!==lastZ) {
      const key=x+','+z;
      page=patches.get(key);
      if(!page) {
        if(patches.size>=256)patches.clear();
        page=new Float32Array(256).fill(NaN);patches.set(key,page);
      }
      lastX=x;lastZ=z;
    }
    const i=(ix&15)+16*(iz&15);
    if(Number.isNaN(page[i]))page[i]=rawSample(ix*pitch,iz*pitch).heightOffset;
    return page[i];
  }
  function weights(t) {
    const u=1-t;
    return [u*u*u/6,(4-6*t*t+3*t*t*t)/6,(4-6*u*u+3*u*u*u)/6,t*t*t/6];
  }
  function sample(x,z) {
    const bed=rawSample(x,z);
    if(!bed.junction)return bed;
    const u=x/pitch,v=z/pitch,ix=Math.floor(u),iz=Math.floor(v),wx=weights(u-ix),wz=weights(v-iz);
    let filtered=0;
    for(let j=0;j<4;j++)for(let i=0;i<4;i++)filtered+=wx[i]*wz[j]*grade(ix+i-1,iz+j-1);
    const t=Math.min(1,bed.junction*12);
    bed.heightOffset+=(filtered-bed.heightOffset)*t*t*(3-2*t);
    return bed;
  }
  // Local ring coordinates q follow a clockwise walk from (-r,-r).
  // Intersect both sides of each travel line at the transverse stations.
  function boundaryStations(side,radius) {
    const values=[];
    const sign=side<2?1:-1,axis=side%2,normalSign=axis===0?-sign:sign;
    if (!root) return values;
    const ringNormal=normalSign*radius;
    const low=axis===0?root.top:root.left, high=axis===0?root.bottom:root.right;
    if (ringNormal<low-1.7*root.radius || ringNormal>high+1.7*root.radius) return values;
    const add=q=>{ if(q> -radius+.035 && q<radius-.035) values.push(q); };
    const patches=[-1.7,-1.3,-1,-.8,-.56,-.32,0,.32,.56,.8,1,1.3,1.7];
    for (const s of segments) {
      const first=axis===0?s.z:s.x,last=axis===0?s.endZ:s.endX,reach=.85*s.edge.width;
      if(ringNormal<Math.min(first,last)-reach || ringNormal>Math.max(first,last)+reach) continue;
      for (const fraction of patches) {
        const lateral=fraction*s.edge.width*.5;
        const ox=s.x+lateral*s.uz,oz=s.z-lateral*s.ux;
        const normal=axis===0?oz:ox, dn=axis===0?s.uz:s.ux;
        const pos=axis===0?ox:oz, dq=axis===0?s.ux:s.uz;
        if (Math.abs(dn)<1e-10) {
          if (Math.abs(normal-ringNormal)<1e-6) {add(sign*pos);add(sign*(pos+dq*s.length));}
          continue;
        }
        const t=(ringNormal-normal)/dn;
        if(t>=-1e-6 && t<=s.length+1e-6) add(sign*(pos+t*dq));
      }
    }
    // A finite rounded cap can graze a ring even if its centreline ends
    // inside it. Keep transverse samples on the outward-facing semicircle.
    for (const edge of edges) for(const end of [false,true]) {
      const s=end?edge.segments.at(-1):edge.segments[0],x=end?s.endX:s.x,z=end?s.endZ:s.z;
      const dn=ringNormal-(axis===0?z:x),center=axis===0?x:z;
      for(const fraction of [.56,1,1.3,1.7]) {
        const r=fraction*edge.width*.5;
        if(Math.abs(dn)>r) continue;
        const span=Math.sqrt(r*r-dn*dn);
        for(const dq of [-span,span]) {
          const advance=axis===0?dq*s.ux+dn*s.uz:dn*s.ux+dq*s.uz;
          if(end?advance>=0:advance<=0) add(sign*(center+dq));
        }
      }
    }
    values.sort((a,b)=>a-b);
    const unique=[];
    for (const v of values) if(!unique.length || v-unique.at(-1)>.035) unique.push(v);
    return unique;
  }
  const main=edges.reduce((a,b)=>!a || b.length>a.length ? b : a,null);
  function inspect() {
    return {centerline:main?.points.map(p=>[...p])??[],width:main?.width??0,sample,...traffic};
  }
  function inspectNetwork(height) {
    return {edges:graph.edges.map(e=>({id:e.id,width:e.width,points:e.points.map(p=>[...p])})),
      junctions:junctions.map(j=>({kind:j.kind,edges:[...j.edges],pos:[j.point[0],height(...j.point),j.point[1]]}))};
  }
  // Side length of an origin-centred square enclosing every bed and
  // shoulder. A scene can extend its playable terrain mesh to this size.
  const extent=root ? 2*(Math.max(-root.left,root.right,-root.top,root.bottom)+root.radius+shoulder) : 0;
  return {...traffic,seed,profile:edges.length ? profile : undefined,extent,atMouth:junctionTree?atMouth:null,sample,edgeDistanceAt,project,pointAt,boundaryStations,inspect,inspectNetwork};
}
