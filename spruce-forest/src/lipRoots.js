// Roots of the turf lip on a relief-faced bank (src/bankRelief.js). The root
// mat that holds the lip together is cut where it overhangs: fine roots hang
// from its underside and drape over its nose. Each strand starts inside the
// drawn soil (found on the collision triangles) and ends free or back in the
// face below, so nothing floats and nothing ends as a visible cut disc.
import {add,scale,dot,rng,TAU} from './treeMath.js';
import {rootTube} from './shore/bank.js';

export function addLipRoots(mesh,chart,terrain,stats,{scale:size=1,probe:drop=.25,key='lipRoots'}={}) {
  const map=chart.lastMap;
  if(!map || !terrain.collision)return;
  const random=rng(0x51f7a3^Math.round(chart.length*997));
  const reach=chart.reach;
  let count=0;
  for(const lip of map.lipSpans()) {
    for(let s=lip.start+.1+.2*random();s<lip.end-.08;s+=.05+.16*random()) {
      const sec=map.underside(lip.side,s);
      if(!sec || sec.depth<.12*size)continue;
      const f=chart.frame(s),sg=lip.side==='left'?-1:1;
      const world=(n,y)=>[f.at[0]+sg*n*f.normal[0],y,f.at[1]+sg*n*f.normal[1]];
      const out=[-sg*f.normal[0],0,-sg*f.normal[1]];
      // Underside strands start a little behind the free edge, often in
      // small clumps where one root broke into a brush of fine laterals.
      const u=.15+.75*random();
      const n=sec.backN+(sec.noseN-sec.backN)*u;
      const probe=world(n,sec.y-drop);
      const hit=terrain.collision.raycast(probe,[0,1,0],.6).find(h=>h.normal[1]<-.2);
      if(!hit)continue;
      const woody=random()<.18;
      const clump=woody?1:1+Math.floor(random()**1.8*4);
      const base=(.08+.72*random()**1.5)*size;
      for(let c=0;c<clump;c++) {
        const length=base*(c?.45+.55*random():1)*(woody?1.15:1);
        const r0=(woody?.008+.008*random():.0022+.0045*random()**2)*(.6+.4*size);
        const phase=random()*TAU,tone=woody?1.25+.35*random():1.7+.8*random();
        // A strand leaves the mat sideways and outward, then gravity takes
        // over; its own stiffness keeps one or two lazy bends and a kink.
        const spread=[(random()-.5)*.05,0,(random()-.5)*.05];
        const lean=(random()-.25)*.5,sway=(random()-.5)*.5;
        const wave=.02+.05*random(),turns=.8+1.6*random(),kink=random();
        const points=[],radii=[];
        const start=add(add(hit.point,[0,.012,0]),c?spread:[0,0,0]);
        const steps=Math.max(6,Math.ceil(length/.05));
        for(let i=0;i<=steps;i++) {
          const t=i/steps;
          const hang=t<.12 ? t*.55 : t-.054;           // first leaves almost level
          const out1=(lean*.35+.12)*Math.min(t,.2)/.2*length*.4+lean*length*t*t*.5;
          const side=sway*length*t*t*.6+wave*Math.sin(phase+turns*Math.PI*t)*t;
          const step=t>kink ? .03*(random()-.5) : 0;
          const p=add(start,[out1*out[0]+(side+step)*f.tangent[0],-length*hang,out1*out[2]+(side+step)*f.tangent[1]]);
          points.push(p);radii.push(r0*(1-.75*t)+.0007);
        }
        // A strand that swings into the face below ends inside it.
        const tip=points[steps];
        const wall=terrain.collision.raycast(add(tip,scale(out,.25)),scale(out,-1),.5).find(h=>dot(h.normal,out)>.2);
        if(wall && dot(scale(out,-1),[wall.point[0]-tip[0],0,wall.point[2]-tip[2]])<.02)points[steps]=add(wall.point,scale(out,-.02));
        rootTube(mesh,points,radii,tone,phase,-Infinity,woody?6:4);
        count++;
      }
    }
  }
  stats[key]=(stats[key]??0)+count;
}
