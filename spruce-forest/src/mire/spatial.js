export function inRegion(r,x,z,padding=0) {
  return x>=r.minX-padding && z>=r.minZ-padding && x<=r.maxX+padding && z<=r.maxZ+padding;
}

export function bogRegion(bog) {
  if(!bog.outline?.length)return null;
  // Include the widest graded lagg, the interpolation footprint and
  // triangles that cross its outer edge.
  const pad=1+1.52*(bog.zones.widths?.lagg??3);
  const r={minX:Infinity,minZ:Infinity,maxX:-Infinity,maxZ:-Infinity};
  for(const [x,z] of bog.outline) {
    r.minX=Math.min(r.minX,x-pad);r.maxX=Math.max(r.maxX,x+pad);
    r.minZ=Math.min(r.minZ,z-pad);r.maxZ=Math.max(r.maxZ,z+pad);
  }
  return r;
}

// Return [z, firstX, lastX] in seeded lattice order. Shared cells are visited
// once, including a cell touched by the edges of two disjoint world boxes.
export function* mireRows(mire,step) {
  const events=new Map();
  function event(z,span,enter) {
    if(!events.has(z))events.set(z,[]);
    events.get(z).push([span,enter]);
  }
  for(const box of mire.regions??[mire.bounds]) {
    const span=[Math.floor(box.minX/step),Math.floor(box.maxX/step)];
    event(Math.floor(box.minZ/step),span,true);
    event(Math.floor(box.maxZ/step)+1,span,false);
  }
  const lines=Array.from(events.keys()).sort((a,b)=>a-b),active=new Set();
  for(let i=0;i+1<lines.length;i++) {
    for(const [span,enter] of events.get(lines[i])) {
      if(enter)active.add(span);else active.delete(span);
    }
    if(!active.size)continue;
    const intervals=Array.from(active).sort((a,b)=>a[0]-b[0]),merged=[];
    for(const [start,end] of intervals) {
      const prev=merged.at(-1);
      if(prev && start<=prev[1]+1)prev[1]=Math.max(prev[1],end);
      else merged.push([start,end]);
    }
    for(let z=lines[i];z<lines[i+1];z++)
      for(const [start,end] of merged)yield [z,start,end];
  }
}
