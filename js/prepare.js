"use strict";

const aiManifest = JSON.parse($('modelManifest').textContent);
const aiModels = aiManifest.models;
const aiImports = new Map();
const hostedWeights = new Map();
let modelDownload;
const selectedByTask = new Map();
const modelHelp = {
  modnet: 'Made for portraits. A good first choice for people, especially around hair and shoulders.',
  u2netp: 'A lightweight general-purpose option for objects, pets, and simple scenes.',
  nomosuni2: 'A fast native 2× model for everyday photos, trained with JPEG and resampling degradations.',
  clark2: 'A native 2× transformer tuned for small text and clean edges. Processing takes longer on CPU.',
  realesr50: 'A gentler upscale for photos where you want to retain the original texture.',
  realesr: 'Stronger noise reduction for compressed or noisy photos. Inspect fine textures before applying.',
  inspyrenet: 'A detailed general-purpose cutout model worth trying for fur and complex edges.',
  ben3: 'A general-purpose alternative for difficult shapes and detailed foreground edges.',
  birefnetlite: 'A smaller BiRefNet build for general foregrounds and fine boundaries.',
  rmbg14: 'General foreground removal for people and objects.',
  'rmbg14-fp32': 'General foreground removal for people and objects, using full-precision weights.',
  rmbg20: 'A general-purpose option for complex subjects and fine foreground details.',
};
let reviewRevision = 0, reviewWorker, rejectReview, reviewUrl;
const prep = {remove:null, upscale:null, results:[], input:null, task:'remove', preview:null, run:0, busy:false, adapter:undefined};
let aiWorker, aiReject, aiWorkerUrl, aiWorkerPrimed = false;

function aiStatus(text){
  $('aiStatus').textContent = text;
  $('aiStatus').hidden = !text;
}

function hostedModel(model){
  return aiManifest.hosted && model.hostedAsset && /^https?:$/.test(location.protocol);
}

function permittedModel(model){
  if (model.bundled || hostedModel(model)) return true;
  const entry = aiImports.get(model.id);
  return !!entry && (!model.restricted || entry.authorized && (!$('aiCommercial').checked || entry.commercial));
}

function upscaleFactor(){
  return Number($('aiScale').querySelector('input:checked').value);
}

function modelSelectionKey(){
  return prep.task === 'upscale' ? `upscale:${upscaleFactor()}` : prep.task;
}

function selectableModels(task){
  const backend = $('aiBackend').value;
  return aiModels.filter(model => model.task === task && permittedModel(model) &&
    (task !== 'upscale' || model.scale === upscaleFactor()) &&
    (backend !== 'wasm' || model.wasm) &&
    (backend === 'wasm' || prep.adapter !== null || backend === 'auto' && model.wasm) &&
    (backend !== 'webgpu' || prep.adapter?.fp16 !== false || !model.fp16));
}

function selectedModels(models){
  const task = prep.task;
  const preferred = task === 'upscale'
    ? (upscaleFactor() === 4 ? 'realesr50' : params.content === 'graphics' ? 'clark2' : 'nomosuni2')
    : params.content === 'people' ? 'modnet' : 'u2netp';
  const fallback = models.find(model => model.id === preferred) || models[0];
  const selection = selectedByTask.get(modelSelectionKey()) || new Set([fallback?.id]);
  return models.filter(model => selection.has(model.id));
}

function modelLicense(model){
  const badge = document.createElement('span');
  const entry = aiImports.get(model.id);
  const restricted = model.restricted && !(entry?.authorized && entry.commercial);
  badge.className = 'model-badge' + (restricted ? ' restricted' : '');
  badge.textContent = !restricted ? 'Commercial use allowed'
    : model.id === 'ben3' ? 'Commercial rights required' : 'Non-commercial by default';
  const terms = document.createElement('span');
  terms.className = 'model-license';
  terms.textContent = model.license;
  return [badge, terms];
}

