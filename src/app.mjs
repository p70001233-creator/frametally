import { scanFiles, parseFrame, validateInventory, indexSources, plan, ranges, formatMissing, exportPlan, MAX_JSON } from './core.mjs';

const $ = id => document.getElementById(id);
const node = (tag, cls, value) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (value !== undefined) el.textContent = value;
  return el;
};
function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + id);
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
function tool(id, label, click) {
  const button = node('button', 'tiny');
  button.append(icon(id));
  button.title = label;
  button.setAttribute('aria-label', label);
  button.onclick = click;
  return button;
}
function humanSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const power = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return Number((bytes / 1000 ** power).toFixed(1)) + ' ' + units[power];
}
function countText(n, noun = 'frame') {
  return n.toLocaleString('en-US') + ' ' + noun + (n === 1 ? '' : 's');
}
let timer;
function toast(message) {
  clearTimeout(timer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}
function showError(message = '') {
  $('error').textContent = message;
  $('error').hidden = !message;
}
function save(value, filename) {
  const a = node('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: 'application/json' }));
  a.href = url;
  a.download = filename.replace(/[^a-zA-Z0-9_.-]/g, '_');
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Copied to clipboard');
  } catch {
    $('clipboard').value = value;
    $('manual').showModal();
    $('clipboard').select();
  }
}

let inventories = [], index, result, demo = false;
let offset = 0, reviewOffset = 0, editing = -1, style = 'plain';
const mobile = matchMedia('(max-width:740px)');
const choices = new Map();
const editedBounds = new Set();
const pageSize = () => mobile.matches ? 12 : 48;
const fields = ['start', 'end', 'step'];

function loadDemo() {
  const datasets = [
    ['Studio PC', [[1001, 1018], [1032, 1035]]],
    ['Laptop', [[1016, 1024], [1027, 1031], [1036, 1037]]],
    ['Render Box', [[1037, 1047]]]
  ];
  const examples = datasets.map(([name, blocks], i) => {
    const files = [];
    for (const [first, last] of blocks) {
      for (let n = first; n <= last; n++) {
        const empty = (i === 0 && n === 1018) || n === 1043;
        files.push({ name: 'orbit_v07.' + n + '.exr', size: empty ? 0 : 12000000 + (n * 7919 % 3200000) + i * 410315 });
      }
    }
    return scanFiles(name, files).inventory;
  });
  load(examples, true);
  $('end').value = '1048';
  update();
}

function load(next, example = false, keepRange = false) {
  const fresh = indexSources(next);
  const prior = $('sequence').value;
  index = fresh;
  inventories = next;
  demo = example;
  showError();
  $('demo').hidden = !demo;
  $('work').hidden = !next.length;
  $('intro').hidden = !!next.length;
  $('clear').hidden = !next.length;
  choices.clear();
  offset = 0;
  const seq = $('sequence');
  seq.replaceChildren();
  if (!next.length) return;
  for (const name of [...index.sequences.keys()].sort()) seq.add(new Option(name, name));
  if (keepRange && index.sequences.has(prior)) {
    seq.value = prior;
    update();
  } else resetRange();
}
function resetRange() {
  editedBounds.clear();
  const group = index.sequences.get($('sequence').value);
  $('start').value = group.start;
  $('end').value = group.end;
  $('step').value = 1;
  offset = 0;
  update();
}
function update() {
  const options = { sequence: $('sequence').value, choices };
  for (const key of fields) options[key] = $(key).valueAsNumber;
  try {
    result = plan(index, options);
  } catch (error) {
    result = null;
    $('range-error').textContent = error.message;
  }
  $('range-error').hidden = !!result;
  $('board').hidden = $('results').hidden = !result;
  if (!result) return;
  renderBoard();
  renderTransfers();
  renderMissing();
}

function machineLabel(inv, i) {
  const label = node('div', 'machine');
  const button = node('button', 'flat');
  button.title = 'Rename ' + inv.source;
  button.setAttribute('aria-label', button.title);
  button.append(node('span', '', inv.source), icon('pencil'));
  button.onclick = () => {
    editing = i;
    $('machine').value = inv.source;
    $('name-error').textContent = '';
    $('rename').showModal();
    $('machine').select();
  };
  label.append(icon('monitor'), button);
  return label;
}
function removeSource(i) {
  const rest = inventories.filter((_, j) => j !== i);
  load(rest, demo && rest.length > 0, true);
}
function renderBoard() {
  const { rows, missing, outside, sequence } = result;
  const matrix = $('matrix');
  matrix.replaceChildren();
  const size = pageSize();
  if (offset >= rows.length) offset = 0;
  const part = rows.slice(offset, offset + size);
  const found = rows.length - missing.length;
  $('counts').textContent = found + ' / ' + countText(rows.length) + ' found';
  const axis = node('div', 'axis');
  const ticks = Math.min(mobile.matches ? 2 : (part.at(-1).frame > 99999 ? 4 : 7), part.length);
  axis.style.gridTemplateColumns = 'repeat(' + part.length + ', minmax(0,1fr))';
  for (let t = 0; t < ticks; t++) {
    const i = ticks === 1 ? 0 : Math.round(t * (part.length - 1) / (ticks - 1));
    const tick = node('span', '', part[i].frame);
    tick.style.gridColumn = String(i + 1);
    axis.append(tick);
  }
  matrix.append(node('span'), axis, node('span', 'axis', 'Found'), node('span'));
  const summary = [];
  if (outside) summary.push(countText(outside, 'file') + ' outside range or step');
  if (index.sequences.size > 1) summary.push('Showing 1 of ' + index.sequences.size + ' sequences');
  if (!demo && !editedBounds.has('end') && !editedBounds.has('start')) summary.push('Check the inferred start and end.');
  if (demo) summary.push('Sample data · Add a folder or import an inventory to replace it.');
  else summary.push('Click a machine name to rename it. Use ↓ to save its inventory.');
  const hint = summary.join('  ·  ');
  $('detail').textContent = hint;
  const columns = part.map(() => []);
  function makeTrack(source) {
    const track = node('div', 'track');
    track.style.gridTemplateColumns = 'repeat(' + part.length + ', minmax(0,1fr))';
    part.forEach(({ frame, entries, candidates, selected }, j) => {
      const items = source ? entries.filter(item => item.source === source) : entries;
      const hasFile = items.some(item => item.size > 0);
      let cls = source ? (items.length ? 'zero' : 'blank') : 'bad';
      if (hasFile) cls = candidates.length > 1 && !selected ? 'amb' : 'ok';
      const cell = node('span', cls);
      columns[j].push(cell);
      const labels = items.slice(0, 4).map(f => f.source + ' ' + humanSize(f.size));
      if (items.length > 4) labels.push('+' + (items.length - 4) + ' more');
      cell.title = 'Frame ' + frame + ' · ' + (labels.join(', ') || (source ? 'No file on ' + source : 'Missing'));
      if (selected && candidates.length > 1) cell.title += ' · Using ' + selected.source;
      cell.onmouseenter = () => {
        columns[j].forEach(c => c.classList.add('lit'));
        $('detail').textContent = cell.title;
      };
      cell.onmouseleave = () => {
        columns[j].forEach(c => c.classList.remove('lit'));
        $('detail').textContent = hint;
      };
      track.append(cell);
    });
    return track;
  }
  const numbers = new Map(inventories.map(inv => [inv.source, 0]));
  for (const { candidates } of rows) {
    for (const source of new Set(candidates.map(f => f.source))) numbers.set(source, numbers.get(source) + 1);
  }
  inventories.forEach((inv, i) => {
    const tools = node('div', 'tools');
    tools.append(tool('download', 'Save inventory for ' + inv.source, () => save(inv, inv.source + '.inventory.json')),
      tool('close', 'Remove ' + inv.source, () => removeSource(i)));
    const name = machineLabel(inv, i);
    if (!numbers.get(inv.source) && !inv.files.some(f => parseFrame(f.name)?.sequence === sequence)) {
      name.title = 'This machine has no files in the selected sequence.';
    }
    matrix.append(name, makeTrack(inv.source), node('span', 'num', numbers.get(inv.source)), tools);
  });
  const combined = node('div', 'machine total');
  combined.append(icon('stack'), node('span', '', 'Combined'));
  matrix.append(node('div', 'rule'), combined, makeTrack(), node('span', 'num', found), node('span'));
  $('paging').hidden = rows.length <= size;
  $('page').textContent = part[0].frame + '–' + part.at(-1).frame;
  $('prev').disabled = offset === 0;
  $('next').disabled = offset + size >= rows.length;
}
function renderTransfers() {
  const { transfers, pending, overlaps, assigned } = result;
  $('assigned').textContent = countText(assigned) + ' assigned';
  $('transfers').replaceChildren();
  for (const [source, files] of transfers) {
    const row = node('div', 'transfer');
    const label = node('span', 'elide', source);
    label.title = source;
    const btn = tool('copy', 'Copy filenames for ' + source, () => copyText(files.map(f => f.name).join('\n')));
    btn.disabled = !files.length;
    row.append(label, node('span', '', countText(files.length)),
      node('small', '', humanSize(files.reduce((n, f) => n + f.size, 0))), btn);
    $('transfers').append(row);
  }
  $('notice').hidden = !overlaps.length;
  $('notice').classList.toggle('done', !pending.length);
  $('ambiguity').textContent = pending.length ? countText(pending.length, 'overlap') + ' to resolve' :
    countText(overlaps.length, 'overlap') + ' resolved';
  $('export').disabled = !!pending.length || !assigned;
  $('export').title = pending.length ? 'Choose a source for every overlap first' : 'Download a JSON transfer plan';
}
function renderMissing() {
  const { missing, empty } = result;
  $('gap-count').dataset.gap = !!missing.length;
  $('gap-count').textContent = countText(missing.length);
  const isBlender = style === 'blender';
  $('plain').setAttribute('aria-pressed', !isBlender);
  $('blender').setAttribute('aria-pressed', isBlender);
  $('gaps').textContent = formatMissing(missing, style) || 'No gaps found';
  $('copy').disabled = !missing.length;
  $('hint').textContent = !missing.length ? 'Every expected frame has a nonempty file. Image contents have not been checked.' :
    isBlender ? 'Append these arguments to blender -b scene.blend. Check the output path first.' :
    'Paste this list into Deadline or your render queue. Only frames with no usable copy are included.';
  $('zeros').hidden = !empty.length;
  $('zeros').textContent = 'Zero-byte files at ' + ranges(empty) + '. A nonempty copy on another machine counts as found.';
}
function renderReview() {
  const entries = result.rows.filter(r => r.candidates.length > 1);
  const page = entries.slice(reviewOffset, reviewOffset + 8);
  $('decisions').replaceChildren();
  for (const row of page) {
    const label = node('label', '', 'Frame ' + row.frame);
    const select = node('select');
    select.add(new Option('Select a copy…', ''));
    row.candidates.forEach((entry, i) => {
      const text = entry.source + ' · ' + entry.name + ' · ' + entry.size.toLocaleString('en-US') + ' bytes';
      select.add(new Option(text, String(i)));
      if (entry === row.selected) select.value = String(i);
    });
    select.onchange = () => {
      if (select.value === '') choices.delete(row.frame);
      else choices.set(row.frame, row.candidates[Number(select.value)]);
      update();
    };
    label.append(select);
    $('decisions').append(label);
  }
  $('review-pager').hidden = entries.length <= 8;
  $('review-page').textContent = (reviewOffset + 1) + '–' + (reviewOffset + page.length) + ' / ' + entries.length;
  $('back').disabled = !reviewOffset;
  $('forward').disabled = reviewOffset + 8 >= entries.length;
}

function addSources(incoming) {
  const previous = demo ? [] : inventories;
  const names = new Set(previous.map(inv => inv.source));
  const next = [...previous];
  let renamed = false;
  for (const inv of incoming) {
    let name = inv.source;
    for (let i = 2; names.has(name); i++) name = inv.source.slice(0, 94) + ' (' + i + ')';
    names.add(name);
    if (name !== inv.source) renamed = true;
    next.push({ ...inv, source: name });
  }
  const original = previous.length ? $('sequence').value : null;
  const before = original && index.sequences.get(original);
  const start = $('start').valueAsNumber, end = $('end').valueAsNumber;
  load(next, false, !!original);
  if (original) {
    const after = index.sequences.get(original);
    if (!editedBounds.has('start') && start === before.start) $('start').value = after.start;
    if (!editedBounds.has('end') && end === before.end) $('end').value = after.end;
    update();
  }
  return renamed ? 'Duplicate names were numbered. Check machine labels.' : '';
}

for (const btn of document.querySelectorAll('[data-icon]')) btn.prepend(icon(btn.dataset.icon));
for (const btn of document.querySelectorAll('.exit')) btn.onclick = () => btn.closest('dialog').close();
$('folder').onclick = () => $('dir-input').click();
$('load').onclick = () => $('inv-input').click();
$('dir-input').onchange = event => {
  const files = Array.from(event.target.files);
  event.target.value = '';
  if (!files.length) return;
  try {
    const folder = files[0].webkitRelativePath?.split('/')[0] || 'Local';
    const { inventory, ignored } = scanFiles(folder.slice(0, 100), files);
    const note = addSources([inventory]);
    toast([countText(inventory.files.length, 'image') + ' indexed.', ignored ? ignored + ' skipped.' : '', note].join(' '));
  } catch (err) { showError(err.message); }
};
$('inv-input').onchange = async event => {
  const files = Array.from(event.target.files);
  event.target.value = '';
  if (!files.length) return;
  try {
    if (files.length > 32 || files.reduce((sum, f) => sum + f.size, 0) > MAX_JSON) {
      throw new Error('Choose up to 32 inventory files totaling 64 MiB or less.');
    }
    const batch = [];
    for (const file of files) {
      let parsed;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8';
        parsed = JSON.parse(new TextDecoder(encoding).decode(bytes));
      }
      catch { throw new Error('Could not read JSON in ' + file.name); }
      batch.push(validateInventory(parsed));
    }
    toast(addSources(batch) || countText(batch.length, 'machine') + ' added');
  } catch (err) { showError(err.message); }
};
$('help').onclick = () => $('guide').showModal();
$('try').onclick = loadDemo;
$('clear').onclick = () => {
  if (demo || confirm('Clear all inventories and choices from this session? Files on disk stay untouched.')) load([]);
};
$('sequence').onchange = () => { choices.clear(); resetRange(); };
$('reset').onclick = resetRange;
fields.forEach(id => { $(id).oninput = () => { editedBounds.add(id); offset = 0; update(); }; });
$('prev').onclick = () => { offset = Math.max(0, offset - pageSize()); renderBoard(); };
$('next').onclick = () => { offset += pageSize(); renderBoard(); };
mobile.addEventListener('change', () => {
  if (result && inventories.length) { offset = 0; renderBoard(); }
});
$('review').onclick = () => { reviewOffset = 0; renderReview(); $('resolve').showModal(); };
$('back').onclick = () => { reviewOffset -= 8; renderReview(); };
$('forward').onclick = () => { reviewOffset += 8; renderReview(); };
$('first').onclick = () => {
  for (const row of result.rows) {
    if (row.candidates.length > 1) choices.set(row.frame, row.candidates[0]);
  }
  update();
  renderReview();
};
$('name-form').onsubmit = event => {
  event.preventDefault();
  const name = $('machine').value.trim();
  if (!name || inventories.some((inv, i) => i !== editing && inv.source === name)) {
    $('name-error').textContent = 'Enter a unique machine name.';
    return;
  }
  const next = inventories.map((inv, i) => i === editing ? { ...inv, source: name } : inv);
  try {
    load(next, demo, true);
    $('rename').close();
  } catch (err) { $('name-error').textContent = err.message; }
};
$('plain').onclick = () => { style = 'plain'; renderMissing(); };
$('blender').onclick = () => { style = 'blender'; renderMissing(); };
$('copy').onclick = () => copyText($('gaps').textContent);
$('export').onclick = () => save(exportPlan(result), 'frametally.plan.json');
loadDemo();
