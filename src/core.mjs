// The planner runs unchanged in Node and the portable HTML build.
export const INVENTORY = 'frametally/inventory-v1';
export const PLAN = 'frametally/plan-v1';
export const MAX_FILES = 100_000;
export const MAX_FRAME = 999_999_999;
export const MAX_JSON = 64 * 1024 * 1024;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function parseFrame(name) {
  if (typeof name !== 'string' || name.length > 255 ||
      /[\\/\x00-\x1f\x7f:#]/.test(name)) return null;
  const match = /^(.*?)([0-9]+)\.(exr|dpx|png|tiff?|jpe?g|tga|bmp|webp|hdr|cin|sgi|iff|avif|pic|psd)$/i.exec(name);
  if (!match || Number(match[2]) > MAX_FRAME) return null;
  return { sequence: match[1] + '#.' + match[3], frame: Number(match[2]) };
}

export function validateInventory(input) {
  check(input?.format === INVENTORY && Array.isArray(input.files),
    'Choose a FrameTally inventory JSON file.');
  const { source, files } = input;
  check(typeof source === 'string' && source.trim() && source.length <= 100 &&
    !/[\x00-\x1f\x7f]/.test(source), 'Use a machine name of 1–100 characters.');
  check(files.length && files.length <= MAX_FILES, 'Select 1–100,000 numbered images in one folder.');
  const names = new Set();
  return { format: INVENTORY, source: source.trim(), files: files.map(file => {
    check(parseFrame(file?.name) && Number.isSafeInteger(file.size) && file.size >= 0,
      'Inventory contains an invalid filename or size.');
    check(!names.has(file.name), 'Inventory repeats a filename: ' + file.name);
    names.add(file.name);
    return { name: file.name, size: file.size };
  }) };
}

export function scanFiles(source, entries) {
  const files = [];
  let ignored = 0;
  for (const entry of entries) {
    // webkitdirectory includes descendants. Keep the same scope as the CLI.
    if (entry.webkitRelativePath?.split('/').length > 2 || !parseFrame(entry.name)) {
      ignored++;
      continue;
    }
    files.push({ name: entry.name, size: entry.size });
  }
  check(files.length, 'No numbered images at the top level. Choose the folder containing frames such as shot.0001.exr.');
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { inventory: validateInventory({ format: INVENTORY, source, files }), ignored };
}

export function indexSources(inventories) {
  const sources = [];
  const sequences = new Map();
  let total = 0;
  for (const raw of inventories) {
    const { source, files } = validateInventory(raw);
    check(!sources.includes(source), 'Repeated machine name: ' + source + '. Rename one source first.');
    sources.push(source);
    total += files.length;
    check(total <= 250_000 && sources.length <= 32, 'A session supports 32 sources and 250,000 files in total.');
    for (const file of files) {
      const { sequence, frame } = parseFrame(file.name);
      if (!sequences.has(sequence)) {
        sequences.set(sequence, { start: frame, end: frame, byFrame: new Map(), count: 0 });
      }
      const group = sequences.get(sequence);
      group.start = Math.min(group.start, frame);
      group.end = Math.max(group.end, frame);
      group.count++;
      if (!group.byFrame.has(frame)) group.byFrame.set(frame, []);
      group.byFrame.get(frame).push({ source, ...file });
    }
  }
  return { sources, sequences };
}

export function ranges(numbers, separator = '-') {
  // Numbers are in ascending order. Never fill skipped frames in a stepped render.
  const parts = [];
  for (let i = 0; i < numbers.length; i++) {
    const first = numbers[i];
    while (numbers[i + 1] === numbers[i] + 1) i++;
    parts.push(numbers[i] === first ? String(first) : first + separator + numbers[i]);
  }
  return parts.join(',');
}

export function plan(index, options = {}) {
  const { sources, sequences } = index;
  const { sequence = sequences.size === 1 ? sequences.keys().next().value : undefined,
    choices = new Map(), preferFirst = false } = options;
  check(sequences.has(sequence), sequence ? 'Unknown sequence: ' + sequence :
    'Choose a sequence with --sequence. Available: ' + [...sequences.keys()].slice(0, 10).join(', '));
  const group = sequences.get(sequence);
  const { start = group.start, end = group.end, step = 1 } = options;
  check([start, end, step].every(n => Number.isSafeInteger(n) && n >= 0 && n <= MAX_FRAME)
    && start <= end && step > 0, 'Use whole frame numbers from 0 to 999999999, start ≤ end and step ≥ 1.');
  const count = Math.floor((end - start) / step) + 1;
  check(count <= MAX_FILES, 'Select a smaller range. Up to 100,000 expected frames per plan.');
  const rows = [], missing = [], pending = [], empty = [], overlaps = [];
  const transfers = new Map(sources.map(source => [source, []]));
  let used = 0;
  for (let frame = start; frame <= end; frame += step) {
    const entries = group.byFrame.get(frame) ?? [];
    used += entries.length;
    const candidates = entries.filter(item => item.size > 0);
    if (candidates.length !== entries.length) empty.push(frame);
    let selected = candidates[0];
    if (candidates.length === 0) missing.push(frame);
    if (candidates.length > 1) {
      overlaps.push(frame);
      // Source + original basename distinguish shot.1.png and shot.01.png on one machine.
      const choice = choices.get(frame);
      if (choice) selected = candidates.find(c => c.source === choice.source && c.name === choice.name);
      else if (!preferFirst) selected = undefined;
      if (!selected) pending.push(frame);
    }
    if (selected) transfers.get(selected.source).push({ frame, name: selected.name, size: selected.size });
    rows.push({ frame, entries, candidates, selected });
  }
  return { sequence, start, end, step, rows, missing, pending, empty, overlaps, transfers,
    outside: group.count - used, assigned: count - missing.length - pending.length };
}

export function exportPlan(result) {
  const { sequence, start, end, step, missing, pending, transfers } = result;
  check(!pending.length, 'Resolve overlaps before exporting a transfer plan.');
  return { format: PLAN, sequence, start, end, step, missing,
    transfers: [...transfers].map(([source, files]) => ({ source, files })) };
}

export function formatMissing(numbers, style) {
  if (!numbers.length) return '';
  if (style === 'blender') {
    return '-f ' + ranges(numbers, '..');
  }
  return ranges(numbers);
}