function makeModelChoice(model){
  const row = document.createElement('div');
  row.className = 'ai-model';
  const label = document.createElement('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.value = model.id;
  const copy = document.createElement('span');
  const [name, specialty] = model.label.split(' · ');
  const title = document.createElement('strong');
  title.textContent = name;
  const subtitle = document.createElement('small');
  subtitle.textContent = specialty + (hostedModel(model) && !hostedWeights.has(model.id) ? ' · ' +
    Math.round(model.size / 1e6) + ' MB on first run' : '');
  copy.append(title, subtitle);
  label.append(checkbox, copy);
  row.append(label);

  const info = document.createElement('button');
  info.type = 'button';
  info.className = 'model-info';
  info.textContent = 'i';
  info.setAttribute('aria-label', 'About ' + model.label);
  const tip = document.createElement('div');
  tip.id = 'model-help-' + model.id;
  tip.className = 'model-help';
  const description = document.createElement('p');
  description.textContent = modelHelp[model.id];
  const license = document.createElement('p');
  license.className = 'model-license-line';
  license.append(...modelLicense(model));
  tip.append(description, license);
  checkbox.setAttribute('aria-describedby', tip.id);
  if (typeof tip.showPopover === 'function') {
    tip.setAttribute('popover', 'auto');
    info.setAttribute('popovertarget', tip.id);
    info.setAttribute('popovertargetaction', 'show');
    const anchor = '--model-' + model.id;
    info.style.setProperty('anchor-name', anchor);
    tip.style.setProperty('position-anchor', anchor);
    tip.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open' || CSS.supports('position-area', 'block-end span-inline-start')) return;
      const rect = info.getBoundingClientRect();
      tip.style.right = Math.max(12, innerWidth - rect.right) + 'px';
      if (innerHeight - rect.bottom > 110) {
        tip.style.top = rect.bottom + 'px';
        tip.style.bottom = 'auto';
      } else {
        tip.style.top = 'auto';
        tip.style.bottom = innerHeight - rect.top + 'px';
      }
    });
    let timer;
    function openTip(){
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (row.closest('dialog')?.open && !tip.matches(':popover-open')) tip.showPopover();
      }, 180);
    }
    function closeTip(){
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!row.matches(':hover') && !tip.matches(':hover') && document.activeElement !== info) tip.hidePopover();
      }, 160);
    }
    row.onpointerenter = event => { if (event.pointerType !== 'touch') openTip(); };
    row.onpointerleave = closeTip;
    info.onfocus = () => { if (info.matches(':focus-visible')) openTip(); };
    info.onblur = closeTip;
    tip.onpointerenter = () => clearTimeout(timer);
    tip.onpointerleave = closeTip;
    row.onkeydown = event => {
      if (event.key === 'Escape') clearTimeout(timer);
    };
  } else {
    tip.hidden = true;
    label.title = modelHelp[model.id] + ' ' + license.textContent;
    info.onclick = () => { tip.hidden = !tip.hidden; };
  }
  row.append(info, tip);
  return row;
}

$('aiModelChoices').onchange = () => {
  const values = [...$('aiModelChoices').querySelectorAll('input:checked')].map(input => input.value);
  selectedByTask.set(modelSelectionKey(), new Set(values));
  refreshAi();
};

