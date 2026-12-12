import {createSwitchyard} from './host.js';

// Planting influence is a game callback. Reuse these settings when loading a save.
export const sceneSettings = Object.freeze({seed: 1729, disturbance: .65, plantingInfluence: () => .8});

async function open() {
  const response = await fetch(new URL('./ground.json', import.meta.url));
  if (!response.ok) throw new Error('Could not load switchyard/ground.json (' + response.status + ')');
  const game = await createSwitchyard(document.querySelector('canvas'), await response.text(), sceneSettings);
  if (!new URLSearchParams(location.search).has('capture')) game.app.start();
  return game;
}
export const game = open();
game.catch(error => {document.querySelector('#error').textContent = error.message;});
