# Laser Photo Lab test and benchmark report

10 December 2026

## Build and environment

| Item | Result |
| --- | --- |
| Starting revision | Laser Dither Studio `c722582e87486e164851339181afd3523f7f04f5` |
| Chromium | Linux Chromium 141.0.7390.0, fresh offline context, actual portable `file://` artifacts, no external requests |
| Firefox | Linux Firefox 145.0, fresh session with external network blocked, both portable editions rendered the sample and the AI edition ran the Real-ESRGAN device self-test on WASM |
| Machine | Linux x86-64 cloud test environment, WebGPU adapter unavailable |
| Runtime | ONNX Runtime Web 1.23.2. The AI edition uses the local asyncify module and WASM binary. The tested path is single-thread WASM. |
| Windows Chrome / Edge, macOS, LightBurn | Verification pending on the target systems |
| GPU | WebGPU provider path and device checks are implemented. Actual execution, GPU memory behavior, device-loss recovery and RTX 3090 timings are pending. |

## Baseline and implementation decisions

- Built and opened upstream before changing it. Recorded wood and slate sample inversion, exact export grid, cropped circle and board/text mockup. Checked the render, text, file-open and PNG/JPG entry points. Upstream default sample at 100 × 71.1 mm and 254 DPI yielded 1000 × 711 px, 362,600 wood marks and 348,405 slate marks.
- Preserved the upstream layout and dithering kernels. The first release starts with 100 mm wide, Auto and 254 DPI. User-entered dimensions and resolution survive material switches. Choosing the legacy slate preset explicitly sets its reference grid.
- Applied alpha-weighted Rec.709 code-value luminance, bounded percentile adaptation and two bounded detail scales in physical units. JJN stays the default after checking Stucki and Atkinson on the supplied chart. Automatic uses a shared provisional response for woods. Independently opted for lower noise amplification than the supplied reference.
- Legacy preserves the opaque-image upstream processing order and original unsharp semantics. The screenshot recipe match was checked with the upstream sample, since the user's original portrait and matching file were unavailable. Manual uses the newer continuous tone and alpha handling. Text is stamped only over the active image mask, including in Legacy. Upstream allowed text pixels in transparent areas.
- Replaced the upstream material images with modified photographic CC0 textures because the upstream repository did not include separate source attribution for its texture files. Preview strength and spot footprint are visual estimates. Texture and mask stay separate through export.
- Kept the standard edition independent of the model runtime. Chose U²-Net-p as the compact general removal model alongside portrait-oriented MODNet, and two native 4× Real-ESRGAN General variants. Optional imports remain separate from HTML releases and are kept in memory for the session.

## File and browser checks

- The legacy recipe exported **1424 × 1479** at 201 DPI. Its decoded pixels were identical to the upstream result on the same input. The Python check validated every PNG chunk CRC, exactly one pHYs chunk at 7913 pixels/metre in both axes, alpha 255, and binary RGB.
- The 1-bit BMP decoded to the same grid and pixels as the PNG, including BMP row padding and the pixels/metre header. The density strip's nine patch interiors measured within two percentage points of their labels.
- Tested the polarity of black, white and fully transparent areas independently for wood and slate. Verified the circular crop corner was laser-off, and exercised text, workpiece position, original and material previews, recipe export/import, corrupt recipe rejection, oversized output rejection and mockup download. Preview spot, mark strength, texture zoom, texture rotation and changing to the dot view left the exported PNG bytes identical.
- Verified rapid UI-driven render changes, final worker output and file downloads. Checked screenshots at desktop size and the document width at 390 px. Keyboard focus and native controls were reviewed through the implemented HTML. Cross-platform EXIF orientation, platform font permissions, and a complete accessibility audit are pending.
- Observed about 0.5–0.7 s to render and paint the 2.11 MP chart, and about 3 s for 8.43 MP. These are elapsed browser measurements including the material preview in the listed cloud environment. The 32 MP cap prevents larger jobs. Near-cap device memory validation is pending.

## CO₂ V2 digital benchmark

Re-ran the supplied analysis on the unmodified benchmark assets. It reproduced three CO₂ V2 groups and one separately measured OneClick export. Compared grayscale-equivalent chart responses at exactly 1424 × 1479, 201 DPI with AI disabled. Mirrored the glass comparison explicitly. OneClick used its smaller grid and was excluded from the comparisons. The proprietary CO₂ V2 dither and filter order remain unidentified.

| Automatic render | Max midtone patch error, gray 32–224 | Signed low-contrast 1 px stripe modulation | Noise after σ = 2 px smoothing |
| --- | ---: | ---: | ---: |
| Wood / JJN | 1.32 pp | +96.36 pp | 1.297% |
| Slate / JJN | 1.17 pp | +97.87 pp | 1.293% |
| Mirrored glass / JJN | 1.17 pp | +97.05 pp | 1.286% |
| Slate / Stucki | 1.17 pp | +98.63 pp | 1.281% |
| Slate / Atkinson | 11.67 pp | +100.00 pp | 1.549% |
| Imag-R CO₂ V2 slate | Reference | −96.11 pp | 3.453% |

