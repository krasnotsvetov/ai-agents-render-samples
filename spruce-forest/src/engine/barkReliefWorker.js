import { displaceBark } from './barkRelief.js';

// Transfers this wood mesh to one short-lived worker. The small height field
// is cloned so subsequent seeded prototypes can use the same decoded scan.
export function refineBarkInWorker(mesh, height, options) {
  if (typeof Worker === 'undefined') {
    return Promise.resolve().then(() => displaceBark(mesh, height, options));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./barkReliefThread.js', import.meta.url), {type:'module'});
    const fail = error => {
      worker.terminate();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    worker.onmessage = ({data}) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.mesh);
    };
    worker.onerror = event => {
      event.preventDefault();
      fail(new Error(event.message || 'Bark relief worker failed'));
    };
    worker.onmessageerror = () => fail(new Error('Could not decode the bark relief worker response'));
    try {
      const transfer = [...new Set([mesh.vertices.buffer, mesh.indices.buffer])];
      worker.postMessage({mesh, height, options}, transfer);
    } catch (error) { fail(error); }
  });
}
