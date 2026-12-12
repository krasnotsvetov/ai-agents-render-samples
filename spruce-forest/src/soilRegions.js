import {createRegionQuery} from './radialRegions.js';

const natural = Object.freeze({meadow: 0, duff: 0, mineral: 0});

// Input is the validated document's optional soil section. The remaining
// weight belongs to the existing procedural substrate. Outputs describe the
// local substrate before forest deposition and road construction.
export function createSoilSampler(soil) {
  const query = createRegionQuery(soil?.regions);
  return (x,z) => {
    const hits = query(x,z);
    if (!hits.length) return natural;
    const weights = {...natural};
    let remaining = 1;
    for (let i=hits.length-1;i>=0;i--) {
      const {region,opacity} = hits[i];
      const weight = remaining*opacity;
      weights[region.material] += weight;
      remaining -= weight;
      if (remaining === 0) break;
    }
    // Roundoff from many translucent layers can exceed unit coverage by
    // a few ulps. Keep the unpainted remainder a valid probability.
    weights.meadow = Math.min(1,weights.meadow);
    weights.duff = Math.min(1-weights.meadow,weights.duff);
    weights.mineral = Math.min(1-(weights.meadow+weights.duff),weights.mineral);
    return weights;
  };
}
