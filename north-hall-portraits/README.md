# North Hall · Portraits

![Maeve and Leon rendered in North Hall](./preview.jpg)

A real-time WebGPU portrait studio. Explore two fictional characters in the same room, from the silhouette of a haircut down to individual pores. All rendering and interaction run in the browser.

## Run locally

From this directory, start a static server.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [the studio](http://127.0.0.1:8080/) in a WebGPU-capable browser with hardware acceleration enabled. The sample has no build step, package installation or server component. WebGPU requires a secure context such as localhost or HTTPS. Opening the HTML file directly will not work.

To serve a collection of samples, run the same command one level higher and open [the portrait directory](http://127.0.0.1:8080/north-hall-portraits/). The viewer uses relative asset paths.

## Try it

- Select **Maeve** or **Leon**. Drag to orbit and scroll or pinch to zoom. Double-click or press **0** to reset the camera.
- Use **1–8** for Portrait, Eyes, Cheek, Lips, Hair, Nose, Ear and Neck. With the canvas focused, use the arrow keys to orbit and **+** and **−** to zoom. Press **H** to hide or restore the controls.
- In **Looks**, change the hair, accessories and clothing. Try Maeve’s bun in the Ear view or compare Leon’s stubble and clean shave from the Cheek view.
- In **Looks → Glasses**, try the upswept Cherry frame, the wider Cobalt frame or double-bridge Titanium. **Lens tint** ranges from clear to dark. Select Smoke, Amber, Pine or Rose to change the hue. The studio remembers each pair during the session. Copy the address to share the current actor, camera preset, frame and tint.
- In **Skin**, try Clay and Mesh, then compare displacement, pores, sheen and sweat under a moving point light in **Light**.
- In **Physics**, try a wind gust or quick head turn. Compare the settling time of a braid and a short haircut.
- **Conversation** starts automatically when the portrait is ready. Use the switch to pause or resume the silent 12-second loop. Scrub or choose Neutral, Smile or Speech to hold a pose. In Eyes, compare lid tension and brow height. In Lips, rotate slightly below eye level to see the light falling across the teeth and tongue.

## Rendering notes

Each character has a 30 Hz track of facial controls and head angles. The GPU applies the poses to the face, eyelids, eyes, brows and mouth. The neck blends the recorded rotation into the shoulders. During playback, the hair solver uses angular velocity and acceleration from the same track.

The mouth shader estimates how much light reaches each tooth from the moving lip contours. A separate tongue surface bends with the jaw and curls at the tip. The three new frames use separate bridge and temple measurements for each actor. Their parametric meshes are built once when selected. The rims cast opaque shadows. Separate depth maps for the key and point lights let tinted lenses filter the light reaching the skin and eyes. A second colour pass samples the resolved portrait through each lens and adds reflections of the hall and lights.

## Files and hosting

`src/` contains the browser modules and WGSL shaders. The two character directories contain precomputed meshes, fibre guides, expression data, clothing and textures. The room and common material maps live in `assets/hall/`.

Serve the entire directory unchanged. Files ending in `.pack` and `.gzpack` contain gzip streams that the viewer decompresses. Preserve these bytes as ordinary binary files. Avoid mapping those extensions to an automatic `Content-Encoding: gzip` response header.

The studio loads resources from the same origin. It uses no remote rendering, account or API. See [Credits](./CREDITS.md) for asset provenance and motion attribution.
