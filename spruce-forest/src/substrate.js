// Open-ground substrate mosaic of a boreal forest edge. Four weights are
// driven by plausible site causes and baked once per world:
//   moss   feather-moss carpet: moist hollows, the swale, half shade at crown edges
//   lichen reindeer lichen / heath: dry, drained and fully lit knolls
//   humus  bare dark humus and scraped mineral: sparse disturbance, wet shaded hollows
//   thatch short dry grass litter: open light, drier ground, compacted road verges
// The scan layers (sod and needle duff) remain the base; the shader grades
// them towards each substrate with luminance-preserving pigments, so near
// detail, distant means and the far horizon all carry the same mosaic.
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};

function hash(x,z,seed) {
  let k=Math.imul(x,0x2c1b3c6d)^Math.imul(z,0x297a2d39)^Math.imul(seed,0x9e3779b1);
  k=Math.imul(k^(k>>>15),0x85ebca6b); k=Math.imul(k^(k>>>13),0xc2b2ae35);
  return ((k^(k>>>16))>>>0)/4294967296;
}
function noise(x,z,seed) {
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz;
  const a=fx*fx*(3-2*fx),b=fz*fz*(3-2*fz);
  const h00=hash(ix,iz,seed),h10=hash(ix+1,iz,seed),h01=hash(ix,iz+1,seed),h11=hash(ix+1,iz+1,seed);
  return (h00+(h10-h00)*a)*(1-b)+(h01+(h11-h01)*a)*b;
}
// Rotated octaves keep patch outlines from following the world axes.
function fbm(x,z,seed) {
  const u=.8*x+.6*z,v=-.6*x+.8*z;
  return .52*noise(x,z,seed)+.30*noise(2.07*u,2.07*v,seed+7)+.18*noise(4.3*v,4.3*u,seed+13);
}

// Inverse normal CDF (Acklam), used to place a patch threshold so that the
// meso noise covers the requested share of the ground.
function probit(p) {
  p=clamp(p,1e-4,1-1e-4);
  const a=[-39.6968302866538,220.946098424521,-275.928510446969,138.357751867269,-30.6647980661472,2.50662827745924];
  const b=[-54.4760987982241,161.585836858041,-155.698979859887,66.8013118877197,-13.2806815528857];
  const c=[-.00778489400243029,-.322396458041136,-2.40075827716184,-2.54973253934373,4.37466414146497,2.93816398269878];
  const d=[.00778469570904146,.32246712907004,2.445134137143,3.75440866190742];
  const q=Math.min(p,1-p);
  let x;
  if(q<.02425) {
    const r=Math.sqrt(-2*Math.log(q));
    x=(((((c[0]*r+c[1])*r+c[2])*r+c[3])*r+c[4])*r+c[5])/((((d[0]*r+d[1])*r+d[2])*r+d[3])*r+1);
    return p<.5 ? x : -x;
  }
  const r=p-.5,t=r*r;
  return (((((a[0]*t+a[1])*t+a[2])*t+a[3])*t+a[4])*t+a[5])*r/(((((b[0]*t+b[1])*t+b[2])*t+b[3])*t+b[4])*t+1);
}

