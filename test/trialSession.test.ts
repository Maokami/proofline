import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { TrialSession } from '../trialSession';
import { reuseBundle, type BundleKey } from '../engine/host';

const args = ['app', 'sum', 'generated', 'lib'];
const files = ['lib.rti', 'lib.contracts', 'lib.contracts.below'];
const rows = files.map((name) => 'artifact\t' + name + '\t' + Buffer.from(name).toString('base64') + '\n').join('');

test('dependency reuse needs a matching installation, build plan and snapshot in a trial', () => {
  const stored: BundleKey = ['compiler', 'plan', 'inputs'];
  for (const mode of ['generated', 'remaining']) {
    assert.equal(reuseBundle(mode, stored, stored), true);
    for (const i of [0, 1, 2]) {
      const changed: [string, string, string] = [...stored];
      changed[i] = 'other';
      assert.equal(reuseBundle(mode, stored, changed), false);
      changed[i] = '';
      assert.equal(reuseBundle(mode, changed, changed), false);
    }
  }
  for (const mode of ['verify', 'trace', 'candidate', 'unknown', ''])
    assert.equal(reuseBundle(mode, stored, stored), false);
});

test('only a complete matching dependency bundle crosses trial snapshots', (t) => {
  const tool = fs.mkdtempSync(path.join(os.tmpdir(), 'proofline-session-'));
  t.after(() => fs.rmSync(tool, { recursive: true, force: true }));
  const dir = () => fs.mkdtempSync(path.join(tool, 'snapshot-'));
  const data = new Map([
    ['app/src/lib.rt', 'body'],
    ['graph/app', 'lib\n'],
    ['graph/lib', ''],
    ['deps/lib/src/lib.rt', 'pub fn f() {}'],
    ['deps/lib/specs/Lib.antt', 'spec'],
  ]);
  const session = new TrialSession();
  const incomplete = session.prepare(tool, data, args, dir())!;
  incomplete(rows.split('\n')[0] + '\n');
  const cold = session.prepare(tool, data, args, dir())!;
  assert.equal(cold(rows + 'goal\t12\n'), 'goal\t12\n');
  data.set('app/src/lib.rt', 'edited');
  data.set('app/proofs/Lib.antt', 'new answer');
  const warm = dir();
  assert.equal(session.prepare(tool, data, ['app', 'other', 'remaining', 'lib'], warm), undefined);
  for (const file of files) assert.equal(fs.readFileSync(path.join(warm, 'artifacts', file), 'utf8'), file);
  for (const mode of ['verify', 'trace', 'candidate', 'unknown']) {
    const fresh = dir();
    assert.equal(session.prepare(tool, data, ['app', 'crate', mode, 'lib'], fresh), undefined);
    assert.deepEqual(fs.readdirSync(fresh), []);
  }
  assert.ok(session.prepare(tool, data, ['renamed', 'sum', 'generated', 'lib'], dir()));
  assert.ok(session.prepare(tool, data, [...args, 'lib2'], dir()));
  for (const key of ['graph/app', 'graph/lib', 'deps/lib/src/lib.rt', 'deps/lib/specs/Lib.antt']) {
    const changed = new Map(data).set(key, 'changed');
    assert.ok(session.prepare(tool, changed, args, dir()), key);
  }
  fs.mkdirSync(path.join(tool, 'bin'));
  fs.writeFileSync(path.join(tool, 'bin/rattle'), 'new compiler');
  assert.ok(session.prepare(tool, data, args, dir()));
});