function refreshAi(){
  const models = selectableModels(prep.task);
  const selected = new Set(selectedModels(models).map(model => model.id));
  const root = $('aiModelChoices');
  const listKey = models.map(model =>
    [model.id, aiImports.get(model.id)?.commercial, hostedWeights.has(model.id)].join(':')).join(' ');
  if (root.dataset.models !== listKey) {
    root.dataset.models = listKey;
    if (models.length) root.replaceChildren(...models.map(makeModelChoice));
    else root.textContent = 'No models available for this compute setting.';
  }
  for (const checkbox of root.querySelectorAll('input')) {
    checkbox.checked = selected.has(checkbox.value);
    checkbox.disabled = prep.busy;
  }
  $('aiRun').disabled = !state.source || params.mode === 'legacy' || prep.busy || !selected.size;
  for (const id of ['aiBackend', 'aiDevice', 'aiSelfTest', 'aiBrowseModels']) $(id).disabled = prep.busy;
  const upscaling = prep.task === 'upscale';
  $('aiBrowseModels').hidden = upscaling;
  $('aiScale').hidden = !upscaling;
  $('aiScale').disabled = prep.busy;
  const source = upscaling && (prep.remove?.surface || state.source);
  $('aiScaleNote').hidden = !source;
  if (source) {
    const {width, height} = source, factor = upscaleFactor();
    $('aiScaleNote').textContent = `${width} × ${height} → ${width * factor} × ${height * factor} px`;
  }
  $('aiCancel').hidden = !prep.busy;
  $('aiApply').disabled = prep.busy || !prep.preview?.result || isAppliedCandidate(prep.preview);
  const applied = Boolean(prep.remove || prep.upscale);
  $('aiStageActions').hidden = !applied;
  $('aiUndo').disabled = $('aiReset').disabled = !applied || prep.busy;
  $('aiSaveCutout').hidden = upscaling && !prep.upscale;
  $('aiSaveCutout').disabled = !applied || prep.busy;
  $('aiSaveCutout').textContent = upscaling ? 'Download upscaled PNG' : 'Download processed image';
  $('aiSummary').textContent = prep.remove ? 'Background removed' : '';
  $('aiSummary').hidden = !prep.remove;
  $('upscaleSummary').textContent = prep.upscale ? `${prep.upscale.provenance.scale}× upscaling applied` : 'Optional for small photos';
}

