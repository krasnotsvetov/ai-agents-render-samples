// CPU counterpart of the stochastic ground chart in surfaces.js. The physical
// mesh and moss placements follow the same rotated photographic features as
// the fragment shader. Height loads happen once, while constructing the site.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a,b,x) => {
  const t = clamp((x-a)/(b-a),0,1);
  return t*t*(3-2*t);
};
const cosine = new Float32Array(1024), sine = new Float32Array(1024);
for (let i=0;i<1024;i++) {
  cosine[i] = Math.cos(i*Math.PI/512);
  sine[i] = Math.sin(i*Math.PI/512);
}

function chartSeed(x, z) {
  let h=(Math.imul(x,0x9e3779b1)+Math.imul(z,0x85ebca77)+0x6a09e667)>>>0;
  h=Math.imul(h^(h>>>16),0x7feb352d);
  h=Math.imul(h^(h>>>15),0x846ca68b);
  return (h^(h>>>16))>>>0;
}

// Share the chart selection between organic and mineral displacements. Each
// nonempty slot contains a weight followed by its oriented UV.
export function groundCharts(u,v,tileScale,charts) {
  const px=u*1.16+.317,pz=v*1.16+.694;
  const gx=px-.57735027*pz,gz=1.15470054*pz,fx=gx-Math.floor(gx),fz=gz-Math.floor(gz);
  const upper=fx+fz>1,step=upper?-1:1,ox=Math.floor(gx)+(upper?1:0),oz=Math.floor(gz)+(upper?1:0);
  const qx=upper?1-fx:fx,qz=upper?1-fz:fz;
  const w0=Math.max(0,1-qx-qz)**8,w1=qx**8,w2=qz**8,sum=w0+w1+w2;
  const weights=[Math.max(0,w0/sum-.01),Math.max(0,w1/sum-.01),Math.max(0,w2/sum-.01)];
  const total=weights[0]+weights[1]+weights[2];
  for(let k=0;k<3;k++) {
    const w=weights[k]/total;
    charts[3*k] = w;
    if(w===0)continue;
    const bits=chartSeed(ox+(k===1?step:0),oz+(k===2?step:0)),a=bits&1023;
    const scale=(.91+(bits>>>26)*(.18/63))*tileScale;
    const x=(cosine[a]*u-sine[a]*v)*scale+((bits>>>10)&255)/256;
    const z=(sine[a]*u+cosine[a]*v)*scale+((bits>>>18)&255)/256;
    charts[3*k+1]=x; charts[3*k+2]=z;
  }
}

function readChannel(mip, u, v, out) {
  const p=mip.data, size=mip.size, mask=size-1;
  const x=(u-Math.floor(u))*size-.5,z=(v-Math.floor(v))*size-.5;
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz;
  const a=3*((iz&mask)*size+(ix&mask)), b=3*((iz&mask)*size+((ix+1)&mask));
  const c=3*(((iz+1)&mask)*size+(ix&mask)), d=3*(((iz+1)&mask)*size+((ix+1)&mask));
  for (let k=0;k<3;k++) {
    const low=p[a+k]+(p[b+k]-p[a+k])*fx, high=p[c+k]+(p[d+k]-p[c+k])*fx;
    out[k]=(low+(high-low)*fz)/255;
  }
}

export function createGroundField(bytes) {
  const header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const size=header.getUint16(4,true);
  if(header.getUint32(0)!==0x47464c31||header.getUint16(6,true)!==3||
     size<4||(size&(size-1))!==0||bytes.byteLength!==8+3*size*size) throw Error('Invalid ground field');
  const levels=[{size,data:bytes.subarray(8)}];
  while(levels[levels.length-1].size>1) {
    const a=levels[levels.length-1],s=a.size/2,data=new Uint8Array(s*s*3);
    for(let j=0;j<s;j++)for(let i=0;i<s;i++) {
      const p=3*(j*2*a.size+2*i);
      for(let k=0;k<3;k++) data[3*(j*s+i)+k]=Math.round((a.data[p+k]+a.data[p+3+k]+a.data[p+3*a.size+k]+a.data[p+3*a.size+3+k])*.25);
    }
    levels.push({size:s,data});
  }
  const charts=new Float64Array(9);
  const channels=new Float32Array(3),coarse=new Float32Array(3);
  return function sampleGround(u,v,cover,spacing) {
    groundCharts(u,v,1,charts);
    // Integrate sub-grid features at the actual world sampling pitch.
    const level=clamp(Math.log2(Math.max(1,spacing*.42*size)),0,levels.length-1);
    const mip=Math.floor(level),mix=level-mip;
    let height=0,moss=0;
    for(let k=0;k<3;k++) {
      const w=charts[3*k];
      if(!w)continue;
      const x=charts[3*k+1],z=charts[3*k+2];
      readChannel(levels[mip],x,z,channels);
      if(mix>0) {
        readChannel(levels[mip+1],x,z,coarse);
        for(let c=0;c<3;c++)channels[c]+=(coarse[c]-channels[c])*mix;
      }
      const sod=channels[0],duff=channels[1];
      const edge=4*cover*(1-cover)*smooth(.12,.28,cover)*(1-smooth(.73,.89,cover));
      const blend=cover<=.12?0:cover>=.89?1:smooth(.46,.56,cover+1.15*edge*(duff+.02-sod));
      const hummock=(sod-.423)*.125 + .020*channels[2];
      const mat=(duff-0.42611)*.090;
      height+=w*(hummock*(1-blend)+mat*blend);
      moss+=w*channels[2]*(1-blend);
    }
    return {height,moss};
  };
}
