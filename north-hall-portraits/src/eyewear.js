// Frame numbers 1–3 belong to the original wardrobe. New frames are
// swept once on first use, in the same head space as the recorded mesh.
export const finishes={
 smoke:[.93,.98,1.04],amber:[.57,1.01,1.54],pine:[1.19,.74,.92],rose:[.56,1.25,1.04]
}
const collection=[
 [4,'Cherry',.59,'rose'],
 [5,'Cobalt',.74,'smoke'],
 [6,'Titanium',.16,'pine']
]
export const frames=actor=>[
 ...(actor==='maeve'?[[1,'Round',0,'amber'],[2,'Cat eye',.27,'smoke'],[3,'Metal',.09,'pine']]:[[1,'Havana',.29,'amber']]),
 ...collection
]
export function wearFrame(actor,state,id){
 if(id===0){state.glasses=0;return}
 const spec=frames(actor).find(([number])=>number===id)
 if(!spec)return
 state.glasses=id
 const {tint=spec[2],filter=spec[3]}=state.lenses[id]||{}
 Object.assign(state,{tint,filter})
}

const {sin,cos,abs,hypot,PI}=Math
const TAU=2*PI
const power=(v,k)=>Math.sign(v)*abs(v)**k
const unit=v=>{const d=hypot(...v)||1;return v.map(x=>x/d)}
const diff=(a,b)=>a.map((x,i)=>x-b[i])
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a]
const mix=(a,b,t)=>a+(b-a)*t
// Interpolate rail positions and radii on the same curve.
function rail(knots,t){
 const last=knots.length-1
 const u=Math.min(1,Math.max(0,t))*last
 const i=Math.min(last-1,Math.floor(u)),w=u-i
 const a=knots[Math.max(0,i-1)],b=knots[i],c=knots[i+1],d=knots[Math.min(last,i+2)]
 return b.map((x,j)=>mix(x,c[j],w*w*(3-2*w))+.5*w*(1-w)*((1-w)*(c[j]-a[j])-w*(d[j]-x)))
}
export function makeFrame(actor,id){
 const m=actor==='maeve',wire=id===6,wing=id===4
 const width=(m?25.7:27.5)+(wire?-.45:wing?.38:1.04)
 const height=(wire?20.7:wing?17.9:19.2)+(m?0:1.16)
 const cx=width+(m?9.35:10.3),cy=wire?-2.17:-1.55
 const metal=[.562,.581,.602],gold=[.768,.481,.162]
 const body=wire?metal:wing?[.564,.009,.021]:[.009,.045,.505]
 const accent=wing?gold:metal
 const frame=wire?3:2
 const positions=[],indices=[],glass=[]
 // Open rails share their seam vertices. Only their ends have caps.
 function patch(n,k,wrap,tag,dye,at){
  const first=positions.length/12
  const rows=wrap?n:n+1
  const pts=Array.from({length:rows},(_,i)=>Array.from({length:k},(_,j)=>at(i/n,j*TAU/k)))
  for(let i=0;i<rows;i++){
   const prev=pts[i?i-1:wrap?rows-1:0],next=pts[i+1]||pts[wrap?0:i]
   for(let j=0;j<k;j++){
    const l=(j+1)%k
    const a=first+i*k,b=first+(i+1)%rows*k
    const dv=diff(pts[i][l],pts[i][(j+k-1)%k])
    const normal=unit(cross(diff(next[j],prev[j]),dv))
    positions.push(...pts[i][j],...normal,tag,0,...dye,6)
    if(i<n)indices.push(a+j,b+j,a+l,a+l,b+j,b+l)
   }
  }
  if(!wrap)for(const start of [first,first+n*k]){
   for(let j=1;j<k-1;j++)indices.push(start,start+j,start+j+1)
  }
 }
 function sweep(knots,tag,dye,axis=[0,0,1],shape=1,steps=28){
  patch(steps,12,false,tag,dye,(t,a)=>{
   const [x,y,z,w,h]=rail(knots,t)
   const d=unit(diff(rail(knots,t+.001),rail(knots,t-.001)).slice(0,3))
   const u=unit(cross(d,axis)),v=cross(u,d)
   return [x,y,z].map((p,i)=>p+u[i]*w*power(cos(a),shape)+v[i]*h*power(sin(a),shape))
  })
 }
 function bead(o,w,h,r,tag,dye,normal=[0,0,1]){
  const n=unit(normal),u=unit(cross([0,1,0],n)),v=cross(n,u)
  patch(12,18,false,tag,dye,(t,a)=>{
   const b=(.5-t)*(PI-.007)
   return o.map((p,i)=>p+(w*cos(a)*u[i]+h*sin(a)*v[i])*cos(b)+r*sin(b)*n[i])
  })
 }
 // A spherical front with wrap and pantoscopic tilt. Use one function for
 // the milled groove, the optical surface and the bridge sockets.
 const depth=(x,y)=>(m?107.98:100.48)-(m?.00352:.00274)*x*x+.106*y-.002*y*y+
   1.83*(1-((abs(x)-cx)/width)**2-((y-cy)/height)**2)
 const samples=112,sections=12
 const contour=(angle,dist=0)=>{
  const a=power(cos(angle),wire?.86:wing?.78:.62)
  const b=power(sin(angle),wire?.9:wing?.81:.68)
  const lift=wing?Math.max(0,a)*Math.max(0,b+.21):0
  const x=cx+(width+dist)*a*(1+(wire?.048:.081)*b)+3.6*lift
  const y=cy+(height+dist)*b+(wire?1.26:wing?3.43:1.21)*a+4.23*lift
  return [x,y,depth(x,y)]
 }
 for(const s of [-1,1]){
  const edge=(a,d)=>{const [x,y,z]=contour(a,d);return [s*x,y,z]}
  const thick=a=>wire?1.08+.22*cos(a)**6:3.26+2.42*Math.max(0,sin(a))+
    (wing?3.61:2.4)*Math.max(0,cos(a))**4*(1+.69*sin(a))
  const half=wire?.98:2.34
  patch(samples,16,true,frame,body,(u,b)=>{
   const a=u*TAU
   const [x,y,z]=edge(a,thick(a)*(.5+.5*power(cos(b),wire?.63:.41))-.19)
   return [x,y,z+half*power(sin(b),wire?.73:.51)]
  })
  // Front surface only. The transmission shader integrates through the
  // finite thickness once, also along the arc underneath the bevel.
  const center=positions.length/12
  const lens=(x,y)=>{
   const e=.01
   const n=unit([depth(x-e,y)-depth(x+e,y),depth(x,y-e)-depth(x,y+e),2*e])
   positions.push(x,y,depth(x,y),...n,0,0,0,0,0,7)
  }
  lens(s*cx,cy)
  for(let j=1;j<=sections;j++)for(let i=0;i<samples;i++){
   const [x,y]=edge(TAU*i/samples,.22)
   lens(mix(s*cx,x,j/sections),mix(cy,y,j/sections))
   const start=center+1+(j-1)*samples,a=start+i,b=start+(i+1)%samples
   if(j===1)glass.push(center,a,b)
   else glass.push(a-samples,a,b,a-samples,b,b-samples)
   if(s<0)for(let k=glass.length-(j===1?3:6);k<glass.length;k+=3)
    [glass[k],glass[k+1]]=[glass[k+1],glass[k]]
  }
  // Pads and the ear saddle are independent of fashion sizing.
  const pad=m?[10.224,-5.8,92.147,1.385,.574,3.21,5.63,1.09]:
    [s<0?10.476:10.91,-4.1,89.325,.91,.107,3.13,5.66,1.15]
  const [px,py,pz,nx,ny,w,h,r]=pad
  bead([s*px,py,pz],w,h,r,4,[.18,.118,.074],[s*nx,ny,1])
  const [u,v,z]=edge(PI-.22,wire?.45:1.55)
  sweep([[u,v,z-(wire?.43:1.85),.59,.56],[s*10.8,1,pz+5,.64,.59],[s*(px+.74),py+.35,pz+.44,.66,.55]],3,accent,[1,0,0])
  bead([s*(px+.81),py+.34,pz+.71],.99,1.86,.47,3,accent,[s*nx,ny,1])
  const angle=wing?.46:.363
  const [xH,yH,zH]=edge(angle,thick(angle)*.57)
  const ear=(m?73.7:83.47)-(s<0?.46:0)
  const joint=s*(ear-(m?4.7:7.7))
  const arm=wire?.86:1.88,brow=wire?1.32:3.58
  const hingeZ=zH-6
  sweep([[xH,yH,zH+.02,arm,brow],[mix(xH,joint,.84),yH,zH-2.2,arm,brow],
   [joint,yH,hingeZ,arm,brow]],frame,body,[0,1,0],.49,12)
  sweep([[joint,yH,hingeZ,arm,brow],[s*(ear-2.15),mix(yH,5.2,.56),40,arm*.8,brow*.77],
   [s*ear,m?5.51:4.65,4,arm*.68,brow*.64],[s*ear,m?4.1:2.9,-8,arm*.7,brow*.65]],
   frame,body,[0,1,0],wire?.78:.54,44)
  const tip=wire?[.017,.02,.026]:body
  sweep([[s*ear,m?5.46:4.66,4,arm*.71,brow*.69],[s*ear,m?3.9:2.56,-9,1.27,2.1],
    [s*(ear-.86),-5.62,-20.4,1.44,2.41],[s*(ear-3.1),-18.5,-30,1.21,1.85],
    [s*(ear-3.45),-19.21,-31,.19,.26]],wire?5:frame,tip,[0,1,0],.65,30)
  const hkn=wire?1.04:1.8
  sweep([[joint,yH-brow,hingeZ,hkn,hkn],[joint,yH+brow,hingeZ,hkn,hkn]],3,accent,[0,0,1],1,2)
  bead([joint,yH+brow+.08,hingeZ],hkn*.76,.29,hkn*.76,3,accent)
  for(const a of [-1,1]){
   const [x,y,z]=edge(angle+a*(wire?.024:.062),thick(angle)*.5)
   bead([x,y,z+half],wire?.49:1.02,wire?.48:.73,.395,3,accent,[s*.39,-.06,1])
   const t=a===1?.93:.76
   bead([joint+s*arm*.75,mix(yH,5,.12),hingeZ-9*t],.42,.64,.63,3,accent)
  }
 }
 if(!wire){
  // The plastic web ends inside each rim, below its polished front.
  // Match the arc of both lens grooves all the way across the socket.
  const [radius,seat]=contour(PI-.235,1.51)
  patch(42,20,false,frame,body,(u,a)=>{
   const x=(2*u-1)*radius,t=x/radius
   const y=seat+4.18*(1-t*t)+(2.41+1.64*t*t)*power(cos(a),.58)
   const z=depth(radius,y)+.72*(1-t*t)+(2.22-.85*t**4)*power(sin(a),.59)
   return [x,y,z]
  })
 }else{
  const [r,h,d]=contour(PI-.284,.48)
  const bridge=[-1,-.67,0,.67,1].map(t=>[r*t,h+5.2*(1-t*t),d+1.93*(1-t*t),.81,.9])
  sweep(bridge,frame,body,[0,0,1],.93)
  const [x,y,z]=contour(PI-.846,.57)
  sweep([[-x,y,z,.75,.73],[0,y+1.62,z+2.6,.74,.72],[x,y,z,.75,.73]],3,metal)
 }
 const first=indices.length
 return {vertices:new Float32Array(positions),triangles:new Uint32Array(indices.concat(glass)),first,count:glass.length}
}
