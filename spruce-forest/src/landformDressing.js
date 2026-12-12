import {addChannelLitter} from './channelLitter.js';
// Exposed roots remain part of the floor object's ordinary tile batches.
// Every exposed interval starts and ends in the actual refined triangles.
import {PropMesh} from './props/propMesh.js';
import {DetailMesh, addScannedStone} from './groundDebris.js';
import {rootTube, seatedRootHeight, buriedEnd} from './shore/bank.js';
import {rng, TAU} from './treeMath.js';
import {addCliffRoots} from './cliffRoots.js';
import {addCliffTurf} from './cliffTurf.js';
import {addLipRoots} from './lipRoots.js';

function exposedRoot(mesh, site, along, uphill, ground, random, stats) {
  const phase=random()*TAU, reach=.38+.82*random(), spread=(random()-.5)*1.24;
  const radius=.019+.041*random()**1.5, points=[], radii=[];
  const samples=Math.ceil(Math.hypot(reach,spread)/.095);
  for(let i=0;i<=samples;i++) {
    const t=i/samples;
    const a=spread*t+.09*Math.sin(phase+4*t)*Math.sin(Math.PI*t);
    const b=reach*(.48-t);
    const x=site[0]+a*along[0]+b*uphill[0], z=site[1]+a*along[1]+b*uphill[1];
    const r=radius*(1-.77*t);
    const y=i===0 || i===samples ? buriedEnd(ground,x,z,r) :
      seatedRootHeight(x,z,r,1.08-1.6*Math.sin(Math.PI*t)+.64*Math.sin(phase+TAU*t),ground);
    points.push([x,y,z]); radii.push(r);
  }
  const tone=.79+.28*random();
  rootTube(mesh,points,radii,tone,phase,-Infinity);
  stats.roots++;
  if(random()<.63) {
    const j=Math.round(samples*(.36+.2*random())), start=points[j];
    const branchReach=.15+.32*random(), side=(random()<.5?-1:1)*(.13+.29*random());
    const child=[start], branchRadius=[radii[j]*.56];
    for(let i=1;i<=5;i++) {
      const t=i/5, a=side*t+.04*Math.sin(t*Math.PI);
      const x=start[0]+along[0]*a-uphill[0]*t*branchReach;
      const z=start[2]+along[1]*a-uphill[1]*t*branchReach;
      const r=radii[j]*(.56-.47*t);
      const y=i===5?buriedEnd(ground,x,z,r):seatedRootHeight(x,z,r,.8*t-.2,ground);
      child.push([x,y,z]); branchRadius.push(r);
    }
    rootTube(mesh,child,branchRadius,tone*.94,phase+.4,-Infinity);
    stats.branches++;
  }
}

export function buildLandformDressing(field,terrain,{stones=true,grass=true,moss=true}={}) {
  const roots=new PropMesh(), gravel=new DetailMesh(), stats={roots:0,branches:0,stones:0,triangles:0};
  const ground=terrain.groundHeight;
  for(const form of field.forms) {
    if(form.generated || form.r.berm)continue;
    const random=rng(form.r.seed^0x6a2b315), length=form.axis.length;
    for(let s=1+3*random();s<length-1;s+=2.6+4.1*random()) {
      const frame=field.section(form.id,s), sign=random()<.5 ? -1 : 1;
      const uphill=frame.normal.map(v=>sign*v), origin=frame.at;
      const idx=Math.round((s/length)*(form.axis.points.length-1));
      const side=sign===1?1:0;
      const depth=Math.max(0,form.axis.carve[idx]);
      const wallRun=depth/form.t[idx][side];
      const half=form.floorHalf[idx][side];
      const step=Math.max(.15,wallRun/24);
      let toe, lip;
      for(let d=Math.max(0,half-.55);d<=half+wallRun+2;d+=step) {
        const x=origin[0]+d*uphill[0],z=origin[1]+d*uphill[1];
        const m=field.sample(x,z,terrain.macroAt(x,z));
        if(m?.form!==form.id)continue;
        if(m.toe>.5 && m.slope<.55 && m.carve>.3)toe=[x,z];
        if(m.exposedSoil>.4 && m.carve>.16 && m.carve<.58)lip=[x,z];
      }
      if(lip)exposedRoot(roots,lip,frame.tangent,uphill,ground,random,stats);
      // Toggling stones preserves every woody axis and subsequent station.
      if(toe) {
        const count=1+Math.floor(4*random());
        for(let i=0;i<count;i++) {
          const a=(random()-.5)*.8, b=(random()-.5)*.32;
          const x=toe[0]+a*frame.tangent[0]+b*uphill[0],z=toe[1]+a*frame.tangent[1]+b*uphill[1];
          const r=.024+.094*random()**2;
          const specimenSeed=(random()*0x100000000)>>>0;
          if(stones) {
            addScannedStone(gravel,x,z,ground,rng(specimenSeed),r);
            stats.stones++;
          }
        }
      }
    }
  }
  for(const chart of field.contributor?.undercuts??[]) {
    addCliffRoots(roots,chart,terrain,stats);
    addCliffTurf(gravel,roots,chart,terrain,stats,{grass,moss});
  }
  for(const chart of field.contributor?.reliefCharts??[])addLipRoots(roots,chart,terrain,stats);
  for(const reach of field.incisedReaches??[])stats.channelLitter=(stats.channelLitter??0)+addChannelLitter(gravel,reach,ground);
  stats.triangles=(roots.i.length+gravel.indices.length)/3;
  return {meshes:[roots.finish('Exposed ravine roots'),gravel.finish()],stats};
}
