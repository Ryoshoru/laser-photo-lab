"use strict";

const SETTINGS_KEY = 'laserPhotoLab.recipe.v3';
const PREVIOUS_SETTINGS_KEY = 'laserPhotoLab.recipe.v2';
const LEGACY_SETTINGS_KEY = 'laserPhotoLab.recipe.v1';

function recipeSnapshot(){
  return validateRecipe({version: 1, ...params}, MATERIALS);
}

function syncRecipe(){
  for (const id of ['material', 'wmm', 'hmm', 'dpi', 'algo']) $(id).value = params[id];
  for (const id of ['invert', 'lockAspect', 'mirror']) $(id).checked = params[id];
  $('recipeMode').value = params.mode;
  const savedProfile = $('savedContentProfile');
  const savedName = CONTENT_PROFILES[params.content].name;
  savedProfile.hidden = !savedName;
  savedProfile.querySelector('input').value = savedName ? params.content : '';
  $('savedContentName').textContent = savedName ? savedName + ' (saved)' : '';
  for (const option of $('contentProfile').querySelectorAll('input')) {
    option.checked = option.value === params.content;
  }
  for (const id of ['brightness', 'contrast', 'gamma', 'usRadius', 'usAmount', 'detail']) {
    $(id).value = $(id + 'N').value = params[id];
  }
  if (state.source) {
    const {width, height} = state.source;
    state.aspect = params.rotation % 180 ? width / height : height / width;
  }
  updateRecipeInfo();
  updateInfo();
}

function currentProcessingDefaults() {
  const {material, content, mode} = params;
  return processingDefaults(material, content, MATERIALS[material].invert, mode);
}

function updateRecipeInfo(){
  const {material, content, mode} = params;
  const adaptive = mode === 'preset' || mode === 'automatic';
  const customized = Object.entries(currentProcessingDefaults()).some(([key, value]) => params[key] !== value);
  $('recipeState').textContent = mode === 'legacy' ?
    (Object.entries(LEGACY_SLATE).every(([key, value]) => params[key] === value)
      ? 'Legacy method · 180 × 186.9 mm at 201 DPI' : 'Legacy method · customized') :
    mode === 'preset' ? (customized ? 'Preset with custom adjustments' : 'Using material and image preset defaults') :
    mode === 'automatic' ? 'Classic adaptive settings. Choose a material or image profile to use the new presets.' :
    'Manual settings';
  $('contentProfile').disabled = $('detail').disabled = $('detailN').disabled = !adaptive;
  $('profileReadout').textContent = adaptive ? CONTENT_PROFILES[content].hint : '';
  $('materialSwatch').style.background = MATERIALS[material].swatch || '#7c7261';
  const tone = params.invert ? 'Light marks' : 'Dark marks';
  const polarity = params.invert !== MATERIALS[material].invert ? tone + ' (overridden)' : tone;
  const custom = mode !== 'legacy' && params.materialCurves[material];
  const basis = custom ? 'Calibrated response' : mode === 'preset' ? MATERIAL_PRESETS[material].basis : '';
  $('polarity').textContent = basis ? polarity + ' · ' + basis : polarity;
  $('markColor').value = params.markColor || MATERIALS[material].burn;
  syncMachineProfile();
}

function selectView(view){
  params.view = view;
  params.previewMat = ['material', 'materialDots', 'compare'].includes(view);
  params.engrave = view === 'material' || view === 'compare';
  $('previewMat').checked = params.previewMat;
  $('btnEngrave').textContent = view === 'material' ? 'Material dots' : 'Engraved preview';
  $('compareDivider').hidden = view !== 'compare';
  document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
  if (!state.cropMode) drawPreview();
}

function drawGrayscale(ctx, W, H, values, mask = null, x = 0, y = 0){
  const image = ctx.createImageData(W, H);
  for (let i = 0, j = 0; i < values.length; i++, j += 4) {
    const tone = values[i];
    image.data[j] = image.data[j + 1] = image.data[j + 2] = tone;
    image.data[j + 3] = !mask || mask[i] ? 255 : 0;
  }
  ctx.putImageData(image, x, y);
}

