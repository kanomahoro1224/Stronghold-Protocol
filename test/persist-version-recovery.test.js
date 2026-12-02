// Official-version rooms (e.g. act3autochess@V3_1 规程·序列Ⅰ) must survive a restart and a code upgrade:
//   - roomDoc keeps version / modeId / soloUnlimited, restoreRooms rebuilds the Room on that version and its base
//     content (a disabled version retains the checkpoint with recoveryContentMissing);
//   - startMatchWith's cs gate refuses a changed data set or plugin set, but lets a checkpoint cross a code upgrade
//     when the version, the plugin-free content and every data file's sha256 are identical (only app/sim moved);
//   - a retained checkpoint logs the refusal reason (CONTENT_NOT_READY), not just "retained".
// identity.js's cs computation is deliberately untouched. Same harness as test/persist-queue-recovery.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lobby } from '../server/lobby.js';
import { SessionRegistry } from '../server/net.js';
import { Match } from '../server/match/Match.js';
import { VirtualScheduler } from '../server/match/scheduler.js';
import { snapshotMatch } from '../server/match/snapshot.js';
import { snapshotServer, restoreServer } from '../server/persist.js';
import { DATA } from './match/harness.js';
import { FakeBattle } from './match/fakeBattle.js';
import { PHASE } from '../shared/constants.js';
import { DEFAULT_VERSION } from '../shared/versions.js';

const V = 'act3autochess@V3_1';
const H = (c) => c.repeat(64);
const DATA_A = Object.freeze({ 'chess.json': { file: 'chess.json', sha256: H('a'), bytes: 10 } });
const DATA_B = Object.freeze({ 'chess.json': { file: 'chess.json', sha256: H('b'), bytes: 10 } });
/** A version's base content: cs covers app/sim too, so two builds with identical data still differ in cs. */
const contentOf = (cs, data, app = 'app-old') => Object.freeze({
  cs, vanilla: true, plugins: Object.freeze([]), version: V, data, app, sim: `${app}-sim`,
});
const C1 = contentOf(H('1'), DATA_A);
const C2 = contentOf(H('2'), DATA_A, 'app-new');   // a code upgrade: same data bytes, new app/sim
const C3 = contentOf(H('3'), DATA_B, 'app-new');   // changed data: must stay refused

class TestMatch extends Match {
  constructor(opts) {
    super({ ...opts, scheduler: new VirtualScheduler({ instantCombat: true }),
      BattleClass: FakeBattle, botRehearsal: 0, clientCombat: false });
  }
}

function setup(t, { content = C1, enabled = true, versions = true } = {}) {
  const warnings = [];
  const log = { info() {}, debug() {}, error() {}, warn: (line) => warnings.push(line) };
  const registry = new SessionRegistry();
  const stub = versions ? {
    isEnabled: (id) => (id === DEFAULT_VERSION ? true : enabled && id === V),
    available: (id) => (id === V ? enabled : true),
    content: (id) => (id === V && enabled ? content : null),
    data: (id) => (id === V && enabled ? content.data : null),
    offered: () => ['NORMAL'],
    modesOf: () => [],
    laddered: () => false,
  } : null;
  const lobby = new Lobby({ registry, MatchClass: TestMatch, getData: () => DATA, log, versions: stub });
  t.after(() => lobby.shutdown());
  return { registry, lobby, warnings, log };
}

/** A running PREP match of the version (solo or coop), with a mode id and 不限时 as the ladder rooms carry them. */
function running(t, env, mode) {
  const a = env.registry.create('Host');
  assert.deepEqual(env.lobby.create(a, { mode, difficulty: 'NORMAL', version: V }), { ok: true });
  const room = env.lobby.getRoom(a.roomCode);
  const humans = [a];
  if (mode === 'coop') {
    const b = env.registry.create('Guest');
    assert.deepEqual(env.lobby.join(b, { code: room.code }), { ok: true });
    humans.push(b);
  }
  room.modeId = 'seq1';
  if (mode === 'solo') room.soloUnlimited = true;
  // the version's content gate: every human seat loads the room's content set before ready / start
  for (const s of humans) assert.deepEqual(env.lobby.contentReady(s, { cs: room.content.cs }), { ok: true });
  assert.deepEqual(env.lobby.startMatch(room), { ok: true });
  assert.ok(room.match.sched.runUntil(() => room.match.phase === PHASE.PREP, { maxSteps: 20_000 }));
  return { ...env, room, key: room.code };
}

const document = (env) => snapshotServer({ ...env, matchDocs: new Map([[env.key, snapshotMatch(env.room.match)]]) });

async function restore(t, doc, opts) {
  const env = setup(t, opts);
  const stats = restoreServer({ doc, ...env });
  if (stats.ready) await stats.ready;
  return { ...env, stats };
}

