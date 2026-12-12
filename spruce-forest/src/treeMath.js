const TAU = Math.PI * 2;
const add = (a,b) => [a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const scale = (a,k) => [a[0]*k,a[1]*k,a[2]*k];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = v => scale(v,1/(Math.sqrt(dot(v,v))||1));
const mix = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const clamp = (x,lo=0,hi=1) => Math.min(hi,Math.max(lo,x));
const wrap = a => a-Math.floor(a/TAU)*TAU;
function rng(seed) {
  let n = seed >>> 0;
  return () => {
    n = (n+0x6d2b79f5)>>>0;
    let v = Math.imul(n^(n>>>15),1|n);
    v ^= v+Math.imul(v^(v>>>7),v|61);
    return ((v^(v>>>14))>>>0)/4294967296;
  };
}
export {TAU,add,sub,scale,dot,cross,norm,mix,clamp,wrap,rng};
