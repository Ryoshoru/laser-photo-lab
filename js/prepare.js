"use strict";

const aiManifest = JSON.parse($('modelManifest').textContent);
const aiModels = aiManifest.models;
const aiImports = new Map();
const compareExcluded = new Set();
let reviewRevision = 0, reviewWorker, rejectReview, reviewUrl;
const prep = {remove:null, upscale:null, results:[], input:null, task:'remove', run:0, busy:false, adapter:undefined};
let aiWorker, aiReject, aiWorkerUrl, aiWorkerPrimed = false;

function aiStatus(text){ $('aiStatus').textContent = text; }

function permittedModel(model){
  if (model.bundled) return true;
  const entry = aiImports.get(model.id);
  return !!entry && (!model.restricted || entry.authorized && (!$('aiCommercial').checked || entry.commercial));
}

function selectableModels(task){
  const backend = $('aiBackend').value;
  return aiModels.filter(model => model.task === task && permittedModel(model) &&
    (backend !== 'wasm' || model.wasm) &&
    (backend === 'wasm' || prep.adapter !== null || backend === 'auto' && model.wasm) &&
    (backend !== 'webgpu' || prep.adapter?.fp16 !== false || !model.fp16));
}

function requestedScale(source){
  if (!source) return 0;
  const {W, H} = targetPx();
  const [width, height] = params.rotation % 180 ? [source.height, source.width] : [source.width, source.height];
  return Math.max(W / width, H / height);
}

function refreshAi(){
  const task = $('aiTask').value;
  const before = $('aiModel').value;
  const models = selectableModels(task);
  $('aiModel').replaceChildren(new Option('Automatic', ''), ...models.map(model =>
    new Option(model.label + (model.experimental ? ' (experimental)' : ''), model.id)));
  if (models.some(model => model.id === before)) $('aiModel').value = before;
  const unavailable = !state.source || params.mode === 'legacy' || prep.busy || !models.length;
  $('aiRun').disabled = unavailable;
  $('aiCompare').disabled = unavailable || !models.some(model => !compareExcluded.has(model.id));
  for (const id of ['aiTask', 'aiModel', 'aiBackend', 'aiDevice', 'aiSelfTest', 'aiCommercial']) $(id).disabled = prep.busy;
  const choices = models.map(model => {
    const label = document.createElement('label');
    label.className = 'check';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !compareExcluded.has(model.id);
    checkbox.disabled = prep.busy;
    checkbox.onchange = () => {
      if (checkbox.checked) compareExcluded.delete(model.id);
      else compareExcluded.add(model.id);
      $('aiCompare').disabled = !models.some(candidate => !compareExcluded.has(candidate.id));
    };
    label.append(checkbox, model.label);
    return label;
  });
  $('aiShortlistOptions').replaceChildren(...choices);
  const factor = task === 'upscale' && requestedScale(prep.remove?.surface || state.source);
  $('aiScaleNote').textContent = factor ?
    `Requested enlargement: ${factor.toFixed(2)}×` + (factor <= 1.15
      ? ' · Automatic uses conventional resize.' : factor > 4
        ? ' · The target exceeds the model scale. Fine details may change.' :
        factor <= 2 ? ' · Included models use 4× followed by final downsampling.' : '') : '';
  $('aiCancel').disabled = !prep.busy;
  $('aiUndo').disabled = $('aiReset').disabled = $('aiSaveCutout').disabled = !(prep.remove || prep.upscale);
  $('aiSummary').textContent = state.aiProvenance?.length ?
    state.aiProvenance.map(info => info.label).join(' → ') : 'AI preprocessing off';
}

