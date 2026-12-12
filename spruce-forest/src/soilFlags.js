// Soil substrate switches. The production default is the substrate mosaic;
// `soil=v1` restores the previous two-scan floor exactly. The remaining keys
// are diagnostic and tuning controls read once when the modules load.
const query=new URLSearchParams(globalThis.location?.search ?? '');
const number=(key,value)=>{
  if(!query.has(key)) return value;
  const parsed=Number(query.get(key));
  return Number.isFinite(parsed) ? parsed : value;
};

export const SOIL={
  // Substrate mosaic (moss carpet, lichen, bare humus, dry thatch).
  mosaic:query.get('soil')!=='v1',
  // Opt-in (`soilGrass=1`): substrate weights also thin the grass habitat
  // (moss, lichen, humus) and add straw over thatch. Off by default: the
  // far bands come from the grass representation, not from the habitat,
  // and the grass population has its own owner.
  grass:query.get('soilGrass')==='1',
  // Overall substrate strength and the share of the older value noise kept.
  strength:number('soilK',1),
  tone:number('soilTone',.45),
  // Substrate relief scale (cushions up, scrapes down); 0 keeps the mesh.
  relief:number('soilRelief',1),
  // Diagnostic bits (shader only): 1 no far sward albedo, 2 flat vertex
  // tone, 4 unlit ground albedo, 8 no distant mean-material fade.
  diag:number('soilDiag',0)|0,
};