function stopWorker(){
  modelDownload?.abort();
  modelDownload = null;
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
  if (task === 'upscale') $('prepareDialog').close();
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
  prep.preview = null;
  setAiPreview(null);
  $('aiResults').replaceChildren();
  $('aiReview').hidden = $('aiEdits').hidden = true;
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

function materialSurface(source, grid, revision){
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
      resolve(canvas);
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

function isAppliedCandidate(candidate){
  if (candidate.model?.task === 'upscale') return prep.upscale?.ticket === candidate.ticket;
  const applied = prep.remove;
  if (!applied || applied.candidate !== candidate) return false;
  const {cutoff, feather} = alphaSettings();
  return applied.provenance.cutoff === cutoff && applied.provenance.feather === feather;
}

async function renderMaterialComparison(input, result, grid, revision){
  try {
    const before = await materialSurface(input, grid, revision);
    if (revision !== reviewRevision) return;
    const after = result && await materialSurface(result, grid, revision);
    if (revision !== reviewRevision) return;
    setAiPreview(before, after, grid);
    $('aiReviewNote').hidden = true;
  } catch (error) {
    if (revision === reviewRevision) $('aiReviewNote').textContent = error.message;
  } finally {
    if (revision === reviewRevision && reviewWorker) {
      reviewWorker.terminate();
      reviewWorker = null;
    }
  }
}

function updateReview(){
  stopReview();
  if (!prep.input) return;

  const upscaling = prep.task === 'upscale';
  const candidates = prep.results.filter(candidate => !candidate.error && permittedModel(candidate.model) &&
    (!upscaling || candidate.model.scale === upscaleFactor()));
  if (!candidates.includes(prep.preview)) prep.preview = candidates[0] || null;
  const candidate = prep.preview;
  const showMaterial = $('aiView').value === 'material';
  const showMask = !upscaling && $('aiView').value === 'mask';
  const result = candidate && (candidate.surface || candidateSurface(candidate, showMask));
  const grid = showMaterial ? targetPx() : upscaling && result ? {W:result.width, H:result.height} : null;
  $('aiReview').hidden = false;
  $('aiEdits').hidden = !candidate;
  $('aiView').querySelector('[value=mask]').disabled = upscaling;
  $('aiThresholdField').hidden = $('aiFeatherField').hidden = upscaling;
  $('aiBeforeLabel').textContent = upscaling && result ? 'Original (resized)' : 'Original';
  $('aiAfterLabel').textContent = showMask ? 'Mask' : upscaling ? `Upscaled ${upscaleFactor()}×` : 'Cutout';
  setAiPreview(prep.input, result, grid, upscaling && !showMaterial);

  const note = $('aiReviewNote');
  note.hidden = !showMaterial;
  if (showMaterial) {
    note.textContent = 'Rendering material preview…';
    void renderMaterialComparison(prep.input, result, grid, reviewRevision);
  }
  $('aiResultActions').hidden = !candidates.length;
  const root = $('aiResults');
  const focused = root.contains(document.activeElement) && document.activeElement.dataset.model;
  root.replaceChildren(...candidates.map(entry => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.model = entry.model.id;
    const [name, variant] = entry.model.label.split(' · ');
    const repeated = candidates.some(other => other !== entry && other.model.label.split(' · ')[0] === name);
    button.textContent = repeated ? variant : name;
    button.setAttribute('aria-pressed', String(candidate === entry));
    if (entry.provider) button.title = `${entry.provider.toUpperCase()} · ${(entry.inferenceMs / 1000).toFixed(2)} s`;
    button.onclick = () => {
      if (prep.preview === entry) return;
      prep.preview = entry;
      updateReview();
    };
    return button;
  }));
  if (focused) root.querySelector(`[data-model="${focused}"]`)?.focus({preventScroll:true});
  $('aiApply').disabled = prep.busy || !candidate?.result || isAppliedCandidate(candidate);
  $('aiApply').textContent = candidate && isAppliedCandidate(candidate) ? 'Applied to engraving' : 'Use this result';
}

$('aiApply').onclick = () => applyCandidate(prep.preview);

async function loadHostedWeights(model){
  if (hostedWeights.has(model.id)) return hostedWeights.get(model.id);
  const signal = modelDownload.signal;
  const url = new URL('models/' + model.hostedAsset, location.href);
  const cache = await window.caches?.open('laser-photo-lab-models-v1').catch(() => null);
  const cached = await cache?.match(url.href).catch(() => null);
  let file = cached && await cached.blob().catch(() => null);
  signal.throwIfAborted();
  if (file?.size !== model.size) {
    aiStatus(`Downloading ${model.label.split(' · ')[0]} (${Math.round(model.size / 1e6)} MB)…`);
    const piece = model.sha256.match(/.{2}/g).map(hex => String.fromCharCode(parseInt(hex, 16))).join('');
    const response = await fetch(url.href, {signal, integrity:'sha256-' + btoa(piece)}).catch(error => {
      if (signal.aborted) throw error;
      throw new Error('Could not download the verified model. Try again when online.');
    });
    if (!response.ok) throw new Error('Model download failed. Try again when online.');
    file = await response.blob();
    if (file.size !== model.size) throw new Error('Model download is incomplete. Try again.');
    void cache?.put(url.href, new Response(file)).catch(() => {});
  }
  hostedWeights.set(model.id, file);
  return file;
}

async function workerModel(model, input, backend = $('aiBackend').value, tileSize = 128){
  const run = prep.run;
  const weights = model.bundled ? $('weights-' + model.id).textContent
    : hostedModel(model) ? await loadHostedWeights(model) : aiImports.get(model.id).file;
  if (run !== prep.run) throw new Error('Cancelled');
  const {width, height} = input;
  const {data: pixels} = input.getContext('2d', {willReadFrequently:true}).getImageData(0, 0, width, height);
  const data = {model, width, height, pixels, backend, tileSize, weights};
  if (!aiWorkerPrimed) {
    data.module64 = $('ortModule').textContent;
    data.wasm64 = $('ortWasm').textContent;
    data.shim64 = $('ortShim').textContent;
  }
  aiWorkerPrimed = true;
  return requestWorker(data, [pixels.buffer]);
}

function fitsUpscaleLimit({width, height}, scale){
  return width * height * scale ** 2 <= 16_000_000 && Math.max(width, height) * scale <= 12000;
}

function suggestedUpscaleFactor(W, H){
  if (params.mode === 'legacy') return;
  const size = orientedSize(prep.remove?.surface || state.source);
  return [2, 4].find(scale => W <= size.width * scale && H <= size.height * scale && fitsUpscaleLimit(size, scale));
}

async function startPreparation(){
  if (prep.busy || !state.source || params.mode === 'legacy') return;
  const task = prep.task;
  const source = task === 'upscale' && prep.remove ? prep.remove.surface : state.source;
  const models = selectedModels(selectableModels(task));
  if (!models.length) { aiStatus('No installed model matches the current settings.'); return; }
  if (source.width * source.height > 12_000_000) {
    aiStatus('The AI source limit is 12 MP. Crop the image or open a smaller copy.');
    return;
  }
  if (task === 'upscale') {
    const scale = upscaleFactor();
    if (!fitsUpscaleLimit(source, scale)) {
      aiStatus(`${scale}× would exceed 16 MP or 12,000 px per side. Crop the source or choose a smaller enlargement.`);
      return;
    }
  }
  const token = ++prep.run;
  modelDownload = new AbortController();
  prep.input = source;
  prep.results = [];
  prep.preview = null;
  aiSplit.value = 50;
  aiSplit.oninput();
  prep.busy = true;
  refreshAi();
  updateReview();
  try {
    for (const model of models) {
      if (token !== prep.run) return;
      aiStatus('Running ' + model.label + '…');
      try {
        const response = await workerModel(model, source);
        if (token === prep.run) prep.results.push({model, ticket:Symbol(), ...response});
      } catch (error) {
        if (token === prep.run) prep.results.push({model, error:error.message});
      }
      if (token === prep.run) updateReview();
    }
    if (token === prep.run) {
      const errors = prep.results.filter(candidate => candidate.error);
      aiStatus(errors.length
        ? errors.map(candidate => `${candidate.model.label}: ${candidate.error}`).join(' ')
        : 'Drag the divider to compare, then use the result you prefer.');
    }
  } finally {
    if (token === prep.run) {
      modelDownload = null;
      prep.busy = false;
      refreshAi();
    }
  }
}

$('aiBackend').onchange = refreshAi;
function updateCommercialModels(){
  const remove = prep.remove && aiModels.find(m => m.id === prep.remove.provenance.id);
  if (remove?.restricted && !permittedModel(remove)) {
    prep.remove = prep.upscale = null;
    applyStages();
    aiStatus('The current license settings exclude the applied result.');
  }
  refreshAi();
  updateReview();
}
$('aiCommercial').onchange = () => {
  updateCommercialModels();
  renderModelLibrary();
};

function modelCard(model){
  const card = $('aiModelCard').content.firstElementChild.cloneNode(true);
  const get = selector => card.querySelector(selector);
  card.dataset.model = model.id;
  get('h3').textContent = model.label;
  get('.model-card-copy').textContent = modelHelp[model.id];
  const [badge, terms] = modelLicense(model);
  const specs = document.createElement('span');
  specs.textContent = `${Math.round(model.size / 1e6)} MB · ${model.fp16 ? 'WebGPU with FP16' : model.wasm ? 'WebGPU or CPU' : 'WebGPU'}`;
  get('.model-card-meta').append(badge, specs);
  get('.model-card-meta').after(terms);
  const download = get('[data-download]');
  download.href = model.source + '/resolve/' + model.revision + '/' + model.remoteFile + '?download=true';
  get('[data-source]').href = model.modelPage || model.source;
  if (model.id === 'rmbg20') download.textContent = 'Download ONNX (sign-in)';
  const additionalTerms = get('[data-terms]');
  if (model.additionalTerms) {
    additionalTerms.href = model.additionalTerms;
    additionalTerms.textContent = 'DINOv3 terms';
    additionalTerms.hidden = false;
  }
  const input = get('input[type=file]');
  const rights = get('.model-rights');
  const authorized = get('[data-authorized]');
  const commercial = get('[data-commercial]');
  const importButton = get('[data-import]');
  const forget = get('[data-forget]');
  const status = get('.model-status');
  const entry = aiImports.get(model.id);
  rights.hidden = !model.restricted;
  authorized.checked = entry?.authorized || false;
  commercial.checked = entry?.commercial || false;
  forget.hidden = !entry;
  function showLicense(){
    const updated = modelLicense(model)[0];
    badge.className = updated.className;
    badge.textContent = updated.textContent;
  }
  function refreshCard(){
    status.textContent = !aiImports.has(model.id) ? '' : permittedModel(model)
      ? 'Imported for this session.' : 'Imported. The current usage settings exclude it.';
    showLicense();
  }
  refreshCard();
  authorized.onchange = commercial.onchange = () => {
    const installed = aiImports.get(model.id);
    if (!installed) return;
    installed.authorized = authorized.checked;
    installed.commercial = commercial.checked;
    updateCommercialModels();
    refreshCard();
  };
  importButton.onclick = () => {
    if (model.restricted && !authorized.checked) {
      rights.open = true;
      status.textContent = 'Review the model terms and confirm applicable rights before importing.';
      authorized.focus();
    } else input.click();
  };
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      if (!file.name.toLowerCase().endsWith('.onnx') || file.size !== model.size) {
        throw new Error('Choose the exact single-file ONNX build linked on this card.');
      }
      importButton.disabled = true;
      status.textContent = 'Verifying the local model file…';
      const checksum = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const sha = Array.from(new Uint8Array(checksum), n => n.toString(16).padStart(2, '0')).join('');
      if (model.sha256 && sha !== model.sha256) throw new Error('SHA-256 does not match the listed artifact.');
      aiImports.set(model.id, {file, authorized:authorized.checked, commercial:commercial.checked, sha});
      forget.hidden = false;
      refreshAi();
      refreshCard();
    } catch (error) { status.textContent = error.message; }
    finally { importButton.disabled = false; }
  };
  forget.onclick = () => {
    aiImports.delete(model.id);
    forget.hidden = true;
    updateCommercialModels();
    clearComparison();
    prepareInput();
    refreshCard();
    status.textContent = 'Model import removed.';
  };
  return card;
}

