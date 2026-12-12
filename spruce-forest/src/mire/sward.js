// R4 graminoid and dwarf-shrub cover of the mire, generated from the fitted
// bog zones and the surface seed. Four instanced families share the blade
// material (material 4, mireBlade):
//   lawn     – low sedge / cotton-grass leaf patches (Carex limosa, Eriophorum
//              angustifolium, Trichophorum) forming continuous lawns,
//   cotton   – the same patches with groups of white fruiting heads,
//   tall     – tall lagg sedge (Carex rostrata type) with brown spikes,
//   shrublet – heather / crowberry mounds on hummock crests.
// Density follows the zones (lawn and hollow edges dense, pool edges with a
// fringe, hummock crests carry shrublets, the lagg a tall sedge band that
// thins into the surrounding floor) and is clumped by seeded noise.
// Each instance is fitted to the finished triangles: every blade base is
// checked against groundHeight and the patch sunk until none floats.
import {mireRows} from './spatial.js';
import {cotton,culm} from './plants.js';
import {GPUMesh} from '../engine/gpu.js';
import {intersectsBox,treeMatrix} from '../engine/math.js';
import {PropMesh,noise3,smooth} from '../props/propMesh.js';
import {TAU,add,sub,cross,norm,mix,scale,rng} from '../treeMath.js';

const SWARD=new URLSearchParams(globalThis.location?.search??'').get('mireSward')!=='0';
const rootBrown=[.060,.040,.022], straw=[.230,.165,.085], paleStraw=[.300,.235,.135];
const sedgeGreen=[.070,.120,.040], blueGreen=[.052,.110,.066], yellowGreen=[.110,.135,.040];

// A flat leaf rising from its base, leaning outward and arching over.
function blade(mesh,b,tier) {
  const {base,yaw,length,lean,droop,width,color,dead,twist=0}=b;
  const f=[Math.cos(yaw),0,Math.sin(yaw)], side=[-f[2],0,f[0]];
  const at=t=>add(base,add(scale(f,lean*length*t*(.2+.8*t)),[0,length*t*(1-droop*t*t),0]));
  const stops=[[0,.34,.66],[0,.5],[0]][tier];
  const code=dead?-8:-6;
  let prev;
  for(const t of stops) {
    const p=at(t),along=norm(sub(at(t+.01),p));
    const roll=twist*t;
    const across=add(scale(side,Math.cos(roll)),scale(norm(cross(side,along)),Math.sin(roll)));
    const n=norm(cross(across,along));
    const w=width*[1,1.5,2.4][tier]*(.8+.25*Math.sin(t*Math.PI))*(1-.8*t*t);
    const c=scale(mix(rootBrown,color,Math.min(1,.12+3*t)),.62+.45*t);
    const row=[-1,1].map(k=>mesh.vertex(add(p,scale(across,k*w)),norm(add(n,scale(across,.35*k))),[.5+.5*k,code-t],c,4));
    if(prev){mesh.oriented(prev[0],row[0],prev[1]);mesh.oriented(prev[1],row[0],row[1]);}
    prev=row;
  }
  const tip=mesh.vertex(at(1),[0,1,0],[.5,code-1],scale(mix(color,dead?paleStraw:straw,dead?.2:.22),1.05),4);
  mesh.oriented(prev[0],prev[1],tip);
}

// A fountain-shaped clump: blades from a compact rooting disc arch outward,
// with a skirt of old straw lying over the moss.
function clump(random,{radius,count,height,green,deadShare,heads=0,tall=false,spread=1}) {
  const blades=[],roots=[],flowers=[];
  const tillers=Array.from({length:Math.max(4,Math.round(count/(tall?6:5)))},()=>{
    const a=TAU*random(),r=radius*Math.sqrt(random());
    const p=[Math.cos(a)*r,-.012,Math.sin(a)*r];
    roots.push(p);return p;
  });
  for(let j=0;j<count;j++) {
    const base=tillers[j%tillers.length];
    const dead=random()<deadShare;
    const out=Math.atan2(base[2],base[0]);
    const yaw=out+(random()-.5)*(tall?2.6:3.2);
    const outer=random();
    const length=height*(.55+.6*random())*(dead?.9:1);
    const lean=spread*((tall?.18:.22)+(dead?.75:.40)*outer);
    const droop=dead?.65+.35*random():(tall?.16:.20)+.42*outer;
    const c=dead?mix(straw,rootBrown,.5*random()):mix(green,yellowGreen,.4*random());
    blades.push({base,yaw,length,lean,droop,width:(tall?.0042:.0024)*(.75+.6*random()),
      color:scale(c,.78+.42*random()),dead,twist:(random()-.5)*1.6});
  }
  for(let j=0;j<heads;j++) {
    const base=tillers[j%tillers.length],a=TAU*random();
    const h=(tall?.55:.24)+(tall?.25:.22)*random();
    const lean=tall?.04:.06*random();
    const tip=add(base,[Math.cos(a)*lean,h,Math.sin(a)*lean]);
    const middle=add(base,[(tip[0]-base[0])*.35,h*.5,(tip[2]-base[2])*.35]);
    flowers.push({base,middle,tip,axis:norm(sub(tip,middle)),radius:.009+.006*random(),
      fullness:.8+.45*random(),seed:Math.floor(random()*4294967296)});
  }
  return {blades,roots,flowers,tall};
}

