import { collarAttributes, readCollar, BARK_DEPTH_METERS, JUVENILE_PITCH, MATURE_PITCH } from '../treeMaterial.js';

const STRIDE = 12;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const isCollar = k => k >= 6 && k <= 9;
const smooth = x => x * x * (3 - 2 * x);
const pair = (a, b, span) => a < b ? a * span + b : b * span + a;

// The tube-builder duplicates vertices at material, UV, and stem boundaries.
// Its coincident rings agree to a micron. A compact open-addressed table
// gives their points one geometric identity without modifying either chart.
function weldPositions(vertices) {
  const count = vertices.length / STRIDE;
  const capacity = 2 ** Math.ceil(Math.log2(Math.max(2, 2 * count)));
  const slots = new Uint32Array(capacity), weld = new Uint32Array(count);
  const x = new Int32Array(count), y = new Int32Array(count), z = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * STRIDE;
    const a = Math.round(vertices[p] * 1e6), b = Math.round(vertices[p + 1] * 1e6), c = Math.round(vertices[p + 2] * 1e6);
    let hash = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d);
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    let slot = (hash ^ (hash >>> 15)) & (capacity - 1);
    while (slots[slot]) {
      const rep = slots[slot] - 1;
      if (x[rep] === a && y[rep] === b && z[rep] === c) break;
      slot = (slot + 1) & (capacity - 1);
    }
    if (!slots[slot]) {
      slots[slot] = i + 1; x[i] = a; y[i] = b; z[i] = c;
    }
    weld[i] = slots[slot] - 1;
  }
  return weld;
}

// The mean is the undisplaced shaft. Select a filtered height field according
// to the actual tessellation spacing: a fine twig cannot resolve a 2K map.
function heightSampler(height, rate) {
  let {width, height: rows, pixels} = height;
  if (pixels.length !== width * rows || width < 1 || rows < 1) throw Error('Invalid bark height field');
  const levels = [];
  let mean = 0;
  for (let i = 0; i < pixels.length; i++) mean += pixels[i];
  mean /= pixels.length;
  for (;;) {
    levels.push({width, rows, pixels});
    if (width === 1 && rows === 1) break;
    const w = Math.max(1, width >> 1), h = Math.max(1, rows >> 1);
    const next = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.min(2*x, width-1), x1 = Math.min(x0+1, width-1);
      const y0 = Math.min(2*y, rows-1)*width, y1 = Math.min(2*y+1, rows-1)*width;
      next[y*w+x] = Math.round((pixels[y0+x0]+pixels[y0+x1]+pixels[y1+x0]+pixels[y1+x1]) * 0.25);
    }
    pixels = next; width = w; rows = h;
  }
  const lod = new Float32Array(257);
  for (let i = 0; i < lod.length; i++) {
    const strength = i / 256, pitch = JUVENILE_PITCH + (MATURE_PITCH-JUVENILE_PITCH)*strength;
    const samples = Math.max(4, 1.65 * pitch * rate * strength);
    lod[i] = clamp(Math.log2(height.width / samples), 0, levels.length - 1);
  }
  function linear(level, u, v) {
    const {width:w, rows:h, pixels:p} = levels[level];
    const x = (u - Math.floor(u)) * w - 0.5, y = (v - Math.floor(v)) * h - 0.5;
    const ix = Math.floor(x), iy = Math.floor(y), fx = x-ix, fy = y-iy;
    const x0 = ix<0 ? w-1 : ix, x1 = ix+1>=w ? 0 : ix+1;
    const y0 = (iy<0 ? h-1 : iy)*w, y1 = (iy+1>=h ? 0 : iy+1)*w;
    const lo = p[y0+x0] + (p[y0+x1]-p[y0+x0])*fx;
    const hi = p[y1+x0] + (p[y1+x1]-p[y1+x0])*fx;
    return lo+(hi-lo)*fy;
  }
  return (u,v,strength) => {
    if (strength <= 0) return 0;
    const l = lod[Math.min(256, Math.round(strength*256))], a = Math.floor(l);
    const h0 = linear(a,u,v);
    const h = a+1 < levels.length ? h0+(linear(a+1,u,v)-h0)*(l-a) : h0;
    return (h-mean) / 255;
  };
}