export function makeSubstrate({seed,sampleStamp,landform,road,relief,mossRoom,soilAt,forest=false,scarAt=null}) {
  const s=seed*7+4049;
  // Two-level structure: site causes set the *share* of each substrate at
  // 10-40 m; metre-scale patches realise that share. Distant ground then
  // averages to a gentle proportion change instead of foreshortening a few
  // large high-contrast blobs into horizontal bands.
  // Patch scale per substrate: scrapes ~1.8 m, lichen cushions ~1.2 m,
  // moss carpets ~3.5 m, thatch ~2.2 m.
  const scale=[.55,.82,.29,.45];
  const meso=(x,z,k)=>{
    const wx=x+1.6*(noise(x*.31,z*.31,s+100+k)-.5),wz=z+1.6*(noise(x*.31+4.1,z*.31,s+120+k)-.5);
    return fbm(wx*scale[k],wz*scale[k],s+140+17*k);
  };
  // Spread of the meso noise around 0.5 (measured over the plane).
  let spread=0;
  for(let i=0;i<4000;i++) {const v=meso(i*1.37%173,Math.floor(i/127)*1.91,0)-.5;spread+=v*v;}
  spread=Math.sqrt(spread/4000);
  const patch=(x,z,k,share)=>{
    if(share<=.003) return 0;
    if(share>=.997) return 1;
    const t=.5-spread*probit(share);
    return smooth(t-.035,t+.035,meso(x,z,k));
  };
  function shares(x,z,stamp,lane,unplanted) {
    const wx=x+9*(noise(x*.03,z*.03,s+1)-.5),wz=z+9*(noise(x*.03+5.3,z*.03,s+3)-.5);
    const canopy=clamp(stamp.canopy),cover=clamp(stamp.cover),light=1-canopy;
    const site=landform?.(x,z);
    const damp=site?.influence ? site.damp*site.influence : 0;
    const knollNoise=noise(wx*.06,wz*.06,s+5);
    const knoll=site?.influence ? site.knoll*site.influence+(1-site.influence)*knollNoise : knollNoise;
    // Micro-relief lows collect water and fines; highs drain.
    const hollow=1-smooth(.030,.090,relief(x,z));
    // Half shade at crown edges; flat at both ends so a faint new crown
    // changes the mosaic only gradually.
    const edge=(4*canopy*(1-canopy))**2;
    const wet=clamp(.34*damp+.30*hollow+.36*fbm(wx*.045,wz*.045,s+11)+.10*edge);
    const dry=clamp(.45*knoll+.30*(1-wet)+.25*fbm(wx*.07,wz*.07,s+17));
    const ed=lane ? lane.edgeDistance : Infinity,bed=lane?.bed ?? 0;
    const verge=Number.isFinite(ed) ? smooth(-.2,.4,ed)*(1-smooth(1.2,3.6,ed)) : 0;
    const trodden=Number.isFinite(ed) ? 1-smooth(.3,2.4,ed) : 0;
    const moss=clamp(.08+.62*smooth(.30,.75,wet)+.22*edge-.25*dry)*(1-.5*cover)*(1-.85*trodden);
    // Lichen heath needs wide openings; gaps inside a spruce stand stay mossy.
    const lichen=clamp(.42*smooth(.45,.85,dry)*light*light-.03)*(1-trodden)*(forest ? .3 : 1);
    const thatch=clamp(light*(.10+.30*smooth(.35,.8,dry)+.45*verge+.12*(fbm(wx*.08,wz*.08,s+31)-.5)));
    const scrape=smooth(.74,.94,noise(wx*.09,wz*.09,s+37));
    const humus=clamp(.008+.12*scrape+.14*smooth(.6,.95,wet)*canopy);
    // Tree bases keep their measured seat, the road bed its running course;
    // authored duff, mineral and meadow regions own their ground.
    let keep=(unplanted ? 1 : mossRoom(x,z))*(1-bed);
    const soil=soilAt?.(x,z);
    if(soil) keep*=clamp(1-soil.duff-soil.mineral-soil.meadow);
    // A windthrow pit exposes its own mineral scar.
    const scar=scarAt?.(x,z);
    if(scar) keep*=1-Math.max(scar.mineral??0,scar.grassExclusion??0);
    return {moss,lichen,thatch,humus,keep};
  }
  // Exclusive order: humus scrapes, lichen cushions, moss carpet, thatch.
  // `unplanted` evaluates the floor as if no tree stood here (caller passes
  // a stamp without canopy or cover).
  return function substrate(x,z,stamp=sampleStamp(x,z),lane=road?.sample(x,z),mean=false,unplanted=false) {
    const p=shares(x,z,stamp,lane,unplanted);
    if(!p.keep) return [0,0,0,0];
    let humus,lichen,moss,thatch;
    if(mean) {
      humus=p.humus;lichen=p.lichen*(1-humus);moss=p.moss*(1-humus)*(1-lichen);
      thatch=p.thatch*(1-humus)*(1-lichen)*(1-moss);
    } else {
      humus=patch(x,z,0,p.humus);
      lichen=patch(x,z,1,p.lichen)*(1-humus);
      moss=patch(x,z,2,p.moss)*(1-humus)*(1-lichen);
      thatch=patch(x,z,3,p.thatch)*(1-humus)*(1-lichen)*(1-moss);
    }
    return [moss*p.keep,lichen*p.keep,humus*p.keep,thatch*p.keep];
  };
}

function gridDimensions(extent,step) {return {extent,step,n:Math.ceil(2*extent/step)+1};}

// Two nested grids: a fine one over the playable stand and its grass field,
// a coarse one to the hills. Each texel packs four unorm8 weights.
export function bakeSubstrateField(substrate,{half,forest}) {
  // The coarse level stores expected shares: its texels span many patches.
  const levels=[{...gridDimensions(half+45,.5),mean:false},{...gridDimensions(Math.max(420,half+160),forest ? 6 : 4),mean:true}];
  for(const level of levels) {
    const {extent,step,n}=level,words=new Uint32Array(n*n);
    for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
      const x=-extent+i*step,z=-extent+j*step,w=substrate(x,z,undefined,undefined,level.mean);
      words[j*n+i]=(Math.round(255*clamp(w[0])))|(Math.round(255*clamp(w[1]))<<8)|
        (Math.round(255*clamp(w[2]))<<16)|(Math.round(255*clamp(w[3]))<<24)>>>0;
    }
    level.words=words;
  }
  return {levels,sample:substrate};
}
