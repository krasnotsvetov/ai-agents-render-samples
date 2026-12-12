import {
  addRoad, defaultRoadNetwork, emptyRoadNetwork, exampleRoadNetwork,
  previewRoad, roadJunctions, snapRoadPoint, validateRoadNetwork
} from './roadNetwork.js';
import {GroundDraft, LAKE_OPTICS, LIMITS, SUBSTRATES, grassEnabled, logEnds, logFromEnds, naturalProps, updateItem} from './groundEdits.js';
import {authoredSpline, insertLandformPoint, removeLandformPoint, snapLandform} from './landformEdits.js';
import {landformInspector, landformReliefLayer} from './landformInspector.js';
import {LANDFORM_PRESETS, LANDFORM_TYPES, nearestOnLine, resolveLandform, smoothLine} from './landforms.js';
import {plateRadius} from './props/document.js';
import {documentCoverage, logShapeKey} from './props/layout.js';
import {WATER_NAMES, createWaterPreview, describeFit, findWater, insertWaterVertex, listWater, moveWater, nearestPerimeterEdge,
  NEW_BOG_MARGIN_TREES, NEW_WATER_OPTICS, perimeterArea, placeWater, removeWater, removeWaterVertex, setWaterVertex, updateWater} from './waterEdits.js';
import {resolveWaterSpec} from './bogFit.js';
import {centroid, pointInRing, waterLayer} from './waterLayer.js';
import {isTreeLayer} from './treeEdits.js';
import {waterControls} from './waterControls.js';

const storageKey = 'spruce.road-editor.scene.v1';
const svgNamespace = 'http://www.w3.org/2000/svg';
const xml = (tag, attrs = {}, text) => {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
};
const pathData = points => points.length ? 'M' + points.map(p => p.join(',')).join('L') : '';
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const names = {junction: 'Snap to node', edge: 'Snap to road', free: 'Free point'};
const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const m = x => (+x).toFixed(x >= 10 || x <= -10 ? 1 : 2).replace(/\.?0+$/, '') + ' m';
const TOOLS = {
  select: {key: 'v', label: 'Select', hint: 'Click an item to edit it. Drag an item or its square handles to move or resize it. Click a road to inspect the edge.'},
  draw: {key: 'r', label: 'Road', hint: 'Place points to shape a curve. Start or finish on a road to join it. Crossing roads share a junction.'},
  grass: {key: 'g', label: 'Grass', hint: 'Click to place a grass area. Target cover sets how much of the ground grass covers (0% is a clearing); × natural scales the growth already there. Road treads and trunks stay clear.'},
  soil: {key: 's', label: 'Soil', hint: 'Click to paint a soil area. Feather is the width of the blend at its edge. Strength 1 replaces the natural floor in the core.'},
  log: {key: 'l', label: 'Log', hint: 'Click the butt (root end), then the tip. The fallen stem lies along that line, 3–20 m long.'},
  stone: {key: 'b', label: 'Stone', hint: 'Click to place a stone. Diameters of 0.45 m and more read as boulders.'},
  landform: {key: 'n', label: 'Landform', hint: 'Click along the centreline and press Enter to finish. Start or end on another channel to join it. Select a square to change its depth or drag it to reshape the cut.'},
  trees: {key: 'f', label: 'Trees', hint: 'Click around a grove to paint it, or use Erase polygon to keep a clearing open. Press Enter to close the boundary. Place tree adds one spruce per click. Select an item and press Delete to remove it. Apply plants trees where spacing and reservations allow.'},
  water: {key: 'w', label: 'Water', hint: 'Pick lake, bog or pond, then click the perimeter. Enter (or a click on the first point) closes it. The dashed line is what you drew; the solid shore is fitted to the terrain, with its level, earthwork, pools and zones.'},
};
const LAYER_NAMES = {landform: 'Landform', tree: 'Standing spruce', 'tree-region': 'Tree region', 'tree-exclusion': 'Tree clearing', grass: 'Grass area', soil: 'Soil area', log: 'Fallen log', stone: 'Stone', road: 'Road edge', water: 'Water body', lake: 'Authored lake'};
const SOIL_COLORS = {meadow: '#8fae5a', duff: '#8a6440', mineral: '#b4a079'};

// March the current playable height field once per opening. The SVG stays in
// world metres, including after panning, zooming and resizing the window.
function terrainContours(height, extent) {
  const n = 48, half = extent / 2, step = extent / n;
  const samples = Array.from({length: n + 1}, (_, j) =>
    Array.from({length: n + 1}, (_, i) => height(i * step - half, j * step - half)));
  const interval = .10;
  const paths = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const corners = [samples[j][i], samples[j][i+1], samples[j+1][i+1], samples[j+1][i]];
    const start = Math.ceil(Math.min(...corners) / interval);
    const end = Math.floor(Math.max(...corners) / interval);
    const dx = [0, 1, 1, 0], dz = [0, 0, 1, 1];
    for (let k = start; k <= end; k++) {
      const points = [], level = k * interval;
      for (let a = 0; a < 4; a++) {
        const b = (a + 1) % 4;
        if ((corners[a] < level) === (corners[b] < level)) continue;
        const t = (level - corners[a]) / (corners[b] - corners[a]);
        points.push([(i + dx[a] + (dx[b] - dx[a]) * t) * step - half,
                     (j + dz[a] + (dz[b] - dz[a]) * t) * step - half]);
      }
      for (let a = 1; a < points.length; a += 2) paths.push(pathData(points.slice(a-1, a+1)));
    }
  }
  return paths.join('');
}

const field = (key, label, attrs = '') =>
  `<label class="road-field">${label} <input id="road-${key}" type="number" step="any" ${attrs}></label>`;