Both JJN and Stucki met the two-point midtone target on this chart. JJN preserved the stripe direction. Its strongest 64→192 boundary still reached about 0% and 99% normalized luminance in the two immediate 2 px measurement bins. Edge clipping and stripe saturation remain tuning targets. Noise is measured on the digital raster, including dither energy. The source-pair samples use the NASA Eileen Collins photograph and the CC0 Chelsea cat photograph. The slate mockup retains eyes, hair, suit and helmet structure. The wood cat mockup shows fur and whiskers, with limited shadow separation in the darkest eye regions. Observations from two photographs and a composite chart cannot establish broad print quality. There are no physical test engravings in these results.

## Material preset recheck

11 December 2026

Re-ran the handoff analyzer from the seven actual PNGs. Every regenerated JSON field matched the handoff results. An independent comparison tested all combinations of polarity and horizontal mirroring against the original chart. Wood, leather, and cork are identical after decoding. Glass and acrylic are identical, and their best alignment requires horizontal reflection. Slate and the wood group align without reflection. Slate and the glass group require luminance inversion to compare their tones with the source. The six labeled CO₂ V2 files are 1424 × 1479 at nominal 201 DPI. The OneClick file is 1124 × 1167, has different density, and lacks a CO₂ V2 identifier.

The new balanced presets use gently interpolated chart tone baselines and keep the original correct stripe phase. The measurements below use the original chart on its exact grid with the glass result mirrored for comparison. These are digital fit results on the calibration chart.

| New preset | Max midtone patch error, gray 32–224 | Signed low-contrast 1 px stripe modulation | Noise after σ = 2 px smoothing |
| --- | ---: | ---: | ---: |
| Wood | 0.26 pp | +89.12 pp | 1.257% |
| Black slate | 0.26 pp | +92.50 pp | 1.277% |
| Glass | 0.26 pp | +91.46 pp | 1.219% |

The new user-supplied portrait PNG is 1424 × 1479 at nominal 201 DPI. Its embedded workflow records 2× upscale, resize, then Black Slate / CO₂ V2. The PNG has a transparent cutout background with partial opacity near the subject. It provides a visual reference for real content. A matched comparison requires the corresponding input portrait and comparable upscale and alpha handling. Validation for these presets is limited to digital exports.

## Default Photo profile

The matched portrait comparison used the 1425 × 1480 upscaled source and the 1425 × 1480 Imag-R Black Slate CO₂ V2 export at 201 DPI. Several sharpening settings and dither kernels were compared on the same raster. The new Photo profile uses a 16 px unsharp radius, 200% amount, and stronger fine-detail enhancement. The fine-detail response improved while retaining Jarvis–Judice–Ninke.

| Portrait export | Foreground mark coverage | Local mark coverage error, σ = 3 px | Facial detail contrast, σ = 1.2–7 px |
| --- | ---: | ---: | ---: |
| Imag-R reference | 38.04% | Reference | 10.38 pp |
| Previous Slate / People preset | 38.03% | 5.65 pp | 4.34 pp |
| First tuned recipe | 37.88% | 1.69 pp | 9.81 pp |
| Default Photo v0.2.0 | 37.86% | 1.51 pp | 10.18 pp |
| Default Photo v0.2.1 | 37.87% | 1.54 pp | 10.35 pp |

Coverage error is the mean absolute difference between smoothed binary mark maps inside the opaque subject, excluding the boundary. Facial detail contrast is the RMS difference of the two smoothed maps measured within each export's face crop. The matched portrait was used for tuning. Dot placement and fine texture still vary. Version 0.2.1 raises Detail from 150 to 165. Its chart patch errors at levels 32–224 are at most 0.89 percentage points across the wood, slate, and glass exports.

| Chart export | Max midtone patch error, gray 32–224 | Local mark coverage error, σ = 3 px | Noise after σ = 2 px smoothing |
| --- | ---: | ---: | ---: |
| Wood / Photo | 0.65 pp | 1.45 pp | 3.42% |
| Slate / Photo | 0.86 pp | 1.41 pp | 3.37% |
| Mirrored glass / Photo | 0.74 pp | 1.41 pp | 3.35% |

All three Photo exports preserved the source phase of the 1 px stripes. The 104→152 chart edges reach full or near-full mark coverage contrast, so high-contrast edges can show halos. Graphics turns off the sharpening stages. The preset was also exercised on the portrait and animal browser fixtures. The core and AI offline suites passed, including profile migration, recipe import, and export. These checks cover digital results.

## AI runs and compatibility

Timings in Chromium are approximate measured inference times from the tested CPU. Reported totals include embedding decode/loading, session initialization and teardown. The larger imports were verified against SHA-256 and ran on the same 512 × 512 NASA fixture.

