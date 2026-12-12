// The ordinary forest root sheet ends just below a level planting datum.
// A newly incised slope exposes that open rim. Use the same sewn bole ring,
// close it into actual soil and leave the exposed lateral axes to their
// forked, solid geometry. Between the coarse/fine rings the collar overlaps
// the shaft by a narrow inward bevel to enclose the tessellation difference.
import {PropMesh} from './props/propMesh.js';
import {plantedTreeMatrix} from './stand.js';
import {transformPoint} from './engine/math.js';

export function bankCollar(tree,siteHeight,terrain,join) {
  const mesh=new PropMesh(),m=plantedTreeMatrix(tree,siteHeight);
  const rows=12,n=join.length-1;
  const loops=[];
  for(let j=0;j<=rows;j++) {
    const t=j/rows,ids=[];
    for(const {p,uv,color} of join) {
      const top=transformPoint(m,p),dx=top[0]-tree.x,dz=top[2]-tree.z;
      const r=Math.hypot(dx,dz),a=Math.atan2(dz,dx);
      const spread=tree.scale*(.16+.14*Math.cos(3*a+tree.yaw)**2+.13*Math.cos(5*a-tree.yaw)**4);
      const distance=spread*t*t-.008*tree.scale*(1-t)**12;
      const x=top[0]+distance*dx/r,z=top[2]+distance*dz/r;
      // Preserve the scanned bole seam, then follow a smooth skirt to a
      // lower ring sampled below each actual triangle it crosses.
      const end=terrain.groundHeight(x,z)-.13*tree.scale;
      const y=top[1]+.025*tree.scale*(1-t)**12+(Math.min(top[1]-.12*tree.scale,end)-top[1])*t;
      ids.push(mesh.vertex([x,y,z],[dx/r,0,dz/r],[uv[0],uv[1]-Math.hypot(y-top[1],distance)/.44],color,0));
    }
    loops.push(ids);
  }
  for(let j=1;j<=rows;j++)for(let k=0;k<n;k++){
    const a=loops[j-1][k],b=loops[j][k],c=loops[j][k+1],d=loops[j-1][k+1];
    mesh.oriented(a,b,c);mesh.oriented(a,c,d);
  }
  // Narrow gullies can pass between adjacent samples on the last ring.
  // Sink each distal triangle through every crossed bank depression sampled
  // on its edges and interior. Every correction moves toward the soil.
  const sink=new Float32Array(mesh.count);
  for(let f=(rows-1)*n*6;f<mesh.i.length;f+=3) {
    const ids=mesh.i.slice(f,f+3),p=ids.map(id=>mesh.pos(id));
    // Folded near-vertical rims can fall away within a single distal edge.
    // Survey a triangular lattice at 1 cm horizontal pitch before sinking
    // both rows. Include quarter-edge samples even on the smallest collar.
    const span=Math.max(...p.map((a,k)=>Math.hypot(a[0]-p[(k+1)%3][0],a[2]-p[(k+1)%3][2])));
    const steps=4*Math.max(1,Math.ceil(span/.04));
    for(let i=0;i<=steps;i++)for(let j=0;j<=steps-i;j++){
      const a=i/steps,b=j/steps,c=1-a-b;
      const x=a*p[0][0]+b*p[1][0]+c*p[2][0],z=a*p[0][2]+b*p[1][2]+c*p[2][2];
      const y=a*p[0][1]+b*p[1][1]+c*p[2][1];
      const excess=y-terrain.groundHeight(x,z)+.035;
      if(excess>0)for(const id of ids)sink[id]=Math.max(sink[id],excess);
    }
  }
  for(const row of loops) sink[row[0]]=sink[row[n]]=Math.max(sink[row[0]],sink[row[n]]);
  for(let i=0;i<mesh.count;i++)mesh.v[12*i+1]-=sink[i];
  mesh.smoothNormals();
  // Smooth the periodic UV seam using the normals from both copies.
  for(let j=0;j<=rows;j++) {
    const a=loops[j][0]*12+3,b=loops[j][n]*12+3;
    const sum=[0,1,2].map(k=>mesh.v[a+k]+mesh.v[b+k]),len=Math.hypot(...sum)||1;
    for(let k=0;k<3;k++)mesh.v[a+k]=mesh.v[b+k]=sum[k]/len;
  }
  return mesh.finish('Rim tree collar');
}
