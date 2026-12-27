import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, writeFileSync, readFileSync, mkdirSync, readdirSync,
  rmSync, existsSync, symlinkSync
} from 'node:fs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frametally test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (...parts) => join(dir, ...parts);
  const put = (name, content) => writeFileSync(path(name), content);
  for (const name of ['A', 'B', 'A/old']) mkdirSync(path(name));
  put('A/p.001.png', 'abc');
  put('A/p.002.png', '123');
  put('A/p.004.png', '');
  put('A/old/p.003.png', 'hidden');
  put('B/p.002.png', 'different');
  put('B/p.005.png', 'def');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  const make = () => {
    const result = run('plan', 'A', 'B', '--prefer-first', '--json');
    assert.equal(result.status, 0, result.stderr);
    put('plan.json', result.stdout);
    return JSON.parse(result.stdout);
  };
  return { run, path, put, make };
}

test('scan JSON is portable and contains no parent path', t => {
  const { run, path, put } = fixture(t);
  const src = run('scan', path('A'), '--name', 'Studio 1');
  assert.equal(src.status, 0, src.stderr);
  const json = JSON.parse(src.stdout);
  assert.equal(json.source, 'Studio 1');
  assert.equal(json.files.length, 3);
  assert.ok(!src.stdout.includes(path('A')));
  put('a.json', src.stdout);
  const result = run('plan', 'a.json', 'B', '--check', '--end', '6');
  assert.equal(result.status, 2);
  assert.match(result.stdout, /Overlaps: 2/);
  assert.match(result.stdout, /Blender: -f 3\.\.4,6/);
});

test('JSON export fails without a choice, check mode can succeed', t => {
  const { run } = fixture(t);
  const res = run('plan', 'A', 'B', '--json');
  assert.equal(res.status, 1);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /Resolve overlaps/);
  assert.equal(run('plan', 'A', '--end', '2', '--check').status, 0);
  assert.equal(run('plan', 'A', '--step', '0').status, 1);
});

test('pack copies exactly the assigned files, preserves bytes and refuses existing targets', t => {
  const { run, path, make } = fixture(t);
  const result = make();
  assert.deepEqual(result.missing, [3, 4]);
  const args = ['pack', 'plan.json', 'A', 'A', 'new folder'];
  const packed = run(...args);
  assert.equal(packed.status, 0, packed.stderr);
  assert.deepEqual(readdirSync(path('new folder')).sort(), ['p.001.png', 'p.002.png']);
  for (const file of readdirSync(path('new folder'))) {
    assert.deepEqual(readFileSync(path('new folder', file)), readFileSync(path('A', file)));
  }
  assert.equal(run(...args).status, 1);
  assert.equal(run('pack', 'plan.json', 'B', 'B', 'sendB').status, 0);
  assert.deepEqual(readdirSync(path('sendB')), ['p.005.png']);
});

test('pack rejects stale sources before creating an output directory', t => {
  const { run, path, put, make } = fixture(t);
  make();
  put('A/p.002.png', 'longer');
  const result = run('pack', 'plan.json', 'A', 'A', 'out');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Changed file/);
  assert.equal(existsSync(path('out')), false);
});

test('pack rejects path components, wrong frame numbers and duplicate assignments', t => {
  const { run, path, put, make } = fixture(t);
  const valid = make();
  for (const change of [{ name: '../p.001.png' }, { name: '..\\p.001.png' }, { frame: 7 }, { name: 'b.001.png' }]) {
    const bad = structuredClone(valid);
    Object.assign(bad.transfers[0].files[0], change);
    put('invalid.json', JSON.stringify(bad));
    assert.equal(run('pack', 'invalid.json', 'A', 'A', 'out').status, 1);
  }
  valid.missing.push(1);
  put('invalid.json', JSON.stringify(valid));
  assert.equal(run('pack', 'invalid.json', 'A', 'A', 'out').status, 1);
  assert.equal(existsSync(path('out')), false);
});

test('symlinks are ignored on scan and rejected during packing', { skip: process.platform === 'win32' }, t => {
  const { run, path, make } = fixture(t);
  make();
  rmSync(path('A/p.001.png'));
  symlinkSync(path('A/p.002.png'), path('A/p.001.png'));
  assert.equal(JSON.parse(run('scan', 'A').stdout).files.length, 2);
  assert.equal(run('pack', 'plan.json', 'A', 'A', 'out').status, 1);
});

test('inventory redirected by Windows PowerShell can be used by the planner', t => {
  const { run, put } = fixture(t);
  const scanned = run('scan', 'A');
  put('studio.json', Buffer.from('\uFEFF' + scanned.stdout, 'utf16le'));
  assert.equal(run('plan', 'studio.json', '--end', '2', '--check').status, 0);
});
