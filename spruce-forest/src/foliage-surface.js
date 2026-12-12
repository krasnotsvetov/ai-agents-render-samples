// A four-sided needle has a row of stomata on each flat face. U runs across
// one face and V from the woody cushion to the tip. Frequencies smaller than
// the pixel footprint converge to their mean instead of flickering.
const tau=2*Math.PI;
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const fract=x=>x-Math.floor(x);

export function tissueSample(id,u,v,du,dv,rgb) {
  if(id===2) {
    const resolved=1-smooth(.20,.64,du);
    const central=mix(.43,1-smooth(.17,.43,Math.abs(u-.51)),resolved);
    const striation=mix(.56,.56+.34*Math.cos(tau*(3*u+.08*Math.sin(18*v))),1-smooth(.045,.15,du));
    const pores=mix(.88,.88+.12*Math.cos(tau*(v*96+u*1.7)),1-smooth(.0018,.006,dv));
    const length=smooth(.08,.22,v)*(1-smooth(.81,.985,v));
    const wax=central*striation*pores*length;
    const edge=mix(.5,.5+.5*Math.cos(tau*u),resolved);
    const rough=.305+.24*wax+.125*edge+.12*(1-length);
    const damp=.972+.038*edge;
    return [rgb[0]*damp+.029*wax,rgb[1]*damp+.031*wax,rgb[2]*damp+.026*wax,rough];
  }
  if(id===13) {
    const stria=.5+.5*Math.cos(tau*(5*u+.18*Math.sin(v*68)+.12*Math.sin(v*157)));
    const row=Math.floor(v*157);
    const x=fract(u*5+row*.38197)-.5,y=fract(v*157)-.5;
    const scar=(1-smooth(.23,.89,Math.hypot(x*3.4,y*6.4)))*(1-smooth(.18,.58,du*5+dv*157));
    const grain=.43*Math.sin(v*212+tau*2*u+.66*Math.sin(v*44))+.31*Math.cos(tau*3*u-v*73)+.20*Math.sin(v*493+tau*u);
    const cork=.74*smooth(.06,.61,grain);
    const bark=.68+.25*stria-.29*scar;
    return [mix(rgb[0]*bark,.157,cork)+.023*scar,mix(rgb[1]*bark,.115,cork)+.021*scar,mix(rgb[2]*bark,.078,cork)+.014*scar,.78-.13*stria];
  }
  if(id===14) {
    const flick=.5+.5*Math.cos(tau*(5*u+.18*v));
    const resin=smooth(.42,.93,v)*(.35+.65*flick);
    const tone=.86+.18*flick+.13*resin;
    return [rgb[0]*tone,rgb[1]*tone,rgb[2]*tone,.58-.15*resin];
  }
  return [rgb[0],rgb[1],rgb[2],.70];
}

export const foliageTissueWGSL=/* wgsl */ `
fn needleTissue(rgb:vec3f,uv:vec2f,foot:vec2f)->vec4f {
  let resolved=1.0-smoothstep(.20,.64,foot.x);
  let central=mix(.43,1.0-smoothstep(.17,.43,abs(uv.x-.51)),resolved);
  let striation=mix(.56,.56+.34*cos(6.283185*(3.0*uv.x+.08*sin(18.0*uv.y))),1.0-smoothstep(.045,.15,foot.x));
  let pores=mix(.88,.88+.12*cos(6.283185*(uv.y*96.0+uv.x*1.7)),1.0-smoothstep(.0018,.006,foot.y));
  let lengthMask=smoothstep(.08,.22,uv.y)*(1.0-smoothstep(.81,.985,uv.y));
  let wax=central*striation*pores*lengthMask;
  let edge=mix(.5,.5+.5*cos(6.283185*uv.x),resolved);
  let rough=.305+.24*wax+.125*edge+.12*(1.0-lengthMask);
  return vec4f(rgb*(.972+.038*edge)+vec3f(.029,.031,.026)*wax,rough);
}
fn youngWoodTissue(rgb:vec3f,uv:vec2f,foot:vec2f,bud:bool)->vec4f {
  if(bud) {
    let fleck=.5+.5*cos(6.283185*(5.0*uv.x+.18*uv.y));
    let resin=smoothstep(.42,.93,uv.y)*(.35+.65*fleck);
    return vec4f(rgb*(.86+.18*fleck+.13*resin),.58-.15*resin);
  }
  let stria=.5+.5*cos(6.283185*(5.0*uv.x+.18*sin(uv.y*68.0)+.12*sin(uv.y*157.0)));
  let row=floor(uv.y*157.0);
  let cell=fract(vec2f(uv.x*5.0+row*.38197,uv.y*157.0))-.5;
  let scar=(1.0-smoothstep(.23,.89,length(cell*vec2f(3.4,6.4))))*(1.0-smoothstep(.18,.58,foot.x*5.0+foot.y*157.0));
  let grain=.43*sin(uv.y*212.0+12.56637*uv.x+.66*sin(uv.y*44.0))+.31*cos(18.84956*uv.x-uv.y*73.0)+.20*sin(uv.y*493.0+6.283185*uv.x);
  let cork=.74*smoothstep(.06,.61,grain);
  let base=mix(rgb*(.68+.25*stria-.29*scar),vec3f(.157,.115,.078),cork);
  return vec4f(base+vec3f(.023,.021,.014)*scar,.78-.13*stria);
}
fn twigRelief(uv:vec2f,foot:vec2f)->vec2f {
  let fibre=6.283185*(5.0*uv.x+.18*sin(uv.y*68.0)+.12*sin(uv.y*157.0));
  let ridge=.40*sin(fibre)+.15*sin(6.283185*2.0*uv.x+uv.y*211.0);
  let scale=1.0-smoothstep(.10,.48,foot.x+foot.y*10.0);
  return vec2f(ridge,.12*sin(uv.y*349.0+6.283185*uv.x))*scale;
}
`;
