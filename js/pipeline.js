"use strict";

const DEFAULT_CONTENT = 'photo';
const CONTENT_PROFILES = Object.freeze({
  photo: {fine: 1.3, broad: 0.26, floor: 3.8, ceiling: 25,
    hint: 'Adds local contrast and detail for portraits, scenery, and other photos.'},
  // Keep the earlier profiles available to imported and customized recipes.
  automatic: {name: 'Balanced', fine: 0.62, broad: 0.23, floor: 2.2, ceiling: 24, detailScale: 1, contrast: 0, gamma: 1,
    hint: 'Balances local contrast and fine detail.'},
  people: {name: 'People', fine: 0.43, broad: 0.26, floor: 3.8, ceiling: 19, detailScale: 0.8, contrast: 0, gamma: 1.02,
    hint: 'Gentler sharpening and slightly lifted midtones for skin.'},
  landscape: {name: 'Landscape', fine: 0.81, broad: 0.38, floor: 1.8, ceiling: 29, detailScale: 1.12, contrast: 2, gamma: 1,
    hint: 'Adds local contrast for scenery and textures.'},
  animals: {name: 'Animals', fine: 0.85, broad: 0.25, floor: 2.5, ceiling: 26, detailScale: 1.2, contrast: 1, gamma: 1.01,
    hint: 'Brings out fur, feathers, and other fine textures.'},
  graphics: {fine: 0, broad: 0, floor: 0, ceiling: 0, detailScale: 0, contrast: 0, gamma: 1,
    hint: 'Keeps logos, illustrations, and flat areas clean without sharpening.'},
});
const DITHER_IDS = [...Object.keys(KERNELS), 'bayer', 'halftone', 'sketch', 'threshold'];
const RECIPE_LIMITS = {
  wmm: [1, 2000], hmm: [1, 2000], dpi: [10, 1200], brightness: [-100, 100],
  contrast: [-100, 100], gamma: [0.1, 3], usRadius: [0, 60], usAmount: [0, 1500],
  detail: [0, 200],
};
const LEGACY_SLATE = Object.freeze({
  mode: 'legacy', material: 'slate', content: 'people', invert: true,
  wmm: 180, hmm: 186.9, dpi: 201, lockAspect: false, mirror: false,
  brightness: 0, contrast: 9, gamma: 1, usRadius: 30, usAmount: 70, algo: 'jarvis', detail: 100,
});

// Approximate the 201 DPI chart's flat and ramp regions with gentler endpoints.
const BENCHMARK_WOOD_TONE = [[0, 0], [32, 32.2], [224, 227], [232, 235.4], [240, 250], [255, 255]];
const BENCHMARK_LIGHT_TONE = [[0, 0], [8, 3], [16, 13.8], [32, 32.2], [224, 227], [244, 248], [255, 255]];
const WOOD_PRESET = {basis: 'CO₂ V2 digital benchmark', detail: 76, contrast: 0, tone: BENCHMARK_WOOD_TONE};
const WOOD_VARIANT_PRESET = {...WOOD_PRESET, basis: 'Wood family baseline'};
const CLEAR_PRESET = {basis: 'CO₂ V2 digital benchmark', detail: 60, contrast: 0, tone: BENCHMARK_LIGHT_TONE};
const MATERIAL_PRESETS = {
  wood: WOOD_PRESET,
  birch: WOOD_VARIANT_PRESET, oak: WOOD_VARIANT_PRESET, maple: WOOD_VARIANT_PRESET, walnut: WOOD_VARIANT_PRESET,
  leather: WOOD_PRESET, cork: WOOD_PRESET,
  slate: {basis: 'CO₂ V2 digital benchmark', detail: 92, contrast: 0, tone: BENCHMARK_LIGHT_TONE},
  glass: CLEAR_PRESET, acrylic: CLEAR_PRESET,
  alu: {basis: 'Unmeasured starting point', detail: 68, contrast: 2, photoAmount: 120},
  tile: {basis: 'Unmeasured starting point', detail: 72, contrast: 4, photoAmount: 120},
};

