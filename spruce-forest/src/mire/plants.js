import {mireRows} from './spatial.js';
import {buildMireSward} from './sward.js';
import {GPUMesh} from '../engine/gpu.js';
import {intersectsBox,treeMatrix} from '../engine/math.js';
import {PropMesh,noise3} from '../props/propMesh.js';
import {TAU,add,sub,cross,norm,mix,scale,clamp,rng} from '../treeMath.js';

const rootBrown=[.069,.043,.022], oldStraw=[.245,.164,.078];
const olive=[.100,.137,.040], blueGreen=[.056,.129,.072];

function strip(mesh,lower,upper,closed=false) {
  for(let i=0;i<(closed ? lower.length : lower.length-1);i++) {
    const j=(i+1)%lower.length;
    mesh.oriented(lower[i],upper[i],lower[j]);
    mesh.oriented(lower[j],upper[i],upper[j]);
  }
}

// A channelled leaf emerges vertically inside the sheaths, hinges near
// its shoulder, and turns and droops toward its tapered tip. Its two sides
// meet at a keel. Both the ridge and the side boundaries move in depth.
function leaf(mesh,b,tier) {
  const coarse=tier>0;
  const {base,angle,length,reach,bend,twist,width,pigment,dead,crook}=b;
  const forward=[Math.cos(angle),0,Math.sin(angle)];
  const side=[-forward[2],0,forward[0]];
  const position=t=>add(base,add(scale(forward,reach*t*(.14+.86*t)),add(
    scale(side,crook*length*t*t*(1.3-.60*t)),[0,length*t*(1-bend*t**1.8),0])));
  const stops=[[0,.18,.42,.65,.84,.945],[0,.48,.80],[0,.52]][tier];
  let prev;
  for(const t of stops) {
    const p=position(t),tangent=norm(sub(position(t+.002),p));
    const inward=norm(cross(side,tangent)),a=twist*t;
    const axis=add(scale(side,Math.cos(a)),scale(inward,Math.sin(a)));
    const n=norm(cross(axis,tangent));
    const w=width*[1,1.52,2.25][tier]*(.73+.34*Math.sin(t*Math.PI))*(1-t*t);
    const tissue=mix(rootBrown,pigment,Math.min(1,.10+4*t));
    const dryTip=smooth(.70,1,t)*Math.max(0,.35+1.4*twist);
    const c=scale(mix(tissue,oldStraw,.39*dryTip),.51+.50*Math.sqrt(t));
    const row=(coarse ? [-1,1] : [-1,0,1]).map(k=>{
      const normal=norm(add(n,scale(axis,.45*k)));
      const v=add(p,add(scale(axis,k*w),scale(n,k===0?.52*w:0)));
      const rgb=k===0 ? scale(c,1.14) : c;
      return mesh.vertex(v,normal,[.5+.5*k,(dead?-8:-6)-t],rgb,4);
    });
    if(prev)strip(mesh,prev,row);
    prev=row;
  }
  const tip=mesh.vertex(position(1),[0,1,0],[.5,dead?-9:-7],
    mix(pigment,oldStraw,dead?.28:.12),4);
  for(let j=1;j<prev.length;j++)mesh.oriented(prev[j-1],prev[j],tip);
}

// Each culm is tapered along its curving centreline, including where the
// narrow brown spike emerges between the first white bristles.
export function culm(mesh,points,radii,pigments,sides) {
  let prev;
  for(let i=0;i<points.length;i++) {
    const axis=norm(sub(points[Math.min(i+1,points.length-1)],points[Math.max(0,i-1)]));
    const u=norm(cross(axis,[0,0,1])),v=cross(axis,u);
    const row=[];
    for(let k=0;k<sides;k++) {
      const t=TAU*k/sides,n=add(scale(u,Math.cos(t)),scale(v,Math.sin(t)));
      row.push(mesh.vertex(add(points[i],scale(n,radii[i])),n,[0,0],pigments[i],4));
    }
    if(prev)strip(mesh,prev,row,true);
    prev=row;
  }
}