function describeImport(){
  const model = aiModels.find(m => m.id === $('aiImportModel').value);
  const entry = aiImports.get(model.id);
  $('aiRights').hidden = !model.restricted;
  $('aiAuth').checked = entry?.authorized || false;
  $('aiAuthCommercial').checked = entry?.commercial || false;
  const pinned = /^[0-9a-f]{40}$/.test(model.revision);
  $('aiModelSource').href = pinned ? model.source + '/blob/' + model.revision + '/' + model.remoteFile : model.source;
  $('aiAdditionalTerms').hidden = !model.additionalTerms;
  if (model.additionalTerms) $('aiAdditionalTerms').href = model.additionalTerms;
  $('aiImport').disabled = !!model.bundled;
  $('aiForget').disabled = !entry;
  const availability = model.bundled ? 'Included' : entry ? 'Imported for this session' : 'Local import required';
  $('aiModelInfo').textContent =
    `${availability} · ${(model.size/1e6).toFixed(1)} MB · ${model.license} · ${model.wasm ? 'WebGPU / WASM' : 'WebGPU'}` +
    (model.experimental ? ' · experimental compatibility' : '') +
    (model.sha256 ? '' : ' · gated publisher checksum unavailable');
}

function stopWorker(){
  if (aiWorker) aiWorker.terminate();
  aiWorker = null;
  aiWorkerPrimed = false;
  if (aiReject) aiReject(new Error('Cancelled'));
  aiReject = null;
}

function requestWorker(data, transfers = []){
  return new Promise((resolve, reject) => {
    aiWorkerUrl ||= URL.createObjectURL(new Blob([$('aiWorkerCode').textContent], {type:'text/javascript'}));
    aiWorker ||= new Worker(aiWorkerUrl);
    const worker = aiWorker;
    aiReject = reject;
    worker.onmessage = ({data: response}) => {
      if (response.type === 'progress') { aiStatus(response.text); return; }
      aiReject = null;
      if (response.type === 'error') reject(new Error(response.text));
      else resolve(response);
    };
    worker.onerror = event => {
      aiReject = null;
      stopWorker();
      reject(new Error(event.message || 'The browser stopped the AI worker.'));
    };
    worker.postMessage(data, transfers);
  });
}

function rgbaSurface(width, height, pixels){
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  if (pixels) surface.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
  return surface;
}

function alphaSettings(){
  return {
    cutoff: clamp($('aiThreshold').valueAsNumber || 0, 0, 0.9),
    feather: clamp($('aiFeather').valueAsNumber || 0, 0, 1),
  };
}

function applyMatte(source, result, settings, showMask = false){
  const {width, height} = result;
  const surface = rgbaSurface(width, height);
  const ctx = surface.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(source, 0, 0);
  const rgb = ctx.getImageData(0, 0, width, height);
  const {cutoff, feather} = settings;
  const span = Math.max(0.001, feather * (1 - cutoff));
  for (let i = 0, j = 0; i < result.pixels.length; i++, j += 4) {
    const alpha = clamp((result.pixels[i] / 255 - cutoff) / span, 0, 1);
    const combined = Math.round(rgb.data[j + 3] * alpha);
    if (showMask) {
      rgb.data[j] = rgb.data[j + 1] = rgb.data[j + 2] = combined;
      rgb.data[j + 3] = 255;
    } else rgb.data[j + 3] = combined;
  }
  ctx.putImageData(rgb, 0, 0);
  return surface;
}

function candidateSurface(candidate, mask = false){
  if (prep.task === 'remove') return applyMatte(prep.input, candidate.result, alphaSettings(), mask);
  return rgbaSurface(candidate.result.width, candidate.result.height, candidate.result.pixels);
}

function applyCandidate(candidate){
  const {model, provider, inferenceMs, result} = candidate;
  if (!permittedModel(model)) { aiStatus('The current license settings exclude this result.'); return; }
  const task = model.task;
  const surface = candidateSurface(candidate);
  const provenance = {id:model.id, label:model.label, task, provider, revision:model.revision, dtype:model.fp16 ? 'fp16 weights' : 'fp32',
    width:result.width, height:result.height, scale:model.scale || 1, inferenceMs,
    ...(task === 'remove' ? alphaSettings() : {})};
  if (task === 'remove') {
    prep.remove = {surface, provenance, source:prep.input, candidate};
    prep.upscale = null;
  } else prep.upscale = {surface, provenance};
  applyStages();
  aiStatus(model.label + ' applied. The engraving dimensions are unchanged.');
}

