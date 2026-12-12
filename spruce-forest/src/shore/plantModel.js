// Boreal littoral prototypes in metres. The same growth points and blade axes
// are retained across reduction levels. No alpha cards or view-facing leaves.
import {PropMesh,tube} from '../props/propMesh.js';
import {TAU,add,sub,cross,norm,scale,mix,rng} from '../treeMath.js';

const CULM=0, LEAF=1, HEAD=2, PAD=3, PETAL=4, STALK=5, PAD_BACK=6;
const root=[.047,.031,.014], straw=[.245,.175,.079], green=[.099,.159,.044];
const joint=[.113,.119,.047], plume=[.19,.12,.074];
const point=(p,a,r,h)=>[p[0]+r*Math.cos(a),p[1]+h,p[2]+r*Math.sin(a)];
const axisAt=(s,t)=>point(s.base,s.lean,s.drift*t*(.24+.76*t),s.h*t);

function stalk(mesh,points,radii,sides,material,colors) {
  tube(mesh,points,radii,sides,(j,a)=>({color:colors[j],mat:material,uv:[a/TAU,j/(points.length-1)]}));
}

function blade(mesh,base,angle,length,reach,width,droop,turn,color,tier) {
  const centre=t=>point(base,angle+turn*t,reach*t*(.25+.75*t),length*t*(1-droop*t));
  const ts=[[0,.18,.39,.61,.8,.93],[0,.43,.75],[0,.57]][tier];
  let prev;
  for(const t of ts) {
    const dir=norm(sub(centre(t+.002),centre(t)));
    const side=[-Math.sin(angle+turn*t),0,Math.cos(angle+turn*t)];
    const face=norm(cross(side,dir)),p=centre(t);
    const w=width*(.72+.35*Math.sin(t*Math.PI))*(1-t*t)*(1+.12*tier);
    const row=(tier===2?[-1,1]:[-1,0,1]).map(k=>{
      const keel=k===0?.34*w:0;
      const n=norm(add(face,scale(side,k*.43+.12*Math.sin(5*t))));
      const pigment=scale(mix(root,color,Math.min(1,.70+t*2)),k===0?1.12:1);
      return mesh.vertex(add(p,add(scale(side,w*k),scale(face,keel))),n,[.5+.5*k,t],pigment,LEAF);
    });
    if(prev)for(let j=1;j<row.length;j++){
      mesh.oriented(prev[j-1],prev[j],row[j-1]);
      mesh.oriented(prev[j],row[j],row[j-1]);
    }
    prev=row;
  }
  const tip=mesh.vertex(centre(1),[0,1,0],[.5,1],mix(color,straw,.19),LEAF);
  for(let j=1;j<prev.length;j++)mesh.oriented(prev[j-1],prev[j],tip);
}

function grain(mesh,base,tip,width,color,tier) {
  const v=norm(sub(tip,base));
  const side=norm(cross(v,Math.abs(v[1])>.85?[1,0,0]:[0,1,0]));
  const n=norm(cross(v,side));
  const shoulder=mix(base,tip,.45);
  const a=mesh.vertex(base,n,[.5,0],scale(color,.68),HEAD);
  const b=mesh.vertex(add(shoulder,scale(side,width)),n,[1,.45],color,HEAD);
  const c=mesh.vertex(sub(shoulder,scale(side,width)),n,[0,.45],color,HEAD);
  const d=mesh.vertex(tip,n,[.5,1],mix(color,straw,.34),HEAD);
  if(tier===0){
    const keel=mesh.vertex(add(shoulder,scale(n,width*.75)),norm(add(n,side)),[.5,.45],scale(color,1.18),HEAD);
    mesh.oriented(a,b,keel);mesh.oriented(a,keel,c);
    mesh.oriented(keel,b,d);mesh.oriented(c,keel,d);
  }else{
    mesh.oriented(a,b,c);mesh.oriented(c,b,d);
  }
}

