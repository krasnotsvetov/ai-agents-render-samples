export const shots=[
 ['portrait','Portrait'],['eye','Eyes'],['cheek','Cheek'],['lips','Lips'],['hair','Hair'],['nose','Nose'],['ear','Ear'],['neck','Neck']
]
export const bound=(x,min,max)=>Math.max(min,Math.min(x,max))
export function lens(actor,view){
 const m=actor==='maeve'
 const table={
  portrait:[[0,-22,35],840,24.6,m?.26:-.22,.012],
  eye:[[0,2,83],586,10.4,.035,.01],
  cheek:[[28,-25,78],488,7.44,.45,.029],
  lips:[[0,m?-63:-67,87],505,9.3,.105,-.027],
  hair:[[0,52,-3],686,22.6,-.52,.62],
  nose:[[0,m?-39:-42,m?104:96],417,7.88,.18,-.399],
  ear:[[m?73:78,m?-24:-28,-2],464,11.44,1.46,-.039],
  neck:[[m?39:42,-104,3],493,14.4,1.32,-.043]
 }
 const [at,distance,fov,yaw,tilt]=table[view]
 return {at,distance,fov,yaw,tilt,zoom:1}
}
export function camera(camera,view,ratio,motion){
 const {at,distance,fov,yaw,tilt,zoom}=camera
 const scale=bound(zoom,view==='portrait'?1:.71,view==='portrait'?4.4:3.64)
 const fit=view==='portrait'?.724:view==='hair'?.894:1.04
 const aperture=Math.min(1.315,Math.max(1,fit/ratio))
 // Follow the selected landmark through a roll or a head turn.
 const roll=motion?.roll||0,turn=motion?.yaw||0
 const [x,y,z]=at
 const side=x*Math.cos(turn)+z*Math.sin(turn)
 const centre=[side*Math.cos(roll)-y*Math.sin(roll),side*Math.sin(roll)+y*Math.cos(roll),z*Math.cos(turn)-x*Math.sin(turn)]
 return {at:centre,distance,fov:Math.min(27.5,aperture*fov/scale),yaw,tilt}
}
export function orbit(canvas,get,change,home){
 const fingers=new Map()
 const diff=()=>{const [a,b]=[...fingers.values()];return b?Math.hypot(a.x-b.x,a.y-b.y):0}
 const zoom=amount=>{
  const c=get()
  c.zoom=bound(c.zoom*amount,c.fov===24.6?1:.71,c.fov===24.6?4.4:3.64)
  change()
 }
 function rotate(x,y){
  const c=get()
  const speed=.005*Math.min(1,c.fov/16)/Math.max(1,c.zoom*.72)
  c.yaw-=speed*x
  c.tilt=bound(c.tilt+speed*y,c.at[2]>85?-.83:-.47,c.at[1]>40?1.52:1.06)
  change()
 }
 canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0)return
  fingers.set(e.pointerId,{x:e.clientX,y:e.clientY})
  canvas.setPointerCapture(e.pointerId)
 })
 canvas.addEventListener('pointermove',e=>{
  const p=fingers.get(e.pointerId)
  if(!p)return
  const gap=diff()
  const x=e.clientX-p.x,y=e.clientY-p.y
  p.x=e.clientX;p.y=e.clientY
  if(gap>2)zoom(diff()/gap)
  else if(x||y)rotate(x,y)
 })
 canvas.addEventListener('lostpointercapture',e=>fingers.delete(e.pointerId))
 canvas.addEventListener('wheel',e=>{
  e.preventDefault()
  zoom(Math.exp(-bound(e.deltaY,-150,150)*(e.ctrlKey?.014:.0023)))
 },{passive:false})
 canvas.addEventListener('dblclick',home)
 canvas.addEventListener('keydown',e=>{
  const arrows={ArrowLeft:[-15,0],ArrowRight:[15,0],ArrowUp:[0,15],ArrowDown:[0,-15]}
  if(Object.hasOwn(arrows,e.key))rotate(...arrows[e.key])
  else if(e.key==='+'||e.key==='=')zoom(1.13)
  else if(e.key==='-')zoom(1/1.13)
  else return
  e.preventDefault()
 })
}
