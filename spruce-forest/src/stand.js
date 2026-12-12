import { rng, clamp } from './treeMath.js';
import {makeRootPaths} from './rootPaths.js';
import {treeMatrix} from './engine/math.js';

// These growth parameters produce separate open-grown, crowded, younger and
// recruit trees. All representation tiers are built from each resulting form.
export const standForms = [
  {},
  {competition:.82, crownBase:.49, crownAsymmetry:.055, crownSpread:.90, stemLean:.58},
  {competition:.14, crownBase:.157, crownAsymmetry:.123, crownSpread:1.04, stemLean:.58, growth:.62},
  {competition:0, crownDrop:2.3, stemLean:.13, growth:.255, internode:.54},
];

export function plantedTreeMatrix(tree,y) {
  // Site scale describes final tree stature. The younger source has fewer
  // annual whorls and full-sized terminal shoots in its own metre space.
  const scale=tree.scale/(standForms[tree.prototypeIndex].growth??1);
  const transform=treeMatrix(tree.x,y,tree.z,tree.yaw,scale,tree.widthX,tree.widthZ);
  transform[4]=scale*(tree.leanX??0);
  transform[6]=scale*(tree.leanZ??0);
  return transform;
}

function lattice(x,z,seed) {
  let h = seed ^ Math.imul(x,0x632be5ab) ^ Math.imul(z,0x85157af5);
  h = Math.imul(h ^ h >>> 16,0x7feb352d);
  h = Math.imul(h ^ h >>> 15,0x846ca68b);
  return (h ^ h >>> 16) >>> 0;
}

// A continuous seed-dependent patch field gives a group of new recruits a
// shared neighbourhood without lining the stems up on a lattice.
function patch(x,z,span,seed) {
  x /= span; z /= span;
  const i = Math.floor(x), j = Math.floor(z);
  let u = x-i, v = z-j;
  u = u*u*(3-2*u); v = v*v*(3-2*v);
  const row = k => (1-u)*lattice(i,k,seed)+u*lattice(i+1,k,seed);
  return ((1-v)*row(j)+v*row(j+1))/4294967296;
}

