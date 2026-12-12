// Orthographic contact occlusion from static deposits. Retain 8 mm detail only
// in the quarter-metre pages actually touched by a cone, stick or stone.
const texelsPerMetre = 128;
const pageSide = 32;
const pageKey = (x, z) => x + z * 1048576;

// Four rational slopes per quadrant let each horizon traverse actual height texels.
const stoneDirections=[],pebbleDirections=[];
for(let quadrant=0;quadrant<4;quadrant++) {
  for(const [i,[u,v]] of [[1,0],[2,1],[1,1],[1,2]].entries()) {
    const sx=[u,-v,-u,v][quadrant],sz=[v,u,-v,-u][quadrant];
    // Integrate over the half-angles to neighboring lattice directions.
    const weight=[Math.atan(.5),Math.PI/8,Math.atan(1/3),Math.PI/8][i]/Math.PI;
    stoneDirections.push([sx,sz,weight*.5]);
    if(i===0||i===2) pebbleDirections.push([sx,sz,.125]);
  }
}

export class LitterContact {
  pages = new Map();

  // Approximate a tapered body by a swept elliptical section. A raised
  // segment covers less of the receiver's sky and casts a broader occlusion.
  segment(a, b, r0, r1, h0, h1) {
    const dx = b[0] - a[0], dz = b[2] - a[2], run2 = dx*dx + dz*dz;
    const reach = 3.2 * Math.max(r0, r1, h0, h1) + 1/texelsPerMetre;
    const left = Math.floor((Math.min(a[0],b[0])-reach)*texelsPerMetre);
    const top = Math.floor((Math.min(a[2],b[2])-reach)*texelsPerMetre);
    const right = Math.ceil((Math.max(a[0],b[0])+reach)*texelsPerMetre);
    const bottom = Math.ceil((Math.max(a[2],b[2])+reach)*texelsPerMetre);
    for(let j=top;j<bottom;j++) for(let i=left;i<right;i++) {
      const px=(i+.5)/texelsPerMetre-a[0], pz=(j+.5)/texelsPerMetre-a[2];
      const t=run2>0?Math.max(0, Math.min(1,(px*dx+pz*dz)/run2)):0;
      const r=r0+t*(r1-r0);
      const h=Math.max(.002, h0+t*(h1-h0));
      const distance2=(px-t*dx)**2 + (pz-t*dz)**2;
      const width=.85*r + .65*h;
      const q=distance2/(width*width);
      if(q>6.25) continue;
      const blocked=Math.min(.93,r/(.48*r+.60*h)) * (1-q/6.25)**2 / (1+.85*q);
      // A low obstruction near the horizon is partly filled by reflected
      // light from adjacent soil. Keep the sealed contact at its centre.
      const flatness=1-Math.min(1,h/Math.max(.001,r));
      const bounce=(.33+.36*flatness)*(q/(q+.35))**2;
      const value=Math.round(255*blocked*(1-bounce));
      if(value===0) continue;
      this.write(i,j,value);
    }
  }

  write(i,j,value) {
    const x=i>>5, z=j>>5, key=pageKey(x,z);
    let page=this.pages.get(key);
    if(!page) {
      page={x,z,pixels:new Uint8Array(pageSide*pageSide)};
      this.pages.set(key,page);
    }
    const index=(j&31)*pageSide+(i&31);
    // Overlapping stamps retain the strongest local occluder.
    page.pixels[index]=Math.max(page.pixels[index],value);
  }

