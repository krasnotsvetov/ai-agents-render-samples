import {createPlayground} from '../../src/playground.js';
import {exportGroundDocument, importGroundDocument} from '../../src/groundDocument.js';
import {Camera, cross, sub, treeMatrix, unit} from '../../src/engine/math.js';
import {Node} from '../../src/engine/scene.js';

export const overview = {pos: [4, 22, -32], target: [4, 5, 0], fov: 57};

function surveyMesh(app) {
  const vertices = [], indices = [];
  function face(points, color) {
    const normal = unit(cross(sub(points[1], points[0]), sub(points[2], points[0])));
    const first = vertices.length / 12;
    for (const point of points) vertices.push(...point, ...normal, 0, 0, ...color, 4);
    for (let i = 1; i < points.length - 1; i++) indices.push(first, first + i, first + i + 1);
  }
  // An orange surveying prism on a short timber stake. The head's unequal
  // axes make its yaw visible during ordinary game updates.
  const corners = [[-.045, -.045], [.045, -.045], [.045, .045], [-.045, .045]];
  const rim = [[-.22, 0], [0, -.10], [.22, 0], [0, .10]];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const at = ([x, z], y) => [x, y, z];
    face([at(corners[i], -.035), at(corners[i], .94), at(corners[j], .94),
      at(corners[j], -.035)], [.26, .15, .076]);
    face([at(rim[i], 1.08), [0, 1.29, 0], at(rim[j], 1.08)], [.92, .21, .033]);
    face([at(rim[j], 1.08), [0, .86, 0], at(rim[i], 1.08)], [.74, .11, .016]);
  }
  return app.createMesh('Survey stake', new Float32Array(vertices), new Uint16Array(indices));
}

// Game code owns the component and samples the actual ground at its anchor.
// The saved ground document carries its declarative parameters in extras.
export async function createSwitchyard(canvas, input, settings = {}) {
  const document = importGroundDocument(input);
  const marker = document.extras?.surveyMarker;
  if (!marker || ![marker.x, marker.z, marker.phase].every(Number.isFinite))
    throw new TypeError('Expected finite x, z and phase in extras.surveyMarker');
  const camera = new Camera();
  camera.set(overview);
  const app = await createPlayground(canvas, {
    forest: false, trees: 1, disturbance: 1, seed: 1729, ...settings, ground: document
  }, camera);
  try {
    const y = app.world.inspection.ground.height(marker.x, marker.z);
    const node = app.scene.root.add(new Node('survey marker', treeMatrix(marker.x, y, marker.z, marker.phase, 1)));
    const mesh = surveyMesh(app);
    app.scene.addRenderable(node, mesh);
    let lastTime = 0, updates = 0;
    app.scene.addSystem((scene, time) => {
      updates++;
      if (lastTime === time) return;
      lastTime = time;
      node.local.set(treeMatrix(marker.x, y, marker.z, marker.phase + .7 * time, 1));
      scene.invalidate(node);
    });
    await app.frame();
    return {
      app, node,
      get updates() {return updates;},
      save() {return exportGroundDocument(app.world.inspection.ground.document);},
      destroy() {app.destroy();}
    };
  } catch (error) {
    app.destroy();
    throw error;
  }
}
