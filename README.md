# Laser Photo Lab

Prepare photos for laser engraving in your browser. Choose a material, set the finished size and resolution, preview the engraving, and export a ready-to-import bitmap. Image processing and AI inference run on your device.

![Laser Photo Lab AI editor comparing a color portrait with a simulated black slate engraving](docs/images/editor-preview.webp)

| Edition | Open online | Download for offline use |
| --- | --- | --- |
| **AI** · background removal, 2× and 4× upscaling, and all engraving tools | [Open AI editor](https://ryoshoru.github.io/laser-photo-lab/ai/) | [laser-photo-lab-ai.html](https://github.com/Ryoshoru/laser-photo-lab/releases/latest/download/laser-photo-lab-ai.html) |
| **Core** · engraving tools in a smaller file | [Open Core editor](https://ryoshoru.github.io/laser-photo-lab/core/) | [laser-photo-lab.html](https://github.com/Ryoshoru/laser-photo-lab/releases/latest/download/laser-photo-lab.html) |

Open a downloaded HTML file directly in a modern browser. [Release notes and all downloads](https://github.com/Ryoshoru/laser-photo-lab/releases/latest)

## Prepare an engraving

1. **Prepare the photo.** Open, drop, or paste an image. Crop or rotate it as needed. In the AI editor, remove the background first and upscale afterward if the source needs more resolution.
2. **Set up the engraving.** Choose the material, finished dimensions, and machine profile. **Photo** is the default for portraits, pets, and scenery. Choose **Graphics** to turn off sharpening for logos and illustrations.
3. **Review and export.** Inspect the **Material**, **Dots**, or **Compare** view. Use **Engraving PNG** for the final bitmap. The floating **More** menu also offers 1-bit BMP and a material mockup JPG.

The resolution indicator below the size fields compares the current source, including crops and applied upscaling, with the pixel dimensions required by the job. The AI edition suggests 2× or 4× when that enlargement can reach the target.

Engraving PNG preserves transparent cutout and crop areas. Black encodes laser marks. White and transparent pixels encode unmarked areas. The 1-bit BMP uses black and white. Check the image size and polarity in your engraving software. [LightBurn Pass-Through reference](https://docs.lightburnsoftware.com/latest/Reference/CutSettingsEditor/ImageMode/#pass-through)

Use **Advanced** to access tone, sharpening, dithering, resolution, calibration, text, and workpiece controls. Adjust **UI Scale** in the header to make the editor easier to read.

## What this fork adds

- **Material presets** set tone and mark polarity. The default Photo profile was tuned against a matched 201 DPI Black Slate CO₂ V2 portrait and checked against the wood, slate, and glass digital calibration exports.
- **Machine profiles and recipes** let you reuse machine settings and transfer job adjustments with JSON.
- **Material previews** show simulated marks on the selected surface. Preview appearance can be adjusted independently of the engraving bitmap.
- **Local AI preparation** offers model comparisons with a before-and-after slider, zoom, and checkerboard, white, and black backgrounds.
- **A guided workflow** organizes photo preparation, engraving setup, and export while retaining the original dithering algorithms, crop, and board placement.

## Reuse settings

- **Machine profile → Manage** saves a named resolution and preview spot size. Applying a machine profile keeps the current job dimensions and image adjustments.
- **Advanced → Recipes and calibration** saves or imports processing settings and job dimensions. Recipe JSON can record AI provenance. Photos and model files are stored separately.
- **Reset to preset** restores the selected material and image defaults. Earlier recipe files retain their saved processing settings. The original slate portrait workflow is available in **Tone and detail** as **Slate / Portrait – legacy reference**.
- **Density test strip** exports nine known mark densities at the current DPI. A measured material response curve in a recipe overrides the built-in digital tone mapping. [Calibration and test results](TEST_REPORT.md)

## AI models

| Task | Included in the offline AI edition |
| --- | --- |
| Background removal | MODNet for portraits and U²-Net-p for general images |
| Native 2× upscale | NomosUni SPAN for photos and Clark Swin2SR for text and defined edges |
| Native 4× upscale | Real-ESRGAN General with two denoising strengths |

Select the models to compare, choose **Run selected**, then use **Use this result** to apply a candidate. Applying an upscale returns you to the engraving workspace. Reopen **Upscale image** to download the applied result at its native resolution, including transparency. Engraving exports use your job's size and DPI.

The hosted AI editor also offers **InSPyReNet** as a roughly 395 MB download on first use. For the offline editor, use **Browse more models** to find its exact ONNX download and import it. The model library lists usage terms for each model, and **Commercial use only** is enabled by default. **Advanced → Compute and diagnostics** can check WebGPU and run a device self-test. Auto can fall back to WASM. [Model sources and notices](ASSETS.md) · [Tested hardware and backends](TEST_REPORT.md#ai-runs-and-compatibility)

## Build and test

Run with Node.js. The AI asset preparation also uses npm, curl, and tar.

```sh
node build-portable.js
node scripts/fetch-ai-assets.mjs .ai-assets
node build-portable.js --ai .ai-assets
```

The self-contained HTML files are written to `dist/`. For a hosted AI build, append `--hosted` to both AI commands and serve `dist/models/` alongside the AI HTML.

Run `node tests/offline.cjs` and `node tests/offline.cjs --ai` with Playwright and Chromium installed. The [test report](TEST_REPORT.md) covers offline behavior, model compatibility, and digital benchmarks.

## Credits

Laser Photo Lab is an independent fork of [Laser Dither Studio](https://github.com/laperiut/dither-studio) by Ben Adam. [MIT license](LICENSE) · [Asset and model credits](ASSETS.md)