function plan(mesh, weld, rate) {
  const v = mesh.vertices, idx = mesh.indices, nv = v.length / STRIDE;
  const primary = new Float32Array(nv), secondary = new Float32Array(nv), uses = new Uint16Array(nv);
  const edges = new Map();
  function request(a,b,length,density) {
    const segments = Math.min(128, Math.max(1, Math.ceil(length * density)));
    if (segments === 1 || weld[a] === weld[b]) return;
    const key = pair(weld[a],weld[b],nv);
    if ((edges.get(key) || 0) < segments) edges.set(key,segments);
  }
  for (let i=0; i<idx.length; i+=3) {
    const a=idx[i], b=idx[i+1], c=idx[i+2], p=a*STRIDE, q=b*STRIDE, r=c*STRIDE;
    const kind=Math.round(v[p+11])&15;
    if (kind!==0 && kind!==6 && kind!==7 && kind!==8) continue;
    const ex=v[q]-v[p], ey=v[q+1]-v[p+1], ez=v[q+2]-v[p+2];
    const fx=v[r]-v[p], fy=v[r+1]-v[p+1], fz=v[r+2]-v[p+2];
    const area=Math.hypot(ey*fz-ez*fy,ez*fx-ex*fz,ex*fy-ey*fx);
    if (area<1e-14) continue;
    const strength = channel => {
      const u=v[q+channel]-v[p+channel], w=v[q+channel+1]-v[p+channel+1];
      const s=v[r+channel]-v[p+channel], t=v[r+channel+1]-v[p+channel+1];
      const d=Math.abs(u*t-w*s);
      if (d<1e-11) return 0;
      // Physical size per UV repeat. A tiny child shaft's bark scales shrink
      // with its circumference even when the connected parent is full-size.
      const pitch=Math.sqrt(area/d);
      return clamp((pitch-JUVENILE_PITCH)/(MATURE_PITCH-JUVENILE_PITCH),0,1);
    };
    const s0 = kind===8 ? 0 : strength(6);
    const s1 = kind===6 || kind===8 ? strength(8) : 0;
    primary[a]+=s0; primary[b]+=s0; primary[c]+=s0;
    secondary[a]+=s1; secondary[b]+=s1; secondary[c]+=s1;
    uses[a]++; uses[b]++; uses[c]++;
    const w = isCollar(kind) ? (((Math.round(v[p+11])>>>4)&15)+((Math.round(v[q+11])>>>4)&15)+((Math.round(v[r+11])>>>4)&15))/45 : 0;
    const t=smooth(w), density=rate*((1-t)*s0+t*s1);
    request(a,b,Math.hypot(ex,ey,ez),density);
    request(b,c,Math.hypot(fx-ex,fy-ey,fz-ez),density);
    request(c,a,Math.hypot(fx,fy,fz),density);
  }
  for(let i=0;i<nv;i++) if(uses[i]) {primary[i]/=uses[i];secondary[i]/=uses[i];}
  const segments = new Uint16Array(edges.size+1), weldStart = new Uint32Array(edges.size+1);
  let edgeId=1, edgePoints=0;
  for(const [key,n] of edges) {
    segments[edgeId]=n; weldStart[edgeId]=edgePoints; edgePoints+=n-1;
    edges.set(key,edgeId++);
  }

  const charts=new Map(), chartA=[0],chartB=[0], chartGeo=[0],chartStart=[0], chartN=[1];
  const faceEdges=new Int32Array(idx.length);
  let vertexCount=nv, interiorCount=0, triangleCount=0;
  function chart(a,b) {
    const geo=edges.get(pair(weld[a],weld[b],nv));
    if(!geo) return 0;
    const key=pair(a,b,nv);
    let id=charts.get(key);
    if(id===undefined) {
      id=chartA.length;charts.set(key,id);
      const lo=Math.min(a,b),hi=Math.max(a,b),n=segments[geo];
      chartA.push(lo);chartB.push(hi);chartStart.push(vertexCount);chartN.push(n);
      chartGeo.push(weld[lo]<weld[hi]?geo:-geo); vertexCount+=n-1;
    }
    return a<b?id:-id;
  }
  for(let i=0;i<idx.length;i+=3) {
    const a=idx[i],b=idx[i+1],c=idx[i+2];
    const ab=chart(a,b), bc=chart(b,c), ca=chart(c,a);
    faceEdges[i]=ab;faceEdges[i+1]=bc;faceEdges[i+2]=ca;
    const n0=chartN[Math.abs(ab)],n1=chartN[Math.abs(bc)],n2=chartN[Math.abs(ca)];
    const base=Math.min(n0,n1,n2), rows=Math.max(n0,n1,n2);
    let interior=0;
    for(let j=1;j<rows;j++) interior+=Math.max(1,Math.round(base*j/rows))-1;
    interiorCount+=interior;
    triangleCount+=n0+n1+n2-2+2*interior;
  }
  return {primary,secondary,chartA,chartB,chartGeo,chartN,chartStart,faceEdges,weldStart,edgePoints,
    geoCount:segments.length,vertexCount:vertexCount+interiorCount,interiorStart:vertexCount,triangleCount};
}