export function mountRoadEditor({app, settings, document: initialRoads, groundDocument = {version: 1},
                                readDocument, apply}) {
  const panel = document.createElement('dialog');
  panel.className = 'road-editor';
  panel.setAttribute('aria-labelledby', 'road-title');
  panel.innerHTML = `
    <header class="road-head">
      <h1 id="road-title">Ground editor</h1>
      <div class="road-buttons road-docs" role="group" aria-label="Scene document">
        <button id="road-save" type="button" title="Save this draft in this browser">Save</button>
        <button id="road-reopen" type="button" title="Reopen the draft saved in this browser">Reopen</button>
        <button id="road-export" type="button" title="Download the whole ground document">Export JSON</button>
        <button id="road-import" type="button" title="Load a ground document or a road network">Import JSON</button>
        <input id="road-import-file" type="file" accept=".json,application/json" hidden>
      </div>
      <button id="road-close" type="button" title="Return to the current world and keep your draft (Esc)">Back to walk</button>
      <button id="road-apply" type="button" class="primary" title="Rebuild the world from this draft and walk it">Apply &amp; reopen</button>
    </header>
    <aside class="road-sidebar">
      <div class="road-section">
        <h2>Tools</h2>
        <div class="road-tools" role="group" aria-label="Map tools">
          ${Object.entries(TOOLS).map(([id, t]) => `<button id="road-${id === 'draw' || id === 'select' ? id : 'tool-' + id}" type="button" aria-pressed="false" aria-keyshortcuts="${t.key.toUpperCase()}" title="${t.label} (${t.key.toUpperCase()})">${t.label} <kbd>${t.key.toUpperCase()}</kbd></button>`).join('')}
        </div>
        <p id="road-tool-hint" class="road-hint"></p>
        <div id="road-opts-draw" class="road-opts">
          <label class="road-row">Road width (m) <input id="road-width" type="number" min=".01" step="any" value="3" required></label>
        </div>
        <div id="road-opts-grass" class="road-opts road-grid" hidden>
          <label class="road-field">Grass <select id="road-grass-mode"><option value="cover" selected>Target cover (%)</option><option value="density">× natural growth</option></select></label>
          ${field('grass-amount', '<span id="road-grass-unit">Cover (%)</span>', 'min="0" step="5" value="0"')}
          ${field('grass-radius', 'Radius (m)', 'min=".25" step=".25" value="4"')}
          ${field('grass-feather', 'Feather (m)', 'min="0" step=".25" value="1.5"')}
          <div class="road-buttons road-presets" role="group" aria-label="Cover presets">
            <button type="button" data-cover="0">Clearing 0%</button><button type="button" data-cover="30">Sparse 30%</button><button type="button" data-cover="70">Meadow 70%</button><button type="button" data-cover="100">Full 100%</button>
          </div>
        </div>
        <div id="road-opts-soil" class="road-opts road-grid" hidden>
          <label class="road-field">Substrate <select id="road-soil-material">${Object.entries(SUBSTRATES).map(([k, v]) => `<option value="${k}"${k === 'mineral' ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
          ${field('soil-strength', 'Strength', 'min="0" max="1" step=".05" value="1"')}
          ${field('soil-radius', 'Radius (m)', 'min=".25" step=".25" value="4"')}
          ${field('soil-feather', 'Feather (m)', 'min="0" step=".25" value="2"')}
        </div>
        <div id="road-opts-log" class="road-opts road-grid" hidden>
          ${field('log-diameter', 'Butt diameter (m)', 'min=".16" max=".9" step=".02" value=".44"')}
          <label class="road-field">Butt end <select id="road-log-type"><option value="snapped">Snapped</option><option value="uprooted">Uprooted</option></select></label>
          <label class="road-field">Decay <select id="road-log-decay">${['fresh', 'bark on', 'loose bark', 'soft', 'rotten'].map((n, i) => `<option value="${i + 1}"${i === 1 ? ' selected' : ''}>${i + 1} · ${n}</option>`).join('')}</select></label>
        </div>
        <div id="road-opts-stone" class="road-opts road-grid" hidden>
          ${field('stone-diameter', 'Diameter (m)', 'min=".05" max="1.6" step=".05" value=".8"')}
          ${field('stone-moss', 'Moss (0–1)', 'min="0" max="1" step=".1" value=".4"')}
        </div>
        <div id="road-opts-landform" class="road-opts road-grid" hidden>
          <label class="road-field">Shape <select id="road-landform-type">${LANDFORM_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}</select></label>
          ${field('landform-depth', 'Depth (m)', 'min=".3" max="4" value="2.5"')}
        </div>
        <div id="road-opts-trees" class="road-opts road-grid" hidden>
          <label class="road-field">Action <select id="road-trees-action">
            <option value="tree-region">Paint region</option><option value="tree-exclusion">Erase polygon</option><option value="tree">Place tree</option>
          </select></label>
          <label class="road-field" id="road-trees-density-field">Stems / 100 m²
            <input id="road-trees-density" type="range" min="0" max="20" step=".1" value="4"><output id="road-trees-density-value" for="road-trees-density">4</output>
          </label>
        </div>
        <div id="road-opts-water" class="road-opts road-grid" hidden>
          <label class="road-field">Type <select id="road-water-type">${Object.entries(WATER_NAMES).map(([k, v]) => `<option value="${k}"${k === 'bog' ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
          ${field('water-coverage', '<span data-water="bog">Open water (%)</span>', 'min="0" max="95" step="5" value="15"')}
          ${field('water-lagg', '<span data-water="bog">Lagg width (m)</span>', 'min="0" max="30" step=".5" value="5"')}
          ${field('water-depth', '<span data-water="lake">Depth (m)</span>', 'min=".2" max="30" step=".1" value="2.5"')}
          <label class="road-check"><input id="road-water-zones" type="checkbox" checked> Zones overlay</label>
        </div>
        <div class="road-buttons">
          <button id="road-finish" type="button" title="Finish road (Enter)">Finish road</button>
          <button id="road-water-close" type="button" title="Close the perimeter (Enter)" hidden>Close perimeter</button>
          <button id="road-undo" type="button" title="Undo (Ctrl+Z)">Undo</button>
        </div>
        <p id="road-status" role="status" aria-live="polite"></p>
      </div>
      <div class="road-section" id="road-inspector" hidden>
        <h2 id="road-inspector-title"></h2>
        <div id="road-inspector-fields" class="road-grid"></div>
        <p id="road-inspector-note" class="road-hint"></p>
        <div class="road-buttons">
          <button id="road-move-here" type="button" title="Move the selection to the map cursor (M)">Move to cursor <kbd>M</kbd></button>
          <button id="road-aim-here" type="button" title="Aim the log tip at the map cursor (T)">Aim tip <kbd>T</kbd></button>
          <button id="road-branch" type="button" hidden>Branch from point</button>
          <button id="road-vertex-add" type="button" title="Insert a point at the cursor on the nearest edge (I)">Add point <kbd>I</kbd></button>
          <button id="road-vertex-remove" type="button" title="Remove the point nearest the cursor (O)">Remove point <kbd>O</kbd></button>
          <button id="road-delete" type="button" title="Delete the selection (Delete)">Delete</button>
        </div>
      </div>
      <div class="road-section">
        <h2>Layers</h2>
        <p id="road-summary" class="road-hint"></p>
        <p id="road-layers" class="road-hint"></p>
        <label class="road-check"><input id="road-natural" type="checkbox"> Natural windfall and stones</label>
        <label class="road-check"><input id="road-grass-on" type="checkbox"> Grass growth</label>
        <div class="road-buttons road-network">
          <button id="road-blank" type="button" title="Replace the roads with none">Blank roads</button>
          <button id="road-default" type="button">Default road</button>
          <button id="road-example" type="button">Junction example</button>
        </div>
        <div id="road-conflicts" class="road-conflicts" aria-live="polite"></div>
      </div>
      <div class="road-section">
        <details>
          <summary>Map controls</summary>
          <p class="road-hint">Drag empty ground to pan. Scroll to zoom. Tool keys: V select, R road, G grass, S soil, L log, B stone, W water, F trees, N landform. On the focused map, arrows move the cursor by 0.5 m (Shift: 2 m). Space places a point or selects. Enter finishes a road or landform. M moves the selection to the cursor, T aims a log tip, [ and ] shrink or grow it, Delete removes it. Ctrl+Z undoes. Escape cancels a stroke, clears the selection, then returns to the walk. Authored lakes (water.lakes) are selected with V: drag the filled square to move, the white one to resize. With a water body selected, drag its corner squares to reshape it, I inserts a point at the cursor, O removes the nearest point; double-click an edge to insert one.</p>
          <p class="road-hint">Water: the red dashed line is the requested perimeter, the solid blue line the fitted shore. Zones: pools (blue), floating mat, hollows, lawns, hummocks (brown), lagg (grey-blue); lakes show water, shallows, beach and reeds. Red crosses mark where a road, the central spruce or another body moved the shore.</p>
          <p class="road-hint">The dashed circle protects the central spruce. Keep road edges at least 2 m from the stem. Grey shapes are the natural logs and stones of the current world. Dashed ones make room for your placed items when you apply.</p>
        </details>
      </div>
    </aside>
    <div class="road-map-wrap">
      <svg id="road-map" tabindex="0" role="application" aria-label="Ground survey map. Arrow keys move the cursor, Space places or selects, Enter finishes a road or landform.">
        <defs>
          <pattern id="road-grid" patternUnits="userSpaceOnUse" x="0" y="0">
            <path fill="none" stroke="#99a390" stroke-width=".7" vector-effect="non-scaling-stroke"/>
          </pattern>
          <pattern id="road-hatch" patternUnits="userSpaceOnUse" width=".6" height=".6" patternTransform="rotate(45)">
            <path d="M0,0V.6" stroke="#6f8c56" stroke-width=".12"/>
          </pattern>
        </defs>
        <rect id="road-base" fill="#e8e8d8" stroke="#89977b" vector-effect="non-scaling-stroke"/>
        <g id="road-soil"></g>
        <g id="road-water"></g>
        <g id="road-landforms"></g>
        <g id="road-lakes"></g>
        <path id="road-contours" fill="none" stroke="#b3baa0" stroke-width=".9" vector-effect="non-scaling-stroke"/>
        <rect id="road-grid-tile" fill="url(#road-grid)"/>
        <g id="road-grass"></g>
        <g id="road-tree-areas"></g>
        <g id="road-trees" fill="#768f72" opacity=".8"></g>
        <g id="road-edges"></g>
        <g id="road-nodes"></g>
        <g id="road-natural-props" opacity=".5"></g>
        <g id="road-props"></g>
        <g id="road-placed-trees"></g>
        <g id="road-selection"></g>
        <g id="road-preview"></g>
        <g id="road-hero"></g>
        <g id="road-cursor"></g>
      </svg>
      <span id="road-map-key" class="road-map-key">↑ −Z</span>
      <div class="road-map-nav">
        <button id="road-zoom-in" type="button" aria-label="Zoom in">+</button>
        <button id="road-zoom-out" type="button" aria-label="Zoom out">−</button>
        <button id="road-fit" type="button" aria-label="Fit network to map">Fit</button>
      </div>
      <output class="road-map-readout" id="road-position" aria-live="off"></output>
    </div>`;
  const trigger = document.createElement('button');
  trigger.id = 'road-editor-open';
  trigger.type = 'button';
  trigger.textContent = 'Edit ground';
  trigger.title = 'Map editor for roads, grass, soil, logs, stones, trees and water';
  document.body.append(trigger, panel);
  const el = key => panel.querySelector('#road-' + key);
  const map = el('map'), extent = app.world.extent, widthInput = el('width');
  const defaultFor = doc => defaultRoadNetwork(doc.seed ?? settings.seed, extent);
  const roadsFor = doc => doc.roads ?? (settings.road === false ? emptyRoadNetwork() : defaultFor(doc));
  const draft = new GroundDraft({document: groundDocument, roads: validateRoadNetwork(initialRoads ?? roadsFor(readDocument(groundDocument)))});
  const stems = app.world.trees.map(t => ({x: t.x, z: t.z, r: .5 * t.scale}));
  let knots = [], selected = null, mode = 'draw', logButt = null, conflicts = [];
  // Water bodies and tree polygons share the same perimeter gesture.
  // Water's transient fit follows the draft while an inspector field is dragged.
  let controlIndex = 0;
  let perimeterKnots = [], liveDoc = null, waterView = {doc: null, fits: new Map(), ms: 0};
  const waterPreview = createWaterPreview(settings);
  let cursor = [0, 0], center = [0, 0], span = extent * 1.12, units = .05;
  let playing = false, busy = false, drag = null, openedOnce = false;
  const say = (text, error = false) => {
    el('status').textContent = text;
    el('status').dataset.error = String(error);
  };
  const recover = fn => async (...args) => {
    if (busy) return;
    try { await fn(...args); } catch (error) { say(error.message || String(error), true); }
  };
  const on = (id, fn) => el(id).addEventListener('click', recover(fn));
  const value = key => el(key).valueAsNumber;
  const treeAction = () => el('trees-action').value;
  const drawingPolygon = () => mode === 'water' || (mode === 'trees' && treeAction() !== 'tree');
  const grassAmount = () => el('grass-mode').value === 'cover' ? {cover: value('grass-amount') / 100} : {density: value('grass-amount')};
  const options = layer => layer === 'grass' ? {...grassAmount(), radius: value('grass-radius'), feather: value('grass-feather')}
    : layer === 'soil' ? {material: el('soil-material').value, strength: value('soil-strength'), radius: value('soil-radius'), feather: value('soil-feather')}
    : layer === 'log' ? {diameter: value('log-diameter'), type: el('log-type').value, decay: +el('log-decay').value}
    : {diameter: value('stone-diameter'), moss: value('stone-moss')};

  // Map items: groundEdits lists lake/pond bodies as 'lake' items too; here
  // they belong to the Water layer, so only authored water.lakes remain.
  const authoredItems = () => draft.items().filter(i => i.layer !== 'lake' || i.source === 'lakes');
  const describeGrass = o => o.cover !== undefined ? `Cover ${Math.round(100 * o.cover)}%` : `× ${o.density} natural`;
  // Final grass cover of the draft's grass rules on the built terrain.
  let probeCache = {section: null, probe: null};
  function grassProbe() {
    const api = app.world.inspection.ground.grass;
    if (!api?.probe || !grassEnabled(draft.document)) return null;
    const section = draft.document.grass;
    if (probeCache.section !== section || !probeCache.probe) probeCache = {section, probe: api.probe(section)};
    return probeCache.probe;
  }
  function regionCover(item) {
    const probe = grassProbe();
    if (!probe) return null;
    const core = Math.max(.2, item.radius - item.feather), n = 9;
    let sum = 0, count = 0, lo = 1, hi = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const dx = (2 * i / (n - 1) - 1) * core, dz = (2 * j / (n - 1) - 1) * core;
      if (dx * dx + dz * dz > core * core) continue;
      const v = probe(item.x + dx, item.z + dz);
      sum += v; count++; lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    return count ? {mean: sum / count, lo, hi} : null;
  }
  function terrain() {
    const base = el('base');
    for (const [k,v] of Object.entries({x:-extent/2,y:-extent/2,width:extent,height:extent})) base.setAttribute(k,v);
    el('contours').setAttribute('d', terrainContours(app.world.inspection.ground.height, extent));
    el('trees').replaceChildren(...app.world.trees.slice(1).map(tree =>
      xml('circle', {cx:tree.x, cy:tree.z, r:Math.max(.25, .6 * tree.scale)})));
    const protection = xml('circle', {r:2, fill:'none', stroke:'#47634e', 'stroke-dasharray':'4 4',
      'vector-effect':'non-scaling-stroke'});
    const stem = xml('circle', {r:.27, fill:'#284b35'});
    const label = xml('text', {id:'road-hero-name',fill:'#304c3b','paint-order':'stroke',stroke:'#e8e8d8',
      'stroke-linejoin':'round'}, 'Central spruce');
    el('hero').replaceChildren(protection, stem, label);
  }
  let coverageCache = {props: null, cover: null};
  // Log footprint boxes come from a worker; the preview completes when they
  // arrive, so editing never waits for log geometry.
  const boxes = new Map(), waiting = new Set();
  let boxWorker = null;
  function logBoxes(spec) {
    const key = logShapeKey(spec);
    if (boxes.has(key)) return boxes.get(key);
    if (!waiting.has(key) && typeof Worker !== 'undefined') {
      waiting.add(key);
      if (!boxWorker) {
        boxWorker = new Worker(new URL('./props/coverageWorker.js', import.meta.url), {type: 'module'});
        boxWorker.onmessage = ({data}) => {
          waiting.delete(data.key);
          boxes.set(data.key, data.boxes ?? []);
          if (!waiting.size && panel.open) { coverageCache = {props: null, cover: null}; drawNatural(); }
        };
      }
      const {a, b, ...shape} = spec;
      boxWorker.postMessage({key, spec: shape});
    }
    return null;
  }
  // Natural props as built in the current world, for context. Pieces that
  // placed items displace are drawn dashed: Apply leaves them out.
  function drawNatural() {
    const ground = app.world.inspection.ground;
    const own = new Set(authoredItems().map(item => item.id));
    const props = draft.document.props;
    if (coverageCache.props !== props)
      coverageCache = {props, cover: props ? documentCoverage(draft.document.seed ?? settings.seed, props, logBoxes) : null};
    const cover = coverageCache.cover;
    const out = [];
    const gone = {fill: 'none', stroke: '#9b4a2c', 'stroke-dasharray': '3 2', 'vector-effect': 'non-scaling-stroke', 'stroke-width': 1.2};
    if (naturalProps(draft.document)) {
      for (const log of ground.logs ?? []) if (!own.has(log.id)) {
        const a = [log.start[0], log.start[2]], b = [log.end[0], log.end[2]];
        const covered = cover?.logCovered(log.centerline ?? []);
        const shape = xml('path', {d: pathData([a, b]), stroke: '#7d7867', 'stroke-width': 2 * log.radius, 'stroke-linecap': 'round',
          fill: 'none', opacity: covered ? .35 : 1});
        shape.append(xml('title', {}, `Natural log ${log.id}${covered ? ' — makes room for a placed item' : ''}`));
        out.push(shape);
        if (covered) out.push(xml('path', {d: pathData([a, b]), ...gone}));
      }
      for (const stone of ground.stones ?? []) if (!own.has(stone.id)) {
        const covered = cover?.stoneCovered({x: stone.pos[0], z: stone.pos[2], d: 2 * stone.radius});
        const shape = xml('circle', {cx: stone.pos[0], cy: stone.pos[2], r: stone.radius, fill: '#8f8d84', opacity: covered ? .35 : 1});
        shape.append(xml('title', {}, `Natural stone ${stone.id}${covered ? ' — makes room for a placed item' : ''}`));
        out.push(shape);
        if (covered) out.push(xml('circle', {cx: stone.pos[0], cy: stone.pos[2], r: stone.radius, ...gone}));
      }
    }
    el('natural-props').replaceChildren(...out);
  }

  function fit() {
    // Centre a local imported plan at a useful drawing scale even when
    // the surrounding stand spans hundreds of metres.
    const network = draft.roads;
    let loX=network.edges.length ? Infinity : -extent/2;
    let hiX=-loX,loZ=loX,hiZ=hiX;
    const include = (x, z, r) => {
      loX=Math.min(loX,x-r); hiX=Math.max(hiX,x+r); loZ=Math.min(loZ,z-r); hiZ=Math.max(hiZ,z+r);
    };
    for (const edge of network.edges) for (const [x,z] of edge.points) include(x, z, edge.width/2);
    for (const item of authoredItems()) {
      if (item.centerline) for (const [x, z] of item.centerline) include(x, z, 2);
      else if (item.polygon) for (const [x, z] of item.polygon) include(x, z, 0);
      else include(item.x, item.z, item.r ?? item.radius ?? item.diameter ?? 1);
    }
    for (const {body} of listWater(draft.document)) for (const [x, z] of body.perimeter) include(x, z, 4);
    const rect=map.getBoundingClientRect(), short=Math.max(1,Math.min(rect.width,rect.height));
    center=[(loX+hiX)/2,(loZ+hiZ)/2];
    span=Math.max(6,1.18*Math.max((hiX-loX)*short/Math.max(1,rect.width),(hiZ-loZ)*short/Math.max(1,rect.height)));
    layout();
  }

  function layout() {
    if (!panel.open) return;
    const rect=map.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    units=span/Math.min(rect.width,rect.height);
    const w=units*rect.width, h=units*rect.height, x=center[0]-w/2, z=center[1]-h/2;
    map.setAttribute('viewBox', [x,z,w,h].join(' '));
    const gridStep = 2 ** Math.round(Math.log2(units * 60));
    el('map-key').textContent = `↑ −Z　·　${gridStep} m grid`;
    const grid=el('grid'), tile=el('grid-tile');
    grid.setAttribute('width',gridStep); grid.setAttribute('height',gridStep);
    grid.firstElementChild.setAttribute('d',`M${gridStep},0H0V${gridStep}`);
    for (const [key,val] of Object.entries({x,y:z,width:w,height:h})) tile.setAttribute(key,val);
    const label=el('hero-name');
    if (label) {
      label.setAttribute('font-size',units*12);
      label.setAttribute('x',.27+4*units); label.setAttribute('y',-.27-3*units);
      label.setAttribute('stroke-width',units*3);
    }
    drawNodes();
    drawWater();
    drawSelection();
    drawCursor();
  }
  function drawNodes() {
    const network = draft.roads, nodes = roadJunctions(network);
    el('nodes').replaceChildren(...nodes.map(node => {
      const [x,z] = node.point;
      const dot=xml('circle', {cx:x,cy:z,r:units*5,fill:'#fffbe5',stroke:'#324c3c',
        'stroke-width':units*2});
      dot.append(xml('title', {}, `${node.kind} · ${node.edges.length} edges`));
      return dot;
    }));
    const edgeCount=network.edges.length, nodeCount=nodes.length;
    el('summary').textContent = `${edgeCount} ${edgeCount===1?'edge':'edges'} · ${nodeCount} ${nodeCount===1?'junction':'junctions'}` +
      (draft.document.roads ? '' : ' · scene default');
  }
  function drawEdges() {
    const network = draft.roads, roads = el('edges'), elements = [];
    const chosen = selected?.layer === 'road' ? selected.id : null;
    // Stroke all casings before the surfaces so shared nodes read as a single bed.
    for (const border of [true,false]) for (const edge of network.edges) {
      elements.push(xml('path', {d:pathData(edge.points),fill:'none',
        stroke:border?'#83785d':chosen===edge.id?'#efb25e':'#d7c299',
        'stroke-width':edge.width+(border ? .085 : 0),'stroke-linejoin':'round','stroke-linecap':'round'}));
    }
    for (const edge of network.edges) elements.push(xml('path', {d:pathData(edge.points),fill:'none',
      stroke:chosen===edge.id?'#774300':'#998662', 'stroke-width':1,'stroke-dasharray':'5 5',
      'vector-effect':'non-scaling-stroke'}));
    roads.replaceChildren(...elements);
    drawNodes();
  }
  const flagged = item => conflicts.some(c => c.id === item.id && c.layer === item.layer);
  function regionShape(item) {
    const g = xml('g', {'data-layer': item.layer, 'data-id': item.id});
    const bad = '#b2361b';
    if (item.layer === 'soil') {
      const color = SOIL_COLORS[item.material];
      g.append(xml('circle', {cx: item.x, cy: item.z, r: item.radius, fill: color, opacity: .22 * (item.strength ?? 1)}),
        xml('circle', {cx: item.x, cy: item.z, r: Math.max(.01, item.radius - item.feather), fill: color, opacity: .3 * (item.strength ?? 1)}),
        xml('circle', {cx: item.x, cy: item.z, r: item.radius, fill: 'none', stroke: color, 'stroke-width': 1.2,
          'stroke-dasharray': '6 3', 'vector-effect': 'non-scaling-stroke'}));
    } else {
      const clearing = item.cover !== undefined ? item.cover < .15 : item.density < .5;
      const strength = item.cover !== undefined ? .05 + .4 * item.cover : Math.min(.45, .12 + .1 * item.density);
      g.append(xml('circle', {cx: item.x, cy: item.z, r: item.radius,
        fill: clearing ? 'url(#road-hatch)' : '#5d8f3a', opacity: clearing ? .8 : strength}),
        xml('circle', {cx: item.x, cy: item.z, r: Math.max(.01, item.radius - item.feather), fill: 'none', stroke: '#4c7a33',
          'stroke-width': 1, 'stroke-dasharray': '2 3', 'vector-effect': 'non-scaling-stroke'}),
        xml('circle', {cx: item.x, cy: item.z, r: item.radius, fill: 'none', stroke: flagged(item) ? bad : '#4c7a33',
          'stroke-width': 1.4, 'vector-effect': 'non-scaling-stroke'}));
    }
    g.append(xml('title', {}, `${LAYER_NAMES[item.layer]} ${item.id}`));
    return g;
  }
  function propShape(item) {
    const g = xml('g', {'data-layer': item.layer, 'data-id': item.id});
    const bad = flagged(item);
    if (item.layer === 'log') {
      const {butt, tip} = logEnds(item);
      const along = [tip[0] - butt[0], tip[1] - butt[1]].map(v => v / item.length), side = [-along[1], along[0]];
      const r0 = item.radius, r1 = .4 * item.radius;
      const outline = [[butt[0] + side[0] * r0, butt[1] + side[1] * r0], [tip[0] + side[0] * r1, tip[1] + side[1] * r1],
        [tip[0] - side[0] * r1, tip[1] - side[1] * r1], [butt[0] - side[0] * r0, butt[1] - side[1] * r0]];
      if (item.butt === 'uprooted') g.append(xml('ellipse', {cx: butt[0], cy: butt[1], rx: plateRadius(item.radius) * .45,
        ry: plateRadius(item.radius), transform: `rotate(${Math.atan2(along[1], along[0]) * 180 / Math.PI} ${butt[0]} ${butt[1]})`,
        fill: '#6e5236', opacity: .75}));
      g.append(xml('path', {d: pathData(outline) + 'Z', fill: '#7a5532', stroke: bad ? '#b2361b' : '#3e2a17',
        'stroke-width': bad ? 2.5 : 1, 'vector-effect': 'non-scaling-stroke'}),
        xml('circle', {cx: butt[0], cy: butt[1], r: r0, fill: '#c49a69', stroke: '#3e2a17', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke'}));
    } else {
      g.append(xml('circle', {cx: item.x, cy: item.z, r: item.diameter / 2, fill: item.diameter >= .45 ? '#77786f' : '#9a9a90',
        stroke: bad ? '#b2361b' : '#3d3f38', 'stroke-width': bad ? 2.5 : 1, 'vector-effect': 'non-scaling-stroke'}));
    }
    g.append(xml('title', {}, `${LAYER_NAMES[item.layer]} ${item.id}`));
    return g;
  }
  const LAKE_FILL = {humic: '#5d6f62', clear: '#6f9fae', bogpool: '#3f4a3c'};
  function lakeShape(item) {
    const g = xml('g', {'data-layer': 'lake', 'data-id': item.id});
    const d = pathData([...item.outline, item.outline[0]]);
    g.append(xml('path', {d, fill: LAKE_FILL[item.optics] ?? LAKE_FILL.humic, opacity: .55}),
      xml('path', {d, fill: 'none', stroke: '#2b4f5e', 'stroke-width': 1.4, 'vector-effect': 'non-scaling-stroke'}),
      xml('title', {}, `Lake ${item.id}`));
    return g;
  }
  function treeShape(item, attrs) {
    if (item.polygon) return xml('path', {d: pathData(item.polygon) + 'Z', ...attrs});
    return xml('circle', {cx: item.x, cy: item.z, r: item.r ?? Math.max(.45, .6 * (item.scale ?? 1)), ...attrs});
  }
  function treeOverlay(item) {
    const clear = item.layer === 'tree-exclusion', tree = item.layer === 'tree';
    const color = clear ? '#aa592d' : '#2d6744';
    const shape = treeShape(item, {'data-layer': item.layer, 'data-id': item.id,
      fill: color, 'fill-opacity': tree ? .95 : .18, stroke: color,
      'stroke-dasharray': clear ? '5 3' : 'none', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke'});
    shape.append(xml('title', {}, LAYER_NAMES[item.layer] + ' ' + item.id));
    return shape;
  }
  function landformOverlay(item) {
    const authored = authoredSpline(item).points;
    const group = xml('g', {'data-layer': 'landform', 'data-id': item.id});
    group.append(xml('path', {d: pathData(authored), fill: 'none', stroke: '#745038',
      'stroke-dasharray': '5 3', 'stroke-width': 1.8, 'vector-effect': 'non-scaling-stroke'}), xml('title', {}, item.id));
    return group;
  }
  function drawLayers() {
    const items = authoredItems();
    if (draft.document.landforms?.length) waterFits();
    const forms = items.filter(i => i.layer === 'landform');
    const relief = forms.length ? landformReliefLayer(waterView.landforms, waterView.uncutHeight, xml) : [];
    el('landforms').replaceChildren(...relief, ...forms.map(landformOverlay));
    el('tree-areas').replaceChildren(...items.filter(i => i.layer === 'tree-region' || i.layer === 'tree-exclusion').map(treeOverlay));
    el('placed-trees').replaceChildren(...items.filter(i => i.layer === 'tree').map(treeOverlay));
    el('lakes').replaceChildren(...items.filter(i => i.layer === 'lake').map(lakeShape));
    el('soil').replaceChildren(...items.filter(i => i.layer === 'soil').map(regionShape));
    el('grass').replaceChildren(...items.filter(i => i.layer === 'grass').map(regionShape));
    el('props').replaceChildren(...items.filter(i => i.layer === 'log' || i.layer === 'stone').map(propShape));
  }
  // Water bodies: the preview refits only bodies whose spec changed.
  const waterDoc = () => liveDoc ?? draft.document;
  function waterFits() {
    const doc = waterDoc();
    if (waterView.doc !== doc) {
      try { const pv = waterPreview(doc); waterView = {doc, ...pv, error: pv.roadError}; }
      catch (error) { waterView = {doc, fits: new Map(), ms: 0, error: error.message}; }
    }
    return waterView.fits;
  }
  function drawWater() {
    el('water').replaceChildren(...waterLayer({specs: listWater(waterDoc()), fits: waterFits(), zones: el('water-zones').checked,
      selected: selected?.layer === 'water' ? selected.id : null, units}));
  }
  let waterFrame = 0;
  const drawWaterSoon = () => { if (!waterFrame) waterFrame = requestAnimationFrame(() => { waterFrame = 0; drawWater(); waterNote(); }); };
  const waterOptions = type => ({optics: {preset: NEW_WATER_OPTICS[type]}, ...(type === 'bog'
    ? {pools: {coverage: clamp((value('water-coverage') || 0) / 100, 0, .95)}, zones: {laggWidth: clamp(value('water-lagg') || 0, 0, 30)}, marginTrees: NEW_BOG_MARGIN_TREES}
    : {depth: clamp(value('water-depth') || (type === 'pond' ? 1 : 2.5), .2, 30)})});
  function finishWater() {
    if (perimeterKnots.length < 3) { say('A water body needs at least 3 points.', true); return; }
    const type = el('water-type').value;
    const {doc, id} = placeWater(draft.document, {type, perimeter: perimeterKnots, ...waterOptions(type)}, draft.baseline);
    draft.commit(doc, draft.roads, `Placed ${id}`);
    perimeterKnots = []; selected = {layer: 'water', id}; redraw();
    const fit = waterFits().get(id);
    say(fit ? describeFit(fit) + '.' : `Placed ${id}.`, !!fit && !fit.report.feasible);
    map.focus();
  }
  function finishPolygon() {
    if (mode === 'water') { finishWater(); return; }
    if (!drawingPolygon()) return;
    if (perimeterKnots.length < 3) { say('Place at least three boundary points.', true); return; }
    const layer = treeAction();
    const spec = {polygon: perimeterKnots.map(p => p.map(v => Math.round(v * 100) / 100))};
    if (layer === 'tree-region') spec.density = value('trees-density');
    const id = draft.place(layer, spec);
    perimeterKnots = []; selected = {layer, id}; redraw();
    say(`Placed ${id}. Apply to plant the stand.`); map.focus();
  }
  function commitWater(id, doc, labelText = `Edited ${id}`) {
    liveDoc = null;
    draft.commit(doc, draft.roads, labelText); redraw();
  }
  function waterNote() {
    const item = selectedItem();
    if (item?.layer !== 'water' || el('inspector').hidden) return;
    const fit = item.fit, r = fit?.report;
    const lines = [];
    if (waterView.error) lines.push('⚠ ' + waterView.error);
    if (fit) {
      lines.push(describeFit(fit) + '.');
      if (r.reasons.length) lines.push(r.reasons.join(' '));
      if (r.conflicts.length) lines.push('⚠ ' + r.conflicts.map(c => `${c.kind} ${c.id}: ${c.reason}`).join('; ') + '.');
      lines.push(`Preview ${Math.round(waterView.ms)} ms. Drag the corner squares to reshape, the filled square to move.`);
    }
    el('inspector-note').textContent = lines.join(' ');
    el('inspector-note').dataset.error = String(!!(fit && (!r.feasible || r.conflicts.length)));
  }
  function waterInspector(item) {
    const fields = el('inspector-fields'), body = item.body, type = item.type, fit = item.fit;
    el('inspector-title').textContent = `${WATER_NAMES[type]} ${item.id}`;
    const nodes = [];
    const patchFor = (key, v) => key === 'seed' ? {seed: Math.round(clamp(v, 0, 2147483647))} : key === 'coverage' ? {pools: {coverage: v / 100}}
      : key === 'lagg' ? {zones: {laggWidth: v}} : key === 'mat' ? {zones: {matWidth: v}} : key === 'hummock' ? {zones: {hummockiness: v}}
      : key === 'margin' ? {marginTrees: v} : {[key]: v};
    const num = (key, text, val, attrs = {}, toPatch = v => patchFor(key, v)) => {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      labelNode.append(text + ' ');
      const input = document.createElement('input');
      const shown = val === undefined || val === null || !Number.isFinite(+val) ? '' : String(+(+val).toFixed(3));
      Object.assign(input, {type: 'number', step: attrs.step ?? .1, value: shown, id: 'road-sel-' + key});
      if (attrs.blank) input.placeholder = attrs.placeholder ?? 'auto';
      for (const k of ['min', 'max']) if (attrs[k] !== undefined) input[k] = attrs[k];
      // A blank optional field removes its value (null); typing refits live
      // (no history entry); leaving the field commits.
      const read = () => attrs.blank && input.value === '' ? null : input.valueAsNumber;
      input.addEventListener('input', () => {
        const v = read();
        if (v !== null && !Number.isFinite(v)) return;
        try { liveDoc = updateWater(draft.document, item.id, toPatch(v), draft.baseline); drawWaterSoon(); }
        catch { /* out of range while typing */ }
      });
      input.addEventListener('change', recover(() => {
        liveDoc = null;
        const v = read();
        if (v !== null && !Number.isFinite(v)) throw new Error('Enter a number.');
        commitWater(item.id, updateWater(draft.document, item.id, toPatch(v), draft.baseline));
        say(`Updated ${item.id}.`);
      }));
      labelNode.append(input);
      nodes.push(labelNode);
    };
    const choice = (key, text, options, current, patch) => {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      const select = document.createElement('select');
      for (const [k, v] of options) select.append(new Option(v, k, false, k === current));
      select.id = 'road-sel-' + key;
      select.addEventListener('change', recover(() => { commitWater(item.id, updateWater(draft.document, item.id, patch(select.value), draft.baseline)); say(`Updated ${item.id}.`); }));
      labelNode.append(text + ' ', select);
      nodes.push(labelNode);
    };
    // Shown values are what the fit uses: the generator's resolved defaults.
    const R = resolveWaterSpec({...body, type});
    choice('type', 'Type', Object.entries(WATER_NAMES), type, v => ({type: v}));
    num('seed', 'Seed', body.seed ?? 0, {min: 0, step: 1});
    if (type === 'bog') {
      num('coverage', 'Open water (%)', 100 * R.pools.coverage, {min: 0, max: 95, step: 5});
      num('lagg', 'Lagg width (m)', R.zones.laggWidth, {min: 0, max: 30, step: .5});
      num('mat', 'Mat width (m)', R.zones.matWidth, {min: .2, max: 6, step: .1});
      num('hummock', 'Hummockiness', R.zones.hummockiness, {min: 0, max: 1, step: .1});
      num('margin', 'Margin trees (0–1)', R.marginTrees, {min: 0, max: 1, step: .05});
    } else {
      num('depth', 'Depth (m)', R.depth, {min: .2, max: 30, step: .1});
      choice('profile', 'Basin', [['shelf', 'Shelf'], ['bowl', 'Bowl'], ['steep', 'Steep']], R.profile, v => ({profile: v}));
    }
    // Water optics of the surface (all types; t57 presets).
    choice('optics', 'Optics', Object.entries(LAKE_OPTICS), R.optics.preset, v => ({optics: {preset: v}}));
    // Level: fitted by default; pinning keeps it while the perimeter changes.
    const pin = document.createElement('label');
    pin.className = 'road-check';
    const box = document.createElement('input');
    Object.assign(box, {type: 'checkbox', checked: 'level' in body, id: 'road-sel-pin'});
    box.addEventListener('change', recover(() => {
      const level = fit && Number.isFinite(fit.level) ? Math.round(fit.level * 1000) / 1000 : 0;
      commitWater(item.id, updateWater(draft.document, item.id, {level: box.checked ? level : null}, draft.baseline));
      say(box.checked ? `Level of ${item.id} pinned at ${m(level)}.` : `Level of ${item.id} is fitted again.`);
    }));
    pin.append(box, ' Pin water level');
    nodes.push(pin);
    if ('level' in body) num('level', 'Level (m)', body.level, {min: -1e4, max: 1e4, step: .01});
    // Registered sections (src/waterControls.js): the shore and its dressing.
    for (const provider of waterControls(type)) {
      const head = document.createElement('p');
      head.className = 'road-hint';
      head.style.gridColumn = '1 / -1';
      head.style.margin = '8px 0 0';
      head.textContent = provider.label;
      nodes.push(head);
      try {
        provider.build(body, {type, fit,
          num: (key, text, val, attrs, toPatch) => num(provider.id + '-' + key, text, val, attrs, toPatch),
          choice: (key, text, options, current, toPatch) => choice(provider.id + '-' + key, text, options, current, toPatch),
          add: node => nodes.push(node)});
      } catch (error) { head.textContent += ' — ' + error.message; }
    }
    fields.replaceChildren(...nodes);
    waterNote();
  }
  // Square handles and dimension labels for the selected item.
  function handlesOf(item) {
    if (!item) return [];
    if (item.layer === 'landform') return item.centerline.map((at, i) => ({name: 'v' + i, at}));
    if (isTreeLayer(item.layer)) {
      const centre = {name: 'body', at: [item.x, item.z]};
      if (item.polygon) return [centre, ...item.polygon.map((at, i) => ({name: 'v' + i, at}))];
      if (item.r) return [centre, {name: 'radius', at: [item.x + item.r, item.z]}];
      return [centre];
    }
    if (item.layer === 'grass' || item.layer === 'soil') return [
      {name: 'body', at: [item.x, item.z]}, {name: 'radius', at: [item.x + item.radius, item.z]},
      {name: 'feather', at: [item.x - item.radius + item.feather, item.z]}];
    if (item.layer === 'stone') return [{name: 'body', at: [item.x, item.z]}, {name: 'size', at: [item.x + item.diameter / 2, item.z]}];
    if (item.layer === 'water') return [...item.perimeter.map((p, i) => ({name: 'v' + i, at: p})), {name: 'body', at: [item.x, item.z]}];
    if (item.layer === 'lake') return [{name: 'body', at: [item.x, item.z]}, {name: 'radius', at: [item.x + item.radius, item.z]}];
    const {butt, tip} = logEnds(item);
    return [{name: 'butt', at: butt}, {name: 'tip', at: tip}, {name: 'body', at: [(butt[0] + tip[0]) / 2, (butt[1] + tip[1]) / 2]}];
  }
  function label(at, text, dy = -10) {
    return xml('text', {x: at[0] + 7 * units, y: at[1] + dy * units, 'font-size': 12 * units, fill: '#1f2d25', 'paint-order': 'stroke',
      stroke: '#fbfaf0', 'stroke-width': 3 * units, 'stroke-linejoin': 'round', class: 'road-dim'}, text);
  }
  function drawSelection() {
    const item = selectedItem(), parts = [];
    if (item) {
      const outline = {fill: 'none', stroke: '#1c63a6', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke'};
      if (item.layer === 'landform') {
        controlIndex = clamp(controlIndex, 0, item.centerline.length - 1);
        parts.push(xml('path', {d: pathData(authoredSpline(item).points), ...outline}));
        parts.push(label(item.centerline[controlIndex], 'Point ' + (controlIndex + 1) + ' · ' + m(resolveLandform(item).depths[controlIndex]), 18));
      } else if (isTreeLayer(item.layer)) {
        parts.push(treeShape(item, outline));
        if (item.layer === 'tree-region') parts.push(label([item.x, item.z], item.density + ' stems / 100 m²', 20));
      } else if (item.layer === 'water') {
        const r = item.fit?.report;
        parts.push(label([item.x, item.z], `${item.id} · ${WATER_NAMES[item.type]}` + (r?.feasible ? ` · level ${m(r.level)}` : ''), -12),
          label([item.x, item.z], `${Math.round(perimeterArea(item.perimeter))} m² drawn` + (r?.feasible ? ` → ${Math.round(r.fitted.area)} m² fitted` : ' · not feasible'), 22));
      } else if (item.layer === 'log') {
        const {butt, tip} = logEnds(item);
        parts.push(xml('path', {d: pathData([butt, tip]), ...outline, 'stroke-dasharray': '4 3'}));
        parts.push(label(butt, 'butt ⌀ ' + m(2 * item.radius)), label(tip, 'tip'),
          label([(butt[0] + tip[0]) / 2, (butt[1] + tip[1]) / 2], m(item.length) + ' long', 16));
      } else if (item.layer === 'lake') {
        parts.push(xml('path', {d: pathData([...item.outline, item.outline[0]]), ...outline}));
        parts.push(label([item.x + item.radius, item.z], 'r ' + m(item.radius)),
          label([item.x, item.z], `${item.depth !== undefined ? 'depth ' + m(item.depth) : 'depth auto'} · ${item.level !== undefined ? 'level ' + m(item.level) : 'level auto'}`, 18));
      } else {
        const r = item.radius ?? item.diameter / 2;
        parts.push(xml('circle', {cx: item.x, cy: item.z, r, ...outline}));
        if (item.layer === 'stone') parts.push(label([item.x + r, item.z], '⌀ ' + m(item.diameter)));
        else {
          parts.push(xml('path', {d: pathData([[item.x, item.z], [item.x + r, item.z]]), ...outline, 'stroke-width': 1}));
          parts.push(label([item.x + r, item.z], 'r ' + m(r)), label([item.x - r + item.feather, item.z], 'feather ' + m(item.feather), 18));
        }
      }
      if (item.layer !== 'water') parts.push(label([item.x, item.z], item.layer === 'grass' ? item.id + ' · ' + describeGrass(item) : item.id, item.layer === 'log' ? 30 : -24));
      for (const h of handlesOf(item)) {
        const s = 4.5 * units;
        parts.push(xml('rect', {x: h.at[0] - s, y: h.at[1] - s, width: 2 * s, height: 2 * s, fill: h.name === 'body' || (item.layer === 'landform' && h.name === 'v' + controlIndex) ? '#1c63a6' : '#fff',
          stroke: '#1c63a6', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke', 'data-handle': h.name, class: 'road-handle'}));
      }
    }
    el('selection').replaceChildren(...parts);
  }
  function snap() {
    // Limit automatic snapping at wide map scales; zoom for finer control.
    return clamp(units * 11, .16, .8);
  }
  function nearest() {
    return mode === 'landform' ? snapLandform(draft.document.landforms, cursor, el('landform-type').value)
      : snapRoadPoint(draft.roads, cursor, snap());
  }

  function drawCursor() {
    const road = mode === 'draw', hit = road || mode === 'landform' ? nearest() : {kind: 'free', point: cursor}, p = hit.point;
    const width=widthInput.valueAsNumber>0 ? widthInput.valueAsNumber : 3;
    const parts=[];
    let note = names[hit.kind];
    if (mode === 'landform') {
      note = hit.kind === 'branch' ? 'Join ' + hit.id : 'Centreline point';
      if (knots.length) {
        const points = Math.hypot(p[0] - knots.at(-1)[0], p[1] - knots.at(-1)[1]) > .02 ? [...knots, p] : knots;
        const line = points.length > 1 ? smoothLine(points, .5).points : points;
        parts.push(xml('path', {d: pathData(line), fill: 'none', stroke: '#745038',
          'stroke-dasharray': '6 3', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke'}));
        for (const [x, z] of knots) parts.push(xml('circle', {cx: x, cy: z, r: units * 3.5, fill: '#745038'}));
      }
    }
    if (road && knots.length) {
      const points=previewRoad(draft.roads,[...knots,cursor],snap());
      if (points.length>1) {
        parts.push(xml('path',{d:pathData(points),fill:'none',stroke:'#c1792b',opacity:.43,
          'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round'}));
        parts.push(xml('path',{d:pathData(points),fill:'none',stroke:'#80410c','stroke-width':1.6,
          'stroke-dasharray':'5 4','vector-effect':'non-scaling-stroke'}));
      }
      for (const [x,z] of knots) parts.push(xml('circle',{cx:x,cy:z,r:units*3.5,fill:'#fff8e4',
        stroke:'#85440f','stroke-width':units*1.6}));
    }
    const ghost = {fill: 'none', stroke: '#2b5a77', 'stroke-width': 1.2, 'stroke-dasharray': '4 3', 'vector-effect': 'non-scaling-stroke'};
    if (mode === 'grass' || mode === 'soil') {
      const o = options(mode);
      if (o.radius > 0) parts.push(xml('circle', {cx: p[0], cy: p[1], r: o.radius, ...ghost}),
        xml('circle', {cx: p[0], cy: p[1], r: Math.max(.01, o.radius - Math.min(o.radius, o.feather || 0)), ...ghost, 'stroke-dasharray': '1 3'}));
      note = `${mode === 'grass' ? describeGrass(o) : SUBSTRATES[o.material]} · r ${m(o.radius || 0)}`;
      if (mode === 'grass') {
        const probe = grassProbe();
        if (probe) note += ` · cover here now ${Math.round(100 * probe(p[0], p[1]))}%`;
      }
    } else if (mode === 'stone') {
      const d = clamp(value('stone-diameter') || .8, ...LIMITS.stoneDiameter);
      parts.push(xml('circle', {cx: p[0], cy: p[1], r: d / 2, ...ghost}));
      note = `${d >= .45 ? 'Boulder' : 'Stone'} ⌀ ${m(d)}`;
    } else if (mode === 'trees' && treeAction() === 'tree') {
      parts.push(xml('circle', {cx: p[0], cy: p[1], r: .6, ...ghost}));
      note = 'Standing spruce';
    } else if (drawingPolygon()) {
      const name = mode === 'water' ? WATER_NAMES[el('water-type').value] : LAYER_NAMES[treeAction()];
      const fill = mode === 'water' ? '#5b9bd5' : treeAction() === 'tree-region' ? '#2d6744' : '#aa592d';
      if (perimeterKnots.length) {
        const closing = perimeterKnots.length >= 3 && Math.hypot(p[0] - perimeterKnots[0][0], p[1] - perimeterKnots[0][1]) <= 8 * units;
        const ring = closing ? perimeterKnots : [...perimeterKnots, p];
        parts.push(xml('path', {d: pathData([...ring, ring[0]]), fill, 'fill-opacity': .15, stroke: '#a33a2a', 'stroke-width': 1.4,
          'stroke-dasharray': '5 4', 'vector-effect': 'non-scaling-stroke'}));
        for (const [x, z] of perimeterKnots) parts.push(xml('circle', {cx: x, cy: z, r: units * 3.5, fill: '#fff', stroke: '#a33a2a', 'stroke-width': units * 1.6}));
        if (closing) parts.push(xml('circle', {cx: perimeterKnots[0][0], cy: perimeterKnots[0][1], r: units * 7, fill: 'none', stroke: '#a33a2a', 'stroke-width': units * 2}));
        note = `${name} · ${perimeterKnots.length} points · ${Math.round(perimeterArea(ring))} m²` + (closing ? ' · click to close' : '');
      } else note = `${name} · first perimeter point`;
    } else if (mode === 'log') {
      if (logButt) {
        const pose = logFromEnds(logButt, p), tip = logEnds(pose).tip;
        parts.push(xml('path', {d: pathData([logButt, tip]), fill: 'none', stroke: '#7a5532', opacity: .55,
          'stroke-width': value('log-diameter') || .44, 'stroke-linecap': 'round'}),
          xml('circle', {cx: logButt[0], cy: logButt[1], r: units * 4, fill: '#c49a69', stroke: '#3e2a17', 'stroke-width': units * 1.5}),
          label(logButt, 'butt'), label(tip, m(pose.length) + (pose.clamped ? ' (3–20 m)' : '')));
        note = `Tip · ${m(pose.length)} long`;
      } else note = 'Butt (root end)';
    }
    el('preview').replaceChildren(...parts);
    const [x,z]=p, color=hit.kind==='free'?'#3a5146':'#95571b', r=units*7;
    const mark=hit.kind==='free' ? xml('path',{d:`M${x-r},${z}h${2*r}M${x},${z-r}v${2*r}`}) :
      xml('circle',{cx:x,cy:z,r});
    mark.setAttribute('fill','none'); mark.setAttribute('stroke',color); mark.setAttribute('stroke-width',units*1.8);
    el('cursor').replaceChildren(mark);
    el('position').textContent=`X ${x.toFixed(1)} m   Z ${z.toFixed(1)} m   ·   ${note}`;
  }
  function selectedItem() {
    if (!selected || selected.layer === 'road') return null;
    if (selected.layer === 'water') {
      const at = findWater(waterDoc(), selected.id);
      if (!at) return null;
      const [x, z] = centroid(at.body.perimeter);
      return {layer: 'water', id: at.id, type: at.type, body: at.body, perimeter: at.body.perimeter, x, z, fit: waterFits().get(at.id)};
    }
    const item = draft.item(selected);
    return item ? {layer: selected.layer, ...item} : null;
  }
  const describeConflict = c => c.with === 'road'
    ? `${c.id} reaches ${m(c.overlap)} into road ${c.edge}`
    : `${c.id} overlaps a standing spruce by ${m(c.overlap)}`;
  function drawConflicts() {
    conflicts = draft.conflicts(stems);
    const box = el('conflicts');
    const water = [];
    for (const [id, fit] of waterFits()) {
      if (!fit.report.feasible) water.push({id, text: `${id}: no feasible ${fit.type} here`});
      for (const c of fit.report.conflicts) water.push({id, text: `${id}: ${c.reason}`});
    }
    const waterButtons = water.slice(0, 6).map(w => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'road-conflict'; b.textContent = w.text;
      b.addEventListener('click', recover(() => { select({layer: 'water', id: w.id}, true); }));
      return b;
    });
    if (!conflicts.length) {
      if (!water.length) { box.replaceChildren(); return; }
      const head = document.createElement('p');
      head.className = 'road-warn';
      head.textContent = `Water fit: ${water.length} ${water.length === 1 ? 'note' : 'notes'} (the shore was moved to a feasible place):`;
      box.replaceChildren(head, ...waterButtons); return;
    }
    const head = document.createElement('p');
    head.className = 'road-warn';
    head.textContent = `${conflicts.length} placement ${conflicts.length === 1 ? 'conflict' : 'conflicts'} — kept as placed; select to correct:`;
    const list = conflicts.slice(0, 6).map(c => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'road-conflict'; b.textContent = describeConflict(c);
      b.addEventListener('click', recover(() => { select({layer: c.layer, id: c.id}, true); }));
      return b;
    });
    box.replaceChildren(head, ...list, ...waterButtons);
  }
  function inspector() {
    const box = el('inspector'), fields = el('inspector-fields');
    const edge = selected?.layer === 'road' ? draft.roads.edges.find(e => e.id === selected.id) : null;
    const item = selectedItem();
    box.hidden = !edge && !item;
    el('move-here').hidden = !item; el('aim-here').hidden = item?.layer !== 'log';
    const line = item?.layer === 'landform';
    el('vertex-add').hidden = el('vertex-remove').hidden = !line && item?.layer !== 'water';
    el('vertex-remove').disabled = line && item.centerline.length <= 2;
    el('branch').hidden = !line || !['ravine', 'gully'].includes(item.type) || item.enabled === false;
    el('delete').disabled = !edge && !item;
    if (edge) {
      let length = 0;
      for (let i = 1; i < edge.points.length; i++) length += Math.hypot(edge.points[i][0]-edge.points[i-1][0], edge.points[i][1]-edge.points[i-1][1]);
      el('inspector-title').textContent = `Road edge ${edge.id}`;
      fields.replaceChildren();
      el('inspector-note').textContent = `${length.toFixed(1)} m long · ${edge.width} m wide.`;
      return;
    }
    if (!item) return;
    if (item.layer === 'water') { waterInspector(item); return; }
    el('inspector-title').textContent = `${LAYER_NAMES[item.layer]} ${item.id}`;
    if (item.layer === 'landform') {
      waterFits();
      landformInspector({item, index: controlIndex, fields, el, xml, recover, field: waterView.landforms, height: waterView.cutHeight,
        setIndex(i) { controlIndex = i; drawSelection(); inspector(); },
        preview(patch) {
          liveDoc = patch ? updateItem(draft.document, selected, patch, draft.baseline) : null;
          drawLayers(); drawWater();
          return waterView;
        },
        commit(patch) { liveDoc = null; commitUpdate(selected, patch); }});
      return;
    }
    const rows = [];
    const num = (key, text, val, attrs = {}) => rows.push({key, text, val, attrs});
    if (item.layer === 'log') {
      const {butt, tip} = logEnds(item);
      num('bx', 'Butt X (m)', butt[0]); num('bz', 'Butt Z (m)', butt[1]);
      num('tx', 'Tip X (m)', tip[0]); num('tz', 'Tip Z (m)', tip[1]);
      num('length', 'Length (m)', item.length, {min: 3, max: 20});
      num('diameter', 'Butt diameter (m)', +(2 * item.radius).toFixed(2), {min: .16, max: .9, step: .02});
    } else if (item.layer === 'lake') {
      num('x', 'Centre X (m)', item.x); num('z', 'Centre Z (m)', item.z);
      num('radius', 'Mean radius (m)', item.radius, {min: 2, max: 40, step: .5});
      num('depth', 'Max depth (m, blank = auto)', item.depth ?? NaN, {min: .2, max: 12, step: .1, blank: true});
      num('level', 'Water level (m, blank = auto)', item.level ?? NaN, {step: .05, blank: true});
    } else {
      num('x', 'X (m)', item.x); num('z', 'Z (m)', item.z);
      if (isTreeLayer(item.layer)) {
        if (item.layer === 'tree') num('scale', 'Tree scale', item.scale ?? 1, {min: .05, max: 2, step: .05});
        if (item.layer === 'tree-region') num('density', 'Stems / 100 m²', item.density, {min: 0, max: 100, step: .1});
        if (item.r) num('r', 'Radius (m)', item.r, {min: .01, step: .1});
      } else if (item.layer === 'stone') {
        num('diameter', 'Diameter (m)', item.diameter, {min: .05, max: 1.6, step: .05});
        num('moss', 'Moss (0–1)', item.moss ?? .4, {min: 0, max: 1, step: .1});
      } else {
        num('radius', 'Radius (m)', item.radius, {min: .25, step: .25});
        num('feather', 'Feather (m)', item.feather, {min: 0, max: item.radius, step: .25});
        if (item.layer === 'grass') {
          if (item.cover !== undefined) num('cover', 'Cover (%)', 100 * item.cover, {min: 0, max: 100, step: 5});
          else num('density', '× natural growth', item.density, {min: 0, step: .1});
        }
        else num('strength', 'Strength', item.strength ?? 1, {min: 0, max: 1, step: .05});
      }
    }
    const nodes = rows.map(({key, text, val, attrs}) => {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      labelNode.append(text + ' ');
      const input = document.createElement('input');
      Object.assign(input, {type: 'number', step: attrs.step ?? .1, value: Number.isFinite(+val) ? String(+(+val).toFixed(3)) : '', id: 'road-sel-' + key});
      if (attrs.blank) input.placeholder = attrs.placeholder ?? 'auto';
      for (const k of ['min', 'max']) if (attrs[k] !== undefined) input[k] = attrs[k];
      input.addEventListener('change', recover(() => {
        const v = input.valueAsNumber;
        if (!Number.isFinite(v) && !(attrs.blank && input.value === '')) throw new Error('Enter a number in metres.');
        const cur = selectedItem();
        let patch;
        if (cur.layer === 'log') {
          const ends = logEnds(cur);
          patch = key === 'bx' ? {butt: [v, ends.butt[1]]} : key === 'bz' ? {butt: [ends.butt[0], v]}
            : key === 'tx' ? {tip: [v, ends.tip[1]]} : key === 'tz' ? {tip: [ends.tip[0], v]} : {[key]: v};
        } else patch = {[key]: key === 'cover' ? v / 100 : v};
        commitUpdate(selected, patch);
      }));
      labelNode.append(input);
      return labelNode;
    });
    if (item.layer === 'soil' || item.layer === 'log') {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      const select = document.createElement('select');
      const choices = item.layer === 'soil' ? Object.entries(SUBSTRATES) : [['snapped', 'Snapped'], ['uprooted', 'Uprooted']];
      labelNode.append(item.layer === 'soil' ? 'Substrate ' : 'Butt end ');
      for (const [k, v] of choices) select.append(new Option(v, k, false, k === (item.material ?? item.butt)));
      select.id = 'road-sel-kind';
      select.addEventListener('change', recover(() => commitUpdate(selected, item.layer === 'soil' ? {material: select.value} : {type: select.value})));
      labelNode.append(select);
      nodes.push(labelNode);
    }
    if (item.layer === 'lake') {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      const select = document.createElement('select');
      for (const [k, v] of Object.entries(LAKE_OPTICS)) select.append(new Option(v, k, false, k === item.optics));
      select.id = 'road-sel-optics';
      select.addEventListener('change', recover(() => commitUpdate(selected, {optics: select.value})));
      labelNode.append('Water ', select);
      nodes.push(labelNode);
    }
    if (item.layer === 'grass') {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      const select = document.createElement('select');
      select.append(new Option('Target cover', 'cover', false, item.cover !== undefined),
        new Option('× natural growth', 'density', false, item.cover === undefined));
      select.id = 'road-sel-mode';
      select.addEventListener('change', recover(() => {
        const mean = regionCover(item)?.mean;
        commitUpdate(selected, select.value === 'cover' ? {cover: mean ?? .7} : {density: 1});
      }));
      labelNode.append('Grass ', select);
      nodes.unshift(labelNode);
    }
    if (item.layer === 'log') {
      const labelNode = document.createElement('label');
      labelNode.className = 'road-field';
      const select = document.createElement('select');
      for (let d = 1; d <= 5; d++) select.append(new Option(String(d), String(d), false, d === item.decay));
      select.id = 'road-sel-decay';
      select.addEventListener('change', recover(() => commitUpdate(selected, {decay: +select.value})));
      labelNode.append('Decay (1–5) ', select);
      nodes.push(labelNode);
    }
    fields.replaceChildren(...nodes);
    const mine = conflicts.filter(c => c.id === item.id && c.layer === item.layer);
    const cover = item.layer === 'grass' ? regionCover(item) : null;
    el('inspector-note').textContent = mine.length ? '⚠ ' + mine.map(describeConflict).join('; ') + '. Drag or move it clear.' :
      (cover ? `Resulting cover in the core: mean ${Math.round(100 * cover.mean)}%, ${Math.round(100 * cover.lo)}–${Math.round(100 * cover.hi)}% (this draft on the built terrain; roads and stems still exclude). ` : '') +
      (isTreeLayer(item.layer) ? (item.polygon ? 'Drag a corner to reshape the polygon. Drag the middle to move it.' : 'Drag the middle to move. Apply to update the stand.') :
      item.layer === 'log' ? 'Drag the butt or tip squares to re-aim; drag the middle to move.' :
      item.layer === 'lake' ? 'Drag the filled square to move, the white square to resize. Blank level: 10 cm below the lowest natural bank.' :
      'Drag the filled square to move, the white squares to resize.');
    el('inspector-note').dataset.error = String(!!mine.length);
  }
  function layersSummary() {
    const items = authoredItems(), count = layer => items.filter(i => i.layer === layer).length;
    const water = listWater(draft.document), kinds = WATER => water.filter(w => w.type === WATER).length;
    el('layers').textContent = `Grass areas ${count('grass')} · soil areas ${count('soil')} · logs ${count('log')} · stones ${count('stone')}` +
      (count('landform') ? ` · landforms ${count('landform')}` : '') +
      (draft.document.trees ? ` · tree regions ${count('tree-region')} · placed trees ${count('tree')} · tree clearings ${count('tree-exclusion')}` : '') +
      ` · water: ${kinds('lake')} lakes, ${kinds('bog')} bogs, ${kinds('pond')} ponds` + (count('lake') ? `, ${count('lake')} authored lake outlines` : '');
    el('natural').checked = naturalProps(draft.document);
    el('grass-on').checked = grassEnabled(draft.document);
    el('grass-on').disabled = settings.grass === false;
  }
  function controls() {
    for (const id of Object.keys(TOOLS)) {
      const button = el(id === 'draw' || id === 'select' ? id : 'tool-' + id);
      button.setAttribute('aria-pressed', mode === id);
      el('opts-' + id)?.toggleAttribute('hidden', mode !== id);
    }
    widthInput.disabled = mode !== 'draw';
    el('tool-hint').textContent = TOOLS[mode].hint;
    el('finish').hidden = mode !== 'draw' && mode !== 'landform';
    el('finish').textContent = mode === 'landform' ? 'Finish landform' : 'Finish road';
    el('finish').title = el('finish').textContent + ' (Enter)';
    el('finish').disabled = knots.length < 2;
    el('water-close').hidden = !drawingPolygon();
    el('trees-action').disabled = mode === 'trees' && !!perimeterKnots.length;
    el('trees-density-field').hidden = treeAction() !== 'tree-region';
    el('water-close').disabled = perimeterKnots.length < 3;
    const type = el('water-type').value;
    for (const span of panel.querySelectorAll('#road-opts-water [data-water]'))
      span.closest('label').hidden = (span.dataset.water === 'bog') !== (type === 'bog');
    el('undo').disabled = !draft.history.length && !knots.length && !logButt && !perimeterKnots.length;
    for (const id of ['apply','save','export']) el(id).disabled = !!knots.length || !!perimeterKnots.length || busy;
    el('close').disabled = busy;
  }
  function redraw() { drawConflicts(); drawEdges(); drawLayers(); drawWater(); drawNatural(); drawSelection(); inspector(); layersSummary(); drawCursor(); controls(); }
  function replaceRoads(next) {
    draft.setRoads(next); knots = []; if (selected?.layer === 'road') selected = null; redraw();
  }
  function select(ref, reveal = false) {
    controlIndex = 0;
    selected = ref;
    const item = selectedItem();
    if (reveal && item) {
      center = [item.x, item.z];
      layout();
    }
    redraw();
    if (item) say(`Selected ${LAYER_NAMES[item.layer].toLowerCase()} ${item.id}.`);
  }
  function commitUpdate(ref, patch) {
    draft.update(ref, patch); redraw();
    say(`Updated ${ref.id}.`);
  }
  function chooseMode(next) {
    if (knots.length && next!==mode) { say('Finish this stroke, or press Escape on the map to discard its points.'); return; }
    if (perimeterKnots.length && next!==mode) { say('Close this perimeter (Enter), or press Escape on the map to discard its points.'); return; }
    mode=next; logButt=null;
    if (next === 'landform') selected = null;
    if (next === 'draw' && selected?.layer !== 'road') selected = null;
    redraw();
    say(mode==='draw'?'Ready to place a point.':mode==='select'?'Choose an item or a road edge.':TOOLS[mode].hint.split('. ')[0] + '.');
    map.focus();
  }
  // Topmost authored item under a point: stones, logs, then areas.
  function itemAt(p, tolerance = 6 * units) {
    const items = authoredItems();
    let best = null, score = Infinity;
    const consider = (item, distance, rank) => { if (distance <= 0 && rank + distance < score) { score = rank + distance; best = item; } };
    for (const item of items) {
      if (item.layer === 'landform') {
        const hit = nearestOnLine(authoredSpline(item).points, ...p);
        consider(item, hit.d - tolerance - .25, 120);
      } else if (isTreeLayer(item.layer)) {
        if (item.layer === 'tree') consider(item, Math.hypot(p[0] - item.x, p[1] - item.z) - .6 * (item.scale ?? 1) - tolerance, 1);
        else {
          const radial = item.polygon ? 0 : Math.hypot(p[0] - item.x, p[1] - item.z) - item.r;
          const boundary = item.polygon ? nearestPerimeterEdge(item.polygon, p).distance : Math.abs(radial);
          if (boundary <= tolerance) consider(item, boundary - tolerance, 200);
          else if (item.polygon ? pointInRing(p, item.polygon) : radial < 0)
            consider(item, -1, item.layer === 'tree-exclusion' ? 1003 : 1004);
        }
      } else if (item.layer === 'stone') consider(item, Math.hypot(p[0] - item.x, p[1] - item.z) - item.diameter / 2 - tolerance, 0);
      else if (item.layer === 'log') {
        const {butt, tip} = logEnds(item), dx = tip[0] - butt[0], dz = tip[1] - butt[1], l = dx * dx + dz * dz;
        const t = l ? clamp(((p[0] - butt[0]) * dx + (p[1] - butt[1]) * dz) / l, 0, 1) : 0;
        consider(item, Math.hypot(p[0] - butt[0] - t * dx, p[1] - butt[1] - t * dz) - item.radius - tolerance, 100);
      } else consider(item, (Math.hypot(p[0] - item.x, p[1] - item.z) - item.radius) / item.radius, 1000);
    }
    const fits = waterFits();
    for (const w of listWater(waterDoc())) {
      const fit = fits.get(w.id);
      if (pointInRing(p, w.body.perimeter) || (fit?.outline.length && pointInRing(p, fit.outline))) consider({layer: 'water', id: w.id}, -.5, 2000);
    }
    return best ? {layer: best.layer, id: best.id} : null;
  }
  function roadAt(p) {
    let nearestEdge=null, best=Infinity;
    for (const edge of draft.roads.edges) {
      const hit=snapRoadPoint({version:1,edges:[edge]},p,edge.width/2+snap());
      const distance=Math.hypot(hit.point[0]-p[0], hit.point[1]-p[1]);
      if (hit.kind!=='free' && distance<best) {best=distance; nearestEdge=edge;}
    }
    return nearestEdge;
  }
  function handleAt(p) {
    const item = selectedItem();
    if (!item) return null;
    for (const h of handlesOf(item).reverse()) if (Math.max(Math.abs(h.at[0] - p[0]), Math.abs(h.at[1] - p[1])) <= 7 * units) return h.name;
    return null;
  }
  function place() {
    if (mode==='select') {
      const hit = itemAt(cursor);
      if (hit) { select(hit); return; }
      // Select anywhere on the road surface, including wide roads.
      const edge = roadAt(cursor);
      selected = edge ? {layer: 'road', id: edge.id} : null;
      if (edge) {
        const points=edge.points;
        let length=0;
        for (let i=1;i<points.length;i++) length+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);
        say(`Selected ${edge.id} · ${length.toFixed(1)} m long · ${edge.width} m wide.`);
      } else say('Choose an item or a point on a road.');
      redraw(); return;
    }
    if (mode === 'grass' || mode === 'soil' || mode === 'stone') {
      const id = draft.place(mode, {...options(mode), x: cursor[0], z: cursor[1]});
      selected = {layer: mode, id}; redraw();
      say(`Placed ${id}. Drag its squares to adjust, or click again to place another.`);
      return;
    }
    if (mode === 'trees' && treeAction() === 'tree') {
      const id = draft.place('tree', {x: Math.round(cursor[0] * 100) / 100, z: Math.round(cursor[1] * 100) / 100});
      selected = {layer: 'tree', id}; redraw();
      say(`Placed ${id}. Apply to update the stand.`); return;
    }
    if (drawingPolygon()) {
      const p = [...cursor];
      if (perimeterKnots.length >= 3 && Math.hypot(p[0] - perimeterKnots[0][0], p[1] - perimeterKnots[0][1]) <= 8 * units) { finishPolygon(); return; }
      const last = perimeterKnots.at(-1);
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < .05) return;
      perimeterKnots.push(p);
      say(`${perimeterKnots.length} perimeter ${perimeterKnots.length === 1 ? 'point' : 'points'}. ${perimeterKnots.length < 3 ? 'Place another.' : 'Enter or a click on the first point closes it.'}`);
      drawCursor(); controls(); return;
    }
    if (mode === 'log') {
      if (!logButt) { logButt = [...cursor]; drawCursor(); controls(); say('Butt placed. Click where the tip should lie.'); return; }
      const pose = logFromEnds(logButt, cursor);
      const id = draft.place('log', {...options('log'), butt: logButt, tip: cursor});
      logButt = null; selected = {layer: 'log', id}; redraw();
      say(`Placed ${id}, ${m(pose.length)} long${pose.clamped ? ' (logs are 3–20 m)' : ''}.`);
      return;
    }
    const point=nearest().point;
    const last=knots.at(-1);
    if (last && Math.hypot(point[0]-last[0],point[1]-last[1])<.05) return;
    knots.push(point);
    say(`${knots.length} ${knots.length===1?'point':'points'} placed. ${knots.length<2?'Place another point.':'Add a bend or press Enter to finish.'}`);
    drawCursor(); controls();
  }
  function finish() {
    if (drawingPolygon()) { finishPolygon(); return; }
    if (knots.length < 2) return;
    if (mode === 'landform') {
      const type = el('landform-type').value;
      const id = draft.place('landform', {type, centerline: knots, depth: value('landform-depth')});
      knots = []; mode = 'select'; controlIndex = 0;
      select({layer: 'landform', id}); map.focus();
      return;
    }
    replaceRoads(addRoad(draft.roads,knots,widthInput.valueAsNumber,snap()));
    say('Road added. Draw another or apply the network.'); map.focus();
  }
  function undo() {
    if (knots.length) { knots.pop(); drawCursor(); controls(); say('Removed the last point.'); }
    else if (perimeterKnots.length) { perimeterKnots.pop(); drawCursor(); controls(); say('Removed the last perimeter point.'); }
    else if (logButt) { logButt = null; drawCursor(); controls(); say('Log start discarded.'); }
    else if (draft.history.length) {
      const label = draft.undo();
      liveDoc = null;
      if (selected && (selected.layer === 'water' ? !findWater(draft.document, selected.id) : selected.layer !== 'road' ? !draft.item(selected)
        : !draft.roads.edges.some(e => e.id === selected.id))) selected = null;
      redraw(); say(label?.startsWith('Road') || label === 'Load' ? 'Restored the previous network.' : `Undid: ${label}.`);
    }
  }
  function remove() {
    if (!selected) return;
    if (selected.layer === 'road') {
      replaceRoads({...draft.roads,edges:draft.roads.edges.filter(edge=>edge.id!==selected.id)});
      say('Edge deleted.'); return;
    }
    const id = selected.id;
    if (selected.layer === 'water') commitWater(id, removeWater(draft.document, id, draft.baseline), `Removed ${id}`);
    else draft.remove(selected);
    selected = null; redraw(); say(`Deleted ${id}. Undo restores it.`);
  }
  // Keyboard and button edits of the selection relative to the map cursor.
  function moveHere() {
    const item = selectedItem();
    if (!item) return;
    if (item.layer === 'water') commitWater(item.id, moveWater(draft.document, item.id, [cursor[0] - item.x, cursor[1] - item.z], draft.baseline), `Moved ${item.id}`);
    else if (item.layer === 'log') {
      const {butt, tip} = logEnds(item);
      draft.update(selected, {butt: cursor, tip: [tip[0] + cursor[0] - butt[0], tip[1] + cursor[1] - butt[1]]});
    } else draft.update(selected, {x: cursor[0], z: cursor[1]});
    redraw(); say(`Moved ${item.id} to the cursor.`);
  }
  function vertexAdd() {
    const item = selectedItem();
    if (item?.layer === 'landform') {
      const {patch, index} = insertLandformPoint(item, cursor);
      controlIndex = index; commitUpdate(selected, patch);
      return;
    }
    if (item?.layer !== 'water') return;
    const edge = nearestPerimeterEdge(item.perimeter, cursor);
    commitWater(item.id, insertWaterVertex(draft.document, item.id, edge.index, cursor, draft.baseline), `Added a point to ${item.id}`);
    say(`Added a perimeter point to ${item.id} (${item.perimeter.length + 1} points).`);
  }
  function vertexRemove() {
    const item = selectedItem();
    if (item?.layer === 'landform') {
      const nearest = item.centerline.reduce((best, p, i, ps) =>
        Math.hypot(p[0] - cursor[0], p[1] - cursor[1]) < Math.hypot(ps[best][0] - cursor[0], ps[best][1] - cursor[1]) ? i : best, 0);
      commitUpdate(selected, removeLandformPoint(item, nearest));
      return;
    }
    if (item?.layer !== 'water') return;
    let index = 0, best = Infinity;
    item.perimeter.forEach((p, i) => { const d = Math.hypot(p[0] - cursor[0], p[1] - cursor[1]); if (d < best) { best = d; index = i; } });
    commitWater(item.id, removeWaterVertex(draft.document, item.id, index, draft.baseline), `Removed a point of ${item.id}`);
    say(`Removed point ${index + 1} of ${item.id}.`);
  }
  function aimHere() {
    const item = selectedItem();
    if (item?.layer !== 'log') return;
    draft.update(selected, {tip: cursor}); redraw(); say(`Aimed ${item.id}: ${m(draft.item(selected).length)} long.`);
  }
  function resize(factor) {
    const item = selectedItem();
    if (!item) return;
    if (item.layer === 'landform') {
      const depth = resolveLandform(item).depths.map(d => clamp(d * factor, .3, 4));
      commitUpdate(selected, {depth}); return;
    }
    if (item.layer === 'water') {
      const perimeter = item.perimeter.map(([x, z]) => [item.x + (x - item.x) * factor, item.z + (z - item.z) * factor]);
      commitWater(item.id, updateWater(draft.document, item.id, {perimeter}, draft.baseline), `Resized ${item.id}`);
      return;
    }
    if (isTreeLayer(item.layer)) {
      const patch = item.polygon ? {polygon: item.polygon.map(([x, z]) => [item.x + (x - item.x) * factor, item.z + (z - item.z) * factor])}
        : item.r ? {r: item.r * factor} : {scale: clamp((item.scale ?? 1) * factor, .05, 2)};
      commitUpdate(selected, patch); return;
    }
    const patch = item.layer === 'stone' ? {diameter: item.diameter * factor} : item.layer === 'log' ? {diameter: 2 * item.radius * factor}
      : item.layer === 'lake' ? {radius: item.radius * factor}
      : {radius: item.radius * factor, feather: item.feather * factor};
    commitUpdate(selected, patch);
  }
  function zoom(factor, anchor=center) {
    const next=clamp(span*factor,4,Math.max(2048,span));
    center=center.map((v,i)=>anchor[i]+(v-anchor[i])*next/span); span=next; layout();
  }
  const pointAt = e => {
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(map.getScreenCTM().inverse());
    return [p.x,p.y];
  };
  // Drag gestures: a handle or a selected-tool item edits; empty ground pans.
  function dragPatch(item, handle, p, origin) {
    const dx = p[0] - origin[0], dz = p[1] - origin[1];
    if (item.layer === 'landform' && handle !== 'body') {
      const i = Number(handle.slice(1));
      const point = i === 0 || i === item.centerline.length - 1
        ? snapLandform(draft.document.landforms, p, item.type, item.id).point : p;
      return {centerline: item.centerline.map((knot, j) => j === i ? [...point] : knot)};
    }
    if (item.layer === 'log') {
      const {butt, tip} = logEnds(item);
      if (handle === 'butt') return {butt: p, tip};
      if (handle === 'tip') return {butt, tip: p};
      return {butt: [butt[0] + dx, butt[1] + dz], tip: [tip[0] + dx, tip[1] + dz]};
    }
    if (handle === 'body') return {x: item.x + dx, z: item.z + dz};
    const reach = Math.hypot(p[0] - item.x, p[1] - item.z);
    if (isTreeLayer(item.layer)) {
      if (item.r) return {r: Math.max(.01, reach)};
      return {polygon: item.polygon.map((vertex, i) => 'v' + i === handle ? p.map(v => Math.round(v * 100) / 100) : vertex)};
    }
    if (handle === 'size') return {diameter: 2 * reach};
    if (item.layer === 'lake') return {radius: Math.max(2, reach)};
    if (handle === 'radius') return {radius: Math.max(.25, reach), feather: Math.min(item.feather, Math.max(.25, reach))};
    return {feather: clamp(item.radius - reach, 0, item.radius)};
  }
  map.addEventListener('pointerdown', e => {
    if (busy || (e.button!==0 && e.button!==1)) return;
    map.focus({preventScroll:true}); map.setPointerCapture(e.pointerId);
    cursor = pointAt(e);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,center:[...center],pan:e.button===1};
    if (e.button !== 0 || knots.length || logButt || perimeterKnots.length) return;
    let handle = handleAt(cursor), ref = selected;
    if (!handle && mode === 'select') {
      const hit = itemAt(cursor);
      if (hit) { ref = hit; handle = 'body'; if (selected?.id !== hit.id || selected?.layer !== hit.layer) select(hit); }
    }
    if (handle?.startsWith('v') && ref?.layer === 'landform') {
      controlIndex = Number(handle.slice(1)); drawSelection(); inspector();
    }
    if (handle) Object.assign(drag, {edit: {ref, handle, item: selectedItem(), origin: [...cursor], from: draft.snapshot()}});
  });
  map.addEventListener('pointermove', e => {
    if (busy) return;
    cursor=pointAt(e);
    if (drag && drag.id===e.pointerId) {
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if (Math.hypot(dx,dy)>4) drag.moved = true;
      if (drag.edit && drag.moved) {
        // Preview without a history entry; the release commits one edit.
        const {ref, handle, item, origin, from} = drag.edit;
        if (item.layer === 'water') {
          const dx = cursor[0] - origin[0], dz = cursor[1] - origin[1];
          try {
            drag.edit.doc = handle === 'body' ? moveWater(from.document, ref.id, [dx, dz], draft.baseline)
              : setWaterVertex(from.document, ref.id, +handle.slice(1), [...cursor], draft.baseline);
          } catch { return; }
          draft.document = drag.edit.doc;
          drawSelection(); drawWaterSoon();
          el('position').textContent = `X ${cursor[0].toFixed(1)} m   Z ${cursor[1].toFixed(1)} m   ·   ${handle === 'body' ? 'moving' : 'perimeter point ' + (+handle.slice(1) + 1)} · refit ${Math.round(waterView.ms)} ms`;
          return;
        }
        try { drag.edit.doc = updateItem(from.document, ref, dragPatch(item, handle, cursor, origin), draft.baseline); }
        catch (error) { say(error.message, true); return; }
        draft.document = drag.edit.doc;
        drawLayers(); drawSelection();
        const now = selectedItem();
        if (now.layer === 'landform') inspector();
        el('position').textContent = `X ${cursor[0].toFixed(1)} m   Z ${cursor[1].toFixed(1)} m   ·   ` +
          (now.layer === 'landform' || isTreeLayer(now.layer) ? now.id : now.layer === 'log' ? `${m(now.length)} long` : now.layer === 'stone' ? `⌀ ${m(now.diameter)}` : now.layer === 'lake' ? `r ${m(now.radius)}` : `r ${m(now.radius)} · feather ${m(now.feather)}`);
        return;
      }
      if (drag.moved && !drag.edit) drag.pan = true;
      if (drag.pan) {
        center=[drag.center[0]-dx*units,drag.center[1]-dy*units]; layout();
      }
    }
    drawCursor();
  });
  map.addEventListener('pointerup', e => {
    if (!drag || drag.id!==e.pointerId) return;
    const {edit, pan, moved} = drag; drag=null;
    cursor=pointAt(e);
    if (edit) {
      if (edit.doc) {
        draft.document = edit.from.document;
        draft.commit(edit.doc, draft.roads, `Edited ${edit.ref.id}`, edit.from);
        redraw();
        const now = selectedItem();
        say(`${edit.handle === 'body' ? 'Moved' : 'Adjusted'} ${now.id}.`);
      }
      return;
    }
    if (!pan) recover(place)();
  });
  map.addEventListener('lostpointercapture',()=>{
    if (drag?.edit?.doc) { draft.document = drag.edit.from.document; redraw(); }
    drag=null;
  });
  map.addEventListener('wheel',e=>{
    e.preventDefault(); if (!busy) zoom(Math.exp(clamp(e.deltaY*.0015,-1,1)),pointAt(e));
  },{passive:false});
  map.addEventListener('keydown', e => {
    if (busy) return;
    const offsets={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const key = e.key.toLowerCase(), plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    const tool = Object.entries(TOOLS).find(([, t]) => t.key === key)?.[0];
    if (offsets[e.key]) {
      e.preventDefault();
      cursor=cursor.map((v,i)=>Math.round((v+offsets[e.key][i]*(e.shiftKey?2:.5))*100)/100);
      const box=map.viewBox.baseVal;
      if (cursor[0]<box.x || cursor[0]>box.x+box.width || cursor[1]<box.y || cursor[1]>box.y+box.height) {
        center=[...cursor]; layout();
      } else drawCursor();
    } else if (e.key===' ' || e.key==='Enter') {
      e.preventDefault(); if (!e.repeat) recover(e.key===' '?place:finish)();
    } else if (e.key==='Delete') { e.preventDefault(); recover(remove)(); }
    else if (e.key==='Backspace' || ((e.ctrlKey || e.metaKey) && key==='z')) {
      e.preventDefault(); undo();
    } else if (plain && tool) { e.preventDefault(); chooseMode(tool); }
    else if (plain && key === 'm') { e.preventDefault(); recover(moveHere)(); }
    else if (plain && key === 't') { e.preventDefault(); recover(aimHere)(); }
    else if (plain && key === 'i') { e.preventDefault(); recover(vertexAdd)(); }
    else if (plain && key === 'o') { e.preventDefault(); recover(vertexRemove)(); }
    else if (plain && (e.key === '[' || e.key === ']')) { e.preventDefault(); recover(resize)(e.key === ']' ? 1.1 : 1 / 1.1); }
    else if (e.key==='Escape' && (knots.length || logButt || perimeterKnots.length || selected)) {
      e.preventDefault(); e.stopPropagation();
      if (knots.length) { knots=[]; say('Stroke discarded.'); }
      else if (perimeterKnots.length) { perimeterKnots = []; say('Perimeter discarded.'); }
      else if (logButt) { logButt = null; say('Log start discarded.'); }
      else { selected = null; say('Selection cleared. Escape again returns to the walk.'); redraw(); }
      drawCursor(); controls();
    }
  });
  panel.addEventListener('cancel',e=>{ e.preventDefault(); if (!busy) close(); });
  widthInput.addEventListener('input',drawCursor);
  for (const id of ['grass-amount', 'grass-radius', 'grass-feather', 'soil-radius', 'soil-feather', 'stone-diameter', 'log-diameter'])
    el(id).addEventListener('input', drawCursor);
  for (const button of panel.querySelectorAll('[data-cover]')) button.addEventListener('click', () => {
    el('grass-mode').value = 'cover'; grassUnit();
    el('grass-amount').value = button.dataset.cover; drawCursor(); map.focus();
  });
  function grassUnit() {
    const cover = el('grass-mode').value === 'cover';
    el('grass-unit').textContent = cover ? 'Cover (%)' : '× natural';
    Object.assign(el('grass-amount'), cover ? {max: 100, step: 5} : {max: '', step: .1});
  }
  el('grass-mode').addEventListener('change', () => {
    el('grass-amount').value = el('grass-mode').value === 'cover' ? 70 : 1; grassUnit(); drawCursor();
  });
  for (const id of Object.keys(TOOLS)) on(id === 'draw' || id === 'select' ? id : 'tool-' + id, () => chooseMode(id));
  el('landform-type').addEventListener('change', () => {
    el('landform-depth').value = LANDFORM_PRESETS[el('landform-type').value].depth; drawCursor();
  });
  on('branch', () => {
    const item = selectedItem();
    if (item?.layer !== 'landform') return;
    const start = item.centerline[controlIndex];
    chooseMode('landform');
    el('landform-type').value = 'gully'; el('landform-depth').value = LANDFORM_PRESETS.gully.depth;
    knots = [[...start]]; drawCursor(); controls(); map.focus();
    say('Branch starts at ' + item.id + '. Place points away from the join and press Enter.');
  });
  on('finish',finish); on('undo',undo); on('delete',remove);
  on('move-here', moveHere); on('aim-here', aimHere);
  el('trees-action').addEventListener('change', () => { selected = null; redraw(); map.focus(); });
  el('trees-density').addEventListener('input', () => { el('trees-density-value').value = el('trees-density').value; drawCursor(); });
  on('water-close', finishPolygon); on('vertex-add', vertexAdd); on('vertex-remove', vertexRemove);
  map.addEventListener('dblclick', recover(e => {
    if (selectedItem()?.layer !== 'water' || perimeterKnots.length) return;
    cursor = pointAt(e); vertexAdd();
  }));
  el('water-zones').addEventListener('change', () => { drawWater(); map.focus(); });
  el('water-type').addEventListener('change', () => {
    const type = el('water-type').value;
    if (type !== 'bog') el('water-depth').value = type === 'pond' ? 1 : 2.5;
    controls(); drawCursor();
  });
  el('natural').addEventListener('change', recover(() => {
    draft.setNatural(el('natural').checked); redraw();
    say(el('natural').checked ? 'Natural windfall and stones kept beside placed items.' : 'Only placed logs and stones remain.');
  }));
  el('grass-on').addEventListener('change', recover(() => {
    draft.setGrass(el('grass-on').checked); redraw();
    say(el('grass-on').checked ? 'Grass grows on suitable ground.' : 'Grass is off for this document.');
  }));
  on('zoom-in',()=>zoom(.72)); on('zoom-out',()=>zoom(1/.72)); on('fit',fit);
  for (const [key,build] of [['blank',emptyRoadNetwork],['default',()=>defaultFor(draft.document)],['example',exampleRoadNetwork]]) {
    on(key,()=>{
      perimeterKnots = []; replaceRoads(build()); mode='draw'; controls(); fit(); map.focus();
      say(key==='blank'?'Blank network. Place the first point.':'Network loaded into draft.');
    });
  }
  function serialize() { return JSON.stringify(draft.document,null,2); }
  function load(raw) {
    let doc;
    if (Array.isArray(raw?.edges)) doc=readDocument({...draft.document, roads: validateRoadNetwork(raw)});
    else doc=readDocument(raw);
    const next=validateRoadNetwork(roadsFor(doc));
    draft.load(doc, next); knots = []; perimeterKnots = []; logButt = null; selected = null;
    redraw(); fit(); say('Scene document reopened.');
  }
  on('save',()=>{ localStorage.setItem(storageKey,serialize()); say('Draft saved in this browser.'); });
  on('reopen',()=>{
    const saved=localStorage.getItem(storageKey);
    if (!saved) throw new Error('Save a draft in this browser first.');
    load(JSON.parse(saved));
  });
  on('export',()=>{
    const blob=new Blob([serialize()+'\n'],{type:'application/json'});
    const url=URL.createObjectURL(blob), link=document.createElement('a');
    link.href=url; link.download='spruce-ground.json'; link.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000); say('Scene document exported.');
  });
  on('import',()=>el('import-file').click());
  el('import-file').addEventListener('change',recover(async()=>{
    const input=el('import-file'), file=input.files[0]; input.value='';
    if (file) load(JSON.parse(await file.text()));
  }));
  on('apply',async()=>{
    busy=true; controls();
    panel.setAttribute('aria-busy','true');
    const inputs=[...panel.querySelectorAll('button,input,select')];
    const enabled=inputs.filter(input=>!input.disabled);
    enabled.forEach(input=>{input.disabled=true;});
    try {
      say((conflicts.length ? `Rebuilding with ${conflicts.length} flagged placement${conflicts.length === 1 ? '' : 's'} kept as placed…` : 'Rebuilding the playable world…'));
      await paint();
      await apply(draft.roads,draft.document);
      say('Network applied.');
    } finally {
      busy=false; panel.removeAttribute('aria-busy');
      enabled.forEach(input=>{input.disabled=false;}); controls(); layersSummary();
    }
  });
  on('close',close);
  function open() {
    if (panel.open) return;
    playing=app.playing;
    app.stop();
    app.controller?.destroy(); app.controller=null;
    panel.showModal();
    if (!openedOnce) {
      terrain(); fit(); openedOnce=true;
      say('Ready to place a point.');
    }
    redraw(); layout(); map.focus();
  }
  function close() {
    if (!panel.open || busy) return;
    panel.close();
    if (playing) app.start();
    trigger.focus({preventScroll:true});
  }
  trigger.addEventListener('click',open);
  const observer=new ResizeObserver(layout);
  observer.observe(map);
  return {open,close,draft,destroy() {close(); observer.disconnect(); boxWorker?.terminate(); trigger.remove(); panel.remove();}};
}
