// Procedural summer Salix aurita and Vaccinium myrtillus. All tiers sample the
// same rooted, metre-space skeleton. No photographic geometry or alpha cards.
import {TAU,add,sub,dot,cross,scale,norm,mix,clamp,rng} from '../treeMath.js';
import {PropMesh,tube} from '../props/propMesh.js';

const up = [0,1,0];
const gold = 2.39996323;
const heading = (a,pitch) => [Math.cos(a)*Math.cos(pitch), Math.sin(pitch), Math.sin(a)*Math.cos(pitch)];
const plus = (p,v,d) => [p[0]+v[0]*d,p[1]+v[1]*d,p[2]+v[2]*d];

function growth(species,seed,form) {
  const rand = rng(seed);
  const willow = species==='willow';
  const dense=form==='dense';
  const range = (a,b) => a+(b-a)*rand();
  const stems=[], leaves=[], berries=[], forks=[];
  const phase=TAU*rand(), spread=range(.78,1.15), vigour=range(.92,1.1);
  // A persistent bend and small deviations at the nodes keep successive
  // internodes on a common axis. Sampling on those very segments seats forks.
  function stem(start,az,pitch,length,base,tip,n,order) {
    const points=[start],radii=[base];
    const bend=dense?range(-1.05,1.05):range(-.62,.62);
    const straighten=dense?range(-.18,.27):range(-.10,.38), wav=range(0,TAU);
    const old=dense&&order===0, elbow=old?.51:order===1?.26:.12;
    const run=old?range(.09,.27):0;
    for(let i=1;i<=n;i++) {
      const t=(i-.5)/n;
      let a,h;
      if(dense) {
        a=az+bend*t+(old?.54:.24)*Math.sin(wav+5.8*t)+range(-.12,.12);
        // Old wood leans out, straightens toward sky, then bows under its shoots.
        const knee=old?Math.tanh((t-run)*7):Math.sin(4.2*t+wav);
        const inclination=pitch+straighten*t+elbow*knee+.16*Math.sin(5.6*t+wav)-.22*t*t+range(-.10,.10);
        h=old&&points[i-1][1]<0?Math.max(willow?.44:.81,inclination):inclination;
      } else {
        // Slender canes extend through successive internodes with less sag.
        a=az+bend*t+.16*Math.sin(wav+5*t)+range(-.13,.13);
        h=pitch+straighten*t+.17*Math.sin(5.2*t+wav)+range(-.09,.09);
      }
      points.push(plus(points[i-1],heading(a,h),length/n));
      const growthRadius=tip+(base-tip)*(1-i/n)**.78;
      radii.push(growthRadius*(old?1+.39*Math.exp(-i*.86)+.08*Math.sin(7*t+wav):1));
    }
    const color=willow ? (order===0 ? [.100,.087,.067] : order===1 ? [.136,.093,.056] : [.142,.085,.044]) :
      order===0 ? [.089,.104,.037] : [.087,.201,.032];
    const axis={points,radii,order,length,az,pitch,color:scale(color,range(.82,1.21)),green:!willow&&order>0};
    stems.push(axis);
    return axis;
  }
  function station(axis,t) {
    const n=axis.points.length-1, at=clamp(t)*n, i=Math.min(n-1,Math.floor(at));
    return mix(axis.points[i],axis.points[i+1],at-i);
  }
  function branch(axis,t,az,pitch,length,radius,n,order) {
    if(axis.order===0) {
      // The first aboveground node is the beginning of the branching run.
      const k=axis.points.findIndex(p=>p[1]>.010);
      if(k>0) {
        const a=axis.points[k-1],b=axis.points[k];
        const clearance=(k-1+(.010-a[1])/(b[1]-a[1]))/(axis.points.length-1);
        t=Math.max(t,clearance+.02*t);
      }
    }
    const p=station(axis,t);
    if(order===1) forks.push(p);
    const at=t*(axis.radii.length-1), i=Math.min(axis.radii.length-2,Math.floor(at));
    const parentRadius=axis.radii[i]+(axis.radii[i+1]-axis.radii[i])*(at-i);
    // Stay inside the parent's polygonal apothem at the insertion. The
    // bilberry's cross section has four corners and less clearance.
    const heel=Math.min(radius,parentRadius*(willow?.77:.57));
    return stem(p,az,pitch,length,heel,Math.max(willow?.00052:.00039,heel*.11),n,order);
  }
  function leafRun(axis,count,start=.1) {
    const turn=TAU*rand(), palette=range(.69,1.15), facing=range(-.33,.26);
    // Seasonal shoot leaves start at successive axils. Juvenile leaves near
    // the terminal bud get smaller, lighter, more upright, and more folded.
    for(let k=0;k<count;k++) {
      const t=start+(1-start)*(k+range(.08,.84))/count;
      const young=clamp((t-.70)/.32);
      const shootDir=norm(sub(station(axis,Math.min(1,t+.02)),station(axis,t-.02)));
      const az=axis.az+turn+k*(willow?gold:Math.PI-.30)+range(-.32,.32);
      const radial=heading(az,range(-.32,.55)+facing+.44*young);
      const f=norm(add(scale(radial,.84),scale(shootDir,.36)));
      const flatWidth=norm(cross(f,up)), flatNormal=cross(flatWidth,f), roll=range(-.74,.74);
      const w=add(scale(flatWidth,Math.cos(roll)),scale(flatNormal,Math.sin(roll)));
      const span=willow?(dense?range(.043,.074):range(.039,.071)):(dense?range(.015,.031):range(.013,.029));
      const length=span*(1-(dense?.36:.38)*young);
      const pigment=palette*range(.87,1.12);
      const color=willow ? [.047+.045*young,.125+.056*young,.026+.012*young] :
        [.064+.05*young,.159+.047*young,.027+.01*young];
      leaves.push({p:station(axis,t),f,w,n:norm(cross(w,f)),length,
        half:length*(willow?(dense?range(.226,.353):range(.211,.318)):(dense?range(.242,.335):range(.228,.34))),
        fold:range(.17,.57)+young*.22,curl:range(-.33,.25),twist:range(-.97,.97),
        wave:range(0,TAU),color:scale(color,pigment),phase:rand(),stipule:false});
      // Mature willow shoots retain paired auricles at vigorous nodes.
      if(willow&&k%3===0&&rand()<.43&&young<.3) {
        const leaf=leaves.at(-1), turn=range(.76,1.18);
        for(const sign of [-1,1]) {
          const g=norm(add(scale(f,Math.cos(turn)),scale(w,sign*Math.sin(turn))));
          const side=norm(cross(g,leaf.n));
          leaves.push({...leaf,f:g,w:side,n:norm(cross(side,g)),length:length*range(.16,.27),
            half:length*range(.055,.078),stipule:true});
        }
      }
      // Fruit hangs singly from a leaf axil on a short, flexed pedicel.
      if(!willow&&axis.order===2&&k===1&&rand()<.27) {
        const node=station(axis,t), elbow=plus(node,f,.0052);
        const r=range(.0031,.0049), p=[elbow[0],elbow[1]-.010-r*.4,elbow[2]];
        berries.push({p,r,node,elbow,phase:rand()});
      }
    }
  }

  if(willow) {
    const leaders=5+Math.floor(rand()*4), oldStems=[];
    for(let i=0;i<leaders;i++) {
      const angleJitter=dense?.86:.53, az=phase+i*gold+range(-angleJitter,angleJitter);
      let age,primary,length;
      if(dense) {
        // Old stool, bowed outside stems and smaller basal renewals. Two
        // leaders can share the same short basal run before they fork.
        const old=i<2, sucker=!old&&i%3===2;
        age=old?range(.89,1.15):sucker?range(.48,.71):range(.69,.94);
        const start=[Math.cos(az)*range(.011,.082),-.085,Math.sin(az)*range(.009,.058)];
        length=vigour*age*range(1.13,1.52);
        const pitch=(sucker?range(.71,1.19):range(.44,.86))/spread;
        if(!old&&!sucker&&i%2===1) {
          const parent=oldStems[i%oldStems.length];
          primary=branch(parent,range(.12,.25),az,pitch,length,age*.024,8,1);
        } else {
          primary=stem(start,az,pitch,length,age*(old?.035:.017)*range(.82,1.22),.0025,9,0);
          if(old)oldStems.push(primary);
        }
      } else {
        age=i<3?range(.86,1.14):range(.53,1.04);
        const start=[Math.cos(az)*range(.008,.066),-.065,Math.sin(az)*range(.008,.066)];
        length=vigour*age*range(1.15,1.66);
        primary=stem(start,az,range(.65,1.05)/spread,length,.019*age*range(.8,1.35),.0025,8,0);
      }
      const n=5+Math.floor(rand()*3);
      for(let j=0;j<n;j++) {
        const t=dense?.14+.84*((j+range(.08,.88))/n)**1.11:.14+.83*(j+range(.05,.86))/n;
        const yaw=az+((j%2)?1:-1)*(dense?range(.42,1.71):range(.48,1.74));
        const length2=length*(dense?range(.28,.64)*(1-.43*t):range(.27,.58)*(1-.32*t));
        const layer=dense?(j===0?range(.18,.50):range(.04,.83)):range(.24,.94);
        const radius=age*(dense?range(.005,.010)*(1-.44*t):range(.0046,.0092)*(1-.45*t));
        const second=branch(primary,t,yaw,layer,length2,radius,5,1);
        leafRun(second,dense?4:3,dense?.72:.78);
        const laterals=4+Math.floor(rand()*(dense?4:5));
        for(let l=0;l<laterals;l++) {
          const u=dense?.04+.93*(l+range(.06,.85))/laterals:.13+.87*(l+range(.07,.87))/laterals;
          const shootAz=yaw+((l%2)?1:-1)*(dense?range(.48,1.72):range(.5,1.68));
          const shade=dense&&(j<2||u<.36);
          const shootLen=dense?(shade?range(.048,.116):range(.082,.237))*(.84+.55*length2):
            range(.082,.239)*(.80+.50*length2);
          const shootPitch=dense?(shade?range(-.08,.82):range(-.19,1.09)):range(-.23,1.11);
          const shoot=branch(second,u,shootAz,shootPitch,shootLen,range(.00125,.0029),3,2);
          if(rand()>(dense?.043:.075))
            leafRun(shoot,(dense?6:5)+Math.floor(rand()*(dense?5:6)),dense?.03:.10);
        }
      }
      leafRun(primary,dense?6:5,dense?.83:.88);
    }
  } else {
    // Uneven rhizome runs, with clusters of older stems and young ramets
    // between them, give an actual low colony instead of a miniaturized tree.
    const groups=3+Math.floor(rand()*3), drift=range(-.9,.9);
    for(let g=0;g<groups;g++) {
      const a=phase+gold*g+range(-.43,.43), d=g?range(.10,.29):0;
      const x=Math.cos(a)*d, z=Math.sin(a)*d*.73;
      const count=3+Math.floor(rand()*4), maturity=range(.73,1.15);
      for(let i=0;i<count;i++) {
        const az=a+i*gold+drift+range(-.51,.51), base=range(.012,.065);
        const start=[x+base*Math.cos(az),-.061,z+base*Math.sin(az)];
        const length=(dense?range(.17,.35):range(.19,.39))*maturity*vigour;
        const ramet=stem(start,az,dense?range(.69,1.04):range(.87,1.32),length,
          dense?.0034*range(.76,1.23):.0035*range(.74,1.20),.00084,dense?6:4,0);
        const n=2+Math.floor(rand()*3);
        for(let j=0;j<n;j++) {
          const t=(dense?.32:.39)+(dense?.63:.56)*(j+range(.05,.86))/n, yaw=az+range(-1.6,1.6);
          const secondary=branch(ramet,t,yaw,dense?range(.09,.82):range(.28,1.13),
            (dense?range(.055,.122):range(.068,.162))*maturity,.0015,3,1);
          leafRun(secondary,(dense?6:5)+Math.floor(rand()*4),dense?.07:.15);
          if(rand()<.80) {
            const twig=branch(secondary,range(.32,.68),yaw+range(.67,1.97)*(j%2?1:-1),
              dense?range(-.10,.89):range(.17,1.05),dense?range(.036,.077):range(.044,.094),.00085,2,2);
            leafRun(twig,3+Math.floor(rand()*4));
          }
        }
        leafRun(ramet,dense?5:4,dense?.62:.72);
      }
    }
  }
  if(dense&&willow) {
    // Older scaffold wood carries short, suppressed growth as well as long
    // outward shoots. Add fans within the original shell after generating it
    // so the genotype's dominant stems keep their measured arrangement.
    const skeletal=stems.filter(s=>s.order<2&&s.length>.245);
    for(const axis of skeletal) {
      if(rand()<(axis.order===0?.12:.49))continue;
      const t=range(.25,.68), bearing=axis.az+(rand()<.5?-1:1)*range(.84,2.58);
      const old=branch(axis,t,bearing,range(.12,.95),range(.055,.135),range(.0017,.0034),3,2);
      const buds=1+Math.floor(rand()*2);
      for(let j=0;j<buds;j++) {
        const a=bearing+(j===0?-1:1)*range(.57,1.76);
        const spur=branch(old,range(.38,.86),a,range(.26,1.34),range(.023,.061),.00105,2,3);
        if(rand()<.77)leafRun(spur,3+Math.floor(rand()*3),.12);
      }
      if(rand()<.60)leafRun(old,3,.54);
    }
  }
  return {willow,stems,leaves,berries,forks};
}

