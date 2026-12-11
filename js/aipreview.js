"use strict";

const aiPan = {x: 0.5, y: 0.5};
const aiZoomControl = $('aiZoom');
const aiPreview = $('aiPreview');
const aiCanvas = $('aiCanvas');
const aiSplit = $('aiSplit');
let aiFrame, previewPaint = 0;
new ResizeObserver(paintAiPreviews).observe(aiPreview);

function frameGeometry(){
  if (!aiFrame) return null;
  const width = aiPreview.clientWidth, height = aiPreview.clientHeight;
  const maxFit = aiFrame.smoothOriginal && aiFrame.result ? 4 : 1;
  const fit = Math.min(maxFit, width / aiFrame.width, height / aiFrame.height);
  const zoom = Number(aiZoomControl.value) || fit;
  const imageWidth = aiFrame.width * zoom, imageHeight = aiFrame.height * zoom;
  return {width, height, imageWidth, imageHeight, fit,
    overflowX: Math.max(0, imageWidth - width), overflowY: Math.max(0, imageHeight - height)};
}

function setAiPreview(original, result = null, grid = null, smoothOriginal = false){
  aiFrame = original && {
    original, result, width:grid?.W || original.width, height:grid?.H || original.height, smoothOriginal,
  };
  $('aiSplitControl').hidden = !result;
  $('aiAfterLabel').hidden = !result;
  paintAiPreviews();
}

function paintAiPreviews(){
  if (previewPaint) return;
  previewPaint = requestAnimationFrame(() => {
    previewPaint = 0;
    const geometry = frameGeometry();
    if (!geometry?.width || !geometry.height) return;
    const {width, height, imageWidth, imageHeight, overflowX, overflowY} = geometry;
    const density = Math.min(2, window.devicePixelRatio || 1);
    const pixelsW = Math.round(width * density), pixelsH = Math.round(height * density);
    if (aiCanvas.width !== pixelsW) aiCanvas.width = pixelsW;
    if (aiCanvas.height !== pixelsH) aiCanvas.height = pixelsH;
    const ctx = aiCanvas.getContext('2d');
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const split = aiFrame.result ? width * Number(aiSplit.value) / 100 : width;
    const x = overflowX ? -overflowX * aiPan.x : (width - imageWidth) / 2;
    const y = overflowY ? -overflowY * aiPan.y : (height - imageHeight) / 2;
    const draw = (source, left, right, smooth = false) => {
      if (right <= left) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, 0, right - left, height);
      ctx.clip();
      ctx.imageSmoothingEnabled = smooth || imageWidth < source.width || imageHeight < source.height;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, x, y, imageWidth, imageHeight);
      ctx.restore();
    };
    draw(aiFrame.original, 0, split, aiFrame.smoothOriginal);
    if (aiFrame.result) draw(aiFrame.result, split, width);
    aiPreview.classList.toggle('can-pan', Boolean(overflowX || overflowY));
    $('aiZoomIn').disabled = aiZoomControl.selectedIndex === 0 && geometry.fit >= 4 ||
      aiZoomControl.selectedIndex >= aiZoomControl.options.length - 1;
  });
}

function syncAiZoom(){
  const index = aiZoomControl.selectedIndex;
  $('aiZoomOut').disabled = index <= 0;
  $('aiZoomIn').disabled = index >= aiZoomControl.options.length - 1;
  if (index === 0) aiPan.x = aiPan.y = 0.5;
  paintAiPreviews();
}

function stepAiZoom(step){
  const index = aiZoomControl.selectedIndex;
  const fit = frameGeometry()?.fit;
  if (index === 0 && step > 0 && fit) {
    const larger = [...aiZoomControl.options].findIndex(option => Number(option.value) > fit);
    if (larger > 0) aiZoomControl.selectedIndex = larger;
  } else {
    aiZoomControl.selectedIndex = clamp(index + step, 0, aiZoomControl.options.length - 1);
  }
  syncAiZoom();
}

let aiDrag;
aiCanvas.onpointerdown = event => {
  const geometry = frameGeometry();
  if (event.button !== 0 || !geometry || (!geometry.overflowX && !geometry.overflowY)) return;
  const {overflowX, overflowY} = geometry;
  aiDrag = {id:event.pointerId, x:event.clientX, y:event.clientY, panX:aiPan.x, panY:aiPan.y, overflowX, overflowY};
  aiCanvas.setPointerCapture(event.pointerId);
};
aiCanvas.onpointermove = event => {
  if (!aiDrag || aiDrag.id !== event.pointerId) return;
  if (aiDrag.overflowX) aiPan.x = clamp(aiDrag.panX - (event.clientX - aiDrag.x) / aiDrag.overflowX, 0, 1);
  if (aiDrag.overflowY) aiPan.y = clamp(aiDrag.panY - (event.clientY - aiDrag.y) / aiDrag.overflowY, 0, 1);
  paintAiPreviews();
};
aiCanvas.onlostpointercapture = () => { aiDrag = null; };
aiPreview.addEventListener('wheel', event => {
  if (!event.deltaY || event.ctrlKey) return;
  event.preventDefault();
  stepAiZoom(event.deltaY < 0 ? 1 : -1);
}, {passive:false});
aiCanvas.onkeydown = event => {
  const axis = {ArrowLeft:['x', -1], ArrowRight:['x', 1], ArrowUp:['y', -1], ArrowDown:['y', 1]}[event.key];
  if (!axis || aiZoomControl.value === 'fit') return;
  event.preventDefault();
  aiPan[axis[0]] = clamp(aiPan[axis[0]] + axis[1] * 0.08, 0, 1);
  paintAiPreviews();
};
aiSplit.oninput = () => {
  aiPreview.style.setProperty('--split', aiSplit.value + '%');
  aiSplit.setAttribute('aria-valuetext', aiSplit.value + '% before');
  paintAiPreviews();
};
aiZoomControl.onchange = syncAiZoom;
$('aiZoomOut').onclick = () => stepAiZoom(-1);
$('aiZoomIn').onclick = () => stepAiZoom(1);
for (const button of document.querySelectorAll('[data-backdrop]')) {
  button.onclick = () => {
    aiPreview.dataset.bg = button.dataset.backdrop;
    for (const option of document.querySelectorAll('[data-backdrop]')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
  };
}
aiSplit.oninput();
syncAiZoom();
