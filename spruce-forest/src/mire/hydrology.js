import {bogRegion} from './spatial.js';
import {BANK_REACH} from '../lake.js';

// Adapt the positive-inside open-pool SDF to the positive-on-land convention
// used for peat clearance. Generated bog perimeters can reach much farther
// than their individual open pools, including wet exterior lagg.
export function mireHydrology(lakeField,bogs=[],waterPlan=null,includeStandalone=true) {
  if(!lakeField && !bogs.length)return null;
  const regions=bogs.map(bogRegion).filter(Boolean);
  const fittedPools=new Set(bogs.flatMap(bog=>(bog.pools??[]).map(pool=>pool.id)));
  const standalone=[];
  for(const lake of lakeField?.lakes??[]) {
    if(!includeStandalone || fittedPools.has(lake.id) || lake.doc?.kind==='pool')continue;
    const {x0,z0,nx,nz,cell}=lake.grid;
    const region={minX:x0,minZ:z0,maxX:x0+(nx-1)*cell,maxZ:z0+(nz-1)*cell};
    standalone.push(region);regions.push(region);
  }
  if(!regions.length)return null;
  const bounds={...regions[0]};
  for(const r of regions) {
    bounds.minX=Math.min(bounds.minX,r.minX);bounds.maxX=Math.max(bounds.maxX,r.maxX);
    bounds.minZ=Math.min(bounds.minZ,r.minZ);bounds.maxZ=Math.max(bounds.maxZ,r.maxZ);
  }
  const wetnessAt=waterPlan?.wetnessAt??((x,z,heightAt)=>lakeField?.wetnessAt(x,z,heightAt)??0);
  const shoreDistanceAt=(x,z)=>-(lakeField?.sdf(x,z)??-Infinity);
  const tableAt=(x,z)=>lakeField?.locate(x,z)?.lake.level;
  // At a watershed a single finished triangle can span two different water
  // tables. The low vertex can be dry under its own table while its face is
  // flooded under its neighbour's. Measure competing ownership in the same
  // signed-distance grids used by the basin carver. Their bilinear distance
  // difference is continuous across the ownership change.
  function tableSeparationAt(x,z,bed) {
    if(!lakeField || lakeField.lakes.length<2)return Infinity;
    const owner=lakeField.locate(x,z);
    if(!owner || owner.s < -BANK_REACH-1)return Infinity;
    let difference=Infinity;
    for(const lake of lakeField.lakes) {
      if(lake===owner.lake || lake.level===owner.lake.level)continue;
      const higher=Math.max(lake.level,owner.lake.level);
      // Upland ground above both tables keeps its relief. The elevation
      // margin includes the step between the two adjoining basin beds.
      const rise=bed-higher-.18-Math.abs(lake.level-owner.lake.level);
      const {x0,z0,cell,nx,nz,sdf}=lake.grid;
      const u=(x-x0)/cell,v=(z-z0)/cell;
      if(u<0 || v<0 || u>nx-1 || v>nz-1)continue;
      const i=Math.min(nx-2,Math.floor(u)),j=Math.min(nz-2,Math.floor(v));
      const a=u-i,b=v-j,k=j*nx+i;
      const other=(1-b)*((1-a)*sdf[k]+a*sdf[k+1])+b*((1-a)*sdf[k+nx]+a*sdf[k+nx+1]);
      difference=Math.min(difference,Math.abs(owner.s-other)+Math.max(0,rise)*3);
    }
    return difference;
  }
  return {bounds,regions,standalone,wetnessAt,shoreDistanceAt,tableAt,tableSeparationAt};
}