// Estimate past crown competition from the trees that actually established.
// Accumulate the first angular moment as well as total shade. A row of taller
// neighbours on one flank leaves more room than the same load on both flanks.
function shapeCrowns(trees,buckets,variants,seed,road) {
  const releasedCompanions=[];
  for(const tree of trees.slice(1)) {
    const ix=Math.floor(tree.x/8),iz=Math.floor(tree.z/8);
    let canopy=0;
    // Once a taller neighbour fills a direction, stems behind it contribute
    // less additional shade. Retain the strongest obstruction per octant.
    const weights=new Float64Array(8),xs=new Float64Array(8),zs=new Float64Array(8);
    for(let i=ix-3;i<=ix+3;i++) for(let j=iz-3;j<=iz+3;j++) {
      for(const q of buckets.get(i+','+j)??[]) {
        if(tree===q) continue;
        const x=q.x-tree.x,z=q.z-tree.z,d=Math.hypot(x,z);
        const reach=15*Math.sqrt(q.scale);
        if(d>=reach) continue;
        canopy=Math.max(canopy,q.scale*(1-.18*d/reach));
        const relativeHeight=Math.min(1.7,q.scale/tree.scale);
        const weight=(1-d/reach)*q.scale*relativeHeight**2;
        const bearing=Math.floor(8*(Math.atan2(z,x)/(2*Math.PI)+1))%8;
        if(weight>weights[bearing]) {
          weights[bearing]=weight;
          xs[bearing]=weight*x/d;
          zs[bearing]=weight*z/d;
        }
      }
    }
    let load=0,shadeX=0,shadeZ=0;
    for(let i=0;i<8;i++){load+=weights[i];shadeX+=xs[i];shadeZ+=zs[i];}
    const imbalance=Math.hypot(shadeX,shadeZ);
    const competition=load-.52*imbalance;
    const variation=lattice(Math.round(tree.x*100),Math.round(tree.z*100),seed^0x772186fd)/4294967296-.5;
    const recruit=tree.prototypeIndex===3;
    // The oldest members of a juvenile cohort lengthen their leaders when a
    // flank opens. Small shaded seedlings retain the shorter-internode form.
    if(recruit && variants===4 && tree.scale>.12) {
      const room=clamp(1-competition/6);
      releasedCompanions.push([tree,tree.scale*(1+room*(.9+.7*variation))]);
    }
    const l=Math.max(.15,imbalance);
    const lean=(.008+.040*imbalance/(.6+load))*(.8+.55*variation);
    tree.leanX=-lean*shadeX/l;
    tree.leanZ=-lean*shadeZ/l;
    if(!recruit) {
      // The short companion cohort retains its juvenile axes. Other poles
      // can recess their lower crown when overtopped, even in a small group.
      // Large residual dominants developed in a previous, more open cohort.
      // Recently established poles retain low laterals until overtopped for
      // long enough; taller intermediate stems experience the most recession.
      const dominance=clamp((tree.scale/(canopy||tree.scale)-.86)/.27);
      const young=clamp((.62-tree.scale)/.26);
      const threshold=1.67+1.45*variation+2.25*dominance+3.8*young;
      const openThreshold=.45+.32*variation+1.06*dominance;
      const form=competition>threshold?1:competition>openThreshold?2:0;
      // A released sapling keeps its age-appropriate shorter internodes and
      // full terminal needles until several longer annual leaders develop.
      const released=variants===4 && tree.scale<.42 && competition<6.0+2.0*variation;
      tree.prototypeIndex=released?3:form<variants?form:0;
      if(tree.prototypeIndex===2 && imbalance>.12*load) {
        // The low side of the edge prototype is local +X. Keep some genetic
        // variation about the opening instead of aligning adjacent whorls.
        tree.yaw=Math.atan2(shadeZ,-shadeX)+.78*variation;
      }
    }
    const closure=1-Math.exp(-.48*competition);
    const width=1.18-(tree.prototypeIndex===2?.18:.36)*closure+.20*variation;
    const c=Math.cos(tree.yaw),s=Math.sin(tree.yaw);
    const localX=c*shadeX-s*shadeZ,localZ=s*shadeX+c*shadeZ;
    // Compress the horizontal axis that faces the larger one-sided load.
    const skew=.07*(Math.abs(localZ)-Math.abs(localX))/(.25+load);
    tree.widthX=clamp(width*(1+skew),.70,1.30);
    tree.widthZ=clamp(width/(1+skew),.70,1.30);
  }
  // Commit heights only after every tree has seen the same establishment state.
  for(const [tree,height] of releasedCompanions) {
    tree.scale=height;
    if(height>.35) tree.prototypeIndex=2;
  }
  // The access cut passes through a formerly stocked stand. Its mature
  // edge trees retain their recessed lower crowns where an open-grown
  // specimen would project a low woody limb into the travelled surface.
  if(road && variants>1) for(const tree of trees.slice(1)) {
    if(tree.prototypeIndex===2 && road.sample(tree.x,tree.z).edgeDistance < 7.3*tree.scale)
      tree.prototypeIndex=1;
  }
}

// The flare generator and its terrain contact use these same local-metre
// paths. Store a short chain of discs along each root, including its buried
// end, and transform at the final competition-selected width and yaw.
export function standFootprint(seed) {
  const sources=new Map();
  function source(prototypeIndex) {
    if(sources.has(prototypeIndex)) return sources.get(prototypeIndex);
    const base=makeRootPaths(seed+Math.imul(prototypeIndex,0x68bc21eb));
    const discs=[[0,0,base.size+.32]];
    let reach=discs[0][2];
    for(const root of base.basalRoots) {
      // The axes are sampled every 4.5 cm. Bound each short group by one
      // disc, including lateral width and the bend within the group.
      for(let i=0;i<root.points.length;i+=5) {
        const points=root.points.slice(i,i+5),mid=points[points.length>>1];
        const radius=Math.max(...points.map(p=>Math.hypot(p.x-mid.x,p.z-mid.z)+1.55*p.width))+.035;
        discs.push([mid.x,mid.z,radius]);
        reach=Math.max(reach,Math.hypot(mid.x,mid.z)+radius);
      }
    }
    const result={discs,reach};sources.set(prototypeIndex,result);return result;
  }
  function visit(tree,callback) {
    const {discs}=source(tree.prototypeIndex??0);
    const c=Math.cos(tree.yaw??0),s=Math.sin(tree.yaw??0);
    const wx=(tree.widthX??1)*(tree.scale??1),wz=(tree.widthZ??1)*(tree.scale??1);
    for(const [x,z,r] of discs) if(callback(tree.x+c*x*wx+s*z*wz,tree.z-s*x*wx+c*z*wz,r*Math.max(wx,wz)))return true;
    return false;
  }
  const reach=tree=>source(tree.prototypeIndex??0).reach*(tree.scale??1)*Math.max(tree.widthX??1,tree.widthZ??1);
  return {visit,reach};
}