// Dwarf-shrub mound (Calluna / Empetrum habit). Woody stems curve up and
// out from one rooting crown and fork twice; every leafy shoot starts ON a
// stem, so nothing floats. Near shoots carry needle leaves.
function shrubletSpec(random,{prostrate,leaf,tipTone,radius,height}) {
  const stems=[],shoots=[],roots=[];
  const n=5+Math.floor(4*random());
  const point=(a,b,t)=>add(a,scale(sub(b,a),t));
  for(let s=0;s<n;s++) {
    const a=TAU*(s+.6*random())/n,r=.012+.02*random();
    const base=[Math.cos(a)*r,-.012,Math.sin(a)*r];roots.push(base);
    const reach=radius*(.55+.45*random()),rise=height*(prostrate?.45:.8)*(.7+.3*random());
    const mid=[Math.cos(a)*reach*.45,rise*.55,Math.sin(a)*reach*.45];
    const end=[Math.cos(a)*reach,rise*(prostrate?.75:.95),Math.sin(a)*reach];
    stems.push({points:[base,mid,end],radii:[.0040,.0030,.0018]});
    // Branches leave the stem and end in the mound's outer shell.
    for(let k=0;k<5+Math.floor(3*random());k++) {
      const t=.30+.65*random(),from=point(t<.55?base:mid,t<.55?mid:end,(t<.55?t/.55:(t-.55)/.45));
      const yaw=a+(random()-.5)*2.2,len=radius*(.22+.30*random());
      const to=add(from,[Math.cos(yaw)*len,(prostrate?.25:.55)*len+.02,Math.sin(yaw)*len]);
      stems.push({points:[from,point(from,to,.5),to],radii:[.0020,.0015,.0011]});
    }
  }
  // Leafy shoots: short, slender, attached at points along every stem.
  for(const st of stems) {
    const [p0,p1,p2]=st.points;
    const count=st.radii[0]>.003?6:7;
    for(let k=0;k<count;k++) {
      const t=.20+.80*(k+random())/count;
      const at=t<.5?point(p0,p1,t*2):point(p1,p2,(t-.5)*2);
      const yaw=TAU*random(),up=.55+.35*random();
      const dir=norm([Math.cos(yaw)*(1-up),up,Math.sin(yaw)*(1-up)]);
      const l=.035+.04*random(),tone=random();
      shoots.push({start:at,end:add(at,scale(dir,l)),radius:.0030+.0018*random(),
        colour:scale(mix(leaf,tipTone,.25*tone),.8+.45*random()),tip:mix(leaf,tipTone,.4+.5*tone),seed:Math.floor(random()*4294967296)});
    }
  }
  return {shoots,roots,stems};
}

