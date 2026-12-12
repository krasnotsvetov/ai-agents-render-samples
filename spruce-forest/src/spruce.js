import {TAU,add,scale,dot,cross,norm,mix,clamp,wrap,rng} from './treeMath.js';
import {stem,tangent,section,direction,surface} from './treeAxis.js';
import {buildWood} from './treeMesh.js';
import {inspectRootJunctions} from './treeRoots.js';
import {sampleTrunkBase} from './rootPaths.js';
import {coneSite} from './treeCones.js';
import {makeScars} from './treeScars.js';

const UP=[0,1,0];
const lerp=(a,b,t)=>a+(b-a)*t;
const horizontal=v=>norm([v[0],0,v[2]]);

function arc(start,c1,c2,end,live) {
  // A low live bough comes to rest above the soil. Constrain its Bezier
  // controls before the bark collars, child axes and needles sample it.
  if(live) {
    const floor=.18-start[1];
    for(const control of [c1,c2,end]) control[1]=Math.max(floor,control[1]);
  }
  return t=>{
    const a=1-t, u=3*a*a*t, v=3*a*t*t, w=t*t*t;
    return [
      start[0]+u*c1[0]+v*c2[0]+w*end[0],
      start[1]+u*c1[1]+v*c2[1]+w*end[1],
      start[2]+u*c1[2]+v*c2[2]+w*end[2],
    ];
  };
}

function makeTrunk({height,size,lean,ridges,phase,basalRoots},stemLean,growth) {
  const foot=-0.14,length=height-foot;
  function point(t) {
    return [stemLean*t*(.64+.36*t)+lean[0]*t*t+0.026*Math.sin(t*9.5)*t,
            foot+t*length,lean[2]*t*t+0.021*Math.sin(t*12.7)*t];
  }
  function radius(t,a) {
    const y=foot+t*length;
    const r=(size*Math.pow(1-t,0.84)+0.0025)*(1+0.024*Math.sin(5*a+2.2*t)+
        0.018*Math.cos(3*a-t*4.5)+0.009*Math.sin(11*a+t*10));
    if(y>=1.8) return r;
    let swell=0;
    for(const root of ridges) {
      const turn=root.angle+root.sweep*Math.exp(-Math.max(0,y)*2.6);
      const c=Math.cos(a-turn)-1;
      swell+=root.reach*Math.exp(c/(root.width*root.width*(1+Math.max(0,y)*2.0)));
    }
    const rootY=Math.max(0,y/growth+0.04);
    return r+growth*0.043*Math.exp(-rootY*3.1)+growth*0.205*swell*Math.exp(-rootY*3.40);
  }
  const p=phase;
  return stem({point,radius,length,ref:[1,0,0],baseRadius:size,material:0,nAround:72,step:0.21,rootPaths:basalRoots,growth,baseT:(.30*growth-foot)/length,
    detailCuts:[-0.04,0,0.045,0.095,0.16,0.24,0.36,0.52,0.72,1.0,1.35].map(y=>(y-foot)/length),
    color(t,a) {
      const y=foot+t*length;
      const shade=0.93+0.06*Math.sin(3*a+t*7+p)+0.035*Math.sin(7*a-21*t);
      const moss=clamp(0.40+0.45*Math.sin(a+p)+0.17*Math.sin(a*7+y*5))*
                   Math.exp(-Math.max(0,y)*0.86);
      return [shade*(1-0.05*moss),shade*(1+0.035*moss),shade*(1-0.09*moss)];
    },
  });
}

