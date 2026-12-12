// A continuous chart cut from a terrain surface. The toe and crest sample
// the host's grade along parallel lines. The rows between them run across
// the floor, up the recess, under the brow, over its nose and onto the turf.
// The grid remains indexed in chart space even where its XZ projection folds.
import {simulateBankErosion} from './bankErosion.js';
import {noise3} from './props/propMesh.js';

const saturate = x => Math.max(0, Math.min(1, x));
const smooth = (a,b,x) => {
  const t = saturate((x-a)/(b-a));
  return t*t*(3-2*t);
};
const knots = [0,.16,.28,.40,.50,.61,.70,.78,.88,1];

// Monotone cubic interpolation through the section landmarks. Zeroing the
// derivative at a reversal rounds the brow without overshooting its face.
function slope(a,b) { return a*b>0 ? 2*a*b/(a+b) : 0; }
function spline(values,i,t) {
  const span=knots[i+1]-knots[i], d=(values[i+1]-values[i])/span;
  const left=i===0 ? d : slope(d,(values[i]-values[i-1])/(knots[i]-knots[i-1]));
  const right=i===values.length-2 ? d : slope(d,(values[i+2]-values[i+1])/(knots[i+2]-knots[i+1]));
  const u=(t-knots[i])/span, v=1-u;
  return v*v*(1+2*u)*values[i]+u*u*(3-2*u)*values[i+1]+span*u*v*(v*left-u*right);
}

// Ambient visibility across a section through the actual curled profile.
// An infinitely long straight bank reduces the cosine-weighted hemisphere
// integral to cos(angle) along this section. The finite end taper admits
// additional light, as does indirect light from the opposite bank.
function sectionOpenness(points,i) {
  if(i===0 || i===points.length-1)return 1;
  const [x,y]=points[i], a=points[i-1], b=points[i+1];
  const dx=b[0]-a[0], dy=b[1]-a[1], length=Math.hypot(dx,dy);
  if(length<1e-6)return 1;
  const tx=dx/length,ty=dy/length;
  let visible=0,total=0;
  for(let k=0;k<16;k++) {
    const angle=Math.PI*((k+.5)/16-.5), w=Math.cos(angle), u=Math.sin(angle);
    const rx=-ty*w+tx*u, ry=tx*w+ty*u;
    let blocked=false;
    for(let j=1;j<points.length;j++) {
      if(j===i || j===i+1)continue;
      const [x0,y0]=points[j-1], [x1,y1]=points[j];
      const sx=x1-x0,sy=y1-y0,det=rx*sy-ry*sx;
      if(Math.abs(det)<1e-8)continue;
      const ox=x0-x,oy=y0-y;
      const distance=(ox*sy-oy*sx)/det, v=(ox*ry-oy*rx)/det;
      if(distance>.003 && v>=0 && v<=1){blocked=true;break;}
    }
    if(!blocked)visible+=w;
    total+=w;
  }
  return .34+.66*visible/total;
}

