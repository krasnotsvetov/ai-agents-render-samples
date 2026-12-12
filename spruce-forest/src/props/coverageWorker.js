// Footprint boxes of authored logs for the editor's displaced-piece preview,
// off the input thread. Message {key, spec} -> {key, boxes} or {key, error}.
import {logFootprintBoxes} from './layout.js';

self.onmessage = ({data: {key, spec}}) => {
  try { self.postMessage({key, boxes: logFootprintBoxes(spec)}); }
  catch (error) { self.postMessage({key, error: String(error?.message ?? error)}); }
};
