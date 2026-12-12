// A tab-local revision is activated only by its explicit URL. Browser Back
// restores the previous playable build, even if a candidate fails to mount.
export function readRoadSession(revision) {
  if(!revision) return null;
  const record=sessionStorage.getItem('spruce.road.revision.'+revision);
  if(!record) throw new Error('This road revision belongs to another tab. Open the original scene and import the saved JSON.');
  return JSON.parse(record);
}

export function reopenRoadScene(ground,camera,enableRoads) {
  const revision=crypto.randomUUID();
  const next=new URL(location.href);
  const record={ground,camera:{pos:camera.pos,target:camera.target,fov:camera.fov},
    previous:next.searchParams.get('roadRevision'),previousRoad:next.searchParams.get('road')};
  sessionStorage.setItem('spruce.road.revision.'+revision,JSON.stringify(record));
  next.searchParams.set('roadRevision',revision);
  if(enableRoads && next.searchParams.get('road')==='0') next.searchParams.delete('road');
  next.searchParams.delete('editor');
  next.searchParams.delete('editDraft');
  location.assign(next);
}

export function recoveryURL(previous,draft,previousRoad) {
  const url=new URL(location.href);
  if(previous) url.searchParams.set('roadRevision',previous);
  else url.searchParams.delete('roadRevision');
  if(previousRoad===null) url.searchParams.delete('road');
  else if(previousRoad!==undefined) url.searchParams.set('road',previousRoad);
  url.searchParams.set('editor','roads');
  if(draft) url.searchParams.set('editDraft',draft);
  else url.searchParams.delete('editDraft');
  return url.href;
}
