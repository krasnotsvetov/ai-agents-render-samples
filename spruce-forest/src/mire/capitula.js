import {mireRows} from './spatial.js';
import {GPUMesh} from '../engine/gpu.js';
import {intersectsBox,treeMatrix} from '../engine/math.js';
import {PropMesh,noise3,smooth} from '../props/propMesh.js';
import {TAU,rng,norm} from '../treeMath.js';

const tileSize=2,spacing=.125,fadeStart=1.5,fadeEnd=3.55;

function colony(random) {
  const mesh=new PropMesh(),roots=[];
  // Shoots interlock at their margins. Older, lower capitula sit between
  // brighter buds, keeping each island irregular along its upper surface.
  const count=12+Math.floor(13*random()),turn=random()*TAU;
  const elongation=.80+.73*random(),bend=1.6*(random()-.5);
  for(let j=0;j<count;j++) {
    const a=turn+j*2.4000+random()*.55;
    const r=.0084*Math.sqrt(j)*(.67+random()*.56);
    const x=r*Math.cos(a)*elongation,z=r*(Math.sin(a)/elongation+bend*Math.cos(2*a)*r/.05);
    const h=(.0032+.0042*random())*(1-.23*r/.05);
    const radius=.0036+.0037*random();
    const tone=.91+.13*random();
    // Per-instance R and G carry the site's moss and tone. The physical
    // branch continuously samples its own position in the carpet chart.
    const vertex=(dx,dy,dz,n,color)=>mesh.vertex([x+dx,dy,z+dz],n,[color,-4.0],[1,tone,1],4);
    roots.push([x,z]);
    // Stocky radial branches converge at a compact bud. Each branch has
    // convex paired flanks and its own curved, lifted or pendant tip.
    const tip=vertex(0,h,0,[0,1,0],1.0);
    const dirs=5+Math.floor(3*random()),phase=TAU*random();
    const ring=[];
    for(let k=0;k<dirs;k++) {
      const t=phase+TAU*(k+.3*random())/dirs,u=Math.cos(t),v=Math.sin(t);
      const widen=radius*(.21+.085*random());
      const dx=radius*(.8+.45*random()),edgeY=h*(.41+.36*random());
      const at=(d,w,y,n,color)=>vertex(d*u-w*v,y,d*v+w*u,n,color);
      const bud=at(radius*.27,0,h*.84,norm([.4*u,1,.4*v]),1.06);
      const base=at(radius*.18,0,-.004,[u,0,v],.40);
      const l=at(dx*.55,-widen,edgeY-.00070,norm([.55*v,.83,-.55*u]),.84);
      const ridge=at(dx*.62,0,edgeY+.00095,[0,1,0],1.15);
      const rr=at(dx*.55,widen,edgeY-.00070,norm([-.55*v,.83,.55*u]),.88);
      const end=at(dx,(random()-.5)*widen,edgeY-.0015+.0027*random(),norm([u,.51,v]),1.01);
      mesh.oriented(base,bud,l);mesh.oriented(base,rr,bud);
      mesh.oriented(l,bud,ridge);mesh.oriented(ridge,bud,rr);
      mesh.oriented(l,ridge,end);mesh.oriented(ridge,rr,end);
      ring.push(bud);
    }
    for(let k=0;k<ring.length;k++)mesh.oriented(tip,ring[k],ring[(k+1)%ring.length]);
  }
  return {mesh:mesh.finish('Sphagnum branch heads'),roots};
}

export function buildCapitula(device,terrain) {
  if(!terrain.mire)return null;
  const {seed,sample}=terrain.mire;
  const tiles=new Map(),specs=[];
  let bytes=0,colonies=0,heads=0,rootGap=0;
  for(let i=0;i<8;i++) {
    const {mesh,roots}=colony(rng(seed+5527+i*7451));
    const gpu=new GPUMesh(device,'Branching sphagnum capitula',mesh);
    specs.push({gpu,roots});bytes+=gpu.bytes;
  }
  const key=(x,z)=>x+','+z;
  for(const [j,x0,x1] of mireRows(terrain.mire,spacing))
    for(let k=x0;k<=x1;k++) {
      const siteSeed=terrain.mire.seedAt((k+.5)*spacing,(j+.5)*spacing);
      const random=rng(siteSeed^Math.imul(k,0x27d4eb2d)^Math.imul(j,0x165667b1));
      const x=(k+random())*spacing,z=(j+random())*spacing;
      const habitat=sample(x,z);
      if(!habitat || habitat.weight<.55 || habitat.moss<.26 || habitat.shore<.04)continue;
      const patch=noise3(x*2.9,0,z*2.6,habitat.seed+972);
      const chance=habitat.weight*habitat.moss*(.21+.74*smooth(.24,.69,patch));
      if(random()>chance || terrain.waterAt?.(x,z)?.depth>0)continue;
      const size=.68+.50*random();
      const spec=specs[Math.floor(random()*specs.length)];
      const y=terrain.groundHeight(x,z),d=.046;
      const dx=(terrain.groundHeight(x+d,z)-terrain.groundHeight(x-d,z))/(2*d);
      const dz=(terrain.groundHeight(x,z+d)-terrain.groundHeight(x,z-d))/(2*d);
      const matrix=treeMatrix(x,y,z,TAU*random(),size,.86+.22*random());
      matrix[1]=dx*matrix[0]+dz*matrix[2];
      matrix[9]=dx*matrix[8]+dz*matrix[10];
      let gap=-Infinity;
      for(const [u,v] of spec.roots) {
        const base=y+matrix[1]*u+matrix[9]*v-.004*size;
        const soil=terrain.groundHeight(x+matrix[0]*u+matrix[8]*v,z+matrix[2]*u+matrix[10]*v);
        gap=Math.max(gap,base-soil);
      }
      const sink=Math.max(0,gap+.0012),home=y-sink;
      rootGap=Math.max(rootGap,gap-sink);
      const tint=[habitat.moss,terrain.toneAt(x,z),1];
      const id=key(Math.floor(x/tileSize),Math.floor(z/tileSize));
      if(!tiles.has(id))tiles.set(id,[]);
      tiles.get(id).push({x,z,home,spec,matrix,tint,size});
      colonies++;heads+=spec.roots.length;
    }
  const inspect={colonies,heads,bytes,rootGapM:rootGap,fadeStart,fadeEnd};
  function collect(list,planes,eye,screenScale) {
    const far=fadeEnd*screenScale+.1;
    const startX=Math.floor((eye[0]-far)/tileSize),endX=Math.floor((eye[0]+far)/tileSize);
    const startZ=Math.floor((eye[2]-far)/tileSize),endZ=Math.floor((eye[2]+far)/tileSize);
    for(let j=startZ;j<=endZ;j++)for(let k=startX;k<=endX;k++) {
      const row=tiles.get(key(k,j));
      if(!row)continue;
      for(const {x,z,home,spec,matrix,tint,size} of row) {
        const distance=Math.hypot(x-eye[0],home-eye[1],z-eye[2])/screenScale;
        if(distance>=fadeEnd || !intersectsBox(planes,x,home,z,.080,.065,.080))continue;
        // Settle progressively into the photographed mat. Every branch
        // retains its world XZ and the thinning has no random screen mask.
        const weight=1-smooth(fadeStart,fadeEnd,distance);
        matrix[5]=size*(.15+.85*weight);
        matrix[13]=home-.006*size*(1-weight);
        list.add(spec.gpu,'solid',matrix,tint,-1);
      }
    }
  }
  return {bytes,inspect,collect};
}
