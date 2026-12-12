// Older shoot bases leave local knots. Load-bearing bark runs farther along
// one flank of the bough. Keep every live insertion and cone on undisturbed
// wood, including their sampled surface normals.
export function corkSurface(axis,lo,hi,cuts) {
  const anchors=[lo,...axis.corkAnchors.filter(t=>t>lo && t<hi),hi].sort((a,b)=>a-b);
  const patches=[];
  for(let i=1;i<anchors.length;i++) {
    const a=anchors[i-1],b=anchors[i],span=(b-a)*axis.length;
    const r=axis.radius((a+b)*.5,0);
    if(r<.004 || span<Math.max(.055,4.2*r)) continue;
    const phase=axis.fracturePhase+27*a+3*b;
    const retention=.17+Math.min(.27,r*7)+(a<.18?.14:0);
    if(.5+.5*Math.sin(phase*7.31+49.2*a)>retention) continue;
    const width=Math.min(.83*span,r*(4.4+1.6*Math.cos(phase)));
    const from=a+((span-width)*(.35+.25*Math.sin(phase)))/axis.length;
    const length=width/axis.length;
    patches.push({from,length,phase});
    for(const v of [0,.27,.50,.70,1])cuts.push(from+length*v);
  }
  if(!patches.length) return axis;
  return {...axis,radius(t,angle) {
    const shaft=axis.radius(t,angle);
    for(const p of patches) {
      const q=(t-p.from)/p.length;
      if(q<=0 || q>=1)continue;
      const a=angle-p.phase+.40*(q-.5);
      const side=.5+.5*Math.cos(a);
      const position=q-.52-.105*Math.sin(a);
      const ridge=Math.exp(-position*position/.016);
      const cleft=Math.exp(-((position-.19)**2)/.005);
      const envelope=Math.sin(Math.PI*q)**2;
      const knot=.29*ridge*side**3-.064*cleft*side**4;
      const flank=.080*side-.042*(1-side)**2+.035*Math.cos(3*a+.47);
      return shaft+Math.min(shaft,.017)*envelope*(knot+flank);
    }
    return shaft;
  }};
}

// A lateral breaks through the periderm on one side of the bough. A few
// older insertions retain the raised heel of the bud scales below that fork.
export function shootShoulders(axis,seats,lo,hi,cuts) {
  seats.sort((a,b)=>a.t-b.t);
  const nodes=[];
  for(let i=0;i<seats.length;i++) {
    const {t,angle}=seats[i],radius=axis.radius(t,angle);
    cuts.push(t);
    const left=i?seats[i-1].t:lo,right=i+1<seats.length?seats[i+1].t:hi;
    const age=.5+.5*Math.sin(16.73*t+axis.fracturePhase);
    if(age<.56 || radius<.002)continue;
    const before=Math.min((t-left)*.45,(.0032+1.15*radius)/axis.length);
    const after=Math.min((right-t)*.45,(.0012+.48*radius)/axis.length);
    if(Math.min(before,after)*axis.length<.00075)continue;
    cuts.push(t-before,t+after);
    nodes.push({t,angle,before,after,height:Math.min(.0027,.29*radius)*(.69+.31*age)});
  }
  if(!nodes.length)return axis;
  // Both the profile and the pigment follow the woody heel of this actual
  // side shoot. Young ochre scale lips persist locally within older periderm.
  function heel(t,angle,pigment=false) {
    for(const node of nodes) {
      const dt=t-node.t;
      if(dt<=-node.before || dt>=node.after)continue;
      const q=dt/(dt<0?node.before:node.after);
      const envelope=(1-q*q)**2;
      const flank=.5+.5*Math.cos(angle-node.angle+.25*q);
      const weight=envelope*(.10+.90*flank**3);
      return pigment?weight:node.height*weight;
    }
    return 0;
  }
  return {...axis,
    radius(t,angle) {
      return axis.radius(t,angle)+heel(t,angle);
    },
    color(t,angle) {
      const rgb=axis.color(t,angle),w=heel(t,angle,true);
      return w?[rgb[0]*(1+.17*w),rgb[1]*(1+.19*w),rgb[2]*(1+.04*w)]:rgb;
    }
  };
}
