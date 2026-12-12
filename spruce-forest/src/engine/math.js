export const add = (a,b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
export const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
export const scale = (v,s) => [v[0]*s, v[1]*s, v[2]*s];
export const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const unit = v => scale(v,1/(Math.hypot(...v)||1));
export const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
export const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

// Column-major matrices. Camera space looks down -Z; WebGPU clip depth is [0,1].
export function mul(a,b,out=new Float32Array(16)) {
  for (let j=0;j<16;j+=4) {
    const x=b[j], y=b[j+1], z=b[j+2], w=b[j+3];
    for (let i=0;i<4;i++) out[i+j]=a[i]*x+a[i+4]*y+a[i+8]*z+a[i+12]*w;
  }
  return out;
}
export function transformPoint(m,p) {
  return [0,1,2].map(i=>m[i]*p[0]+m[4+i]*p[1]+m[8+i]*p[2]+m[12+i]);
}
export function treeMatrix(x,y,z,yaw,size,widthX=1,widthZ=1) {
  const c=Math.cos(yaw)*size, s=Math.sin(yaw)*size;
  return new Float32Array([c*widthX,0,-s*widthX,0, 0,size,0,0, s*widthZ,0,c*widthZ,0, x,y,z,1]);
}
export function lookAt(eye,target) {
  const z=unit(sub(eye,target));
  const x=unit(cross(Math.abs(z[1])>.9999?[0,0,1]:[0,1,0],z));
  const y=cross(z,x);
  return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1]);
}
export function reversePerspective(fov,aspect,near,far) {
  const f=1/Math.tan(fov*Math.PI/360);
  return new Float32Array([f/aspect,0,0,0,0,f,0,0,0,0,near/(far-near),-1,0,0,near*far/(far-near),0]);
}
export function ortho(l,r,b,t,n,f) {
  return new Float32Array([2/(r-l),0,0,0,0,2/(t-b),0,0,0,0,1/(n-f),0,-(r+l)/(r-l),-(t+b)/(t-b),n/(n-f),1]);
}
export function frustumPlanes(m) {
  const row = i => [m[i],m[i+4],m[i+8],m[i+12]];
  const rows=[row(0),row(1),row(2),row(3)];
  const side=(axis,sign)=>rows[3].map((x,i)=>x+sign*rows[axis][i]);
  return [side(0,1),side(0,-1),side(1,1),side(1,-1),rows[2],side(2,-1)].map(p=>{
    const len=Math.hypot(p[0],p[1],p[2]); return p.map(v=>v/len);
  });
}
export function intersectsBox(planes,x,y,z,rx,ry,rz) {
  return planes.every(([a,b,c,d])=>a*x+b*y+c*z+d+Math.abs(a)*rx+Math.abs(b)*ry+Math.abs(c)*rz>=0);
}

export const CAMERA_NEAR = .001;

export class Camera {
  constructor() {
    this.version=0;
    this.set({pos:[13,5.2,22],target:[0,8.5,0],fov:48});
  }
  set({pos,target,fov=60}) {
    if (![pos,target].every(p => p?.length===3 && p.every(Number.isFinite)) ||
        Math.hypot(...sub(pos,target))<1e-8 || !Number.isFinite(fov))
      throw new TypeError('Expected a finite camera position, target and vertical field of view');
    this.pos=[...pos]; this.target=[...target]; this.fov=clamp(fov,2,165); this.version++;
  }
  matrices(aspect) {
    const view=lookAt(this.pos,this.target);
    return mul(reversePerspective(this.fov,aspect,CAMERA_NEAR,780),view);
  }
  basis() {
    const f=unit(sub(this.target,this.pos)), r=unit(cross(f,Math.abs(f[1])>.9999?[0,0,1]:[0,1,0]));
    return {f,r,u:cross(r,f)};
  }
}

// Pivot on the largest remaining coefficient. Compute in doubles so a
// millimetre near plane can reproject a distant horizon without losing range.
export function inverse(m) {
  const a=Array.from({length:4},(_,r)=>Array.from({length:8},(_,c)=>c<4?m[4*c+r]:Number(c-4===r)));
  for(let col=0;col<4;col++) {
    let pivot=col;
    for(let r=col+1;r<4;r++) if(Math.abs(a[r][col])>Math.abs(a[pivot][col])) pivot=r;
    [a[col],a[pivot]]=[a[pivot],a[col]];
    const div=a[col][col];
    if(Math.abs(div)<1e-14) throw new RangeError('Singular matrix');
    for(let k=0;k<8;k++) a[col][k]/=div;
    for(let r=0;r<4;r++) if(r!==col) {
      const t=a[r][col];
      for(let k=0;k<8;k++) a[r][k]-=t*a[col][k];
    }
  }
  return Float64Array.from({length:16},(_,i)=>a[i%4][4+Math.floor(i/4)]);
}
