import {authoredSpline, setLandformDepth} from './landformEdits.js';
import {LANDFORM_TYPES, resolveLandform} from './landforms.js';

// Display an equal-scale section through the generated grade at the selected
// control point, including the connected valley and any crossing road fill.
export function landformSection({item, index, field, height, xml}) {
  const spline = authoredSpline(item), axis = field?.axis(item.id);
  if (!axis || !height) return null;
  const station = axis.length * spline.controls[index] / spline.length;
  const r = resolveLandform(item);
  const reach = Math.min(60, Math.max(4, (r.width ?? r.floorWidth) * .65 + r.depthMax /
    Math.tan(Math.min(...r.slope) * Math.PI / 180) + 2));
  const section = field.section(item.id, station, height, {span: reach, step: reach / 48});
  const maps = (field.contributor.undercuts ?? []).map(chart => chart.prepare(height));
  const profile = section.profile.map(([offset, h]) => {
    const x = section.at[0] + offset * section.normal[0], z = section.at[1] + offset * section.normal[1];
    for (const map of maps) {
      const p = map(x, h, z);
      if (p) return [(p[0] - section.at[0]) * section.normal[0] + (p[2] - section.at[1]) * section.normal[1], -p[1]];
    }
    return [offset, -h];
  });
  const top = Math.min(...profile.map(p => p[1])) - .5;
  const bottom = Math.max(...profile.map(p => p[1])) + .6;
  const chart = xml('svg', {viewBox: [-reach, top, 2 * reach, bottom - top].join(' '),
    role: 'img', 'aria-label': 'Terrain cross-section at point ' + (index + 1), class: 'landform-section', id: 'road-landform-section'});
  chart.append(xml('path', {d: 'M' + profile.map(p => p.join(',')).join('L') + 'V' + bottom + 'H' + (-reach) + 'Z', fill: '#9b7c58'}),
    xml('path', {d: 'M' + profile.map(p => p.join(',')).join('L'), fill: 'none', stroke: '#4d5640',
      'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke'}));
  return chart;
}

