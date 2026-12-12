// Adapted from the t3a reference ID pass. Loaded on the first diagnostic
// request so ID pipelines and their single-sample depth texture cost nothing
// during ordinary startup. The red byte is the surface class, GB is unlit
// radial eye distance in millimetres, saturated at 65535.
import {PROP_ROCK_U} from '../props/propsMaterial.js';
import {sceneShader} from './shaders.js';
import {impostorShader} from './impostors.js';
import {vertexLayouts,shootLayouts} from './gpu.js';

const encoding=/* wgsl */ `
fn idOut(c:u32,p:vec3f)->vec4f {
  let d=u32(clamp(round(distance(p,frame.eyeTime.xyz)*1000.0),0.0,65535.0));
  return vec4f(vec3f(f32(c),f32(d>>8u),f32(d&255u))/255.0,1.0);
}
fn idCovered(mask0:u32,lod:vec3f,pixel:vec2u)->bool {
  var mask=mask0;
  if(lod.y!=0.0) {
    let fine=foliageMask4(lod.x,pixel,coverageLayer(u32(lod.z)));
    mask &= select(15u^fine,fine,lod.y>0.0);
  }
  return countOneBits(mask)>=2u;
}`;

const geometry=sceneShader+encoding+/* wgsl */ `
fn idClass(m:u32)->u32 {
  if(m==2u||m==5u){return 3u;}
  if(m==3u){return 1u;}
  if(m==4u||m==10u||m==11u){return 2u;}
  return 4u;
}
@fragment fn fsDebrisIds(i:Varying)->@location(0) vec4f {
  return idOut(2u,i.world);
}
@fragment fn fsIds(i:Varying)->@location(0) vec4f {
  var alpha=1.0;
  if(i.mat==5u){alpha=coverage(textureSample(foliageColor,leafSampler,i.uv).a);}
  let pixel=vec2u(i.clip.xy);
  let mask=foliageMask4(alpha*nearShootCoverage(i),pixel,coverageLayer(i.layerSeed));
  if(!idCovered(mask,i.lod,pixel)){discard;}
  // Ground props: 5 for downed stems, 6 for boulders and stones.
  if(i.prop.w>0.5){return idOut(select(5u,6u,i.mat==10u && i.uv.x>=${PROP_ROCK_U}.0 && i.uv.x<1024.0),i.world);}
  if(i.mat==10u && i.uv.x>=2048.0){return idOut(4u,i.world);} // Exposed woody shore roots.
  return idOut(idClass(i.mat),i.world);
}`;

// The shipped proxy stores one coverage channel for its complete crown.
// Reproduce its parallax, azimuth weights and LOD mask, classifying the covered
// proxy as foliage. Its rasterized surface lies on the wind-deformed billboard.
const proxy=impostorShader+encoding+/* wgsl */ `
@fragment fn fsProxyIds(i:Proxy)->@location(0) vec4f {
  let coverage=readAppearance(i.pos0,i.slope0,i.layers.x,i.sunIndex,i.weights.x).coverage+
               readAppearance(i.pos1,i.slope1,i.layers.y,i.sunIndex,i.weights.y).coverage+
               readAppearance(i.pos2,i.slope2,i.layers.z,i.sunIndex,i.weights.z).coverage;
  let pixel=vec2u(i.clip.xy);
  let mask=foliageMask4(min(coverage*1.035,1.0),pixel,coverageLayer(i.seed));
  if(!idCovered(mask,i.lod,pixel)){discard;}
  return idOut(3u,i.world+windOffset(i.world));
}`;

export class IdView {
  static async create(r) {
    const d=r.device,layout=d.createPipelineLayout({bindGroupLayouts:[r.globalLayout,r.materialLayout,r.shadowLayout]});
    const surface=d.createShaderModule({label:'Surface ID view',code:geometry});
    const tree=d.createShaderModule({label:'Proxy ID view',code:proxy});
    const make=(label,module,vs,fs,buffers)=>d.createRenderPipelineAsync({
      label,layout,vertex:{module,entryPoint:vs,buffers},
      fragment:{module,entryPoint:fs,targets:[{format:r.format}]},
      primitive:{topology:'triangle-list'},
      depthStencil:{depthWriteEnabled:true,depthCompare:'greater',format:'depth32float'}
    });
    const [solid,debris,cards,impostor]=await Promise.all([
      make('Wood and terrain IDs',surface,'vertex','fsIds',vertexLayouts),
      make('Floor object IDs',surface,'vertex','fsDebrisIds',vertexLayouts),
      make('Shoot IDs',surface,'shootVertex','fsIds',shootLayouts),
      make('Impostor IDs',tree,'proxyVertex','fsProxyIds',vertexLayouts)
    ]);
    const result=new IdView();
    result.pipelines={solid,solidFade:solid,debris,cards,proxy:impostor};
    if(r.shorePlantModule) result.pipelines.shorePlant=await make('Littoral plant IDs',r.shorePlantModule,'shoreVertex','fsShoreIds',shootLayouts);
    if(r.bushModule) result.pipelines.bush=await make('Shrub IDs',r.bushModule,'bushVertex','fsBushIds',shootLayouts);
    return result;
  }

  draw(r,ctx) {
    if(!this.depth||this.depth.width!==r.width||this.depth.height!==r.height) {
      this.depth?.destroy();
      this.depth=r.device.createTexture({label:'ID depth',size:[r.width,r.height],format:'depth32float',
        usage:GPUTextureUsage.RENDER_ATTACHMENT});
    }
    const stand=r.visibleStand?.views[0],{encoder,stats}=ctx;
    stand?.encode(encoder);
    r.shoots.encode(encoder);
    r.writeFrame(r.frameUniform,{...ctx,width:r.width,height:r.height,phase:0});
    const pass=encoder.beginRenderPass({label:'Class and radial depth',colorAttachments:[{
      view:r.context.getCurrentTexture().createView(),loadOp:'clear',clearValue:[0,0,0,1],storeOp:'store'}],
      depthStencilAttachment:{view:this.depth.createView(),depthClearValue:0,depthLoadOp:'clear',depthStoreOp:'discard'}});
    pass.setBindGroup(0,r.frameUniform.group);pass.setBindGroup(1,r.materialGroup);pass.setBindGroup(2,r.shadowGroup);
    r.sceneList.draw(pass,this.pipelines,stats);
    r.shoots.draw(pass,this.pipelines.cards,stats);
    if(stand){stand.draw(pass,this.pipelines,stats);r.drawnStandViews.push(stand);}
    pass.end();
  }
}
