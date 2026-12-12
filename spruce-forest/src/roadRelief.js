import {groundCharts} from './groundField.js';
import {roadHeightBytes} from './roadHeightBaked.js';

import {treadHeightBytes} from './treadHeightBaked.js';
const charts = new Float64Array(9);
function mipLevels(bytes) {
  const levels = [Float32Array.from(bytes, value => value / 255)];
  for (let size = 64; size > 1; size /= 2) {
    const previous = levels.at(-1), next = new Float32Array(size * size / 4);
    for (let z = 0; z < size; z += 2) for (let x = 0; x < size; x += 2) {
      const i = x + z * size;
      next[x / 2 + z * size / 4] = (previous[i] + previous[i+1] + previous[i+size] + previous[i+size+1]) * .25;
    }
    levels.push(next);
  }
  return levels;
}
const shoulderLevels = mipLevels(roadHeightBytes), treadLevels = mipLevels(treadHeightBytes);
function read(levels, level, u, v) {
  const size = 64 >> level, mask = size - 1, data = levels[level];
  const x = u * size - .5, z = v * size - .5, ix = Math.floor(x), iz = Math.floor(z);
  const row = (iz & mask) * size, nextRow = ((iz+1) & mask) * size;
  const col = ix & mask, nextCol = (ix+1) & mask;
  const a = data[row+col] + (x-ix) * (data[row+nextCol]-data[row+col]);
  const b = data[nextRow+col] + (x-ix) * (data[nextRow+nextCol]-data[nextRow+col]);
  return a + (z-iz) * (b-a);
}
function sample(levels, repeat, depth, mean, u, v, spacing) {
  // Fine patches switch photographs at the same physical interval as the
  // shader. Each chart then spans a fraction of a compacted donor tile.
  const chartScale = levels === treadLevels ? 2/repeat : 1;
  groundCharts(u*chartScale,v*chartScale,2/(repeat*chartScale),charts);
  const lod = Math.min(6, Math.max(0, Math.log2(Math.max(1, spacing * 64 / repeat))));
  const level = Math.floor(lod);
  let height = 0;
  for (let k=0; k<9; k+=3) {
    if (!charts[k]) continue;
    const x = charts[k+1], z = charts[k+2];
    const coarse = read(levels,level,x,z);
    const filtered = level < 6 ? coarse + (lod-level)*(read(levels,level+1,x,z)-coarse) : coarse;
    // Fit normal slopes to registered height gradients at 2–8 px scale.
    height += charts[k] * (filtered - mean) * depth;
  }
  return height;
}

export function sampleRoadRelief(u, v, spacing, mineral=0) {
  const t = Math.max(0, Math.min(1, (mineral-.70)/.22));
  const fine = t*t*(3-2*t);
  const shoulder = fine < 1 ? sample(shoulderLevels,2.17,.024,.56535,u,v,spacing) : 0;
  const tread = fine > 0 ? sample(treadLevels,.325,.037,.49827,u,v,spacing) : 0;
  return shoulder + fine*(tread-shoulder);
}