export function landformInspector({item, index, setIndex, commit, preview, fields, el, xml, field, height, recover}) {
  const resolved = resolveLandform(item);
  const nodes = [];
  function control(label, input, key) {
    const wrap = document.createElement('label');
    input.id = 'road-sel-' + key;
    wrap.className = 'road-field';
    wrap.append(label + ' ', input);
    nodes.push(wrap);
  }
  function select(key, label, options, value, change) {
    const input = document.createElement('select');
    for (const [k, text] of options) input.append(new Option(text, k, false, k === String(value)));
    input.addEventListener('change', recover(() => change(input.value)));
    control(label, input, key);
  }
  function number(key, label, value, min, max, patch) {
    const input = document.createElement('input');
    Object.assign(input, {type: 'number', value: value ?? '', min, max, step: 'any'});
    input.addEventListener('input', () => {
      // Keep focus while typing. The valid candidate updates the cut preview;
      // committing the field produces one history entry.
      const v = input.valueAsNumber;
      const change = Number.isFinite(v) && v >= min && v <= max ? patch(v) : null;
      const result = preview(change);
      const chart = landformSection({item: {...item, ...change}, index, field: result.landforms, height: result.cutHeight, xml});
      if (chart) el('landform-section')?.replaceWith(chart);
    });
    input.addEventListener('change', recover(() => {
      if (!Number.isFinite(input.valueAsNumber)) throw new Error('Enter a number for ' + label.toLowerCase() + '.');
      commit(patch(input.valueAsNumber));
    }));
    control(label, input, key);
  }
  select('type', 'Landform', LANDFORM_TYPES.map(t => [t, t]), item.type, type => commit({type}));
  select('station', 'Centreline point', item.centerline.map((_, i) => [String(i), 'Point ' + (i + 1)]), index, k => setIndex(+k));
  number('point-depth', 'Point depth (m)', resolved.depths[index], .3, 4, d => setLandformDepth(item, index, d));
  number('floor-width', 'Floor width (m)', resolved.floorWidth, 0, 40, floorWidth => ({floorWidth}));
  number('left-slope', 'Left slope (°)', resolved.slope[0], 8, 72, d => ({sideSlope: [d, resolved.slope[1]]}));
  number('right-slope', 'Right slope (°)', resolved.slope[1], 8, 72, d => ({sideSlope: [resolved.slope[0], d]}));
  const axis = field?.axis(item.id);
  if (axis) {
    const spline = authoredSpline(item);
    const station = axis.length * spline.controls[index] / spline.length;
    const cuts = item.undercuts ?? [];
    const nearest = cuts.filter(c => Math.abs(c.station - station) <= c.length / 2)
      .sort((a, b) => Math.abs(a.station - station) - Math.abs(b.station - station))[0];
    const replace = patch => ({undercuts: cuts.map(c => c === nearest ? {...c, ...patch} : c)});
    if (nearest) {
      if (!resolved.bank && !resolved.berm) select('lip-side', 'Undercut bank', [['left', 'Left'], ['right', 'Right']],
        nearest.side, side => commit(replace({side})));
      number('projection', 'Lip projection (m)', nearest.projection, 0, 6, projection => replace({projection}));
      number('lip-thickness', 'Lip thickness (m)', nearest.thickness, .1, 3, thickness => replace({thickness}));
      number('lip-length', 'Undercut length (m)', nearest.length, 1, 80, length => replace({length}));
      if (item.type === 'ravine' || item.type === 'gully') {
        select('bank-model', 'Bank model', [['artist', 'Sculpted'], ['event', 'Runoff event']],
          nearest.erosion ? 'event' : 'artist', value => {
            const cuts = item.undercuts.map(cut => {
              if (cut !== nearest) return cut;
              const {erosion, ...shape} = cut;
              return value === 'event' ? {...shape, erosion: {forcing: 1}} : shape;
            });
            commit({undercuts: cuts});
          });
        if (nearest.erosion) number('event-forcing', 'Runoff multiplier', nearest.erosion.forcing ?? 1, 0, 4,
          forcing => replace({erosion: {...nearest.erosion, forcing}}));
      }
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = nearest ? 'Remove undercut' : 'Add undercut here';
    button.addEventListener('click', recover(() => {
      if (nearest) return commit({undercuts: cuts.filter(c => c !== nearest)});
      let i = 1;
      while (cuts.some(c => c.id === 'lip-' + i)) i++;
      commit({undercuts: [...cuts, {id: 'lip-' + i, side: 'left', station, length: 10, projection: 1.4, thickness: .5}]});
    }));
    nodes.push(button);
  }
  const chart = landformSection({item, index, field, height, xml});
  if (chart) nodes.push(chart);
  fields.replaceChildren(...nodes);
  const row = field?.rows.find(f => f.id === item.id);
  const joins = row ? Object.values(row.joins).filter(Boolean) : [];
  const fills = field?.crossings.filter(c => c.landform === item.id).length ?? 0;
  el('inspector-note').textContent = [row && row.length + ' m long', joins.length && 'Joins ' + joins.join(', '),
    row?.conflicts?.some(c => c.kind === 'protected-root') && 'Hero roots protected',
    fills && fills + ' road crossing' + (fills > 1 ? 's' : ''), !row && 'Disabled in this scene'].filter(Boolean).join(' · ');
  el('inspector-note').dataset.error = 'false';
}

// A small, bounded relief raster uses the same cut/fill height function as
// the section. Green is deposited earth, mineral brown is excavated earth.
const reliefImages = new WeakMap();
export function landformReliefLayer(field, uncutHeight, xml) {
  if (!field || !uncutHeight) return [];
  let layer = reliefImages.get(field);
  if (!layer) {
    const {minX, minZ, maxX, maxZ} = field.bounds;
    const cell = Math.max(.22, (maxX - minX) / 144, (maxZ - minZ) / 144);
    const width = Math.max(1, Math.ceil((maxX - minX) / cell)), height = Math.max(1, Math.ceil((maxZ - minZ) / cell));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const x = minX + (i + .5) * cell, z = minZ + (j + .5) * cell;
      const base = uncutHeight(x, z);
      const change = field.contributor.apply(x, z, base) - base;
      if (Math.abs(change) < .02) continue;
      const k = 4 * (j * width + i);
      data[k] = change > 0 ? 72 : 113;
      data[k + 1] = change > 0 ? 109 : 66;
      data[k + 2] = 38;
      data[k + 3] = 162 * Math.min(1, Math.sqrt(Math.abs(change) / 3.5));
    }
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    layer = xml('image', {x: minX, y: minZ, width: width * cell, height: height * cell,
      href: canvas.toDataURL(), preserveAspectRatio: 'none', 'aria-label': 'Landform cut and fill'});
    reliefImages.set(field, layer);
  }
  return [layer];
}
