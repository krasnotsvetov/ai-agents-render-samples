import {mireBogDocument} from './mire/fixture.js';
import {Camera,clamp} from './engine/math.js';
import {readRoadSession,reopenRoadScene,recoveryURL} from './roadSession.js';
import {prepareRoadScene} from './roadScene.js';
import {createGroundDocument,importGroundDocument as readDocument,withGroundRoads as withRoads} from './groundDocument.js';
import {defaultRoadNetwork,emptyRoadNetwork,exampleRoadNetwork} from './roadNetwork.js';
import {createPlayground} from './playground.js?v=fly4';
import {exampleLakes} from './lake.js';

const query=new URLSearchParams(location.search);
const number=(key,defaultValue)=>{
  if(!query.has(key)) return defaultValue;
  const value=Number(query.get(key)); return Number.isFinite(value)?value:defaultValue;
};
// Authored scenes: a versioned ground document under examples/ opened by name.
// The document's extras.scene holds the host settings it was composed for.
const authoredScenes={'forest-bog':'examples/forest-bog/ground.json','forest-lake':'examples/forest-lake/ground.json','forest-ravine':'examples/forest-ravine/ground.json','forest-gully':'examples/forest-gully/ground.json','forest-ravine-passage':'examples/forest-ravine/passage.json'};
const historicalRavine=query.get('scene')==='forest-ravine' && ['0','graded','full','dry','stress'].includes(query.get('erosion'));
const authoredScene=historicalRavine ? 'examples/forest-ravine/graded.json' : authoredScenes[query.get('scene')];
const settings={
  // scene=lake: the forest stand with the example lake (src/lake.js).
  forest:['forest','lake'].includes(query.get('scene'))||!!authoredScene,lakeFixture:query.get('scene')==='lake',trees:query.has('trees') ? clamp(Math.round(number('trees',100)),1,1000) : undefined,
  seed:number('seed',1729)|0,bench:query.get('bench')==='1',
  bushes:query.get('bushes')!=='0',
  road:query.get('road')!=='0',
  puddles:query.get('puddles')!=='0',
  water:query.get('water')!=='0',
  lakeSurface:query.get('lakeSurface')!=='0',
  // Water timing knobs (src/engine/water.js override constants).
  waterOptions:Object.fromEntries([['SSR_STEPS','ssrSteps'],['SSR_GROWTH','ssrGrowth'],['RIPPLE_CELLS','rippleCells']]
    .filter(([,k])=>query.has(k)).map(([key,k])=>[key,number(k,0)])),
  disturbance:clamp(number('disturbance',1),0,1),
  grass:query.get('grass')!=='0',
  logs:query.get('logs')!=='0', stones:query.get('stones')!=='0',
  impressions:query.get('impressions')!=='0', printPools:query.get('printPools')==='1',
  ...(query.get('erosion')==='0'?{bankErosion:false}:{}),
  ...(query.get('undercuts')==='0'?{undercuts:false}:{}),
  ...(query.get('relief')==='0'?{bankRelief:false}:{}),
  ...(query.get('landforms')==='0'?{landforms:false}:{}),
  // Impression quality knobs for timing comparisons (defaults in roadImpressions.js).
  printQuality:Object.fromEntries([['maxSteps','printSteps'],['pomFar','printPom'],['shadowFar','printShadow']]
    .filter(([,k])=>query.has(k)).map(([key,k])=>[key,number(k,0)]))
};
const camera=new Camera(),canvas=document.querySelector('canvas'),status=document.getElementById('error');
let app,initialTime;
const buildStatus=document.querySelector('#road-build');
const standalone=!settings.bench;
if(standalone) document.getElementById('scene-menu').hidden=false;
async function boot() {
  let payload={...createGroundDocument(),seed:settings.seed};
  const mireStudy=['fixture','control'].includes(query.get('mire'));
  if(mireStudy)payload=mireBogDocument(settings.seed,query.get('mire')==='fixture'?1:0);
  if(query.has('roadRevision')) {
    buildStatus.hidden=false;
    const back=buildStatus.querySelector('a');
    back.href=recoveryURL();
    const revision=query.get('roadRevision');
    const record=readRoadSession(revision);
    back.href=recoveryURL(record.previous,revision,record.previousRoad);
    payload=readDocument(record.ground);
    if(record.camera) camera.set(record.camera);
  } else if(authoredScene) {
    const response=await fetch(new URL('../'+authoredScene,import.meta.url));
    if(!response.ok) throw new Error('Could not load '+authoredScene+' ('+response.status+')');
    payload=readDocument(await response.text());
    // Store the selected control in the document so saving and reopening
    // reproduce the same play surface.
    if(query.get('incision')==='0')for(const form of payload.landforms??[])
      if(form.incision)form.incision.forcing=0;
    const erosion=query.get('erosion');
    if(historicalRavine && ['stress','graded','full','dry'].includes(erosion)) {
      for(const form of payload.landforms)for(const cut of form.undercuts??[]) {
        if(!cut.erosion)continue;
        if(erosion==='stress') {
          delete cut.erosion.substrate;
          delete cut.erosion.pulse;
        } else {
          cut.erosion.substrate='graded';
          cut.erosion.pulse=erosion==='full' ? 'full' : 'channel';
          cut.erosion.forcing=erosion==='dry' ? 0 : 1;
        }
      }
    }
  } else if(['study','mixed'].includes(query.get('bushes')) || ['1','mixed'].includes(query.get('shrubStudy'))) {
    const mixed=query.get('bushes')==='mixed'||query.get('shrubStudy')==='mixed';
    const file=mixed?'../examples/shrub-mixed.json':'../examples/shrub-study.json';
    const response=await fetch(new URL(file,import.meta.url));
    if(!response.ok) throw new Error('Could not load shrub study');
    payload=readDocument(await response.json());
    const plant=payload.bushes.instances[0];
    camera.set({pos:[plant.x-3.4,1.35,plant.z+.9],target:[plant.x,.75,plant.z],fov:51});
  } else if(settings.road && query.get('roads')==='example') {
    payload.roads=exampleRoadNetwork();
  }
  const host=authoredScene?payload.extras?.scene??{}:{};
  if(!query.has('trees') && payload.trees?.stand?.count===undefined && Number.isFinite(host.trees)) settings.trees=clamp(Math.round(host.trees),1,1000);
  // ?scene=lake[&lakeOptics=clear|bogpool]: the fixture lake (same authored
  // basin) with another optics preset.
  if(settings.lakeFixture && !query.has('roadRevision')) {
    const optics=query.get('lakeOptics');
    const tarn=exampleLakes().lakes[0];
    payload.water=['clear','bogpool','humic'].includes(optics) ?
      {lakes:[{...tarn,optics}]} : exampleLakes();
  }
  // URL feature switches mask the mounted scene. Keep the original data
  // available for lossless export when a saved revision is viewed this way.
  const source=!settings.road && payload?.roads ? withRoads(payload,undefined) : payload;
  const mountSettings={...settings,ground:source};
  if(standalone && query.has('roadRevision')) {
    mountSettings.onBuildProgress=async label=>{
      buildStatus.querySelector('span').textContent=label;
      // Let the browser paint the stage and dispatch a return click before
      // synchronous mesh construction starts.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    };
  }
  app=await createPlayground(canvas,mountSettings,camera);
  // An authored start pose gives heights above the ground at its x,z.
  const view=query.get('view');
  const selected=view && host.views && Object.hasOwn(host.views,view) ? host.views[view] : host.start;
  const start=authoredScene&&!query.has('roadRevision')?selected:null;
  if(start) {
    const ground=app.world.inspection.ground;
    let support;
    // At a folded bank two different floors share the same horizontal point.
    // Aim relative to the selected floor so the view stays level under a lip.
    if(start.support==='upper' || start.support==='lower') {
      const [x,,z]=start.pos;
      const floors=ground.collision.surfacesAt(x,z).filter(hit=>hit.normal[1]>.5);
      support=(start.support==='lower'?floors[0]:floors.at(-1))?.point[1];
    }
    const above=([x,y,z])=>[x,(support??ground.height(x,z))+y,z];
    camera.set({...start,pos:above(start.pos),target:above(start.target)});
    await app.frame();
  } else if(mireStudy && !query.has('roadRevision')) {
    const [x,z,tx,tz]=settings.seed===4323?[14.31,2.09,18.23,-2.84]:[12.09,7.74,18.11,9.60];
    const ground=app.world.inspection.ground;
    const level=ground.waterAt(tx,tz)?.level??ground.height(tx,tz);
    camera.set({pos:[x,ground.height(x,z)+1.65,z],target:[tx,level+.16,tz],fov:62});
    await app.frame();
  }
  buildStatus.hidden=true;
  const device=app.renderer.device;
  device.addEventListener('uncapturederror',event=>{console.error(event.error.message);status.textContent=event.error.message;});
  device.lost.then(info=>{if(info.reason!=='destroyed'){app.stop();status.textContent='Graphics device lost. Reload to restore the scene.';}});
  if(initialTime!==undefined){app.setTime(initialTime);await app.frame();}
  if(standalone) {
    const {mountRoadEditor}=await import('./roadEditor.js');
    let draft=payload;
    if(query.has('editDraft')) {
      try { draft=readRoadSession(query.get('editDraft')).ground; }
      catch(error) { status.textContent=error.message; }
    }
    const edit=editor=mountRoadEditor({
      app,settings,groundDocument:draft,
      document:!settings.road && !query.has('editDraft') ? emptyRoadNetwork()
        : draft?.roads??(settings.road ? defaultRoadNetwork(draft?.seed??settings.seed,app.world.extent) : emptyRoadNetwork()),
      readDocument,withRoads,
      async apply(roads,ground) {
        const enableRoads=roads.edges.length>0;
        if(enableRoads) prepareRoadScene({...settings,seed:ground.seed??settings.seed,ground});
        reopenRoadScene(ground,camera,enableRoads);
      }
    });
    app.start();
    if(['roads','ground'].includes(query.get('editor'))) edit.open();
  }
  return app;
}
// The mounted ground editor (standalone pages only): open(), close(), draft.
export let editor=null;
export const playground=boot();
const api={
  ready:playground.then(()=>true),
  setCamera(options) {camera.set(options);},
  setTime(t) {
    if(!Number.isFinite(t))throw new TypeError('Expected finite seconds');
    if(app) app.setTime(t); else initialTime=t;
  },
  frame() {return playground.then(p=>p.frame());},
  renderFrames(n) {return playground.then(p=>p.renderFrames(n));},
  inspect() {return app.world.inspection;},
  stats() {return app.renderer.getStats();},
  debug:{
    async view(mode) {
      const p=await playground;
      if(mode==='ids'&&!p.renderer.idView) {
        const {IdView}=await import('./engine/idView.js');
        p.renderer.idView=await IdView.create(p.renderer);
      }
      p.world.debug.view=mode==='ids'?'ids':null;p.renderer.resetDebugState();
    },
    lod(mode) {app.world.debug.lod=mode==='highest'?'highest':null;app.renderer.resetDebugState();},
    isolate(sel) {app.world.debug.isolate=sel==='hero'||sel==='none'||sel==='terrain'?sel:null;app.renderer.resetDebugState();},
    // Diagnostics only: {casterEye, cascadeEye, cascadeForward, shadowLocal, viewEye} or null.
    pin(p) {app.world.debug.pin=p||null;app.renderer.resetDebugState();}
  }
};
window.__engine=api;
api.ready.catch(e=>{
  console.error(e);
  status.textContent=e.message;
  if(query.has('roadRevision')) {
    buildStatus.hidden=false;
    buildStatus.querySelector('span').textContent='Could not rebuild this revision.';
  }
});
