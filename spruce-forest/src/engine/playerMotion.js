import {add,sub,scale,dot} from './math.js';

// Dolly stops along its optical axis. Free movement may use the remaining
// part of an input along the contact plane, including around a second face.
export function movePlayerEye(sweep,from,to,radius,slide) {
  let eye=from,delta=sub(to,from);
  for(let pass=0;pass<4;pass++) {
    const length=Math.hypot(...delta);
    if(length<1e-8)break;
    const hit={t:1,normal:null};
    sweep(eye,delta,radius,hit);
    if(!hit.normal) return pass===0?to:add(eye,delta);
    // Leave half a millimetre along the incoming path for stable repeat hits.
    const t=Math.max(0,hit.t-.0005/length);
    eye=add(eye,scale(delta,t));
    if(!slide)break;
    const along=dot(delta,hit.normal);
    delta=scale(sub(delta,scale(hit.normal,Math.min(along,0))),1-t);
  }
  return eye;
}