function shrubletMesh(spec,tier) {
  const mesh=new PropMesh();
  const bark=[.048,.034,.024];
  for(const [i,st] of spec.stems.entries()) {
    if(tier===2 && st.radii[0]<.003)continue;
    if(tier===1 && st.radii[0]<.003 && i%2)continue;
    culm(mesh,st.points,st.radii,[bark,scale(bark,1.1),scale(bark,1.25)],tier===0?4:3);
  }
  const keep=[1,2,4][tier];
  for(const [k,s] of spec.shoots.entries()) {
    if(k%keep)continue;
    const random=rng(s.seed);
    const axis=norm(sub(s.end,s.start)),u=norm(cross(axis,Math.abs(axis[1])>.9?[1,0,0]:[0,1,0])),v=cross(axis,u);
    // Mid/far shoots widen to keep the mound's leaf area.
    const r0=s.radius*[1,1.5,2.2][tier];
    const ring=t=>{
      const c=add(s.start,scale(sub(s.end,s.start),t)),r=r0*(1-.55*t);
      return [0,1,2].map(j=>{const a=TAU*j/3+.7*t,n=add(scale(u,Math.cos(a)),scale(v,Math.sin(a)));
        return mesh.vertex(add(c,scale(n,r)),norm(add(n,[0,.5,0])),[j/3,-6.1-.8*t],mix(s.colour,s.tip,t*t),4);});
    };
    const lo=ring(0),hi=ring(.75);
    for(let j=0;j<3;j++){const q=(j+1)%3;mesh.oriented(lo[j],hi[j],lo[q]);mesh.oriented(lo[q],hi[j],hi[q]);}
    const tip=mesh.vertex(add(s.end,scale(axis,.004)),axis,[.5,-7],s.tip,4);
    for(let j=0;j<3;j++)mesh.oriented(hi[j],hi[(j+1)%3],tip);
    if(tier>0)continue;
    // Spreading needle leaves roughen the outline at walking distance.
    const len=Math.hypot(...sub(s.end,s.start));
    const leaves=Math.max(4,Math.round(len/.009));
    for(let j=0;j<leaves;j++) {
      const t=(j+.5*random())/leaves,a=TAU*random();
      const out=add(scale(u,Math.cos(a)),scale(v,Math.sin(a)));
      const p0=add(add(s.start,scale(sub(s.end,s.start),t)),scale(out,r0*(1-.5*t)*.7));
      const dirL=norm(add(scale(out,.75),scale(axis,.8)));
      const L=.004+.003*random(),side=scale(norm(cross(dirL,out)),.0009);
      const n=norm(add(out,[0,.5,0])),tone=mix(s.colour,s.tip,t);
      const a0=mesh.vertex(add(p0,side),n,[0,-6.3-.6*t],scale(tone,.85),4);
      const a1=mesh.vertex(sub(p0,side),n,[1,-6.3-.6*t],scale(tone,.85),4);
      const a2=mesh.vertex(add(p0,scale(dirL,L)),n,[.5,-6.9],scale(tone,1.1),4);
      mesh.oriented(a0,a1,a2);
    }
  }
  return mesh.finish(['mire shrublet near','mire shrublet middle','mire shrublet far'][tier]);
}

function patchMesh(spec,tier) {
  const mesh=new PropMesh();
  const keep=[1,2,4][tier];
  spec.blades.forEach((b,j)=>{if(j%keep===0)blade(mesh,b,tier);});
  for(const [k,f] of spec.flowers.entries()) {
    if(spec.tall) {
      // Slender culm with a narrow dark spikelet: no club-like heads.
      if(tier===2 && k%2)continue;
      const top=add(f.tip,scale(f.axis,.035));
      culm(mesh,[f.base,f.middle,f.tip,top],[.0016,.0013,.0021,.0008],[rootBrown,sedgeGreen,[.06,.042,.024],[.05,.035,.02]],3);
    } else {
      culm(mesh,[f.base,f.middle,f.tip],[.0015,.0011,.0009],[rootBrown,sedgeGreen,scale(sedgeGreen,1.1)],3);
      cotton(mesh,f,tier);
    }
  }
  return mesh.finish(['mire sward near','mire sward middle','mire sward far'][tier]);
}

function prototypes(seed) {
  const out={lawn:[],cotton:[],tall:[],shrublet:[]};
  for(let i=0;i<6;i++) {
    const r=rng(seed+911+i*7919);
    out.lawn.push(clump(r,{radius:.035+.035*r(),count:34+Math.floor(22*r()),height:.15+.15*r(),
      green:mix(sedgeGreen,blueGreen,r()),deadShare:.28+.2*r(),spread:.8+.5*r()}));
  }
  for(let i=0;i<4;i++) {
    const r=rng(seed+3301+i*104729);
    out.cotton.push(clump(r,{radius:.04+.03*r(),count:40+Math.floor(20*r()),height:.18+.12*r(),
      green:mix(sedgeGreen,yellowGreen,r()),deadShare:.35+.15*r(),heads:4+Math.floor(7*r())}));
  }
  for(let i=0;i<5;i++) {
    const r=rng(seed+7717+i*15485863);
    out.tall.push(clump(r,{radius:.05+.05*r(),count:46+Math.floor(26*r()),height:.45+.30*r(),
      green:mix(blueGreen,sedgeGreen,.5*r()),deadShare:.25+.15*r(),heads:i%2?2+Math.floor(3*r()):0,tall:true,spread:1.1}));
  }
  const heather={leaf:[.058,.064,.026],tipTone:[.110,.092,.046]},crowberry={leaf:[.028,.050,.020],tipTone:[.044,.064,.026]};
  for(let i=0;i<5;i++) {
    const r=rng(seed+12007+i*2750159),kind=i<3?heather:crowberry;
    out.shrublet.push(shrubletSpec(r,{...kind,prostrate:i>=3,radius:.17+.12*r(),height:.16+.12*r()}));
  }
  return out;
}

