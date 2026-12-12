import {TAU,add,scale,cross,norm,rng} from './treeMath.js';

const lerp=(a,b,t)=>a+(b-a)*t;

export function coneSite(start,random) {
  const turn=random()*TAU, tilt=lerp(0.08,0.31,random());
  return {start,dir:norm([Math.cos(turn)*tilt,-1,Math.sin(turn)*tilt]),
    length:lerp(0.112,0.161,random()),radius:lerp(0.018,0.026,random()),seed:(random()*4294967296)>>>0};
}

export function buildCone(mesh,site,detailed) {
  const {start,dir,length,radius}=site, random=rng(site.seed);
  const a=norm(cross([0,0,1],dir)), b=cross(dir,a);
  const bronze=lerp(0.79,1.22,random());
  const body=t=>radius*(0.11+0.89*Math.pow(Math.sin(Math.PI*t),0.61))*(1.04-0.16*t);
  function radial(angle) { return add(scale(a,Math.cos(angle)),scale(b,Math.sin(angle))); }
  function point(t,angle,r) {return add(start,add(scale(dir,t*length),scale(radial(angle),r)));}
  function vertex(t,angle,r,n,color) {
    return mesh.vertex({p:point(t,angle,r),n,uv:[angle/TAU,t],color},4);
  }
  const rings=detailed?12:9, sides=detailed?14:9;
  let previous=[];
  for(let i=0;i<=rings;i++) {
    const t=i/rings, ring=[];
    for(let k=0;k<sides;k++) {
      const angle=k*TAU/sides;
      const relief=detailed?1:0.91+0.09*Math.cos(4*angle+0.84*i);
      const n=norm(add(radial(angle),scale(dir,(t-0.5)*0.43)));
      const c=(detailed?0.80:1.04)*bronze*(0.88+0.12*Math.cos(4*angle+0.84*i));
      ring.push(vertex(t,angle,body(t)*relief,n,[0.105*c,0.057*c,0.028*c]));
    }
    if(i>0) mesh.join(previous,ring,true);
    if(i===0||i===rings) {
      const cap=mesh.vertex({p:add(start,scale(dir,t*length)),n:scale(dir,i===0?-1:1),
        uv:[0.5,0.5],color:[0.092,0.046,0.019]},4);
      for(let k=0;k<sides;k++)mesh.triangle(cap,ring[k],ring[(k+1)%sides]);
    }
    previous=ring;
  }
  if(!detailed)return;
  // Thin, overlapping rhomboid scales around the cone axis. The first and
  // final rows are smaller. Each plate has a rounded shoulder and solid edge.
  const tiers=12, contour=[[0,.04],[-.65,.23],[-1,.61],[-.78,.82],[-.18,.99],[.40,.93],[.91,.73],[.86,.34]];
  const baseTurn=random()*TAU;
  for(let row=0;row<tiers;row++) {
    const rootT=0.015+0.87*row/tiers;
    const count=Math.max(4,Math.round(9*body(rootT+0.05)/radius));
    for(let k=0;k<count;k++) {
      const angle=baseTurn+row*2.39996+TAU*(k+0.08*(random()-0.5))/count;
      const height=Math.min(0.997-rootT,lerp(0.125,0.174,random()));
      const halfAngle=1.09*Math.PI/count*lerp(0.9,1.07,random());
      const pigment=bronze*lerp(0.82,1.20,random());
      function petal(x,y,back=false) {
        const t=rootT+y*height, theta=angle+x*halfAngle;
        const lift=radius*(0.06+0.27*y+0.11*(1-Math.abs(x))*Math.sin(Math.PI*y));
        const r=body(t)+lift-(back?0.0011:0);
        const n=scale(norm(add(radial(theta),scale(dir,-0.23+0.09*y))),back?-1:1);
        const tone=pigment*(back?0.53:0.61+0.65*y);
        return vertex(t,theta,r,n,[0.151*tone,0.087*tone,0.045*tone]);
      }
      const top=contour.map(([x,y])=>petal(x,y)),bottom=contour.map(([x,y])=>petal(x,y,true));
      const front=petal(0,.57),back=petal(0,.57,true);
      for(let j=0;j<contour.length;j++) {
        const next=(j+1)%contour.length;
        mesh.triangle(front,top[j],top[next]);
        mesh.triangle(back,bottom[j],bottom[next]);
        mesh.triangle(top[j],top[next],bottom[j]);
        mesh.triangle(bottom[j],top[next],bottom[next]);
      }
    }
  }
}