// Loose asymmetric panicle. Drooping branchlets fork away from the backbone,
// leaving negative space even in the outer LOD. Colour changes tip to base.
function panicle(mesh,s,tier) {
  const at=t=>point(axisAt(s,1),s.lean,s.plumeLength*.48*t*t,s.plumeLength*t*(1-.28*t));
  const count=[14,9,5][tier],r=.0025*(1+.2*tier);
  stalk(mesh,[at(0),at(.55),at(1)],[r,r*.61,r*.18],3,HEAD,[joint,plume,straw]);
  for(let i=0;i<count;i++) {
    const t=(i+.28)/count, start=at(t), a=s.lean+2.4*i;
    const spread=s.plumeLength*(.13+.19*Math.sin(Math.PI*t))*(.84+.16*Math.sin(i*17));
    const elbow=point(start,a,spread*.62,.062*(1-.48*t));
    const end=point(elbow,a+.18,spread*.54,.008-.033*(1-t));
    if(tier<2)stalk(mesh,[start,elbow,end],[r*.58,r*.40,r*.15],3,HEAD,[joint,plume,plume]);
    const n=[5,3,2][tier];
    for(let j=0;j<n;j++){
      const origin=mix(elbow,end,j/(n+.1));
      const size=(.025+.021*(1-t))*(1+.13*Math.cos(i+j));
      grain(mesh,origin,point(origin,a+.89*Math.sin(23*j+i),size,-size*(.32+.41*j/n)),
        [ .0027,.0048,.008][tier],mix(plume,straw,.24+.19*Math.cos(i*.5+j)),tier);
    }
  }
}

function reed(mesh,s,tier) {
  const ts=tier===0?[0,.2,.4,.6,.77,.9,1]:[0,.43,.77,1];
  stalk(mesh,ts.map(t=>axisAt(s,t)),ts.map(t=>s.r*(1-.77*t)*(1+.14*tier)),[6,4,3][tier],CULM,
    ts.map(t=>mix(root,s.color,Math.min(1,.23+1.6*t))));
  for(let i=0;i<s.leaves.length;i++) {
    const l=s.leaves[i];
    if(tier===2 && i%2) continue;
    const p=axisAt(s,l.t),c=mix(s.color,straw,l.dry);
    // Leaf-sheath wraps the internode below its blade collar.
    if(tier===0)stalk(mesh,[axisAt(s,l.t-.055),p,axisAt(s,l.t+.003)],
      [s.r*(1-.77*l.t),s.r*1.38*(1-.77*l.t),s.r*(1-.77*l.t)],5,CULM,[s.color,c,joint]);
    blade(mesh,p,l.a,l.h,l.reach,l.w,l.droop,l.turn,c,tier);
  }
  if(s.flowers)panicle(mesh,s,tier);
}

function rush(mesh,s,tier) {
  const ts=tier===2?[0,.83,1]:[0,.58,.87,1];
  stalk(mesh,ts.map(t=>axisAt(s,t)),ts.map(t=>s.r*(1-.96*t*t)*(1+.18*tier)),[6,4,3][tier],CULM,
    ts.map(t=>mix(root,s.color,Math.min(1,.16+2*t))));
  if(s.flowers)for(let i=0;i<[6,4,3][tier];i++){
    const p=axisAt(s,.86),a=s.lean+i*2.39,b=point(p,a,.018+.017*Math.sin(i*.7),.015+.009*i);
    if(tier<2)stalk(mesh,[p,b],[.0014,.0008],3,CULM,[joint,joint]);
    grain(mesh,b,point(b,a,.009,.014+.01*Math.sin(i)),.0048*(1+.15*tier),[.125,.056,.021],tier);
  }
}

// Equisetum fluviatile shares shallow, sheltered sites with club-rush.
// A green hollow axis grows above dark toothed node sheaths. Sparse whorls
// start above the inundated base; several culms remain unbranched.
function horsetail(mesh,s,tier,index) {
  const ts=[0,.48,.78,1];
  stalk(mesh,ts.map(t=>axisAt(s,t)),ts.map(t=>s.r*(1-.82*t*t)),[6,4,3][tier],CULM,
    ts.map(t=>mix(root,s.color,Math.min(1,.38+2*t))));
  const nodes=6+index%4;
  for(let j=2;j<nodes;j++){
    const t=j/nodes,p=axisAt(s,t),r=s.r*(1-.82*t*t);
    if(tier===0)stalk(mesh,[axisAt(s,t-.012),p,axisAt(s,t+.004)],[r,r*1.22,r*.78],
      5,CULM,[s.color,[.065,.050,.022],s.color]);
    if(index%3===0 || j%2===0 && tier===2)continue;
    const length=s.h*.14*Math.sin(Math.PI*t),n=[5,4,3][tier];
    for(let k=0;k<n;k++){
      const a=s.lean+j*.32+k*TAU/n;
      const tip=point(p,a,length*(.8+.19*Math.cos(a)),.044+length*.59);
      if(tier<2)stalk(mesh,[p,tip],[.0018*(1+.2*tier),.00065],3,CULM,[joint,s.color]);
      else grain(mesh,p,tip,.0024,s.color,tier);
    }
  }
}