export function cotton(mesh,f,tier) {
  const {tip,radius:r,axis,fullness,seed}=f,random=rng(seed);
  const u=norm(cross(axis,[0,0,1])),v=cross(axis,u);
  const point=(h,x,z)=>add(tip,add(scale(axis,h*r),add(scale(u,x*r),scale(v,z*r))));
  const ivory=[.75,.72,.63], silver=[.59,.62,.56], dark=[.094,.067,.039];
  // Shorter, recently exposed wool leaves the dark rachis visible below.
  let previous;
  const sides=[11,6,4][tier];
  const rings=tier===2 ? [[-.1,.16,.12],[.50,.86,.72],[1.24,.83,1],[1.78,.09,.92]]
    : [[-.12,.11,.08],[.24,.50,.30],[.71,.94,.85],[1.27,.85,1],[1.62,.50,.96],[1.82,.06,.94]];
  for(const [h,rad,shade] of rings) {
    const row=[];
    for(let k=0;k<sides;k++) {
      const a=TAU*k/sides+.06*h,s=Math.sin(a),c=Math.cos(a);
      const n=norm(add(scale(axis,(h-.8)*.9),add(scale(u,c),scale(v,s))));
      const vary=1+.1*Math.sin(3*a+.7)+.045*Math.sin(5*a+h*3);
      row.push(mesh.vertex(point(h*fullness,rad*vary*c,rad*vary*s),n,[0,0],
        scale(mix(dark,ivory,shade),.93+.065*Math.cos(a*4+h)),4));
    }
    if(previous)strip(mesh,previous,row,true);
    previous=row;
  }
  if(tier>0)return;
  // Small overlapping pointed bundles follow the perianth out of the
  // spike, then curve back over it. The silhouette stays open between tips.
  for(let k=0;k<34;k++) {
    const a=TAU*(k+.6*random())/34,s=Math.sin(a),c=Math.cos(a);
    const start=.23+.93*random(),spread=.87+.33*random();
    const lateral=add(scale(u,-s),scale(v,c));
    const radial=add(scale(u,c),scale(v,s));
    const q=point(start*fullness,.55*c,.55*s);
    const m=point((start+.32)*fullness,spread*c,spread*s);
    const e=point((start+.15+.74*random())*fullness,(spread+.13)*c,(spread+.13)*s);
    const n=norm(add(radial,scale(axis,.35)));
    const w=r*(.045+.085*random());
    const a0=mesh.vertex(q,n,[0,0],mix(silver,ivory,random()),4);
    const a1=mesh.vertex(add(m,scale(lateral,-w)),n,[0,0],ivory,4);
    const a2=mesh.vertex(add(m,scale(lateral,w)),n,[0,0],ivory,4);
    const a3=mesh.vertex(e,n,[0,0],mix(silver,ivory,.74),4);
    mesh.oriented(a0,a1,a2);mesh.oriented(a1,a2,a3);
  }
}

