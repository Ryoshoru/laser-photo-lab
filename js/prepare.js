"use strict";

const aiManifest = JSON.parse($('modelManifest').textContent);
const aiModels = aiManifest.models;
const aiImports = new Map();
const compareExcluded = new Set();
let reviewRevision = 0, reviewWorker, rejectReview, reviewUrl;
const prep = {remove:null, upscale:null, results:[], input:null, task:'remove', comparing:false, run:0, busy:false, adapter:undefined};
let aiWorker, aiReject, aiWorkerUrl, aiWorkerPrimed = false;

function aiStatus(text){
  $('aiStatus').textContent = text;
  $('aiStatus').hidden = !text;
}

function importStatus(text){ $('aiImportStatus').textContent = text; }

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
  const task = prep.task;
  const before = $('aiModel').value;
  const models = selectableModels(task);
  $('aiModel').replaceChildren(new Option('Automatic', ''), ...models.map(model =>
    new Option(model.label + (model.experimental ? ' (experimental)' : ''), model.id)));
  if (models.some(model => model.id === before)) $('aiModel').value = before;
  const unavailable = !state.source || params.mode === 'legacy' || prep.busy || !models.length;
  $('aiRun').disabled = unavailable;
  $('aiCompare').disabled = unavailable || !models.some(model => !compareExcluded.has(model.id));
  for (const id of ['aiModel', 'aiBackend', 'aiDevice', 'aiSelfTest', 'aiCommercial']) $(id).disabled = prep.busy;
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
  $('aiScaleNote').hidden = !factor;
  $('aiScaleNote').textContent = factor
    ? `Enlargement at the current engraving size: ${factor.toFixed(2)}×` +
      (factor > 4 ? ' · Fine details may change beyond 4×.' : '')
    : '';
  $('aiCancel').hidden = !prep.busy;
  const applied = Boolean(prep.remove || prep.upscale);
  $('aiStageActions').hidden = !applied;
  $('aiUndo').disabled = $('aiReset').disabled = $('aiSaveCutout').disabled = !applied || prep.busy;
  $('aiSummary').textContent = prep.remove ? 'Background removed' : '';
  $('aiSummary').hidden = !prep.remove;
  $('upscaleSummary').textContent = prep.upscale ? 'Upscaling applied' : 'Optional for small photos';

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
  $('aiForget').hidden = !entry;
  $('aiModelInfo').textContent = `${(model.size/1e6).toFixed(1)} MB · ${model.license}` +
    (entry ? ' · Imported for this session' : '');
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
  } else prep.upscale = {surface, provenance, source:prep.input, ticket:candidate.ticket};
  applyStages();
  aiStatus(task === 'remove' ? 'Cutout applied to the engraving.' : 'Upscaling applied to the engraving.');
  updateReview();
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
  clearAiPreviews();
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
      addAiPreview(canvas, view, grid);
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

function isAppliedCandidate(candidate){
  if (candidate.model?.task === 'upscale') return prep.upscale?.ticket === candidate.ticket;
  const applied = prep.remove;
  if (!applied || applied.candidate !== candidate) return false;
  const {cutoff, feather} = alphaSettings();
  return applied.provenance.cutoff === cutoff && applied.provenance.feather === feather;
}

function updateReview(){
  stopReview();
  clearAiPreviews();
  const revision = reviewRevision;
  const root = $('aiResults');
  root.replaceChildren();
  if (!prep.input) return;

  const upscaling = prep.task === 'upscale';
  const showMaterial = $('aiView').value === 'material';
  const showMask = !upscaling && $('aiView').value === 'mask';
  const grid = showMaterial || (upscaling && prep.results.length) ? targetPx() : null;
  $('aiReview').hidden = false;
  $('aiView').querySelector('[value=mask]').disabled = upscaling;
  $('aiThresholdField').hidden = $('aiFeatherField').hidden = upscaling;
  const pending = [];
  const original = {label:upscaling && grid ? 'Conventional resize' : 'Original', surface:prep.input};
  for (const candidate of [original, ...prep.results]) {
    const card = document.createElement('article');
    card.className = 'aiCard';
    const title = document.createElement('h3');
    title.textContent = candidate.label || (prep.comparing ? candidate.model.label : upscaling ? 'Upscaled image' : 'Cutout');
    const detail = document.createElement('p');
    detail.className = 'hint advanced-only';
    const image = document.createElement('div');
    image.className = 'aiImage';
    image.setAttribute('aria-label', title.textContent + ' preview');
    card.append(title, image, detail);
    if (candidate.error) {
      detail.classList.remove('advanced-only');
      detail.textContent = `${candidate.model.label}: ${candidate.error}`;
      image.hidden = true;
    } else {
      const surface = candidate.surface || candidateSurface(candidate, showMask);
      detail.textContent = candidate.surface
        ? (grid ? `${grid.W} × ${grid.H} comparison grid` : `${surface.width} × ${surface.height} px`)
        : `${candidate.model.label} · ${candidate.provider.toUpperCase()} · ${(candidate.inferenceMs/1000).toFixed(2)} s`;
      if (showMaterial) {
        detail.dataset.final = detail.textContent;
        detail.textContent = 'Rendering material…';
        pending.push({surface, image, detail});
      } else addAiPreview(surface, image, grid);
      if (candidate.failures?.length) detail.title = candidate.failures.join(' · ');
      if (!candidate.surface) {
        const use = document.createElement('button');
        use.type = 'button';
        use.disabled = isAppliedCandidate(candidate);
        use.textContent = use.disabled ? 'Applied to engraving' : 'Use this result';
        use.className = use.disabled ? 'quiet' : 'primary';
        use.onclick = () => applyCandidate(candidate);
        card.append(use);
      }
    }
    root.append(card);
  }
  if (pending.length) void renderMaterialCards(pending, grid, revision);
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
  const task = prep.task;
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
  prep.comparing = compare;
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
        if (token === prep.run) prep.results.push({model, ticket:Symbol(), ...response});
      } catch (error) {
        if (token === prep.run) prep.results.push({model, error:error.message});
      }
      if (token === prep.run) updateReview();
    }
    if (token === prep.run) {
      const chosen = prep.results.find(candidate => !candidate.error);
      if (chosen) aiStatus(compare ? 'Choose the result you want to use.' : 'Check the preview, then use the result to apply it.');
      else aiStatus('Processing failed. See the message under each result.');
    }
  } finally {
    if (token === prep.run) {
      prep.busy = false;
      refreshAi();
    }
  }
}

