import {makeRootPaths} from './rootPaths.js';
import {rootRelief} from './treeRoots.js';

// Rasterize the sheltered side of each lateral once per prototype. Deposition
// follows bends and forks in the actual wood, including their buried reaches.
export function bakeRootBanks(seed) {
  const size=128, half=3, step=2*half/(size-1);
  const banks=new Float32Array(size*size), margins=new Float32Array(size*size);
  const {roots,basalRoots,size:stemRadius}=makeRootPaths(seed);
  for(const [k,root] of roots.entries()) {
    const points=root.points;
    const side=(k%3===0?-1:1);
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
      const u=dx/len,v=dz/len;
      const t=i/(points.length-1);
      const width=.073+b.width*(.78+.22*Math.sin(7*t+k));
      const offset=side*(b.width*.72+.05);
      const cx=b.x-v*offset,cz=b.z+u*offset;
      const range=2.3*width;
      const ix0=Math.max(0,Math.floor((cx-range+half)/step)),ix1=Math.min(size-1,Math.ceil((cx+range+half)/step));
      const iz0=Math.max(0,Math.floor((cz-range+half)/step)),iz1=Math.min(size-1,Math.ceil((cz+range+half)/step));
      const age=Math.min(1, (1-t)*5)*Math.min(1,.13+t*7);
      const pocket=(.56+.44*Math.sin(6.7*t+k*2.39))*(.8+.2*Math.cos(k));
      for(let j=iz0;j<=iz1;j++) for(let h=ix0;h<=ix1;h++) {
        const x=h*step-half-cx,z=j*step-half-cz;
        const across=(u*z-v*x)/width,along=(u*x+v*z)/(1.65*width);
        const mask=Math.exp(-1.6*(across*across+along*along))*age;
        const index=j*size+h;
        banks[index]=Math.max(banks[index],mask*(.46+.54*pocket));
        margins[index]=Math.max(margins[index],mask*(.013+.049*pocket));
      }
    }
  }
  // Skylight lost to individual woody shoulders. Integrate the cosine-
  // weighted horizon over the same lateral relief used to mesh the roots.
  const tops=new Float32Array(size*size),occlusion=new Float32Array(size*size);
  const buttress=basalRoots.length>roots.length ? new Uint8Array(size*size) : null;
  for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
    const x=i*step-half,z=j*step-half,r=Math.hypot(x,z),angle=Math.atan2(-z,x),at=j*size+i;
    const top=r<stemRadius?1.8:Math.max(0,rootRelief(basalRoots,r,angle).top);
    tops[at]=top;
    // Only the added wood above the planting datum can displace an existing
    // stone site. This footprint stays fixed as soil and litter accumulate.
    if(buttress && r>=stemRadius && top>0 && top>rootRelief(roots,r,angle).top)
      buttress[at]=1;
  }
  const rays=Array.from({length:16},(_,k)=>{
    const a=2*Math.PI*k/16;
    return [1,2,4,7,12,21,32].map(d=>{
      const dx=Math.round(d*Math.cos(a)),dz=Math.round(d*Math.sin(a));
      return [dx,dz,1/(step*Math.hypot(dx,dz))];
    });
  });
  for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
    const at=j*size+i,receiver=Math.max(margins[at],tops[at]);
    let blocked=0;
    for(const ray of rays) {
      let slope=0;
      for(const [dx,dz,invDist] of ray) {
        const x=i+dx,z=j+dz;
        if(x<0||x>=size||z<0||z>=size) break;
        slope=Math.max(slope,(tops[z*size+x]-receiver)*invDist);
      }
      blocked+=slope*slope/(1+slope*slope);
    }
    occlusion[at]=blocked/rays.length;
  }
  return (x,z)=>{
    const u=(x+half)/step,v=(z+half)/step,i=Math.floor(u),j=Math.floor(v);
    if(i<0||j<0||i>=size-1||j>=size-1) return [0,0,0,false];
    const a=u-i,b=v-j,p=j*size+i;
    const bilinear=map=>(1-b)*((1-a)*map[p]+a*map[p+1])+b*((1-a)*map[p+size]+a*map[p+size+1]);
    return [bilinear(banks),bilinear(margins),bilinear(occlusion),buttress!==null && bilinear(buttress)>.5];
  };
}
