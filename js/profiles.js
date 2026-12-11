"use strict";

const MACHINE_STORAGE = 'laserPhotoLab.machines.v1';
const MACHINE_KIND = 'laser-photo-lab-machine';
const machineMenu = $('machineProfile');
const resolutionOptions = [...machineMenu.options].filter(option => option.value);
const savedMachines = new Map();
let activeMachine = '';

function validateMachine(document){
  if (document?.kind !== MACHINE_KIND || document.version !== 1) {
    throw new Error('Choose a Laser Photo Lab machine profile JSON file.');
  }
  const name = typeof document.name === 'string' ? document.name.trim() : '';
  if (!name || name.length > 60) throw new Error('Enter a profile name up to 60 characters.');
  const {dpi, spotMm} = document;
  const [minDpi, maxDpi] = RECIPE_LIMITS.dpi;
  if (!Number.isFinite(dpi) || dpi < minDpi || dpi > maxDpi) {
    throw new Error(`Resolution must be between ${minDpi} and ${maxDpi} DPI.`);
  }
  if (!Number.isFinite(spotMm) || spotMm < 0.04 || spotMm > 1) {
    throw new Error('Estimated spot size must be between 0.04 and 1 mm.');
  }
  return {kind: MACHINE_KIND, version: 1, name, dpi, spotMm};
}

function machineKey(name){
  return 'saved:' + name.toLowerCase();
}

function loadMachineProfiles(){
  try {
    const saved = JSON.parse(localStorage.getItem(MACHINE_STORAGE));
    for (const entry of saved?.profiles || []) {
      try {
        const profile = validateMachine(entry);
        savedMachines.set(machineKey(profile.name), profile);
      } catch {}
    }
    activeMachine = savedMachines.has(saved?.active) ? saved.active : '';
    if (Number.isFinite(saved?.spotMm) && saved.spotMm >= 0.04 && saved.spotMm <= 1) {
      params.spotMm = saved.spotMm;
    }
  } catch {}
}

function storeMachineProfiles(){
  try {
    localStorage.setItem(MACHINE_STORAGE, JSON.stringify({
      profiles: [...savedMachines.values()], active: activeMachine, spotMm: params.spotMm,
    }));
  } catch {}
}

function rebuildMachineMenu(){
  machineMenu.replaceChildren(new Option('Custom', ''), ...resolutionOptions,
    ...[...savedMachines].map(([key, profile]) => new Option(profile.name, key)));
}

function syncMachineProfile(){
  const profile = savedMachines.get(activeMachine);
  if (!profile || profile.dpi !== params.dpi || profile.spotMm !== params.spotMm) activeMachine = '';
  const fallback = resolutionOptions.find(option => Number(option.value) === params.dpi);
  machineMenu.value = activeMachine || fallback?.value || '';
  $('spotMm').value = params.spotMm;
  $('machineReadout').textContent = `${Number(params.dpi.toFixed(2))} DPI · ${(25.4 / params.dpi).toFixed(4)} mm line interval`;
}

function applyMachineProfile(key){
  const profile = savedMachines.get(key);
  activeMachine = profile ? key : '';
  if (profile) {
    params.dpi = profile.dpi;
    params.spotMm = profile.spotMm;
  } else if (key) params.dpi = Number(key);
  syncRecipe();
  storeRecipe();
  scheduleRender();
}

function fillMachineForm(profile){
  $('machineName').value = profile?.name || '';
  $('machineDpi').value = profile?.dpi ?? params.dpi;
  $('machineSpot').value = profile?.spotMm ?? params.spotMm;
  $('machineRemove').hidden = !profile;
  updateMachineInterval();
}

function updateMachineInterval(){
  const dpi = $('machineDpi').valueAsNumber;
  $('machineInterval').textContent = dpi > 0 ? `Line interval: ${(25.4 / dpi).toFixed(4)} mm` : '';
}

function machineFromForm(){
  return validateMachine({
    kind: MACHINE_KIND, version: 1, name: $('machineName').value,
    dpi: $('machineDpi').valueAsNumber, spotMm: $('machineSpot').valueAsNumber,
  });
}

function installMachineProfile(profile, preserveExisting = false){
  const original = profile.name;
  let key = machineKey(original);
  for (let suffix = 2; preserveExisting && savedMachines.has(key); suffix++) {
    const existing = savedMachines.get(key);
    if (existing.dpi === profile.dpi && existing.spotMm === profile.spotMm) break;
    const ending = ` (${suffix})`;
    profile = {...profile, name: original.slice(0, 60 - ending.length).trimEnd() + ending};
    key = machineKey(profile.name);
  }
  savedMachines.set(key, profile);
  rebuildMachineMenu();
  applyMachineProfile(key);
  fillMachineForm(profile);
  return profile;
}

loadMachineProfiles();
rebuildMachineMenu();

machineMenu.onchange = event => {
  if (event.target.value) applyMachineProfile(event.target.value);
  else {
    syncMachineProfile();
    $('btnManageProfiles').click();
  }
};
$('btnManageProfiles').onclick = () => {
  fillMachineForm(savedMachines.get(activeMachine));
  $('machineStatus').textContent = '';
  $('machineDialog').showModal();
};
$('machineClose').onclick = () => $('machineDialog').close();
$('machineDpi').oninput = updateMachineInterval;
$('machineForm').onsubmit = event => {
  event.preventDefault();
  try {
    const profile = installMachineProfile(machineFromForm());
    $('machineStatus').textContent = `Saved and applied ${profile.name}.`;
  } catch (error) { $('machineStatus').textContent = error.message; }
};
$('machineExport').onclick = () => {
  if (!$('machineForm').reportValidity()) return;
  try {
    const profile = machineFromForm();
    const name = profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'machine';
    downloadBlob(new Blob([JSON.stringify(profile, null, 2) + '\n'], {type: 'application/json'}), `${name}-profile.json`);
    $('machineStatus').textContent = `Exported ${profile.name}.`;
  } catch (error) { $('machineStatus').textContent = error.message; }
};
$('machineImport').onclick = () => $('machineFile').click();
$('machineFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 65536) throw new Error('Machine profiles must be smaller than 64 KiB.');
    const profile = installMachineProfile(validateMachine(JSON.parse(await file.text())), true);
    $('machineStatus').textContent = `Imported and applied ${profile.name}.`;
  } catch (error) { $('machineStatus').textContent = `Could not import profile. ${error.message}`; }
};
$('machineRemove').onclick = () => {
  if (!activeMachine) return;
  savedMachines.delete(activeMachine);
  activeMachine = '';
  rebuildMachineMenu();
  syncMachineProfile();
  storeMachineProfiles();
  fillMachineForm();
  $('machineStatus').textContent = 'Profile deleted. The current resolution and spot size are still applied.';
};
