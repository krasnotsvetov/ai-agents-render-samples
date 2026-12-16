// The same head turn timing and stride period as the original inspection
// controls. The solver gets kinematics only, never a prescribed tip offset.
const {sin,cos,PI,max,min}=Math
const ramp=x=>{const u=max(0,min(1,x));return u*u*u*(10+u*(6*u-15))}
const dirs={left:[1,0],front:[0,-1],back:[0,1],right:[-1,0]}
const neutral=()=>({time:0,run:false,direction:'left',air:true,repeat:false,paused:false,flip:0,
 gust:-5,snap:-5,sign:1,until:0,steps:0,last:0,phase:0,velocity:0,frac:0,reset:true,effort:0})
const zero=[0,0,0]
export function physicsLab(){
 let p=neutral()
 const busy=()=>p.steps||(!p.paused&&(p.run||p.repeat||p.time<p.until||p.air&&p.wind>0))
 function wake(){p.until=p.time+2.6;p.last=0}
 function change(name,v){
  if(name==='clear'){p=neutral();return}
  if(name==='snap'){p.sign*=-1;p.snap=p.time;p.paused=false}
  else if(name==='gust'){p.gust=p.time;p.paused=false;p.air=true}
  else if(name==='step'){p.paused=true;p.steps+=2}
  else if(name==='pause')p.paused=!p.paused
  else if(name==='flip'){
   p.from=p.flip;p.to=v*PI/180;p.start=p.time;p.duration=.19+.59*Math.abs(p.from-p.to)/PI
   if(p.paused){p.flip=p.to;p.duration=0}
  }else if(name==='repeat'){p.repeat=!p.repeat;if(p.repeat)change('snap')}
  else if(name==='air')p.air=!p.air
  else if(name==='direction'&&Object.hasOwn(dirs,v))p.direction=v
  else if(name==='run'){p.run=!!v;p.paused=false}
  else if(name==='wind')p.wind=v
  wake()
 }
 function tick(now,{wind,speed,playing=false}){
  const active=playing||busy()
  let dt=active&&p.last?min(.06,(now-p.last)*.001):0
  p.last=active?now:0
  if(p.paused)dt=0
  p.frac+=dt*120
  const steps=p.steps||Math.floor(p.frac)
  if(!p.steps)p.frac-=steps
  p.steps=0
  const sec=steps/120
  p.time+=sec
  if(p.repeat&&p.time-p.snap>=2.31){p.snap+=2.31;p.sign*=-1}
  p.effort+=max(-sec*2.7,min(sec*2.1,(p.run?1:0)-p.effort))
  const v=speed/3.6
  const period=.775-.181*ramp((v-1.7)/3.4)
  const speedBefore=p.velocity
  p.velocity+=max(-sec*5.1,min(sec*3.6,v*p.effort-p.velocity))
  p.phase+=sec*2*PI/period
  const amplitude=p.effort*11.4
  const roll=t=>p.duration?p.from+(p.to-p.from)*ramp((t-p.start)/p.duration):p.flip
  const turn=t=>p.sign*.541052*(ramp((t-p.snap-.1)/.2)-ramp((t-p.snap-.77)/.42))
  const omega=f=>(f(p.time+.003)-f(p.time-.003))/.006
  const alpha=f=>(f(p.time+.003)+f(p.time-.003)-2*f(p.time))/.000009
  const yaw=turn(p.time)
  p.flip=roll(p.time)
  const force=(p.time-p.gust)
  const air=wind+(18-wind)*ramp(force/.172)*(1-ramp((force-.275)/.815))
  const [x,z]=dirs[p.direction]
  const c=cos(p.flip),s=sin(p.flip),cy=cos(yaw),sy=sin(yaw)
  const space=([a,b,d])=>[cy*(a*c+b*s)-sy*d,b*c-a*s,sy*(a*c+b*s)+cy*d]
  const freq=2*PI/period
  const a=[-amplitude*freq*freq*cos(p.phase),-4*amplitude*freq*freq*sin(p.phase*2),1000*(p.velocity-speedBefore)/max(sec,.001)]
  const g=space([0,-9810,0]);g[1]+=9810
  const packet={time:p.time,reset:p.reset,steps,air:p.air,yaw,roll:p.flip,gravity:g,
   wind:space([x*air,0,z*air-p.velocity]),omega:[-sy*omega(roll),omega(turn),cy*omega(roll)],
   alpha:[-sy*alpha(roll),alpha(turn),cy*alpha(roll)],linear:a,
   shift:[amplitude*cos(p.phase),amplitude*sin(2*p.phase),0]}
  p.reset=false
  return packet
 }
 return {change,tick,wake,busy,get state(){return p}}
}