function applyStages(){
  state.prepared = (prep.upscale || prep.remove)?.surface || null;
  state.aiProvenance = [prep.remove?.provenance, prep.upscale?.provenance].filter(Boolean);
  refreshAi();
  scheduleRender();
}

function stopReview(){
  reviewRevision++;
  if (reviewWorker) reviewWorker.terminate();
  reviewWorker = null;
  if (rejectReview) rejectReview(new Error('Preview changed'));
  rejectReview = null;
}

function clearComparison(){
  stopReview();
  prep.results = [];
  prep.input = null;
  $('aiResults').replaceChildren();
  $('aiReview').hidden = true;
}

function resetPreparation(render = true){
  prep.run++;
  prep.busy = false;
  stopWorker();
  clearComparison();
  prep.remove = prep.upscale = null;
  state.prepared = null;
  state.aiProvenance = [];
  refreshAi();
  if (render) scheduleRender();
}

function previewCanvas(source, view, grid){
  const scale = Number($('aiZoom').value);
  const displayW = grid?.W || source.width;
  const displayH = grid?.H || source.height;
  const k = Math.min(1, (!scale ? 500 : 1600) / Math.max(displayW, displayH));
  const canvas = rgbaSurface(Math.max(1, Math.round(displayW*k)), Math.max(1, Math.round(displayH*k)));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (scale) {
    canvas.style.width = Math.round(displayW * scale) + 'px';
    canvas.style.height = Math.round(displayH * scale) + 'px';
  } else {
    canvas.style.width = '100%';
    canvas.style.height = '100%';
  }
  view.append(canvas);
}

function materialCard(source, view, grid, revision){
  return new Promise((resolve, reject) => {
    rejectReview = reject;
    const W = grid.W, H = grid.H;
    if (W * H > 8_500_000 || Math.max(W, H) > MAX_SIDE) {
      rejectReview = null;
      reject(new Error('Material comparison is limited to 8.5 MP.'));
      return;
    }
    const surface = rgbaSurface(W, H);
    const ctx = surface.getContext('2d', {willReadFrequently:true});
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(transformedSource(source), 0, 0, W, H);
    const {data: pixels} = ctx.getImageData(0, 0, W, H);
    const renderPreview = result => {
      if (revision !== reviewRevision) return;
      if (result.error) { reject(new Error(result.error)); return; }
      applyTexts(result.burn, result.mask, W, H, false);
      const canvas = rgbaSurface(W, H);
      const paint = canvas.getContext('2d');
      drawMaterialBg(paint, params.material, W, H);
      paint.drawImage(makeBurnLayer(true, result), 0, 0);
      previewCanvas(canvas, view, grid);
      resolve();
    };
    const code = $('rasterWorkerCode').textContent;
    reviewUrl ||= URL.createObjectURL(new Blob([code], {type:'text/javascript'}));
    reviewWorker ||= new Worker(reviewUrl);
    reviewWorker.onmessage = ({data}) => {
      rejectReview = null;
      try { renderPreview(data); } catch (error) { reject(error); }
    };
    reviewWorker.onerror = () => { rejectReview = null; reject(new Error('The preview worker stopped.')); };
    reviewWorker.postMessage({pixels, W, H, recipe:{...params}}, [pixels.buffer]);
  });
}

async function renderMaterialCards(pending, grid, revision){
  for (const {surface, image, detail} of pending) {
    if (revision !== reviewRevision) return;
    try {
      await materialCard(surface, image, grid, revision);
      detail.textContent = detail.dataset.final;
    } catch (error) {
      if (revision === reviewRevision) detail.textContent = error.message;
    }
  }
  if (revision === reviewRevision && reviewWorker) {
    reviewWorker.terminate();
    reviewWorker = null;
  }
}