  // Integrate a local height horizon over a cosine-weighted hemisphere. An
  // embedded rock only occludes sky above the receiving terrain tangent.
  stone(vertices, first, indices, heightAt, fine) {
    let xmin=Infinity, xmax=-Infinity, zmin=Infinity, zmax=-Infinity;
    let height=0;
    for(let i=12*first;i<vertices.length;i+=12) {
      const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
      xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);
      zmin=Math.min(zmin,z);zmax=Math.max(zmax,z);
      height=Math.max(height,y-heightAt(x,z));
    }
    if(height<=0) return;
    // At most sixteen samples span the longest side of a stone. The sparse
    // world field still receives bilinearly interpolated 7.8 mm texels.
    const pitch=Math.max(1/texelsPerMetre,Math.max(xmax-xmin,zmax-zmin)/(fine?16:9));
    const reach=2*height+pitch;
    const left=Math.floor((xmin-reach)/pitch),top=Math.floor((zmin-reach)/pitch);
    const width=Math.ceil((xmax+reach)/pitch)-left,depth=Math.ceil((zmax+reach)/pitch)-top;
    const soil=new Float32Array(width*depth),rock=new Float32Array(soil.length).fill(-Infinity);
    for(let j=0;j<depth;j++)for(let i=0;i<width;i++)
      soil[j*width+i]=heightAt((i+left+.5)*pitch,(j+top+.5)*pitch);
    for(let i=0;i<indices.length;i+=3) {
      const a=12*(first+indices[i]),b=12*(first+indices[i+1]),c=12*(first+indices[i+2]);
      const ax=vertices[a],az=vertices[a+2],bx=vertices[b],bz=vertices[b+2],cx=vertices[c],cz=vertices[c+2];
      const ex=bx-ax,ez=bz-az,fx=cx-ax,fz=cz-az,det=ex*fz-ez*fx;
      if(Math.abs(det)<1e-14) continue;
      const i0=Math.ceil(Math.min(ax,bx,cx)/pitch-left-.5),i1=Math.floor(Math.max(ax,bx,cx)/pitch-left-.5);
      const j0=Math.ceil(Math.min(az,bz,cz)/pitch-top-.5),j1=Math.floor(Math.max(az,bz,cz)/pitch-top-.5);
      for(let j=j0;j<=j1;j++)for(let k=i0;k<=i1;k++) {
        const dx=(k+left+.5)*pitch-ax,dz=(j+top+.5)*pitch-az;
        const u=(dx*fz-dz*fx)/det,v=(ex*dz-ez*dx)/det;
        if(u<0||v<0||u+v>1) continue;
        const point=j*width+k,y=vertices[a+1]+u*(vertices[b+1]-vertices[a+1])+v*(vertices[c+1]-vertices[a+1]);
        if(y>soil[point])rock[point]=Math.max(rock[point],y);
      }
    }
    const blocked=new Float32Array(soil.length);
    // Integral of the cosine-weighted hemisphere below each terrain-relative
    // horizon. Lattice directions traverse whole texels on both sides.
    const fan=fine?stoneDirections:pebbleDirections;
    for(const [sx,sz,weight] of fan) {
      const length=Math.hypot(sx,sz),dx=sx/length,dz=sz/length;
      const columnLimit=Array.from({length:width},(_,i)=>sx>0?(width-1-i)/sx:sx<0?-i/sx:Infinity);
      const step=sz*width+sx,perMetre=1/(length*pitch);
      for(let j=1;j<depth-1;j++){
        const rowLimit=sz>0?(depth-1-j)/sz:sz<0?-j/sz:Infinity;
        for(let i=1;i<width-1;i++) {
          const p=j*width+i,y=soil[p];
          const rise=(dx*(soil[p+1]-soil[p-1])+dz*(soil[p+width]-soil[p-width]))/(2*pitch);
          let slope=rise;
          const limit=Math.min(rowLimit,columnLimit[i]);
          for(let k=1;k<=limit;k++) slope=Math.max(slope,(rock[p+k*step]-y)*perMetre/k);
          const h=Math.max(0,slope-rise)/Math.max(.01,1+slope*rise);
          blocked[p]+=weight*h*h/(1+h*h);
        }
      }
    }
    const s=texelsPerMetre*pitch;
    for(let j=Math.ceil((top+.5)*s-.5);j<(top+depth-.5)*s-.5;j++)for(let i=Math.ceil((left+.5)*s-.5);i<(left+width-.5)*s-.5;i++) {
      const x=(i+.5)/s-left-.5,z=(j+.5)/s-top-.5,u=Math.floor(x),v=Math.floor(z);
      const a=v*width+u,fx=x-u,fz=z-v;
      const value=Math.round(255*((1-fz)*((1-fx)*blocked[a]+fx*blocked[a+1])+fz*((1-fx)*blocked[a+width]+fx*blocked[a+width+1])));
      if(value) this.write(i,j,value);
    }
  }

  // Sample the projected width of the seated cone along its long axis.
  body(vertices, first, yaw, heightAt) {
    const c=Math.cos(yaw), s=Math.sin(yaw);
    let lo=Infinity, hi=-Infinity;
    for(let i=12*first;i<vertices.length;i+=12) {
      const along=c*vertices[i]+s*vertices[i+2];
      lo=Math.min(lo,along); hi=Math.max(hi,along);
    }
    const bins=Array.from({length:6},()=>({left:Infinity,right:-Infinity,top:-Infinity}));
    for(let i=12*first;i<vertices.length;i+=12) {
      const along=c*vertices[i]+s*vertices[i+2], side=-s*vertices[i]+c*vertices[i+2];
      const b=bins[Math.min(5,Math.floor(6*(along-lo)/Math.max(1e-8,hi-lo)))];
      b.left=Math.min(b.left,side); b.right=Math.max(b.right,side);
      b.top=Math.max(b.top,vertices[i+1]);
    }
    let previous;
    for(let i=0;i<bins.length;i++) {
      const b=bins[i];
      if(!Number.isFinite(b.top)) continue;
      const along=lo+(hi-lo)*(i+.5)/6, side=.5*(b.left+b.right);
      const point=[c*along-s*side,b.top,s*along+c*side];
      const radius=.5*(b.right-b.left);
      const altitude=Math.max(.002,b.top-heightAt(point[0],point[2])-radius*.66);
      if(previous) this.segment(previous.point,point,previous.radius,radius,previous.altitude,altitude);
      previous={point,radius,altitude};
    }
  }

  pack() {
    if(!this.pages.size) return new Uint32Array(4);
    let xmin=Infinity, zmin=Infinity, xmax=-Infinity, zmax=-Infinity;
    for(const {x,z} of this.pages.values()) {
      xmin=Math.min(xmin,x); xmax=Math.max(xmax,x);
      zmin=Math.min(zmin,z); zmax=Math.max(zmax,z);
    }
    const nx=xmax-xmin+1, nz=zmax-zmin+1;
    const pagesStart=4+nx*nz;
    const words=new Uint32Array(pagesStart+this.pages.size*pageSide*pageSide/4);
    words.set([xmin,zmin,nx,nz]);
    const bytes=new Uint8Array(words.buffer);
    let next=pagesStart;
    for(const {x,z,pixels} of this.pages.values()) {
      words[4+(z-zmin)*nx+x-xmin]=next;
      bytes.set(pixels,next*4);
      next+=pixels.length/4;
    }
    return words;
  }
}

