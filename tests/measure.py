"""Independently decode browser exports and score the Digital CO2 V2 reference."""
import argparse
import io
import json
from pathlib import Path
import struct
import zipfile
import zlib

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter


def read_rgba_png(path, dpi=None):
    raw = path.read_bytes()
    assert raw[:8] == b"\x89PNG\r\n\x1a\n"
    pos, resolutions = 8, []
    while pos < len(raw):
        size = struct.unpack_from(">I", raw, pos)[0]
        chunk = raw[pos + 4:pos + 8 + size]
        crc = struct.unpack_from(">I", raw, pos + size + 8)[0]
        assert zlib.crc32(chunk) == crc, path
        if chunk[:4] == b"pHYs":
            resolutions.append(struct.unpack(">IIB", chunk[4:]))
        pos += size + 12
    if dpi is not None:
        ppm = round(dpi / 0.0254)
        assert resolutions == [(ppm, ppm, 1)], (path, resolutions)
    rgba = np.asarray(Image.open(path).convert("RGBA"))
    channel = rgba[:, :, 0]
    assert set(np.unique(channel)) <= {0, 255}, path
    assert np.all(rgba[:, :, 1] == channel) and np.all(rgba[:, :, 2] == channel), path
    return rgba


def read_png(path, dpi=None):
    rgba = read_rgba_png(path, dpi)
    assert np.all(rgba[:, :, 3] == 255), path
    return rgba[:, :, 0]


def verify_files(root, upstream):
    legacy = read_png(root / "legacy.png", 201)
    assert legacy.shape == (1479, 1424)
    assert (root / "legacy.png").read_bytes() == (root / "legacy-preview-only.png").read_bytes()
    bmp = root / "legacy.bmp"
    bmp_bytes = bmp.read_bytes()
    assert struct.unpack_from("<H", bmp_bytes, 28)[0] == 1
    assert struct.unpack_from("<ii", bmp_bytes, 38) == (7913, 7913)
    assert np.array_equal(np.asarray(Image.open(bmp).convert("L")), legacy)
    if upstream:
        assert np.array_equal(legacy, read_png(upstream, 201))
    strip = read_png(root / "density-strip.png", 201)
    px = lambda mm: max(1, round(mm * 201 / 25.4))
    patch, gutter, margin = px(10), px(2), px(2)
    for i, density in enumerate([0, 10, 20, 35, 50, 65, 80, 90, 100]):
        x = margin + i * (patch + gutter)
        roi = strip[margin + 8:margin + patch - 8, x + 8:x + patch - 8]
        assert abs(100 * (roi == 0).mean() - density) < 2
    for name in ("slate", "wood"):
        rgba = read_rgba_png(root / f"alpha-{name}.png", 101.6)
        assert rgba.shape == (40, 120, 4)
        assert set(np.unique(rgba[:, :, 3])) == {0, 255}
        assert np.all(rgba[:, 85:, 3] == 0)
        assert np.all(rgba[:, :77, 3] == 255)
        assert set(np.unique(rgba[:, 3:37, 0])) == {255 if name == "slate" else 0}
        assert set(np.unique(rgba[:, 43:77, 0])) == {0 if name == "slate" else 255}


def analyze(root, source, regions, reference):
    output = {}
    flat = [r for r in regions if r["kind"] == "flat" and 32 <= r["value"] <= 224]
    refs = {r["input_gray"]: r for r in reference["flat_response"]}
    noise_box = next(r["box"] for r in regions if r["kind"] == "noise")
    x, y, X, Y = noise_box
    noise_roi = np.s_[y + 25:Y - 25, x + 25:X - 25]
    for stem, group in (
        ("wood-preset", "wood"), ("slate-preset", "black slate"), ("glass-preset", "glass"),
        ("wood-jarvis", "wood"), ("slate-jarvis", "black slate"),
        ("glass-jarvis", "glass"), ("slate-stucki", "black slate"), ("slate-atkinson", "black slate"),
    ):
        raster = read_png(root / (stem + ".png"), 201)
        assert raster.shape == source.shape
        if group == "glass":
            raster = raster[:, ::-1]
        luma = raster if group == "wood" else 255 - raster
        key = group + "_normalized_luminance_pct"
        patches = []
        for region in flat:
            x, y, X, Y = region["inner_box"]
            value = region["value"]
            measured = float(luma[y:Y, x:X].mean() / 2.55)
            patches.append({"input": value, "luma_pct": measured, "error_pp": measured - refs[value][key]})
        low_lines = []
        for region in (r for r in regions if r["kind"] == "line_pairs"):
            x, _, X, Y = region["box"]
            region_slice = np.s_[region["split_y"] + 15:Y - 15, x + 8:X - 8]
            original, dots = source[region_slice], luma[region_slice]
            modulation = (dots[original == original.max()].mean() - dots[original == original.min()].mean()) / 2.55
            low_lines.append({"stripe_width_px": region["bar_width_px"], "modulation_pp": float(modulation)})
        edge = next(r for r in regions if r["kind"] == "edge" and r["left"] == 64 and r["right"] == 192)
        _, y, _, Y = edge["box"]
        bx = edge["boundary_x"]
        output[stem] = {
            "max_flat_abs_error_pp": max(abs(p["error_pp"]) for p in patches),
            "median_flat_abs_error_pp": float(np.median([abs(p["error_pp"]) for p in patches])),
            "low_contrast_stripes": low_lines,
            "edge64_to_192_adjacent_pct": [
                float(luma[y + 35:Y - 35, bx + start:bx + end].mean() / 2.55)
                for start, end in [(-2, 0), (0, 2)]
            ],
            "noise_std_pct_at_sigma2": float(gaussian_filter(luma.astype(float), 2)[noise_roi].std() / 2.55),
            "patches": patches,
        }
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("handoff", type=Path)
    parser.add_argument("exports", type=Path)
    parser.add_argument("--upstream-legacy", type=Path)
    args = parser.parse_args()
    verify_files(args.exports, args.upstream_legacy)
    with zipfile.ZipFile(args.handoff) as archive:
        manifest = json.loads(archive.read("calibration/calibration_target_manifest.json"))
        ref = json.loads(archive.read("calibration/imagr_co2v2_benchmark/benchmark_results.json"))
        source = np.asarray(Image.open(io.BytesIO(archive.read("calibration/" + manifest["filename"]))).convert("L"))
    result = analyze(args.exports, source, manifest["regions"], ref)
    (args.exports / "benchmark-comparison.json").write_text(json.dumps(result, indent=2) + "\n")
    for name, row in result.items():
        print(f"{name}: max {row['max_flat_abs_error_pp']:.2f} pp; 1 px stripe "
              f"{row['low_contrast_stripes'][0]['modulation_pp']:+.2f} pp; "
              f"noise {row['noise_std_pct_at_sigma2']:.3f}%")
    print("PNG data, DPI, CRC, alpha, preview independence and 1-bit BMP passed.")


if __name__ == "__main__":
    main()