function updateReview(){
  stopReview();
  const revision = reviewRevision;
  const root = $('aiResults');
  root.replaceChildren();
  if (!prep.input) return;
  const showMaterial = $('aiView').value === 'material';
  const showMask = prep.task === 'remove' && $('aiView').value === 'mask';
  const grid = prep.task === 'upscale' || showMaterial ? targetPx() : null;
  $('aiReview').hidden = false;
  $('aiView').querySelector('[value=mask]').disabled = prep.task === 'upscale';
  $('aiThresholdField').hidden = $('aiFeatherField').hidden = prep.task === 'upscale';
  const cards = [{label:grid ? 'Conventional resize' : 'Original', surface:prep.input}, ...prep.results];
  const panels = [], pending = [];
  for (const candidate of cards) {
    const card = document.createElement('article');
    card.className = 'aiCard';
    const title = document.createElement('h3');
    title.textContent = candidate.label || candidate.model.label;
    const detail = document.createElement('p');
    detail.className = 'hint';
    const image = document.createElement('div');
    image.className = 'aiImage';
    image.dataset.bg = $('aiBackground').value;
    card.append(title, detail, image);
    if (candidate.error) {
      detail.textContent = candidate.error;
      image.hidden = true;
    } else {
      const surface = candidate.surface || candidateSurface(candidate, showMask);
      detail.textContent = candidate.surface ? (grid ? `${grid.W} × ${grid.H} comparison grid` :
        `${surface.width} × ${surface.height} source`) :
        `${candidate.provider.toUpperCase()} · ${candidate.model.fp16 ? 'FP16' : 'FP32'} · ${(candidate.inferenceMs/1000).toFixed(2)} s`;
      if (showMaterial) {
        detail.dataset.final = detail.textContent;
        detail.textContent = 'Rendering material…';
        pending.push({surface, image, detail});
      } else previewCanvas(surface, image, grid);
      if (candidate.failures?.length) detail.title = candidate.failures.join(' · ');
      panels.push(image);
      if (!candidate.surface) {
        const use = document.createElement('button');
        use.textContent = 'Use this result';
        use.onclick = () => applyCandidate(candidate);
        card.append(use);
      }
    }
    root.append(card);
  }
  if (pending.length) void renderMaterialCards(pending, grid, revision);
  if ($('aiZoom').value !== 'fit') {
    for (const panel of panels) panel.onscroll = () => {
      for (const other of panels) if (panel !== other) {
        const left = Math.round(panel.scrollLeft / Math.max(1, panel.scrollWidth-panel.clientWidth) * Math.max(0, other.scrollWidth-other.clientWidth));
        const top = Math.round(panel.scrollTop / Math.max(1, panel.scrollHeight-panel.clientHeight) * Math.max(0, other.scrollHeight-other.clientHeight));
        if (Math.abs(other.scrollLeft - left) > 2) other.scrollLeft = left;
        if (Math.abs(other.scrollTop - top) > 2) other.scrollTop = top;
      }
    };
  }
}

function workerModel(model, input, backend = $('aiBackend').value, tileSize = 128){
  const {width, height} = input;
  const {data: pixels} = input.getContext('2d', {willReadFrequently:true}).getImageData(0, 0, width, height);
  const data = {model, width, height, pixels, backend, tileSize, weights: model.bundled ?
    $('weights-' + model.id).textContent : aiImports.get(model.id).file};
  if (!aiWorkerPrimed) {
    data.module64 = $('ortModule').textContent;
    data.wasm64 = $('ortWasm').textContent;
    data.shim64 = $('ortShim').textContent;
  }
  aiWorkerPrimed = true;
  return requestWorker(data, [pixels.buffer]);
}