| Model or adapter | Shipping state | Actual browser result |
| --- | --- | --- |
| MODNet FP32 | Included, Apache-2.0 | WASM, 1.34 s inference and 2.38 s total in the comparison run. |
| U²-Net-p FP32 | Included, Apache-2.0 | WASM, 1.33 s inference and 1.46 s total. A soft portion of the flag remained in this fixture. |
| Real-ESRGAN General 4× natural | Included, BSD-3-Clause | WASM, 2.71 s inference and 3.27 s total on 161 × 129 RGBA. |
| Real-ESRGAN General 4× stronger denoise | Included, BSD-3-Clause | WASM, 2.53 s inference and 2.57 s total on the same input. |
| InSPyReNet SwinB Plus Ultra FP32 | 395 MB pinned asset. Available on first run in the hosted editor and as a local import for portable HTML. | WASM, 51.29 s inference and 56.08 s total in the original import test. Raw matte from the ONNX export. Native color refinement and implementation parity are pending. |
| BEN3 public generator FP32 | Optional 434 MB pinned local import, rights acknowledgement | WASM, 70.95 s inference and 75.25 s total. This is the public generator checkpoint, with third-party terms. |
| BRIA RMBG 1.4 FP16/FP32 | Experimental authorized import adapters | Public artifact size and checksums recorded. Authorized weights, native parity, actual inference and GPU compatibility pending. |
| BRIA RMBG 2.0 FP16 | Experimental authorized import adapter | Official gated artifact size recorded. Publisher SHA-256 is hidden from the unauthenticated listing. Authorized weights, native parity, actual inference and GPU compatibility pending. |
| BiRefNet Lite FP32 | Experimental optional import | Published artifact checksum recorded. Execution, memory and quality pending. |

The browser exercised sequential comparisons, selection before commit, mask inspection, material-card rendering, revert, interrupted work, bad ONNX rejection and the restricted-import acknowledgement. The 4× SR tiled-versus-whole-image check on one odd-sized RGBA fixture yielded identical alpha and zero RGB byte difference in the measured seam band. That check covers the chosen 128 px tiles with 32 px context on this image. The 4× results restored visible edge definition but altered fine details on the highly reduced portrait. Broader super-resolution quality tests remain pending.

The permitted import UX was exercised with InSPyReNet and BEN3. No-model offline core, model-less startup, missing adapter and model job cancellation were exercised. Tests for long comparison memory growth, forced GPU failures, heavy FP16 graphs, and labeled-mask IoU remain open. Imported files are session-only. The hosted editor uses a best-effort browser cache for the pinned InSPyReNet weights. The original source image stays intact.

## Native 2× model evaluation

11 December 2026

| Candidate | Finding |
| --- | --- |
| NomosUni SPAN | Included as the 2× photo default. Its 1.66 MB ONNX export accepts dynamic image dimensions. The model was trained with JPEG and resampling degradation. [Model](https://openmodeldb.info/models/2x-NomosUni-span-multijpg) · [ONNX conversion](https://huggingface.co/kortique/photoview-ai-models) |
| Clark Swin2SR | The August 2026 checkpoint is included for text, graphics, and sharp edges. Its standard ONNX export has fixed 64 × 64 input tiles, which the editor pads with reflected image samples. [Model](https://huggingface.co/clark-labs/clark-swin2sr-lightweight-x2-1.58bit) |
| RealPLKSR | The conservative native 2× weights are a candidate for a future portrait comparison. The available darktable ONNX export expects 512 × 512 input tiles. [Model](https://huggingface.co/darktable-org/upscale-realplksr-onnx) |
| Kandinsky ImageSR 2.0 | A recent native 2× and 4× desktop research option with a multi-gigabyte Diffusers pipeline. [Model](https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0) |
| ODTSR | CVPR 2026 research with controllable fidelity. The published inference setup calls for at least 40 GB of GPU memory. [Project](https://github.com/RedMediaTech/ODTSR) |

Both bundled 2× models ran in offline Chromium on WASM. They produced 322 × 258 from a 161 × 129 RGBA source, compared with a conventional resize on that same grid, and left the selected engraving raster size intact after applying. Total inference jobs took about 2.7 s for NomosUni and 14.2 s for Clark on that fixture, including model initialization. The Clark result exported as an RGBA PNG. These checks cover operation on the open test fixture. Portrait ranking and timings on the target GPU need the corresponding inputs and hardware.

## Next validation

1. Run the AI edition's **Models and device → Run device self-test**, followed by a selected important model in **WebGPU only** on the RTX 3090. Capture the provider and browser version and compare the result with WASM where available.
2. Open one binary PNG in LightBurn and check the physical size and Pass-Through preview. Use an operator-chosen safe material/machine setup to test the density strip and one portrait on slate and wood. Use those measurements to refine material curves and simulated spot size.
3. For the next digital comparison, use the original portrait and matching lossless CO₂ V2 slate export at the same grid if available. Record whether the reference included the 2× upscale.

See `tests/offline.cjs` and `tests/measure.py` for the repeatable checks. The benchmark JSON and compact evidence files are under `tests/evidence/`. The user-provided benchmark archive remains the source of the original calibration inputs and Imag-R outputs.
