import {TAU,add,sub,scale,dot,cross,norm,clamp} from './treeMath.js';
import {surfaceSample} from './treeAxis.js';

const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};

// Place old bark injuries between substantial axes. Their extent is bounded by
// the actual available bark. Young branches and root openings remain intact.
export function makeScars(trunk,random) {
  const rows=trunk.attachmentLevels;
  const gaps=[];
  for(let i=0;i<rows.length;i++) {
    const low=i?Math.max(...rows[i-1].map(a=>a.t)):trunk.baseT;
    const high=Math.min(...rows[i].map(a=>a.t));
    const gap=(high-low)*trunk.length;
    const t=(high+low)*0.5;
    if(gap>0.32 && trunk.point(t)[1]<8) gaps.push({t,gap,y:trunk.point(t)[1]});
  }
  let angle=random()*TAU;
  for(const nominal of [0.55,1.9,3.8,6.35]) {
    const target=nominal*(0.84+0.32*random());
    gaps.sort((a,b)=>Math.abs(a.y-target)-Math.abs(b.y-target));
    const site=gaps.shift();
    if(!site)break;
    angle+=1.67+1.77*random();
    const tall=Math.min(0.10+random()*0.122,0.22*site.gap);
    const wide=tall*(0.32+0.22*random());
    rows.push([{t:site.t,angle:angle%TAU,scar:{
      tall,wide,depth:wide*(0.15+0.11*random()),phase:random()*TAU,
      resin:2+Math.floor(random()*4),tone:0.80+0.34*random(),
    }}]);
  }
  rows.sort((a,b)=>Math.min(...a.map(x=>x.t))-Math.min(...b.map(x=>x.t)));
}

// A resin duct feeds a flattened run on the wound wall. A thicker pendant
// forms at its lower end and the older edges dry to a cloudy amber crust.
function resinRun(mesh,sample,scar,index) {
  const phase=scar.phase+2.17*index;
  const lane=(index-(scar.resin-1)*.5)*.117;
  const start=.35+.11*Math.cos(phase);
  const end=-.43+.13*Math.cos(1.7*phase);
  const radius=.0011+.00065*(.5+.5*Math.sin(phase));
  const trace=t=>{
    const v=start+(end-start)*t;
    const u=lane+.040*Math.sin(3*t+phase)+.019*Math.sin(9*t+2*phase);
    return sample(Math.hypot(u,v),Math.atan2(v,u),true);
  };
  const station=t=>{
    const place=trace(t);
    const along=norm(sub(trace(Math.min(1,t+.002)).p,trace(Math.max(0,t-.002)).p));
    const across=norm(cross(along,place.n)), normal=norm(cross(across,along));
    const bead=Math.exp(-Math.pow((t-.895)/.095,2));
    const taper=Math.sqrt(Math.max(0,Math.sin(Math.PI*t)));
    const half=radius*taper*(.51+.16*Math.cos(9*t+phase)+2.17*bead);
    const depth=half*(.43+.39*bead);
    const center=add(place.p,scale(normal,-.00015+.14*depth));
    return theta=>{
      const x=Math.cos(theta),z=Math.sin(theta);
      const p=add(center,add(scale(across,x*half),scale(normal,z*depth)));
      const n=t===0?scale(along,-1):t===1?along:norm(add(scale(across,x*depth),scale(normal,z*half)));
      const dry=clamp(.24+.54*(.5+.5*Math.cos(phase))+.17*Math.sin(8*t+phase)-.24*bead+.13*x*x);
      const color=[.21+.055*dry,.066+.103*dry,.013+.099*dry];
      return mesh.vertex({p,n,uv:[theta/TAU,t],color},12);
    };
  };
  const sides=8,stations=18;
  let previous=null;
  const first=station(0)(0),last=station(1)(0);
  for(let j=1;j<stations;j++) {
    const sampleRing=station(j/stations);
    const ring=Array.from({length:sides},(_,i)=>sampleRing(TAU*i/sides));
    for(let i=0;i<sides;i++) {
      const k=(i+1)%sides;
      if(previous) {
        mesh.oriented(previous[i],ring[i],previous[k]);
        mesh.oriented(previous[k],ring[i],ring[k]);
      } else mesh.oriented(first,ring[i],ring[k]);
      if(j===stations-1) mesh.oriented(last,ring[k],ring[i]);
    }
    previous=ring;
  }
}