// A very slender source face can have a sub-millimetre altitude but widely
// separated height samples along its long axis. Limit relief only where it
// would reverse a refined triangle over its undisplaced tangent plane.
// Chart copies receive the same correction. Once a point is fully restored
// it stays restored, so even an arbitrarily sharp cap terminates.
function guardFolds(vertices, indices, rest, owner, rootOnly=null) {
  const count=owner.length;
  let changed=null, tagged=new Uint8Array(count), spare=new Uint8Array(count);
  for(let pass=0;;pass++) {
    let bad=false;tagged.fill(0);
    for(let i=0;i<indices.length;i+=3) {
      const ia=indices[i],ib=indices[i+1],ic=indices[i+2];
      if(changed && !(changed[owner[ia]]||changed[owner[ib]]||changed[owner[ic]])) continue;
      const a=ia*3,b=ib*3,c=ic*3;
      const ex=rest[b]-rest[a],ey=rest[b+1]-rest[a+1],ez=rest[b+2]-rest[a+2];
      const fx=rest[c]-rest[a],fy=rest[c+1]-rest[a+1],fz=rest[c+2]-rest[a+2];
      const nx=ey*fz-ez*fy,ny=ez*fx-ex*fz,nz=ex*fy-ey*fx;
      const p=ia*STRIDE,q=ib*STRIDE,r=ic*STRIDE;
      const ux=vertices[q]-vertices[p],uy=vertices[q+1]-vertices[p+1],uz=vertices[q+2]-vertices[p+2];
      const vx=vertices[r]-vertices[p],vy=vertices[r+1]-vertices[p+1],vz=vertices[r+2]-vertices[p+2];
      const projected=nx*(uy*vz-uz*vy)+ny*(uz*vx-ux*vz)+nz*(ux*vy-uy*vx);
      const overturn=projected<0.10*(nx*nx+ny*ny+nz*nz);
      // A near-vertical root side can still face its original tangent plane
      // while folding back over a pocket of air in the ground projection.
      const undercut=rootOnly && ny>0 && uz*vx-ux*vz<.05*ny;
      if(overturn || undercut) {
        const mask=overturn?3:1;
        for(const id of [ia,ib,ic]) {
          const weld=owner[id];
          if(rootOnly) {
            if(!rootOnly[weld])continue;
            const p=id*STRIDE,r=id*3;
            if(vertices[p]===rest[r] && vertices[p+2]===rest[r+2] &&
               (!overturn || vertices[p+1]===rest[r+1]))continue;
          }
          tagged[weld]|=mask;
          bad=true;
        }
      }
    }
    if(!bad) return;
    const gain=pass<2?0.35:0;
    for(let i=0;i<count;i++) if(tagged[owner[i]]) {
      const p=i*STRIDE,r=i*3;
      for(let k=0;k<3;k++) {
        if(k===1 && tagged[owner[i]]===1)continue;
        vertices[p+k]=rest[r+k]+gain*(vertices[p+k]-rest[r+k]);
      }
    }
    changed=tagged;tagged=spare;spare=changed;
  }
}

