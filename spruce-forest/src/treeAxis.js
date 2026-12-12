import {BARK_REPEAT_METERS} from './treeMaterial.js';
import {fractureLip} from './treeFracture.js';
import {TAU,add,sub,scale,dot,cross,norm,clamp} from './treeMath.js';

export function stem(properties) {
  const axis = {
    attachmentLevels: [], uvBase:[0,0], ...properties,
    nAround: properties.nAround || 12,
    repeats: Math.max(1,Math.round(TAU*properties.baseRadius/BARK_REPEAT_METERS)),
  };
  return axis;
}

export function tangent(axis,t) {
  return norm(sub(axis.point(clamp(t+0.001)),axis.point(clamp(t-0.001))));
}

export function section(axis,t) {
  const center=axis.point(t), forward=tangent(axis,t);
  const a=norm(sub(axis.ref,scale(forward,dot(axis.ref,forward))));
  return {center,forward,a,b:cross(forward,a)};
}

export function direction(frame,angle) {
  return add(scale(frame.a,Math.cos(angle)),scale(frame.b,Math.sin(angle)));
}

export function surface(axis,t,angle) {
  if(axis.corkAnchors) axis.corkAnchors.push(t);
  const frame=section(axis,t);
  return add(frame.center,scale(direction(frame,angle),axis.radius(t,angle)));
}

// Circumferential repeats are integral at the hidden cylindrical seam. Match
// their physical texel size along the stem as it narrows towards the bud.
export function woodUv(axis,t,angle) {
  const tileMeters=TAU*axis.baseRadius/axis.repeats;
  const axial=-Math.log(1-0.82*t)*axis.length/(0.82*tileMeters);
  return [axis.uvBase[0]+angle/TAU*axis.repeats,axis.uvBase[1]+axial];
}

export function surfaceSample(axis,t,angle,chartMetric=false) {
  t=clamp(t);
  const d=0.00025, lo=clamp(t-d), hi=clamp(t+d);
  // A strongly bending shaft has a different speed and frame on either
  // side of a ring. Share those frames among its circumferential samples.
  let frame=axis.lastSurfaceFrame;
  if(!frame || frame.t!==t) {
    frame=section(axis,t);frame.t=t;
    frame.low=section(axis,lo);frame.high=section(axis,hi);
    axis.lastSurfaceFrame=frame;
  }
  const radial=direction(frame,angle), r=axis.radius(t,angle);
  const da=(axis.radius(t,angle+.0025)-axis.radius(t,angle-.0025))/.005;
  const lateral=direction(frame,angle+Math.PI/2);
  let around=add(scale(radial,da),scale(lateral,r));
  const point=(f,s)=>{
    const p=add(f.center,scale(direction(f,angle),axis.radius(s,angle)));
    if(!axis.broken || s<=.82) return p;
    const u=(s-.82)/.18;
    return add(p,scale(f.forward,fractureLip(axis,angle)*u*u*(3-2*u)));
  };
  if(axis.broken && t>.82) {
    const u=(t-.82)/.18, dh=(fractureLip(axis,angle+.0025)-fractureLip(axis,angle-.0025))/.005;
    around=add(around,scale(frame.forward,dh*u*u*(3-2*u)));
  }
  const along=sub(point(frame.high,hi),point(frame.low,lo));
  const result={p:point(frame,t),n:norm(cross(around,along)),uv:woodUv(axis,t,angle),color:axis.color(t,angle)};
  if(chartMetric) {
    result.du=scale(around,TAU/axis.repeats);
    const deltaV=woodUv(axis,hi,angle)[1]-woodUv(axis,lo,angle)[1];
    result.dv=scale(along,1/deltaV);
  }
  return result;
}
