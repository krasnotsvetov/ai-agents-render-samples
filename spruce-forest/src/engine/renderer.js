import {usesScannedBreak} from '../props/propMesh.js';
import { bakeRootContactField } from './rootContactField.js';
import { createFitTable, calibrateImpostors } from './impostorFit.js';
import { StandLight } from './standLight.js';
import { loadEnvironment } from './environment.js';
import { residentBytes, textureBytes } from './memory.js';
import { TemporalResolve } from './temporal.js';
import { Exposure } from './exposure.js';
import { StandCulling, standDistances } from './stand.js';
import { ShootCulling } from './shoots.js';
import { Pipelines, DrawList, TextureLoader, vertexLayouts, shootLayouts, gpuBuffer } from './gpu.js';
import { mul, ortho, lookAt, add, scale, unit, dot, cross, frustumPlanes, identity } from './math.js';
import { sceneShaderFor, skyShader, postShader } from './shaders.js';
import { impostorShader, bakeImpostors } from './impostors.js';
import { loadStaticMaps } from './staticMaps.js';
import { buildDrawList } from '../world.js';
import { PassGraph } from './scene.js';
import { GrassSystem } from '../grass/grass.js';
import { packGrassCover } from '../grass/field.js';
import { bakeImpressions } from '../roadImpressions.js';
import { WaterSystem } from './water.js';
import { NO_LAKES } from '../lake.js';
// Hand-built worlds without a traffic plan bind a valid empty imprint field.
const NO_IMPRESSIONS=bakeImpressions(null);

const shadowSize=2048;
const sun=unit([-.77,.83,-.18]);
const frameBytes=76*4;
const fill=(size,fn)=>Array.from({length:size},(_,i)=>fn(i));
const vis=()=>GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT;
const bgl=(device,label,entries)=>device.createBindGroupLayout({label,entries});
const bind=(device,label,layout,resources)=>device.createBindGroup({label,layout,entries:resources.map((resource,binding)=>({binding,resource}))});
const depthState={depthWriteEnabled:true,depthCompare:'less',format:'depth24plus'};
const viewDepth={depthWriteEnabled:true,depthCompare:'greater',format:'depth32float'};
const passDepth=(view,storeOp='discard',depthClearValue=1)=>({view,depthClearValue,depthLoadOp:'clear',depthStoreOp:storeOp});
const colorTarget=format=>({format});

