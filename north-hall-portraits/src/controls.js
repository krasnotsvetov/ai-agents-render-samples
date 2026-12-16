import {icon} from './icons.js'
import {frames,finishes} from './eyewear.js'
export const sections=[['looks','Looks'],['skin','Skin'],['light','Light'],['wind','Physics']]
export const defaults=a=>({
 hair:a==='maeve'?'waves':'natural',hairLength:1,beardLength:1,
 beard:a==='maeve'?'clean':'natural',outfit:a==='maeve'?'biarritz':'petrol',
 earrings:a==='maeve'?1:0,glasses:0,tint:0,filter:'smoke',lenses:{},amount:1,texture:1,oil:1,sweat:.31,
 light:-.91,key:.84,localYaw:-.78,power:.22,sky:.94,gi:1,blur:1.75,contact:1,
 wind:0,direction:'left',flip:0,mode:0,attention:.81,frame:0
})
const cuts=[['bob','Bob'],['waves','Waves'],['knot','Bun'],['pony','Ponytail'],['braid','Braid']]
const styles=[['natural','Curls'],['coils','Coils'],['fade','Fade'],['high','High top'],['ridge','Ridge']]
const beards=[['clean','Clean'],['shadow','Stubble'],['natural','Short'],['box','Full'],['goatee','Goatee']]
const maeve=[['capri','Capri','#923f36'],['porto','Porto','#547c9e'],['honolulu','Honolulu','#d6c6ab'],['iris','Iris','#0c2123'],['biarritz','Biarritz','#243b55'],['breton','Breton','#212d42'],['polo','Polo','#cfb793'],['siena','Siena','#73262f'],['etretat','Étretat','#cbc0aa'],['corfu','Corfu','#2e5740'],['faro','Faro','#e3dcc7'],['paloma','Paloma','#552832']]
const leon=[['palms','Palms','#d2bc9a'],['petrol','Teal','#29505b'],['sand','Sand','#e4d7b6'],['botanical','Botanical','#183d3b']]
export function format(k,v){
 if(k==='wind')return v+' m/s'
 if(k==='light')return Math.round(Math.atan2(v,.66)*180/Math.PI)+'°'
 if(k==='localYaw')return Math.round(v*180/Math.PI)+'°'
 if(k==='flip')return v+'°'
 return Math.round(v*100)+'%'
}
// Match the icon contour and material to the selected pair.
const stylesByName={
 Round:['#c58960','M3 9Q3 4 13 4Q23 4 23 10C23 23 3 23 3 9Z',2.2],
 'Cat eye':['#b2b1c2','M2 4Q14 2 23 9C24 23 4 22 2 4Z',2.55],
 Metal:['#ebc789','M3 11a10 8 0 1 1 20 0a10 8 0 1 1 -20 0',1.25],
 Havana:['#d99560','M3 8Q3 4 10 4H17Q23 4 23 8L22 14Q21 19 14 19H11Q5 19 4 14Z',2.65],
 Cherry:['#fa525d','M2 5Q15 1 23 8Q24 19 14 19Q4 19 2 5Z',2.8],
 Cobalt:['#6488ff','M2 8Q2 4 9 4H17Q23 4 23 9L22 15Q22 19 16 19H11Q3 19 3 14Z',2.9],
 Titanium:['#cbd6db','M3 11a10 8 0 1 1 20 0a10 8 0 1 1 -20 0',1.18]
}
function frameIcon(name){
 const [ink,path,width]=stylesByName[name]
 return `<svg width="48" height="21" viewBox="0 0 54 22" fill="none" stroke="${ink}" stroke-width="${width}" stroke-linejoin="round" aria-hidden="true">
  <path d="M22 9Q27 5 32 9M1 7H3M51 7H53${name==='Titanium'?'M19 5Q27 3 35 5':''}"/>
  <g fill="${ink}" fill-opacity=".12"><path d="${path}"/><path transform="translate(54 0) scale(-1 1)" d="${path}"/></g></svg>`
}
const row=(text,extra='')=>`<div class="row"><span>${text}</span>${extra}</div>`
const box=(title,body,extra='')=>`<section>${row(title,extra)}${body}</section>`
export function renderOptions(panel,a,state){
 const m=a==='maeve'
 const list=(k,options,cls='')=>`<div class="choices ${cls}">${options.map(([v,title,sample])=>{
  const swatch=cls==='fabrics'
  const art=cls==='frames'?frameIcon(title):swatch?`<span class="swatch ${v}" style="--dye:${sample}"></span>`:sample?icon(sample):''
  return `<button data-set="${k}" data-value="${v}" title="${title}" aria-label="${title}" aria-pressed="${v===state[k]}">${art}${swatch?'':title}</button>`
 }).join('')}</div>`
 const range=(k,title,min,max,step=.01)=>`<label class="parameter">
  <span class="row"><span>${title}</span><output id="out-${k}">${format(k,state[k])}</output></span>
  <input type="range" min="${min}" max="${max}" step="${step}" value="${state[k]}" data-range="${k}" aria-label="${title}">
 </label>`
 if(panel==='looks'){
  const fabrics=m?maeve:leon
  const remove=`<button class="remove" data-set="glasses" data-value="0" aria-label="No glasses" aria-pressed="${!state.glasses}">None</button>`
  const lenses=state.glasses?range('tint','Lens tint',0,1)+list('filter',Object.keys(finishes).map(key=>[key,key[0].toUpperCase()+key.slice(1)]),'filters'):''
  return box('Hairstyle',list('hair',m?cuts:styles)+range('hairLength','Hair length',.72,1.22))+
    (m?'':box('Facial hair',list('beard',beards)+(state.beard==='clean'?'':range('beardLength','Beard length',.36,1.63))))+
    box('Glasses',list('glasses',frames(a),'frames')+lenses,remove)+
    (m?box('Earrings',list('earrings',[[0,'None'],[1,'Hoops'],[2,'Pearls'],[3,'Drops']])):'')+
    box('Wardrobe',list('outfit',fabrics,'fabrics'),`<small>${fabrics.find(x=>x[0]===state.outfit)[1]}</small>`)
 }
 if(panel==='skin')return box('Surface',list('mode',[[0,'Skin'],[1,'Clay'],[3,'Mesh']]))+
  box('Skin detail',range('texture','Pores',0,1.65)+range('amount','Displacement',0,1.35))+
  box('Moisture',range('oil','Sheen',0,1.7)+range('sweat','Sweat',0,1))+
  box('Gaze',range('attention','Follow camera',0,1))
 if(panel==='light')return box('Key light',range('key','Intensity',0,1.8)+range('light','Direction',-1.6,1.6))+
  box('Point light',range('power','Intensity',0,1.4)+range('localYaw','Angle',-3.14,3.14))+
  box('Environment',range('gi','Bounce light',0,1.6)+range('sky','Skylight',0,1.45)+range('contact','Contact shadows',0,1.4)+range('blur','Background blur',0,2.4))
 return box('Wind',list('direction',[['left','Left'],['right','Right'],['front','Front'],['back','Back']])+range('wind','Speed',0,18,.5)+
  `<button class="wide" data-test="gust">${icon('wind')}Wind gust</button>`)+
  box('Inertia',`<button class="wide" data-test="snap">${icon('rotate')}Quick head turn</button>`+
    range('flip','Head tilt',0,180,1)+list('flip',[[0,'0°'],[90,'90°'],[180,'180°']]))+
  `<button class="wide clear" data-test="clear">${icon('reset')}Reset physics</button>`
}