function emitWood(mesh,axis,tier,willow) {
  const {points,radii,order,color,green}=axis;
  if(tier===2&&order>1) return;
  const stride=tier===2?2:1, path=[], widths=[];
  for(let i=0;i<points.length;i++) if(i%stride===0||i===points.length-1||(order===0&&i<3)) {
    path.push(points[i]); widths.push(radii[i]);
  }
  // Old basal willow bark is gently fluted. Green bilberry axes have sharp
  // ridges along the internode. Their angular cross section catches side light.
  const sides=green?4:Math.max(3,(willow?10:6)-2*order-2*tier);
  const tint=(j,angle)=>{
    const t=j/(path.length-1), rib=.96+.04*Math.cos(angle*3+t);
    return {uv:[angle/TAU,t],color:scale(color,rib*(.93+.13*t)),mat:green?1:0};
  };
  const first=mesh.count;
  tube(mesh,path,widths,sides,tint,{shape:(j,a)=>1+.054*Math.sin(3*a+j*.24)});
  const tip=path.at(-1), tangent=norm(sub(tip,path.at(-2)));
  const mat=green?1:0,end=mesh.vertex(plus(tip,tangent,widths.at(-1)*.92),tangent,[.5,1],color,mat);
  const rim=end-sides-1;
  for(let k=0;k<sides;k++)mesh.tri(rim+k,rim+k+1,end);
  const base=mesh.vertex(path[0],norm(sub(path[0],path[1])),[.5,.001],color,mat);
  for(let k=0;k<sides;k++)mesh.tri(base,first+k+1,first+k);
}

