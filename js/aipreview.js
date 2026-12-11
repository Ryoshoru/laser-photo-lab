"use strict";

const aiFrames = new Map();
const aiPan = {x: 0.5, y: 0.5};
const aiZoomControl = $('aiZoom');
let aiBackdrop = 'checker', previewPaint = 0;
const observeAiFrames = new ResizeObserver(paintAiPreviews);

function clearAiPreviews(){
  observeAiFrames.disconnect();
  aiFrames.clear();
  cancelAnimationFrame(previewPaint);
  previewPaint = 0;
}

function frameGeometry(view, frame){
  const width = view.clientWidth, height = view.clientHeight;
  const zoom = Number(aiZoomControl.value) || Math.min(1, width / frame.width, height / frame.height);
  const imageWidth = frame.width * zoom, imageHeight = frame.height * zoom;
  return {width, height, imageWidth, imageHeight,
    overflowX: Math.max(0, imageWidth - width), overflowY: Math.max(0, imageHeight - height)};
}

function paintAiPreviews(){
  if (previewPaint) return;
  previewPaint = requestAnimationFrame(() => {
    previewPaint = 0;
    const density = Math.min(2, window.devicePixelRatio || 1);
    for (const [view, frame] of aiFrames) {
      const {width, height, imageWidth, imageHeight, overflowX, overflowY} = frameGeometry(view, frame);
      if (!width || !height) continue;
      const {canvas, source} = frame;
      const pixelsW = Math.round(width * density), pixelsH = Math.round(height * density);
      if (canvas.width !== pixelsW) canvas.width = pixelsW;
      if (canvas.height !== pixelsH) canvas.height = pixelsH;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(density, 0, 0, density, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = imageWidth < source.width || imageHeight < source.height;
      ctx.imageSmoothingQuality = 'high';
      const x = overflowX ? -overflowX * aiPan.x : (width - imageWidth) / 2;
      const y = overflowY ? -overflowY * aiPan.y : (height - imageHeight) / 2;
      ctx.drawImage(source, x, y, imageWidth, imageHeight);
      view.classList.toggle('can-pan', Boolean(overflowX || overflowY));
    }
  });
}

function syncAiZoom(){
  const index = aiZoomControl.selectedIndex;
  $('aiZoomOut').disabled = index <= 0;
  $('aiZoomIn').disabled = index >= aiZoomControl.options.length - 1;
  if (index === 0) aiPan.x = aiPan.y = 0.5;
  paintAiPreviews();
}

function stepAiZoom(step, view){
  const index = clamp(aiZoomControl.selectedIndex + step, 0, aiZoomControl.options.length - 1);
  // A small original can already be larger in Fit than at a percentage.
  // Choose the next zoom that actually magnifies the active view.
  if (step > 0 && aiZoomControl.value === 'fit' && view) {
    const frame = aiFrames.get(view);
    if (frame) {
      const fit = Math.min(1, view.clientWidth / frame.width, view.clientHeight / frame.height);
      const next = [...aiZoomControl.options].findIndex(option => Number(option.value) > fit);
      if (next > 0) aiZoomControl.selectedIndex = next;
      else aiZoomControl.selectedIndex = index;
    } else aiZoomControl.selectedIndex = index;
  } else aiZoomControl.selectedIndex = index;
  syncAiZoom();
}

function addAiPreview(source, view, grid){
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  view.append(canvas);
  const frame = {canvas, source, width: grid?.W || source.width, height: grid?.H || source.height};
  aiFrames.set(view, frame);
  observeAiFrames.observe(view);
  view.dataset.bg = aiBackdrop;
  view.tabIndex = 0;

  let drag;
  view.onpointerdown = event => {
    if (event.button !== 0) return;
    const {overflowX, overflowY} = frameGeometry(view, frame);
    if (!overflowX && !overflowY) return;
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY, panX:aiPan.x, panY:aiPan.y, overflowX, overflowY};
    view.setPointerCapture(event.pointerId);
  };
  view.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.overflowX) aiPan.x = clamp(drag.panX - (event.clientX - drag.x) / drag.overflowX, 0, 1);
    if (drag.overflowY) aiPan.y = clamp(drag.panY - (event.clientY - drag.y) / drag.overflowY, 0, 1);
    paintAiPreviews();
  };
  view.onlostpointercapture = () => { drag = null; };
  view.addEventListener('wheel', event => {
    if (!event.deltaY) return;
    event.preventDefault();
    stepAiZoom(event.deltaY < 0 ? 1 : -1, view);
  }, {passive:false});
  view.onkeydown = event => {
    const axis = {ArrowLeft:['x', -1], ArrowRight:['x', 1], ArrowUp:['y', -1], ArrowDown:['y', 1]}[event.key];
    if (!axis || aiZoomControl.value === 'fit') return;
    event.preventDefault();
    aiPan[axis[0]] = clamp(aiPan[axis[0]] + axis[1] * 0.08, 0, 1);
    paintAiPreviews();
  };
  paintAiPreviews();
}

aiZoomControl.onchange = syncAiZoom;
$('aiZoomOut').onclick = () => stepAiZoom(-1);
$('aiZoomIn').onclick = () => stepAiZoom(1, [...aiFrames.keys()].at(-1));
for (const button of document.querySelectorAll('[data-backdrop]')) {
  button.onclick = () => {
    aiBackdrop = button.dataset.backdrop;
    for (const view of aiFrames.keys()) view.dataset.bg = aiBackdrop;
    for (const option of document.querySelectorAll('[data-backdrop]')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
  };
}
syncAiZoom();
