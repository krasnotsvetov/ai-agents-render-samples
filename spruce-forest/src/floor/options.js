import {fields, finite} from '../documentFields.js';

// Forest-floor volume layer (t67): the document's optional knobs live under
// ground.extras.floor. Every knob is a multiplier of the habitat-driven
// default (1 = default, 0 = none). An absent section means the defaults.
//   enabled  false switches the layer off (the floor of trunk 05c2bae)
//   litter   needle clumps, loose needles and bark/scale fragments
//   moss     feather-moss mats (raised carpets with lobed rims)
//   duff     needle-duff mounds and the duff share of the terrain under crowns
//   cones    fallen cones and squirrel-stripped cores
//   deadwood twigs and fallen dead branches
//   shrublets bilberry and lingonberry clumps (light shade and gap edges)
//   grass    1 keeps grass out of closed canopy; 0 leaves the grass habitat as it was
export const FLOOR_KNOBS = ['litter', 'moss', 'duff', 'cones', 'deadwood', 'shrublets', 'grass'];
export const FLOOR_DEFAULTS = Object.freeze({enabled:true, litter:1, moss:1, duff:1, cones:1, deadwood:1, shrublets:1, grass:1});

export function readFloorOptions(value) {
  if (value === undefined) return {...FLOOR_DEFAULTS};
  fields(value, 'ground.extras.floor', ['enabled', ...FLOOR_KNOBS]);
  if ('enabled' in value && typeof value.enabled !== 'boolean') throw new TypeError('ground.extras.floor.enabled must be a boolean');
  for (const k of FLOOR_KNOBS) if (k in value) finite(value[k], 'ground.extras.floor.' + k, 0, 4);
  return {...FLOOR_DEFAULTS, ...value};
}

// URL: floor=0 turns the layer off (A/B against trunk); floorK scales every
// density; floorLitter, floorMoss, ... override single knobs for tuning.
export function resolveFloorOptions(settings) {
  const query = new URLSearchParams(globalThis.location?.search ?? '');
  const options = readFloorOptions(settings.ground?.extras?.floor);
  if (settings.floor === false || query.get('floor') === '0' || query.get('soil') === 'v1') options.enabled = false;
  const k = Number(query.get('floorK') ?? 1);
  for (const key of FLOOR_KNOBS) {
    const name = 'floor' + key[0].toUpperCase() + key.slice(1);
    if (query.has(name) && Number.isFinite(Number(query.get(name)))) options[key] = Number(query.get(name));
    else if (key !== 'grass' && Number.isFinite(k)) options[key] *= k;
  }
  return options;
}
