const extinctionCache = new WeakMap();

// Each group is one woody lateral and its leafy daughters. Its centroid and
// mean projected needle area follow the geometry used to bake the shoot atlas.
function extinctionSamples(model) {
  if (extinctionCache.has(model)) return extinctionCache.get(model);
  const {vertices, indices} = model;
  const samples = [];
  for (const group of model.groups) {
    let area = 0, x = 0, y = 0, z = 0;
    for (let i = group.firstIndex; i < group.firstIndex + group.indexCount; i += 3) {
      const a = 12 * indices[i], b = 12 * indices[i+1], c = 12 * indices[i+2];
      if (vertices[a+11] !== 2) continue;
      const ux = vertices[b] - vertices[a], uy = vertices[b+1] - vertices[a+1], uz = vertices[b+2] - vertices[a+2];
      const vx = vertices[c] - vertices[a], vy = vertices[c+1] - vertices[a+1], vz = vertices[c+2] - vertices[a+2];
      // For a nearly convex blade, one quarter of surface area approximates its mean silhouette.
      const weight = Math.hypot(uy*vz - uz*vy, uz*vx - ux*vz, ux*vy - uy*vx) / 8;
      area += weight;
      x += weight * (vertices[a] + vertices[b] + vertices[c]) / 3;
      y += weight * (vertices[a+1] + vertices[b+1] + vertices[c+1]) / 3;
      z += weight * (vertices[a+2] + vertices[b+2] + vertices[c+2]) / 3;
    }
    if (area > 0) samples.push([x / area, y / area, z / area, area]);
  }
  extinctionCache.set(model, samples);
  return samples;
}

// Integrate Beer–Lambert transmission through a field measured in square
// metres of needle cross section per cubic metre of crown.
export function canopyVisibility(sprays,radius,height,models) {
  const size=30,rows=55,slab=size*rows,origin=-radius-.65;
  const dx=-2*origin/size,dy=(height+1.6)/rows,worldY=-.45;
  const density=new Float32Array(size*rows*size), light=new Uint8Array(density.length);
  const index=(x,y,z)=>x+size*y+slab*z;
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
  function deposit(x,y,z,area) {
    const gx=(x-origin)/dx-.5,gy=(y-worldY)/dy-.5,gz=(z-origin)/dx-.5;
    const a=Math.floor(gx),b=Math.floor(gy),c=Math.floor(gz);
    for(let k=0;k<2;k++) for(let j=0;j<2;j++) for(let i=0;i<2;i++) {
      const px=a+i,py=b+j,pz=c+k;
      if(px<0||py<0||pz<0||px>=size||pz>=size||py>=rows) continue;
      const weight=(1-Math.abs(px-gx))*(1-Math.abs(py-gy))*(1-Math.abs(pz-gz));
      density[index(px,py,pz)]+=weight*area/(dx*dx*dy);
    }
  }
  const templates=models.map(extinctionSamples);
  for(const s of sprays) {
    const m=s.matrix;
    const sx=Math.hypot(m[0],m[1],m[2]),sy=Math.hypot(m[4],m[5],m[6]),sz=Math.hypot(m[8],m[9],m[10]);
    const areaScale=(sx*sy+sy*sz+sz*sx)/3;
    for(const [x,y,z,area] of templates[s.variant]) {
      deposit(m[12]+m[0]*x+m[4]*y+m[8]*z,m[13]+m[1]*x+m[5]*y+m[9]*z,
        m[14]+m[2]*x+m[6]*y+m[10]*z,areaScale*area);
    }
  }
  // Directions uniformly stratified over the visible sky hemisphere.
  const rays=Array.from({length:12},(_,k)=>{
    const y=(k+.5)/12,r=Math.sqrt(1-y*y),a=2.39996323*k;
    return [.46*r*Math.cos(a)/dx,.46*y/dy,.46*r*Math.sin(a)/dx];
  });
  for(let z=0;z<size;z++) for(let y=0;y<rows;y++) for(let x=0;x<size;x++) {
    let v=0;
    for(const d of rays) {
      let px=x+.5+d[0]*.5,py=y+.5+d[1]*.5,pz=z+.5+d[2]*.5,tau=0;
      while(px>=0&&pz>=0&&px<size&&pz<size&&py<rows&&tau<5.5) {
        tau+=density[index(Math.floor(px),Math.floor(py),Math.floor(pz))]*.46;
        px+=d[0];py+=d[1];pz+=d[2];
      }
      v+=Math.exp(-tau);
    }
    light[index(x,y,z)]=Math.round(255*v/rays.length);
  }
  function sample(x,y,z) {
    const gx=clamp((x-origin)/dx-.5,0,size-1.0001),gy=clamp((y-worldY)/dy-.5,0,rows-1.0001),gz=clamp((z-origin)/dx-.5,0,size-1.0001);
    const a=Math.floor(gx),b=Math.floor(gy),c=Math.floor(gz),f=gx-a,g=gy-b,h=gz-c;
    const q=index(a,b,c);
    const s0=(1-f)*light[q]+f*light[q+1],s1=(1-f)*light[q+size]+f*light[q+size+1];
    const t0=(1-f)*light[q+slab]+f*light[q+slab+1],t1=(1-f)*light[q+slab+size]+f*light[q+slab+size+1];
    return ((1-h)*((1-g)*s0+g*s1)+h*((1-g)*t0+g*t1))/255;
  }
  return sample;
}
