import {TAU,sub,scale,cross,norm,clamp} from './treeMath.js';
import {surfaceSample} from './treeAxis.js';
import {contactMapperForRoots} from './contactMapper.js';

const soilFloor=-.14;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const nearAngle=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));

export function rootRelief(roots,r,angle) {
  let top=soilFloor,chartCorrection=0;
  for(const root of roots) {
    if(r>root.end || (root.order && r<root.start)) continue;
    const points=root.points;
    const index=clamp((r-root.start)/(root.end-root.start))*(points.length-1);
    const i=Math.min(points.length-2,Math.floor(index)),t=index-i;
    const a=points[i],b=points[i+1];
    const axis=a.angle+(b.angle-a.angle)*t;
    const delta=nearAngle(angle,axis);
    const width=a.width+(b.width-a.width)*t;
    // Off-centre shoulders and a rounded keel. Height always decreases
    // towards the adjacent soil, even through the bends and branch forks.
    const side=delta*r/(width*(delta<0?.84:1.16));
    if(Math.abs(side)>2.6) continue;
    const crest=a.crest+(b.crest-a.crest)*t;
    const shape=Math.exp(-1.32*Math.abs(side)**1.85);
    const y=soilFloor+(crest-soilFloor)*shape;
    if(y>top) {
      top=y;
      // Slide the axial bark chart with each bend. At the exposed crest
      // retain the same grain pitch across roots of different lengths.
      chartCorrection={delta,axisTravel:axis-points[0].angle,weight:shape};
    }
  }
  return {top,chartCorrection};
}

// The longitudinal bark distance varies across a sloping root. Bound the
// transverse pitch along its constant-V direction on each surface triangle.
// This also rejects a collapse when the two gradients become nearly parallel.
function limitBasalChart(surface,tile) {
  const sides=surface[0].length-1,rows=surface.length;
  const shift=new Float64Array(rows*sides),constraints=[];
  function limit(row0,k0,row1,k1,row2,k2) {
    const a=surface[row0][k0],b=surface[row1][k1],c=surface[row2][k2];
    const u=b.uv[0]-a.uv[0],v=b.uv[1]-a.uv[1],s=c.uv[0]-a.uv[0],t=c.uv[1]-a.uv[1];
    const arc=Math.hypot(...[0,1,2].map(j=>v*(c.p[j]-a.p[j])-t*(b.p[j]-a.p[j])));
    const exposed=smooth(-.11,-.045,(a.p[1]+b.p[1]+c.p[1])/3);
    // The below-soil sectors can absorb a phase correction at little cost.
    const required=(.012+.538*exposed)*arc/tile-(u*t-s*v);
    const ka=row0*sides+k0%sides,kb=row1*sides+k1%sides,kc=row2*sides+k2%sides;
    const da=v-t,db=t,dc=-v;
    const denom=da*da+db*db+dc*dc;
    if(denom>1e-14)constraints.push([ka,kb,kc,da,db,dc,required,1/denom]);
  }
  // The sewn upper edge stays on the shaft chart. All distal ring seams
  // share one phase correction between their two periodic vertex copies.
  for(let j=2;j<rows-1;j++)for(let k=0;k<sides;k++) {
    limit(j,k,j+1,k,j+1,k+1);limit(j,k,j+1,k+1,j,k+1);
  }
  for(let pass=0;pass<70;pass++) {
    let peak=0;
    for(let i=0;i<constraints.length;i++) {
      const [a,b,c,x,y,z,target,inverse]=constraints[pass%2?constraints.length-1-i:i];
      const shortage=target-x*shift[a]-y*shift[b]-z*shift[c];
      if(shortage<=0)continue;
      const move=shortage*inverse;
      shift[a]+=x*move;shift[b]+=y*move;shift[c]+=z*move;
      peak=Math.max(peak,shortage);
    }
    if(peak<1e-6)break;
  }
  for(let j=2;j<rows;j++)for(let k=0;k<=sides;k++)surface[j][k].uv[0]+=shift[j*sides+k%sides];
}