function downloadBlob(blob, filename){
  if (!blob) { reportError('The browser could not encode this file.'); return; }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function storeRecipe(){
  updateRecipeInfo();
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(recipeSnapshot())); } catch {}
  storeMachineProfiles();
}

function selectPreset(material, content, keepAdjustments = false){
  const before = currentProcessingDefaults();
  if (CONTENT_PROFILES[content].name) content = DEFAULT_CONTENT;
  const next = processingDefaults(material, content, MATERIALS[material].invert);
  for (const [key, value] of Object.entries(next)) {
    if (!keepAdjustments || params[key] === before[key] || key === 'invert' && material !== params.material) {
      params[key] = value;
    }
  }
  Object.assign(params, {material, content, mode: 'preset'});
  syncRecipe();
  storeRecipe();
  scheduleRender();
}

bindSlider('detail');
$('material').onchange = e => {
  const material = e.target.value;
  if (params.mode !== 'manual') {
    selectPreset(material, params.content, params.mode !== 'legacy');
    return;
  }
  params.material = material;
  params.invert = MATERIALS[material].invert;
  syncRecipe();
  storeRecipe();
  scheduleRender();
};
$('contentProfile').onchange = e => selectPreset(params.material, e.target.value, true);
$('recipeMode').onchange = e => {
  if (e.target.value === 'preset') {
    selectPreset(params.material, params.content);
    return;
  }
  if (e.target.value === 'legacy') {
    Object.assign(params, LEGACY_SLATE, {rotation: 0});
    state.prepared = null;
    document.dispatchEvent(new Event('lab-source-change'));
  } else {
    params.mode = e.target.value;
  }
  syncRecipe();
  storeRecipe();
  scheduleRender();
};
$('btnResetAdj').onclick = () => selectPreset(params.material, params.content);
$('mirror').onchange = e => { params.mirror = e.target.checked; scheduleRender(); };
$('btnRotate').onclick = () => {
  if (!state.source) return;
  params.rotation = (params.rotation + 90) % 360;
  updateAspect();
  storeRecipe();
  scheduleRender();
};
$('interval').onchange = e => {
  const interval = e.target.valueAsNumber;
  if (interval > 0) params.dpi = clamp(25.4 / interval, 10, 1200);
  $('dpi').value = params.dpi;
  updateInfo();
  scheduleRender();
};
$('spotMm').onchange = e => {
  params.spotMm = clamp(e.target.valueAsNumber || 0.26, 0.04, 1);
  storeRecipe();
  drawPreview();
};

$('markColor').oninput = e => { params.markColor = e.target.value; drawPreview(); };
$('markColorReset').onclick = () => { params.markColor = null; updateRecipeInfo(); drawPreview(); };
for (const id of ['markStrength', 'textureScale']) {
  $(id).onchange = e => {
    params[id] = clamp(e.target.valueAsNumber || 1, Number(e.target.min), Number(e.target.max));
    e.target.value = params[id];
    drawPreview();
  };
}
$('textureRotate').onchange = e => { params.textureRotate = e.target.checked; drawPreview(); };

document.querySelectorAll('[data-view]').forEach(button => {
  button.onclick = () => selectView(button.dataset.view);
});
$('compareDivider').oninput = drawPreview;
$('btnFit').onclick = () => setZoom('fit');

