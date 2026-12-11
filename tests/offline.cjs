"use strict";
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const fixture = file => path.join(__dirname, 'fixtures', file);
const config = {
  output: path.resolve(process.env.LAB_TEST_OUTPUT || path.join(root, 'test-output')),
  benchmark: process.env.LAB_BENCHMARK_TARGET,
  edition: process.argv.includes('--ai') ? 'laser-photo-lab-ai' : 'laser-photo-lab',
};

async function download(page, selector, filename){
  if (['#btnBmp','#btnMockup','#btnDiagnostic'].includes(selector) && await page.locator('#exportMenu').isHidden()) {
    await page.locator('#btnMoreExports').click();
  }
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  await file.saveAs(path.join(config.output, filename));
  return fs.readFile(path.join(config.output, filename));
}

function waitRender(page){ return page.waitForFunction(() => !$('btnExport').disabled); }

async function openImage(page, file){
  await page.locator('#fileInput').setInputFiles(file);
  await page.waitForFunction(filename => $('filename').textContent === filename && !$('btnExport').disabled, path.basename(file));
}

async function expose(page, id){
  await page.evaluate(id => document.getElementById(id).closest('details:not([open])')?.querySelector('summary').click(), id);
}

async function setJobDimension(page, id, value){
  const field = page.locator('#' + id);
  await field.fill(value);
  await field.press('Tab');
  await waitRender(page);
}

function stats(page){
  return page.evaluate(() => ({
    width:state.out.W, height:state.out.H, ms:Math.round(state.renderMs),
    burn:state.out.burn.reduce((a,b) => a+b), worker:!!workerUrl,
  }));
}

async function previewPanChecks(page){
  const stage = page.locator('#stage');
  const board = page.locator('#boardWrap');
  const bounds = await stage.boundingBox();
  const blank = {x:bounds.x + 8, y:bounds.y + 8};
  const drag = async (x,y,dx,dy) => {
    await page.mouse.move(x,y);
    await page.mouse.down({button:'middle'});
    await page.mouse.move(x+dx,y+dy,{steps:5});
    await page.mouse.up({button:'middle'});
  };
  const offset = async (element, before) => {
    const after = await element.boundingBox();
    return [after.x-before.x, after.y-before.y];
  };

  const centered = await board.boundingBox();
  assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y).id,blank),'stageSurface');
  await drag(blank.x,blank.y,45,34);
  assert.deepEqual(await offset(board,centered),[45,34]);
  await page.locator('#btnFit').click();
  assert.deepEqual(await board.boundingBox(),centered);

  await page.selectOption('#zoom','0.25');
  const quarter = await board.boundingBox();
  await drag(quarter.x+20,quarter.y+20,-56,30);
  assert.deepEqual(await offset(board,quarter),[-56,30]);

  await page.selectOption('#zoom','2');
  const enlarged = await board.boundingBox();
  await drag(blank.x,blank.y,-55,40);
  assert.deepEqual(await offset(board,enlarged),[-55,40]);
  assert.ok(!(await stage.getAttribute('class')).includes('panning'));
  await page.locator('#btnFit').click();
  assert.deepEqual(await board.boundingBox(),centered);

  await expose(page,'btnCrop');
  await page.locator('#btnCrop').click();
  const cropBefore = await page.evaluate(()=>({...state.crop}));
  const crop = page.locator('#cropCanvas');
  const view = await crop.boundingBox();
  await drag(view.x+view.width/2,view.y+view.height/2,36,-44);
  assert.deepEqual(await offset(crop,view),[36,-44]);
  assert.deepEqual(await page.evaluate(()=>state.crop),cropBefore);
  await page.locator('#btnCropCancel').click();
  await waitRender(page);
  assert.deepEqual(await board.boundingBox(),centered);
}

