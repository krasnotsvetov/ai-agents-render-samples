// Reorder triangles into small spatial ranges. A range retains the original
// vertex buffers and index format, so drawing a visible cluster only changes
// firstIndex and indexCount. Bounds include triangles crossing cell edges.
export function clusterMesh(mesh,cellY,cellXZ=Infinity,splitRoot=0) {
  const idx=mesh.indices, v=mesh.vertices, groups=[], cells=new Map();
  const ids=new Uint16Array(idx.length/3);
  for(let f=0;f<idx.length;f+=3) {
    const a=12*idx[f],b=12*idx[f+1],c=12*idx[f+2];
    const x=Math.floor((v[a]+v[b]+v[c])/(3*cellXZ)),y=Math.floor((v[a+1]+v[b+1]+v[c+1])/(3*cellY));
    const z=Math.floor((v[a+2]+v[b+2]+v[c+2])/(3*cellXZ));
    const key=x+64*(z+64*y)+(f<splitRoot?2**40:0);
    let id=cells.get(key);
    if(id===undefined) {
      id=groups.length;cells.set(key,id);
      groups.push({lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity],count:0});
    }
    const group=groups[id];ids[f/3]=id;group.count+=3;
    for(let k=0;k<3;k++){
      group.lo[k]=Math.min(group.lo[k],v[a+k],v[b+k],v[c+k]);group.hi[k]=Math.max(group.hi[k],v[a+k],v[b+k],v[c+k]);
    }
  }
  let offset=0;
  for(const g of groups){g.firstIndex=g.cursor=offset; offset+=g.count;}
  const sorted=new idx.constructor(idx.length);
  for(let i=0;i<idx.length;i+=3) {
    const g=groups[ids[i/3]],dst=g.cursor;g.cursor+=3;
    sorted[dst]=idx[i];sorted[dst+1]=idx[i+1];sorted[dst+2]=idx[i+2];
  }
  return {...mesh,indices:sorted,ranges:groups.map(g=>({
    firstIndex:g.firstIndex,count:g.count,center:g.hi.map((v,k)=>(v+g.lo[k])*.5),
    extent:g.hi.map((v,k)=>(v-g.lo[k])*.5+.14)}))};
}
