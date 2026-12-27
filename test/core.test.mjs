import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INVENTORY, PLAN, scanFiles, validateInventory, parseFrame, indexSources,
  plan, exportPlan, formatMissing, ranges
} from '../src/core.mjs';

const file = (name, size = 8) => ({ name, size });
const shot = (n, size) => file('shot_v2.' + String(n).padStart(4, '0') + '.exr', size);
const source = (name, ...files) => scanFiles(name, files).inventory;
const pair = () => indexSources([
  source('A', shot(1), shot(2, 0), shot(3), shot(6, 0)),
  source('B', shot(2), shot(3), shot(5))
]);

test('the final number wins, preserving pass, case and version', () => {
  assert.deepEqual(parseFrame('sh41_v2.beauty.0003.EXR'), { sequence: 'sh41_v2.beauty.#.EXR', frame: 3 });
  assert.deepEqual(parseFrame('0000.png'), { sequence: '#.png', frame: 0 });
  assert.deepEqual(parseFrame('take-1.jpg'), { sequence: 'take-#.jpg', frame: 1 });
  for (const name of ['foo.exr', '1.txt', 'r1.exr.tmp', 'd/1.exr', 'd\\1.exr', '2\n1.jpg',
    'x:3.png', 'x#.2.png', '1000000000.png', '', null]) assert.equal(parseFrame(name), null);
});

test('folder scan skips nested images, ignores other files and strips browser paths', () => {
  const scanned = scanFiles('A', [
    { ...shot(1), webkitRelativePath: 'private/shot_v2.0001.exr', time: 100 },
    { ...shot(2), webkitRelativePath: 'private/archive/shot_v2.0002.exr' },
    file('notes.txt')
  ]);
  assert.equal(scanned.ignored, 2);
  assert.deepEqual(scanned.inventory, { format: INVENTORY, source: 'A', files: [shot(1)] });
  assert.throws(() => scanFiles('A', [file('scene.blend')]), /No numbered images/);
});

test('combined coverage excludes zero bytes and records empty backups', () => {
  const report = plan(pair(), { start: 0, end: 7 });
  assert.deepEqual(report.empty, [2, 6]);
  assert.deepEqual(report.missing, [0, 4, 6, 7]);
  assert.deepEqual(report.pending, [3]);
  assert.equal(report.rows[2].selected.source, 'B');
  assert.equal(report.assigned, 3);
  assert.equal(report.assigned + report.pending.length + report.missing.length, report.rows.length);
});

test('equal sizes still require explicit resolution before export', () => {
  assert.throws(() => exportPlan(plan(pair())), /Resolve overlaps/);
  const report = plan(pair(), { choices: new Map([[3, { source: 'B', name: shot(3).name }]]) });
  const data = exportPlan(report);
  assert.equal(data.format, PLAN);
  assert.deepEqual(data.missing, [4, 6]);
  assert.deepEqual(data.transfers[1].files.map(f => f.frame), [2, 3, 5]);
  assert.deepEqual(data.transfers[0].files.map(f => f.frame), [1]);
  assert.equal(plan(pair(), { preferFirst: true }).rows[2].selected.source, 'A');
});

test('a stale selection never silently selects a different machine', () => {
  const report = plan(pair(), { choices: new Map([[3, { source: 'C', name: shot(3).name }]]) });
  assert.deepEqual(report.pending, [3]);
});

test('colliding padding on the same machine remains selectable', () => {
  const index = indexSources([source('A', file('abc.4.png'), file('abc.004.png'))]);
  assert.deepEqual(plan(index).pending, [4]);
  const result = plan(index, { choices: new Map([[4, { source: 'A', name: 'abc.4.png' }]]) });
  assert.equal(result.transfers.get('A')[0].name, 'abc.4.png');
});

test('separate sequences require an explicit pick, including extension case', () => {
  const index = indexSources([source('A', shot(1), file('shot_v2.0002.EXR'), file('mask_0002.png'))]);
  assert.equal(index.sequences.size, 3);
  assert.throws(() => plan(index), /Choose a sequence/);
  assert.throws(() => plan(index, { sequence: 'oops' }), /Unknown sequence/);
  assert.deepEqual(plan(index, { sequence: 'shot_v2.#.exr', end: 2 }).missing, [2]);
});

test('stepped ranges never request intentionally skipped frames', () => {
  const report = plan(pair(), { start: 0, end: 9, step: 2 });
  assert.deepEqual(report.rows.map(r => r.frame), [0, 2, 4, 6, 8]);
  assert.deepEqual(report.missing, [0, 4, 6, 8]);
  assert.equal(report.outside, 4);
  assert.equal(formatMissing(report.missing, 'blender'), '-f 0,4,6,8');
});

test('compact only contiguous frames and never emit empty flags', () => {
  assert.equal(ranges([1, 3, 4, 5, 9, 10]), '1,3-5,9-10');
  assert.equal(formatMissing([1, 3, 4, 5, 9, 10], 'blender'), '-f 1,3..5,9..10');
  assert.equal(formatMissing([], 'blender'), '');
  assert.equal(formatMissing([0]), '0');
});

test('bounded expected ranges and valid integers only', () => {
  for (const options of [{ start: -1 }, { step: 0 }, { end: 0 }, { step: NaN }, { end: 1.1 },
    { end: 100001 }, { start: 1e9, end: 1e9 }]) assert.throws(() => plan(pair(), options));
  const result = plan(pair(), { start: 999999999, end: 999999999 });
  assert.deepEqual(result.missing, [999999999]);
});

test('malformed or ambiguous inventories fail early', () => {
  const valid = source('A', shot(1));
  for (const input of [{}, { ...valid, format: PLAN }, { ...valid, source: ' ' },
    { ...valid, files: [shot(1), shot(1)] }, { ...valid, files: [file('../x.1.png')] },
    { ...valid, files: [shot(1, -1)] }, { ...valid, files: [shot(1, '9')] }]) {
    assert.throws(() => validateInventory(input));
  }
  assert.throws(() => indexSources([valid, valid]), /Repeated machine/);
});

test('generated inventories always partition expected frames exactly once', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const inventories = ['A', 'B', 'C'].map((name, i) => {
      const files = [];
      for (let n = 1; n <= 150; n++) {
        if ((seed * (n + i) + i) % 5 < 3) files.push(shot(n, (n + i) % 7));
      }
      return source(name, ...files);
    });
    const report = plan(indexSources(inventories), { start: 0, end: 160, step: seed % 4 + 1, preferFirst: true });
    const all = [...report.missing, ...[...report.transfers.values()].flat().map(f => f.frame)];
    assert.deepEqual(all.sort((a, b) => a - b), report.rows.map(row => row.frame));
    for (const row of report.rows) {
      const expected = inventories.find(inv => inv.files.some(f => f.name === shot(row.frame).name && f.size > 0));
      assert.equal(row.selected?.source, expected?.source);
    }
  }
});

test('a sequence with only placeholders remains entirely missing', () => {
  const result = plan(indexSources([source('A', shot(0, 0), shot(2, 0))]));
  assert.equal(result.assigned, 0);
  assert.deepEqual(result.missing, [0, 1, 2]);
  assert.deepEqual(result.empty, [0, 2]);
});