export function buildMireSward(device,terrain) {
  const mire=terrain.mire;
  if(!mire)return null;
  const seed=mire.seed,pitch=.26;
  const protos=prototypes(seed);
  const families=[];
  let bytes=0;
  for(const [kind,list] of Object.entries(protos)) for(const spec of list) {
    const make=tier=>kind==='shrublet'?shrubletMesh(spec,tier):patchMesh(spec,tier);
    const tiers=[0,1,2].map(t=>new GPUMesh(device,'Mire '+kind+' tier '+t,make(t)));
    bytes+=tiers.reduce((n,m)=>n+m.bytes,0);
    families.push({kind,spec,tiers,roots:spec.roots,height:kind==='tall'?.8:kind==='shrublet'?.25:.35});
  }
  const byKind=kind=>families.filter(f=>f.kind===kind);
  const pools={lawn:byKind('lawn'),cotton:byKind('cotton'),tall:byKind('tall'),shrublet:byKind('shrublet')};
  const patches=[],counts={lawn:0,cotton:0,tall:0,shrublet:0};
  let rootGap=0,wet=0;
  const height=terrain.groundHeight;
  for(const [iz,x0,x1] of mireRows(mire,pitch))for(let ix=x0;ix<=x1;ix++) {
    const cx=(ix+.5)*pitch,cz=(iz+.5)*pitch;
    const salt=mire.seedAt(cx,cz)^Math.imul(ix,0x7feb352d)^Math.imul(iz,0x846ca68b)^0x51ed27;
    const random=rng(salt);
    const x=(ix+.08+.84*random())*pitch,z=(iz+.08+.84*random())*pitch;
    if(terrain.grassExcluded?.(x,z,.10))continue;
    const field=mire.sample(x,z);
    const group=smooth(.30,.68,.62*noise3(x*.55,0,z*.55,seed+4441)+.38*noise3(x*1.7,0,z*1.7,seed+4447));
    let p={lawn:0,cotton:0,tall:0,shrublet:0};
    if(field && field.weight>.05) {
      if(field.shore<.06)continue;
      const crest=field.crest??field.hummock,lagg=field.margin,top=smooth(.45,.80,crest);
      const fringe=field.mat;
      const edge=field.hollow*(1-smooth(.25,.75,field.wetness*(1-crest)));
      p.lawn=(.70*field.lawn+.80*fringe+.30*field.hollow+.35*edge+.20*top)*(1-.70*lagg);
      p.cotton=(.15*field.lawn+.07*fringe+.14*top*(1-top*.5))*(1-lagg);
      p.tall=lagg*(.14+.92*group*group);
      p.shrublet=.80*top*(1-lagg)*(1-fringe);
      const clump=.30+1.4*group;
      for(const k of ['lawn','cotton','shrublet'])p[k]*=clump*field.weight/(.25+.75*field.weight);
      p.tall*=field.weight;
      // Low sedges mingle with taller clumps through the transition.
      p.lawn+=.22*lagg*group*field.weight;
    } else continue;
    const total=p.lawn+p.cotton+p.tall+p.shrublet;
    if(!(total>0) || random()>Math.min(.95,total))continue;
    let pick=random()*total,kind='lawn';
    for(const k of ['lawn','cotton','tall','shrublet']) {if(pick<p[k]){kind=k;break;}pick-=p[k];}
    const water=terrain.waterAt?.(x,z);
    if(water?.depth>0)continue;
    const fam=pools[kind][Math.floor(random()*pools[kind].length)];
    const size=(kind==='tall'?(.46+.72*random())*(.72+.28*field.weight):kind==='shrublet'?.70+.65*random():.62+.80*random())*(.85+.3*group);
    const y=height(x,z);
    const matrix=treeMatrix(x,y,z,TAU*random(),size,.85+.3*random(),.85+.3*random());
    const d=.06,dx=(height(x+d,z)-height(x-d,z))/(2*d),dz=(height(x,z+d)-height(x,z-d))/(2*d);
    matrix[1]=dx*matrix[0]+dz*matrix[2];matrix[9]=dx*matrix[8]+dz*matrix[10];
    let above=-Infinity,drowned=false;
    for(const [rx,ry,rz] of fam.roots) {
      const wx=x+matrix[0]*rx+matrix[8]*rz,wz=z+matrix[2]*rx+matrix[10]*rz;
      if(terrain.waterAt?.(wx,wz)?.depth>0){drowned=true;break;}
      above=Math.max(above,matrix[13]+matrix[1]*rx+size*ry+matrix[9]*rz-height(wx,wz));
    }
    if(drowned)continue;
    const sink=Math.max(0,above+.004);
    matrix[13]-=sink;rootGap=Math.max(rootGap,above-sink);
    const shade=.84+.32*random(),warm=random();
    const tint=[shade*(.93+.16*warm),shade,shade*(1.04-.14*warm)];
    counts[kind]++;
    if(water)wet++;
    patches.push({fam,kind,matrix,tint,size,x,y,z,zone:field?.zone??'forest',fadeSeed:(salt>>>0)%99991});
  }
  // Coarse spatial tiles keep the per-frame collection proportional to the view.
  const tile=4,tiles=new Map();
  if(!SWARD)patches.length=0;
  for(const p of patches) {
    const k=Math.floor(p.x/tile)+','+Math.floor(p.z/tile);
    if(!tiles.has(k))tiles.set(k,{x:(Math.floor(p.x/tile)+.5)*tile,z:(Math.floor(p.z/tile)+.5)*tile,y:p.y,items:[]});
    tiles.get(k).items.push(p);
  }
  const tileList=Array.from(tiles.values());
  const NEAR=4.5,MID=14,FAR=40;
  function collect(list,planes,eye,{shadow,screenScale}) {
    for(const t of tileList) {
      const reach=Math.hypot(t.x-eye[0],t.z-eye[2])-tile*.71;
      if(reach>FAR*screenScale+2 || (shadow && reach>22))continue;
      if(!intersectsBox(planes,t.x,t.y,t.z,tile*.5+.5,1.2,tile*.5+.5))continue;
      for(const p of t.items) {
        const h=p.fam.height*p.size;
        if(!intersectsBox(planes,p.x,p.y+h*.5,p.z,.3*p.size,h*.5+.05,.3*p.size))continue;
        const dist=Math.hypot(p.x-eye[0],p.y-eye[1],p.z-eye[2])/screenScale;
        const [near,mid,far]=p.fam.tiers;
        if(shadow) {if(dist<14 && p.kind!=='lawn')list.add(far,'solid',p.matrix,p.tint,-1);continue;}
        if(dist>=FAR)continue;
        let a,b,w;
        if(dist<NEAR-1){a=near;w=1;}
        else if(dist<NEAR){a=near;b=mid;w=1-smooth(NEAR-1,NEAR,dist);}
        else if(dist<MID-3){a=mid;w=1;}
        else if(dist<MID){a=mid;b=far;w=1-smooth(MID-3,MID,dist);}
        else {a=far;w=1-smooth(FAR-7,FAR,dist);if(w<1){list.add(far,'solidFade',p.matrix,p.tint,-1,w,1,p.fadeSeed);continue;}}
        if(w>=1 || !b)list.add(a,'solid',p.matrix,p.tint,-1);
        else {
          list.add(a,'solidFade',p.matrix,p.tint,-1,w,1,p.fadeSeed);
          list.add(b,'solidFade',p.matrix,p.tint,-1,w,-1,p.fadeSeed);
        }
      }
    }
  }
  const perKind={};for(const f of families)perKind[f.kind]=f.tiers.map(t=>Math.round(t.count/3));
  const inspect={perKind,count:patches.length,counts,wetCells:wet,maxRootGapM:rootGap,bytes,
    nearTriangles:patches.reduce((n,p)=>n+p.fam.tiers[0].count/3,0),
    farTriangles:patches.reduce((n,p)=>n+p.fam.tiers[2].count/3,0),
    stations:()=>patches.map(p=>({x:p.x,z:p.z,y:p.matrix[13],kind:p.kind,zone:p.zone,height:p.fam.height*p.size}))};
  return {bytes,collect,inspect};
}

// CPU preview hook (scripts/mire-r4/preview.py): raw prototype meshes.
export function swardPrototypeMeshes(seed,tier=0) {
  const protos=prototypes(seed),out=[];
  for(const [kind,list] of Object.entries(protos))for(const spec of list)
    out.push({kind,mesh:kind==='shrublet'?shrubletMesh(spec,tier):patchMesh(spec,tier)});
  return out;
}
