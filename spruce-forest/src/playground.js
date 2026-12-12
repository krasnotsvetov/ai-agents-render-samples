import {checkGrassFieldExtent} from './grass/field.js';
import {prepareRoadScene} from './roadScene.js';
import {resolveGroundSettings} from './groundDocument.js';
import {connectGPU,GPUMesh} from './engine/gpu.js';
import {Camera} from './engine/math.js';
import {Renderer} from './engine/renderer.js';
import {CameraController} from './engine/controller.js?v=fly4';
import {sweepPlayground} from './engine/playerSolids.js';
import {renderFrames} from './engine/timing.js';
import {createWorld,forestCamera} from './world.js';

// The host owns the canvas and the game systems. Mounting a playground has no
// dependency on window.__engine, URL parsing, or the document's UI.
export async function createPlayground(canvas,settings,camera=new Camera()) {
  settings=prepareRoadScene(resolveGroundSettings(settings));
  const gpu=await connectGPU(canvas, device=>{
    if (settings.grass) checkGrassFieldExtent(Math.max(15,settings.groundHalfExtent,(settings.roadField?.extent ?? 0)/2),device.limits);
  });
  try {
    gpu.device.pushErrorScope('validation');
    const world=await createWorld(gpu.device,settings);
    const height=world.inspection.treeHeight;
    if(camera.version===1) camera.set(settings.forest?forestCamera(world):
      {pos:[-.67*height,2.1,.64*height],target:[0,.435*height,0],fov:60});
    const renderer=new Renderer(gpu,canvas,world,camera);
    if(settings.onBuildProgress) await settings.onBuildProgress('Preparing GPU materials and lighting…');
    await renderer.initialize();
    const app=new Playground(canvas,world,camera,renderer);
    await app.frame();
    const validation=await gpu.device.popErrorScope();
    if(validation)throw new Error(validation.message);
    return app;
  } catch(e) {gpu.device.destroy();throw e;}
}
class Playground {
  constructor(canvas,world,camera,renderer) {
    this.canvas=canvas;this.world=world;this.scene=world.scene;this.camera=camera;this.renderer=renderer;
    this.time=0;this.manualTime=false;this.chain=Promise.resolve();this.exclusive=0;
    this.playing=false;this.inFlight=0;this.previous=0;
  }
  createMesh(label,vertices,indices) {
    if(!(vertices instanceof Float32Array)||!vertices.length||vertices.length%12||
       !(indices instanceof Uint16Array||indices instanceof Uint32Array)||indices.length%3)
      throw new TypeError('Expected 12 floats per vertex and triangle-list indices');
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<vertices.length;i+=12) for(let k=0;k<3;k++) {
      lo[k]=Math.min(lo[k],vertices[i+k]);hi[k]=Math.max(hi[k],vertices[i+k]);
    }
    const bounds={center:lo.map((v,k)=>(v+hi[k])*.5),extent:lo.map((v,k)=>(hi[k]-v)*.5)};
    return new GPUMesh(this.renderer.device,label,{vertices,indices,bounds});
  }
  setTime(time) {
    if(!Number.isFinite(time))throw new TypeError('Expected finite seconds');
    this.time=time;this.manualTime=true;
  }
  submit(delta,timer=null) {
    this.scene.update(this.time,delta);this.renderer.submit(this.time,timer);
  }
  // Serialize explicitly requested frames. The human loop yields the GPU to
  // a benchmark burst and resumes at its next animation callback.
  runExclusive(work) {
    this.exclusive++;
    const task=this.chain.then(work);
    this.chain=task.catch(()=>{}).finally(()=>{this.exclusive--;});
    return task;
  }
  frame() {
    return this.runExclusive(async()=>{this.submit(0);await this.renderer.finish();});
  }
  renderFrames(n) {
    return this.runExclusive(()=>renderFrames(this.renderer,n,timer=>this.submit(0,timer)));
  }
  start() {
    if(this.playing)return;
    this.playing=true;
    this.controller??=new CameraController(this.canvas,this.camera,sweepPlayground.bind(null,this.world),this.world.surface.collision);
    const loop=now=>{
      if(!this.playing)return;
      this.raf=requestAnimationFrame(loop);
      if(this.exclusive||this.inFlight>=2)return;
      const dt=this.previous?Math.min(.1,(now-this.previous)/1000):0;this.previous=now;
      if(!this.manualTime)this.time+=dt;
      this.controller.update(dt);this.submit(dt);this.inFlight++;
      this.renderer.device.queue.onSubmittedWorkDone().finally(()=>this.inFlight--);
    };
    this.raf=requestAnimationFrame(loop);
  }
  stop() {this.playing=false;cancelAnimationFrame(this.raf);this.previous=0;}
  destroy() {this.stop();this.controller?.destroy();this.renderer.device.destroy();}
}