// The lower bole and woody laterals are one surface. Looking horizontally
// through the flare cannot reveal a tube underside. Soil occludes the buried
// valleys of this surface and exposes isolated knuckles along some paths.
export function buildRootFlare(mesh,trunk,coarse=false) {
  const count=coarse?20:trunk.nAround,split=coarse?5:6,sides=count*split;
  // Evaluate the scanned collar in its original metres, then return it to
  // the source tree scale at the same seam as the shaft.
  const growth=trunk.growth??1;
  const roots=trunk.rootPaths;
  const mapContact=contactMapperForRoots(roots,trunk.baseRadius/growth);
  const reach=Math.max(...roots.map(root=>root.end))+.07;
  const tile=TAU*trunk.baseRadius/(growth*trunk.repeats);
  const boundary=Array.from({length:sides+1},(_,i)=>{
    const join=surfaceSample(trunk,trunk.baseT,i*TAU/sides);
    return {...join,p:scale(join.p,1/growth)};
  });
  const rows=[0,.009,.023,.043,.071,.105,.15,.205];
  for(let d=rows.at(-1);d<reach;) {
    d+=coarse?.080:d<.87?.026:.046;
    if(d<reach)rows.push(d);
  }
  rows.push(reach);
  const surface=rows.map((d,row)=>boundary.map((join,k)=>{
    if(row===0)return {...join};
    const a=k*TAU/sides, x=join.p[0]+d*Math.cos(a), z=join.p[2]-d*Math.sin(a);
    const r=Math.hypot(x,z);
    const {top,chartCorrection}=rootRelief(roots,r,a);
    // Blend in metres of horizontal travel. The initial slope is inherited
    // from the actual bole normal, giving a steeper valley between buttresses.
    const radial=Math.hypot(join.n[0],join.n[2]);
    const slope=radial/Math.max(.025,join.n[1]);
    const transition=Math.max(.009,(join.p[1]-top)/Math.max(1.05,slope));
    const nominal=top+(join.p[1]-top)*Math.exp(-d/transition);
    const scan=mapContact(x,z);
    // Flatten only the sawn specimen's average radial descent. Retain the
    // real, asymmetric shoulders, cracks and pocket edges around each path.
    // Fade exactly to the regular shaft and down into the buried sheet.
    const blend=scan.weight*smooth(.0,.065,d)*smooth(-.105,-.025,nominal);
    const crest=nominal+scan.relief*blend;
    // The scan scales with the sapling above the soil. Its buried skirt
    // needs the same clearance beneath uneven litter as an adult's skirt.
    const y=crest+Math.min(0,crest)*(1/growth-1)*smooth(.015,.080,-crest);
    let u=join.uv[0];
    if(chartCorrection) {
      const {delta,axisTravel,weight}=chartCorrection;
      const du=delta*(r/tile-trunk.repeats/TAU)-axisTravel*trunk.repeats/TAU;
      u+=du*weight*smooth(.060,.28,d);
    }
    return {p:[x,y,z],n:null,uv:[u,0],color:join.color};
  }));
  const mid=(i,n)=>((i%n)+n)%n;
  const ids=[];
  for(let row=0;row<rows.length;row++) {
    const ring=surface[row];
    ids.push(new Int32Array(sides+1).fill(-1));
    for(let k=0;k<=sides;k++) {
      const s=ring[k];
      if(row) {
        const previous=surface[row-1][k];
        s.uv[1]=previous.uv[1]-Math.hypot(...sub(s.p,previous.p))/tile;
        const dr=sub(surface[Math.min(row+1,rows.length-1)][k].p,previous.p);
        const da=sub(ring[mid(k+1,sides)].p,ring[mid(k-1,sides)].p);
        s.n=norm(cross(dr,da));
      }
    }
  }
  limitBasalChart(surface,tile);
  function v(row,k) {
    const ring=ids[row];
    if(ring[k]<0) {
      const sample=surface[row][k];
      ring[k]=mesh.vertex({...sample,p:scale(sample.p,growth)},0);
    }
    return ring[k];
  }
  // The sewn upper edge has exactly the same samples as the shaft, even
  // where the finer polar grid below has four subdivisions between them.
  for(let i=0;i<count;i++) {
    const k0=i*split,k1=k0+split;
    for(let k=k0;k<k1;k++) mesh.oriented(v(0,k0),v(1,k),v(1,k+1));
    mesh.oriented(v(0,k0),v(1,k1),v(0,k1));
  }
  for(let j=1;j<rows.length-1;j++) for(let k=0;k<sides;k++) {
    // All four corners this far beneath the planting datum stay covered
    // across the playable terrain's relief. Trim this invisible wood.
    if(Math.max(surface[j][k].p[1],surface[j][k+1].p[1],
      surface[j+1][k].p[1],surface[j+1][k+1].p[1])<-.090/growth) continue;
    const a=v(j,k),b=v(j+1,k),c=v(j+1,k+1),d=v(j,k+1);
    mesh.oriented(a,b,c);mesh.oriented(a,c,d);
  }
  return boundary.filter((_,k)=>k%split===0).map(s=>({...s,p:scale(s.p,growth)}));
}

export function inspectRootJunctions(paths,growth=1) {
  return paths.map(({order,points})=>{
    const a=points[0],b=points[1];
    return {pos:scale([a.x,a.crest,a.z],growth),dir:norm([b.x-a.x,b.crest-a.crest,b.z-a.z]),
      radius:a.width*growth,kind:order?'root-fork':'root',order};
  });
}