function renderModelLibrary(){
  const models = aiModels.filter(model => model.task === 'remove' && !model.bundled && !hostedModel(model));
  $('aiModelCards').replaceChildren(...models.map(modelCard));
}
$('aiBrowseModels').onclick = () => {
  renderModelLibrary();
  $('aiLibrary').showModal();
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
$('aiRun').onclick = startPreparation;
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
      ? [{model:aiModels.find(model => model.id === applied.provenance.id), ticket:applied.ticket, surface:applied.surface}]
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
$('aiSaveCutout').onclick = () => {
  const upscaled = prep.task === 'upscale' && prep.upscale;
  const surface = upscaled ? upscaled.surface : state.prepared;
  const filename = upscaled ? `upscaled-${upscaled.provenance.scale}x.png` : 'prepared-image.png';
  surface?.toBlob(blob => downloadBlob(blob, filename), 'image/png');
};
$('aiScale').onchange = () => {
  $('aiView').value = 'cutout';
  aiStatus('');
  refreshAi();
  updateReview();
};
for (const id of ['aiView', 'aiThreshold', 'aiFeather']) $(id).onchange = updateReview;
$('aiClose').onclick = () => $('prepareDialog').close();
function openPreparation(task, factor){
  if (!state.source) return;
  if (!prep.busy && task !== prep.task) {
    prep.task = task;
    if (task === 'upscale' && prep.upscale) {
      const radio = $('aiScale').querySelector(`input[value="${prep.upscale.provenance.scale}"]`);
      if (radio) radio.checked = true;
    }
    clearComparison();
    $('aiView').value = 'cutout';
    aiZoomControl.value = 'fit';
    syncAiZoom();
    aiStatus('');
  }
  if (!prep.busy && factor && factor !== upscaleFactor()) {
    $('aiScale').querySelector(`input[value="${factor}"]`).checked = true;
    $('aiScale').onchange();
  }
  const upscaling = prep.task === 'upscale';
  $('prepareTitle').textContent = upscaling ? 'Upscale image' : 'Remove background';
  refreshAi();
  $('prepareDialog').showModal();
  if (params.mode === 'legacy') aiStatus('Choose Material + image presets or Manual to use AI preparation.');
  if (!prep.input) prepareInput();
  else if ($('aiView').value === 'material') updateReview();
}

$('btnPrepare').onclick = () => openPreparation('remove');
$('btnUpscale').onclick = () => openPreparation('upscale');
$('resolutionUpscale').onclick = event => openPreparation('upscale', Number(event.currentTarget.dataset.factor));
$('cutoutControls').hidden = $('upscaleControls').hidden = false;
document.addEventListener('lab-source-change', () => {
  resetPreparation(false);
  aiStatus('');
  if ($('prepareDialog').open) prepareInput();
});
refreshAi();