function blade(mesh,leaf,willow,tier) {
  const {p,f,w,n,curl,fold,twist,wave}=leaf;
  const size=tier===2?1.52:1, L=leaf.length*size, W=leaf.half*size;
  const mat=willow?2:3;
  const color=leaf.color;
  const rows=tier===0?[0,.09,.24,.37,.49,.61,.75,.90,1]:tier===1?[0,.36,.67,1]:[0,.54,1];
  function evaluate(t,s) {
    // Petiole leads into an obovate, puckered lamina on willow, with a
    // flared distal half and a sideways recurved apex. Bilberry tapers sooner.
    const u=clamp((t-.103)/.897);
    const outline=u===0||u===1?0:Math.pow(Math.sin(Math.PI*u),willow?.65:.84)*(willow?.67+.62*u:1.04-.10*u);
    const edgePhase=u*(willow?39.0:29.0)+wave+s*.87;
    const margin=Math.sin(edgePhase);
    const lobes=willow?.017:.052;
    const asymmetry=willow?.084:.055;
    const width=W*(.016*(1-u)+outline)*(1+Math.abs(s)*(lobes*margin+asymmetry*s*Math.sin(wave+4*u)));
    const bend=curl*t*t+.073*Math.sin(Math.PI*t);
    const turn=twist*t*t, lateral=L*(willow?.117:.056)*twist*t*t*t;
    const corrug=(willow?.030:.052)*Math.sin(27*u+wave+.88*s);
    const z=s*width;
    const y=L*bend+z*Math.sin(turn)-Math.abs(z)*(fold+corrug);
    const tooth=width*Math.abs(s)*(willow?.026:.11)*(margin-.1);
    return plus(plus(plus(p,f,L*t+tooth),w,lateral+z*Math.cos(turn)),n,y);
  }
  function pair(t,s,tapered) {
    const pos=evaluate(t,s);
    const turn=twist*t*t;
    const dy=curl*2*t+.073*Math.PI*Math.cos(t*Math.PI);
    const puckering=(willow?.038:.044)*Math.sin(27*t+wave+.88*s);
    const normal=norm(plus(plus(n,f,-dy+Math.abs(s)*puckering),w,-Math.sin(turn)+s*(fold+puckering)));
    const pigment=t<.11?1.05:.95+.055*Math.sin(wave+t*3+s*.8);
    const albedo=scale(color,pigment);
    const uv=[.5+.5*s,t];
    const top=mesh.vertex(pos,normal,uv,albedo,mat);
    if(tier!==0)return [top,null];
    // Taper continuously to the margin. Upper and lower surface vertices
    // share positions on that contour but carry their own material normals.
    const thickness=(willow?.00025:.00015)*(tapered?(1-Math.abs(s))*Math.sin(Math.PI*t)**.52:1);
    const underside=thickness>0&&(!tapered||t<1)?plus(pos,n,-thickness):pos;
    return [top,mesh.vertex(underside,scale(normal,-1),uv,albedo,mat+3)];
  }
  if(willow&&tier===0&&!leaf.stipule) {
    // Sample the contour more often than the midrib. Marching the three
    // monotone strips avoids long straight silhouette chords, including in
    // grazing views, without duplicating whole transverse rows.
    const toe={t:0,ids:pair(0,0,true)}, apex={t:1,ids:pair(1,0,true)};
    const mid=[toe,...[.09,.13,.23,.40,.61,.77,.91].map(t=>({t,ids:pair(t,0,true)})),apex];
    function margin(s) {
      const strip=[toe,{t:.086,ids:pair(.086,s,true)}];
      const steps=17+Math.floor(leaf.phase*3);
      for(let j=0;j<steps;j++) {
        const u=(j+.45)/steps;
        // Tighter spacing along the changing curvature of base and apex.
        const be=(1-Math.cos(Math.PI*u))*.5;
        const t=.102+.890*(.46*u+.54*be)+.0045*Math.sin(3*j+wave+s);
        strip.push({t,ids:pair(t,s,true)});
      }
      return [...strip,apex];
    }
    function strip(left,right) {
      let i=0,j=0;
      while(i+1<left.length||j+1<right.length) {
        const a=left[i],b=right[j];
        const li=left[i+1],rj=right[j+1];
        let takeLeft=li&&(!rj||(li.t+a.t)<(rj.t+b.t));
        // A cap triangle needs a midrib sample between the two edge
        // samples. Otherwise its two tissue surfaces share all three points.
        if(a===toe&&b!==toe)takeLeft=true;
        if(b===toe&&a!==toe)takeLeft=false;
        if(li===apex&&rj&&rj!==apex)takeLeft=false;
        if(rj===apex&&li&&li!==apex)takeLeft=true;
        const c=takeLeft?left[++i]:right[++j];
        if(a!==b&&a!==c&&b!==c)join(a.ids,b.ids,c.ids);
      }
    }
    strip(margin(-1),mid);
    strip(mid,margin(1));
    return;
  }
  const rings=[];
  for(const t of rows) {
    const row=(t===0||t===1?[0]:[-1,0,1]).map(s=>pair(t,s,false));
    rings.push(row);
  }

  function join(a,b,c) {
    // Width axis cross longitudinal axis points out of the adaxial surface.
    mesh.tri(a[0],b[0],c[0]);
    if(tier===0) mesh.tri(a[1],c[1],b[1]);
  }
  function edge(a,b) {
    mesh.tri(a[0],b[0],a[1]);mesh.tri(b[0],b[1],a[1]);
  }
  for(let j=1;j<rings.length;j++) {
    const a=rings[j-1], b=rings[j];
    if(a.length===1) {join(a[0],b[1],b[0]);join(a[0],b[2],b[1]);}
    else if(b.length===1) {join(a[0],a[1],b[0]);join(a[1],a[2],b[0]);}
    else for(let k=0;k<2;k++) {join(a[k],a[k+1],b[k]);join(a[k+1],b[k+1],b[k]);}
    if(tier===0) {edge(a[0],b[0]);edge(b.at(-1),a.at(-1));}
  }
}