// A root mat can bridge a scoured hollow until part of the bank fails.
// Along each reach, two failure scars cut across the brow at an oblique
// angle. Material from those failures occupies the foot of the same mesh.
function erodedSection(s, t, rise, width, length, projection, thickness, seed) {
  const scale=Math.min(1,rise/2.5,width/3.5);
  const a=s/length;
  const noise=(u,v,k)=>noise3(u,v,.37,seed+k)-.5;
  const mass=noise(.58*s,.3,1), fracture=noise(1.65*s,.5,2);
  const shift=scale*(.48*mass+.18*fracture);
  const fissure=a+(shift+.65*(t-.62))/length;
  const scar=(center,left,right)=>{
    const d=fissure-center;
    return 1-smooth(.16,1,Math.abs(d)/(d<0 ? left : right));
  };
  const west=scar(-.205,.155,.137);
  const east=scar(.282,.11,.14);
  const failed=Math.max(west,east);
  const openEnds=Math.max(smooth(.34,.48,-a),smooth(.395,.49,a));
  const slump=Math.max(failed,openEnds);
  const support=1-slump;
  const scour=noise(.29*s,1.3,3);
  // An older low shear plane crops out at one end. At the opposite
  // end the scoured foot fills with fines, leaving only a shallow notch.
  const lowerBed=smooth(.032,.26,-a);
  const filledEnd=smooth(.14,.31,a);
  const flank=Math.max(lowerBed,filledEnd);
  const back=width*(.785+.10*scour-.13*lowerBed-.06*filledEnd)+shift;
  const reach=Math.min(.74*back,projection*(1-.80*lowerBed-.92*filledEnd)*(1.02+.52*scour+.29*mass+.14*fracture));
  const nose=back-reach;
  const brow=rise*(1-.42*lowerBed-.19*filledEnd)-scale*(.095+.23*mass+.11*fracture);
  const cap=Math.min(.58*rise,thickness*(.70+.64*mass+.33*fracture+.27*filledEnd));
  const ceiling=brow-cap;

  // Standing bay: the bed banks up unevenly against its rear wall. The
  // underside rises toward the daylight at the broken end of the mat.
  const inside=[0, .34*back, .73*back, .93*back, back, back-.17*reach,
    nose+.09*reach, nose, .45*nose+.55*width, width];
  const high=[0, .017*rise, (.06+.09*filledEnd)*rise, (.19+.12*filledEnd)*rise, .59*ceiling, ceiling-.12*cap,
    ceiling+.12*cap, brow-.05*cap, brow+.10*cap+(rise-brow)*.50, rise];

  // Failed bay: the top is lower and landward; at its foot the detached
  // soil has rotated down and is banked against the underlying bed.
  const apron=width*(.25+.12*mass+.08*scour+.15*east);
  const setback=width*(.76+.08*scour);
  const fallen=[0,.47*apron,apron,apron+.16*width,apron+.27*width,
    setback-.06*width,setback,setback+.035*width,.92*width,width];
  // One toe receives an angled turf block. The other receives a broad
  // wash of finer sediment with the headwall exposed above it.
  const block=west*(.65+.6*mass);
  const low=[0,.018*rise,(.07+.10*block)*rise,(.14+.24*block)*rise,(.24+.05*block)*rise,
    (.40+.06*east)*rise,.61*rise,.74*rise,.88*rise,rise];
  let i=0;
  while(i<knots.length-2 && t>knots[i+1]) i++;
  let radial=support*spline(inside,i,t)+slump*spline(fallen,i,t);
  let h=support*spline(high,i,t)+slump*spline(low,i,t);

  // Localised ribs stand between runoff channels. A slender resistant bed
  // steps forward only where the bank still contains that layer.
  const envelope=smooth(.08,.30,t)*(1-smooth(.84,.98,t));
  const lip=smooth(.51,.68,t)*(1-smooth(.83,.96,t));
  const gullies=noise(1.22*s+.45*h,h*.42,4);
  const crumb=noise(3.35*s+.33*h,h*2.7+radial*.3,5);
  const seam=h-rise*(.42+.19*scour)-.08*mass;
  const bed=(1-smooth(.03,.16,Math.abs(seam)))*smooth(-.2,.19,mass+.17*scour);
  const chute=smooth(.08,.35,gullies)*(.14+.24*flank);
  radial+=scale*envelope*(.37*gullies+.15*crumb-.19*bed+chute);
  h+=scale*(envelope*(.105*crumb+.06*gullies)+lip*(.16*fracture+.095*crumb));
  h+=scale*slump*envelope*(.20*noise(1.7*s,3*radial,6)-.28*chute);
  return [radial,h];
}

