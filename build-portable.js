"use strict";
// Build the offline core with node build-portable.js.
// Build the selected-model edition with node build-portable.js --ai <prepared directory>.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const opaque = input => input.replace(/<\/script/gi, '<\\/script');
const encoded = input => zlib.gzipSync(input, {level: 6}).toString('base64');
const data = (id, value) => `<script type="text/plain" id="${id}">${value}</script>`;
let html = read('dither-studio.html');
html = html.replace('<link rel="stylesheet" href="css/style.css">',
  () => '<style>\n' + read('css/style.css') + '</style>');
const worker = ['engine', 'pipeline', 'rasterworker'].map(name => read(`js/${name}.js`)).join('\n');
html = html.replace('<script type="text/plain" id="rasterWorkerCode"></script>',
  () => data('rasterWorkerCode', opaque(worker)));

const aiDir = process.argv[2] === '--ai' && process.argv[3];
const notice = [read('LICENSE'), read('ASSETS.md')];
if (aiDir) {
  const manifest = JSON.parse(read('ai/models.json'));
  manifest.hosted = process.argv.includes('--hosted');
  const load = name => fs.readFileSync(path.resolve(aiDir, name));
  const checked = asset => {
    const bytes = load(asset.file);
    if (require('node:crypto').createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
      throw new Error(`Unexpected SHA-256 for ${asset.file}`);
    }
    return bytes;
  };
  if (manifest.hosted) {
    const modelsDir = path.join(__dirname, 'dist', 'models');
    fs.mkdirSync(modelsDir, {recursive:true});
    for (const model of manifest.models.filter(model => model.hostedAsset)) {
      fs.writeFileSync(path.join(modelsDir, model.hostedAsset), checked(model));
    }
    notice.push(read('ai/INSPYRENET-LICENSE'));
  }
  const assets = [
    data('ortModule', encoded(checked(manifest.runtime.module))),
    data('ortShim', encoded(checked(manifest.runtime.shim))),
    data('ortWasm', encoded(checked(manifest.runtime.wasm))),
    ...manifest.models.filter(m => m.bundled).map(m => data('weights-' + m.id, encoded(checked(m)))),
    data('modelManifest', opaque(JSON.stringify(manifest))),
    data('aiWorkerCode', opaque(read('ai/inference.js'))),
  ];
  notice.push(...manifest.notices.map(file => load(file).toString('utf8')));
  html = html.replace('<!-- AI-PANEL -->', () => read('ai/panel.html') + '\n' +
    assets.join('\n') + '\n<script src="js/aipreview.js"></script>\n<script src="js/prepare.js"></script>');
} else {
  html = html.replace('<!-- AI-PANEL -->', '');
}
html = html.replace('<!-- NOTICES -->', () => '<!--\n' + notice.join('\n\n').replace(/-->/g, '--&gt;') + '\n-->');
html = html.replace(/<script src="js\/(\w+)\.js"><\/script>/g,
  (_, name) => '<script>\n' + opaque(read(`js/${name}.js`)) + '</script>');
fs.mkdirSync(path.join(__dirname, 'dist'), {recursive: true});
const out = path.join(__dirname, 'dist', aiDir ? 'laser-photo-lab-ai.html' : 'laser-photo-lab.html');
fs.writeFileSync(out, html);
console.log(`Wrote ${out} (${fs.statSync(out).size} bytes)`);