const exportMenu = $('exportMenu');
const exportTrigger = $('btnMoreExports');
function positionExportMenu(){
  const trigger = exportTrigger.closest('.action-pill').getBoundingClientRect();
  const width = exportMenu.offsetWidth;
  exportMenu.style.bottom = Math.max(0, innerHeight - trigger.top + 6) + 'px';
  exportMenu.style.left = Math.max(6, Math.min(trigger.right - width, innerWidth - width - 6)) + 'px';
}
if (typeof exportMenu.showPopover === 'function') {
  exportMenu.addEventListener('toggle', event => { if (event.newState === 'open') positionExportMenu(); });
  exportMenu.addEventListener('click', event => {
    if (event.target.closest('button:not(:disabled)')) exportMenu.hidePopover();
  });
  const closeExportsOnResize = () => exportMenu.hidePopover();
  window.addEventListener('resize', closeExportsOnResize);
} else {
  exportMenu.hidden = true;
  exportTrigger.onclick = () => {
    exportMenu.hidden = !exportMenu.hidden;
    exportTrigger.setAttribute('aria-expanded', String(!exportMenu.hidden));
    if (!exportMenu.hidden) positionExportMenu();
  };
  document.addEventListener('click', event => {
    if (!exportMenu.hidden && !exportTrigger.contains(event.target) &&
        (!exportMenu.contains(event.target) || event.target.closest('button:not(:disabled)'))) {
      exportMenu.hidden = true;
      exportTrigger.setAttribute('aria-expanded', 'false');
    }
  });
}
$('btnDiagnostic').onclick = () => {
  if (!state.base || $('btnExport').disabled) return;
  const {W, H, coverage} = state.base;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  drawGrayscale(canvas.getContext('2d'), W, H, coverage);
  canvas.toBlob(blob => downloadBlob(blob, 'engraving-coverage.png'), 'image/png');
};
$('btnRecipeSave').onclick = () => {
  const json = {...recipeSnapshot(), preprocessing: state.aiProvenance || []};
  downloadBlob(new Blob([JSON.stringify(json, null, 2)], {type: 'application/json'}), 'laser-photo-lab-recipe.json');
};
$('btnRecipeOpen').onclick = () => $('recipeInput').click();
$('recipeInput').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 65536) throw new Error('Recipe exceeds 64 KiB.');
    const documentRecipe = JSON.parse(await file.text());
    Object.assign(params, validateRecipe(documentRecipe, MATERIALS));
    if (documentRecipe.preprocessing?.length) {
      $('recipeImportNote').textContent = 'AI provenance was recorded. Run and select a model to restore those image stages.';
    } else $('recipeImportNote').textContent = '';
    if (params.mode === 'legacy') {
      state.prepared = null;
      document.dispatchEvent(new Event('lab-source-change'));
    }
    syncRecipe();
    storeRecipe();
    scheduleRender();
  } catch (error) { reportError('Could not import recipe. ' + error.message); }
};

for (const id of ['mirror', 'lockAspect', 'wmm', 'hmm',
  'dpi', 'interval', 'invert', 'algo', ...['detail', 'brightness', 'contrast', 'gamma', 'usRadius', 'usAmount'].flatMap(id => [id, id + 'N'])]){
  $(id).addEventListener('change', storeRecipe);
}

const ADVANCED_KEY = 'laserPhotoLab.advanced';
const advancedMode = $('advancedMode');
function setAdvancedMode(enabled){
  document.body.classList.toggle('show-advanced', enabled);
  advancedMode.setAttribute('aria-pressed', String(enabled));
  if (!enabled && ['materialDots', 'enhanced'].includes(params.view)) selectView('material');
  document.dispatchEvent(new Event('lab-advanced-change'));
}
try { setAdvancedMode(localStorage.getItem(ADVANCED_KEY) === 'true'); } catch {}
advancedMode.onclick = () => {
  const enabled = advancedMode.getAttribute('aria-pressed') !== 'true';
  setAdvancedMode(enabled);
  try { localStorage.setItem(ADVANCED_KEY, String(enabled)); } catch {}
};

const SCALE_KEY = 'laserPhotoLab.uiScale';
const scaleControl = $('uiScale');
let savedScale;
try { savedScale = localStorage.getItem(SCALE_KEY); } catch {}
if ([...scaleControl.options].some(option => option.value === savedScale)) scaleControl.value = savedScale;
document.documentElement.style.setProperty('--ui-scale', scaleControl.value + '%');
scaleControl.onchange = () => {
  document.documentElement.style.setProperty('--ui-scale', scaleControl.value + '%');
  applyZoom();
  try { localStorage.setItem(SCALE_KEY, scaleControl.value); } catch {}
};