for (const model of aiModels.filter(model => !model.bundled)) {
  $('aiImportModel').add(new Option(model.label, model.id));
}
$('aiImportModel').onchange = () => { importStatus(''); describeImport(); };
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
    importStatus('Review the model terms and confirm applicable rights before importing.');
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
    importStatus('Verifying the local model file…');
    const checksum = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const sha = Array.from(new Uint8Array(checksum), n => n.toString(16).padStart(2, '0')).join('');
    if (model.sha256 && sha !== model.sha256) throw new Error('SHA-256 does not match the listed artifact.');
    aiImports.set(model.id, {file, authorized, commercial, sha});
    describeImport();
    refreshAi();
    importStatus(model.label + ' imported for this session.');
  } catch (error) { importStatus(error.message); }
};
$('aiForget').onclick = () => {
  aiImports.delete($('aiImportModel').value);
  $('aiCommercial').onchange();
  describeImport();
  importStatus('Model import removed.');
  clearComparison();
  prepareInput();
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
function prepareInput(){
  const upscaling = prep.task === 'upscale';
  const applied = upscaling ? prep.upscale : prep.remove;
  prep.input = applied?.source || (upscaling && prep.remove ? prep.remove.surface : state.source);
  if (applied) {
    prep.results = upscaling
      ? [{label:'Applied upscale', surface:applied.surface}]
      : [applied.candidate];
  }
  updateReview();
}

$('aiUndo').onclick = () => {
  if (prep.upscale) prep.upscale = null;
  else prep.remove = null;
  applyStages();
  prep.results = [];
  prepareInput();
  aiStatus('Last preparation step undone.');
};
$('aiReset').onclick = () => {
  resetPreparation();
  prepareInput();
  aiStatus('Restored the original image.');
};
$('aiSaveCutout').onclick = () => state.prepared?.toBlob(blob => downloadBlob(blob, 'prepared-image.png'), 'image/png');
for (const id of ['aiView', 'aiThreshold', 'aiFeather']) $(id).onchange = updateReview;
$('aiClose').onclick = () => $('prepareDialog').close();
$('aiAdvanced').onclick = () => $('advancedMode').click();
document.addEventListener('lab-advanced-change', () => {
  if (!document.body.classList.contains('show-advanced') && $('aiView').value !== 'cutout') {
    $('aiView').value = 'cutout';
    updateReview();
  }
});

function openPreparation(task){
  if (!state.source) return;
  if (!prep.busy && task !== prep.task) {
    prep.task = task;
    prep.comparing = false;
    clearComparison();
    $('aiView').value = 'cutout';
    $('aiModel').value = '';
    aiZoomControl.value = 'fit';
    syncAiZoom();
    aiStatus('');
  }
  const upscaling = prep.task === 'upscale';
  $('prepareTitle').textContent = $('aiRun').textContent = upscaling ? 'Upscale image' : 'Remove background';
  refreshAi();
  $('prepareDialog').showModal();
  if (params.mode === 'legacy') aiStatus('Choose Automatic or Manual to prepare an image with AI.');
  if (!prep.input) prepareInput();
  else if ($('aiView').value === 'material') updateReview();
}

$('btnPrepare').onclick = () => openPreparation('remove');
$('btnUpscale').onclick = () => openPreparation('upscale');
$('cutoutControls').hidden = $('upscaleControls').hidden = false;
$('aiAdvanced').setAttribute('aria-pressed', $('advancedMode').getAttribute('aria-pressed'));
document.addEventListener('lab-source-change', () => {
  resetPreparation(false);
  aiStatus('');
  if ($('prepareDialog').open) prepareInput();
});
describeImport();
refreshAi();
