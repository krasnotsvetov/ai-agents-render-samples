import {defaultTraffic} from './roadTraffic.js';
import {roadHash,roadBed,sampleRoadProfile} from './roadProfile.js';
export {sampleRoadProfile};

export function createRoad(seed=1729,profile='graded') {
  const phase=6.2831853*roadHash(1,seed), phase2=6.2831853*roadHash(2,seed);
  const x0=9-3.1*Math.sin(phase)-1.2*Math.sin(phase2);
  const centerX=z=>x0+3.1*Math.sin(.083*z+phase)+1.2*Math.sin(.037*z+phase2);
  const slope=z=>.2573*Math.cos(.083*z+phase)+.0444*Math.cos(.037*z+phase2);
  function lateralAt(x,z) {
    // One projection onto the local tangent is accurate to millimetres
    // throughout the running surface on these broad curves.
    return (x-centerX(z))/Math.hypot(1,slope(z));
  }
  const traffic=profile==='woodland' ? defaultTraffic(seed,centerX,slope) : null;
  const sample=(x,z)=>traffic ? traffic.withTraffic(x,z,roadBed(seed,z,lateralAt(x,z),3)) :
    sampleRoadProfile(seed,z,lateralAt(x,z),3,profile);
  const edgeDistanceAt=(x,z)=>Math.abs(lateralAt(x,z))-1.5;
  function boundaryStations(side,radius) {
    if(side%2) return [];
    const sign=side===0?1:-1, center=sign*centerX(-sign*radius);
    return [-2.70,-2.16,-1.80,-1.50,-1.23,-1.02,-.82,-.63,-.43,0,.43,.63,.82,1.02,1.23,1.50,1.80,2.16,2.70]
      .map(x=>center+x);
  }
  function inspect(extent) {
    const segments=Math.max(16,Math.ceil(extent/1.5));
    const centerline=Array.from({length:segments+1},(_,i)=>{
      const z=extent*(i/segments-.5);
      return [centerX(z),z];
    });
    return {centerline,width:3,sample,...traffic};
  }
  return {...traffic,seed,profile,width:3,centerX,lateralAt,edgeDistanceAt,boundaryStations,sample,inspect};
}