try {
  const stored = localStorage.getItem(SETTINGS_KEY);
  const saved = stored ?? localStorage.getItem(PREVIOUS_SETTINGS_KEY) ?? localStorage.getItem(LEGACY_SETTINGS_KEY);
  if (saved) {
    const recipe = validateRecipe(JSON.parse(saved), MATERIALS);
    const {material, content, invert, mode} = recipe;
    if (!stored && mode === 'preset' && (content === DEFAULT_CONTENT || CONTENT_PROFILES[content].name)) {
      const defaults = processingDefaults(material, content, MATERIALS[material].invert);
      if (content === DEFAULT_CONTENT) defaults.detail = 150; // v0.2.0 Photo default
      if (Object.entries(defaults).every(([key, value]) => recipe[key] === value)) {
        Object.assign(recipe, processingDefaults(material, DEFAULT_CONTENT, invert), {content: DEFAULT_CONTENT});
      }
    }
    Object.assign(params, recipe);
    if (!stored) localStorage.setItem(SETTINGS_KEY, JSON.stringify(recipe));
  }
} catch {}
syncRecipe();
selectView('material');
setExportState();

function encodeBmp(burn, W, H, dpi){
  const pitch = Math.ceil(W / 32) * 4;
  const offset = 62;
  const pixels = pitch * H;
  const bytes = new Uint8Array(offset + pixels);
  const header = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  header.setUint32(2, bytes.length, true);
  header.setUint32(10, offset, true);
  header.setUint32(14, 40, true);
  header.setInt32(18, W, true);
  header.setInt32(22, H, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 1, true);
  header.setUint32(34, pixels, true);
  const ppm = Math.round(dpi / 0.0254);
  header.setInt32(38, ppm, true);
  header.setInt32(42, ppm, true);
  header.setUint32(46, 2, true);
  bytes.set([255, 255, 255, 0], 58);
  for (let y = 0; y < H; y++) {
    const row = offset + (H - 1 - y) * pitch;
    bytes.fill(255, row, row + pitch);
    for (let x = 0; x < W; x++) {
      if (burn[y * W + x]) bytes[row + (x >> 3)] &= ~(128 >> (x & 7));
    }
  }
  return new Blob([bytes], {type:'image/bmp'});
}

$('btnBmp').onclick = () => {
  if (!state.out || $('btnBmp').disabled) return;
  const {burn, W, H} = state.out;
  downloadBlob(encodeBmp(burn, W, H, params.dpi), `engraving_${params.material}_${params.dpi}dpi.bmp`);
};

$('btnStrip').onclick = async () => {
  const values = [0, 10, 20, 35, 50, 65, 80, 90, 100];
  const dpi = params.dpi;
  const px = mm => Math.max(1, Math.round(mm * dpi / 25.4));
  const patch = px(10), gutter = px(2), margin = px(2), label = px(5);
  const W = 2 * margin + values.length * patch + (values.length - 1) * gutter;
  const H = margin * 2 + patch + label;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, W, H);
  const gray = new Float32Array(patch * patch);
  const mask = new Uint8Array(gray.length).fill(1);
  ctx.font = `bold ${px(2.2)}px sans-serif`;
  ctx.textAlign = 'center';
  for (const [index, value] of values.entries()) {
    const x = margin + index * (patch + gutter);
    gray.fill(255 * (1 - value / 100));
    const burn = errorDiffuse(gray, patch, patch, mask, KERNELS.jarvis);
    drawGrayscale(ctx, patch, patch, Uint8ClampedArray.from(burn, bit => bit ? 0 : 255), null, x, margin);
    ctx.fillStyle = 'black';
    ctx.fillText(String(value) + '%', x + patch / 2, H - margin);
  }
  const image = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < image.data.length; i += 4) {
    const tone = image.data[i] < 128 ? 0 : 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = tone;
  }
  ctx.putImageData(image, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) { reportError('Could not encode the density strip.'); return; }
  const png = insertPngDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
  downloadBlob(new Blob([png], {type:'image/png'}), `density-test-strip-${dpi}dpi.png`);
};