export function plantForest(count,seed,variants,road = null,footprints = null) {
  const hero = {x:0,z:0,scale:1,yaw:0,prototypeIndex:0,tint:[1,1,1],spacing:7.8};
  if(count===1) return [hero];
  const orientation=rng(seed^0x2cab5138),angle=orientation()*2*Math.PI;
  const cs=Math.cos(angle),sn=Math.sin(angle),phase=orientation()*2*Math.PI;
  const cell=3.05;
  // Tracts develop from older stocking centres along a sinuous site. Side
  // pockets establish later and more sparsely before joining the interior.
  function candidate(i,j) {
    const code=lattice(i,j,seed),r=rng(code);
    const x=(i+r()-.5)*cell,z=(j+r()-.5)*cell;
    const thicket=patch(x,z,15.5,seed^0x519ccf31),opening=patch(x,z,25,seed^0x239b961b);
    const cohort=patch(x,z,19,seed^0x3c126f81);
    const juvenile=r()<.08+.16*clamp((thicket-.24)*2.1);
    const size=juvenile?.23+.43*Math.pow(r(),.8):.65+.37*r()+.35*cohort;
    const crowded=clamp(.65+.62*(thicket-.5)-.55*(size-1));
    const form=juvenile?(r()<.86?2:0):(r()<crowded?1:r()<.72?0:2);
    const spacing=(.8+3.85*size)*(.83+.33*opening+.20*r());
    const shade=.8+.30*r(),warm=r()-.55+.30*Number(juvenile);
    const tint=[shade*(1+.29*warm),shade*(1+.045*warm),shade*(1-.33*warm)];
    const falloff=.73+.52*opening+.74*r();
    const establish=4*r()+(juvenile?2.5:0);
    return {x,z,spacing,scale:size,order:Infinity,falloff,establish,yaw:r()*Math.PI*2,form,tint,code,recruitment:thicket};
  }
  function stockingSites(limit) {
    const sites=[];
    for(let i=-Math.floor(limit/8.5);i<=Math.floor(limit/8.5);i++) {
      for(let j=-Math.floor(limit/13.5);j<=Math.floor(limit/13.5);j++) {
        const r=rng(lattice(i,j,seed^0x73541b3d));
        const primary=i===0&&j===0;
        const age=primary?0:Math.hypot(i*8.5,j*13.5)+3.5+3*r()+Math.abs(j)*1.5;
        if(age>limit) continue;
        const u=primary?0:40*(i+.48*(r()-.5));
        const bend=14*(Math.sin(.043*u+phase)-Math.sin(phase));
        const v=primary?0:bend+35*(j+.63*(r()-.5));
        const angle=Math.atan(.60*Math.cos(.043*u+phase))+.86*(r()-.5);
        const dir=cs*Math.cos(angle)-sn*Math.sin(angle),across=sn*Math.cos(angle)+cs*Math.sin(angle);
        sites.push({x:cs*u-sn*v,z:sn*u+cs*v,dir,across,age,spread:primary?1.26:.78+.31*r()});
      }
    }
    return sites;
  }
  const reserved=footprints && footprints.size!==0 ? footprints : null;
  const roots=reserved ? standFootprint(seed) : null, blocked=new Set();
  function grow(limit) {
    const trees=[hero],buckets=new Map([['0,0',[hero]]]),pool=new Map();
    for(const s of stockingSites(limit)) {
      // A candidate outside this ellipse cannot precede the limit. The half
      // cell margin includes the jittered position of boundary candidates.
      const reach=(limit-s.age)*s.spread*1.22/.73+cell*.5;
      for(let i=Math.ceil((s.x-reach)/cell);i<=Math.floor((s.x+reach)/cell);i++) {
        for(let j=Math.ceil((s.z-reach)/cell);j<=Math.floor((s.z+reach)/cell);j++) {
          const key=i+','+j;
          let c=pool.get(key);
          if(!c) {c=candidate(i,j);pool.set(key,c);}
          const dx=c.x-s.x,dz=c.z-s.z;
          const u=(s.dir*dx+s.across*dz)/1.22,v=(-s.across*dx+s.dir*dz)*1.13;
          c.order=Math.min(c.order,s.age+c.establish+Math.hypot(u,v)*c.falloff/s.spread);
        }
      }
    }
    const candidates=[...pool.values()].filter(c=>c.order<limit).sort((a,b)=>a.order-b.order||a.x-b.x||a.z-b.z);
    function plant(tree,form) {
      // Reserve the running way before stocking or competition is evaluated.
      // Juvenile companions also pass here. Allow for their released growth
      // and for low spruce limbs on the verge of this unpruned stand.
      if(road && road.sample(tree.x,tree.z).edgeDistance < 1.5 + 2.3*tree.scale)
        return false;
      if(reserved && (blocked.has(tree.x+','+tree.z) || reserved.intersects(tree.x,tree.z,.35*tree.scale)))return false;
      const i=Math.floor(tree.x/8),j=Math.floor(tree.z/8);
      // A low recruit can grow below its parent's crown, while mature trees
      // compete for canopy space. No two stem/flare footprints intersect.
      for(let dz=-1;dz<=1;dz++) for(let dx=-1;dx<=1;dx++) {
        const neighbors=buckets.get((i+dx)+','+(j+dz));
        if(neighbors) for(const q of neighbors) {
          const sapling=form===3||q.prototypeIndex===3;
          const distance=sapling?.27*(tree.spacing+q.spacing):.5*(tree.spacing+q.spacing);
          const x=q.x-tree.x,z=q.z-tree.z,d2=x*x+z*z;
          if(d2<distance*distance) return false;
        }
      }
      // Small requests and later extensions reveal prototypes in the same order.
      tree.prototypeIndex=form%Math.min(variants,trees.length+1);
      const key=i+','+j;
      if(!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(tree);trees.push(tree);return true;
    }
    for(const c of candidates) {
      if(!plant(c,c.form)) continue;
      // Associates form loose groups near surviving canopy stems. Their
      // coordinates and number are independent of the requested stand count.
      const r=rng(c.code^0x3ab75299);
      if(trees.length>=3 && trees.length<count && c.scale>.58 && r()<.14+.32*c.recruitment) {
        const countHere=r()<.40?2:1,azimuth=r()*Math.PI*2;
        for(let k=0;k<countHere && trees.length<count;k++) {
          const a=azimuth+k*(.45+1.4*r()),offset=1.75+2.7*r();
          // Establishment spacing is shared by the cohort. Its first recruit
          // gains the opening first, while later lateral recruits stay shorter.
          const vigor=Math.pow(r(),.86),established=.039+.112*vigor;
          const size=k===0?.130+.127*vigor:.050+.112*vigor;
          const tint=.83+.24*r();
          plant({x:c.x+offset*Math.cos(a),z:c.z+offset*Math.sin(a),scale:size,
            spacing:.65+2.4*established,yaw:r()*Math.PI*2,tint:[tint*1.07,tint,tint*.93]},3);
        }
      }
      if(trees.length===count) {
        shapeCrowns(trees,buckets,variants,seed,road);
        return trees;
      }
    }
    return trees;
  }
  // The domain contains every possible site up to this establishment cost.
  // A larger request keeps stem positions and establishment order. Juvenile
  // release and mature crown shape respond to the final set of neighbours.
  for(let limit=9+2.6*Math.cbrt(count);;limit*=1.6) {
    const trees=grow(limit);
    if(trees.length===count) {
      if(!reserved) return trees;
      // Competition can rotate a crown or release a sapling after planting.
      // Test its final basal wood, then refill only when a site fails.
      let retry=false;
      for(const tree of trees.slice(1)) {
        if(reserved.intersects(tree.x,tree.z,roots.reach(tree)) &&
           roots.visit(tree,(x,z,r)=>reserved.intersects(x,z,r))) {
          blocked.add(tree.x+','+tree.z);retry=true;
        }
      }
      if(!retry)return trees;
      limit/=1.6;
    }
  }
}

// A game object can move without invalidating the forest buffers. A full
// scene invalidation also catches in-place changes to a tree component.
export function trackStand(trees) {
  const revisions={instances:0,lighting:0};
  for(const tree of trees) {
    const matrix=new Float32Array(tree.node.world),tint=[...tree.tint];
    let prototype=tree.prototypeIndex,yaw=tree.yaw;
    tree.node.onPropagate(()=>{
      const m=tree.node.world;
      let geometry=prototype!==tree.prototypeIndex;
      for(let k=0;k<16&&!geometry;k++) geometry=matrix[k]!==m[k];
      if(geometry) {matrix.set(m);prototype=tree.prototypeIndex;revisions.lighting++;}
      if(geometry||yaw!==tree.yaw||tint[0]!==tree.tint[0]||tint[1]!==tree.tint[1]||tint[2]!==tree.tint[2]) {
        revisions.instances++;yaw=tree.yaw;
        for(let k=0;k<3;k++) tint[k]=tree.tint[k];
      }
    });
  }
  return revisions;
}
