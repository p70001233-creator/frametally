#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { basename, join, resolve } from 'node:path';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import {
  scanFiles, validateInventory, indexSources, parseFrame, plan, exportPlan,
  formatMissing, ranges, MAX_FILES, MAX_FRAME, MAX_JSON, PLAN
} from './src/core.mjs';

const usage = [
  'FrameTally · offline render handoff',
  '',
  '  frametally scan FOLDER [--name MACHINE] > machine.inventory.json',
  '  frametally plan FOLDER_OR_INVENTORY ... [options]',
  '  frametally pack PLAN.json MACHINE FOLDER NEW_FOLDER',
  '',
  'Plan options:',
  '  --sequence "shot.#.exr"   # stands for the final run of digits',
  '  --start N --end N --step N   Inclusive bounds, step defaults to 1',
  '  --prefer-first              Explicitly take first nonempty match in input order',
  '  --json                      Write a transfer plan to stdout',
  '  --check                     Exit 2 if any gaps or unresolved overlaps remain',
  '',
  'One flat folder per source. No source files are modified.'
].join('\n');

function fail(message) {
  throw new Error(message);
}

async function readJson(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_JSON) fail('Expected a JSON file up to 64 MiB: ' + path);
  // Windows PowerShell 5 may redirect JSON as UTF-16LE with a byte order mark.
  const bytes = await readFile(path);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8';
  return JSON.parse(bytes.toString(encoding).replace(/^\uFEFF/, ''));
}

async function scan(folder, name = basename(resolve(folder))) {
  const entries = [];
  for (const dirent of await readdir(folder, { withFileTypes: true })) {
    if (!dirent.isFile() || !parseFrame(dirent.name)) continue;
    const info = await lstat(join(folder, dirent.name));
    if (info.isFile()) entries.push({ name: dirent.name, size: info.size });
  }
  return scanFiles(name, entries).inventory;
}

async function readSource(path) {
  return (await stat(path)).isDirectory() ? scan(path) : validateInventory(await readJson(path));
}

function assignments(record, machine) {
  const { format, sequence, start, end, step, transfers, missing } = record ?? {};
  if (format !== PLAN || !Array.isArray(transfers) || !Array.isArray(missing) ||
      ![start, end, step].every(n => Number.isSafeInteger(n) && n >= 0 && n <= MAX_FRAME) ||
      step < 1 || end < start || Math.floor((end - start) / step) >= MAX_FILES) {
    fail('Invalid transfer plan.');
  }
  const seen = new Set();
  function reserve(frame) {
    if (!Number.isInteger(frame) || frame < start || frame > end ||
        (frame - start) % step || seen.has(frame)) fail('Invalid or repeated frame in plan.');
    seen.add(frame);
  }
  missing.forEach(reserve);
  const sources = new Map();
  for (const transfer of transfers) {
    if (typeof transfer?.source !== 'string' || sources.has(transfer.source) ||
        !Array.isArray(transfer.files)) fail('Invalid source in plan.');
    sources.set(transfer.source, transfer.files);
    for (const file of transfer.files) {
      const parsed = parseFrame(file?.name);
      if (!parsed || parsed.sequence !== sequence || parsed.frame !== file.frame ||
          !Number.isSafeInteger(file.size) || file.size < 1) fail('Invalid frame file in plan.');
      reserve(file.frame);
    }
  }
  if (seen.size !== Math.floor((end - start) / step) + 1) fail('Plan is incomplete.');
  const files = sources.get(machine);
  if (!files?.length) fail('No files assigned to ' + machine + '.');
  return files;
}

async function pack([path, machine, folder, output]) {
  const files = assignments(await readJson(path), machine);
  // Validate the whole assignment before creating any output.
  for (const file of files) {
    const info = await lstat(join(folder, file.name));
    if (!info.isFile() || info.size !== file.size) fail('Changed file or link: ' + file.name);
  }
  await mkdir(output); // Must be a brand-new directory, even for a partial retry.
  try {
    for (const file of files) {
      const target = join(output, file.name);
      await copyFile(join(folder, file.name), target, constants.COPYFILE_EXCL);
      if ((await lstat(target)).size !== file.size) fail('Size changed: ' + file.name);
    }
  } catch (error) {
    fail('Incomplete output in ' + output + '. ' + error.message);
  }
  console.log('Copied ' + files.length + ' files to ' + output);
}

function describe(result) {
  const { sequence, start, end, step, rows, assigned, missing, pending, empty, outside } = result;
  console.log(sequence + '   ' + start + '–' + end + ' / step ' + step);
  console.log(assigned + '/' + rows.length + ' assigned · ' + missing.length + ' missing · ' + pending.length + ' unresolved');
  for (const [source, files] of result.transfers) {
    console.log('  ' + source + ' (' + files.length + '): ' + (ranges(files.map(f => f.frame)) || '—'));
  }
  if (empty.length) console.log('Zero-byte entries: ' + ranges(empty));
  if (outside) console.log('Outside range or step: ' + outside + ' files');
  if (pending.length) console.log('Overlaps: ' + ranges(pending) + ' (choose in the HTML tool or pass --prefer-first)');
  if (missing.length) {
    console.log('Re-render: ' + formatMissing(missing));
    console.log('Blender: ' + formatMissing(missing, 'blender'));
  }
}

async function main([command, ...args]) {
  if (!command || ['-h', '--help', 'help'].includes(command) || args.includes('--help')) {
    return console.log(usage);
  }
  const str = { type: 'string' }, bool = { type: 'boolean' };
  const options = {
    scan: { name: str },
    plan: { sequence: str, start: str, end: str, step: str, json: bool, check: bool, 'prefer-first': bool },
    pack: {}
  };
  if (!Object.hasOwn(options, command)) fail(usage);
  const { values, positionals } = parseArgs({ args, options: options[command], allowPositionals: true });
  if (command === 'pack' && positionals.length === 4) return pack(positionals);
  if (command === 'scan' && positionals.length === 1) {
    return console.log(JSON.stringify(await scan(positionals[0], values.name)));
  }
  if (command !== 'plan' || !positionals.length) fail(usage);
  const inventories = [];
  for (const path of positionals) inventories.push(await readSource(path));
  for (const key of ['start', 'end', 'step']) {
    if (values[key] !== undefined) {
      if (!/^\d+$/.test(values[key])) fail('Invalid --' + key);
      values[key] = Number(values[key]);
    }
  }
  const result = plan(indexSources(inventories), { ...values, preferFirst: values['prefer-first'] });
  if (values.json) console.log(JSON.stringify(exportPlan(result)));
  else describe(result);
  if (values.check && (result.pending.length || result.missing.length)) process.exitCode = 2;
}

main(process.argv.slice(2)).catch(error => {
  console.error('FrameTally: ' + error.message);
  process.exitCode = 1;
});