// A persistent sheath attaches at a tiller and wraps partway round it.
// Its two lips tear to different heights. The exposed top is a pair of
// narrow curls with an open notch between them.
function sheath(mesh,p,a,h,age,tier) {
  const rad=(tier?1.32:1)*(.0012+.0017*age),tilt=.003+.015*age;
  const point=(t,k)=>{
    const yaw=a+k*(1.60-.85*t)+.50*t*age;
    const radial=rad*(1.0-.71*t)+tilt*t*t;
    const rise=h*t+.004*k*age*t;
    return [p[0]+Math.cos(yaw)*radial,p[1]+rise,p[2]+Math.sin(yaw)*radial];
  };
  const n=k=>norm([Math.cos(a+.83*k),.13+age*.07,Math.sin(a+.83*k)]);
  const colour=(t,k)=>mix([.028,.018,.012],mix([.115,.067,.030],[.24,.167,.089],age),
    (.10+.83*t)*(.78+.18*k));
  let prev;
  for(const t of (tier===0?[0,.48,.69]:[0,.62])) {
    const row=[-1,0,1].map(k=>mesh.vertex(point(t,k),n(k),[(k+1)/2,-8-t],colour(t,k),4));
    if(prev)strip(mesh,prev,row);
    prev=row;
  }
  for(const [j,k] of [-.79,.65].entries()) {
    const t=j===0?.81+.17*age:1.04-.07*age;
    const tip=mesh.vertex(point(t,k),n(k),[(k+1)/2,-8-t],colour(t,k),4);
    mesh.oriented(prev[j],prev[j+1],tip);
  }
}

// Old straw is anchored inside the same living fan as the culms. Its
// first centimetres rise through the retained sheaths. Several sections
// remain in the close mesh so the dried leaf can arch, twist and lie
// nearly horizontal at its tip without a broad bend in the silhouette.
function straw(mesh,b,tier) {
  const {base,angle,length,reach,crook,twist,width,pigment}=b;
  const f=[Math.cos(angle),0,Math.sin(angle)], side=[-f[2],0,f[0]];
  const endY=.002+length*Math.max(0,twist)*.23;
  const point=t=>{
    const v=1-t;
    const y=v*v*v*base[1]+3*v*v*t*(base[1]+length*1.04)
      +3*v*t*t*(length*(.53+.24*crook))+t*t*t*endY;
    const sweep=crook*length*t*t*(1.34-.82*t);
    const r=reach*t*(.10+.90*t);
    return [base[0]+f[0]*r+side[0]*sweep,y,base[2]+f[2]*r+side[2]*sweep];
  };
  let prev;
  const knots=tier===0?[0,.16,.34,.52,.70,.84,.945]:tier===1?[0,.27,.54,.79]:[0,.49];
  for(const t of knots) {
    const p=point(t),along=norm(sub(point(t+.002),p));
    const bend=norm(cross(side,along)),roll=twist*(.18+t*.82);
    const across=add(scale(side,Math.cos(roll)),scale(bend,Math.sin(roll)));
    const n=norm(cross(across,along));
    const w=width*[1,1.66,2.38][tier]*(.7+.35*Math.sin(3*t))*(1-t*t);
    const colour=mix(rootBrown, pigment,smooth(.06,.68,t));
    const row=[-1,1].map(k=>mesh.vertex(add(p,scale(across,k*w)),n,
      [.5+.5*k,-8-t],scale(colour,.71+.20*t+.060*k),4));
    if(prev)strip(mesh,prev,row);
    prev=row;
  }
  const tip=mesh.vertex(point(1),[0,1,0],[.5,-9],pigment,4);
  mesh.oriented(prev[0],prev[1],tip);
}

