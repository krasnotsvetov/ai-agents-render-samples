// The regular grass-height texture has one height per cell and cannot follow
// an overturned edge. These small surviving colonies grow on the actual top
// facet of the lip and share the floor draw; a failed bay has no such sites.
import {addMoss} from './groundDebris.js';
import {rootTube} from './shore/bank.js';
import {scale, mix, norm, rng, TAU} from './treeMath.js';

function browAt(chart,terrain,s) {
  const [nx,nz]=chart.outward;
  const x=chart.toe[0]-nz*s,z=chart.toe[1]+nx*s;
  for(let d=.12*chart.width;d<.93*chart.width;d+=.075) {
    const hits=terrain.collision.surfacesAt(x-d*nx,z-d*nz);
    const top=hits.at(-1),ceiling=hits.at(-2);
    if(ceiling?.normal[1]<0 && top.normal[1]>.22 && top.point[1]-ceiling.point[1]>.055) {
      const survey=terrain.bankEvents?.get(chart.id);
      if(survey?.disturbanceAt && (survey.disturbanceAt(x-d*nx,z-d*nz)<1/31 || survey.rootedAt(x-d*nx,z-d*nz)<.1))continue;
      return top;
    }
  }
}

// A tuft has a tight sheath, fresh inner leaves, and longer bleached outer
// leaves laid over the torn edge. Each narrow leaf is folded along its midrib.
function tiller(mesh,p,terrain,out,random,height,inspect) {
  const blades=12+Math.floor(random()*13),phase=random()*TAU;
  for(let i=0;i<blades;i++) {
    const angle=phase+2.39996*i+.48*random(), outer=Math.sqrt(random());
    const ex=Math.cos(angle),ez=Math.sin(angle);
    const x=p[0]+ex*.028*outer,z=p[2]+ez*.028*outer;
    const y=terrain.groundHeight(x,z);
    if(Math.abs(y-p[1])>.10)continue;
    const down=Math.max(0,ex*out[0]+ez*out[1]);
    const old=random()<.18+.32*outer*down;
    const droop=old ? .85+.60*random() : .28+.52*random()*outer;
    const length=height*(.45+.73*random());
    const width=(.0013+.0017*random())*(1+.35*outer);
    const live=[.055,.099,.026],straw=[.205,.162,.083];
    const base=old?mix(live,straw,.56+.42*random()):mix(live,[.095,.145,.041],random()*.54);
    const tone=.77+.37*random(), first=mesh.vertices.length/12;
    let last;
    for(const t of [0,.24,.55,.80,1]) {
      const along=length*(.15*t+(.30+.54*outer)*t*t);
      const h=y-.007+length*t*(1-droop*t);
      const w=width*(1-.74*t)*(t===1?.03:1);
      const row=[];
      for(let k=-1;k<=1;k++) {
        const keel=k===0 ? w*.55 : 0;
        const n=norm([-ex*(1-t)-ez*k*.42,.36+1.15*t,-ez*(1-t)+ex*k*.42]);
        const color=scale(base,tone*(.52+.46*t)*(k===0?1.13:1));
        row.push(mesh.vertex([x+ex*(along+keel)-ez*k*w,h,z+ez*(along+keel)+ex*k*w],n,[0,0],color));
      }
      if(last)for(let k=0;k<2;k++) {
        mesh.triangle(last[k],last[k+1],row[k]);
        mesh.triangle(row[k],last[k+1],row[k+1]);
      }
      last=row;
    }
    inspect?.('blade',first,mesh.vertices.length/12);
  }
}

// A torn turf crown releases a group of similar fine roots. Their bases
// share the rooted tiller, then splay below the outer face or re-enter it.
function fibres(mesh,p,brow,out,random) {
  const dir=[-out[1],out[0]], n=3+Math.floor(random()*6);
  const family=(random()-.5)*.24, size=.10+.21*random();
  for(let i=0;i<n;i++) {
    const spread=family+(random()-.5)*.23,drop=size*(.46+.8*random());
    const phase=random()*TAU, reach=.035+.083*random(), r=.0018+.0025*random();
    const points=[],radii=[];
    for(let j=0;j<=8;j++) {
      const t=j/8, u=1-(1-t)**3, bend=Math.sin(Math.PI*t);
      const a=spread*t+.018*bend*Math.sin(phase+t*6);
      const b=reach*u+.018*bend*Math.cos(phase+t*4);
      points.push([p[0]+(brow[0]-p[0])*u+dir[0]*a+out[0]*b,
        p[1]-.014+(brow[1]-p[1])*u-drop*t*t+.004*bend,
        p[2]+(brow[2]-p[2])*u+dir[1]*a+out[1]*b]);
      radii.push(r*(1-t)**.70);
    }
    rootTube(mesh,points,radii,.77+.38*random(),phase,-Infinity,5);
  }
  return n;
}

export function addCliffTurf(leaves,roots,chart,terrain,stats,{grass=true,moss=true,inspect}={}) {
  if(!chart.eroded || !terrain.collision || chart.length<3 || chart.projection<.34)return;
  const out=chart.outward,dir=[-out[1],out[0]],random=rng(chart.seed^0x21ff397);
  const counts=stats.crest??={patches:0,tillers:0,mossGroups:0,fibres:0};
  for(let s=-.41*chart.length;s<.42*chart.length;) {
    const extent=.27+.74*random(),end=s+extent, height=.12+.15*random();
    let planted=false;
    for(;s<end;s+=.065+.075*random()) {
      const brow=browAt(chart,terrain,s);
      if(!brow)continue;
      const rear=.027+.36*random()**1.65;
      const x=brow.point[0]-out[0]*rear,z=brow.point[2]-out[1]*rear;
      const hit=terrain.collision.supportAt(x,z);
      if(!hit || hit.normal[1]<.28 || Math.abs(hit.point[1]-brow.point[1])>.29)continue;
      planted=true;
      if(grass) {
        tiller(leaves,hit.point,terrain,out,random,height,inspect);
        counts.tillers++;
        if(rear<.135 && random()<.72) counts.fibres+=fibres(roots,hit.point,brow.point,out,random);
      }
      if(moss)for(let j=0;j<4;j++) {
        const run=(random()-.5)*.17, back=.035+.25*random();
        const px=x+run*dir[0]-out[0]*back,pz=z+run*dir[1]-out[1]*back;
        const local=terrain.groundHeight(px,pz);
        if(Math.abs(local-hit.point[1])>.19)continue;
        // The small clump footprint stays on the surviving upper skin.
        const spread=.034+.036*random();
        if([[-1,-1],[-1,1],[1,-1],[1,1]].some(([u,v])=>
          Math.abs(terrain.groundHeight(px+u*spread,pz+v*spread)-local)>.11))continue;
        const first=leaves.vertices.length/12;
        addMoss(leaves,px,pz,terrain.groundHeight,random,spread,true);
        counts.mossGroups++;
        inspect?.('moss',first,leaves.vertices.length/12);
      }
    }
    if(planted)counts.patches++;
    s+=.11+.48*random();
  }
}