async function startPreparation(compare){
  if (prep.busy || !state.source || params.mode === 'legacy') return;
  const task = $('aiTask').value;
  const source = task === 'upscale' && prep.remove ? prep.remove.surface : state.source;
  const candidates = selectableModels(task);
  const explicit = $('aiModel').value;
  const recommended = task === 'remove' && params.content === 'people' ?
    candidates.find(m => m.id === 'modnet') : task === 'remove' ?
    candidates.find(m => m.id === 'u2netp') : candidates.find(m => m.id === 'realesr50');
  const models = compare ? candidates.filter(model => !compareExcluded.has(model.id)) : [candidates.find(m => m.id === explicit) || recommended || candidates[0]].filter(Boolean);
  if (!models.length) { aiStatus('No installed model matches the current settings.'); return; }
  if (source.width * source.height > 12_000_000) {
    aiStatus('The AI source limit is 12 MP. Crop the image or open a smaller copy.');
    return;
  }
  if (task === 'upscale') {
    const factor = requestedScale(source);
    if (!explicit && !compare && factor <= 1.15) {
      aiStatus(factor <= 1 ? 'The source already meets the target. No upscale was applied.' :
        'Conventional resize covers this small enlargement. No AI upscale was applied.');
      return;
    }
    if (source.width * source.height * 16 > 16_000_000) {
      aiStatus('4× would exceed 16 MP. Crop the source or use conventional resize.');
      return;
    }
  }
  const token = ++prep.run;
  prep.task = task;
  prep.input = source;
  prep.results = [];
  prep.busy = true;
  refreshAi();
  updateReview();
  try {
    for (const model of models) {
      if (token !== prep.run) return;
      try {
        const response = await workerModel(model, source);
        if (token === prep.run) prep.results.push({model, ...response});
      } catch (error) {
        if (token === prep.run) prep.results.push({model, error:error.message});
      }
      if (token === prep.run) updateReview();
    }
    if (token === prep.run) {
      const chosen = prep.results.find(candidate => !candidate.error);
      if (chosen && !compare) applyCandidate(chosen);
      else if (chosen) aiStatus('Choose a result to apply it.');
      else aiStatus('No candidate finished. Model details are shown under each result.');
    }
  } finally {
    if (token === prep.run) {
      prep.busy = false;
      refreshAi();
    }
  }
}

