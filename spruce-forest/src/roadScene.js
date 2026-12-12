// Startup adapter for engine hosts. Coordinates and clearances are world metres.
import {createRoadNetwork} from './networkField.js';

export function prepareRoadScene(settings) {
  const document=settings.ground?.roads ?? settings.roadNetwork;
  if(document===undefined) return settings;
  const field=createRoadNetwork(document,settings.seed ?? 1729,settings.ground?.trackProfile);
  if(field.edgeDistanceAt(0,0)<2)
    throw new RangeError('Keep the road edge at least 2 m from the central spruce. Adjust the route or its width.');
  return {...settings,roadField:field,road:document.edges.length>0};
}

export function inspectRoadScene(road,extent,height) {
  if(road?.inspectNetwork) return road.inspectNetwork(height);
  if(!road?.inspect) return {edges:[],junctions:[]};
  const {centerline,width}=road.inspect(extent);
  return {edges:[{id:'main',points:centerline,width}],junctions:[]};
}
