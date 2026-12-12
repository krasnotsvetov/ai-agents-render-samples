import {measuredShoots} from './foliage-scans.js';
import {compactCuticles} from './foliage-reduced.js';

// Spray axes grow in +Z. X spreads the laterals and +Y faces the light.
// This geometry is shared by the close mesh and the orthographic atlas baker.
export const sprayLength = 0.62;
export const sprayWidth = 0.32;
const matureScaffold={length:sprayLength,width:sprayWidth};
export const sprayScaffolds=[matureScaffold,matureScaffold,{length:.74,width:.43},{length:.38,width:.20}];
export const shortSprayVariant=3;
export const variantCount=sprayScaffolds.length;
export const atlasSize = 2048;

export function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const plus = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const minus = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const times = (a, k) => [a[0]*k, a[1]*k, a[2]*k];
const mix = (a, b, t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => times(a, 1 / (Math.hypot(...a) || 1));
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const clamp = x => Math.max(0,Math.min(1,x));
const tau = 2*Math.PI;

function path(start, end, bend) {
  const chord = minus(end,start);
  return {
    at: t => plus(plus(start,times(chord,t)),times(bend,Math.sin(t*Math.PI))),
    dir: t => unit(plus(chord,times(bend,Math.PI*Math.cos(t*Math.PI)))),
    length: Math.hypot(...chord) + 1.5*dot(bend,bend)/Math.hypot(...chord)
  };
}

class MeshWriter {
  vertices=[];
  indices=[];
  shootAxes=[];
  point(p,n,c,id,u=0,v=0) {
    const index=this.vertices.length/12;
    this.vertices.push(...p,...n,u,v,...c,id);
    return index;
  }
  finish() {
    return {vertices:Float32Array.from(this.vertices), indices:Uint32Array.from(this.indices)};
  }
}

// Largest concentric sphere at an attachment is bounded by the nearest
// triangle of the mother's actual woody surface, including bends and taper.
function triangleDistanceSquared(point,a,b,c) {
  const ab=minus(b,a),bc=minus(c,b),ca=minus(a,c);
  const pa=minus(point,a),pb=minus(point,b),pc=minus(point,c);
  const n=cross(ab,bc);
  if(dot(cross(ab,pa),n)>=0 && dot(cross(bc,pb),n)>=0 && dot(cross(ca,pc),n)>=0) {
    return dot(pa,n)**2/dot(n,n);
  }
  function edgeDistanceSquared(p,e) {
    const delta=minus(p,times(e,clamp(dot(p,e)/dot(e,e))));
    return dot(delta,delta);
  }
  return Math.min(edgeDistanceSquared(pa,ab),edgeDistanceSquared(pb,bc),edgeDistanceSquared(pc,ca));
}

function twig(writer, axis, radius, sides, rng, oldest, socket) {
  const count=oldest?14:6;
  const oldWood=oldest?[.108,.071,.044]:[.184,.105,.047];
  const newWood=[.234,.137,.057];
  const base=writer.vertices.length/12, stride=sides+1;
  const phase=rng()*tau;
  const centers=[],rings=[];
  // A new shoot emerges through a narrow insertion heel. Keep the flare
  // within the first few millimetres and retain the original crown extent.
  const heel=oldest?Math.min(.035, .004/axis.length):1/count;
  const rowAt=t=>t<heel?t/heel:t<2/count?1+(t-heel)/(2/count-heel):t*count;
  let insertionRadius=radius;
  for(let i=0;i<=count;i++) {
    const t=i===1?heel:i/count;
    const p=i===0&&socket?socket.center:axis.at(t), d=axis.dir(t);
    centers.push(p);
    const right=unit(cross([0,1,0],d)), up=cross(d,right);
    const r=radius*(1-0.64*t)*(1+(rng()-0.5)*0.07)*(oldest&&i===0?.12:1);
    if(i===0)insertionRadius=r;
    const band=(.91+.14*rng())*(.96+.12*t);
    const flush=clamp((t-.52)*2.8);
    const pigment=mix(oldWood,newWood,flush*(oldest?.56:.78));
    // Duplicate the cylindrical UV seam so a cork ridge stays at physical scale.
    for(let k=0;k<=sides;k++) {
      const u=k/sides, a=phase+u*tau;
      const n=plus(times(right,Math.cos(a)),times(up,Math.sin(a)));
      const sideTone=1+.075*Math.cos(a*3+phase+t*4)+.04*Math.sin(a*7-t*9);
      const vertex=plus(p,times(n,r));
      rings.push(vertex);
      writer.point(vertex,n,times(pigment,band*sideTone),13,u,axis.length*t+phase*.017);
      if(i<count && k<sides) {
        const a0=base+i*stride+k,a1=a0+1;
        writer.indices.push(a0,a1,a0+stride,a1,a1+stride,a0+stride);
      }
    }
  }
  const last=base+count*stride;
  for(let k=1;k+1<sides;k++)writer.indices.push(base,base+k+1,base+k,last,last+k,last+k+1);
  // The parametric skin uses the same diagonal as the indexed woody mesh.
  // Interpolation across four corners would lift attachment points off the
  // surface on bent sections where those corners are not coplanar.
  function skinAt(t,angle) {
    const u=(angle-phase)/tau;
    const column=(u-Math.floor(u))*sides;
    const row=rowAt(clamp(t));
    const i=Math.min(count-1,Math.floor(row)),k=Math.min(sides-1,Math.floor(column));
    const a=base+i*stride+k;
    const du=column-k,dv=row-i;
    const lower=du+dv<=1;
    const origin=lower?a:a+stride+1;
    const across=lower?a+1:a+stride;
    const along=lower?a+stride:a+1;
    const wu=lower?du:1-du,wv=lower?dv:1-dv;
    const data=writer.vertices;
    const point=[0,0,0];
    for(let j=0;j<3;j++){
      point[j]=(1-wu-wv)*data[12*origin+j]+wu*data[12*across+j]+wv*data[12*along+j];
    }
    return point;
  }
  function junctionAt(t) {
    const row=rowAt(clamp(t)),i=Math.min(count-1,Math.floor(row));
    const center=mix(centers[i],centers[i+1],row-i);
    let distanceSquared=Infinity;
    for(let j=0;j<count;j++)for(let k=0;k<sides;k++) {
      const a=j*stride+k;
      const p=rings[a],q=rings[a+1],r=rings[a+stride],s=rings[a+stride+1];
      distanceSquared=Math.min(distanceSquared,triangleDistanceSquared(center,p,q,r),
        triangleDistanceSquared(center,q,s,r));
    }
    // Leave room for the parent's wood around the entire child rim. The
    // distance to each end plane also bounds attachments near the cut ends.
    const endClearance=Math.min(Math.abs(dot(minus(center,centers[0]),axis.dir(0))),
      Math.abs(dot(minus(center,centers[count]),axis.dir(1))));
    return {center,radius:.80*Math.min(Math.sqrt(distanceSquared),endClearance)};
  }
  return {insertionRadius,skinAt,junctionAt};
}

// A shed needle leaves a persistent woody pulvinus. Each of its four
// basal corners samples the supporting surface at its own axial position.
function woodyPeg(writer,axis,skinAt,t,az,halfWidth) {
  const d=axis.dir(t),h=unit(cross([0,1,0],d)),v=cross(d,h);
  const outward=plus(times(h,Math.cos(az)),times(v,Math.sin(az)));
  const across=cross(d,outward),skin=skinAt(t,az);
  const twigRadius=Math.max(.00025,Math.hypot(...minus(skin,axis.at(t))));
  const angle=Math.min(.57,.74*halfWidth/twigRadius);
  const length=halfWidth/axis.length,base=writer.vertices.length/12;
  const u=az/tau-Math.floor(az/tau),uvY=t*axis.length;
  for(const [delta,turn] of [[-2.1,0],[-.2,angle],[.88,0],[-.2,-angle]]) {
    const t0=clamp(t+delta*length),p=skinAt(t0,az+turn);
    const n=unit(plus(times(h,Math.cos(az+turn)),times(v,Math.sin(az+turn))));
    writer.point(minus(p,times(n,.27*halfWidth)),n,[.105,.065,.037],13,u,uvY);
  }
  const height=Math.min(.00095,1.35*halfWidth);
  const scar=plus(plus(skin,times(outward,height)),times(d,.39*halfWidth));
  const crown=[[-.62,0],[.25,.36],[.25,-.36]];
  for(const [along,side] of crown) {
    const p=plus(plus(scar,times(d,along*halfWidth)),times(across,side*halfWidth));
    writer.point(p,unit(plus(outward,times(d,.31))),[.186,.121,.073],13,u,uvY+height);
  }
  const indices=[0,1,4,1,5,4,1,2,5,2,6,5,2,3,6,3,4,6,3,0,4,4,5,6,0,2,1,0,3,2];
  for(const i of indices) writer.indices.push(base+i);
}

function shedNeedleCushions(writer,axis,radius,bareEnd,skinAt) {
  if(writer.compact)return;
  const count=Math.floor(axis.length*bareEnd*245);
  for(let k=0;k<count;k++) {
    const t=bareEnd*(k+.33)/count,az=k*2.39996323+axis.length*68;
    woodyPeg(writer,axis,skinAt,t,az,Math.min(.00067,radius*(1-.64*t)*.34));
  }
}

// A measured blade is seated at its photographed azimuth. Its midsection,
// tip and broad ridge rotate together in the local frame of the curved twig.
function scannedBlade(writer,axis,t,skinAt,row,roll,mirror,pigment,vigor) {
  const d=axis.dir(t),h=unit(cross([0,1,0],d)),v=cross(d,h);
  const x=times(plus(times(h,Math.cos(roll)),times(v,Math.sin(roll))),mirror);
  const y=plus(times(h,-Math.sin(roll)),times(v,Math.cos(roll)));
  function local(values,i) {
    return plus(plus(times(x,values[i]),times(y,values[i+1])),times(d,values[i+2]));
  }
  const radial=unit(plus(times(x,row[1]),times(y,row[2])));
  const angle=Math.atan2(dot(radial,v),dot(radial,h));
  const skin=skinAt(t,angle);
  const w=row[12]*vigor*.001;
  const root=plus(skin,times(radial,.78*w));
  const scale=.001*vigor;
  const base=writer.vertices.length/12;
  // A woody heel extends down the mother twig and meets the green basal ring.
  const heelT=Math.max(.25*t,t-2.7*w/axis.length);
  const heel=minus(skinAt(heelT,angle),times(radial,.40*w));
  writer.point(heel,radial,[.113,.081,.039],2,.5,0);
  // The cuticle mesh comes from the same measured blade as the compact
  // ranks. Each vertex holds its scan offset in .01 mm, normal and tissue UV.
  const [scan,indices]=writer.compact?compactCuticles.get(row):[row[19],row[20]];
  for(let i=0;i<scan.length;i+=8){
    const p=plus(root,times(local(scan,i),scale*.01));
    const n=unit(local(scan,i+3)),u=scan[i+6]/255,v=scan[i+7]/255;
    const baseShade=.80+.25*Math.min(1,v*3);
    writer.point(p,n,times(pigment,baseShade),2,u,v);
  }
  for(let i=0;i<indices.length;i+=3) {
    const a=base+indices[i],b=base+indices[i+1],c=base+indices[i+2];
    if(mirror<0)writer.indices.push(a,c,b);
    else writer.indices.push(a,b,c);
  }
}

function measuredGrowth(writer,axis,skinAt,kind,start,ageShade,rng) {
  const usable=axis.length*(1-start);
  const nominal=kind===0?.069:kind===1?.061:.054;
  const sections=Math.max(1,Math.round(usable/nominal));
  const sectionLength=1000*usable/sections;
  const rollSpan=kind===0?.60:.58+1.55*writer.exposure;
  const fixedRoll=(rng()-.5)*rollSpan;
  const sampledVigor=.97+.13*rng();
  const vigor=writer.largeScaffold?1:sampledVigor;
  let terminalSample=0;
  for(let section=0;section<sections;section++){
    const years=sections-1-section,old=years/Math.max(1,sections-1);
    const r=rng(),terminal=years===0;
    const short=kind===2 && axis.length<.064 && r<.13;
    const sunFlush=terminal && r<writer.exposure*(kind===0?.98:.89);
    let index=sunFlush?0:short?3:old>.5 && r<.67?2:r<.43?0:r<.80?1:2;
    // The denser current-year Czech specimen occurs on lateral and terminal
    // growth. Its shorter blades cover more directions across the shoot.
    // Upper, one-year needles belong to the preceding extension.
    if(terminal && !short && r>.40 && r<.92)index=4;
    if(years===1 && writer.exposure>.38 && r<.53)index=5;
    const sample=measuredShoots[index];
    if(terminal)terminalSample=index;
    const roll=fixedRoll+(rng()-.5)*.48;
    const mirror=rng()<.5?-1:1;
    const survival=(1-old*(kind===0?.50:.23))*(years>3?1-.12*Math.min(1,(years-3)/3):1);
    const tone=(.97+.08*rng())*ageShade;
    const base=sample.reflectance.map(c=>Math.max(.006,c-.029));
    // Preserve scan insertion pitch on the young wood. Align the last scan
    // with its bud and crop its proximal end on a shorter flush. A long flush
    // receives the tail of the preceding measured series at its base.
    const pitch=years<2?sample.length*vigor:sectionLength;
    const repeat=Math.ceil(sectionLength/pitch-1e-8);
    for(let k=0;k<repeat;k++) {
      const offset=sectionLength-(repeat-k)*pitch;
      for(const row of sample.blades) {
        if(row[0]<0 || row[0]>sample.length)continue;
        const z=offset+row[0]*pitch/sample.length;
        if(z<0 || z>sectionLength)continue;
        const t=start+(1-start)*(section+z/sectionLength)/sections;
        const angle=roll+(repeat-1-k)*1.61;
        if(survival<1 && rng()>survival) {
          if(!writer.compact) {
            const az=angle+Math.atan2(row[2],mirror*row[1]);
            woodyPeg(writer,axis,skinAt,t,az,row[12]*vigor*.001);
          }
          continue;
        }
        const pigment=times(base,tone*(.94+.14*rng()));
        scannedBlade(writer,axis,t,skinAt,row,angle,mirror,pigment,vigor);
      }
    }
  }
  return terminalSample;
}

// Median-centered woody radii of the six scanned apices. Profiles use the
// measured shape over the last 1.45–4.90 mm, normalized for twig calibre.
// The terminal point is enclosed on both near representations.
const budStations=[-.23,0,.2,.4,.6,.8,.93,.97,.99,1];
const budProfiles=[
  [0.721,0.76,0.938,1,0.932,0.76,0.414,0.336,0.294,0], // CZ2_0T
  [0.935,0.812,0.859,1,0.721,0.495,0.448,0.286,0.242,0], // CZ2_0B
  [0.436,0.323,0.634,0.655,1,0.718,0.395,0.197,0.168,0], // CZ2_2B
  [0.91,0.976,1,0.911,0.841,0.579,0.362,0.247,0.194,0], // EE1_1B
  [0.874,0.929,0.683,1,0.714,0.475,0.165,0.107,0.074,0], // CZ1_0B
  [0.985,1,0.839,0.816,0.594,0.397,0.125,0.053,0.051,0], // CZ1_1T
];

function bud(writer,axis,radius,length,profile,rng) {
  const p=axis.at(1),d=axis.dir(1);
  const right=unit(cross(d,[0,1,0])),up=cross(d,right);
  const phase=rng()*tau;
  // Reuse the same per-sprig random stream across geometry refinements.
  const variation=Array.from({length:24},rng);
  const radial=a=>plus(times(right,Math.cos(a)),times(up,Math.sin(a)));
  function width(t) {
    if(!profile)return Math.max(.018,Math.pow(Math.max(0,Math.sin(Math.PI*clamp((t+.26)/1.26))),.68)*(1.08-.36*t));
    let j=0;
    while(j+2<budStations.length && t>budStations[j+1])j++;
    const blend=clamp((t-budStations[j])/(budStations[j+1]-budStations[j]));
    return Math.max(.014,profile[j]+(profile[j+1]-profile[j])*blend);
  }
  const point=(t,a,w)=>plus(plus(p,times(d,length*t)),times(radial(a),radius*w));
  // The broad scaffold carries the thickest returning flushes. Preserve its
  // full central bud shell where the next shoot enters, even on compact wood.
  if(writer.compact && (profile || !writer.largeScaffold)) {
    const base=writer.vertices.length/12, sides=5;
    for(let i=0;i<2;i++)for(let j=0;j<=sides;j++) {
      const t=i?.45:-.19,u=j/sides,a=phase+tau*u;
      writer.point(point(t,a,width(t)),radial(a),[.131,.064,.03],14,u,Math.max(0,t));
      if(i===0&&j<sides){
        const k=base+j;writer.indices.push(k,k+1,k+sides+1,k+1,k+sides+2,k+sides+1);
      }
    }
    for(let k=1;k+1<sides;k++) writer.indices.push(base,base+k+1,base+k);
    const tip=writer.point(point(1,phase,0),d,[.182,.096,.043],14,.5,1);
    for(let j=0;j<sides;j++)writer.indices.push(base+sides+1+j,base+sides+2+j,tip);
    return;
  }
  const levels=[-.23,.02,.23,.47,.68,.84,.96,1],sides=10,base=writer.vertices.length/12;
  for(let i=0;i<levels.length;i++)for(let j=0;j<=sides;j++) {
    const t=levels[i],u=j/sides,a=phase+tau*u;
    const pigment=times([.101,.049,.027],.79+.29*variation[(i*3+j%sides)%24]+.14*t);
    writer.point(point(t,a,width(t)),unit(plus(radial(a),times(d,t*.72))),pigment,14,u,clamp(t));
    if(i+1<levels.length && j<sides) {
      const k=base+i*(sides+1)+j;
      writer.indices.push(k,k+1,k+sides+1,k+1,k+sides+2,k+sides+1);
    }
  }
  const last=base+(levels.length-1)*(sides+1);
  for(let k=1;k+1<sides;k++)writer.indices.push(base,base+k+1,base+k,last,last+k,last+k+1);
  if(writer.compact)return;
  // Curved overlapping bracts turn up at their free edges. Dark lower scales
  // remain visible between the more tawny, resinous tips of neighboring rows.
  for(let row=0;row<3;row++)for(let j=0;j<5;j++) {
    const a=phase+(j+.50*row)*tau/5;
    const root=-.13+.215*row,middle=root+.22,tip=root+.49+.040*variation[(row*5+j)%24];
    const base=writer.vertices.length/12;
    const tint=.83+.27*variation[(j+4*row)%24];
    const dark=times([.076,.034,.020],tint),brown=times([.151,.074,.036],tint),lip=times([.205,.122,.062],tint);
    const corners=[[root,a-.25,.90,0,dark],[root,a+.25,.90,1,dark],
      [middle,a-.48,1.067,0,brown],[middle,a,1.12,.5,lip],[middle,a+.48,1.067,1,brown],
      [tip,a+.052,1.11,.48,lip]];
    for(const [t,angle,swell,u,color] of corners){
      writer.point(point(t,angle,width(t)*swell),unit(plus(radial(angle),times(d,.20+.64*t))),color,14,u,clamp(t));
    }
    writer.indices.push(base,base+1,base+3,base,base+3,base+2,base+1,base+4,base+3,
      base+2,base+3,base+5,base+3,base+4,base+5);
  }
}

function dress(writer, axis, kind, rng, start, ageShade, socket=null) {
  const firstVertex=writer.vertices.length/12,firstIndex=writer.indices.length;
  const nominal=(kind===0?.0026:kind===1?.00155:.00087)*writer.woodScale;
  const radius=socket?Math.min(nominal,socket.radius):nominal;
  const {insertionRadius,skinAt,junctionAt}=twig(writer,axis,radius,kind===0?10:8,rng,kind===0,socket);
  const woodVertices=writer.vertices.length/12-firstVertex;
  const woodIndices=writer.indices.length-firstIndex;
  shedNeedleCushions(writer,axis,radius,start,skinAt);
  const terminalSample=measuredGrowth(writer,axis,skinAt,kind,start,ageShade,rng);
  // Distal wood and shoot photographs range from an almost flush bud on
  // CZ2_0T to plump scales on CZ1_0B. The continuing shaft keeps its bud
  // socket; lateral buds follow their measured specimen and actual twig size.
  const budRadii=[.70,.76,1.40,.53,1.85,1.75];
  const budLengths=[1.55,1.95,3.8,1.45,4.90,4.30];
  const budScale=Math.max(.70,Math.min(1.05,.82+radius*130));
  const terminalRadius=kind===0?.0027:budRadii[terminalSample]*budScale*.001;
  const terminalLength=kind===0?.0027*2.7:budLengths[terminalSample]*budScale*.001;
  const shoot={pos:socket?socket.center:axis.at(0),dir:axis.dir(0),radius:insertionRadius,
    tip:plus(axis.at(1),times(axis.dir(1),terminalLength)),tipDir:axis.dir(1),depth:kind};
  writer.shootAxes.push(shoot);
  bud(writer,axis,terminalRadius,terminalLength,kind===0?null:budProfiles[terminalSample],rng);
  if(!writer.compact) {
    shoot.projection={
      curve:axis,dir:axis.dir(.5),kind,firstVertex,vertexCount:writer.vertices.length/12-firstVertex,
      firstIndex,indexCount:writer.indices.length-firstIndex,woodVertices,woodIndices
    };
  }
  return junctionAt;
}

export function makeSprayModel(variant,compact=false) {
  const rng=randomGenerator(319041+variant*7523);
  const writer=new MeshWriter();
  writer.compact=compact;
  writer.largeScaffold=variant===2;
  writer.exposure=[.08,.94,.46,.66][variant];
  const scaffold=sprayScaffolds[variant];
  const sx=scaffold.width/sprayWidth,sz=scaffold.length/sprayLength,sy=Math.sqrt(sx*sz);
  // Preserve the shaft area that meetTerminal() matches on the parent. Young
  // sprays have fewer growth nodes, while their scanned blades keep full size.
  writer.woodScale=Math.sqrt(sx*sy);
  const span=p=>[sx*p[0],sy*p[1],sz*p[2]];
  const branch=(start,growth,bend)=>path(start,plus(start,span(growth)),span(bend));
  // Each lateral family develops in its own plane. In exposed growth,
  // successive buds turn around the mother stem and older fans droop.
  // Shaded shoots retain a much flatter, more nearly horizontal display.
  const habitR=randomGenerator(42271+variant*1847);
  const twist=habitR()*tau,wave=.65+.5*habitR();
  const rotate=(p,a)=>[p[0]*Math.cos(a)-p[1]*Math.sin(a),p[0]*Math.sin(a)+p[1]*Math.cos(a),p[2]];
  const family=(p,g,b,roll)=>path(p,plus(p,rotate(span(g),roll)),rotate(span(b),roll));
  const groups=[];
  let firstVertex=0, firstIndex=0;
  function finishGroup(axis) {
    groups.push({firstVertex,vertexCount:writer.vertices.length/12-firstVertex,
      firstIndex,indexCount:writer.indices.length-firstIndex,dir:axis.dir(.5)});
    firstVertex=writer.vertices.length/12;
    firstIndex=writer.indices.length;
  }
  const stem=branch([0,0,0],[0,0,sprayLength],[(rng()-.5)*.056,-.017-.030*rng(),0]);
  const stemJunction=dress(writer,stem,0,rng,.052,.91);
  finishGroup(stem);
  const handedness=rng()<.5?1:-1;
  const nodes=variant===shortSprayVariant?4:6+variant%2;
  for(let j=0;j<nodes;j++) {
    // At a previous terminal bud two unequal buds resume growth beside the
    // continuing axis. Their shorter daughters again branch near a bud scar.
    // A previous terminal bud leaves a pair of daughters beneath the newest
    // leader. Size that last year's extension from the measured shoot lengths.
    const spacing=.055+.018*(.5+.5*handedness);
    const lastNode=1-spacing/scaffold.length;
    const jitter=rng()-.5;
    const t=.083+(lastNode-.083)*(j+.43*jitter)/(nodes-1);
    const vigor=.89+.20*rng();
    const pitch=(rng()-.52)*.042;
    for(let k=0;k<2;k++) {
      const side=handedness*(k===0?1:-1);
      const offset=t+k*(.006+.021*rng());
      const start=stem.at(offset);
      const reach=(.123+.049*rng())*(1-.50*t)*vigor*(k===0?1:.86+.34*rng());
      const run=(.112+.092*rng())*(1-.57*t);
      const growth=[side*reach,pitch+(rng()-.49)*.050,run];
      const openness=.17+.83*writer.exposure;
      const sweep=openness*(.64*Math.sin(twist+t*wave*tau)+.44*(habitR()-.5));
      const lift=side*openness*(.44*(2*t-1)+.46*(habitR()-.5));
      const tilt=sweep+lift;
      const lateral=family(start,growth,[side*reach*(.07+.14*rng()),-.009-.021*rng(),-.014*rng()],tilt);
      const shade=.91+.16*rng();
      const lateralJunction=dress(writer,lateral,1,rng,.024,shade,stemJunction(offset));
      const forks=j<nodes-2?3:2;
      for(let f=0;f<forks;f++) {
        const fork=f===2?.70+.08*rng():.30+.13*rng();
        const node=lateral.at(fork);
        const outer=f!==1;
        const span=(.025+.036*rng())*(1-.32*t);
        const rise=(rng()-.48)*.054;
        const growth=outer?[side*span,rise,.033+.038*rng()]:[-side*.018,rise,.045+.035*rng()];
        const roll=tilt+(habitR()-.5)*(.35+1.12*writer.exposure);
        dress(writer,family(node,growth,[0,-.003-.003*rng(),0],roll),2,rng,.012,shade*1.04,lateralJunction(fork));
      }
      finishGroup(lateral);
    }
  }
  return {...writer.finish(),groups,shootAxes:writer.shootAxes};
}

// A projection pair follows the principal plane of the actual shoot group.
// Localizing projections to a mother twig and its own children avoids displaying
// the edge-on silhouette of an entire broad fan as an isolated bar in the sky.
function projectionPair(mesh, direction, includeAxial=false) {
  const d=unit(direction);
  const horizontal=unit(cross([0,1,0],d)), vertical=cross(d,horizontal);
  let sx=0,sy=0,xx=0,xy=0,yy=0;
  const vertices=mesh.vertices;
  const count=vertices.length/12;
  for(let i=0;i<vertices.length;i+=12) {
    const x=vertices[i]*horizontal[0]+vertices[i+1]*horizontal[1]+vertices[i+2]*horizontal[2];
    const y=vertices[i]*vertical[0]+vertices[i+1]*vertical[1]+vertices[i+2]*vertical[2];
    sx+=x; sy+=y; xx+=x*x; yy+=y*y; xy+=x*y;
  }
  const theta=0.5*Math.atan2(2*(xy-sx*sy/count),xx-yy-(sx*sx-sy*sy)/count);
  let u=plus(times(horizontal,Math.cos(theta)),times(vertical,Math.sin(theta)));
  if(dot(cross(d,u),[0,1,0])<0)u=times(u,-1);
  const n=cross(d,u),v=times(d,-1);
  const views=[{u,v,n},{u:times(n,-1),v,n:u}];
  if(includeAxial) {
    // At stand distances the complete shoot fits in a few pixels. An axial
    // capture preserves the needle rosette where both lengthwise views vanish.
    views.push({u,v:n,n:d,axial:true});
    for(const view of views)view.coverage=view.axial?.78:.825;
  }
  for(const view of views) {
    const limits=[Infinity,-Infinity,Infinity,-Infinity];
    for(let i=0;i<vertices.length;i+=12) {
      const a=vertices[i]*view.u[0]+vertices[i+1]*view.u[1]+vertices[i+2]*view.u[2];
      const b=vertices[i]*view.v[0]+vertices[i+1]*view.v[1]+vertices[i+2]*view.v[2];
      limits[0]=Math.min(limits[0],a);limits[1]=Math.max(limits[1],a);
      limits[2]=Math.min(limits[2],b);limits[3]=Math.max(limits[3],b);
    }
    const margin=.0031;
    view.bounds=[limits[0]-margin,limits[1]+margin,limits[2]-margin,limits[3]+margin];
  }
  return views;
}

function packViews(views,variant) {
  const size=atlasSize/2,pad=5;
  const offsetX=variant%2*size,offsetY=(variant>>1)*size;
  // Each variant owns an atlas quadrant. A skyline packer first tries the desired
  // density, then reduces all cells together to keep apparent detail consistent.
  for(let density=1270;density>=420;density*=.94) {
    const cells=views.map(view=>{
      const b=view.bounds;
      return {view,w:Math.ceil((b[1]-b[0])*density)+2*pad,h:Math.ceil((b[3]-b[2])*density)+2*pad};
    }).sort((a,b)=>b.h-a.h||b.w-a.w);
    const skyline=new Uint16Array(size);
    let complete=true;
    for(const c of cells) {
      let bestX=0,bestY=Infinity;
      for(let x=0;x<=size-c.w;x++) {
        let y=skyline[x];
        if(y>=bestY)continue;
        for(let i=x+1;i<x+c.w;i++) {
          if(skyline[i]>y)y=skyline[i];
          if(y>=bestY)break;
        }
        if(y<bestY){bestX=x;bestY=y;}
      }
      if(bestY+c.h>size){complete=false;break;}
      c.view.tile={x:offsetX+bestX+pad,y:offsetY+bestY+pad,w:c.w-2*pad,h:c.h-2*pad};
      skyline.fill(bestY+c.h,bestX,bestX+c.w);
    }
    if(complete)return;
  }
  throw new Error('Spruce spray views exceed their atlas quadrant');
}

export function makeProjectionPlan(model,variant) {
  const whole={mesh:model,views:projectionPair(model,[0,0,1],true)};
  const projectGroup=g=>{
    const vertices=model.vertices.subarray(g.firstVertex*12,(g.firstVertex+g.vertexCount)*12);
    const indices=Uint32Array.from(model.indices.subarray(g.firstIndex,g.firstIndex+g.indexCount),i=>i-g.firstVertex);
    const mesh={vertices,indices,separateStem:!!g.curve};
    return {mesh,views:projectionPair(mesh,g.dir),source:g};
  };
  const parts=model.groups.map(projectGroup);
  const axes=model.shootAxes.map(axis=>projectGroup(axis.projection));
  packViews([whole,...parts,...axes].flatMap(p=>p.views),variant);
  return {whole,parts,axes};
}