async function coreChecks(page){
  assert.ok(await page.locator('#dpi').isHidden());
  assert.ok(await page.locator('#recipeMode').isHidden());
  assert.deepEqual(await page.locator('.workflow-step > h2').allTextContents(), [
    '1 Prepare the photo', '2 Set up the engraving', '3 Review & export',
  ]);
  await page.locator('#btnSample').click();
  await waitRender(page);
  const sample = await stats(page);
  assert.equal(sample.width, 1000);
  assert.equal(sample.height, 711);
  await page.screenshot({path:path.join(config.output,'editor.png')});
  assert.equal(await page.locator('#advancedMode').getAttribute('aria-pressed'),'false');
  assert.ok(await page.locator('#btnExport').isVisible());
  assert.ok(await page.locator('#btnFit').isVisible());
  await previewPanChecks(page);
  assert.equal(await page.locator('#zoom').inputValue(),'fit');
  assert.equal(await page.locator('#uiScale').inputValue(), '120');
  await page.selectOption('#uiScale','100');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize),'16px');
  await page.reload();
  assert.equal(await page.locator('#uiScale').inputValue(),'100');
  await page.selectOption('#uiScale','120');
  await page.locator('#btnSample').click();
  await waitRender(page);

  await page.locator('#advancedMode').click();
  assert.equal(await page.locator('#advancedMode').getAttribute('aria-pressed'),'true');
  await expose(page,'recipeMode');
  await page.selectOption('#recipeMode','legacy');
  await waitRender(page);
  const legacy = await stats(page);
  assert.deepEqual([legacy.width,legacy.height],[1424,1479]);
  const legacyPng = await download(page,'#btnExport','legacy.png');
  await download(page,'#btnBmp','legacy.bmp');
  await expose(page,'btnStrip');
  await download(page,'#btnStrip','density-strip.png');
  await expose(page,'spotMm');
  for (const [selector,value] of [['#spotMm','0.40'],['#markStrength','1.4'],['#textureScale','2']]) {
    const field = page.locator(selector);
    await field.fill(value);
    await field.press('Tab');
  }
  await page.locator('#textureRotate').check();
  await page.getByRole('button',{name:'Dots',exact:true}).click();
  assert.deepEqual(await download(page,'#btnExport','legacy-preview-only.png'),legacyPng);
  await download(page,'#btnRecipeSave','legacy-recipe.json');
  await page.locator('#recipeInput').setInputFiles({
    name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"version":999}'),
  });
  await page.waitForFunction(()=>$('warn').textContent.includes('Unsupported recipe'));

  await page.locator('#btnResetAdj').click();
  await page.evaluate(() => {
    Object.assign(params,{spotMm:0.26,markStrength:1,textureScale:1,textureRotate:false,lockAspect:true});
    syncRecipe();
  });
  await openImage(page,fixture('astronaut.png'));
  await waitRender(page);
  await download(page,'#btnExport','portrait-slate.png');
  await download(page,'#btnMockup','portrait-slate-mockup.jpg');
  await page.selectOption('#material','wood');
  await waitRender(page);
  await download(page,'#btnExport','portrait-wood.png');
  await openImage(page,fixture('chelsea.png'));
  await page.locator('input[name=contentProfile][value=photo]').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(()=>params.content),'graphics');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(()=>params.content),'photo');
  await waitRender(page);
  await download(page,'#btnExport','cat-wood.png');
  await download(page,'#btnMockup','cat-wood-mockup.jpg');

  // Use real crop, text, board and export controls before testing transparent data independently.
  await expose(page,'btnCrop');
  await page.locator('#btnCrop').click();
  assert.ok(await page.locator('#btnCropApply').isVisible());
  assert.ok(await page.locator('#btnExport').isHidden());
  await page.locator('#cropCircle').check();
  await page.locator('#btnCropApply').click();
  await waitRender(page);
  assert.equal(await page.evaluate(()=>state.out.burn[0]),0);
  assert.equal(await page.evaluate(()=>state.out.mask[0]),0);
  await expose(page,'btnAddText');
  await page.locator('#btnAddText').click();
  await page.locator('#txText').fill('Laser Photo Lab');
  await expose(page,'boardOn');
  await page.locator('#boardOn').check();
  await page.locator('#btnCenter').click();
  await page.locator('#btnBoardPreview').click();
  await download(page,'#btnMockup','circle-board-text.jpg');

  await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 120; c.height = 40;
    const x = c.getContext('2d');
    x.fillStyle='black'; x.fillRect(0,0,40,40);
    x.fillStyle='white'; x.fillRect(40,0,40,40);
    state.texts = [];
    params.wmm = 30; params.hmm = 10; params.dpi = 101.6;
    loadImage(c.toDataURL(),'alpha test');
  });
  await page.waitForFunction(()=>$('filename').textContent==='alpha test' && !$('btnExport').disabled);
  for (const material of ['slate','wood']) {
    await page.selectOption('#material',material);
    await waitRender(page);
    const marks = await page.evaluate(() => {
      const row = state.out.burn.slice(state.out.W * 20, state.out.W * 21);
      return [row[10],row[65],row[105],state.out.mask[state.out.W*20+105]];
    });
    assert.deepEqual(marks, material === 'slate' ? [0,1,0,0] : [1,0,0,0]);
    await download(page,'#btnExport',`alpha-${material}.png`);
  }

  await page.locator('#recipeInput').setInputFiles(path.join(config.output,'legacy-recipe.json'));
  await waitRender(page);
  assert.deepEqual(await page.evaluate(()=>[params.material,params.dpi,params.contrast,params.usRadius,params.usAmount]), ['slate',201,9,30,70]);
  await page.evaluate(()=>{params.wmm=2000;params.hmm=2000;params.dpi=1200;scheduleRender()});
  await page.waitForFunction(()=>$('warn').textContent.includes('exceeds'));
  assert.ok(await page.locator('#btnExport').isDisabled());
  if (config.benchmark) {
    await page.evaluate(()=>{
      Object.assign(params,{wmm:180,hmm:186.9,dpi:201,lockAspect:false,mode:'automatic',content:'automatic',
        mirror:false,rotation:0,boardOn:false});
      syncRecipe();
    });
    await openImage(page,config.benchmark);
    const benchmark = {};
    for (const [material,algorithms] of [
      ['slate',['jarvis','stucki','atkinson']], ['wood',['jarvis']], ['glass',['jarvis']],
    ]) {
      await page.evaluate(material=>{
        Object.assign(params, processingDefaults(material, 'automatic', MATERIALS[material].invert, 'automatic'),
          {material, mode:'automatic', mirror:material==='glass'});
        syncRecipe();
        scheduleRender();
      },material);
      for (const algo of algorithms) {
        await expose(page,'algo');
        await page.selectOption('#algo',algo);
        await waitRender(page);
        const key = material + '-' + algo;
        benchmark[key] = await stats(page);
        await download(page,'#btnExport',key+'.png');
      }
    }
    for (const material of ['wood','slate','glass']) {
      await page.selectOption('#material',material);
      await page.locator('#btnResetAdj').click();
      await page.evaluate(material=>{params.mirror=material==='glass';scheduleRender()},material);
      await waitRender(page);
      const key = material + '-preset';
      benchmark[key] = await stats(page);
      await download(page,'#btnExport',key+'.png');
    }
    await page.evaluate(()=>{params.wmm=360;params.hmm=373.8;scheduleRender()});
    await waitRender(page);
    benchmark['8mp'] = await stats(page);
    console.log(JSON.stringify({sample,legacy,benchmark},null,2));
  }
}

