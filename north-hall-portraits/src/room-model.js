// Same neutral reference transform used for the in-game inspection.
// Asset coordinates are millimetres. North Hall coordinates are metres.
export const placement=`
fn headAxes()->mat3x3f{return mat3x3f(cam.mount[0].xyz,cam.mount[1].xyz,cam.mount[2].xyz);}
fn toHall(p:vec3f)->vec3f{return cam.mount[3].xyz+headAxes()*(.001*toLab(p,1.));}
fn toHead(p:vec3f)->vec3f{return labInverse((p-cam.mount[3].xyz)*headAxes()*(1000./dot(cam.mount[0].xyz,cam.mount[0].xyz))-cam.shift.xyz);}
fn worldNormal(n:vec3f)->vec3f{return normalize(headAxes()*(toLab(n,1.)-cam.shift.xyz));}
fn hallRay(d:vec3f)->vec3f{return normalize(labInverse(d*headAxes()));}
const sunRay=vec3f(.717847,.599402,-.353898);
fn sunProjection(w:vec3f)->vec4f{
 let x=normalize(cross(vec3f(0.,1.,0.),sunRay));
 let y=cross(sunRay,x);
 let q=w-vec3f(0.,3.55,-.2);
 return vec4f(dot(q,x)/10.82,dot(q,y)/9.31,.5-dot(q,sunRay)/25.,1.);
}
`