export function fillScar(mesh,axis,item,angle,hx,hy,rim) {
  const {t,scar}=item, count=rim.length;
  function location(rho,phi) {
    const sin=Math.sin(phi),cos=Math.cos(phi);
    // The closing callus rolls inward unevenly along the grain.
    const warp=(1-rho)*(0.12+0.22*rho*Math.sin(phi+scar.phase));
    const lean=.26*Math.sin(scar.phase);
    const dx=rho*cos*(1-.64*(1-rho)*Math.abs(sin))+warp+
      rho*(1-rho)*sin*(lean+.15*Math.sin(3.2*rho*sin+scar.phase));
    const dy=rho*sin*(1+0.12*(1-rho)*Math.sin(3*phi+scar.phase));
    const s=surfaceSample(axis,t+hy*dy,angle+hx*dx);
    const fold=.695+.035*Math.cos(2*phi+scar.phase);
    const callus=Math.exp(-Math.pow((rho-fold)/.135,2))*(.62+.38*cos*cos);
    const inner=-0.68*(1-smooth(0.36,0.63,rho));
    const lip=-0.32*Math.exp(-Math.pow((rho-0.52)/0.055,2));
    // Split fibres rise out of the torn shaft. They taper and subside before
    // reaching the encroaching callus so the wound stays one closed surface.
    const run=dx+.12*dy+.037*Math.sin(5.2*dy+scar.phase);
    const fibre=.16*(.5+.5*Math.cos(34*run+scar.phase))**3*(1-smooth(.33,.56,rho));
    const relief=scar.depth*(callus+inner+lip+fibre)*(1+0.13*rho*Math.sin(3*phi+scar.phase))*(1-smooth(.94,1,rho));
    s.p=add(s.p,scale(s.n,relief));
    return s;
  }
  function sample(rho,phi,wood) {
    const s=location(rho,phi);
    if(rho>0.0001 && rho<0.9999) {
      const around=sub(location(rho,phi+.003).p,location(rho,phi-.003).p);
      const across=sub(location(rho+.001,phi).p,location(rho-.001,phi).p);
      let n=norm(cross(around,across));
      if(dot(n,s.n)<0) n=scale(n,-1);
      s.n=n;
    }
    if(wood) {
      const x=rho*Math.cos(phi),y=rho*Math.sin(phi);
      const grain=scar.tone*(.93+.07*Math.sin(34*x+1.6*y+scar.phase));
      const shadow=1-.62*smooth(.33,.56,rho);
      const silver=.5+.5*Math.sin(3.4*x+2.7*y+scar.phase);
      s.color=[.285+.032*silver,.149+.06*silver,.057+.073*silver].map(c=>c*grain*shadow);
      // Six centimetres across by twenty along the grain in the source field.
      s.uv=[4.6+x*(hx*axis.radius(t,angle)/.064)+.05*y,
            scar.phase+y*(hy*axis.length/.201)];
    } else {
      const edge=1-0.20*(1-smooth(.56,.74,rho));
      s.color=scale(s.color,edge);
    }
    return s;
  }
  let previous=rim;
  const ring=(r,wood)=>Array.from({length:count},(_,i)=>mesh.vertex(sample(r,i*TAU/count,wood),wood?15:0));
  for(const rho of [.91,.80,.72,.64,.59,.56]) {
    const next=ring(rho,false);mesh.join(previous,next,true);previous=next;
  }
  previous=ring(.56,true);
  for(const rho of [.50,.43,.32,.18,.07]) {
    const next=ring(rho,true);mesh.join(previous,next,true);previous=next;
  }
  const center=mesh.vertex(sample(0,0,true),15);
  for(let i=0;i<count;i++) mesh.triangle(previous[i],previous[(i+1)%count],center);
  for(let i=0;i<scar.resin;i++) resinRun(mesh,sample,scar,i);
}