async function presetChecks(page){
  for (const [earlierDetail,expectedDetail] of [[150,165],[142,142]]) {
    await page.evaluate(detail => {
      const earlier = {...recipeSnapshot(), material:'slate', content:'photo', mode:'preset',
        ...processingDefaults('slate','photo',true), detail, wmm:180, hmm:186.9, dpi:201};
      localStorage.removeItem(SETTINGS_KEY);
      localStorage.setItem(PREVIOUS_SETTINGS_KEY, JSON.stringify(earlier));
    },earlierDetail);
    await page.reload();
    assert.equal(await page.locator('#detailN').inputValue(),String(expectedDetail));
  }
  await page.evaluate(() => {
    const earlier = {...recipeSnapshot(), material:'slate', content:'people', mode:'preset',
      ...processingDefaults('slate','people',true), wmm:180, hmm:186.9, dpi:201, rotation:0};
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem(PREVIOUS_SETTINGS_KEY);
    localStorage.setItem(LEGACY_SETTINGS_KEY, JSON.stringify(earlier));
  });
  await page.reload();
  await openImage(page,fixture('astronaut.png'));
  await page.selectOption('#machineProfile','282');
  await expose(page,'recipeMode');
  assert.deepEqual(await page.locator('.profile-option:visible').allTextContents().then(labels=>labels.map(label=>label.trim())),
    ['Photo', 'Graphics']);
  const dimensions = () => page.evaluate(() => [params.wmm,params.hmm,params.dpi,params.spotMm,params.mirror,params.rotation]);
  const startingDimensions = await dimensions();
  const adjustments = () => page.evaluate(() => [params.content,params.detail,params.gamma,params.usRadius,params.usAmount]);
  assert.deepEqual(await adjustments(),['photo',165,1.02,16,200]);

  await page.locator('.profile-option').filter({hasText:'Graphics'}).click();
  assert.deepEqual(await adjustments(),['graphics',0,1,0,0]);
  await page.locator('.profile-option').filter({hasText:'Photo'}).click();
  assert.deepEqual(await adjustments(),['photo',165,1.02,16,200]);
  assert.deepEqual(await dimensions(),startingDimensions);
  const brightness = page.locator('#brightnessN');
  await brightness.fill('7');
  await brightness.press('Tab');

  for (const option of await page.locator('#material option').all()) {
    const material = await option.getAttribute('value');
    await page.selectOption('#material',material);
    assert.deepEqual(await dimensions(),startingDimensions);
    assert.equal(await brightness.inputValue(),'7');
    assert.equal(await page.locator('#invert').isChecked(),await page.evaluate(m=>MATERIALS[m].invert,material));
    assert.ok((await page.locator('#polarity').textContent()).includes(await page.evaluate(m=>MATERIAL_PRESETS[m].basis,material)));
    assert.equal(await page.locator('#usAmountN').inputValue(),['alu','tile'].includes(material) ? '120' : '200');
  }
  await page.locator('#btnResetAdj').click();
  assert.equal(await brightness.inputValue(),'0');
  assert.deepEqual(await dimensions(),startingDimensions);
  await page.locator('.profile-option').filter({hasText:'Graphics'}).click();
  assert.equal(await page.locator('#detailN').inputValue(),'0');

  await page.selectOption('#recipeMode','manual');
  assert.ok(await page.locator('#contentProfile input').first().isDisabled());
  await page.selectOption('#material','wood');
  assert.equal(await page.locator('#recipeMode').inputValue(),'manual');
  assert.equal(await page.locator('#detailN').inputValue(),'0');
  await page.selectOption('#recipeMode','preset');
  await page.locator('.profile-option').filter({hasText:'Photo'}).click();
  assert.deepEqual(await adjustments(),['photo',165,1.02,16,200]);

  const earlier = await page.evaluate(() => ({...recipeSnapshot(), content:'people',
    ...processingDefaults('wood','people',false)}));
  await page.locator('#recipeInput').setInputFiles({
    name:'earlier-people.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(earlier)),
  });
  await page.waitForFunction(() => $('savedContentName').textContent === 'People (saved)');
  assert.deepEqual(await adjustments(),['people',61,1.02,0,0]);
  await page.reload();
  assert.deepEqual(await adjustments(),['people',61,1.02,0,0]);
  await expose(page,'recipeMode');
  await page.locator('#btnResetAdj').click();
  assert.deepEqual(await adjustments(),['photo',165,1.02,16,200]);
  assert.ok(await page.locator('#savedContentProfile').isHidden());

  // A calibration curve supersedes the reference tone mapping.
  assert.deepEqual(await page.evaluate(() => {
    const rgba = new Uint8ClampedArray([240,240,240,255]);
    const recipe = {...params, material:'wood', content:'graphics', usRadius:0, usAmount:0};
    return [
      processRaster(rgba,1,1,recipe).coverage[0],
      processRaster(rgba,1,1,{...recipe,materialCurves:{wood:[[0,0],[1,1]]}}).coverage[0],
      processRaster(rgba,1,1,{...recipe,mode:'automatic'}).coverage[0],
    ];
  }),[5,15,15]);

  await expose(page,'btnRecipeSave');
  const saved = await download(page,'#btnRecipeSave','wood-preset-recipe.json');
  assert.equal(JSON.parse(saved).mode,'preset');
  await page.selectOption('#material','slate');
  await page.locator('#recipeInput').setInputFiles(path.join(config.output,'wood-preset-recipe.json'));
  await page.waitForFunction(()=>$('material').value==='wood' && $('detailN').value==='165');
  await page.reload();
  assert.equal(await page.locator('#material').inputValue(),'wood');
  assert.equal(await page.locator('#detailN').inputValue(),'165');
  assert.equal(await page.locator('#machineProfile').inputValue(),'282');
}

