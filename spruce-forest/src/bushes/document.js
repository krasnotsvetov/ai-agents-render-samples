import {fields, finite, seed32} from '../documentFields.js';

import {BOG_ZONES} from '../bogFit.js';

export function validateBushes(section) {
  fields(section,'bushes',['instances','scatter']);
  const ids=new Set();
  for(const key of ['instances','scatter']) {
    if(!(key in section)) continue;
    if(!Array.isArray(section[key])) throw new TypeError('bushes.'+key+' must be an array');
    for(const [i,spec] of section[key].entries()) {
      const path='bushes.'+key+'['+i+']';
      const allowed=['id','species','x','z','size','seed','form'];
      if(key==='scatter') allowed.push('radius','count','habitat','zones');
      fields(spec,path,allowed);
      if(typeof spec.id!=='string' || !spec.id.trim() || ids.has(spec.id))
        throw new TypeError(path+'.id must be a unique nonempty string');
      ids.add(spec.id);
      if(!['willow','bilberry'].includes(spec.species)) throw new TypeError(path+'.species must be willow or bilberry');
      if('form' in spec && !['dense','open','mixed'].includes(spec.form))
        throw new TypeError(path+'.form must be dense, open or mixed');
      finite(spec.x,path+'.x');
      finite(spec.z,path+'.z');
      if('size' in spec) finite(spec.size,path+'.size',0.15,3);
      if('seed' in spec) seed32(spec.seed,path+'.seed');
      if(key==='scatter') {
        finite(spec.radius,path+'.radius');
        if(spec.radius<=0) throw new RangeError(path+'.radius must be positive');
        if(!Number.isSafeInteger(spec.count) || spec.count<0) throw new RangeError(path+'.count must be a nonnegative integer');
        if('zones' in spec && (!Array.isArray(spec.zones) || !spec.zones.length ||
          spec.zones.some(name=>!BOG_ZONES.includes(name)) || new Set(spec.zones).size!==spec.zones.length))
          throw new TypeError(path+'.zones must list distinct fitted bog zone names');
        if('habitat' in spec && !['any','shade','opening'].includes(spec.habitat))
          throw new TypeError(path+'.habitat must be any, shade or opening');
      }
    }
  }
}

export function bushHalfExtent(section) {
  let half=0;
  for(const spec of [...section?.instances??[],...section?.scatter??[]]) {
    if(spec.count===0) continue;
    const reserve=(spec.species==='willow'?3:1.2)*(spec.size??1);
    half=Math.max(half,Math.max(Math.abs(spec.x),Math.abs(spec.z))+(spec.radius??0)+reserve);
  }
  return half;
}
