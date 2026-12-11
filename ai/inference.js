"use strict";

const meanImageNet = [0.485, 0.456, 0.406];
const stdImageNet = [0.229, 0.224, 0.225];
let runtimePromise;
const progress = text => postMessage({type: 'progress', text});

async function unpack(base64){
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64) :
    Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

function runtime(module64, wasm64, shim64){
  runtimePromise ||= (async () => {
    const [module, wasm, shim] = await Promise.all([unpack(module64), unpack(wasm64), unpack(shim64)]);
    const url = URL.createObjectURL(new Blob([module], {type:'text/javascript'}));
    try {
      const ort = await import(url);
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmPaths = {
        mjs: URL.createObjectURL(new Blob([shim], {type:'text/javascript'})),
        wasm: URL.createObjectURL(new Blob([wasm], {type:'application/wasm'})),
      };
      ort.env.logLevel = 'error';
      return ort;
    } finally { URL.revokeObjectURL(url); }
  })();
  return runtimePromise;
}

function rgbaCanvas(pixels, width, height){
  const surface = new OffscreenCanvas(width, height);
  surface.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
  return surface;
}

function toTensor(ort, pixels, width, height, mean, std, divisor = 255, neutral = 128){
  const plane = width * height;
  const rgb = new Float32Array(plane * 3);
  for (let i = 0, j = 0; i < plane; i++, j += 4) {
    const alpha = pixels[j + 3] / 255;
    for (let channel = 0; channel < 3; channel++) {
      const component = pixels[j + channel] * alpha + neutral * (1 - alpha);
      rgb[channel * plane + i] = (component / divisor - mean[channel]) / std[channel];
    }
  }
  return new ort.Tensor('float32', rgb, [1, 3, height, width]);
}

async function infer(ort, session, model, input){
  const actualInput = model.input || session.inputNames[0];
  const actualOutput = model.output || session.outputNames[0];
  let outputs;
  try {
    outputs = await session.run({[actualInput]: input}, [actualOutput]);
    const tensor = outputs[actualOutput];
    if (!tensor || tensor.type !== 'float32') throw new Error('Expected float32 graph output.');
    return {shape: [...tensor.dims], data: (await tensor.getData()).slice()};
  } finally {
    input.dispose();
    if (outputs) for (const tensor of Object.values(outputs)) tensor.dispose();
  }
}

async function segment(ort, session, model, surface){
  const adapter = model.adapter || model.id;
  const portrait = adapter === 'modnet';
  const short = Math.min(surface.width, surface.height), long = Math.max(surface.width, surface.height);
  const scale = Math.min(512 / short, 1024 / long);
  const size = model.side || 1024;
  const width = portrait ? Math.max(32, Math.round(surface.width * scale / 32) * 32) : size;
  const height = portrait ? Math.max(32, Math.round(surface.height * scale / 32) * 32) : size;
  const reduced = new OffscreenCanvas(width, height);
  const ctx = reduced.getContext('2d', {willReadFrequently:true});
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(surface, 0, 0, width, height);
  const {data: rgba} = ctx.getImageData(0, 0, width, height);
  const mean = portrait || adapter === 'rmbg14' ? [0.5, 0.5, 0.5] : meanImageNet;
  const std = portrait ? [0.5, 0.5, 0.5] : adapter === 'rmbg14' ? [1, 1, 1] : stdImageNet;
  let divisor = 255;
  if (model.id === 'u2netp') {
    divisor = 1;
    for (let i = 0; i < rgba.length; i += 4) {
      divisor = Math.max(divisor, rgba[i], rgba[i + 1], rgba[i + 2]);
    }
  }
  const input = toTensor(ort, rgba, width, height, mean, std, divisor);
  progress('Running ' + model.label + '…');
  const {data, shape} = await infer(ort, session, model, input);
  const [batch, channels, outH, outW] = shape;
  if (batch !== 1 || channels !== 1 || outH * outW !== data.length || !data.length) {
    throw new Error('Model returned an incompatible matte.');
  }
  let minimum = 0, maximum = 1;
  if (model.activation === 'minmax') {
    minimum = Infinity;
    maximum = -Infinity;
    for (const value of data) { minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); }
  }
  const matte = reduced.getContext('2d').createImageData(outW, outH);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    let value = data[i];
    if (!Number.isFinite(value)) throw new Error('The model produced a non-finite matte.');
    if (model.activation === 'sigmoid') value = 1 / (1 + Math.exp(-value));
    matte.data[j] = matte.data[j + 1] = matte.data[j + 2] =
      255 * (value - minimum) / Math.max(1e-6, maximum - minimum);
    matte.data[j + 3] = 255;
  }
  const raw = rgbaCanvas(matte.data, outW, outH);
  const aligned = new OffscreenCanvas(surface.width, surface.height);
  const alignedCtx = aligned.getContext('2d', {willReadFrequently:true});
  alignedCtx.drawImage(raw, 0, 0, aligned.width, aligned.height);
  const alignedPixels = alignedCtx.getImageData(0, 0, aligned.width, aligned.height).data;
  const mask = new Uint8Array(aligned.width * aligned.height);
  for (let i = 0; i < mask.length; i++) mask[i] = alignedPixels[i * 4];
  return {pixels: mask, width: aligned.width, height: aligned.height};
}