async function machineChecks(page){
  const job = () => page.evaluate(() => [params.material,params.wmm,params.hmm,params.content,params.mirror]);
  const startingJob = await job();
  await page.locator('#btnManageProfiles').click();
  await page.locator('#machineName').fill('CO2 workshop');
  await page.locator('#machineDpi').fill('201');
  await page.locator('#machineSpot').fill('0.14');
  await page.getByRole('button',{name:'Save and apply',exact:true}).click();
  assert.equal(await page.locator('#machineProfile').inputValue(), 'saved:co2 workshop');
  assert.deepEqual(await job(),startingJob);
  await page.waitForFunction(()=>$('machineReadout').textContent.includes('0.1264 mm'));
  const saved = await download(page,'#machineExport','machine.json');
  assert.deepEqual(JSON.parse(saved.toString()), {
    kind:'laser-photo-lab-machine',version:1,name:'CO2 workshop',dpi:201,spotMm:0.14,
  });
  await page.locator('#machineClose').click();
  await page.selectOption('#machineProfile','254');
  assert.equal(await page.evaluate(()=>params.dpi),254);
  await page.locator('#btnManageProfiles').click();
  await page.locator('#machineFile').setInputFiles({
    name:'machine.json',mimeType:'application/json',buffer:saved,
  });
  await page.waitForFunction(()=>$('machineStatus').textContent==='Imported and applied CO2 workshop.');
  assert.deepEqual(await job(),startingJob);
  await page.locator('#machineFile').setInputFiles({
    name:'invalid-machine.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({...JSON.parse(saved.toString()),dpi:9999})),
  });
  await page.waitForFunction(()=>$('machineStatus').textContent.includes('Resolution must be between'));
  assert.equal(await page.evaluate(()=>params.dpi),201);
  await page.reload();
  assert.equal(await page.locator('#machineProfile').inputValue(), 'saved:co2 workshop');
  assert.equal(await page.evaluate(()=>params.spotMm),0.14);
}