for (const mode of ['solo', 'coop']) {
  test(`a ${mode} V3_1 PREP checkpoint restores on the same version, keeping version / modeId${mode === 'solo' ? ' / soloUnlimited' : ''}`, async (t) => {
    const env = running(t, setup(t), mode);
    const doc = document(env);
    assert.equal(doc.rooms[0].version, V, 'roomDoc carries the version');
    assert.equal(doc.rooms[0].modeId, 'seq1');
    const back = await restore(t, doc, {});
    assert.equal(back.stats.matches, 1, 'the match runs again');
    const room = back.lobby.getRoom(env.key);
    assert.equal(room.version, V, 'not fallen back to the default version');
    assert.equal(room.modeId, 'seq1');
    if (mode === 'solo') assert.equal(room.soloUnlimited, true);
    assert.equal(room.content.cs, C1.cs, 'the version base content, not vanilla');
    assert.equal(back.lobby.recoveryDocs.size, 0);
    assert.ok(room.match, 'a live match again');
  });
}

test('a checkpoint crosses a code upgrade when only app/sim moved (data sha256 identical), with a warning', async (t) => {
  const env = running(t, setup(t, { content: C1 }), 'solo');
  const back = await restore(t, document(env), { content: C2 });
  assert.equal(back.stats.matches, 1);
  assert.ok(back.warnings.some((w) => /restoring act3autochess@V3_1 checkpoint across a code upgrade/.test(w)), back.warnings.join('\n'));
  assert.equal(back.lobby.recoveryDocs.size, 0);
});

test('changed data sha256 still retains the checkpoint, and the log names the refusal', async (t) => {
  const env = running(t, setup(t, { content: C1 }), 'solo');
  const back = await restore(t, document(env), { content: C3 });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  assert.equal(back.lobby.getRoom(env.key).recoveryContentMissing, undefined);
  assert.ok(back.warnings.some((w) => /checkpoint cs 11111111 != content cs 33333333/.test(w)), back.warnings.join('\n'));
  assert.ok(back.warnings.some((w) => /checkpoint retained for a later recovery attempt \(CONTENT_NOT_READY\)/.test(w)), back.warnings.join('\n'));
});

test('a saved plugin set the restored room does not have still retains the checkpoint', async (t) => {
  const env = running(t, setup(t, { content: C1 }), 'solo');
  const doc = document(env);
  doc.rooms[0].content = { ...C1, plugins: [{ id: 'p1', auto: false }] };
  const back = await restore(t, doc, { content: C2 });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  assert.ok(back.warnings.some((w) => /checkpoint retained for a later recovery attempt \(CONTENT_NOT_READY\)/.test(w)));
});

test('a version disabled on the new server retains the checkpoint with recoveryContentMissing', async (t) => {
  const env = running(t, setup(t, { content: C1 }), 'solo');
  const back = await restore(t, document(env), { enabled: false });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  const room = back.lobby.getRoom(env.key);
  assert.equal(room.recoveryContentMissing, true);
  assert.equal(room.version, DEFAULT_VERSION, 'the room itself falls back, the checkpoint waits');
  assert.ok(back.warnings.some((w) => /saved version act3autochess@V3_1 is unavailable/.test(w)), back.warnings.join('\n'));
});

test('default-version rooms keep their old restore behaviour (with and without a saved version field)', async (t) => {
  const env = setup(t, { versions: false });
  const a = env.registry.create('Host');
  assert.deepEqual(env.lobby.create(a, { mode: 'solo', difficulty: 'NORMAL' }), { ok: true });
  const room = env.lobby.getRoom(a.roomCode);
  assert.deepEqual(env.lobby.startMatch(room), { ok: true });
  assert.ok(room.match.sched.runUntil(() => room.match.phase === PHASE.PREP, { maxSteps: 20_000 }));
  const doc = snapshotServer({ ...env, matchDocs: new Map([[room.code, snapshotMatch(room.match)]]) });
  assert.equal(doc.rooms[0].version, DEFAULT_VERSION);
  const back = await restore(t, doc, { versions: false });
  assert.equal(back.stats.matches, 1);
  assert.equal(back.lobby.getRoom(room.code).version, DEFAULT_VERSION);
  // a legacy document without version / content.version restores exactly as before
  const legacy = JSON.parse(JSON.stringify(doc));
  delete legacy.rooms[0].version;
  delete legacy.rooms[0].content;
  const older = await restore(t, legacy, { versions: false });
  assert.equal(older.stats.matches, 1);
  assert.equal(older.lobby.getRoom(room.code).version, DEFAULT_VERSION);
  assert.equal(older.lobby.recoveryDocs.size, 0);
});