function clump(mesh,kind,variant,tier) {
  const random=rng(84357+7281*variant+(kind==='rush'?467:kind==='sedge'?827:0)),roots=[];
  const count=kind==='reed'?5:kind==='rush'?11:17;
  for(let i=0;i<count;i++) {
    const a=TAU*random(),radius=Math.sqrt(random())*(kind==='sedge'?.058:.16);
    const base=point([0,0,0],a,radius,-.005),lean=a+(random()-.5)*1.3;
    const dry=random(),color=kind==='rush'?mix([.046,.094,.069],[.12,.166,.074],dry):
      mix([.061,.121,.043],[.168,.204,.062],dry);
    roots.push(base);
    if(kind==='sedge'){
      const h=.31+.40*random(),reach=.13+.34*random(),w=.004+.005*random(),bend=.53+.65*random(),turn=(random()-.5);
      if(tier!==2 || i%3!==1)blade(mesh,base,a,h,reach,w,bend,turn,i%7?color:straw,tier);
      continue;
    }
    const s={base,lean,h:(kind==='rush'?.90:1.55)*(.81+.55*random()),
      r:(kind==='rush'?.0058:.007)*(.70+.71*random()),drift:.078+.24*random(),
      flowers:random()<(kind==='rush'?.54:.38),plumeLength:.18+.14*random(),color};
    if(kind==='reed'){
      const n=5+Math.floor(random()*2);
      s.leaves=Array.from({length:n},(_,j)=>{
        const t=.22+.68*(j+.22*random())/n;
        return {t,a:lean+j*2.76+random()*.72,reach:(.20+.22*random())*(1.3-.48*t),
          h:.12+.20*random(),w:.009+.007*random(),droop:.84+.66*random(),turn:(random()-.5)*.8,
          dry:Math.max(0,.35-t)*.8};
      });
      reed(mesh,s,tier);
    }else if(tier<2 || i%3!==1){
      if(variant===2)horsetail(mesh,s,tier,i);
      else rush(mesh,s,tier);
    }
  }
  return roots;
}

// Close the leaf around both edges of its sinus and around the cupped rim.
// The lower epidermis rests on the horizontal water plane over the inner
// disc. At grazing angles a lifted rim exposes its darker lower tissue.
function closePad(mesh) {
  const count=mesh.count, faces=mesh.i.slice(), boundary=new Map();
  for(let i=0;i<count;i++) {
    const k=12*i, v=mesh.v;
    mesh.vertex([v[k],Math.max(0,v[k+1]-.0019),v[k+2]],[-v[k+3],-v[k+4],-v[k+5]],
      [v[k+6],v[k+7]],[v[k+8]*.84,v[k+9]*.66,v[k+10]*.83],PAD_BACK);
  }
  for(let i=0;i<faces.length;i+=3) {
    const a=faces[i], b=faces[i+1], c=faces[i+2];
    mesh.tri(a+count,c+count,b+count);
    for(const [u,v] of [[a,b],[b,c],[c,a]]) {
      const key=Math.min(u,v)*count+Math.max(u,v);
      if(!boundary.delete(key)) boundary.set(key,[u,v]);
    }
  }
  for(const [a,b] of boundary.values()) {
    mesh.tri(b,a,a+count);mesh.tri(b,a+count,b+count);
  }
}