function specimen(index,seed) {
  const random=rng(seed+Math.imul(index+1,0x68bc21eb));
  const cottonGrass=index>=4,flowering=index>=7;
  // Juvenile shoots in saturated hollows are narrow and drawn up.
  // Older hummock stools retain a wider, warmer skirt of previous years.
  const young=index<2 || index===4;
  const leafCount=(young?34:cottonGrass?65:46)+Math.floor(25*random());
  const spread=young?.026:cottonGrass?.054:.041,body=.22+.12*random();
  const blades=[],flowers=[],roots=[],skirt=[];
  const pointInBase=()=>{
    const a=TAU*random(),r=spread*Math.sqrt(random());
    const p=[Math.cos(a)*r,-.024,Math.sin(a)*r*.82];
    roots.push(p);return p;
  };
  // An old cottongrass stool carries an apron of straw under the faster
  // upright green shoots. The wetter sedges have more widely fanning leaves.
  const tillers=Array.from({length:cottonGrass?11:7},pointInBase);
  const green=mix(blueGreen,olive,(young?.18:.37)+.52*random());
  for(let j=0;j<leafCount;j++) {
    const base=tillers[j%tillers.length];
    const dead=random()<(young?.09:cottonGrass?.49:.24);
    const outer=dead?.58+.42*random():random();
    const len=body*(.57+.84*random())*(1-.22*outer);
    const localYaw=Math.atan2(base[2],base[0]);
    const angle=localYaw+(Math.floor(j/tillers.length)%3-1)*1.83+(random()-.5)*1.28;
    const reach=body*outer*(.32+.62*random())*(dead?1.45:young?.74:1);
    const bend=(dead?.78:young?.09:.19)+outer*(young?.35:.53);
    blades.push({base,angle,length:len,reach,bend,twist:(random()-.5)*1.45,
      crook:(random()-.5)*.49,width:(cottonGrass?.00155:.00245)*(.78+random()*.95)*(dead?.90:1),dead,
      pigment:scale(dead?mix(oldStraw,rootBrown,.78*random()):mix(green,oldStraw,.23*random()),.67+.55*random())});
  }
  // Separate fans of dead leaves remain attached at the root. Their
  // uneven arcs cross the neighbouring fans and settle on damp litter.
  const skirtCount=young?28:cottonGrass?138:68;
  const maturity=.75+.46*random();
  for(let j=0;j<skirtCount;j++) {
    const direction=random(),fanIndex=Math.floor(random()*tillers.length);
    const length=maturity*(.065+.107*random()),spreadYaw=.4+.86*random();
    const base=tillers[fanIndex],a=Math.atan2(base[2],base[0]);
    const angle=a+(direction-.5)*spreadYaw*2.9+(random()-.5)*1.22;
    const reach=spread*(.35+2.10*random());
    const worn=random(),crook=(random()-.5)*1.09,twist=(random()-.5)*2.1;
    const width=.00043+.00095*random();
    const pigment=scale(mix([.225,.178,.128],[.065,.038,.022],random()),.63+.46*random());
    skirt.push({base,angle,length:length*(.65+.65*worn),reach,crook,twist,width,pigment});
  }
  const mantleSeed=Math.floor(random()*4294967296);
  if(flowering) {
    const heads=2+Math.floor(random()*7);
    for(let j=0;j<heads;j++) {
      const base=tillers[j%tillers.length],ang=TAU*j/heads+random()*.5;
      const dx=Math.cos(ang)*(.02+.14*random()),dz=Math.sin(ang)*(.02+.14*random());
      const height=.29+.21*random(),tip=add(base,[dx,height,dz]);
      const middle=add(base,[dx*.33,height*.52,dz*.33]);
      flowers.push({base,middle,tip,axis:norm(sub(tip,middle)),radius:.009+.007*random(),
        fullness:.76+.47*random(),seed:Math.floor(random()*4294967296)});
    }
  }
  function geometry(tier) {
    const coarse=tier>0;
    const mesh=new PropMesh();
    // Preserve the same rooted sheaths in coarser tiers. Open gaps among
    // the fans reveal real moss and the shadows of individual leaves.
    for(const [i,base] of tillers.entries()) {
      const stalkRandom=rng(mantleSeed+Math.imul(i,0x68bc21eb));
      const a=TAU*stalkRandom(),n=(young?4:cottonGrass?8:6)+Math.floor(stalkRandom()*3);
      for(let j=0;j<n;j++) {
        const height=(.044+.061*stalkRandom())*(young?.71:1)*(.78+.3*j/n);
        const age=.18+.80*stalkRandom(),theta=a+j*2.399+.44*stalkRandom();
        const keep=tier===2 ? j===0 && i%2===0 : j%(tier===1?4:1)===0;
        if(keep)sheath(mesh,base,theta,height,age,tier);
      }
    }
    skirt.forEach((b,j)=>{
      if(j%[1,4,12][tier]===0)straw(mesh,b,tier);
    });
    blades.forEach((b,j)=>{if(j%[1,3,6][tier]===0)leaf(mesh,b,tier);});
    for(const f of flowers) {
      culm(mesh,[f.base,f.middle,f.tip],[.0024,.00155,.0012],[rootBrown,green,scale(green,1.12)],coarse?3:5);
      cotton(mesh,f,tier);
    }
    return mesh.finish(['mire tussock near','mire tussock middle','mire tussock far'][tier]);
  }
  const fine=geometry(0),coarse=geometry(1),far=geometry(2);
  return {fine,coarse,far,roots,heads:flowers.length,species:cottonGrass?'cottongrass':'sedge',
    height:fine.bounds.center[1]+fine.bounds.extent[1]};
}