async function resolutionChecks(page){
  const indicator = page.locator('#sourceResolution');
  const source = page.locator('#resolutionDimensions');
  assert.ok(await indicator.isHidden());
  await openImage(page,fixture('astronaut-small-rgba.png'));
  await page.selectOption('#machineProfile','254');
  await page.locator('#lockAspect').uncheck();
  await setJobDimension(page,'wmm','12.9');
  await setJobDimension(page,'hmm','16.1');
  assert.equal(await source.innerText(),'Source 161 × 129 px · Target 129 × 161 px');
  assert.equal(await indicator.getAttribute('data-fit'),'low');
  assert.ok(await page.locator('#resolutionAdvice').isVisible());
  assert.ok(await page.locator('#resolutionUpscale').isHidden());

  await expose(page,'btnRotate');
  await page.locator('#btnRotate').click();
  await waitRender(page);
  assert.equal(await source.innerText(),'Source 129 × 161 px · Target 129 × 161 px');
  assert.equal(await indicator.getAttribute('data-fit'),'enough');
  await setJobDimension(page,'wmm','13');
  assert.equal(await indicator.getAttribute('data-fit'),'near');
  await page.selectOption('#machineProfile','282');
  await waitRender(page);
  assert.equal(await indicator.getAttribute('data-fit'),'low');

  await page.locator('#btnCrop').click();
  assert.ok(await indicator.isHidden());
  await page.locator('#btnCropApply').click();
  await waitRender(page);
  assert.match(await source.innerText(),/^Source 103 × 129 px/);
}