function woodAxis(R,point,length,radius,ref,depth,dead,broken) {
  const phase=R()*TAU;
  const material=radius>=0.033?0:1;
  const deadColor=lerp(0.8,1.23,R());
  const minRadius=broken?lerp(0.17,0.47,R()):depth===1?0.015:0.05;
  return stem({point,length,baseRadius:radius,tipRadius:radius*minRadius,ref,material,broken,fracturePhase:phase,
    corkAnchors:!broken && radius>=.006 && radius<=.075?[]:null,
    shootSeats:[],
    nAround:broken?(radius*minRadius>.0035?26:14):depth===1?(radius>=0.035?22:radius>.011?18:14):(radius>.006?12:8),
    step:depth===1?0.20:0.15,
    radius(t,a) {
      // All structural forks have been seated by t=.9. Match the next
      // flush on the final internode without shifting any older attachment.
      const end=clamp((t-0.90)/0.10);
      const initial=radius*minRadius;
      const tip=initial+(this.tipRadius-initial)*end*end*(3-2*end);
      return (tip+(radius-tip)*Math.pow(1-t,0.92))*
        (1+0.035*Math.sin(a*3+phase+t*2)+0.018*Math.sin(a*5-t*5));
    },
    color(t,a) {
      const v=deadColor*(0.95+0.045*Math.sin(a*3+t*4+phase));
      if(material===0) return [v*1.04,v*(dead?0.96:0.91),v*(dead?0.90:0.84)];
      if(dead) {
        const silver=clamp(.27+.42*Math.cos(a+phase)+.30*Math.sin(t*7+phase));
        return [(0.136+.040*silver)*v,(0.096+.051*silver)*v,(0.067+.053*silver)*v];
      }
      return [(0.117+t*0.025)*v,(0.063+t*0.013)*v,(0.032+t*0.006)*v];
    },
  });
}

function attachAngle(axis,t,dir) {
  const frame=section(axis,t);
  return wrap(Math.atan2(dot(dir,frame.b),dot(dir,frame.a)));
}

