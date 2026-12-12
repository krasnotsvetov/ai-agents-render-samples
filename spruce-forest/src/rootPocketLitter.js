import {DetailMesh,addNeedle,addFragment} from './groundDebris.js';
import {makeRootPaths} from './rootPaths.js';
import {basalSurface} from './rootMoss.js';
import {rng} from './treeMath.js';

// Locate the first low lip beyond a raised root shoulder on its lee side.
// Distances use the prototype's own bark and a fixed soil datum so the
// horizontal tracks stay registered as planting strength changes.
export function makePocketSupport(colonies,seed,growth,wood,allowShear=false) {
  const shape=makeRootPaths(seed), moss=colonies?.map(m=>basalSurface(m,growth,10,allowShear));
  const top=(j,x,z,sx,sz)=>sx||sz
    ? Math.max(wood[j].sheared(x,z,sx,sz),moss?.[j].sheared(x,z,sx,sz)??-Infinity)
    : Math.max(wood[j](x,z),moss?.[j](x,z)??-Infinity);
  const routes=[];
  for(const [id,root] of shape.roots.entries()) {
    if(root.order)continue;
    const random=rng(seed^Math.imul(id+1,0x329e26b5)),side=id%3===0?-1:1;
    const t0=.035+.17*random(),t1=.56+.26*random(), phase=6.28*random();
    const track=[];
    for(let i=1;i<root.points.length-1;i++) {
      const t=i/(root.points.length-1);
      if(t<t0||t>t1)continue;
      const prev=root.points[i-1],p=root.points[i],next=root.points[i+1];
      const yaw=Math.atan2(next.z-prev.z,next.x-prev.x),sx=-side*Math.sin(yaw),sz=side*Math.cos(yaw);
      let high=-Infinity,bank=null;
      for(let j=0;j<=16;j++) {
        const d=p.width*(.08+j*.135);
        const x=(p.x+sx*d)*growth,z=(p.z+sz*d)*growth;
        const y=wood[1](x,z)/growth;
        if(!Number.isFinite(y))continue;
        high=Math.max(high,y);
        if(high-y<.013 || y>.035)continue;
        if(y<-.065)break;
        bank={x:x/growth+sx*.012,z:z/growth+sz*.012,yaw,t,width:.020+.023*(.5+.5*Math.sin(12*t+phase))};
        break;
      }
      if(bank)track.push(bank);
    }
    if(track.length>1)routes.push({id,track,major:root.major});
  }
  return {top,growth,routes,stemRadius:shape.size};
}

function siteFor(tree,base,support) {
  const x=tree.x??0,z=tree.z??0,scale=tree.scale??1,yaw=tree.yaw??0;
  const c=Math.cos(yaw),s=Math.sin(yaw),wx=tree.widthX??1,wz=tree.widthZ??1;
  const grow=support.growth,leanX=tree.leanX??0,leanZ=tree.leanZ??0;
  const sx=(c*leanX-s*leanZ)/wx,sz=(s*leanX+c*leanZ)/wz;
  return {x,z,scale,base,support,reach:2.9*scale*Math.max(wx,wz),
    world(u,v) {return [x+scale*(c*wx*u+s*wz*v),z+scale*(c*wz*v-s*wx*u)];},
    wood(px,pz,tier) {
      const dx=(px-x)/scale,dz=(pz-z)/scale;
      const u=(c*dx-s*dz)/wx,v=(s*dx+c*dz)/wz;
      if(u*u+v*v<support.stemRadius**2*.90)return Infinity;
      return base+scale/grow*support.top(tier,u*grow,v*grow,sx,sz);
    }};
}

function isStableFootprint(verts,write,supportAt,scale) {
  let lowY=Infinity,highY=-Infinity,ok=true;
  const signedSeat=[Infinity,Infinity];
  for(let n=write;n<verts.length;n+=12) {
    const hi=supportAt(verts[n],verts[n+2],1,true),mid=supportAt(verts[n],verts[n+2],0,true);
    if(!Number.isFinite(hi+mid) || Math.abs(hi-mid)>.011){ok=false;break;}
    signedSeat[0]=Math.min(signedSeat[0],Math.max(0,hi-mid));
    signedSeat[1]=Math.min(signedSeat[1],Math.max(0,mid-hi));
    lowY=Math.min(lowY,hi);highY=Math.max(highY,hi);
  }
  // This all-wood mask is independent of the site's soil/moss level.
  // Buried and exposed versions of a trap therefore keep the same XY.
  return ok && Math.max(...signedSeat)<=.0009 && highY-lowY<=(scale?.019:.016);
}