// Insertion lies inside the oval, with two rounded basal lobes flanking a
// slit. The lower surface of the leaf meets the water and its raised, curling
// rim is millimetres thick. A petiole connects the insertion to the bed.
function lily(mesh,variant,tier,flower) {
  const random=rng(4627+variant*589),phase=TAU*random(),gap=.052+.11*random();
  const length=.105+.037*random(),width=.079+.027*random();
  const color=mix([.052,.110,.040],[.120,.176,.065],random()), n=[38,22,12][tier];
  const rings=tier===2?[.48,1]:[.11,.32,.56,.78,1];
  const centre=mesh.vertex([0,.0013,0],[0,1,0],[.5,0],color,PAD);
  let prev=[];
  for(const t of rings){
    const row=[];
    for(let j=0;j<=n;j++){
      const a=gap+(TAU-.95*gap-gap)*j/n;
      const lobe=1-.30*Math.exp(-Math.min(j,n-j)*16/n);
      const undulate=1+.026*Math.sin(3*a+phase)+.013*Math.cos(8*a-phase);
      const x=width*Math.sin(a)*t*lobe*undulate;
      const z=length*(.38-Math.cos(a))*t*lobe*undulate;
      const curl=.0022+.008*Math.pow(Math.max(0,Math.cos(a-phase)),6);
      // A bearing midrib stiffens the distal leaf. A shallow fold on
      // either side gives it a legible axis as the sky reflection moves.
      const k=x/width, distal=Math.max(0,-Math.cos(a));
      const keel=Math.exp(-22*k*k)*Math.min(1,t*3)*(1-.68*t);
      const wing=.72+.28*Math.sin(a+phase);
      const height=.0013+t*t*t*curl*(.44+.56*Math.sin(2*a+phase)**2)
        +(.0042+.0013*variant)*keel*distal*wing;
      row.push(mesh.vertex([x,height,z],[0,1,0],[j/n,t],
        scale(color,1+.054*Math.sin(3*a+phase)*t),PAD));
    }
    for(let j=0;j<n;j++){
      if(!prev.length)mesh.oriented(centre,row[j],row[j+1]);
      else{
        mesh.oriented(prev[j],row[j],row[j+1]);mesh.oriented(prev[j],row[j+1],prev[j+1]);
      }
    }
    prev=row;
  }
  mesh.smoothNormals();
  closePad(mesh);
  // The stalk's vertical coordinates scale with this individual leaf's
  // measured column in the vertex shader. Both attachment points stay pinned.
  stalk(mesh,[[0,-1,0],[.023,-.54,-.007],[-.009,-.14,.011],[0,.0013,0]],
    [.0027,.0024,.0020,.0028],tier===0?5:3,STALK,[root,joint,green,green]);
  if(!flower)return;
  const p=[.048,.052,.044];
  stalk(mesh,[[0,-1,0],[.019,-.55,.012],[p[0],0,p[2]],p],[.0035,.0031,.0032,.004],4,STALK,[root,joint,green,joint]);
  const top=[.80,.53,.037],base=[.25,.25,.037];
  for(let i=0;i<5;i++){
    const a=TAU*i/5+phase;
    const normal=norm([Math.cos(a),.30,Math.sin(a)]),edge=[-Math.sin(a),0,Math.cos(a)];
    const mid=point(p,a,.012,.008),tip=point(p,a,.017,.021);
    const origin=mesh.vertex(p,normal,[.5,0],base,PETAL);
    const l=mesh.vertex(sub(mid,scale(edge,.010)),normal,[0,.5],top,PETAL);
    const r=mesh.vertex(add(mid,scale(edge,.010)),normal,[1,.5],top,PETAL);
    const e=mesh.vertex(tip,normal,[.5,1],top,PETAL);
    mesh.oriented(origin,l,r);mesh.oriented(l,r,e);
  }
  const disk=point(p,0,0,.0145);
  const id=mesh.vertex(disk,[0,1,0],[.5,.5],[.49,.31,.033],PETAL);
  let last;
  for(let j=0;j<=10;j++){
    const a=TAU*j/10+phase;
    const i=mesh.vertex(point(disk,a,.009,.002),[0,1,0],[0,0],j%2?top:base,PETAL);
    if(j>0)mesh.oriented(id,last,i);
    last=i;
  }
}

export function shorePlantModel(kind,variant,tier,flower=false) {
  const mesh=new PropMesh();
  const roots=kind==='lily'?[]:clump(mesh,kind,variant,tier);
  if(kind==='lily')lily(mesh,variant,tier,flower);
  return {...mesh.finish(kind),roots};
}