function fruit(mesh,berry,tier) {
  const {p,r,node,elbow,phase}=berry;
  const pedicel=[node,elbow,plus(p,up,r*.68)];
  tube(mesh,pedicel,[.00045,.00042,.00043],3,()=>({uv:[.5,.5],color:[.115,.144,.038],mat:1}));
  // A squat fruit with a shallow apical calyx facing down; blue epicuticular
  // bloom thins towards its dark ring. The lip is part of the berry geometry.
  const rings=[], sides=tier?6:9;
  for(const [h,rad,pigment] of [[.91,.1,.76],[.71,.69,.92],[.21,1,1],[-.44,.90,.91],[-.78,.5,.75],[-.89,.32,.49],[-.76,.08,.56]]) {
    const ring=[];
    for(let k=0;k<sides;k++) {
      const a=TAU*k/sides+phase;
      const lobe=h<-.75?Math.sin(5*a+phase)*.063:0;
      const q=add(p,[r*(rad+lobe*.52)*Math.cos(a),r*(h-lobe),r*(rad+lobe*.52)*Math.sin(a)]);
      const n=norm([rad*Math.cos(a),h,rad*Math.sin(a)]);
      ring.push(mesh.vertex(q,n,[k/sides,(1+h)*.5],scale([.036,.050,.083],pigment),4));
    }
    if(rings.length) {
      const prev=rings.at(-1);
      for(let k=0;k<sides;k++) {const j=(k+1)%sides;mesh.tri(prev[k],prev[j],ring[k]);mesh.tri(prev[j],ring[j],ring[k]);}
    }
    rings.push(ring);
  }
  for(const ring of [rings[0].toReversed(),rings.at(-1)]) for(let k=1;k+1<sides;k++) {
    mesh.tri(ring[0],ring[k],ring[k+1]);
  }
}