function reflectedIndex(index, size){
  const period = 2 * size;
  const offset = ((index % period) + period) % period;
  return offset < size ? offset : period - 1 - offset;
}

function reflectedTile(pixels, width, height, x0, y0, side){
  const tile = new Uint8ClampedArray(side * side * 4);
  for (let y = 0, to = 0; y < side; y++) {
    const row = reflectedIndex(y0 + y, height) * width;
    for (let x = 0; x < side; x++, to += 4) {
      const from = (row + reflectedIndex(x0 + x, width)) * 4;
      tile.set(pixels.subarray(from, from + 4), to);
    }
  }
  return tile;
}

async function upscale(ort, session, model, surface, tileSize){
  const scale = model.scale;
  const W = surface.width * scale, H = surface.height * scale;
  if (W * H > 16_000_000 || Math.max(W, H) > 12000) {
    throw new Error('The native upscale exceeds 16 MP or 12,000 px per side. Crop the source or use conventional resize.');
  }
  const source = surface.getContext('2d', {willReadFrequently:true});
  const alphaSurface = new OffscreenCanvas(W, H);
  const alphaCtx = alphaSurface.getContext('2d', {willReadFrequently:true});
  alphaCtx.imageSmoothingQuality = 'high';
  alphaCtx.drawImage(surface, 0, 0, W, H);
  const {data: result} = alphaCtx.getImageData(0, 0, W, H);
  const side = model.tileSide;
  const pad = side ? model.tileContext : 32;
  const tile = side ? side - 2 * pad : tileSize || 128;
  const sourcePixels = side && source.getImageData(0, 0, surface.width, surface.height).data;
  const total = Math.ceil(surface.width / tile) * Math.ceil(surface.height / tile);
  let done = 0;
  for (let y = 0; y < surface.height; y += tile) {
    for (let x = 0; x < surface.width; x += tile) {
      const x0 = side ? x - pad : Math.max(0, x - pad);
      const y0 = side ? y - pad : Math.max(0, y - pad);
      const x1 = Math.min(surface.width, x + tile), y1 = Math.min(surface.height, y + tile);
      const width = side || Math.min(surface.width, x1 + pad) - x0;
      const height = side || Math.min(surface.height, y1 + pad) - y0;
      const rgba = side ? reflectedTile(sourcePixels, surface.width, surface.height, x0, y0, side)
        : source.getImageData(x0, y0, width, height).data;
      const input = toTensor(ort, rgba, width, height, [0, 0, 0], [1, 1, 1]);
      const {data, shape} = await infer(ort, session, model, input);
      const outW = width * scale, outH = height * scale;
      if (shape[0] !== 1 || shape[1] !== 3 || shape[2] !== outH || shape[3] !== outW) {
        throw new Error('Model output does not match the advertised upscale factor.');
      }
      const plane = outW * outH;
      for (let row = y * scale; row < y1 * scale; row++) {
        let i = (row - y0 * scale) * outW + (x - x0) * scale;
        let j = (row * W + x * scale) * 4;
        for (let col = x * scale; col < x1 * scale; col++, i++, j += 4) {
          if (!Number.isFinite(data[i] + data[i + plane] + data[i + 2 * plane])) throw new Error('Upscaler returned invalid pixels.');
          result[j] = data[i] * 255;
          result[j + 1] = data[i + plane] * 255;
          result[j + 2] = data[i + 2 * plane] * 255;
        }
      }
      progress('Upscaling tile ' + (++done) + ' / ' + total + '…');
    }
  }
  return {pixels: result, width: W, height: H};
}