function seatOnShells(mesh,write,indices,surface) {
  const verts=mesh.vertices;
  const anchor=[-1,-1],seat=[Infinity,Infinity];
  for(let n=write;n<verts.length;n+=12) {
    const px=verts[n],pz=verts[n+2],h=[surface(px,pz,0),surface(px,pz,1)];
    verts[n+1]=Math.max(...h)+.00008+Math.max(0,verts[n+1]);
    for(let k=0;k<2;k++)if(Math.max(...h)-h[k]<seat[k]) {
      seat[k]=Math.max(...h)-h[k];anchor[k]=n;
    }
  }
  for(const n of anchor) {
    const x=verts[n],z=verts[n+2];
    verts[n+1]=Math.max(surface(x,z),surface(x,z,0))+.00008;
  }
  // A needle spanning a tiny bark fissure can have supported tips yet
  // cross the shell at its middle. Tessellate only the affected faces.
  const mid=(head,k)=>(verts[head[0]+k]+verts[head[1]+k]+verts[head[2]+k])/3;
  const originalEnd=mesh.indices.length;
  for(let f=indices;f<originalEnd;f+=3) {
    const tri=mesh.indices.slice(f,f+3),head=tri.map(i=>12*i);
    const x=mid(head,0),z=mid(head,2),y=mid(head,1),ymax=Math.max(surface(x,z),surface(x,z,0));
    if(y>=ymax-.0002)continue;
    const vertex=verts.length/12;
    for(let k=0;k<12;k++)verts.push(k===1?ymax+.00015:mid(head,k));
    mesh.indices[f+2]=vertex;
    mesh.triangle(tri[1],tri[2],vertex);mesh.triangle(tri[2],tri[0],vertex);
  }
  if(mesh.indices.length>originalEnd)for(let f=indices;f<mesh.indices.length;f+=3) {
    const head=mesh.indices.slice(f,f+3).map(i=>12*i),x=mid(head,0),z=mid(head,2);
    const delta=Math.max(surface(x,z),surface(x,z,0))-mid(head,1);
    if(delta>.0002) {
      const loose=head.filter(n=>!anchor.includes(n));
      for(const n of loose)verts[n+1]+=(delta+.0001)*3/loose.length;
    }
  }
}

// Each band consists of successive small traps rather than point-centred
// piles. The roots, moss caps and terrain jointly support the newest layer.
export function makeRootPocketLitter(terrain,trees,supports,seed,onPiece) {
  const mesh=new DetailMesh();
  if(!terrain.siteStrengths.some(x=>x>0))return mesh.finish();
  const sites=trees.map((tree,i)=>siteFor(tree,terrain.siteHeights[i],supports[tree.prototypeIndex??0]));
  const floor=terrain.details.supportHeight;
  for(let i=0;i<sites.length;i++) {
    const site=sites[i],strength=terrain.siteStrengths[i];
    if(trees[i].rimWood || strength===0 || (i!==0 && Math.hypot(site.x,site.z)>14))continue;
    const near=sites.filter(q=>Math.hypot(q.x-site.x,q.z-site.z)<q.reach+site.reach);
    function supportAt(x,z,tier,canonical=false) {
      let y=canonical ? -.045 : floor(x,z);
      for(const q of near) {
        if(Math.abs(x-q.x)>q.reach || Math.abs(z-q.z)>q.reach)continue;
        let h=q.wood(x,z,tier);
        if(canonical)h-=q.base;
        y=Math.max(y,h);
      }
      return y;
    }
    const surface=(x,z,tier=1)=>supportAt(x,z,tier);
    for(const {id,track,major} of site.support.routes) {
      if(i!==0&&!major)continue;
      const runSeed=seed^Math.imul(i+1,0x447f823d)^Math.imul(id+1,0xb50cf157);
      const random=rng(runSeed),phase=random()*6.28;
      for(let k=1;k<track.length;k++) {
        const a=track[k-1],b=track[k];
        const span=Math.hypot(b.x-a.x,b.z-a.z);
        // Where the ridge disappears underground, leave an actual break.
        if(span>.14)continue;
        const width=.5*(a.width+b.width),density=.35+.65*(.5+.5*Math.sin(b.t*13+phase));
        const count=Math.ceil(Math.min(1,site.scale)*span*width*(i===0?30000:6000)*density);
        for(let j=0;j<count;j++) {
          const chance=random(), item=rng(random()*4294967296);
          if(chance>=strength)continue;
          const t=item(),turn=b.yaw-a.yaw;
          const yaw=a.yaw+Math.atan2(Math.sin(turn),Math.cos(turn))*t;
          const d=(item()+item()+item()-1.5)*width;
          const u=a.x+(b.x-a.x)*t-d*Math.sin(yaw),v=a.z+(b.z-a.z)*t+d*Math.cos(yaw);
          const [x,z]=site.world(u,v);
          const write=mesh.vertices.length,indices=mesh.indices.length;
          const angle=yaw-(trees[i].yaw??0)+(item()-.5)*.8;
          const scale=item()<.031;
          // Generate the same footprint and shape at every strength. A constant
          // datum is enough here because every vertex will be projected below.
          if(scale)addFragment(mesh,x,z,()=>0,item,false,angle);
          else addNeedle(mesh,x,z,()=>0,item,angle,.21+.70*item());
          if(!isStableFootprint(mesh.vertices,write,supportAt,scale)) {
            mesh.vertices.length=write;mesh.indices.length=indices;continue;
          }
          seatOnShells(mesh,write,indices,surface);
          if(onPiece)onPiece({tree:i,root:id,kind:scale?'scale':'needle',first:write/12,end:mesh.vertices.length/12,x,z,surface,floor});
        }
      }
    }
  }
  return mesh.finish();
}