export class Renderer {
  constructor(gpu,canvas,world,camera) {
    Object.assign(this,gpu);
    this.canvas=canvas; this.world=world; this.camera=camera;
    this.sunDirection=sun;
    this.graph=new PassGraph();
    this.graph.add('forest culling',ctx=>this.visibleStand?.views[0].encode(ctx.encoder));
    this.graph.add('shoot culling',ctx=>this.shoots.encode(ctx.encoder));
    this.graph.add('grass population',ctx=>this.grass?.encode(ctx));
    this.graph.add('sun shadows',ctx=>this.drawShadows(ctx));
    this.graph.add('opaque and sky',ctx=>this.drawScene(ctx));
    this.graph.add('lake water',ctx=>{if(this.water && !this.world.debug.isolate)this.water.encode(ctx,this.viewPlanes);});
    this.graph.add('temporal resolve',ctx=>{this.temporal.encode(ctx.encoder);ctx.stats.drawCalls++;ctx.stats.triangles++;ctx.stats.instances++;});
    this.graph.add('exposure',ctx=>this.exposure.encode(ctx.encoder,this.temporal.index));
    this.graph.add('tone mapping',ctx=>this.present(ctx));
    this.sceneList=new DrawList(this.device,'Visible');
    this.shadowLists=fill(2,i=>new DrawList(this.device,'Shadow '+i));
    this.loader=new TextureLoader(this.device);
    this.frameSerial=0;
    this.lastSceneKey=''; this.shadowKeys=['',''];this.casterKeys=['',''];
    this.shadowMatrices=[identity(),identity()];
    this.stats={drawCalls:0,triangles:0,instances:0};
  }
  async initialize() {
    this.setupLayouts();
    this.grassCover=gpuBuffer(this.device,'Grass cover field',packGrassCover(this.world.grassField,this.world.substrateField,this.world.farCanopy,this.world.landformField),GPUBufferUsage.STORAGE);
    this.litterField=gpuBuffer(this.device,'Deposited litter occlusion',this.world.litterField,GPUBufferUsage.STORAGE);
    this.lakeBuffer=gpuBuffer(this.device,'Lake shore field',this.world.lakeField??NO_LAKES,GPUBufferUsage.STORAGE);
    this.impressions=gpuBuffer(this.device,'Tyre and boot impressions',(this.world.impressions??NO_IMPRESSIONS).words,GPUBufferUsage.STORAGE);
    this.world.litterField=null;
    this.treeFit=createFitTable(this.device,this.world);
    this.standLight=new StandLight(this.device,this.world,this.sunDirection);
    this.frameUniform=this.createFrameUniform('View');
    this.shadowUniforms=fill(2,i=>this.createFrameUniform('Shadow '+i));
    const materialTextures=loadStaticMaps(this.device,this.loader);
    const contactLayers=['collar','debris'];
    if(this.world.landformField?.hasPeat || this.world.landformField?.hasCuts || this.world.props.inspect.logs.some(log=>log.rootPlate))
      contactLayers.push('rootplate');
    this.mireLayer=this.world.inspection?.ground?.mire ? contactLayers.push('mire')-1 : -1;
    if(this.world.props.inspect.logs.some(usesScannedBreak)) contactLayers.push('deadwood');
    const contact=Promise.all(['color','properties'].map(key=>
      this.loader.load(contactLayers.map(name=>'assets/contact/'+name+'-'+key+'.png'),key==='color')));
    const [maps,environment,exposedWood,contactMaps,rootField,microBark]=await Promise.all([materialTextures,loadEnvironment(this.device),
      this.loader.load(['assets/surfaces/wood-tissue.png'],true),contact,bakeRootContactField(this.device,this.world),this.loader.load(['assets/surfaces/bark-micro.png'],false),this.setupPipelines()]);
    this.rootField=rootField;this.contactMaps=contactMaps;this.microBark=microBark;
    this.environment=environment;
    const {device}=this;
    this.maps=maps;this.exposedWood=exposedWood;
    [this.shoots,this.exposure,this.temporal]=await Promise.all([ShootCulling.create(device,this.world),Exposure.create(device),TemporalResolve.create(device)]);
    if(this.world.forest)this.stand=await StandCulling.create(device,this.world);
    this.visibleStand=this.stand;
    this.tileSampler=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:4});
    this.leafSampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:4});
    const dummy=device.createTexture({label:'Unpopulated tree views',size:[1,1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING});
    this.atlases=[dummy,dummy,dummy];
    this.makeMaterialGroup(...this.atlases);
    if(this.world.forest) {
      this.atlases=await bakeImpostors(this,this.world.variants);
      this.makeMaterialGroup(...this.atlases); dummy.destroy();
      await calibrateImpostors(this);
    }
    this.shadowDepth=device.createTexture({label:'Sun cascades',size:[shadowSize,shadowSize,2],format:'depth24plus',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    this.shadowViews=fill(2,i=>this.shadowDepth.createView({dimension:'2d',baseArrayLayer:i,arrayLayerCount:1}));
    const shadowSampler=device.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'});
    this.shadowGroup=bind(device,'Sample sun visibility',this.shadowLayout,[this.shadowDepth.createView({dimension:'2d-array'}),shadowSampler]);
    if(this.world.grassField) this.grass=await GrassSystem.create(this,this.world.grassField);
    this.water=await WaterSystem.create(this);
    await device.queue.onSubmittedWorkDone();
  }
  setupLayouts() {
    const d=this.device;
    this.globalLayout=bgl(d,'Frame parameters',[{binding:0,visibility:vis(),buffer:{type:'uniform'}}]);
    const tex=(binding,viewDimension)=>({binding,visibility:GPUShaderStage.FRAGMENT,texture:{viewDimension}});
    const sampler=binding=>({binding,visibility:GPUShaderStage.FRAGMENT,sampler:{type:'filtering'}});
    const shared=[sampler(0),tex(1,'2d-array'),tex(2,'2d-array'),tex(3,'2d-array'),
      tex(4,'2d'),tex(5,'2d'),sampler(6),tex(7,'2d-array'),tex(8,'2d-array'),tex(9,'2d-array'),
      tex(10,'cube'),tex(11,'2d'),{binding:12,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}},tex(13,'3d'),
      {binding:14,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}},tex(15,'2d'),tex(16,'2d-array'),tex(17,'2d-array'),
      {binding:18,visibility:GPUShaderStage.VERTEX,buffer:{type:'read-only-storage'}},
      {binding:19,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}},
      {binding:20,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}}];
    this.gameMaterialLayout=bgl(d,'Game surface library',shared);
    this.materialLayout=bgl(d,'Surface library',[...shared,tex(21,'2d'),{binding:22,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}},
      {binding:23,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}},
      {binding:24,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}}]);
    this.captureLayout=bgl(d,'Capture light transforms',[{binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}}]);
    this.shadowLayout=bgl(d,'Light depth atlas',[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'depth',viewDimension:'2d-array'}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:'comparison'}}]);
  }
  makeMaterialGroup(base,transfer,aux) {
    const views=this.maps.map((t,i)=>t.createView({dimension:i<3?'2d-array':'2d'}));
    const shared=[this.tileSampler,...views,this.leafSampler,
      base.createView({dimension:'2d-array'}),transfer.createView({dimension:'2d-array'}),aux.createView({dimension:'2d-array'}),...this.environment.bindings,
      this.standLight.texture.createView(),{buffer:this.standLight.uniform},this.exposedWood.createView(),...this.contactMaps.map(t=>t.createView({dimension:'2d-array'})),{buffer:this.treeFit},{buffer:this.rootField.buffer},{buffer:this.litterField}];
    // The host retains its sampled-texture budget on minimum-limit devices.
    this.gameMaterialGroup=bind(this.device,'Game material resources',this.gameMaterialLayout,shared);
    this.materialGroup=bind(this.device,'Material resources',this.materialLayout,[...shared,this.microBark.createView(),{buffer:this.grassCover},{buffer:this.impressions},{buffer:this.lakeBuffer}]);
  }
  createFrameUniform(label) {
    const buffer=this.device.createBuffer({label,size:frameBytes,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    return {buffer,data:new Float32Array(frameBytes/4),group:bind(this.device,label,this.globalLayout,[{buffer}])};
  }
  writeFrame(uniform,{vp,eye,time,width,height,basis,shadow=false,stand=false,phase=this.temporal?.phase??0}) {
    const data=uniform.data;
    data.set(vp);data.set(this.shadowMatrices[0],16);data.set(this.shadowMatrices[1],32);
    data.set([...eye,time],48);data.set([...sun,Number(stand)],52);
    if(basis) {
      const t=Math.tan(this.camera.fov*Math.PI/360);
      data.set([...basis.r,t*width/height],56);data.set([...basis.u,t],60);data.set([...basis.f,this.rootField?.invSpan??0],64);
    }
    data.set([width,height,shadow?0:phase,shadow?1:0],68);
    const wave=time*.445,ripple=time*.965;
    data.set([wave,ripple,2*Math.sin(wave),2*Math.sin(ripple)],72);
    this.device.queue.writeBuffer(uniform.buffer,0,data);
  }
  async setupPipelines() {
    const d=this.device, cache=this.pipelineCache=new Pipelines(d);
    const makeModule=(label,code)=>d.createShaderModule({label,code});
    const scene=makeModule('Microfacet surfaces',sceneShaderFor(!!this.world.farCanopy)),proxy=makeModule('Tree impostors',impostorShader);
    const sky=makeModule('Day sky',skyShader),post=makeModule('Display transfer',postShader);
    const layout=(...bindGroupLayouts)=>d.createPipelineLayout({bindGroupLayouts});
    const shadedLayout=layout(this.globalLayout,this.materialLayout,this.shadowLayout);
    const depthLayout=layout(this.globalLayout,this.materialLayout);
    const captureLayout=layout(this.globalLayout,this.materialLayout,this.shadowLayout,this.captureLayout);
    const crownProjection=Number(this.world.forest);
    const packedVertices=new Set(['shootVertex','foliageVertex','shootSunVertex','physicalDepthVertex']);
    const geometry=(label,module,vs,fs,pipeLayout,targets,multisample,depthStencil,constants)=>
      cache.create(label,{layout:pipeLayout,vertex:{module,entryPoint:vs,buffers:packedVertices.has(vs)?shootLayouts:vertexLayouts},
        ...(fs?{fragment:{module,entryPoint:fs,targets,constants}}:{}),depthStencil,multisample,primitive:{topology:'triangle-list'}});
    const single={count:1},multi={count:4};
    const hdr=[colorTarget('rgba16float')], bake=Array.from({length:3},()=>colorTarget('rgba8unorm-srgb'));
    const prefilled={...viewDepth,depthCompare:'equal',depthWriteEnabled:false};
    const noColor=[{format:'rgba16float',writeMask:0}];
    const caster={...depthState,depthBias:1,depthBiasSlopeScale:1.15};
    const pair=(keys,values)=>Promise.all(values).then(v=>Object.fromEntries(keys.map((k,i)=>[k,v[i]])));
    [this.mainPipelines,this.shadowPipelines,this.bakePipelines,this.sky,this.post]=await Promise.all([
      pair(['standWoodDepth','standWoodLit','solidFade','solid','cards','physical','projections','mixedLit','mixedDepth','projectionDepth','physicalDepth','proxy'],[
        geometry('Stand wood coverage depth',scene,'vertex','fsStandWoodDepth',shadedLayout,
          noColor,multi,viewDepth),
        geometry('Prefilled stand wood',scene,'vertex','fsLeaf',shadedLayout,hdr,multi,
          prefilled),
        geometry('Wood LOD fade',scene,'vertex','fsLeaf',shadedLayout,hdr,multi,viewDepth),
        geometry('Opaque',scene,'vertex','fsLit',shadedLayout,hdr,multi,viewDepth,{mireLayer:this.mireLayer}),
        geometry('Shoot coverage',scene,'foliageVertex','fsFoliage',shadedLayout,hdr,multi,viewDepth,{crownProjection}),
        geometry('Solid needles',scene,'shootVertex','fsPhysical',shadedLayout,hdr,multi,prefilled),
        geometry('Projected needles',scene,'foliageVertex','fsFoliage',shadedLayout,hdr,multi,
          prefilled,{projectedTier:1,crownProjection}),
        geometry('Prefilled twig wood and projected needles',scene,'foliageVertex','fsFoliage',shadedLayout,
          hdr,multi,prefilled),
        geometry('Twig wood and projected needle depth',scene,'foliageVertex','fsMixedDepth',shadedLayout,
          noColor,multi,viewDepth),
        geometry('Shoot coverage depth',scene,'foliageVertex','fsProjectionDepth',shadedLayout,
          noColor,multi,viewDepth),
        geometry('Solid shoot depth',scene,'physicalDepthVertex','fsPhysicalDepth',shadedLayout,
          noColor,multi,viewDepth),
        geometry('Distant trees',proxy,'proxyVertex','fsProxy',shadedLayout,hdr,multi,viewDepth)]),
      pair(['solid','cards','proxy'],[
        geometry('Opaque sun depth',scene,'solidSunVertex',null,depthLayout,[],single,caster),
        geometry('Shoot sun depth',scene,'shootSunVertex','fsShadowAlpha',depthLayout,[],single,caster),
        geometry('Distant sun depth',proxy,'proxyVertex','fsProxyShadow',depthLayout,[],single,caster)]),
      pair(['solid','cards'],[
        geometry('Bake opaque',scene,'vertex','fsBake',captureLayout,bake,multi,depthState),
        geometry('Bake coverage',scene,'shootVertex','fsBake',captureLayout,bake,multi,depthState,{crownProjection})]),
      cache.create('Atmosphere',{layout:layout(this.globalLayout,this.materialLayout),vertex:{module:sky,entryPoint:'screenVertex'},
        fragment:{module:sky,entryPoint:'fsSky',targets:hdr},multisample:multi,
        depthStencil:{...viewDepth,depthWriteEnabled:false,depthCompare:'greater-equal'}}),
      cache.create('Tone map',{layout:'auto',vertex:{module:post,entryPoint:'screenVertex'},fragment:{module:post,entryPoint:'fsPost',targets:[{format:this.format}]}})
    ]);
    this.standDepthPipelines={solidFade:this.mainPipelines.standWoodDepth,cards:this.mainPipelines.projectionDepth};
    this.standLitPipelines={solidFade:this.mainPipelines.standWoodLit,cards:this.mainPipelines.projections,proxy:this.mainPipelines.proxy};
    if(this.world.shorePlants?.bytes) {
      const {shorePlantShader}=await import('../shore/plantMaterial.js');
      this.shorePlantModule=makeModule('Littoral plants',shorePlantShader);
      packedVertices.add('shoreVertex'); packedVertices.add('shoreSun');
      const tissueLayout=bgl(d,'Floating leaf tissue',[{binding:0,visibility:GPUShaderStage.FRAGMENT,
        texture:{sampleType:'float',viewDimension:'2d-array'}}]);
      const shoreLayout=layout(this.globalLayout,this.gameMaterialLayout,this.shadowLayout,tissueLayout);
      const [lit,shadow,atlas]=await Promise.all([
        geometry('Lit littoral plants',this.shorePlantModule,'shoreVertex','fsShorePlant',shoreLayout,hdr,multi,viewDepth),
        geometry('Littoral sun depth',this.shorePlantModule,'shoreSun',null,depthLayout,[],single,caster),
        this.loader.load(['assets/shore/nuphar.png'],false)
      ]);
      this.shoreTissue=atlas;
      this.world.shorePlants.shadedMaterial={pipeline:lit,gameSurfaceLibrary:true,
        group:bind(d,'Nuphar leaf tissue',tissueLayout,[atlas.createView({dimension:'2d-array'})])};
      this.world.shorePlants.inspect.atlasBytes=textureBytes(atlas);
      this.shadowPipelines.shorePlant=shadow;
    }
    if(this.world.bushes?.bytes) {
      const {bushShader}=await import('../bushes/material.js');
      this.bushModule=makeModule('Broadleaf shrub surfaces',bushShader);
      packedVertices.add('bushVertex');
      packedVertices.add('bushSun');
      // The game surface layout reserves the sixteenth sampled texture on a
      // minimum-limit device. Shrub tissue uses it on its own lit draws.
      const tissueLayout=bgl(d,'Broadleaf tissue atlas',[{binding:0,visibility:GPUShaderStage.FRAGMENT,
        texture:{sampleType:'float',viewDimension:'2d-array'}}]);
      const bushLayout=layout(this.globalLayout,this.gameMaterialLayout,this.shadowLayout,tissueLayout);
      const [lit,shadow,atlas]=await Promise.all([
        geometry('Lit shrub stems and leaves',this.bushModule,'bushVertex','fsBush',bushLayout,hdr,multi,viewDepth),
        geometry('Shrub sun depth',this.bushModule,'bushSun',null,depthLayout,[],single,caster),
        this.loader.load(['assets/bushes/willow.png','assets/bushes/bilberry.png'],false)
      ]);
      this.bushTissue=atlas;
      this.world.bushes.shadedMaterial={pipeline:lit,gameSurfaceLibrary:true,
        group:bind(d,'Registered broadleaf tissue',tissueLayout,[atlas.createView({dimension:'2d-array'})])};
      this.world.bushes.stats.atlasBytes=textureBytes(atlas);
      this.shadowPipelines.bush=shadow;
    }
  }
  // Custom opaque materials share the scene's instanced vertex stream, view
  // constants, surface library and shadow maps. Group 3 belongs to the game.
  async createMaterial({label,code,vertex='vertex',fragment='fragment',bindings=[],resources=[]}) {
    const d=this.device;
    const groups=[this.globalLayout,this.gameMaterialLayout,this.shadowLayout];
    let group=null;
    if(bindings.length) {
      const layout=bgl(d,label+' material',bindings);
      groups.push(layout); group=bind(d,label+' resources',layout,resources);
    }
    const module=d.createShaderModule({label,code});
    const pipeline=await d.createRenderPipelineAsync({label,layout:d.createPipelineLayout({bindGroupLayouts:groups}),
      vertex:{module,entryPoint:vertex,buffers:vertexLayouts},fragment:{module,entryPoint:fragment,targets:[colorTarget('rgba16float')]},
      multisample:{count:4},depthStencil:viewDepth,primitive:{topology:'triangle-list'}});
    return {pipeline,group,gameSurfaceLibrary:true};
  }
  resize() {
    const w=Math.min(3840,Math.max(1,this.canvas.clientWidth)), h=Math.min(2160,Math.max(1,this.canvas.clientHeight));
    if(this.width===w && this.height===h) return;
    this.width=this.canvas.width=w; this.height=this.canvas.height=h;
    this.hdr?.destroy();this.msaa?.destroy();this.depth?.destroy();
    const make=(label,format,count,extra=0)=>this.device.createTexture({label,size:[w,h],format,sampleCount:count,usage:GPUTextureUsage.RENDER_ATTACHMENT|extra});
    this.hdr=make('Resolved radiance','rgba16float',1,GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC);
    this.msaa=make('Multisampled radiance','rgba16float',4); this.depth=make('Reversed view depth','depth32float',4,GPUTextureUsage.TEXTURE_BINDING);
    this.hdrView=this.hdr.createView(); this.msaaView=this.msaa.createView(); this.depthView=this.depth.createView();
    this.temporal.resize(w,h,this.hdrView,this.depthView);
    this.postGroups=this.temporal.views.map(v=>bind(this.device,'Scene radiance',this.post.getBindGroupLayout(0),[v,{buffer:this.exposure.buffer}]));
    this.exposure.bind(this.temporal.views);
    this.lastSceneKey='';
  }
  resetDebugState() {
    const {isolate,lod}=this.world.debug;
    this.visibleStand=isolate||lod?null:this.stand;
    this.lastSceneKey='';this.shadowKeys=['',''];this.casterKeys=['',''];this.temporal.previous=null;
  }
  submit(time,timer=null) {
    this.resize();
    if(this.standLight.update()) this.makeMaterialGroup(...this.atlases);
    const camera=this.camera, eye=camera.pos, basis=camera.basis(),vp=camera.matrices(this.width/this.height);
    const key=[camera.version,this.width,this.height,this.world.scene.revision].join(',');
    if(key!==this.lastSceneKey) {
      const planes=this.viewPlanes=frustumPlanes(vp);
      const screenScale=Math.max(.65,Math.min(2.4,.57735/Math.tan(camera.fov*Math.PI/360)*this.height/1080));
      this.visibleStand?.sync();
      const lodEye=this.world.debug.pin?.viewEye??eye;
      this.visibleStand?.views[0].prepare(planes,lodEye,standDistances(screenScale));
      buildDrawList(this.world,this.sceneList,lodEye,planes,{screenScale,stand:this.visibleStand});
      this.shoots.prepare(this.sceneList.nearTrees,planes,lodEye,screenScale,{vp,width:this.width,height:this.height});
      this.lastSceneKey=key;
    }
    const ids=this.world.debug.view==='ids';
    const viewProjection=ids?vp:this.temporal.prepare(vp,eye,basis.f,camera.fov,time,this.world.scene.revision,this.width,this.height);
    const ctx={time,eye,basis,vp:viewProjection,encoder:this.device.createCommandEncoder({label:'Scene frame'}),
      stats:{drawCalls:0,instances:0,triangles:0}};
    if(timer) ctx.encoder.beginComputePass({label:'Frame timer start',
      timestampWrites:{querySet:timer.querySet,beginningOfPassWriteIndex:timer.start}}).end();
    this.drawnStandViews=[];
    if(ids) this.idView.draw(this,ctx); else this.graph.run(ctx);
    if(timer) ctx.encoder.beginComputePass({label:'Frame timer end',
      timestampWrites:{querySet:timer.querySet,endOfPassWriteIndex:timer.end}}).end();
    this.device.queue.submit([ctx.encoder.finish()]);
    this.stats=ctx.stats; this.frameSerial++;
  }
  getStats() {
    const near=this.shoots.counts;
    let triangles=this.stats.triangles+near.triangles,instances=this.stats.instances+near.instances;
    if(this.world.debug.view!=='ids') {
      triangles+=near.triangles;instances+=near.instances;
      const standCounts=this.visibleStand?.views[0].counts;
      if(standCounts) {
        triangles+=standCounts.meshTriangles;
        instances+=standCounts.wood+standCounts.foliage;
      }
    }
    for(const view of this.drawnStandViews||[]) {
      triangles+=view.counts.triangles;instances+=view.counts.instances;
    }
    return {...this.stats,gpuMemoryMB:Math.round((residentBytes(this)+(this.stand?.bytes||0))/1048576),triangles,instances};
  }
  async readCounts() {
    await Promise.all([this.shoots.readCounts(),...(this.drawnStandViews||[]).map(v=>v.readCounts())]);
  }
  async finish() {await Promise.all([this.device.queue.onSubmittedWorkDone(),this.readCounts()]);}
  drawShadows(ctx) {
    const {time}=ctx;
    // Diagnostic pins (debug.pin, never set in ordinary use) decouple the
    // cascade placement and the caster LOD eye from the moving camera.
    const pin=this.world.debug.pin;
    const eye=pin?.cascadeEye??ctx.eye,basis=pin?.cascadeForward?{f:pin.cascadeForward}:ctx.basis;
    const casterEye=pin?.casterEye??ctx.eye;
    for(let i=0;i<2;i++) {
      const range=i===0?13:(this.world.forest?63:36),step=i===0?.8:3.0;
      // Anchor cascades in world space with a small deadband. Static light,
      // camera, geometry and wind pose can reuse the same shadow map.
      const distal=i===0?6:15;
      const focus=this.world.forest||i===0?add(eye,scale(basis.f,distal)):[0,8,0];
      let center=focus.map(x=>Math.round(x/step)*step);
      const side=unit(cross([0,1,0],sun)),up=cross(sun,side),texel=2*range/shadowSize;
      for(const axis of [side,up]) {
        const coordinate=dot(center,axis);center=add(center,scale(axis,Math.round(coordinate/texel)*texel-coordinate));
      }
      // Peak displacement speed is about 0.06 m/s. At the near map's
      // 12.7 mm texels, 15 updates/s bounds lag to one third of a texel.
      // Keep that same texel error as the light footprint grows.
      const windRate=this.world.forest?Math.ceil(15*13/range):15;
      const windTick=Math.floor(time*windRate);
      const region=center.join(',')+','+this.world.scene.revision;
      const key=region+','+windTick;
      if(this.shadowKeys[i]===key) continue;
      this.shadowKeys[i]=key;
      const lightPos=add(center,scale(sun,110));
      const vp=mul(ortho(-range,range,-range,range,1,220),lookAt(lightPos,center));
      this.shadowMatrices[i]=vp;
      const standView=this.visibleStand?.views[i+1], casterKey=region+','+casterEye.join(',')+','+(pin?.shadowLocal??'');
      // Wind redraws the depth of the existing casters within their padded
      // bounds. Only frustum, camera-dependent LOD and scene edits rebin them.
      if(casterKey!==this.casterKeys[i]) {
        this.casterKeys[i]=casterKey;
        const planes=frustumPlanes(vp);
        const lod=standDistances(1,i);if(pin?.shadowLocal!=null)lod.local=pin.shadowLocal;
        buildDrawList(this.world,this.shadowLists[i],casterEye,planes,{shadow:true,cascade:i,stand:this.visibleStand,lod});
        standView?.prepare(planes,casterEye,lod);
        standView?.encode(ctx.encoder);
      }
      this.writeFrame(this.shadowUniforms[i],{vp,eye:lightPos,time,width:this.width,height:this.height,shadow:true});
      const pass=ctx.encoder.beginRenderPass({label:'Sun cascade '+i,colorAttachments:[],
        depthStencilAttachment:passDepth(this.shadowViews[i],'store')});
      pass.setBindGroup(0,this.shadowUniforms[i].group);pass.setBindGroup(1,this.materialGroup);
      this.shadowLists[i].draw(pass,this.shadowPipelines,ctx.stats);
      if(standView){standView.draw(pass,this.shadowPipelines,ctx.stats);this.drawnStandViews.push(standView);}
      pass.end();
    }
  }
  drawScene(ctx) {
    this.writeFrame(this.frameUniform,{...ctx,width:this.width,height:this.height,stand:this.world.forest&&!this.world.debug.isolate});
    const pass=ctx.encoder.beginRenderPass({label:'Lit surfaces',colorAttachments:[{view:this.msaaView,resolveTarget:this.hdrView,
      loadOp:'clear',clearValue:[0,0,0,1],storeOp:'discard'}],depthStencilAttachment:passDepth(this.depthView,'store',0)});
    pass.setBindGroup(0,this.frameUniform.group); pass.setBindGroup(1,this.materialGroup);pass.setBindGroup(2,this.shadowGroup);
    // Fill each covered depth sample before shading the nearest needle, soil or wood.
    this.shoots.draw(pass,this.mainPipelines.mixedDepth,ctx.stats,this.mainPipelines.physicalDepth,this.mainPipelines.projectionDepth);
    this.visibleStand?.views[0].draw(pass,this.standDepthPipelines,ctx.stats,2);
    this.sceneList.draw(pass,this.mainPipelines,ctx.stats,this);
    this.shoots.draw(pass,this.mainPipelines.mixedLit,ctx.stats,this.mainPipelines.physical,this.mainPipelines.projections);
    if(this.visibleStand){this.visibleStand.views[0].draw(pass,this.standLitPipelines,ctx.stats);this.drawnStandViews.push(this.visibleStand.views[0]);}
    if(this.grass && !this.world.debug.isolate) this.grass.draw(pass,ctx.stats);
    pass.setPipeline(this.sky);pass.setBindGroup(0,this.frameUniform.group);pass.setBindGroup(1,this.materialGroup);pass.draw(3);pass.end();
    ctx.stats.drawCalls++;ctx.stats.triangles++;ctx.stats.instances++;
  }
  present(ctx) {
    const pass=ctx.encoder.beginRenderPass({label:'Tone map to display',colorAttachments:[{view:this.context.getCurrentTexture().createView(),
      loadOp:'clear',clearValue:[0,0,0,1],storeOp:'store'}]});
    pass.setPipeline(this.post);pass.setBindGroup(0,this.postGroups[this.temporal.index]);pass.draw(3);pass.end();
    ctx.stats.drawCalls++;ctx.stats.triangles++;ctx.stats.instances++;
  }
}
