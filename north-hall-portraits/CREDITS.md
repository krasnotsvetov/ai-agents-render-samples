# North Hall · Credits

## Characters and setting

Maeve and Leon are fictional characters created for North Hall. The character meshes, hair guides, clothing, accessories and room geometry were built for this project. The skin maps use the two original generated portrait sheets for Maeve and Leon. Each character has an individual ear and iris map. The room reflection comes from the empty hall. Skin relief and lip detail are procedural. The preview and loading images are renders of the two characters.

## Facial motion

The two silent performances use relative motion cues measured from four uninterrupted passages of [Celebrating Dissent – Interview Marathon part 4 – Inna Shevchenko](https://commons.wikimedia.org/wiki/File:Celebrating_Dissent_-_Interview_Marathon_part_4_-_Inna_Shevchenko.webm), recorded by [De Balie](https://debalie.nl/programma/interview-marathon-30-08-2019/) and licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The motion was edited, retimed, filtered and adapted separately to each fictional character. The shape of the mouth opening drives the jaw. Tongue movement is an estimate based on lip shape and timing. The sample includes numerical animation keys only. No interview frames, audio or facial geometry from the speaker are included.

## Implementation

The browser renderer uses native WebGPU and WGSL. The offline geometry tools used [three.js](https://threejs.org/) for geometry and math. The viewer ships with prebuilt geometry and does not load that library at runtime.
