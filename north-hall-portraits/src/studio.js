import {finishes,wearFrame} from './eyewear.js'
import {makePortrait} from './render.js'
import {loader} from './assets.js'
import {physicsLab} from './laboratory.js'
import {defaults,renderOptions,sections,format} from './controls.js'
import {lens,camera,shots,orbit} from './camera.js'
import {icon} from './icons.js'

const $=sel=>document.querySelector(sel)
const all=sel=>[...document.querySelectorAll(sel)]
const canvas=$('#portrait'),cover=$('#cover'),options=$('#options'),scrub=$('#frame')
const actors={maeve:defaults('maeve'),leon:defaults('leon')}
const params=new URLSearchParams(location.search)
let actor=params.get('actor')==='leon'?'leon':'maeve'
let view=shots.find(([id])=>id===params.get('view'))?.[0]||'portrait'
let tab=sections.find(([id])=>id===params.get('tab'))?.[0]||'looks'
let state=actors[actor],cam=lens(actor,view),lab=physicsLab()
let gpu,context,formatGPU,renderer,meta,abort,epoch=0,task=0,pending=0,playing=true,start=0
wearFrame(actor,state,Number(params.get('glasses')))
if(state.glasses){
 const tint=Number(params.get('tint'))
 if(params.has('tint')&&Number.isFinite(tint))state.tint=Math.max(0,Math.min(1,tint))
 const filter=params.get('filter')
 if(Object.hasOwn(finishes,filter))state.filter=filter
 rememberLenses()
}
function rememberLenses(){
 const {glasses,tint,filter}=state
 if(glasses)state.lenses[glasses]={tint,filter}
}
const updates=new Map()
let geometryDirty=true,loaded=false,submitting=false,queued=false,dirty=true
const fill=e=>e.style.setProperty('--pos',100*(e.value-e.min)/(e.max-e.min)+'%')
const pressed=(e,on)=>e.setAttribute('aria-pressed',String(on))
const buttons=(where,key,items)=>{
 $(where).innerHTML=items.map(([id,text],i)=>`<button data-${key}="${id}" aria-label="${text}" title="${text}${key==='view'?' ('+(i+1)+')':''}">${icon(id)}<span>${text}</span></button>`).join('')
}
for(const el of all('[data-icon]'))el.innerHTML=icon(el.dataset.icon)
buttons('.cameras','view',shots)
buttons('#sections','tab',sections)
function updatePanel(reset=false,focusFrame=false){
 const scroll=reset?0:options.scrollTop
 options.innerHTML=renderOptions(tab,actor,state)
 all('[data-range]').forEach(fill)
 options.scrollTop=scroll
 if((reset||focusFrame)&&state.glasses&&tab==='looks'){
  const box=options.querySelector('.frames').closest('section')
  if(box.offsetHeight<options.clientHeight)box.scrollIntoView({block:'nearest'})
  else options.querySelector('.filters').scrollIntoView({block:'nearest'})
 }
 for(const e of all('button[data-actor]'))pressed(e,e.dataset.actor===actor)
 for(const e of all('[data-tab]'))pressed(e,e.dataset.tab===tab)
 for(const e of all('button[data-view]'))pressed(e,e.dataset.view===view)
 updateUrl()
}
function updateUrl(){
 const url=new URL(location.href)
 url.search=new URLSearchParams({actor,view,tab})
 if(params.has('v'))url.searchParams.set('v',params.get('v'))
 if(state.glasses){
  url.searchParams.set('glasses',state.glasses)
  url.searchParams.set('tint',state.tint)
  url.searchParams.set('filter',state.filter)
 }
 history.replaceState(null,'',url)
}
function updateTime(){
 const frame=state.frame
 scrub.value=frame
 fill(scrub)
 const t=(meta?.timestamps[frame]??frame/30).toFixed(1)
 $('#time').textContent=t.padStart(4,'0')
 scrub.setAttribute('aria-valuetext',t+' s')
 $('#talk').setAttribute('aria-checked',String(playing))
 for(const e of all('[data-cue]'))pressed(e,!playing&&frame===cues()[e.dataset.cue])
}
const cues=()=>({rest:0,smile:actor==='maeve'?51:54,phrase:actor==='maeve'?106:109})
function animate(on){
 if(!on)lab.wake()
 playing=on
 start=performance.now()-(meta?.timestamps[state.frame]??state.frame/30)*1000
 updateTime();request()
}
function message(text){
 $('#message').textContent=text
 $('#message').hidden=!text
}
function failed(error){
 if(error?.name==='AbortError')return
 console.error(error)
 loaded=false
 $('#error p').textContent=error.message||String(error)
 $('#error').hidden=false
 cover.classList.remove('gone')
 $('#status').parentElement.hidden=true
 $('aside').inert=true
 document.body.classList.remove('ready')
}
async function initGPU(){
 if(!navigator.gpu)throw Error('This portrait requires WebGPU. Open it over HTTPS or localhost in a recent browser with hardware acceleration enabled.')
 const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'})
 if(!adapter)throw Error('No WebGPU adapter found. Check that hardware acceleration is enabled.')
 gpu=await adapter.requestDevice()
 gpu.lost.then(info=>{if(info.reason!=='destroyed')failed(Error('The GPU connection was lost. Reload the page to reconnect.'))})
 gpu.addEventListener('uncapturederror',e=>failed(e.error))
 context=canvas.getContext('webgpu')
 if(!context)throw Error('Could not create a WebGPU context.')
 formatGPU=navigator.gpu.getPreferredCanvasFormat()
 context.configure({device:gpu,format:formatGPU,alphaMode:'opaque'})
}
function request(force=true){
 if(force)dirty=true
 if(submitting){queued=true;return}
 if(!pending&&loaded&&!document.hidden)pending=requestAnimationFrame(draw)
}
const resize=new ResizeObserver(()=>{geometryDirty=true;request()})
resize.observe(canvas)
function draw(now,firstFrame=false){
 pending=0
 if(!loaded)return
 if(geometryDirty){
  const width=canvas.clientWidth,height=canvas.clientHeight
  if(!width||!height)return
  const factor=Math.min(devicePixelRatio||1,2.25,Math.sqrt(3380000/(width*height)),4096/width,4096/height)
  canvas.width=Math.round(width*factor)
  canvas.height=Math.round(height*factor)
  geometryDirty=false
 }
 if(playing&&!firstFrame){
  const fps=(meta.count-1)/meta.timestamps.at(-1)
  const frame=Math.floor((now-start)*fps/1000+meta.count-1)%(meta.count-1)
  if(!dirty&&frame===state.frame&&!lab.busy()){request(false);return}
  state.frame=frame;updateTime()
 }
 dirty=false
 const motion=lab.tick(now,{wind:state.wind,speed:0,playing})
 const shot=camera(cam,view,canvas.width/canvas.height,motion)
 try{
  renderer.draw(context.getCurrentTexture(),{...state,...shot,motion,playing})
  canvas.dataset.actor=actor;canvas.dataset.view=view;canvas.dataset.frame=state.frame
 }catch(e){failed(e);return}
 // Keep only one frame in flight, even when the browser is running
 // with its frame rate limiter disabled. Coalesce wheel and scrub events.
 const token=epoch
 submitting=true
 gpu.queue.onSubmittedWorkDone().then(()=>{
  if(token!==epoch)return
  submitting=false
  const another=queued||playing||lab.busy()
  queued=false
  if(another)request(false)
 }).catch(error=>{if(token===epoch)failed(error)})
}
async function load(id){
 const token=++epoch
 loaded=false;submitting=queued=false;dirty=true;updates.clear();message('')
 abort?.abort();abort=new AbortController()
 if(pending)cancelAnimationFrame(pending)
 pending=0
 cover.classList.remove('gone')
 document.body.classList.remove('ready')
 $('aside').inert=true
 $('#preview').src='./assets/'+id+'/preview.webp'
 $('#error').hidden=true
 $('#status').parentElement.hidden=false
 $('#status').textContent='Loading portrait'
 renderer?.release()
 renderer=null;meta=null
 actor=id;state=actors[id];cam=lens(actor,view)
 lab=physicsLab()
 if(state.direction!=='left')lab.change('direction',state.direction)
 if(state.wind)lab.change('wind',state.wind)
 if(state.flip)lab.change('flip',state.flip)
 $('#home').hidden=true
 updatePanel(true);updateTime()
 try{
  if(!gpu)await (init??=initGPU())
  if(token!==epoch)return
  const engine=await makePortrait(gpu,loader(actor,abort.signal),formatGPU,state)
  if(token!==epoch){engine.release();return}
  renderer=engine
  $('#status').textContent='Preparing hair and expressions'
  const track=await engine.prepareRecording()
  if(token!==epoch)return
  meta=track;scrub.max=track.count-1
  loaded=true;geometryDirty=true;updateTime()
  // Display the selected pose before advancing the clock. Loading an
  // actor must not consume the opening beats or undo a manual pause.
  draw(performance.now(),true)
  await gpu.queue.onSubmittedWorkDone()
  if(token!==epoch||!loaded)return
  $('aside').inert=false
  cover.classList.add('gone')
  document.body.classList.add('ready')
  if(playing)animate(true)
 }catch(e){if(token===epoch)failed(e)}
}
let init
async function select(k,v){
 const slot=k==='hair'||k==='beard'?'groom':k==='outfit'?'outfit':null
 const prior=state[k]
 if(k==='glasses')wearFrame(actor,state,v)
 else state[k]=v
 if(k==='filter')rememberLenses()
 if(['wind','direction','flip'].includes(k))lab.change(k,v)
 if(slot){
  // Appearance requests for different slots can finish in either order.
  const token=++task
  updates.set(slot,token)
  message('Updating appearance…')
  try{
   if(slot==='outfit')await renderer.wear(v)
   else await renderer.style.set(state)
   if(updates.get(slot)!==token)return
   updates.delete(slot)
   lab.wake()
   if(!updates.size)message('')
  }catch(e){
   if(updates.get(slot)!==token)return
   updates.delete(slot)
   if(slot==='groom')Object.assign(state,renderer.style.current)
   else state.outfit=prior
   message('Could not load this option')
   console.error(e)
  }
 }
 updatePanel(false,k==='glasses');request()
}
function home(){
 cam=lens(actor,view)
 $('#home').hidden=true
 request()
}
function focus(v){
 view=v;home();updatePanel()
}
function clean(on){
 document.body.classList.toggle('clean',on)
 pressed($('#expand'),on)
}
orbit(canvas,()=>cam,()=>{$('#home').hidden=false;request()},home)
$('#reset').onclick=()=>{actors[actor]=defaults(actor);view='portrait';tab='looks';load(actor)}
$('#retry').onclick=()=>location.reload()
$('#home').onclick=home
$('#restore').onclick=()=>clean(false)
$('#expand').onclick=()=>clean(true)
$('#talk').onclick=()=>animate(!playing)
scrub.oninput=()=>{state.frame=Number(scrub.value);animate(false)}
document.addEventListener('click',e=>{
 const button=e.target.closest('button')
 if(!button)return
 const d=button.dataset
 if(d.actor&&actor!==d.actor){load(d.actor);return}
 if(d.view)focus(d.view)
 if(d.tab){tab=d.tab;updatePanel(true)}
 if(!loaded)return
 if(d.cue){state.frame=cues()[d.cue];animate(false)}
 if(d.set)select(d.set,typeof state[d.set]==='number'?Number(d.value):d.value)
 if(d.test){
  lab.change(d.test)
  if(d.test==='clear'){Object.assign(state,{wind:0,direction:'left',flip:0});updatePanel()}
  request()
 }
})
options.onchange=e=>{if(e.target.dataset.range==='tint')updateUrl()}
options.oninput=e=>{
 const input=e.target,k=input.dataset.range
 if(!k)return
 state[k]=Number(input.value)
 if(k==='wind'||k==='flip')lab.change(k,state[k])
 if(k==='flip')all('[data-set="flip"]').forEach(el=>pressed(el,Number(el.dataset.value)===state[k]))
 if(k==='hairLength')lab.wake()
 if(k==='tint')rememberLenses()
 fill(input)
 $('#out-'+k).value=format(k,state[k])
 request()
}
document.addEventListener('keydown',e=>{
 if(e.ctrlKey||e.altKey||e.metaKey||e.target.tagName==='INPUT')return
 if(e.key==='Escape')clean(false)
 if(e.code==='KeyH')clean(!document.body.classList.contains('clean'))
 if(e.key==='0')home()
 if(/^[1-8]$/.test(e.key))focus(shots[Number(e.key)-1][0])
})
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){cancelAnimationFrame(pending);pending=0}
 else animate(playing)
})
load(actor)