export function makeSpruce(seed=1729,{competition=0, crownDrop=0, crownBase, crownAsymmetry=0, crownSpread=1, stemLean=0, growth=1, internode=1, structureOnly=false}={}) {
  competition=clamp(Number(competition)||0);
  const R=rng(Number(seed)), base=sampleTrunkBase(R,seed), height=base.height*growth;
  const detailR=rng(Number(seed)^0x7d62322b), coneR=rng(Number(seed)^0x133ce4a);
  const cones=[];
  const trunk=makeTrunk({...base,height,size:base.size*growth},stemLean,growth), sprays=[], junctions=[], tips=[];
  trunk.axisId=0;
  const axes=[trunk];
  const favored=R()*TAU, crownRadius=(base.height*Math.sqrt(growth)*Math.pow(internode,.12)*(0.187+0.024*R()))*(1-0.17*competition)*crownSpread;

  function spray(pos,dir,length,width,vigor,roll=0,order=3,random=R,leader=false) {
    // The highest flushes shorten progressively toward the terminal bud.
    const headroom=Math.max(0.06,height-pos[1]);
    const taper=leader?1:Math.sqrt(internode)*clamp(headroom/(2.5*internode),0.17,1);
    length*=taper; width*=taper;
    dir=norm(dir);
    // Flatten the oldest pendants that brush the duff. Boughs are generated
    // in the prototype's local terrain frame, rooted at y=0.
    if(dir[1]<0) length=Math.min(length,Math.max(0.06,(pos[1]-0.12)/-dir[1]));
    width=Math.min(width,length*0.78);
    if(internode<1) {
      // The lowest flushes grow into the available space above the soil.
      // Scale both dimensions to preserve twig aspect and the attachment.
      const radius=Math.hypot(.55*length,.54*width,.10*Math.sqrt(length*width/(.62*.32)));
      const room=clamp((pos[1]-.045)/Math.max(.001,radius-.5*length*dir[1]),.04,1);
      length*=room;width*=room;
    }
    const horizontalSide=norm(cross(Math.abs(dir[1])>0.996?[0,0,1]:UP,dir));
    const naturalUp=norm(cross(dir,horizontalSide));
    const side=add(scale(horizontalSide,Math.cos(roll)),scale(naturalUp,Math.sin(roll)));
    const up=norm(cross(dir,side));
    const s={pos,dir,side,up,length,width,vigor:clamp(vigor),order,seed:(random()*4294967296)>>>0};
    sprays.push(s);
    return s;
  }
  const insertions=new Map();
  function seat(axis,t,angle,anchor) {
    // The full template flares immediately after the buried woody heel.
    // Keep an inset on thick wood and center the pin on millimetre axes.
    if(axis===trunk) (axis.leaderSeats??=[]).push(t);
    const center=axis.point(t),r=axis.radius(t,angle);
    const offset=Math.max(0,.83*r-.0035);
    insertions.set(anchor,mix(center,anchor,offset/Math.max(1e-8,Math.hypot(...anchor.map((v,k)=>v-center[k])))));
    return anchor;
  }
  function spraySeat(axis,t,angle) {
    // The structural tube samples this exact station. Bury the base far
    // enough to cover the open end of the oblique shoot or cone peduncle.
    axis.shootSeats.push({t,angle});
    const radius=axis.radius(t,angle);
    const depth=Math.min(.65*radius,.0023+.07*radius);
    return seat(axis,t,angle,mix(axis.point(t),surface(axis,t,angle),1-depth/radius));
  }
  function meetTerminal(axis,terminal) {
    // Match the woody shaft to the cross-sectional area of the next flush.
    const sx=terminal.width/0.32,sz=terminal.length/0.62,sy=Math.sqrt(sx*sz);
    axis.tipRadius=Math.min(0.78*axis.baseRadius,0.0026*Math.sqrt(sx*sy));
    insertions.set(terminal.pos,add(terminal.pos,scale(tangent(axis,1),-.37*axis.tipRadius)));
  }
  function recordAttachment(parent,t,angle,child,kind,order) {
    child.axisId=axes.length;
    child.parentId=parent.axisId;
    child.order=order;
    axes.push(child);
    const dir=tangent(child,0);
    junctions.push({pos:surface(parent,t,angle),dir,radius:child.baseRadius,kind,order,
      axisId:child.axisId,parent:child.parentId});
    return {t,angle:wrap(angle),child};
  }

  function secondary(parent,t,sideSign,L,fraction,live) {
    const forward=horizontal(tangent(parent,t));
    const across=scale(norm(cross(UP,forward)),sideSign);
    // Light follows both the crown gradient and distance out on this bough.
    const sunlight=clamp(0.08+fraction*0.45+t*0.39+0.12*R());
    const comb=clamp(parent.comb*(0.86+detailR()*0.30)*(1-0.30*t*t))*internode;
    const desired=norm(add(add(scale(across,lerp(0.57,0.9,R())),scale(forward,lerp(0.30,0.66,R()))),
                              [0,lerp(-0.15,0.28,sunlight)+0.14*(R()-0.5),0]));
    const angle=attachAngle(parent,t,desired), p=surface(parent,t,angle);
    // A one-year lateral on a young, millimetre-scale bough is itself a
    // needled twig. Plant the physical shoot here, before growing timber
    // axes and another generation of laterals on older branches.
    if(internode<1 && live && parent.radius(t,angle)<.004) {
      const extension=(L+.12)/internode;
      spray(spraySeat(parent,t,angle),desired,extension,.49*extension,sunlight+.13,lerp(-.34,.34,R()));
      return null;
    }
    const droop=live?(0.14+0.58*comb-0.19*fraction)*lerp(0.75,1.16,R()):lerp(0.16,0.48,R());
    const reach=norm(add(scale(across,lerp(0.72,1.04,R())),scale(forward,lerp(0.44,0.96,R()))));
    // Secondary axes sweep first across the whorl, then turn down under
    // retained foliage. On exposed upper branches the new flush turns up.
    const tipRise=(0.10+0.30*sunlight-0.64*comb)*lerp(0.74,1.19,R());
    const c1=scale(desired,L*0.33);
    const c2=add(scale(reach,L*0.65),[0,-L*(droop+tipRise*0.66),0]);
    const end=add(scale(reach,L*0.90),[0,-L*droop,0]);
    const radius=Math.max(internode<1?0:0.0028,Math.min(parent.radius(t,angle)*(internode<1?.56:.44),0.003+L*lerp(0.007,0.015,R())));
    const broken=!live&&R()<0.42;
    const support=woodAxis(R,arc(p,c1,c2,end,live),L,radius,forward,2,!live,broken);
    const attachment=recordAttachment(parent,t,angle,support,"secondary",2);
    if(!live) {
      tips.push({pos:support.point(1),dir:tangent(support,1),kind:"secondary",order:2,axisId:support.axisId,parent:support.parentId,radius:support.baseRadius,leafy:false});
      return attachment;
    }

    if(growth>.25 && fraction>0.49 && coneR()<0.032+0.044*fraction) {
      const q=0.76+coneR()*0.22, down=[0,-1,0];
      cones.push(coneSite(spraySeat(support,q,attachAngle(support,q,down)),coneR));
    }

    // In the lower, older crown the comb-like third-order shoots hang in loose
    // curtains. Light-exposed shoots grow out and up along the same bough.
    const profuse=0.86+0.37*R();
    const count=Math.max(2,Math.min(6,Math.round((1.4+L*3.0)*profuse)));
    let sign=R()<0.5?-1:1;
    for(let i=0;i<count;i++) {
      const q=0.07+0.87*(i+0.22+0.55*R())/count;
      const branchDir=horizontal(tangent(support,q));
      const lateral=scale(norm(cross(UP,branchDir)),sign);
      const shade=clamp(0.87-0.82*sunlight+0.17*(R()-0.5));
      const spreadDir=norm(add(add(scale(branchDir,lerp(0.40,0.72,R())),scale(lateral,lerp(0.35,0.73,R()))),
                         [0,0.42*sunlight*sunlight-lerp(0.0,1.45,shade)+0.34*(R()-0.5),0]));
      const fallDir=norm(add(add(scale(branchDir,0.31),scale(lateral,0.25)),[0,-1.28,0]));
      const dir=norm(mix(spreadDir,fallDir,comb*(1-0.40*q*q)));
      const shootL=lerp(0.43,0.71,R())*lerp(1.11,0.88,q)*lerp(0.82,1.10,clamp(L));
      const a=attachAngle(support,q,dir);
      const anchor=spraySeat(support,q,a);
      const shoot=spray(anchor,dir,shootL,shootL*lerp(0.48,0.68,R()),sunlight+0.13*q,lerp(-0.63,0.63,R()));
      // Retained annual flushes extend individual hanging shoots. Neighboring
      // pendants on a bough share its growth habit but end at different heights.
      if(comb>0.45 && detailR()<comb*(0.85-0.30*q)) {
        const node=add(anchor,scale(dir,shoot.length));
        const down=norm(add(add(scale(dir,0.49),scale(lateral,(detailR()-0.5)*0.20)),[0,-0.77,0]));
        const extensionL=Math.min(shoot.length*lerp(0.58,1.01,detailR()),(node[1]-0.055)/-down[1]);
        if(extensionL>0.17) {
          shoot.continues=true;
          spray(node,down,extensionL,extensionL*lerp(0.43,0.63,detailR()),sunlight+0.12,
            lerp(-0.33,0.33,detailR()),3,detailR);
        }
      }
      sign=-sign;
    }
    if(L>0.42 && detailR()<0.36) {
      const q=0.86+0.09*detailR(), axial=tangent(support,q);
      const side=norm(cross(UP,horizontal(axial)));
      const d=norm(add(scale(axial,0.90),scale(side,lerp(0.38,0.61,detailR())*sign)));
      const a=attachAngle(support,q,d),l=lerp(0.17,0.31,detailR());
      spray(spraySeat(support,q,a),d,l,l*lerp(0.43,0.65,detailR()),sunlight+0.12,(detailR()-.5)*0.62,3,detailR);
    }
    const shootL=lerp(0.32,0.52,R())*lerp(0.93,1.07,sunlight);
    const dir=norm(add(tangent(support,1),[0,lerp(-0.13,0.20,R()),0]));
    const terminal=spray(support.point(1),dir,shootL,shootL*lerp(0.43,0.68,R()),sunlight+0.20,lerp(-0.32,0.32,R()),2);
    meetTerminal(support,terminal);
    tips.push({pos:add(terminal.pos,scale(dir,terminal.length)),dir,kind:"secondary",order:2,axisId:support.axisId,parent:support.parentId,
      radius:support.baseRadius,leafy:true,sprayIndex:sprays.length-1});
    return attachment;
  }

  function limb(t,angle,L,fraction,alive,stub) {
    const f=section(trunk,t), radial=direction(f,angle), azimuth=norm(cross(UP,radial));
    const p=surface(trunk,t,angle);
    const bend=(R()-0.5)*0.36;
    const habit=0.5+0.5*Math.sin(2.4*angle+fraction*12.3+favored);
    const apex=clamp((1-fraction)/0.18,0.30,1);
    const initialRise=lerp(0.06,0.63,fraction)*lerp(0.70,1.24,R());
    let terminalY=lerp(-0.10,0.49,Math.pow(fraction,1.55))+lerp(-0.075,0.115,R());
    // Old, unbroken lower boughs settle under their own weight. The bent
    // rachis remains visible against the light once the needle-bearing tips die.
    if(crownBase!==undefined && !alive && !stub) {
      terminalY-=.08+.22*(.5+.5*Math.sin(2.4*angle+fraction*12.3+favored));
      terminalY=Math.max(terminalY,(.18-p[1])/Math.max(.15,L));
    }
    const sag=alive?lerp(0.27,0.16,fraction)*lerp(0.87,1.30,R())*(0.78+0.45*habit):lerp(0.04,0.16,R());
    const c1=add(scale(radial,L*0.38),[0,L*initialRise*0.38,0]);
    const c2=add(add(scale(radial,L*0.70),scale(azimuth,L*bend*0.14)),
                 [0,L*(terminalY-sag),0]);
    const end=add(add(scale(radial,L*0.97),scale(azimuth,L*bend)),[0,L*terminalY,0]);
    const size=Math.min(trunk.radius(t,angle)*lerp(0.15,0.25,R()),
                        (alive?0.010:0.007)+L*(alive?0.0155:0.011));
    const axis=woodAxis(R,arc(p,c1,c2,end,alive),L*1.045,size,azimuth,1,!alive,stub);
    const hangingZone=clamp((p[1]-(0.85+2.55*competition-crownDrop))/1.65);
    axis.comb=clamp((0.82-fraction)*1.48*(0.67+0.47*habit))*hangingZone;
    const attachment=recordAttachment(trunk,t,angle,axis,"primary",1);
    if(!stub) {
      const rows=Math.max(1,Math.round((alive?1.70+0.37*fraction:0.86)*L+0.44+R()*0.51));
      for(let j=0;j<rows;j++) {
        const q=0.063+0.827*(j+0.38+0.24*R())/rows;
        const row=[];
        const amplitude=(0.22*internode+Math.min(1.19,L*0.34))*
           (0.30+0.71*Math.sin(Math.PI*(0.15+0.84*q)));
        for(const sign of [-1,1]) {
          if(!alive&&R()<0.32) continue;
          const q2=q+sign*lerp(0,0.115/rows,R());
          const length=amplitude*lerp(0.68,1.18,R())*(alive?1:0.64)*apex;
          const child=secondary(axis,q2,sign,length,fraction,alive);
          if(child) row.push(child);
        }
        if(row.length) axis.attachmentLevels.push(row);
      }
    }
    if(alive) {
      // Smaller laterals arise between major annual ramifications. Their
      // persistent needles clothe the shaft while the older secondary axes
      // spread out and bear the hanging third-order sprays on either flank.
      const distal=Math.max(2,Math.ceil(L*2.75));
      const first=lerp(0.16,0.045,fraction);
      for(let j=0;j<distal;j++) {
        const reach=(j+0.33+0.34*detailR())/distal;
        const q=first+(0.995-first)*reach;
        const outward=tangent(axis,q), sign=j%2===0?-1:1;
        const lateral=scale(azimuth,sign*lerp(0.57,0.94,detailR())*(1-0.45*reach));
        const sky=lerp(-0.06,0.35,fraction)-axis.comb*(0.35-0.28*reach);
        const dir=norm(add(add(scale(outward,0.48+0.60*reach),lateral),[0,sky,0]));
        const a=attachAngle(axis,q,dir);
        const length=lerp(0.31,0.57,detailR())*(0.83+0.20*Math.sin(Math.PI*q));
        spray(spraySeat(axis,q,a),dir,length,length*lerp(0.47,0.68,detailR()),0.36+0.27*q+0.29*fraction,
          (detailR()-0.5)*0.72,2,detailR);
      }
      const tl=lerp(0.33,0.50,R())*lerp(1,0.88,fraction);
      const d=norm(add(tangent(axis,1),[0,lerp(0.03,0.20,R()),0]));
      const terminal=spray(axis.point(1),d,tl,tl*lerp(0.44,0.65,R()),0.63+0.35*fraction,(R()-0.5)*0.5,1);
      meetTerminal(axis,terminal);
      tips.push({pos:add(terminal.pos,scale(d,terminal.length)),dir:d,kind:"primary",order:1,axisId:axis.axisId,parent:axis.parentId,
        radius:axis.baseRadius,leafy:true,sprayIndex:sprays.length-1});
    } else tips.push({pos:axis.point(1),dir:tangent(axis,1),kind:"primary",order:1,axisId:axis.axisId,parent:axis.parentId,radius:axis.baseRadius,leafy:false});
    return attachment;
  }

  const levels=[];
  let y=(0.76+0.22*R())*internode;
  while(y<height-0.72*internode) {
    levels.push(y);
    const rel=y/height;
    y+=lerp(0.59,0.80,Math.sin(Math.PI*rel))*lerp(0.79,1.22,R())*internode;
  }
  // Annual leader growth and the lateral buds it sets share the weather
  // of the same year. Two neighbouring whorls can therefore end at
  // different radii even along the well-lit side of the crown.
  const yearR=rng(Number(seed)^0x215178b1);
  let phase=R()*TAU, previousGrowth=0;
  const lowerLive=crownBase===undefined?2.04+0.34*R()+3.72*competition-crownDrop:height*crownBase;
  // Positive local X faces the local opening. Older, shaded whorls can lose
  // a limb altogether. Retained limbs just below the live crown still carry
  // some of their secondary axes; farther down the bole more have snapped.
  const crownFloor=angle=>crownBase===undefined?lowerLive+.62*internode*Math.sin(angle-favored)
    :lowerLive-height*crownAsymmetry*Math.cos(angle)+.35*internode*Math.sin(2*angle+favored);
  for(let i=0;i<levels.length;i++) {
    const base=levels[i], h=base/height;
    const growth=yearR()-.5;
    const whorlVigor=1+.44*growth-.14*previousGrowth;
    previousGrowth=growth;
    phase=wrap(phase+2.23+0.97*R());
    const count=Math.max(3,Math.round(lerp(6.65,4.9,h)+lerp(-0.9,0.9,R())));
    const row=[];
    for(let j=0;j<count;j++) {
      const angle=wrap(phase+TAU*(j+(R()-0.5)*0.47)/count);
      const worldY=base+(R()-0.5)*lerp(0.20,0.095,h)*internode;
      const t=(worldY+0.14)/trunk.length;
      const floor=crownFloor(angle);
      const live=worldY>floor && (h>0.47 || R()>0.026+(0.47-h)*0.12);
      const ageBelow=clamp((floor-worldY)/(.30*height));
      if(crownBase!==undefined && !live && R()<.17+.57*ageBelow**1.65) continue;
      const snap=crownBase===undefined?lerp(h<0.09?0.52:0.39,0.87,competition):.10+.76*ageBelow**2;
      const stub=!live&&R()<snap;
      const asymmetric=1.0+(0.085+0.12*competition)*Math.cos(angle-favored)
        +(0.06+0.035*competition)*Math.sin(2.3*i+angle)
        +(crownBase===undefined?0:crownAsymmetry*(1-h)*Math.cos(angle));
      const width=crownRadius*Math.pow(Math.max(0.014,1-h),0.92)*
        (0.91+0.09*clamp((worldY-1.6)/1.75))*asymmetric;
      let L=width*whorlVigor*lerp(0.88,1.14,R());
      if(!live) L*=stub?lerp(0.08,0.35,R())*(1-0.28*competition)
                       :crownBase===undefined?lerp(0.48,0.90,R())*(1-0.42*competition)
                       :lerp(.80,1.14,R())*(1-.18*ageBelow);
      row.push(limb(t,angle,L,h,live,stub));
    }
    if(row.length) trunk.attachmentLevels.push(row);
    // Lateral buds between the annual whorls grow shorter interior boughs.
    // Their lengths and insertion angles vary independently of the tier above.
    if(base>lowerLive+0.86 && i+1<levels.length) {
      const inner=[];
      const interY=lerp(base,levels[i+1],0.42+0.13*R());
      const branches=h>0.72 && h<0.85?2+(R()<0.36?1:0):1+(R()<(h>0.85?0.12:0.36)?1:0);
      for(let j=0;j<branches;j++) {
        const a=wrap(phase+0.54*TAU/count+(j+0.20*(R()-0.5))*TAU/branches);
        if(crownBase!==undefined && interY<crownFloor(a)) continue;
        const t=(interY+0.14+(R()-0.5)*0.065)/trunk.length;
        const L=(0.10+crownRadius*Math.pow(1-h,0.80))*lerp(0.28,0.60,R());
        inner.push(limb(t,a,L,h,true,false));
      }
      if(inner.length) trunk.attachmentLevels.push(inner);
    }
  }
  // Young apical internodes still carry their needles. Their ascending side
  // shoots grow progressively shorter towards the bud on the central leader.
  const leaderR=rng(Number(seed)^0x570b33);
  for(const interval of [1.50,0.98,0.61,0.33,0.16]) {
    const distance=interval*internode;
    const count=distance>0.90?5:distance>0.35?4:3;
    const orientation=leaderR()*TAU;
    for(let i=0;i<count;i++) {
      const a=orientation+TAU*(i+0.2*(leaderR()-0.5))/count;
      const h=height-distance+distance*.085*(leaderR()-0.5);
      const t=(h+0.14)/trunk.length;
      const width=0.50+0.45*Math.min(1,distance/1.4);
      const dir=norm([Math.cos(a)*width,lerp(0.78,1.05,leaderR()),-Math.sin(a)*width]);
      const len=Math.min(0.54,distance*lerp(0.38,0.65,leaderR()));
      spray(seat(trunk,t,a,surface(trunk,t,a)),dir,len,len*lerp(0.40,0.55,leaderR()),0.97,(leaderR()-0.5)*0.45,1,leaderR,true);
    }
  }
  if(growth>.25) makeScars(trunk,rng(Number(seed)^0xd672a4));
  // Downed stems (src/props) reuse the grown axes and build their own wood.
  if(structureOnly) return {trunk,axes,height};
  const trunkSamples=Array.from({length:65},(_,i)=>{
    const t=(0.14+height*i/64)/trunk.length;
    return {pos:trunk.point(t),radius:Array.from({length:12},(_,k)=>trunk.radius(t,k*TAU/12)).reduce((a,b)=>a+b)/12};
  });
  const inspect={treeHeight:height,trunk:trunkSamples,
    junctions:junctions.filter(x=>x.radius>=0.003 && (x.kind==="primary"||x.kind==="secondary")),
    tips:tips.filter(x=>x.radius>=0.003),groundHeight:()=>0};
  // Keep the structural station table off the normal serialization path.
  // Generate it from the very curves that the tube and collar builders used.
  Object.defineProperty(inspect,'branches',{configurable:true,get() {
    const branches=[{id:0,parent:null,order:0,points:trunkSamples}];
    for(const axis of axes.slice(1)) {
      if(axis.baseRadius<.003)continue;
      const segments=Math.max(2,Math.ceil(axis.length/.10));
      const points=Array.from({length:segments+1},(_,i)=>{
        const t=i/segments;
        return {pos:axis.point(t),radius:(axis.radius(t,0)+axis.radius(t,Math.PI*.5))*.5};
      });
      branches.push({id:axis.axisId,parent:axis.parentId,order:axis.order,points});
    }
    Object.defineProperty(inspect,'branches',{value:branches});
    return branches;
  }});
  Object.defineProperty(inspect,"rootJunctions",{value:inspectRootJunctions(base.basalRoots,growth)});
  for(const s of sprays) s.pos=insertions.get(s.pos)??s.pos;
  return {...buildWood(trunk,cones,Number(seed)),sprays,inspect,far:null};
}
