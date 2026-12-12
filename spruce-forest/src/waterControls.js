// Extension point of the editor's Water tool: sections of controls in the
// inspector of the selected water body. A provider is
//   {id, label, types?: ['lake', 'pond', 'bog'], order?, build(body, api)}
// and build() adds its controls through the api:
//   api.num(key, label, value, {min, max, step, blank}, toPatch)
//       a number field; typing refits live, leaving it commits one undo
//       step. toPatch(v) returns an updateWater() patch (v is null when a
//       blank field is left empty: remove the field).
//   api.choice(key, label, [[value, text]...], current, toPatch)
//   api.add(node)                       any other DOM node
//   api.type, api.fit                   the body type and its current fit
// Registering an existing id replaces that section (the shore dressing,
// t63, may replace or extend the default 'shore' section below).
import {SHORE_DRESSING} from './bogDocument.js';
import {defaultShoreWeights, shoreForms} from './shore/habitat.js';

const providers = new Map();
export function registerWaterControls(provider) {
  if (!provider?.id || typeof provider.build !== 'function') throw new TypeError('A water control provider needs an id and build(body, api)');
  providers.set(provider.id, provider);
  return () => providers.delete(provider.id);
}
export function waterControls(type) {
  return [...providers.values()].filter(p => !p.types || p.types.includes(type)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : 1));
}

// Patch helpers: set or remove one key of body.shore or body.shore.forms,
// keeping the rest (updateWater merges body.shore one level deep).
export const shorePatch = (key, v) => ({shore: {[key]: v}});
// Inside an explicit forms object a missing form weighs 0, so the first edit
// starts from the default mix; clearing every weight returns to the default.
export function formsPatch(body, key, v) {
  const forms = {...(body.shore?.forms ?? defaultShoreWeights)};
  if (v === null) delete forms[key]; else forms[key] = v;
  return {shore: {forms: Object.keys(forms).length ? forms : null}};
}

const FORM_NAMES = {rocky: 'Rocky', reedy: 'Reedy (low)', peat: 'Peat bank', beach: 'Beach'};
const DRESSING_NAMES = {reeds: 'Reeds', lilies: 'Lilies', boulders: 'Boulders', logs: 'Logs'};

// The default Shore section: shore band and lobes (all bodies); bank-form
// weights, dressing densities and the shore seed (lakes and ponds; ranges as
// validateShore in src/shore/habitat.js).
registerWaterControls({
  id: 'shore', label: 'Shore', order: 10,
  build(body, api) {
    const sh = body.shore ?? {};
    // Bank-form weights (lakes, ponds). Without forms the fields are blank
    // and show the default weights; after the first edit a blank form is 0.
    const forms = sh.forms;
    if (api.type !== 'bog') for (const k of shoreForms)
      api.num('form-' + k, FORM_NAMES[k] + ' (weight)', forms ? forms[k] ?? 0 : undefined,
        {min: 0, max: 4, step: .05, blank: true, placeholder: String(defaultShoreWeights[k])}, v => formsPatch(body, k, v));
    api.num('width', api.type === 'bog' ? 'Lagg band (m)' : 'Shore band (m)', sh.width, {min: 0, max: 30, step: .5, blank: true}, v => shorePatch('width', v));
    api.num('lobes', 'Shore lobes (0–1)', sh.lobes, {min: 0, max: 1, step: .05, blank: true}, v => shorePatch('lobes', v));
    // A bog keeps its own mire ecology: only the band and lobes apply.
    if (api.type === 'bog') return;
    for (const k of SHORE_DRESSING)
      api.num(k, DRESSING_NAMES[k] + ' (0–2)', sh[k], {min: 0, max: 2, step: .1, blank: true}, v => shorePatch(k, v));
    api.num('seed', 'Shore seed', sh.seed, {min: 0, max: 2147483647, step: 1, blank: true}, v => shorePatch('seed', v === null ? null : Math.round(v)));
  },
});
