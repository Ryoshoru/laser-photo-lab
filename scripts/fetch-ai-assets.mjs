import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(await fs.readFile(path.join(root, 'ai', 'models.json'), 'utf8'));
const dest = path.resolve(process.argv[2] || '.ai-assets');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'laser-photo-lab-'));
const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const options = {stdio:'inherit'};
await fs.mkdir(dest, {recursive:true});

async function fetchFile(url, filename){
  const staging = path.join(temporary, filename);
  execFileSync(curl, ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--output', staging, url], options);
  await fs.copyFile(staging, path.join(dest, filename));
}
async function check(item){
  const bytes = await fs.readFile(path.join(dest, item.file));
  if (item.size && bytes.length !== item.size ||
      createHash('sha256').update(bytes).digest('hex') !== item.sha256) {
    throw new Error('Artifact verification failed for ' + item.file);
  }
}

try {
  const pkg = 'onnxruntime-web-' + manifest.runtime.version + '.tgz';
  execFileSync(npm, ['pack', '--silent', 'onnxruntime-web@' + manifest.runtime.version, '--ignore-scripts',
    '--pack-destination', temporary], {stdio:'inherit', shell:process.platform === 'win32'});
  execFileSync('tar', ['-xf', path.join(temporary, pkg), '-C', temporary], options);
  for (const asset of [manifest.runtime.module, manifest.runtime.shim, manifest.runtime.wasm]) {
    await fs.copyFile(path.join(temporary, 'package', 'dist', asset.file), path.join(dest, asset.file));
    await check(asset);
  }
  const hosted = process.argv.includes('--hosted');
  for (const model of manifest.models.filter(model => model.bundled || hosted && model.hostedAsset)) {
    await fetchFile(model.source + '/resolve/' + model.revision + '/' + model.remoteFile + '?download=true', model.file);
    await check(model);
  }
  const ort = 'https://raw.githubusercontent.com/microsoft/onnxruntime/v' + manifest.runtime.version + '/';
  const openpixels = 'https://huggingface.co/openpixels-app/browser-models/raw/ec1d34d7c217d83d825ccaa653a17d6c0dd8339b/LICENSES/';
  for (const [file, url, sha256] of [
    ['ORT-LICENSE', ort + 'LICENSE', '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c'],
    ['ORT-NOTICES', ort + 'ThirdPartyNotices.txt', 'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc'],
    ['MODNet-LICENSE', 'https://raw.githubusercontent.com/ZHKKKe/MODNet/master/LICENSE', 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4'],
    ['U-2-Net-LICENSE', openpixels + 'U-2-Net.txt', 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4'],
    ['Real-ESRGAN-LICENSE', openpixels + 'Real-ESRGAN.txt', '4a699ec4863d96a91fc265948a0c90033f7e8735d515524dcf3444736406e0c2'],
    ['Clark-Swin2SR-LICENSE', 'https://huggingface.co/clark-labs/clark-swin2sr-lightweight-x2-1.58bit/raw/bb0d64ce875da82673319f2c79ff758418b5b019/LICENSE', 'd66ccc11682c7458b19b376e1335e8665cbe412ff71f554bfec25f1791cddfa0'],
  ]) {
    await fetchFile(url, file);
    await check({file, sha256});
  }
} finally {
  await fs.rm(temporary, {recursive:true, force:true});
}
console.log('Verified AI build inputs at ' + dest);
