# Laser Photo Lab

Laser Photo Lab is a material-first photo preparation app for laser engraving. It is an independent fork of [Laser Dither Studio](https://github.com/laperiut/dither-studio) at revision `c722582e87486e164851339181afd3523f7f04f5`. Open either portable HTML file directly in a modern browser. Both work from disk with no network connection. Photo processing and AI inference run on the device.

[Open the AI editor](https://ryoshoru.github.io/laser-photo-lab/ai/) · [Open the core editor](https://ryoshoru.github.io/laser-photo-lab/core/) · [Offline downloads](https://ryoshoru.github.io/laser-photo-lab/)

## What Laser Photo Lab adds

| Area | Changes from Laser Dither Studio |
| --- | --- |
| Photo preparation | One default Photo profile for portraits, landscapes, and other photos, plus a Graphics profile for logos and illustrations. Material presets set tone and mark polarity. |
| Engraving setup | A guided three-step workflow with expandable adjustment groups, reusable machine profiles, a 201 DPI CO₂ reference, and a density test strip for building material response curves. |
| Preview and export | Original, grayscale, dot, and material views with side-by-side comparison. Engraving PNG, 1-bit BMP, and JPG mockups share the same engraving mask. You can adjust the mockup appearance independently. |
| Optional AI edition | Background removal and native 2× and 4× upscaling run locally. Compare selected model results in a single before-and-after view with zoom and contrast backgrounds, undo each stage, and import optional ONNX models. |
| Validation | Offline browser tests and comparison against measured CO₂ V2 exports. The legacy slate recipe reproduced the upstream test fixture pixel for pixel at 201 DPI. |

The fork retains the upstream dither algorithms, cropping, and board placement. See the [test report](TEST_REPORT.md) for model compatibility, digital benchmark results, and pending machine validation.

## Quick start

1. **Prepare the photo.** Open, drop, or paste a photo. Crop and orient it. In the AI edition, **Remove background** and **Upscale image** are available in that order.
2. **Set up the engraving.** Choose the material and image profile to load their processing defaults. Enter the finished dimensions and select your machine profile.
3. **Review and export.** Inspect the material preview or switch to **Dots** to see the engraving mask. Use the floating **Engraving PNG** button below the preview and check the file’s size and polarity in LightBurn before enabling **Pass-Through**. [LightBurn Image Mode reference](https://docs.lightburnsoftware.com/latest/Reference/CutSettingsEditor/ImageMode/#pass-through)

**More** in the floating bar offers material mockups and 1-bit BMP. **Fit** recenters the preview. Turn on **Advanced** in the header to reveal resolution, tone, sharpening, dithering, calibration, text, and workpiece controls. Use **UI Scale** in the header to change the size of the controls without changing the engraving dimensions.

Engraving PNG and 1-bit BMP encode black as laser on and white as laser off. A 1424 × 1479 export at 201 DPI has a physical size of about 179.95 × 186.90 mm. PNG pixels-per-metre rounding represents approximately 200.99 DPI when decoded. The output caps are 32 MP and 16,000 px per side.

## Material and image presets

**Photo** is the default for portraits, landscapes, animals, and other photographic subjects. It combines fine-detail enhancement with an unsharp mask tuned against a matched 201 DPI Black Slate CO₂ V2 portrait. **Graphics** turns sharpening off for logos, illustrations, and flat areas. **Advanced → Tone and detail** shows the settings, and **Advanced → Sharpening** exposes the mask radius and amount.

The digital CO₂ V2 chart supports sharing the Photo enhancement across wood, leather, cork, black slate, glass, and black acrylic. The material still sets the tone mapping and mark polarity. Wood and its variants, leather, and cork use dark marks. Slate, glass, and black acrylic use light marks. Use **Mirror horizontally** when the job calls for back-side orientation. Anodized aluminium and white tile use a gentler mask as a starting point. Presets start with Jarvis–Judice–Ninke. The portrait and chart comparisons measure digital output.

Material and image changes preserve custom tone, detail, sharpening, and dither settings. Switching the material updates polarity to match the new surface. **Reset to preset** restores the selected material and image defaults. Set crop, orientation, and dimensions in the job controls and resolution in the machine profile. An imported measured response curve takes precedence over the built-in digital tone baseline.

Imported recipes retain their processing behavior, including the earlier Balanced, People, Landscape, and Animals profiles. The editor updates older browser-saved jobs that used the earlier defaults to Photo and keeps customized jobs as saved. Select **Photo** or use **Reset to preset** to use the new defaults for an earlier profile. Use **Material + image presets** to leave Manual and load those defaults.

## Machine profiles

Under **Machine profile → Manage**, save a named resolution and estimated preview spot size. Apply that profile to another job or export its JSON and import it on another device. Applying a profile leaves the job dimensions, material, and image adjustments intact. The equivalent line interval is calculated from DPI. The spot size is used in the material preview. For material curves, image adjustments, and job dimensions, use the separate recipe JSON under **Advanced → Recipes and calibration**.

## Slate reference and recipes

**Tone and detail → Slate / Portrait – legacy reference** loads the screenshot settings. It sets black slate, inversion, 180 × 186.9 mm, 201 DPI, brightness 0, contrast +9, gamma 1, upstream unsharp radius 30 px and gain 70%, and Jarvis–Judice–Ninke dithering. It uses the original opaque-image processing order. Reapplying the recipe resets those values. **Reset to preset** returns to the selected material and image defaults and retains the current crop and dimensions. Manual mode gives direct access to the adjustment and dither controls.

Use **Save recipe JSON** and **Import recipe** under **Advanced → Recipes and calibration** to move settings between copies. The app attempts to remember the last recipe locally. File-origin storage is browser dependent. Recipe files contain settings and AI provenance. Photos, cutouts, AI weights and crop coordinates are separate from recipe files.

| Recipe field | Meaning |
| --- | --- |
| `material`, `content`, `mode`, `algo` | Stable IDs, validated on import. |
| `wmm`, `hmm`, `dpi` | Width/height in mm, 1–2000. Resolution in DPI, 10–1200. |
| `brightness`, `contrast`, `gamma` | Code-value offset, contrast input and gamma exponent control. Brightness and contrast −100 to +100, gamma 0.1–3. |
| `usRadius`, `usAmount`, `detail` | Legacy radius in output px, 0–60. Gain in %, 0–1500. Automatic detail strength in %, 0–200. |
| `invert`, `mirror`, `rotation`, `lockAspect` | Material polarity override, horizontal flip, quarter turns, and proportion lock. |
| `materialCurves` | Optional per-material calibration pairs `[coverage, response]` in the range 0–1. Both coordinates increase strictly, starting at `[0,0]` and ending at `[1,1]`. |

The **Density test strip** exports nine known mark-density patches at the current DPI. For calibration, interpret response as normalized lightening on slate or normalized darkening on wood and enter the measured monotone pairs in an exported recipe. The app interpolates the inverse response before dithering and applies it in Automatic and Manual. The supplied materials use the nominal coverage mapping and provisional preview colors. Wood variants share that mapping with different preview tints.

## AI edition

Open `laser-photo-lab-ai.html` and choose **Remove background** under **Prepare the photo**. Check the models you want to try and choose **Run selected**. Hover over a model or select its info button to see what it is suited to. Choose a result below the preview and drag the divider to compare it with the original. Zoom and pan to inspect the edges, and switch between checkerboard, white, and black backgrounds. Choose **Use this result** to apply a candidate to the engraving. The same review slider, zoom, and backgrounds are available for **Upscale image**, directly below **Remove background**.

With **Advanced** on, **Compute and diagnostics** contains the device and compute settings. **Refine preview** contains the alpha mask, material simulation, and matte adjustments. **Undo last stage** or **Restore original** lets you roll back without replacing your original. You can export the prepared image as an RGBA PNG.

The included MODNet and U²-Net-p models serve portrait and general removal. For upscaling, choose **2×** or **4×**, select the models to compare, and run them. The 2× models are **NomosUni SPAN** for photos and **Clark Swin2SR** for text and edges. The 4× options are the two Real-ESRGAN General variants with different amounts of denoising.

The left side of the upscale slider shows a conventional resize of the original on the model’s native output grid. The right side shows the selected AI output on that same grid. Use **Use this result**, then **Download upscaled PNG** to save an image at the model’s native resolution with its alpha channel. Engraving exports still use your selected size and DPI.

The preferred order is removal followed by upscale. Reapplying removal invalidates the later upscale. AI preparations respect the active crop and retain source opacity. Changing material or DPI rerenders engraving and reuses the already applied AI result. Opening a new image or applying a crop clears the current AI stages. AI is disabled in the legacy slate workflow.

### Model import and device check

The GitHub Pages AI editor includes the MIT-licensed **InSPyReNet** in the model checklist. The 395 MB model loads when you select and run it. The editor caches the verified weights when browser storage is available. The portable HTML includes MODNet, U²-Net-p, and Real-ESRGAN directly. To use InSPyReNet from disk, download and import it from **Browse more models**.

**Browse more models** explains each optional model, shows its usage terms and processing requirements, and links to the exact ONNX download. After downloading, choose **Import ONNX** on the matching card. Imported files are held for the session. The model manager checks file size and SHA-256 where a reference is available and validates graph signatures before processing.

**Commercial use only** is the default. BRIA weights and the BEN3 public generator are separate optional imports with rights acknowledgement. The model cards and checklist tooltips show which models permit commercial use and which require separate confirmation. [BRIA RMBG 1.4](https://huggingface.co/briaai/RMBG-1.4) · [BRIA RMBG 2.0](https://huggingface.co/briaai/RMBG-2.0) · [BEN3](https://huggingface.co/PramaLLC/BEN3) · [DINOv3 terms](https://github.com/facebookresearch/dinov3/blob/main/LICENSE.md)

**Check WebGPU device** reports adapter availability and relevant limits. **Run device self-test** executes a small Real-ESRGAN operation and reports the observed provider. Choose **WebGPU only** to require WebGPU. Auto may use the tested WASM fallback. The adapter report concerns browser capabilities. The model must finish successfully before a provider is reported. InSPyReNet and BEN3 can take about a minute on the tested CPU. Cancel terminates the current worker. Core editing and export remain independent of it.

## Build from modular source

Core development needs Node.js. AI packaging additionally uses npm, curl and tar to obtain the exact runtime and permissive bundled model files at build time.

```sh
node build-portable.js
node scripts/fetch-ai-assets.mjs .ai-assets
node build-portable.js --ai .ai-assets
```

The build produces `dist/laser-photo-lab.html` and `dist/laser-photo-lab-ai.html`. The two files are self-contained. For a hosted build, add `--hosted` to both AI commands and publish `dist/models/` alongside the AI HTML. The build verifies SHA-256 before embedding runtime and model payloads. Runtime code, WASM and ONNX bytes are embedded and loaded through local Blob URLs. The upstream MIT license, texture sources, ONNX Runtime notices and bundled model licenses are included.

For validation, see [TEST_REPORT.md](TEST_REPORT.md). To repeat browser smoke tests use Playwright with Chromium installed. Optionally point `CHROMIUM_BIN` to an existing executable. Set `LAB_BENCHMARK_TARGET` to the calibration target extracted from the handoff ZIP.

```sh
node tests/offline.cjs
node tests/offline.cjs --ai
python tests/measure.py /path/to/laser_photo_lab_work_handoff_v1_4.zip test-output
```

The Python checks need NumPy, Pillow and SciPy. These are development tools. Review the browser requirements and model status in the report before treating the test results as hardware compatibility claims.