const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};

export function buildMirePlants(device,terrain) {
  const mire=terrain.mire;
  if(!mire)return null;
  const {seed}=mire,step=.61;
  const specs=Array.from({length:11},(_,i)=>specimen(i,seed));
  const patches=[],stations=[],examples=new Map();
  let shallow=0,heads=0,rootGap=0,bytes=0;
  for(const [iz,x0,x1] of mireRows(mire,step))for(let ix=x0;ix<=x1;ix++) {
    const siteSeed=mire.seedAt((ix+.5)*step,(iz+.5)*step);
    const salt=siteSeed^Math.imul(ix,0x9e3779b1)^Math.imul(iz,0x5bd1e995),random=rng(salt);
    const x=(ix+.05+.90*random())*step,z=(iz+.05+.90*random())*step;
    const field=mire.sample(x,z);
    if(!field || field.weight<=0 || terrain.grassExcluded?.(x,z,.12))continue;
    const y=terrain.groundHeight(x,z),water=terrain.waterAt?.(x,z),depth=water?.depth??0;
    if(depth>.065 || (!water && field.shore<-.10))continue;
    const band=noise3(x*.22,0,z*.19,field.seed+447),drift=noise3(x*.81,0,z*.93,field.seed+772);
    const {hummock,hollow,mat,lawn,margin}=field;
    const crest=smooth(.38,.76,hummock)*(1-margin);
    const group=smooth(.26,.75,.70*band+.30*drift);
    // Clonal sedge runs follow wet hollows, broken by bare peat. Short
    // plants leave the moss lawn exposed. Tall stools return on dry crests.
    const density=(.08+.36*hollow+.16*lawn+.27*crest+.11*mat)*(.19+1.48*group);
    const habitat=depth>0 ? Math.max(.12*group,density)*(1-smooth(.012,.065,depth)) : density;
    if(random()>field.weight*(1-.82*margin)*habitat)continue;
    // The shallow margin favours sedge. The drier shoulders of Sphagnum
    // hummocks hold more cottongrass and only a subset carries ripe spikes.
    const cottonChance=(.03+.27*lawn+.54*crest)*(1-.70*margin);
    const isCotton=field.shore>=0 && depth<.004 && random()<cottonChance;
    const flowering=isCotton && random()<(.12+.30*crest+.09*group);
    const young=random()<(.38+.45*hollow-.29*crest);
    let index=young?Math.floor(random()*2):2+Math.floor(random()*2);
    if(isCotton)index=young?4:5+Math.floor(random()*2);
    if(flowering)index=7+Math.floor(random()*4);
    const spec=specs[index],size=(.63+.56*random())*(.73+.25*hollow+.45*crest);
    const width=(.84+.43*random())*(.80+.19*lawn+.17*crest);
    const matrix=treeMatrix(x,y,z,TAU*random(),size,width,.80+.40*random());
    // Fit the compact rooting disc to the local facet slope. Check each
    // tiller against the finished triangles and seat its lowest sheath.
    const d=.075,dx=(terrain.groundHeight(x+d,z)-terrain.groundHeight(x-d,z))/(2*d);
    const dz=(terrain.groundHeight(x,z+d)-terrain.groundHeight(x,z-d))/(2*d);
    matrix[1]=dx*matrix[0]+dz*matrix[2];matrix[9]=dx*matrix[8]+dz*matrix[10];
    let above=-Infinity;
    for(const [rx,ry,rz] of spec.roots) {
      const actual=terrain.groundHeight(x+matrix[0]*rx+matrix[8]*rz,z+matrix[2]*rx+matrix[10]*rz);
      above=Math.max(above,matrix[13]+matrix[1]*rx+size*ry+matrix[9]*rz-actual);
    }
    const sink=Math.max(0,above+.006);
    matrix[13]-=sink;rootGap=Math.max(rootGap,above-sink);
    const shade=.86+.28*random(),warm=random();
    const tint=[shade*(.91+.2*warm),shade,shade*(1.05-.19*warm)];
    const stat={x,z,y,height:size*spec.height,heads:spec.heads,species:spec.species,
      wetness:field.wetness,moss:field.moss,zone:field.zone,stage:young&&!flowering?'young':'mature',waterDepth:depth};
    stations.push(stat);
    const key=[Math.floor(x/7),Math.floor(z/7),index>=7?2:isCotton?1:0].join(',');
    if(!examples.has(key) || examples.get(key).height<stat.height)examples.set(key,stat);
    heads+=stat.heads;shallow+=Number(depth>0);
    patches.push({index,matrix,tint,size,x,y,z,fadeSeed:(salt>>>0)%99893});
  }
  for(const spec of specs) {
    spec.fine=new GPUMesh(device,'Folded mire tussock',spec.fine);
    spec.coarse=new GPUMesh(device,'Reduced mire tussock',spec.coarse);
    spec.far=new GPUMesh(device,'Distant mire tussock',spec.far);
    bytes+=spec.fine.bytes+spec.coarse.bytes+spec.far.bytes;
  }
  const sward=buildMireSward(device,terrain);
  if(sward)bytes+=sward.bytes;
  const inspect={sward:sward?.inspect??null,count:patches.length,flowering:stations.filter(s=>s.heads).length,heads,shallow,
    maxRootGapM:rootGap,bytes,exemplars:Array.from(examples.values()),
    stations:()=>stations.map(s=>({...s})),nearTriangles:patches.reduce((n,p)=>n+specs[p.index].fine.count/3,0),
    middleTriangles:patches.reduce((n,p)=>n+specs[p.index].coarse.count/3,0),
    farTriangles:patches.reduce((n,p)=>n+specs[p.index].far.count/3,0)};
  function collect(list,planes,eye,{shadow,screenScale}) {
    sward?.collect(list,planes,eye,{shadow,screenScale});
    for(const {index,matrix,tint,size,x,y,z,fadeSeed} of patches) {
      const r=.62*size;
      if(!intersectsBox(planes,x,y+r*.40,z,r,r*.75,r))continue;
      const distance=Math.hypot(x-eye[0],y-eye[1],z-eye[2])/size/screenScale;
      const sp=specs[index];
      if(shadow) {
        list.add(distance<28?sp.coarse:sp.far,'solid',matrix,tint,-1);
        continue;
      }
      const near=distance<14;
      const fade=near?1-smooth(6.6,11.8,distance):1-smooth(20,33,distance);
      const detailed=near?sp.fine:sp.coarse,reduced=near?sp.coarse:sp.far;
      if(fade>0)list.add(detailed,fade===1?'solid':'solidFade',matrix,tint,-1,fade,fade===1?0:1,fadeSeed);
      if(fade<1)list.add(reduced,fade===0?'solid':'solidFade',matrix,tint,-1,fade,fade===0?0:-1,fadeSeed);
    }
  }
  return {bytes,collect,inspect};
}