function makeTier(plant,tier) {
  const mesh=new PropMesh();
  for(const axis of plant.stems) emitWood(mesh,axis,tier,plant.willow);
  for(const leaf of plant.leaves) {
    if((tier>0&&leaf.stipule)||(tier===2&&leaf.phase>.40))continue;
    blade(mesh,leaf,plant.willow,tier);
  }
  if(tier<2) for(const berry of plant.berries) fruit(mesh,berry,tier);
  return mesh.finish('Shrub tier '+tier);
}

export function makeBushModel(species,seed,form='dense') {
  if(species!=='willow'&&species!=='bilberry') throw new RangeError('Unknown shrub species '+species);
  const plant=growth(species,seed,form);
  const near=makeTier(plant,0),mid=makeTier(plant,1),far=makeTier(plant,2);
  let radius=0,height=0;
  for(const mesh of [near,mid,far]) for(let i=0;i<mesh.vertices.length;i+=12) {
    const v=mesh.vertices;
    radius=Math.max(radius,Math.hypot(v[i],v[i+2]));height=Math.max(height,v[i+1]);
  }
  const fork=plant.forks.reduce((a,b)=>Math.abs(a[1]-height*.46)<Math.abs(b[1]-height*.46)?a:b);
  // Pick a real upper-surface midrib vertex on the outermost full-size
  // blade. Its tip follows in the same authored mesh, after the last row.
  let leafAnchor,tipAnchor,exposedZ=-Infinity;
  const v=near.vertices,leafMaterial=plant.willow?2:3;
  let midrib,apex;
  function candidate() {
    if(!midrib||!apex||midrib[2]<=exposedZ)return;
    if(Math.hypot(...sub(apex,midrib))<(plant.willow?.008:.003))return;
    exposedZ=midrib[2];leafAnchor=midrib;tipAnchor=apex;
  }
  for(let i=0;i<v.length;i+=12) {
    if(v[i+11]!==leafMaterial||v[i+6]!==.5)continue;
    if(v[i+7]===0) {candidate();midrib=apex=null;}
    if(Math.abs(v[i+7]-.61)<1e-5)midrib=[v[i],v[i+1],v[i+2]];
    if(v[i+7]===1)apex=[v[i],v[i+1],v[i+2]];
  }
  candidate();
  const rootPaths=plant.stems.filter(axis=>axis.order===0).map(axis=>axis.points);
  const roots=rootPaths.map(points=>{
    const first=points.findIndex(p=>p[1]>=0);
    const lo=points[first-1], hi=points[first];
    return mix(lo,hi,-lo[1]/(hi[1]-lo[1]));
  });
  return {near,mid,far,height,radius,roots,rootPaths,
    anchors:{fork,leaf:leafAnchor,tip:tipAnchor},
    counts:{stems:plant.stems.length,leaves:plant.leaves.length,berries:plant.berries.length}};
}