async function aiChecks(page){
  await openImage(page,fixture('astronaut.png'));
  await page.locator('#advancedMode').click();
  await page.locator('#btnPrepare').click();
  assert.equal(await page.locator('#aiModelChoices input:checked').count(),1);
  assert.equal(await page.locator('#aiModelChoices input:checked').inputValue(),'u2netp');
  await page.locator('.ai-model').first().hover();
  await page.locator('#model-help-modnet').waitFor();
  assert.ok(await page.locator('#model-help-modnet').getByText('Commercial use allowed').isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#aiClose').isVisible());
  await page.locator('#aiBrowseModels').click();
  assert.deepEqual(await page.locator('#aiModelCards article').evaluateAll(cards=>cards.map(card=>card.dataset.model)),
    await page.evaluate(()=>aiModels.filter(model=>model.task==='remove' && !model.bundled).map(model=>model.id)));
  for (const card of await page.locator('#aiModelCards article').all()) {
    assert.ok((await card.locator('[data-download]').getAttribute('href')).includes('/resolve/'));
    assert.ok((await card.locator('.model-card-copy').textContent()).length > 15);
  }
  assert.ok(await page.locator('[data-model=rmbg20]').getByText('Non-commercial by default').isVisible());
  await page.screenshot({path:path.join(config.output,'model-library.png')});
  await page.locator('#aiLibrary').getByRole('button',{name:'Close',exact:true}).click();
  await page.locator('#aiRun').click();
  await page.waitForFunction(()=>!prep.busy,{},{timeout:130000});
  assert.equal(await page.evaluate(()=>prep.results.filter(result=>!result.error).length),1);
  assert.equal(await page.evaluate(()=>!!state.prepared),false);

  await page.locator('#aiTuning > summary').click();
  await page.locator('#aiDevice').click();
  await page.waitForFunction(()=>!prep.busy);
  console.log('Adapter',await page.evaluate(()=>prep.adapter));
  if (await page.evaluate(()=>prep.adapter===null)) {
    await page.selectOption('#aiBackend','webgpu');
    assert.ok(await page.locator('#aiRun').isDisabled());
    await page.selectOption('#aiBackend','auto');
  }
  await page.locator('#aiModelChoices input[value=modnet]').check();
  await page.locator('#aiRun').click();
  await page.waitForFunction(()=>!prep.busy,{},{timeout:130000});
  const summary = () => page.evaluate(()=>prep.results.map(result => ({
    model:result.model.id, error:result.error, initialize:result.initializeMs, inference:result.inferenceMs,
    elapsed:result.elapsed, provider:result.provider, width:result.result?.width, height:result.result?.height,
  })));
  const removal = await summary();
  assert.equal(removal.filter(x=>!x.error).length,2);
  assert.equal(await page.evaluate(()=>!!state.prepared),false);
  await page.getByRole('button',{name:'White background',exact:true}).click();
  assert.equal(await page.locator('.aiImage').last().evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 255, 255)');
  await page.getByRole('button',{name:'Black background',exact:true}).click();
  assert.equal(await page.locator('.aiImage').last().evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(0, 0, 0)');
  await page.selectOption('#aiZoom','2');
  await page.waitForFunction(()=>document.querySelector('.aiImage.can-pan'));
  await page.locator('#aiCanvas').press('ArrowRight');
  assert.ok(await page.evaluate(()=>aiPan.x>0.5));
  await page.screenshot({path:path.join(config.output,'compare-zoom.png')});
  await page.selectOption('#aiZoom','fit');
  await page.getByRole('button',{name:'Checkerboard background',exact:true}).click();
  await page.screenshot({path:path.join(config.output,'compare-removal.png')});
  assert.equal(await page.locator('.aiImage canvas').count(),1);
  await page.locator('#aiResults [data-model=u2netp]').click();
  assert.equal(await page.locator('#aiResults [data-model=u2netp]').getAttribute('aria-pressed'),'true');
  await page.locator('#aiSplit').press('End');
  assert.equal(await page.locator('#aiSplit').inputValue(),'100');
  const opaquePixels = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = $('aiCanvas');
    const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let opaque = 0;
    for (let i=3;i<data.length;i+=4) if (data[i] === 255) opaque++;
    return opaque;
  });
  const originalOpacity = await opaquePixels();
  await page.locator('#aiSplit').press('Home');
  assert.equal(await page.locator('#aiSplit').inputValue(),'0');
  assert.ok(await opaquePixels() < originalOpacity);
  const split = await page.locator('#aiSplit').boundingBox();
  await page.mouse.click(split.x + split.width / 2, split.y + split.height / 2);
  assert.ok(Number(await page.locator('#aiSplit').inputValue()) >= 49);
  await page.locator('#aiResults [data-model=modnet]').click();
  await page.locator('#aiEdits > summary').click();
  await page.selectOption('#aiView','mask');
  await page.selectOption('#aiView','material');
  await page.waitForFunction(()=>$('aiReviewNote').hidden);
  await page.screenshot({path:path.join(config.output,'compare-material.png')});
  await page.getByRole('button',{name:'Use this result'}).first().click();
  await waitRender(page);
  assert.equal(await page.evaluate(()=>state.aiProvenance[0].id), 'modnet');
  await download(page,'#aiSaveCutout','cutout.png');
  await page.locator('#aiClose').click();
  await page.selectOption('#material','slate');
  await waitRender(page);
  assert.equal(await page.evaluate(()=>state.out.burn.some((bit,i)=>bit && state.out.mask[i]===0)),false);
  await download(page,'#btnExport','slate-cutout.png');

  await openImage(page,fixture('astronaut-small-rgba.png'));
  assert.equal(await page.locator('#btnUpscale').evaluate(el=>el.closest('.workflow-step').querySelector('h2').id),'prepareStep');
  const resolutionAction = page.locator('#resolutionUpscale');
  assert.ok(await resolutionAction.isHidden());
  assert.ok(await page.locator('#resolutionAdvice').isVisible());
  await setJobDimension(page,'wmm','30');
  assert.equal(await resolutionAction.innerText(),'Try 2× upscale');
  const targetBefore = await page.evaluate(()=>targetPx());
  await resolutionAction.click();
  assert.equal(await page.locator('#prepareTitle').innerText(),'Upscale image');
  assert.equal(await page.locator('#aiScale input:checked').inputValue(),'2');
  await page.locator('#aiModelChoices input[value=clark2]').check();
  await page.locator('#aiRun').click();
  await page.waitForFunction(()=>!prep.busy,{},{timeout:150000});
  const native2x = await summary();
  assert.deepEqual(native2x.map(x=>[x.model,x.width,x.height,x.error]),[
    ['nomosuni2',322,258,undefined],['clark2',322,258,undefined],
  ]);
  assert.equal(await page.locator('#aiBeforeLabel').innerText(),'Original (resized)');
  assert.equal(await page.locator('#aiAfterLabel').innerText(),'Upscaled 2×');
  const compared = await page.evaluate(()=>[aiFrame.width,aiFrame.height,aiFrame.smoothOriginal]);
  assert.deepEqual(compared,[322,258,true]);
  await page.locator('#aiSplit').press('Home');
  assert.equal(await page.locator('#aiSplit').inputValue(),'0');
  await page.locator('#aiSplit').press('End');
  assert.equal(await page.locator('#aiSplit').inputValue(),'100');
  const bounds = await page.locator('#aiSplit').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .95,bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2,bounds.y + bounds.height / 2,{steps:5});
  await page.mouse.up();
  assert.ok(Math.abs(Number(await page.locator('#aiSplit').inputValue()) - 50) <= 1);
  await page.screenshot({path:path.join(config.output,'compare-upscale-2x.png')});
  await page.locator('#aiResults [data-model=clark2]').click();
  await page.locator('#aiApply').click();
  await page.locator('#prepareDialog').waitFor({state:'hidden',timeout:3000});
  assert.equal(await page.locator('#upscaleSummary').innerText(),'2× upscaling applied');
  await waitRender(page);
  assert.deepEqual(await page.evaluate(()=>targetPx()),targetBefore);
  assert.deepEqual(await page.evaluate(()=>[state.aiProvenance[0].id,state.aiProvenance[0].scale]),['clark2',2]);
  assert.equal(await page.locator('#resolutionDimensions').innerText(),'Source 322 × 258 px · Target 300 × 240 px');
  assert.equal(await page.locator('#sourceResolution').getAttribute('data-fit'),'enough');
  assert.ok(await resolutionAction.isHidden());
  await page.locator('#btnUpscale').click();
  assert.equal(await page.locator('#aiApply').innerText(),'Applied to engraving');
  const twoX = await download(page,'#aiSaveCutout','upscaled-2x.png');
  assert.deepEqual([twoX.readUInt32BE(16),twoX.readUInt32BE(20)],[322,258]);
  await page.locator('#aiClose').click();
  await setJobDimension(page,'wmm','40');
  assert.equal(await page.locator('#resolutionDimensions').innerText(),'Source 322 × 258 px · Target 400 × 320 px');
  assert.equal(await resolutionAction.innerText(),'Try 4× upscale');
  await resolutionAction.click();
  assert.equal(await page.locator('#aiScale input:checked').inputValue(),'4');
  await page.locator('#aiUndo').click();
  assert.equal(await page.locator('#aiScale input:checked').inputValue(),'4');
  await page.locator('#aiModelChoices input[value=realesr]').check();
  await page.locator('#aiRun').click();
  await page.waitForFunction(()=>!prep.busy,{},{timeout:150000});
  const upscale = await summary();
  assert.equal(upscale.filter(x=>!x.error).length,2);
  assert.equal(upscale[0].width,644);
  assert.equal(upscale[0].height,516);
  await page.screenshot({path:path.join(config.output,'compare-upscale.png')});

  const seam = await page.evaluate(async () => {
    const [existing] = prep.results;
    const full = await workerModel(existing.model, prep.input, 'wasm', 256);
    let alpha = 0, rgb = 0, width = full.result.width;
    for (let i=0, j=0; j<full.result.pixels.length; i++,j+=4) {
      alpha = Math.max(alpha,Math.abs(full.result.pixels[j+3] - existing.result.pixels[j+3]));
      const x = i % width;
      if (x>=502 && x<522) for (let k=0;k<3;k++) {
        rgb = Math.max(rgb,Math.abs(full.result.pixels[j+k] - existing.result.pixels[j+k]));
      }
    }
    return {alpha,rgb};
  });
  assert.equal(seam.alpha,0);
  await page.getByRole('button',{name:'Use this result'}).first().click();
  await page.locator('#prepareDialog').waitFor({state:'hidden',timeout:3000});
  assert.equal(await page.locator('#upscaleSummary').innerText(),'4× upscaling applied');
  await waitRender(page);
  assert.equal(await page.locator('#resolutionDimensions').innerText(),'Source 644 × 516 px · Target 400 × 320 px');
  assert.equal(await page.locator('#sourceResolution').getAttribute('data-fit'),'enough');
  await page.locator('#btnUpscale').click();
  await page.locator('#aiUndo').click();
  assert.equal(await page.evaluate(()=>state.prepared),null);
  await page.locator('#aiRun').click();
  await page.locator('#aiCancel').click();
  assert.equal(await page.evaluate(()=>prep.busy),false);
  await page.locator('#aiClose').click();
  await page.locator('#btnPrepare').click();
  await page.locator('#aiBrowseModels').click();
  const bria = page.locator('#aiModelCards [data-model=rmbg14]');
  await bria.getByRole('button',{name:'Import ONNX'}).click();
  assert.match(await bria.locator('.model-status').innerText(),/confirm applicable rights/);
  const inspyrenet = page.locator('#aiModelCards [data-model=inspyrenet]');
  await inspyrenet.locator('input[type=file]').setInputFiles({
    name:'bad.onnx',mimeType:'application/octet-stream',buffer:Buffer.from('invalid'),
  });
  assert.match(await inspyrenet.locator('.model-status').innerText(),/exact single-file/);
  console.log(JSON.stringify({removal,native2x,upscale,seam},null,2));
}

(async () => {
  await fs.mkdir(config.output,{recursive:true});
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_BIN || undefined});
  try {
    const context = await browser.newContext({offline:true,viewport:{width:1366,height:800}});
    const page = await context.newPage();
    const errors = [], external = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{if (/^https?:/i.test(request.url())) external.push(request.url());});
    await page.goto(pathToFileURL(path.join(root,'dist',config.edition+'.html')).href);
    if (config.edition.endsWith('-ai')) await aiChecks(page);
    else {
      await coreChecks(page);
      await presetChecks(page);
      await machineChecks(page);
      await resolutionChecks(page);
    }
    await page.setViewportSize({width:390,height:700});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log('Offline Chromium ' + browser.version() + ' passed with zero external requests.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
