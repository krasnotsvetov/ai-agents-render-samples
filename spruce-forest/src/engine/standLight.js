import {sprayLength,sprayWidth} from '../foliage-model.js';

// Project the generated shoot areas into a coarse world-space extinction grid.
// One sweep per sky direction integrates Beer-Lambert transmission from the
// top of the stand. Each row reads the previous row along that direction.
function shootCells(proto) {
  const cells=new Map();
  for(const s of proto.sprays) {
    const [x,y,z]=s.center;
    const key=Math.floor(x)+256*(Math.floor(z)+256*Math.floor(y));
    let cell=cells.get(key);
    if(!cell) {cell=[0,0,0,0];cells.set(key,cell);}
    const m=s.matrix;
    const area=sprayLength*sprayWidth*Math.hypot(m[8],m[9],m[10])*Math.hypot(m[0],m[1],m[2]);
    cell[0]+=area*x;cell[1]+=area*y;cell[2]+=area*z;cell[3]+=area;
  }
  return Array.from(cells.values(),([x,y,z,a])=>[x/a,y/a,z/a,a]);
}

function bakeVisibility(world,cells,sun) {
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const t of world.trees) {
    const m=t.node.world,p=world.variants[t.prototypeIndex];
    // Transform the full prototype box, preserving host-applied tilt and scale.
    for(let i=0;i<3;i++) {
      const centre=m[12+i]+.5*m[4+i]*p.height;
      const r=(Math.abs(m[i])+Math.abs(m[8+i]))*p.radius+.5*Math.abs(m[4+i])*p.height+3;
      lo[i]=Math.min(lo[i],centre-r);hi[i]=Math.max(hi[i],centre+r);
    }
  }
  const pitch=Math.max(1.25,(hi[0]-lo[0])/192,(hi[2]-lo[2])/192,(hi[1]-lo[1])/64);
  const [nx,ny,nz]=hi.map((v,k)=>Math.max(2,Math.ceil((v-lo[k])/pitch)));
  const size=nx*ny*nz,density=new Float32Array(size),sum=new Float32Array(size);
  const volume=pitch**3;
  for(const t of world.trees) {
    const m=t.node.world,xScale=Math.hypot(m[0],m[1],m[2]),yScale=Math.hypot(m[4],m[5],m[6]),zScale=Math.hypot(m[8],m[9],m[10]);
    // Shoot planes occupy several orientations in each metre-scale cell.
    const areaScale=(xScale*yScale+yScale*zScale+zScale*xScale)/3;
    for(const [x,y,z,area] of cells[t.prototypeIndex]) {
      const ix=Math.floor((m[0]*x+m[4]*y+m[8]*z+m[12]-lo[0])/pitch);
      const iy=Math.floor((m[1]*x+m[5]*y+m[9]*z+m[13]-lo[1])/pitch);
      const iz=Math.floor((m[2]*x+m[6]*y+m[10]*z+m[14]-lo[2])/pitch);
      if(ix>=0 && ix<nx && iy>=0 && iy<ny && iz>=0 && iz<nz)
        density[(iz*ny+iy)*nx+ix]+=.22*areaScale*area/volume;
    }
  }
  const rayCount=12,values=new Uint8Array(2*size);
  let prior=new Float32Array(nx*nz),row=new Float32Array(nx*nz);
  for(let k=0;k<=rayCount;k++) {
    const direct=k===rayCount;
    const cosine=direct?sun[1]:Math.sqrt((k+.5)/rayCount),slope=Math.sqrt(1-cosine*cosine)/cosine;
    const dx=direct?sun[0]/cosine:Math.cos(k*2.399963)*slope;
    const dz=direct?sun[2]/cosine:Math.sin(k*2.399963)*slope;
    const ox=Math.floor(dx),oz=Math.floor(dz),u=dx-ox,v=dz-oz;
    prior.fill(1);
    for(let y=ny-1;y>=0;y--) {
      for(let z=0;z<nz;z++) for(let x=0;x<nx;x++) {
        const xx=x+ox,zz=z+oz,at=(z*ny+y)*nx+x;
        let light=1;
        if(xx>=0 && xx+1<nx && zz>=0 && zz+1<nz) {
          const i=zz*nx+xx;
          light=(1-v)*((1-u)*prior[i]+u*prior[i+1])+v*((1-u)*prior[i+nx]+u*prior[i+nx+1]);
        }
        // Exclude the receiver voxel: the material already contains local AO.
        if(direct) values[2*at+1]=Math.round(255*light);
        else sum[at]+=light;
        row[z*nx+x]=light*Math.exp(-density[at]*pitch/cosine);
      }
      [row,prior]=[prior,row];
    }
  }
  for(let i=0;i<size;i++) values[2*i]=Math.round(255*sum[i]/rayCount);
  return {values,dims:[nx,ny,nz],mapping:[...lo,0,1/(pitch*nx),1/(pitch*ny),1/(pitch*nz),0]};
}

export class StandLight {
  constructor(device,world,sun) {
    this.device=device;this.world=world;this.sun=sun;this.revision=-1;
    this.cells=world.variants.map(shootCells);
    this.uniform=device.createBuffer({label:'Stand light bounds',size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.update();
  }
  update() {
    const {device,world}=this;
    if(this.revision===world.standRevisions.lighting) return false;
    const {values,dims,mapping}=bakeVisibility(world,this.cells,this.sun);
    this.texture?.destroy();
    this.texture=device.createTexture({label:'Stand sky and sun visibility',size:dims,dimension:'3d',format:'rg8unorm',
      usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
    device.queue.writeTexture({texture:this.texture},values,{bytesPerRow:2*dims[0],rowsPerImage:dims[1]},dims);
    device.queue.writeBuffer(this.uniform,0,new Float32Array(mapping));
    this.revision=world.standRevisions.lighting;
    return true;
  }
}

export const standLightWGSL=/* wgsl */ `
struct StandLightBounds { origin:vec4f, invExtent:vec4f }
@group(1) @binding(13) var standLight:texture_3d<f32>;
@group(1) @binding(14) var<uniform> standBounds:StandLightBounds;
fn sampleStandVisibility(p:vec3f)->vec2f {
  let uv=(p-standBounds.origin.xyz)*standBounds.invExtent.xyz;
  if(any(uv.xz<vec2f(0)) || any(uv.xz>vec2f(1))){return vec2f(1.0);}
  let light=textureSampleLevel(standLight,leafSampler,uv,0.0).rg;
  // Some diffuse light returns from bark, foliage and the floor.
  return vec2f(.28+.72*light.x,light.y);
}
fn standVisibility(p:vec3f)->vec2f {
  if(frame.sun.w==0.0){return vec2f(1.0);}
  return sampleStandVisibility(p);
}
fn standSky(p:vec3f)->f32 {return standVisibility(p).x;}
fn standSun(p:vec3f)->f32 {return standVisibility(p).y;}
`;
