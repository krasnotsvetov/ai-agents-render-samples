// Wrack follows the simulated drainage thread. Landward bare toes get only
// scattered material; local pockets trap needles, cone scales and old leaves.
import {addNeedle,addFragment} from './groundDebris.js';
import {rng,TAU} from './treeMath.js';

function deadLeaf(mesh,x,z,ground,random) {
  const angle=random()*TAU,dx=Math.cos(angle),dz=Math.sin(angle);
  const length=.028+.044*random(),width=length*(.20+.13*random());
  const fade=.5+random(), gold=random();
  const color=[.21+.11*gold,.103+.052*gold,.035+.025*gold].map(v=>v*fade);
  let prev;
  for(let i=0;i<6;i++) {
    const t=i/5,span=Math.pow(Math.sin(Math.PI*t),.78)*width;
    const row=[];
    for(const k of [-1,0,1]) {
      const along=(t-.5)*length+.08*length*k*Math.sin(Math.PI*t);
      const side=k*Math.max(.0005,span)*(.88+.17*random());
      const px=x+along*dx-side*dz,pz=z+along*dz+side*dx;
      const lift=.12*length*(t-.32)**2+.13*Math.abs(side);
      row.push(mesh.vertex([px,ground(px,pz)+lift+.0003,pz],[.15*k*dz,.989,-.15*k*dx],
        [t*.44,k*.18+.4],color.map(v=>v*(k===0?.73:1)),10));
    }
    if(prev)for(let k=0;k<2;k++){
      mesh.triangle(prev[k],row[k],prev[k+1]);mesh.triangle(row[k],row[k+1],prev[k+1]);
    }
    prev=row;
  }
}
export function addChannelLitter(mesh,reach,ground) {
  const random=rng(reach.options.seed^0x2a419a);
  let pieces=0;
  for(let s=.8;s<reach.length-.8;s+=.17+.46*random()) {
    const f=reach.frame(s),section=reach.event.section(s);
    const pocket=.09+.26*random(),sweep=(random()-.5)*.24;
    const count=3+Math.floor(15*random());
    for(let i=0;i<count;i++) {
      const along=(random()-.5)*.68, lateral=section.center+sweep+(random()-.5)*pocket;
      const x=f.at[0]+f.normal[0]*lateral+f.tangent[0]*along;
      const z=f.at[1]+f.normal[1]*lateral+f.tangent[1]*along;
      const sample=reach.sampleWorld(x,z);
      if(!sample || sample.cut<.15 || sample.slope>.82)continue;
      const kind=random();
      if(kind<.51)deadLeaf(mesh,x,z,ground,random);
      else if(kind<.77)addFragment(mesh,x,z,ground,random,random()<.38,random()*TAU);
      else for(let j=0;j<4;j++)addNeedle(mesh,x,z,ground,random,Math.atan2(f.tangent[1],f.tangent[0]),random());
      pieces++;
    }
  }
  return pieces;
}