for (const model of aiModels) $('aiImportModel').add(new Option(model.label, model.id));
$('aiImportModel').onchange = describeImport;
$('aiTask').onchange = () => {
  if (prep.busy) return;
  $('aiView').value = 'cutout';
  clearComparison();
  refreshAi();
};
$('aiBackend').onchange = refreshAi;
$('aiCommercial').onchange = () => {
  const remove = prep.remove && aiModels.find(m => m.id === prep.remove.provenance.id);
  if (remove && !permittedModel(remove)) {
    prep.remove = prep.upscale = null;
    applyStages();
    aiStatus('The applied model result was cleared for commercial mode.');
  }
  refreshAi();
};
$('aiAuth').onchange = $('aiAuthCommercial').onchange = () => {
  const entry = aiImports.get($('aiImportModel').value);
  if (entry) {
    entry.authorized = $('aiAuth').checked;
    entry.commercial = $('aiAuthCommercial').checked;
    $('aiCommercial').onchange();
  }
};
$('aiImport').onclick = () => {
  const model = aiModels.find(m => m.id === $('aiImportModel').value);
  if (model.restricted && !$('aiAuth').checked) {
    aiStatus('Review the model terms and confirm applicable rights before importing.');
    return;
  }
  $('aiModelFile').click();
};
$('aiModelFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const model = aiModels.find(m => m.id === $('aiImportModel').value);
  const authorized = $('aiAuth').checked, commercial = $('aiAuthCommercial').checked;
  try {
    if (!file.name.toLowerCase().endsWith('.onnx') || file.size !== model.size) {
      throw new Error('Choose the exact single-file ONNX build listed for this model.');
    }
    aiStatus('Verifying the local model file…');
    const checksum = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const sha = Array.from(new Uint8Array(checksum), n => n.toString(16).padStart(2, '0')).join('');
    if (model.sha256 && sha !== model.sha256) throw new Error('SHA-256 does not match the listed artifact.');
    aiImports.set(model.id, {file, authorized, commercial, sha});
    describeImport();
    refreshAi();
    aiStatus(model.label + ' imported for this session.');
  } catch (error) { aiStatus(error.message); }
};
$('aiForget').onclick = () => {
  aiImports.delete($('aiImportModel').value);
  $('aiCommercial').onchange();
  describeImport();
  clearComparison();
};
$('aiDevice').onclick = async () => {
  if (prep.busy) return;
  const token = ++prep.run;
  prep.busy = true;
  refreshAi();
  try {
    const {adapter} = await requestWorker({type:'diagnostic'});
    if (token !== prep.run) return;
    prep.adapter = adapter;
    aiStatus(adapter ? `Adapter available · FP16 ${adapter.fp16 ? 'yes' : 'no'} · max storage binding ${Math.round(adapter.maxStorageBufferBindingSize/1048576)} MiB. Run a model to verify execution.` :
      'No WebGPU adapter is available. The included models can run on WASM.');
  } catch (error) {
    if (token === prep.run) aiStatus(error.message);
  } finally {
    if (token === prep.run) { prep.busy = false; refreshAi(); }
  }
};
$('aiSelfTest').onclick = async () => {
  if (prep.busy) return;
  const token = ++prep.run;
  prep.busy = true;
  refreshAi();
  try {
    const source = rgbaSurface(40, 31);
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#5490bb'; ctx.fillRect(0, 0, 40, 31);
    ctx.fillStyle = '#de9e56'; ctx.fillRect(10, 7, 18, 19);
    const result = await workerModel(aiModels.find(m => m.id === 'realesr50'), source);
    if (token === prep.run) aiStatus(`Real-ESRGAN executed on ${result.provider.toUpperCase()} · ${result.inferenceMs} ms inference · ${result.result.width} × ${result.result.height}.`);
  } catch (error) {
    if (token === prep.run) aiStatus(error.message);
  } finally {
    if (token === prep.run) { prep.busy = false; refreshAi(); }
  }
};
$('aiRun').onclick = () => startPreparation(false);
$('aiCompare').onclick = () => startPreparation(true);
$('aiCancel').onclick = () => {
  prep.run++;
  prep.busy = false;
  stopWorker();
  refreshAi();
  aiStatus('Cancelled. Applied stages are intact.');
};
$('aiUndo').onclick = () => {
  if (prep.upscale) prep.upscale = null;
  else prep.remove = null;
  applyStages();
};
$('aiReset').onclick = () => { resetPreparation(); aiStatus('Restored the original image.'); };
$('aiSaveCutout').onclick = () => state.prepared?.toBlob(blob => downloadBlob(blob, 'prepared-image.png'), 'image/png');
for (const id of ['aiView', 'aiBackground', 'aiZoom', 'aiThreshold', 'aiFeather']) $(id).onchange = updateReview;
$('aiClose').onclick = () => $('prepareDialog').close();
$('btnPrepare').onclick = () => {
  refreshAi();
  $('prepareDialog').showModal();
  if (!state.source) aiStatus('Open an image to run or compare models.');
  else if (params.mode === 'legacy') aiStatus('Choose Automatic or Manual to prepare an image with AI.');
  else if (!prep.results.length && !prep.busy) aiStatus('Choose an operation and run a model.');
  if ($('aiView').value === 'material' && prep.results.length) updateReview();
};
document.addEventListener('lab-source-change', () => { resetPreparation(false); aiStatus('Source changed.'); });
describeImport();
refreshAi();