export const litterContactWGSL = /* wgsl */ `
@group(1) @binding(20) var<storage,read> litterField:array<u32>;

fn litterPage(q:vec2i)->u32 {
  let page=(q >> vec2u(5u)) - vec2i(bitcast<i32>(litterField[0]),bitcast<i32>(litterField[1]));
  let dims=vec2u(litterField[2],litterField[3]);
  if(any(page<vec2i(0)) || any(vec2u(page)>=dims)){return 0u;}
  return litterField[4u+u32(page.y)*dims.x+u32(page.x)];
}

fn litterByte(page:u32,p:vec2i)->f32 {
  if(page==0u){return 0.0;}
  let offset=(u32(p.y)&31u)*32u+(u32(p.x)&31u);
  return f32((litterField[page+(offset>>2u)] >> (8u*(offset&3u))) & 255u)/255.0;
}

fn depositSky(p:vec3f)->f32 {
  let delta=p-frame.eyeTime.xyz;
  let d2=dot(delta,delta);
  if(frame.forward.w<=0.0 || d2>=144.0){return 1.0;}
  let at=p.xz*128.0-.5;
  let q=vec2i(floor(at)); let f=fract(at);
  let page=litterPage(q);
  var right=page; var down=page; var corner=page;
  let edge=vec2u(q)&vec2u(31u);
  if(edge.x==31u){right=litterPage(q+vec2i(1,0));corner=right;}
  if(edge.y==31u){down=litterPage(q+vec2i(0,1));corner=down;
    if(edge.x==31u){corner=litterPage(q+vec2i(1));}
  }
  let a=mix(litterByte(page,q),litterByte(right,q+vec2i(1,0)),f.x);
  let b=mix(litterByte(down,q+vec2i(0,1)),litterByte(corner,q+vec2i(1)),f.x);
  return 1.0-mix(a,b,f.y)*(1.0-smoothstep(64.0,144.0,d2));
}
`;
