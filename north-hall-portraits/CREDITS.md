# North Hall · Credits

## Characters and setting

Maeve and Leon are fictional characters created for North Hall. The character meshes, hair guides, clothing, accessories and room geometry were built for this project. The skin maps use the two original generated portrait sheets for Maeve and Leon. Each character has an individual ear and iris map. The room reflection comes from the empty hall. Skin relief and lip detail are procedural. The preview and loading images are renders of the two characters.

## Facial motion

Each silent expression track is built from hand-keyed jaw, lip, eyelid and gaze curves sampled at 30 Hz. A [short conversation on YouTube](https://www.youtube.com/watch?v=2FElIqrgP_w&t=8s) informed the timing of the pause, soft laugh and return to speech. No audio, footage or motion capture from the video is included.

## Implementation

The browser renderer uses native WebGPU and WGSL. The offline geometry tools used [three.js](https://threejs.org/) for geometry and math. The viewer ships with prebuilt geometry and does not load that library at runtime.
