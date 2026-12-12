// World metres. The edge distance is negative on the 3 m running surface.
// Small-scale wear varies along the direction of travel independently in
// each track, while vehicles share a gauge and the underlying road grade.
const smooth = (a,b,x) => {
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
};
export function roadHash(i,seed) {
  let n=Math.imul(i,0x632be5ab)^seed;
  n=Math.imul(n^(n>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
function stretch(z,metres,seed) {
  const v=z/metres,i=Math.floor(v),t=smooth(0,1,v-i);
  return (1-t)*roadHash(i,seed)+t*roadHash(i+1,seed);
}
// A chart-independent cross section for authored routes. The graph supplies
// travelled distance along its edge and signed distance across it, in metres.
function gradedProfile(seed,station,metresAcross,runningWidth) {
  const edgeDistance=Math.abs(metresAcross)-runningWidth*.5;
  if(edgeDistance>1) return {lateral:metresAcross,edgeDistance,bed:0,wear:0,mineral:0,grassDensity:1,heightOffset:0};
  let lateral=runningWidth===3 ? metresAcross : metresAcross*3/runningWidth;
  // Wider routes still shed fines into a metre-scale shoulder. Continue
  // the normalised interior slope at the edge, then taper back to metres
  // before the corridor query reaches undisturbed ground.
  if(runningWidth>3 && edgeDistance>0) {
    const t=smooth(0,.7,edgeDistance);
    lateral=Math.sign(metresAcross)*(1.5+edgeDistance*((1-t)*3/runningWidth+t));
  }
  const a=Math.abs(lateral);
  const side=seed^(lateral<0?0x208787:0x938213);
  const sweep=stretch(station,8.4,seed+291)-.5;
  const gauge=.80+.12*(stretch(station,11.2,seed+37)-.5);
  const fromWheel=Math.abs(lateral-(lateral<0?-gauge:gauge)-.25*sweep);
  const traffic=stretch(station,6.6,side+45);
  const grit=stretch(station,1.35,side+612);
  const width=.24+.17*traffic+.10*grit;
  const wear=1-smooth(.09,width+.18,fromWheel);
  // Passing vehicles drift laterally on bends. Islands between the
  // tracks persist in metre-long patches, narrow to one side and disappear
  // where wheels overlap older traffic and the compacted centre is bare.
  const centralUse=stretch(station,5.3,seed+157);
  const fringe=stretch(station+1.9*lateral,1.55,seed+831);
  const island=smooth(.41,.70,.65*centralUse+.35*fringe);
  const innerWidth=.13+.33*centralUse;
  const centre=1-smooth(innerWidth*.36,innerWidth+.14,
    Math.abs(lateral-.25*sweep-.21*(stretch(station,3.8,seed+339)-.5)));
  const shoulder=1.46+.47*(stretch(station,2.4,side)-.5)+.22*(grit-.5);
  const bed=1-smooth(shoulder-.19,shoulder+.46+.25*traffic,a);
  const disturbed=1-smooth(.61,1.46,a);
  const core=.81+.19*wear+.15*(1-wear)*disturbed;
  const mineral=bed*(core-centre*(.035+.85*island))+
    .11*bed*(1-bed)*(grit-.5);
  const grassDensity=1-bed+bed*(1-wear)**3*(.035+centre*(.025+.79*island));
  // A convex course sheds water to two feathered shoulders. Wheels cut
  // through the crown in two broad shallow depressions; banks taper out.
  const crown=.041*(1-smooth(0,1.82,a));
  const heightOffset=bed*(crown-.013-(.029+.021*traffic)*wear);
  return {lateral:metresAcross,edgeDistance,bed,wear,mineral,grassDensity,heightOffset};
}

// Low-frequency wheel loading is a property of the soil. All ways meeting at
// a junction sample the same ground, even with opposite travel directions.
function patch(x,z,seed) {
  const i=Math.floor(x), j=Math.floor(z);
  const a=smooth(0,1,x-i), b=smooth(0,1,z-j);
  const row=seed+Math.imul(j,131071);
  const lo=roadHash(i,row)*(1-a)+roadHash(i+1,row)*a;
  const hi=roadHash(i,row+131071)*(1-a)+roadHash(i+1,row+131071)*a;
  return lo+(hi-lo)*b;
}
export function soilSoftness(x,z,seed) {
  return smooth(.23,.76,.68*patch(x*.116+.36,z*.116+.64,seed+207)+
    .32*patch(x*.31-.27,z*.31+.63,seed+571));
}
export function axlePosition(seed,x,z,tx,tz,width) {
  const span=Math.min(width/3,1);
  // Project world-space wander onto the lateral to keep reversed arms and
  // both ends of a junction connector on the same pair of wheel lines.
  const drift=span*((patch(x*.21,z*.21,seed+77)-.5)*.49*tz-
    (patch(x*.19,z*.19,seed+996)-.5)*.49*tx);
  return {x:x+tz*drift,z:z-tx*drift,gauge:span*(.837+.074*(patch(x*.16,z*.16,seed+918)-.5))};
}

// The central turf is broken by broad lengths of exposed organic soil.
// The bank drains to a broad feathered shoulder outside the graded bed.
export function roadBed(seed,station,lateral,width) {
  const half=width*.5, edgeDistance=Math.abs(lateral)-half;
  if(edgeDistance>=1) return {lateral,edgeDistance,bed:0,support:0,wear:0,mineral:0,grassDensity:1,heightOffset:0};
  const side=smooth(-.32,.32,lateral), scale=Math.min(1,width/3);
  const margin=(stretch(station+lateral*.47,2.1,seed+130)-.5)*.37+
    (stretch(station,.81,seed+174)-.5)*.12;
  const bed=1-smooth(-.27,.53,edgeDistance-margin);
  const support=1-smooth(.25,.97,edgeDistance);
  const clumps=stretch(station+lateral*.44,2.4,seed+378);
  const breaks=stretch(station,6.1,seed+82);
  const island=(.38+.61*smooth(.28,.65,.6*clumps+.4*breaks))*
    (1-smooth(.15,.43+.19*clumps,Math.abs(lateral/scale-.24*(clumps-.5))));
  const scuff=smooth(.12,.66,Math.abs(lateral/scale));
  const crossfall=(stretch(station,13.7,seed+31)-.5)*.068;
  const crown=.025*(1-smooth(0,half,Math.abs(lateral)));
  const channel=smooth(-.28,.25,edgeDistance)*(1-smooth(.27,.80,edgeDistance));
  const h=bed*(-.025-.010*scuff+crown+crossfall*(2*side-1))+
    island*bed*(.009+.044*clumps)-channel*(.018+.016*(1-side));
  return {lateral,edgeDistance,bed,support,wear:0,compaction:0,damp:0,
    mineral:bed*(.49+.15*clumps)*(1-.84*island),
    grassDensity:1-bed+bed*(.042+.90*island),heightOffset:h};
}

// Compose the cuts as a union: a crossing wheel cuts through an older spoil
// ridge, while two coincident ways never excavate the same volume twice.
export function wheelSection(seed,x,z,t) {
  const scale=Math.min(1,t.width/3);
  const d=Math.abs(t.wheelOffset)/scale;
  if(d>1.25 || t.strength<=0) return null;
  const rough=patch(x*1.72,z*1.72,seed+496);
  const clod=patch(x*4.8,z*4.8,seed+799);
  const load=t.softness;
  // A previously cut wall may slump into the hollow or spill towards the
  // verge. Correlated decimetre clods interrupt the crest across the lane.
  const slip=patch(x*1.03+.63,z*1.03-.38,seed+391);
  const deposits=smooth(.25,.78,.62*slip+.38*rough);
  const outer=Math.sign(t.lateral)*t.wheelOffset>0;
  const floor=.105+.105*load+.068*rough;
  const wall=floor+.14+.12*load+.19*slip;
  const bowl=1-smooth(floor*.78,wall,d);
  const worn=1-smooth(floor,wall+.084,d);
  const compact=t.strength*(.55+.45*load)*(1-smooth(floor*.64,wall+.030,d));
  const wet=compact*smooth(.34,.92,load)*(.59+.40*rough);
  const depth=.017+(.152+.050*rough)*load**1.42;
  const fragile=.08+.64*deposits+.28*clod;
  const ridgeWidth=.12+.14*load+.13*slip;
  const peak=wall-.036+(slip-.38)*.24;
  const berm=(1-smooth(0,ridgeWidth+Math.max(d-peak,0)*.24,Math.abs(d-peak)))*
    (.013+.164*load)*fragile*(outer?1:.83)*(1-smooth(.94,1.25,d));
  // Cohesive lumps that have slumped off the cut wall are broad enough to
  // be geometry at the road mesh pitch. Finer soil remains in the PBR scan.
  const slump=load*.052*smooth(.42,.85,clod)*slip*(1-smooth(0,.27,Math.abs(d-floor-.06)));
  return {cut:t.strength*Math.max(0,depth*bowl-slump),spoil:t.strength*berm,wear:t.strength*worn,
    compaction:compact,damp:wet,scuff:t.strength*(1-smooth(wall+.08,peak+ridgeWidth+.09,d))};
}
export function applyWheels(b,cut,spoil,wear,compaction,damp,scuff) {
  const fan=b.junction??0;
  b.heightOffset+=spoil*(1-wear)*(1-.91*fan)-cut*(1-.53*fan);
  b.wear=wear;b.compaction=compaction;b.damp=damp;
  // Low living material persists in intermittent patches beside the naked
  // floor. The nearest wheels crush it at their margins.
  b.crush=Math.max(.65*scuff,b.bed*(.50+.32*spoil/.12));
  b.bed=Math.max(b.bed,scuff);
  b.mineral=Math.max(b.mineral,.78*scuff+.22*wear);
  b.grassDensity*=1-smooth(.03,.81,Math.max(wear,.74*scuff));
  return b;
}
export function sampleRoadProfile(seed,station,lateral,width=3,profile='graded') {
  if(profile==='graded') return gradedProfile(seed,station,lateral,width);
  const b=roadBed(seed,station,lateral,width);
  if(!b.support) return b;
  const axle=axlePosition(seed,0,station,0,1,width);
  const across=lateral-axle.x;
  const w=wheelSection(seed,lateral,station,{width,lateral:across,wheelOffset:across-Math.sign(across)*axle.gauge,
    strength:1,softness:soilSoftness(lateral,station,seed)});
  return w ? applyWheels(b,w.cut,w.spoil,w.wear,w.compaction,w.damp,w.scuff) : b;
}
