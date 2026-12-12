import { displaceBark } from './barkRelief.js';

self.onmessage = ({data}) => {
  try {
    const mesh = displaceBark(data.mesh, data.height, data.options);
    self.postMessage({mesh}, [mesh.vertices.buffer, mesh.indices.buffer, mesh.barkOffsets.buffer]);
  } catch (error) {
    self.postMessage({error: error instanceof Error ? error.message : String(error)});
  }
};
