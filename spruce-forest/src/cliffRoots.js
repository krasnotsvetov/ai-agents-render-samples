// A cut through a shallow spruce root system exposes its woody laterals in
// the sod, then tears the finer sinkers loose below the edge of the mat.
import {add, sub, scale, norm, dot, cross, mix, rng, TAU} from './treeMath.js';
import {rootTube} from './shore/bank.js';

// Follow the folded surface in its original material coordinates. Resolve the
// last centimetres against the drawn triangles, including down-facing earth.
function rootBed(chart, terrain) {
  const [nx,nz]=chart.outward, [ox,oz]=chart.toe;
  const height=terrain.groundHeight;
  const eventMap=terrain.bankEvents?.get(chart.id);
  function point(s,v) {
    const x=ox-nz*s-nx*v*chart.width, z=oz+nx*s-nz*v*chart.width;
    const y=eventMap?.survey ? eventMap.survey.height(s,v*chart.width) : height(x,z);
    return (eventMap ? eventMap(x,y,z) : chart.map(x,y,z,height)) ?? [x,y,z];
  }
  return (s,v)=>{
    const p=point(s,v);
    if(eventMap?.disturbanceAt && eventMap.disturbanceAt(p[0],p[2])<1/31)return;
    const along=sub(point(s+.018,v),point(s-.018,v));
    const across=sub(point(s,v+.003),point(s,v-.003));
    const n=norm(cross(across,along));
    const hits=terrain.collision.raycast(add(p,scale(n,.34)),scale(n,-1),.68);
    return hits.find(h=>dot(n,h.normal)>.25);
  };
}

// Leave the two driven ends inside the picked facets. Between them the
// curved parent still crosses the shear scar after the soil falls away.
function lateral(mesh,bed,s,sign,span,radius,radialStart,radialEnd,phase,tone,base,structural=false) {
  const points=[],radii=[],radial=[];
  for(let i=0;i<=18;i++) {
    const t=i/18, bow=Math.sin(Math.PI*t);
    const v=radialStart+(radialEnd-radialStart)*t-.034*bow*bow;
    const h=bed(s+sign*span*t,v);
    if(!h) return;
    // The main transport root flares above the fork where soil retained its load.
    const shoulder=structural ? 1+.26*Math.exp(-((t-.36)**2)/.022) : 1;
    const r=radius*(1-.73*t)*(.95+.12*Math.sin(phase+1.7*t))*shoulder;
    const burial=(base ? .26 : -1.65)*(1-t)-1.9*t;
    const exposure=burial+2.55*bow+.36*Math.sin(phase+7*t)*bow;
    points.push(i===0 && base ? base : add(h.point,scale(h.normal,r*exposure)));
    radii.push(r);
    radial.push(v);
  }
  // Let the wood bridge individual turf facets. The attachments retain their
  // original burial, while the bend has a continuous tangent at the scarp.
  for(let pass=0;pass<3;pass++) {
    const source=points.slice();
    for(let i=1;i<points.length-1;i++) points[i]=mix(source[i],mix(source[i-1],source[i+1],.5),.58);
  }
  rootTube(mesh,points,radii,tone,phase,-Infinity,structural?15:10);
  return {points,radii,radial};
}

// A sinker formerly ran obliquely through the outer soil. Erosion leaves its
// proximal elbow on the horizontal transport root and its lower end seated
// in the rear cheek. The bowed part in air casts its own shadow on the face.
function exposedFork(mesh,bed,chart,s,parent,radius,phase,tone) {
  const h=bed(s+.64,.612);
  if(!h)return;
  const [nx,nz]=chart.outward;
  const end=add(h.point,scale(h.normal,-.75*radius));
  const shoulder=[parent[0]-.20*nz+.10*nx,parent[1]-.12,parent[2]+.20*nx+.10*nz];
  const heel=[end[0]+.24*nx+.12*nz,end[1]+.10,end[2]+.24*nz-.12*nx];
  const points=[],radii=[];
  for(let i=0;i<=18;i++) {
    const t=i/18;
    const a=mix(parent,shoulder,t), b=mix(shoulder,heel,t), c=mix(heel,end,t);
    const p=mix(mix(a,b,t),mix(b,c,t),t);
    const belly=Math.sin(Math.PI*t), elbow=Math.exp(-((t-.24)**2)/.019);
    p[1]-=.12*belly+.025*belly*elbow;
    p[0]-=.085*nz*belly*elbow;
    p[2]+=.085*nx*belly*elbow;
    points.push(p);
    radii.push(radius*(1-.80*t)*(.91+.15*elbow));
  }
  rootTube(mesh,points,radii,tone,phase,-Infinity,13);
  return {points,radii};
}