export function displaceBark(mesh, height, {samplesPerMeter=114, amplitudeMeters=BARK_DEPTH_METERS}={}) {
  const src=mesh.vertices, idx=mesh.indices, nv=src.length/STRIDE;
  const weld=weldPositions(src);
  const p=plan(mesh,weld,samplesPerMeter);
  const out=new Float32Array(p.vertexCount*STRIDE), indices=new Uint32Array(p.triangleCount*3);
  out.set(src);
  const rest=new Float32Array(p.vertexCount*3), owner=new Uint32Array(p.vertexCount);
  const sample=heightSampler(height,samplesPerMeter), collars=new Map();
  const collar=id=>{
    let c=collars.get(id); if(!c) {c=readCollar(src,id*STRIDE); collars.set(id,c);}
    return c;
  };
  const relief=(u,v,strength)=>strength*clamp(sample(u,v,strength)*amplitudeMeters,-0.009,0.008);

  // Sum chart contributions along each geometric edge. Paired edges can have
  // separate vertex normals, UVs, collar tints or material IDs. The resulting
  // position is shared bit-for-bit, also along broken ends and bark injuries.
  const sourceSum=new Float32Array(nv*3), sourceUses=new Uint16Array(nv);
  for(let i=0;i<nv;i++) {
    const at=i*STRIDE, kind=Math.round(src[at+11])&15;
    let d=relief(src[at+6],src[at+7],p.primary[i]);
    if(isCollar(kind)) {
      const t=smooth(((Math.round(src[at+11])>>>4)&15)/15);
      d=d*(1-t)+t*relief(src[at+8],src[at+9],p.secondary[i]);
    }
    const rep=weld[i],q=rep*3;sourceUses[rep]++;
    sourceSum[q]+=src[at+3]*d;sourceSum[q+1]+=src[at+4]*d;sourceSum[q+2]+=src[at+5]*d;
  }
  for(let i=0;i<nv;i++) {
    const at=i*STRIDE,rep=weld[i],q=rep*3,base=rep*STRIDE,n=sourceUses[rep]||1;
    owner[i]=rep;rest[i*3]=src[base];rest[i*3+1]=src[base+1];rest[i*3+2]=src[base+2];
    out[at]=src[base]+sourceSum[q]/n;out[at+1]=src[base+1]+sourceSum[q+1]/n;out[at+2]=src[base+2]+sourceSum[q+2]/n;
  }

  // Barycentric evaluation stays in the source triangle, so the two UV charts
  // of a collar keep their proper bases. Normals describe the undeformed growth
  // surface: the measured normal map already contains the relief's lighting.
  function vertex(id, ia,ib,ic, wa,wb,wc) {
    const a=ia*STRIDE,b=ib*STRIDE,c=ic*STRIDE,d=id*STRIDE;
    for(let k=0;k<11;k++) out[d+k]=wa*src[a+k]+wb*src[b+k]+wc*src[c+k];
    out[d+11]=src[a+11];
    owner[id]=id;
    const r=id*3; rest[r]=out[d];rest[r+1]=out[d+1];rest[r+2]=out[d+2];
    const kind=Math.round(src[a+11])&15, s0=wa*p.primary[ia]+wb*p.primary[ib]+wc*p.primary[ic];
    let offset=relief(out[d+6],out[d+7],s0);
    if(isCollar(kind)) {
      const x=collar(ia),y=collar(ib),z=collar(ic);
      const blend=(key,n)=>Array.from({length:n},(_,k)=>wa*x[key][k]+wb*y[key][k]+wc*z[key][k]);
      const w=wa*x.weight+wb*y.weight+wc*z.weight, t=smooth(w);
      const uv2=blend('childUv',2);
      const attr=collarAttributes(x.parentKind,x.childKind,blend('parentTint',3),blend('childTint',3),
        [out[d+6],out[d+7]],uv2,w);
      out[d+8]=attr.color[0];out[d+9]=attr.color[1];out[d+10]=attr.color[2];out[d+11]=attr.material;
      const s1=wa*p.secondary[ia]+wb*p.secondary[ib]+wc*p.secondary[ic];
      offset=offset*(1-t)+t*relief(uv2[0],uv2[1],s1);
    }
    const len=Math.hypot(out[d+3],out[d+4],out[d+5])||1;
    for(let k=0;k<3;k++) {
      out[d+k+3]/=len;
      out[d+k]+=out[d+k+3]*offset;
    }
  }

  const edgeSum=new Float32Array(p.edgePoints*3),edgeUses=new Uint8Array(p.geoCount);
  for(let id=1;id<p.chartA.length;id++) {
    const a=p.chartA[id],b=p.chartB[id],n=p.chartN[id],start=p.chartStart[id];
    const geo=p.chartGeo[id],g=Math.abs(geo),base=p.weldStart[g];
    edgeUses[g]++;
    for(let j=1;j<n;j++) {
      const t=j/n,at=start+j-1;
      vertex(at,a,b,b,1-t,t,0);
      const q=3*(base+(geo>0?j:n-j)-1),d=at*STRIDE;
      edgeSum[q]+=out[d];edgeSum[q+1]+=out[d+1];edgeSum[q+2]+=out[d+2];
    }
  }
  for(let id=1;id<p.chartA.length;id++) {
    const n=p.chartN[id],start=p.chartStart[id],geo=p.chartGeo[id],g=Math.abs(geo);
    const base=p.weldStart[g], inv=1/edgeUses[g];
    const va=weld[p.chartA[id]], vb=weld[p.chartB[id]],lo=Math.min(va,vb)*STRIDE,hi=Math.max(va,vb)*STRIDE;
    for(let j=1;j<n;j++) {
      const node=geo>0?j:n-j, t=node/n, group=base+node-1, at=start+j-1;
      const q=3*group,d=at*STRIDE,r=at*3;
      owner[at]=nv+group;
      for(let k=0;k<3;k++) {
        rest[r+k]=(1-t)*src[lo+k]+t*src[hi+k];
        out[d+k]=edgeSum[q+k]*inv;
      }
    }
  }

  let vs=p.interiorStart, ii=0, rootEnd=0;
  const prev=new Uint32Array(129),next=new Uint32Array(129);
  function edgePoint(edge,n,a,b,j) {
    if(!j)return a;
    if(j===n)return b;
    return p.chartStart[Math.abs(edge)]+(edge>0?j:n-j)-1;
  }
  function triangle(a,b,c) {
    if(a===b||b===c||c===a) return;
    indices[ii++]=a;indices[ii++]=b;indices[ii++]=c;
  }
  for(let f=0;f<idx.length;f+=3) {
    if(f===mesh.rootIndexCount)rootEnd=ii;
    const e0=p.faceEdges[f],e1=p.faceEdges[f+1],e2=p.faceEdges[f+2];
    if(!e0&&!e1&&!e2) {
      indices[ii++]=idx[f];indices[ii++]=idx[f+1];indices[ii++]=idx[f+2];continue;
    }
    const n0=p.chartN[Math.abs(e0)],n1=p.chartN[Math.abs(e1)],n2=p.chartN[Math.abs(e2)];
    // The shortest divided side is the base. A narrow, long triangle usually
    // has width one sample. Subdividing it costs linearly in its long edges.
    const base=n0<=n1&&n0<=n2?0:n1<=n2?1:2;
    const start=(base+2)%3;
    const a=idx[f+start],b=idx[f+base],c=idx[f+(base+1)%3];
    const left=p.faceEdges[f+start],bottom=p.faceEdges[f+base],right=-p.faceEdges[f+(base+1)%3];
    const nl=p.chartN[Math.abs(left)],nb=p.chartN[Math.abs(bottom)],nr=p.chartN[Math.abs(right)];
    const rows=Math.max(nl,nr);
    let top=prev, lower=next, topN=0;
    top[0]=a;
    for(let j=1;j<=rows;j++) {
      // The first row leaves the apex on both sides, even if a fine neighbor
      // requested many subdivisions on just one edge of this face.
      const jl=Math.max(1,Math.round(j*nl/rows)),jr=Math.max(1,Math.round(j*nr/rows));
      const n=Math.max(1,Math.round(j*nb/rows));
      lower[0]=edgePoint(left,nl,a,b,jl);lower[n]=edgePoint(right,nr,a,c,jr);
      for(let k=1;k<n;k++) {
        if(j===rows) lower[k]=edgePoint(bottom,nb,b,c,k);
        else {
          const s=k/n,wb=(jl/nl)*(1-s),wc=(jr/nr)*s;
          vertex(vs,a,b,c,1-wb-wc,wb,wc);lower[k]=vs++;
        }
      }
      let hi=0,lo=0;
      while(hi<topN||lo<n) {
        if(hi<topN && (lo===n||(hi+1)*n<=(lo+1)*topN)) {
          triangle(top[hi],lower[lo],top[hi+1]);hi++;
        } else {
          triangle(top[hi],lower[lo],lower[lo+1]);lo++;
        }
      }
      const swap=top;top=lower;lower=swap;topN=n;
    }
  }
  if(vs!==p.vertexCount || ii!==indices.length)
    throw Error('Bark subdivision count mismatch: '+[vs,p.vertexCount,ii,indices.length]);
  guardFolds(out,indices,rest,owner);
  if(mesh.rootIndexCount===idx.length)rootEnd=ii;
  if(rootEnd) {
    // All other surfaces, including every chart copy at the sewn stem, retain
    // exactly the positions produced by the ordinary displacement pass.
    const rootOnly=new Uint8Array(owner.length);
    for(let i=0;i<rootEnd;i++)rootOnly[owner[indices[i]]]=1;
    for(let i=rootEnd;i<indices.length;i++)rootOnly[owner[indices[i]]]=0;
    guardFolds(out,indices.subarray(0,rootEnd),rest,owner,rootOnly);
  }
  // Retain the actual signed displacement after welding and the fold guard.
  // The fragment ray starts on this triangle, including at a UV or scar seam.
  const offsets = new Uint8Array(owner.length);
  for (let i=0; i<offsets.length; i++) {
    const j=i*STRIDE, k=i*3;
    const d=(out[j]-rest[k])*out[j+3]+(out[j+1]-rest[k+1])*out[j+4]+(out[j+2]-rest[k+2])*out[j+5];
    offsets[i]=clamp(Math.round(128+d*8000),1,255);
  }
  return {vertices:out,indices,barkOffsets:offsets,rootIndexCount:rootEnd};
}

export async function readBarkHeight(url='assets/surfaces/bark-armh.jpg') {
  const response=await fetch(url);
  if(!response.ok) throw Error('Missing bark height field '+url);
  const image=await createImageBitmap(await response.blob(),{resizeWidth:512,resizeHeight:512,resizeQuality:'high',colorSpaceConversion:'none'});
  const canvas=new OffscreenCanvas(image.width,image.height);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);image.close();
  const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const pixels=new Uint8Array(canvas.width*canvas.height);
  for(let i=0;i<pixels.length;i++) pixels[i]=rgba[4*i+2];
  return {pixels,width:canvas.width,height:canvas.height};
}