async function adapterInfo(){
  const adapter = await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if (!adapter) return null;
  return {fp16: adapter.features.has('shader-f16'), maxBufferSize: adapter.limits.maxBufferSize,
    maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    maxTextureDimension2D: adapter.limits.maxTextureDimension2D, vendor: adapter.info?.vendor || ''};
}

function verifySession(session, model){
  if (session.inputNames.length !== 1 || (model.input && !session.inputNames.includes(model.input)) ||
      (model.output && !session.outputNames.includes(model.output))) throw new Error('Unexpected ONNX tensor names.');
  const input = session.inputMetadata[0];
  if (input.type !== 'float32' || input.shape.length !== 4 || input.shape[1] !== 3) {
    throw new Error('Expected an NCHW float32 RGB input.');
  }
}

onmessage = async ({data: job}) => {
  try {
    if (job.type === 'diagnostic') {
      postMessage({type:'diagnostic', adapter:await adapterInfo()});
      return;
    }
    const {model, width, height, pixels, backend} = job;
    const start = performance.now();
    progress('Initializing the offline runtime…');
    const ort = await runtime(job.module64, job.wasm64, job.shim64);
    progress('Reading ' + model.label + ' weights…');
    const weights = typeof job.weights === 'string' ? await unpack(job.weights) : new Uint8Array(await job.weights.arrayBuffer());
    const surface = rgbaCanvas(pixels, width, height);
    const gpu = backend !== 'wasm' && await adapterInfo().catch(() => null);
    const canGpu = gpu && (!model.fp16 || gpu.fp16) &&
      gpu.maxBufferSize >= (model.minimumBuffer || 0) && gpu.maxStorageBufferBindingSize >= (model.minimumStorage || 0);
    const providers = canGpu ? ['webgpu'] : [];
    if (backend !== 'webgpu' && model.wasm) providers.push('wasm');
    const failures = [];
    if (!providers.length) throw new Error('This model has no matching GPU or enabled WASM backend.');
    for (const provider of providers) {
      let session;
      try {
        progress('Opening ' + model.label + ' on ' + provider.toUpperCase() + '…');
        const begun = performance.now();
        const options = {executionProviders:[provider], graphOptimizationLevel:'all'};
        if (provider === 'webgpu') options.extra = {session:{disable_cpu_ep_fallback:'1'}};
        session = await ort.InferenceSession.create(weights, options);
        verifySession(session, model);
        const runStart = performance.now();
        const result = model.task === 'remove' ? await segment(ort, session, model, surface) :
          await upscale(ort, session, model, surface, job.tileSize);
        const inferenceMs = Math.round(performance.now() - runStart);
        await session.release();
        session = null;
        postMessage({type:'result', result, provider, failures, inferenceMs,
          initializeMs: Math.round(runStart - begun), elapsed:Math.round(performance.now() - start)}, [result.pixels.buffer]);
        return;
      } catch (error) {
        failures.push(provider.toUpperCase() + ': ' + (error.message || String(error)));
      } finally { if (session) await session.release().catch(() => {}); }
    }
    throw new Error(failures.join(' · '));
  } catch (error) { postMessage({type:'error', text:error.message || String(error)}); }
};
