import { identity, mul, transformPoint, intersectsBox } from './math.js';

// Transform propagation is explicit. Systems can animate a branch of the scene
// graph or register renderables without introducing engine-owned game state.
export class Node {
  constructor(name='',local=identity()) {
    this.name=name; this.children=[]; this.parent=null;
    this.local=local; this.world=new Float32Array(local);
  }
  add(child) {
    for(let n=this;n;n=n.parent) if(n===child) throw new Error('Scene graph cycle');
    if(child.parent) child.parent.children=child.parent.children.filter(n=>n!==child);
    child.parent=this; this.children.push(child); child.propagate(); return child;
  }
  onPropagate(listener) {
    this.listeners??=new Set();this.listeners.add(listener);
    return ()=>this.listeners.delete(listener);
  }
  propagate() {
    if(this.parent) mul(this.parent.world,this.local,this.world);
    else this.world.set(this.local);
    if(this.listeners) for(const listener of this.listeners) listener();
    for(const child of this.children) child.propagate();
  }
}
export class Scene {
  constructor() {
    this.root=new Node('scene'); this.systems=new Set(); this.renderables=new Set(); this.revision=0;
  }
  addRenderable(node,mesh,{material='solid',tint=[1,1,1],castsShadows=true}={}) {
    let root=node;
    while(root.parent) root=root.parent;
    if(root!==this.root) throw new Error('Attach the renderable node to this scene first');
    if(!mesh.vertex || !mesh.index || !mesh.sky) throw new TypeError('Expected an uploaded rigid mesh');
    if(material!=='solid' && !material?.pipeline) throw new TypeError('Expected an opaque material');
    const item={node,mesh,material,tint,castsShadows};
    this.renderables.add(item); this.revision++;
    return ()=>{if(this.renderables.delete(item)) this.revision++;};
  }
  collect(list,planes,shadow,ids=false) {
    for(const {node,mesh,material,tint,castsShadows} of this.renderables) {
      if(shadow&&!castsShadows) continue;
      const m=node.world,b=mesh.bounds;
      if(b) {
        const c=transformPoint(m,b.center),[x,y,z]=b.extent;
        const radius=k=>Math.abs(m[k])*x+Math.abs(m[k+4])*y+Math.abs(m[k+8])*z;
        if(!intersectsBox(planes,...c,radius(0),radius(1),radius(2))) continue;
      }
      list.add(mesh,shadow||ids?'solid':material,m,tint,-1);
    }
  }
  addSystem(system) { this.systems.add(system); return ()=>this.systems.delete(system); }
  // Pass the highest changed ancestor to update only its subtree. The
  // no-argument form continues to propagate all transforms and components.
  invalidate(node=this.root) {
    let root=node;
    while(root.parent) root=root.parent;
    if(root!==this.root) throw new Error('Cannot invalidate a node outside this scene');
    node.propagate();this.revision++;
  }
  update(time,delta) { for(const system of this.systems) system(this,time,delta); }
}
export class PassGraph {
  constructor() { this.passes=[]; }
  add(name,encode,before) {
    if(this.passes.some(p=>p.name===name)) throw new Error('Duplicate pass '+name);
    const i=before==null?this.passes.length:this.passes.findIndex(p=>p.name===before);
    if(i<0) throw new Error('Unknown pass '+before);
    const pass={name,encode};
    this.passes.splice(i,0,pass);
    return ()=>{const index=this.passes.indexOf(pass);if(index>=0) this.passes.splice(index,1);};
  }
  run(context) { for(const pass of this.passes) pass.encode(context); }
}
