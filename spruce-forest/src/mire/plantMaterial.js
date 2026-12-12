// Material 4 uses a separate UV band for sedge laminae and old sheaths.
// Frequencies above the projected pixel footprint converge to mean pigment.
export const mirePlantWGSL = /* wgsl */ `
fn mireBlade(i:Varying,front:bool,n:vec3f,base:Surface)->Surface {
  var s=base;
  let dead=i.uv.y < -7.5;
  let t=clamp(select(-6.0,-8.0,dead)-i.uv.y,0.0,1.0);
  let u=i.uv.x;
  let width=fwidth(u);
  let primary=exp(-55.0*abs(u-.5))*(1.0-smoothstep(.03,.20,width));
  let freq=select(5.5,8.5,dead);
  let grain=cos(6.28318*(u*freq+.11*sin(t*9.0+u*5.0)))*
  (1.0-smoothstep(.24,.74,width*freq));
  let streak=surfaceFilteredNoise(vec3f(u*8.0,t*3.0,i.woodLocal.y*5.0));
  let sunBleach=select(.16,.39,dead)*(streak-.50);
  s.albedo=i.rgb*(.97+.16*primary+.095*grain+sunBleach);
  s.normal=select(-n,n,front);
  s.rough=select(.54,.82,dead)+.06*(streak-.50);
  s.ao=mix(select(.68,.57,dead),1.0,smoothstep(.02,.74,t));
  return s;
}
`;