export function createCliffChart({id, toe, outward, width, length, projection, thickness, seed=0, eroded=false, erosion=null, flowAt=null}) {
  const norm=Math.hypot(...outward);
  if (!(norm>0 && width>0 && length>0 && projection>=0 && thickness>0)) throw new RangeError('Invalid cliff dimensions or direction');
  const nx=outward[0]/norm,nz=outward[1]/norm, tx=-nz,tz=nx;
  const phase=(seed%1231)*.517, half=length/2;
  const centerX=toe[0]-.5*width*nx,centerZ=toe[1]-.5*width*nz;
  const ex=half*Math.abs(tx)+.5*width*Math.abs(nx),ez=half*Math.abs(tz)+.5*width*Math.abs(nz);
  const bounds={id,minX:centerX-ex,maxX:centerX+ex,minZ:centerZ-ez,maxZ:centerZ+ez};

  function chartWeight(x,z,pad=0) {
    const dx=x-toe[0],dz=z-toe[1], r=-dx*nx-dz*nz, s=dx*tx+dz*tz;
    return projection>0 && Math.abs(s)<=half+pad && r>=-pad && r<=width+pad;
  }
  function surfaceMask(x,z) {
    const dx=x-toe[0],dz=z-toe[1], r=(-dx*nx-dz*nz)/width, s=Math.abs(dx*tx+dz*tz)/half;
    return smooth(0,.27,1-s)*smooth(.04,.25,r)*smooth(1,.84,r);
  }
  function section(x,y,z,datum,event,survey) {
    const dx=x-toe[0],dz=z-toe[1], s=dx*tx+dz*tz, r=-dx*nx-dz*nz, t=r/width;
    if (t<=0 || t>=1 || Math.abs(s)>=half || !projection) return null;
    const [floor,crest]=datum(s), rise=crest-floor;
    // Keep an uncut grade where the host bank runs out into a flat.
    const blend=smooth(.15,.55,rise)*smooth(0,.27,1-Math.abs(s)/half)
      *smooth(0,.13,t)*smooth(1,.88,t);
    if (!blend) return null;
    if(event) {
      const soil=event.sample(s,t);
      if (survey) {
        if (!(soil.disturbance>0)) return null;
        const offset=blend*soil.deltaRadial;
        return [x-nx*offset,y+blend*soil.deltaHeight,z-nz*offset];
      }
      const offset=blend*(soil.radial-r);
      return [x-nx*offset,y+blend*(floor+soil.height-y),z-nz*offset];
    }
    if(eroded) {
      const [inland,up]=erodedSection(s,t,rise,width,length,projection,thickness,seed);
      const offset=blend*(inland-r);
      return [x-nx*offset,y+blend*(floor+up-y),z-nz*offset];
    }
    const broad=Math.sin(.64*s+phase), pocket=Math.sin(1.47*s+.6*broad-phase);
    const back=width*(.79+.032*broad+.015*pocket);
    const reach=Math.min(projection,.78*back)*(.90+.10*broad+.07*pocket);
    const nose=back-reach;
    const thick=Math.min(.64*rise,thickness*(1+.14*pocket-.08*broad));
    const cheek=rise-thick;
    // Bedding runs obliquely through the face. The recess varies along
    // strike and has a small talus apron where the wall meets the floor.
    const ridge=.042*Math.sin(2.4*s+phase+5.1*t)+.023*Math.sin(4.5*s-phase-8*t);
    const radial=[0,.44*back,.85*back,.96*back,back,back-.28*reach,
      nose+.08*reach,nose,.5*(nose+width),width];
    const heights=[0,.018*rise,.050*rise,.28*rise,.80*cheek,cheek,
      cheek+.15*thick,rise-.36*thick,rise+.016*broad,rise];
    let i=0;
    while(i<knots.length-2 && t>knots[i+1]) i++;
    const tissue=smooth(.18,.42,t)*(1-smooth(.83,.99,t));
    const offset=blend*(spline(radial,i,t)-r+ridge*tissue);
    const formed=floor+spline(heights,i,t)+tissue*(.036*pocket+.022*Math.sin(3.1*s+9*t));
    return [x-nx*offset,y+blend*(formed-y),z-nz*offset];
  }
  const station=(s,heightAt)=>{
    const x=toe[0]+tx*s,z=toe[1]+tz*s;
    return [heightAt(x,z),heightAt(x-nx*width,z-nz*width)];
  };
  // Preview and terrain construction may use different host grades.
  const prepared = new WeakMap();
  function prepare(heightAt) {
    if (erosion && prepared.has(heightAt)) return prepared.get(heightAt);
    // Smooth only the reference lines. Every outer chart boundary retains
    // its original terrain vertex so adjacent faces weld at both LODs.
    const n=Math.max(2,Math.ceil(length/.24)), samples=[];
    for(let i=0;i<=n;i++) samples.push(station(-half+i*length/n,heightAt));
    function datum(s) {
      const q=saturate((s+half)/length)*n, i=Math.min(n-1,Math.floor(q)), u=q-i;
      const a=samples[i],b=samples[i+1];
      return [a[0]+u*(b[0]-a[0]),a[1]+u*(b[1]-a[1])];
    }
    let survey=null;
    if(erosion?.substrate==='graded') {
      if (!flowAt) throw new TypeError('Graded bank erosion requires the incoming channel geometry');
      const ns=Math.ceil(length/.10),nr=Math.ceil(width/.08);
      const height=new Float64Array((ns+1)*(nr+1)),flow=[];
      const xz=(s,r)=>[toe[0]+tx*s-nx*r,toe[1]+tz*s-nz*r];
      for(let j=0;j<=ns;j++) {
        const s=(j/ns-.5)*length;
        for(let k=0;k<=nr;k++)height[j*(nr+1)+k]=heightAt(...xz(s,k/nr*width));
        flow.push(flowAt(...xz(s,0)));
      }
      function along(s){const q=saturate(s/length+.5)*ns;const j=Math.min(ns-1,Math.floor(q));return [j,q-j];}
      survey=Object.freeze({ns,nr,width,length,xz,height(s,r) {
        const [j,v]=along(s),q=saturate(r/width)*nr,i=Math.min(nr-1,Math.floor(q)),u=q-i,k=j*(nr+1)+i;
        const a=height[k]+u*(height[k+1]-height[k]), b=height[k+nr+1]+u*(height[k+nr+2]-height[k+nr+1]);
        return a+v*(b-a);
      },flow(s) {
        const [j,v]=along(s),a=flow[j],b=flow[j+1],record={...a};
        for(const key of Object.keys(a))if(Number.isFinite(a[key]) && Number.isFinite(b[key]))record[key]=a[key]+v*(b[key]-a[key]);
        // Each tributary has its own direction. Across a switch in the
        // nearest feature, keep the full record from the closer survey row.
        if (a.tributaryId!==b.tributaryId) {
          const nearest=v<.5?a:b;
          record.tributaryId=nearest.tributaryId;
          record.tributaryBankward=nearest.tributaryBankward;
          record.tributaryDistance=nearest.tributaryDistance;
        }
        return record;
      }});
    }
    const bankDatum=survey ? s=>[survey.height(s,0),survey.height(s,width)] : datum;
    const event=erosion ? simulateBankErosion({length,width,projection,thickness,seed,datum:bankDatum,survey,...erosion}) : null;
    const map=(x,y,z)=>section(x,y,z,bankDatum,event,survey);
    if(event) {
      map.event=event;
      map.datum=bankDatum;
      if(survey)map.survey=survey;
      const layers={bedrock:1,till:2,sand:3,rootmat:4,deposit:5,block:6};
      map.materialByte=(x,z)=>{
        const dx=x-toe[0],dz=z-toe[1];
        const soil=event.sample(dx*tx+dz*tz,-(dx*nx+dz*nz)/width);
        if (survey && !(soil.disturbance>=1/31)) return 0;
        const layer=soil.layer==='block' && soil.rooted ? 7 : layers[soil.layer];
        return (layer<<5) | Math.round(31*saturate(soil.moisture));
      };
    }
    if (survey) {
      // The material atlas and crest dressing use *projected* coordinates.
      // A folded column can contain several surface parcels. Any exposed
      // facet contributes disturbance, but only the upper surface bears turf.
      const ns=survey.ns, nr=Math.ceil(width/.06);
      const damage=new Float32Array((ns+1)*(nr+1));
      const rooted=new Float32Array(damage.length);
      const project=(array,x,z)=>{
        const dx=x-toe[0],dz=z-toe[1],u=-(dx*nx+dz*nz)/width,v=.5+(dx*tx+dz*tz)/length;
        if(u<0 || u>1 || v<0 || v>1)return 0;
        const rx=nr*u,sy=ns*v,i=Math.min(nr-1,Math.floor(rx)),j=Math.min(ns-1,Math.floor(sy)),k=j*(nr+1)+i;
        const a=array[k]+(rx-i)*(array[k+1]-array[k]);
        const b=array[k+nr+1]+(rx-i)*(array[k+nr+2]-array[k+nr+1]);
        return a+(sy-j)*(b-a);
      };
      for(let j=0;j<=ns;j++) {
        const s=(j/ns-.5)*length,top=new Float64Array(nr+1).fill(-Infinity);
        let last=null;
        for(let l=0;l<=2*nr;l++) {
          const t=l/(2*nr),r=t*width,y=survey.height(s,r),[x,z]=survey.xz(s,r);
          const parcel=event.sample(s,t);
          const p=map(x,y,z),q=p ? -(p[0]-x)*nx-(p[2]-z)*nz+r : r;
          const point={r:q,y:p?p[1]:y,d:p?saturate(parcel.disturbance):0,roots:parcel.rooted??0};
          if(last && Math.abs(last.r-q)>1e-7){
            const lo=Math.max(0,Math.ceil(Math.min(last.r,q)/width*nr));
            const hi=Math.min(nr,Math.floor(Math.max(last.r,q)/width*nr));
            for(let k=lo;k<=hi;k++){
              const v=(width*k/nr-last.r)/(q-last.r),at=j*(nr+1)+k;
              damage[at]=Math.max(damage[at],last.d+v*(point.d-last.d));
              const h=last.y+v*(point.y-last.y);
              if(h>top[k]){top[k]=h;rooted[at]=last.roots+v*(point.roots-last.roots);}
            }
          }
          last=point;
        }
      }
      map.disturbanceAt=(x,z)=>project(damage,x,z);
      map.rootedAt=(x,z)=>project(rooted,x,z);
    }
    const columns=40, rows=Math.max(2,Math.ceil(length/.55));
    const visibility=new Float32Array((rows+1)*(columns+1));
    for(let j=0;j<=rows;j++) {
      const along=(j/rows-.5)*length, [bed,top]=datum(along), points=[];
      const ox=toe[0]+tx*along,oz=toe[1]+tz*along;
      for(let i=0;i<=columns;i++) {
        const u=i/columns,x=ox-nx*width*u,z=oz-nz*width*u,y=bed+(top-bed)*u;
        const p=map(x,survey ? survey.height(along,width*u) : y,z);
        points.push(p ? [-(p[0]-ox)*nx-(p[2]-oz)*nz,p[1]] : [width*u,y]);
      }
      for(let i=0;i<=columns;i++) visibility[j*(columns+1)+i]=sectionOpenness(points,i);
    }
    map.openness=(x,z)=>{
      const dx=x-toe[0],dz=z-toe[1];
      const u=saturate(-(dx*nx+dz*nz)/width)*columns, v=saturate(.5+(dx*tx+dz*tz)/length)*rows;
      const i=Math.min(columns-1,Math.floor(u)),j=Math.min(rows-1,Math.floor(v)), k=j*(columns+1)+i;
      const a=visibility[k]+(u-i)*(visibility[k+1]-visibility[k]);
      const b=visibility[k+columns+1]+(u-i)*(visibility[k+columns+2]-visibility[k+columns+1]);
      return a+(v-j)*(b-a);
    };
    if(event) prepared.set(heightAt,map);
    return map;
  }
  return {id,toe:toe.slice(),outward:[nx,nz],width,length,projection,thickness,seed,eroded,erosion,bounds,contains:chartWeight,surfaceMask,
    map:(x,y,z,heightAt)=>erosion ? prepare(heightAt)(x,y,z) : section(x,y,z,s=>station(s,heightAt)),prepare};
}
