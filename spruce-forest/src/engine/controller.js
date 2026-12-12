import { add, sub, scale, clamp, CAMERA_NEAR } from './math.js';
import {movePlayerEye} from './playerMotion.js';

// Smooth free-flight camera.
// Click captures the mouse (Esc releases); the mouse turns the view with light
// smoothing; WASD flies where you look with acceleration and braking; E/Space
// up, Q/C down; Shift is fast; the wheel changes cruise speed. Flight stays
// inside the authored area around the start so the camera never reaches the
// coarse distant backdrop.
const SENSITIVITY=.0016, TURN_TIME=.055, ACCEL=6, BRAKE=8;
const MAX_RADIUS=90, MAX_RISE=45;

export class CameraController {
  constructor(canvas,camera,sweep,terrain) {
    this.camera=camera;this.canvas=canvas;this.sweep=sweep;
    this.events=new AbortController();
    this.speed=5;this.vel=[0,0,0];this.keys=new Set();
    this.yaw=0;this.pitch=0;this.wantYaw=0;this.wantPitch=0;this.version=-1;this.origin=null;
    const listen=(target,type,fn,options={})=>target.addEventListener(type,fn,{...options,signal:this.events.signal});
    let drag;
    const locked=()=>document.pointerLockElement===canvas;
    this.lockFailed=!canvas.requestPointerLock;this.noLockApi=this.lockFailed;this.failAt=0;
    // On-screen hint while the mouse is free.
    const HINT='Click to fly · mouse looks · WASD move · E/Q up/down · Shift fast · wheel speed · Esc releases';
    const hint=document.createElement('div');
    hint.textContent=HINT;
    Object.assign(hint.style,{position:'fixed',left:'50%',top:'50%',transform:'translate(-50%,-50%)',padding:'10px 16px',
      background:'rgba(0,0,0,.55)',color:'#fff',font:'14px system-ui,sans-serif',borderRadius:'8px',pointerEvents:'none',zIndex:5});
    document.body.appendChild(hint);
    this.hint=hint;
    const showHint=()=>{hint.style.display=locked()?'none':'block';};
    listen(document,'pointerlockchange',()=>{if(locked()){this.lockFailed=false;hint.textContent=HINT;}showHint();});
    listen(document,'pointerlockerror',()=>{this.lockFailed=true;this.failAt=performance.now();hint.textContent='Mouse capture unavailable: drag to look, or click again · WASD move';showHint();});
    const lock=async()=>{
      try { await canvas.requestPointerLock({unadjustedMovement:true}); }
      catch { try { await canvas.requestPointerLock(); } catch { this.lockFailed=true; this.failAt=performance.now(); } }
    };
    listen(canvas,'contextmenu',e=>e.preventDefault());
    listen(canvas,'click',()=>{canvas.focus();if(!locked() && !this.noLockApi && performance.now()-this.failAt>1500) lock();});
    listen(canvas,'pointerdown',e=>{
      canvas.focus();
      // Drag-to-look only when the browser refuses to capture the mouse.
      if(this.lockFailed && !locked()) {drag={x:e.clientX,y:e.clientY};try{canvas.setPointerCapture(e.pointerId);}catch{}}
    });
    listen(canvas,'pointermove',e=>{
      if(locked()) this.turn(e.movementX,e.movementY);
      else if(drag) { this.turn(e.clientX-drag.x,e.clientY-drag.y); drag.x=e.clientX; drag.y=e.clientY; }
    });
    listen(canvas,'pointerup',()=>drag=null);
    listen(canvas,'lostpointercapture',()=>drag=null);
    listen(canvas,'wheel',e=>{
      e.preventDefault();
      this.speed=clamp(this.speed*Math.exp(-e.deltaY*.0012),.5,40);
    },{passive:false});
    const typing=e=>e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    listen(window,'keydown',e=>{
      if(typing(e)) return;
      this.keys.add(e.code);
      if(e.code==='Space' && (locked() || document.activeElement===canvas)) e.preventDefault();
    });
    listen(window,'keyup',e=>this.keys.delete(e.code));
    listen(window,'blur',()=>this.keys.clear());
  }
  // Read the view from the camera whenever something else placed it
  // (scene start, a saved view, the inspection API).
  sync() {
    if(this.camera.version===this.version) return;
    const {pos,target}=this.camera, v=sub(target,pos), len=Math.hypot(...v)||1;
    this.yaw=this.wantYaw=Math.atan2(v[0],v[2]);
    this.pitch=this.wantPitch=Math.asin(clamp(v[1]/len,-1,1));
    this.vel=[0,0,0];
    this.origin??=[...pos];
    this.version=this.camera.version;
  }
  turn(dx,dy) {
    this.sync();
    // Pointer-lock deltas occasionally spike on macOS; drop the outliers.
    if(Math.abs(dx)>250||Math.abs(dy)>250) return;
    this.wantYaw-=dx*SENSITIVITY;
    this.wantPitch=clamp(this.wantPitch-dy*SENSITIVITY,-1.5,1.5);
  }
  move(from,to,slide) {
    if(!this.sweep)return to;
    const aspect=this.canvas.width/Math.max(1,this.canvas.height);
    const tan=Math.tan(this.camera.fov*Math.PI/360);
    // The entire near rectangle fits inside this sphere, even at wide FOV.
    const nearCorner=CAMERA_NEAR*Math.hypot(1,tan,tan*aspect);
    return movePlayerEye(this.sweep,from,to,Math.max(.025,nearCorner+.002),slide);
  }
  destroy() {this.events.abort();this.keys.clear();this.hint?.remove();if(document.pointerLockElement===this.canvas)document.exitPointerLock?.();}
  update(dt) {
    this.sync();
    dt=Math.min(dt,.05);
    if(dt<=0) return;
    const has=k=>this.keys.has(k);
    const a=Number(has('KeyW')||has('ArrowUp'))-Number(has('KeyS')||has('ArrowDown'));
    const b=Number(has('KeyD')||has('ArrowRight'))-Number(has('KeyA')||has('ArrowLeft'));
    const c=Number(has('KeyE')||has('Space'))-Number(has('KeyQ')||has('KeyC'));
    // Ease the view toward the mouse target.
    const k=1-Math.exp(-dt/TURN_TIME);
    this.yaw+=(this.wantYaw-this.yaw)*k;
    this.pitch+=(this.wantPitch-this.pitch)*k;
    const cp=Math.cos(this.pitch);
    const f=[Math.sin(this.yaw)*cp,Math.sin(this.pitch),Math.cos(this.yaw)*cp];
    const r=[-Math.cos(this.yaw),0,Math.sin(this.yaw)];
    // Accelerate toward the wanted velocity, brake smoothly when released.
    let wish=add(add(scale(f,a),scale(r,b)),[0,c,0]);
    const wl=Math.hypot(...wish);
    const fast=has('ShiftLeft')||has('ShiftRight');
    wish=wl>1e-6?scale(wish,this.speed*(fast?4:1)/wl):[0,0,0];
    const blend=1-Math.exp(-dt*(wl>1e-6?ACCEL:BRAKE));
    this.vel=add(this.vel,scale(sub(wish,this.vel),blend));
    if(Math.hypot(...this.vel)<.01) this.vel=[0,0,0];
    const {pos,fov}=this.camera;
    let eye=pos;
    if(this.vel.some(v=>v!==0)) {
      let wanted=add(pos,scale(this.vel,dt));
      // Keep flight inside the authored area.
      if(this.origin) {
        const dx=wanted[0]-this.origin[0], dz=wanted[2]-this.origin[2], d=Math.hypot(dx,dz);
        if(d>MAX_RADIUS) wanted=[this.origin[0]+dx*MAX_RADIUS/d,wanted[1],this.origin[2]+dz*MAX_RADIUS/d];
        wanted[1]=Math.min(wanted[1],this.origin[1]+MAX_RISE);
      }
      eye=this.move(pos,wanted,true);
    }
    const target=add(eye,scale(f,5));
    const old=this.camera.target;
    const moved=Math.hypot(...sub(eye,pos))>1e-6 || Math.hypot(...sub(target,old))>1e-5;
    if(moved) {this.camera.set({pos:eye,target,fov});this.version=this.camera.version;}
  }
}