// Fine forked sinkers have a sharp bend at the load-bearing lateral, an
// irregular free span and a distal point. Start each branch inside its parent.
function sinker(mesh,start,dir,out,drop,radius,tone,random,fork) {
  const lean=(random()-.5)*drop*.99, outward=(.12+.32*random())*drop;
  const kink=(random()-.5)*drop*.45, phase=random()*TAU;
  const points=[],radii=[];
  for(let i=0;i<=10;i++) {
    const t=i/10, bow=Math.sin(Math.PI*t);
    const a=lean*t+kink*bow+.045*drop*bow*Math.sin(phase+7*t);
    const b=outward*(1-(1-t)**3)+.052*drop*bow*Math.cos(phase+9*t);
    points.push([start[0]+a*dir[0]+b*out[0],start[1]-drop*t*(.77+.23*t),start[2]+a*dir[1]+b*out[1]]);
    radii.push(i===10 ? 0 : radius*(1-.80*t)**1.35);
  }
  rootTube(mesh,points,radii,tone,phase,-Infinity);
  if(fork) {
    const j=3+Math.floor(random()*4);
    sinker(mesh,points[j],dir,out,drop*(.28+.32*random()),radii[j]*.55,tone*.9,random,false);
  }
}

export function addCliffRoots(mesh,chart,terrain,stats) {
  if(!chart.eroded || !terrain.collision || chart.length<3 || chart.projection<.34)return;
  const bed=rootBed(chart,terrain), out=chart.outward, dir=[-out[1],out[0]];
  const random=rng(chart.seed ^ Math.imul(Math.round(chart.length*79),314159));
  // The main intact visor and the small secondary tongue have different
  // growth directions and scale. The collapsed scallops between stay open.
  const shoulders=chart.length>12 ? [-.069,.344] : [-.071];
  for(const [k,site] of shoulders.entries()) {
    const structural=k===0 && chart.length>12;
    const sign=k===0?-1:1;
    const span=structural ? Math.min(2.64,.18*chart.length) : Math.min(chart.length*.115,k===0?1.87:1.04);
    const s=site*chart.length-sign*span*.4;
    const radius=(structural ? .065 : k===0 ? .043 : .031)*Math.min(1,.62+.24*chart.projection);
    const phase=random()*TAU, tone=.80+.16*random();
    const main=lateral(mesh,bed,s,sign,span,radius,.843,structural ? .698 : k===0 ? .746 : .715,phase,tone,undefined,structural);
    if(!main)continue;
    stats.roots++;
    // Lift one lateral from the knuckle, turn it below the root mat and
    // lose it again in the underside. A finer fork hangs from its belly.
    const split=k===0?8:11;
    const splitStation=s+sign*span*split/18;
    const runnerRadius=main.radii[split]*.52;
    const fork=structural ? exposedFork(mesh,bed,chart,splitStation,main.points[split],runnerRadius,phase+1,tone) :
      lateral(mesh,bed,splitStation,-sign,span*(k===0?.49:.34),
        runnerRadius,main.radial[split],.672,phase+1,tone*.93,main.points[split]);
    if(fork) {
      stats.branches++;
      const j=10+Math.floor(4*random());
      sinker(mesh,fork.points[j],dir,out,(.25+.41*random())*Math.min(1,chart.thickness/.6),
        Math.min(.016,fork.radii[j]*.65),tone*.94,random,true);
      stats.branches+=2;
    }
    // Distal feeders leave both flanks of the bared transport root in small
    // families. Some ends pass back inside the adjacent soil as it undulates.
    for(const j of (k===0?[4,6,7,9,10,12,13,15]:[7,10,12,14])) {
      const scale=Math.min(1,chart.thickness/.6), drop=(.095+.285*random())*scale;
      sinker(mesh,main.points[j],dir,out,drop,Math.min(.009,main.radii[j]*(.13+.14*random())),tone*.91,random,j!==7);
      stats.branches+=j===7?1:2;
    }
    (stats.exposedBundles??=[]).push({chart:chart.id,station:site*chart.length,knuckle:main.points[split]});
  }
}
