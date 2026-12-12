import {planLandforms} from './landforms.js';
import {standFootprint} from './stand.js';
import {makeBaseHeight} from './terrain.js';
import {sceneWaterExtent} from './waterBodies.js';

// Both the editor preview and the world fit the same axes and road fills.
export function planSceneLandforms(settings, road) {
  const {ground, seed} = settings;
  if (settings.landforms === false || !ground?.landforms?.length) return null;
  const extent = Math.max(sceneWaterExtent(settings, road), 2 * (settings.groundHalfExtent ?? 0));
  // The hero is a fixed authored object. Keep its actual flare and lateral
  // root footprints seated when a designer draws through them.
  const protectedRoot={id:'hero', discs:[]};
  standFootprint(seed).visit({x:0,z:0},(x,z,r)=>{protectedRoot.discs.push([x,z,r]); return false;});
  return planLandforms(ground.landforms, makeBaseHeight({road, seed, extent}), {seed, road, protectedRoot, undercuts: settings.undercuts !== false, bankErosion: settings.bankErosion !== false, bankRelief: settings.bankRelief !== false});
}