function processingDefaults(material, content, invert, mode = 'preset') {
  const defaults = {brightness: 0, contrast: 0, gamma: 1, usRadius: 0, usAmount: 0,
    detail: 100, algo: 'jarvis', invert};
  if (mode !== 'preset') return defaults;
  const surface = MATERIAL_PRESETS[material], subject = CONTENT_PROFILES[content];
  if (content === DEFAULT_CONTENT) {
    return {...defaults, detail: 150, gamma: 1.02, usRadius: 16, usAmount: surface.photoAmount ?? 200};
  }
  return {...defaults, contrast: surface.contrast + subject.contrast, gamma: subject.gamma,
    detail: Math.round(surface.detail * subject.detailScale)};
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function validateRecipe(recipe, materials) {
  if (recipe?.version !== 1 || !Object.hasOwn(materials, recipe.material) ||
      !Object.hasOwn(CONTENT_PROFILES, recipe.content) ||
      !['preset', 'automatic', 'manual', 'legacy'].includes(recipe.mode) || !DITHER_IDS.includes(recipe.algo)) {
    throw new Error('Unsupported recipe version, material, profile or algorithm.');
  }
  const clean = {
    version: 1, material: recipe.material, content: recipe.content, mode: recipe.mode, algo: recipe.algo,
  };
  for (const [key, [min, max]] of Object.entries(RECIPE_LIMITS)) {
    const value = recipe[key];
    if (!Number.isFinite(value) || value < min || value > max) throw new Error('Invalid recipe value: ' + key);
    clean[key] = value;
  }
  for (const key of ['invert', 'lockAspect', 'mirror']) {
    if (typeof recipe[key] !== 'boolean') throw new Error('Invalid recipe option: ' + key);
    clean[key] = recipe[key];
  }
  const rotation = recipe.rotation ?? 0;
  if (![0, 90, 180, 270].includes(rotation)) throw new Error('Invalid recipe rotation.');
  clean.rotation = rotation;
  clean.materialCurves = {};
  const curves = recipe.materialCurves ?? {};
  if (typeof curves !== 'object' || Array.isArray(curves)) throw new Error('Invalid material calibration curves.');
  for (const [material, points] of Object.entries(curves)) {
    if (!Object.hasOwn(materials, material) || !Array.isArray(points) || points.length < 2 || points.length > 33) {
      throw new Error('Invalid calibration for ' + material);
    }
    const cleanPoints = [];
    let last = [-1, -1];
    for (const point of points) {
      if (!Array.isArray(point) || point.length !== 2 ||
          point.some((value, i) => !Number.isFinite(value) || value <= last[i] || value > 1)) {
        throw new Error('Coverage and response must increase strictly from 0 to 1.');
      }
      last = point;
      cleanPoints.push([...point]);
    }
    if (cleanPoints[0][0] !== 0 || cleanPoints[0][1] !== 0 || last[0] !== 1 || last[1] !== 1) {
      throw new Error('The material calibration must start at [0,0] and end at [1,1].');
    }
    clean.materialCurves[material] = cleanPoints;
  }
  return clean;
}

function luminancePercentile(histogram, total, fraction) {
  let sum = 0;
  for (let value = 0; value < histogram.length; value++) {
    sum += histogram[value];
    if (sum >= total * fraction) return value;
  }
  return 255;
}

function alphaBlur(gray, weight, W, H, sigma) {
  if (!weight) return gaussianBlur(gray, W, H, sigma);
  const weighted = Float32Array.from(gray, (value, i) => value * weight[i]);
  const values = gaussianBlur(weighted, W, H, sigma);
  const weights = gaussianBlur(weight, W, H, sigma);
  for (let i = 0; i < values.length; i++) {
    values[i] = weights[i] > 0.0001 ? values[i] / weights[i] : gray[i];
  }
  return values;
}

function adaptiveEnhance(gray, mask, weight, W, H, p, stats) {
  const profile = CONTENT_PROFILES[p.content];
  const range = stats.high - stats.low;
  const detail = p.detail / 100;
  const useDetail = profile.fine && detail && range > 12;
  const pitch = p.dpi / 25.4;
  const fine = useDetail ? alphaBlur(gray, weight, W, H, Math.max(0.65, 0.18 * pitch)) : null;
  const broad = useDetail ? alphaBlur(gray, weight, W, H, Math.max(1.2, 0.84 * pitch)) : null;
  const centered = Math.max(0, 1 - Math.abs(stats.median - 128) / 80);
  const expansion = p.content !== 'graphics' && range >= 36
    ? clamp((160 - range) / 850, 0, 0.11) * centered : 0;
  for (let i = 0; i < gray.length; i++) {
    if (!mask[i]) continue;
    const value = gray[i];
    let adjusted = value + expansion * (value - stats.median) * (4 * value * (255 - value) / 65025);
    if (fine) {
      const high = value - fine[i];
      const mid = fine[i] - broad[i];
      const suppress = Math.abs(high) / (Math.abs(high) + profile.floor);
      const delta = (profile.fine * high * suppress + profile.broad * mid) * detail;
      const limit = Math.min(profile.ceiling, 4 + 0.42 * Math.min(value, 255 - value));
      adjusted += limit * Math.tanh(delta / limit);
    }
    gray[i] = clamp(adjusted, 0, 255);
  }
}

function interpolateTone(points){
  const lut = new Float32Array(256);
  let segment = 1;
  for (let i = 0; i < lut.length; i++) {
    while (i > points[segment][0]) segment++;
    const [x0, y0] = points[segment - 1], [x1, y1] = points[segment];
    lut[i] = y0 + (y1 - y0) * (i - x0) / (x1 - x0);
  }
  return lut;
}

function inverseResponse(points){
  const lut = new Float32Array(256);
  let segment = 1;
  for (let i = 0; i < lut.length; i++) {
    const target = i / 255;
    while (target > points[segment][1]) segment++;
    const [c0, r0] = points[segment - 1], [c1, r1] = points[segment];
    lut[i] = 255 * (c0 + (c1 - c0) * (target - r0) / (r1 - r0));
  }
  return lut;
}

function sampleTone(lut, value){
  const lower = Math.floor(value);
  const upper = Math.min(255, lower + 1);
  return lut[lower] + (lut[upper] - lut[lower]) * (value - lower);
}

function processRaster(pixels, W, H, p) {
  const count = W * H;
  const gray = new Float32Array(count);
  const mask = new Uint8Array(count);
  const histogram = new Float64Array(256);
  const legacy = p.mode === 'legacy';
  let transparent = false, total = 0;
  for (let i = 0, j = 0; i < count; i++, j += 4) {
    const alpha = pixels[j + 3];
    if (alpha < 255) transparent = true;
    mask[i] = alpha >= (legacy ? 128 : 1) ? 1 : 0;
    const tone = 0.2126 * pixels[j] + 0.7152 * pixels[j + 1] + 0.0722 * pixels[j + 2];
    gray[i] = tone;
    histogram[Math.round(tone)] += alpha;
    total += alpha;
  }
  const stats = total ? {
    low: luminancePercentile(histogram, total, 0.01),
    median: luminancePercentile(histogram, total, 0.5),
    high: luminancePercentile(histogram, total, 0.99),
    shadows: histogram[0] / total, highlights: histogram[255] / total,
  } : {low: 0, median: 0, high: 0, shadows: 0, highlights: 0};
  const weight = transparent && !legacy ? new Float32Array(count) : null;
  if (weight) for (let i = 0; i < count; i++) weight[i] = pixels[4 * i + 3] / 255;

  if (total && ['preset', 'automatic'].includes(p.mode)) adaptiveEnhance(gray, mask, weight, W, H, p, stats);

  const factor = (259 * (p.contrast + 255)) / (255 * (259 - p.contrast));
  const toneCurve = v => 255 * Math.pow(clamp(factor * (v - 128) + 128 + p.brightness, 0, 255) / 255, 1 / p.gamma);
  const lut = Float32Array.from({length: 256}, (_, v) => toneCurve(v));
  for (let i = 0; i < count; i++) gray[i] = legacy ? lut[Math.round(gray[i])] : toneCurve(gray[i]);

  if (p.usRadius > 0 && p.usAmount > 0) {
    const blur = alphaBlur(gray, weight, W, H, p.usRadius / 2);
    const amount = p.usAmount / 100;
    for (let i = 0; i < count; i++) gray[i] = clamp(gray[i] + (gray[i] - blur[i]) * amount, 0, 255);
  }

  if (p.algo === 'sketch') {
    const inv = Float32Array.from(gray, value => 255 - value);
    const blur = alphaBlur(inv, weight, W, H, Math.max(2, Math.min(W, H) * 0.008));
    for (let i = 0; i < count; i++) {
      const den = 255 - blur[i];
      const dodge = den <= 0 ? 255 : Math.min(255, gray[i] * 255 / den);
      gray[i] = dodge * 0.88 + gray[i] * 0.12;
    }
  }

  const enhanced = new Uint8ClampedArray(gray);
  const points = !legacy && p.materialCurves?.[p.material];
  // Measured material curves map coverage to physical response. The chart baseline
  // maps tone to digital luminance and is only used without a calibration curve.
  const benchmarkTone = !points && p.mode === 'preset' && MATERIAL_PRESETS[p.material].tone;
  const toneBaseline = benchmarkTone ? interpolateTone(benchmarkTone) : null;
  const response = points ? inverseResponse(points) : null;
  for (let i = 0; i < count; i++) {
    const tone = toneBaseline ? sampleTone(toneBaseline, gray[i]) : gray[i];
    let desiredCoverage = p.invert ? tone : 255 - tone;
    if (response) desiredCoverage = sampleTone(response, desiredCoverage);
    if (weight) desiredCoverage *= weight[i];
    gray[i] = p.invert || weight || response || toneBaseline ? 255 - desiredCoverage : gray[i];
  }
  const coverage = Uint8ClampedArray.from(gray, (value, index) => mask[index] ? 255 - value : 0);
  let burn;
  if (p.algo === 'bayer') burn = orderedDither(gray, W, H, mask, BAYER8);
  else if (p.algo === 'halftone') burn = orderedDither(gray, W, H, mask, DOT8);
  else if (p.algo === 'threshold') burn = thresholdDither(gray, W, H, mask);
  else burn = errorDiffuse(gray, W, H, mask, KERNELS[p.algo === 'sketch' ? 'jarvis' : p.algo], transparent && !legacy);
  return {burn, mask, enhanced, coverage, stats, W, H};
}
