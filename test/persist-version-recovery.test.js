// Official-version rooms (e.g. act3autochess@V3_1 规程·序列Ⅰ) must survive a restart and a code upgrade:
//   - roomDoc keeps version / modeId / soloUnlimited and snapshotServer keeps the version's data hashes
//     (contentData); restoreRooms rebuilds the Room on that version and its base content (a disabled version retains
//     the checkpoint with recoveryContentMissing);
//   - startMatchWith's cs gate refuses a changed data set or plugin set, but lets a checkpoint cross a code upgrade
//     when the version, the plugin-free content, the checkpoint's cs and every data file's sha256 are identical
//     (only app/sim moved);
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
import { getVersionData } from '../server/data.js';
import { DATA } from './match/harness.js';
import { FakeBattle } from './match/fakeBattle.js';
import { PHASE } from '../shared/constants.js';
import { DEFAULT_VERSION } from '../shared/versions.js';

const V = 'act3autochess@V3_1';
const H = (c) => c.repeat(64);
const DATA_A = Object.freeze({ 'chess.json': { file: 'chess.json', sha256: H('a'), bytes: 10 } });
const DATA_B = Object.freeze({ 'chess.json': { file: 'chess.json', sha256: H('b'), bytes: 10 } });
/** A version's base content as the server really hands it out: no data (that is dataHashesOf's job). */
const contentOf = (cs) => Object.freeze({ cs, vanilla: true, version: V, plugins: Object.freeze([]) });
const C1 = contentOf(H('1'));
const C2 = contentOf(H('2'));   // a code upgrade: same data bytes, new app/sim
const C3 = contentOf(H('3'));   // changed data: must stay refused

class TestMatch extends Match {
  constructor(opts) {
    super({ ...opts, scheduler: new VirtualScheduler({ instantCombat: true }),
      BattleClass: FakeBattle, botRehearsal: 0, clientCombat: false });
  }
}

function setup(t, { content = C1, hashes = DATA_A, enabled = true, versions = true } = {}) {
  const warnings = [];
  const log = { info() {}, debug() {}, error() {}, warn: (line) => warnings.push(line) };
  const registry = new SessionRegistry();
  const stub = versions ? {
    isEnabled: (id) => (id === DEFAULT_VERSION ? true : enabled && id === V),
    available: (id) => (id === V ? enabled : true),
    content: (id) => (id === V && enabled ? content : null),
    dataHashesOf: (id) => (id === V && enabled ? hashes : null),
    data: (id) => (id === V && enabled ? getVersionData(V) : null),
    offered: () => ['NORMAL'],
    modesOf: () => [],
    laddered: () => false,
  } : null;
  const lobby = new Lobby({ registry, MatchClass: TestMatch, getData: () => DATA, log, versions: stub });
  t.after(() => lobby.shutdown());
  return { registry, lobby, warnings, log };
}

/**
 * Drive a match to a checkpointable PREP. V3_1's solo (and its 选择自编) has no phase deadline, so the humans have to
 * answer every step themselves: 准备就绪, the strategy draft, and the 自编 slots.
 * @param {any} m @param {string[]} humans
 */
function toPrep(m, humans) {
  for (const pid of humans) assert.deepEqual(m.handle(pid, { t: 'g.infoReady' }), { ok: true });
  for (let i = 0; i < 12 && m.phase !== PHASE.PREP; i++) {
    const ok = m.sched.runUntil(() => (m.phase === PHASE.BAND_DRAFT && m.draftTurn()) || m.phase === PHASE.CUSTOM_CHECK || m.phase === PHASE.PREP, { maxSteps: 20_000 });
    if (!ok) break;
    if (m.phase === PHASE.BAND_DRAFT) {
      const pid = m.draftTurn();
      if (m.players.get(pid)?.isBot) m.sched.runUntil(() => m.phase !== PHASE.BAND_DRAFT || m.draftTurn() !== pid, { maxSteps: 20_000 });
      else assert.deepEqual(m.handle(pid, { t: 'g.band', bandId: m.gd.bandIds().find((b) => !m.bandTaken(b, pid)) }), { ok: true });
    } else if (m.phase === PHASE.CUSTOM_CHECK) {
      for (const pid of humans) if (m.players.get(pid)?.diyBring == null) assert.deepEqual(m.handle(pid, { t: 'g.diyBring', slots: [] }), { ok: true });
      m.sched.runUntil(() => m.phase !== PHASE.CUSTOM_CHECK, { maxSteps: 20_000 });
    }
  }
  assert.equal(m.phase, PHASE.PREP, 'the match reached a checkpointable PREP');
}

/** A running PREP match of the version (solo or coop), with the official mode id and 不限时 as the ladder rooms carry them. */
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
  // the laddered solo modes of V3_1: 规程等级5 (mode_single_normal does not exist there)
  room.modeId = mode === 'solo' ? 'mode_single_5' : 'mode_multi_normal';
  // the version's content gate: every human seat loads the room's content set before ready / start
  for (const s of humans) assert.deepEqual(env.lobby.contentReady(s, { cs: room.content.cs }), { ok: true });
  assert.deepEqual(env.lobby.startMatch(room), { ok: true });
  const m = room.match;
  toPrep(m, humans.map((s) => s.playerId));
  // 不限时 only after PREP: an untimed solo run has no phase deadline to advance on its own
  if (mode === 'solo') room.soloUnlimited = true;
  return { ...env, room, key: room.code };
}

const document = (env) => snapshotServer({ ...env, matchDocs: new Map([[env.key, snapshotMatch(env.room.match)]]) });

async function restore(t, doc, opts) {
  const env = setup(t, opts);
  const stats = restoreServer({ doc, ...env });
  if (stats.ready) await stats.ready;
  return { ...env, stats };
}

const retained = (back) => back.warnings.some((w) => /checkpoint retained for a later recovery attempt \(CONTENT_NOT_READY\)/.test(w));

for (const mode of ['solo', 'coop']) {
  test(`a ${mode} V3_1 PREP checkpoint restores on the same version, keeping version / modeId${mode === 'solo' ? ' / soloUnlimited' : ''}`, async (t) => {
    const env = running(t, setup(t), mode);
    const doc = document(env);
    assert.equal(doc.rooms[0].version, V, 'roomDoc carries the version');
    assert.equal(doc.rooms[0].modeId, env.room.modeId);
    assert.deepEqual(doc.rooms[0].contentData, DATA_A, 'the version data hashes ride along');
    const back = await restore(t, doc, {});
    assert.equal(back.stats.matches, 1, 'the match runs again');
    const room = back.lobby.getRoom(env.key);
    assert.equal(room.version, V, 'not fallen back to the default version');
    assert.equal(room.modeId, env.room.modeId);
    if (mode === 'solo') assert.equal(room.soloUnlimited, true);
    assert.equal(room.content.cs, C1.cs, 'the version base content, not vanilla');
    assert.equal(back.lobby.recoveryDocs.size, 0);
    assert.ok(room.match, 'a live match again');
    assert.equal(room.match.phase, PHASE.PREP);
  });
}

test('a checkpoint crosses a code upgrade when only app/sim moved (data sha256 identical), with a warning', async (t) => {
  const env = running(t, setup(t), 'solo');
  const back = await restore(t, document(env), { content: C2 });
  assert.equal(back.stats.matches, 1);
  assert.ok(back.warnings.some((w) => /restoring act3autochess@V3_1 checkpoint across a code upgrade/.test(w)), back.warnings.join('\n'));
  assert.equal(back.lobby.recoveryDocs.size, 0);
});

test('changed data sha256 still retains the checkpoint, and the log names the refusal', async (t) => {
  const env = running(t, setup(t), 'solo');
  const back = await restore(t, document(env), { content: C3, hashes: DATA_B });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  assert.equal(back.lobby.getRoom(env.key).recoveryContentMissing, undefined);
  assert.ok(back.warnings.some((w) => /checkpoint cs 11111111 != content cs 33333333/.test(w)), back.warnings.join('\n'));
  assert.ok(retained(back), back.warnings.join('\n'));
});

test('a saved plugin set the restored room does not have still retains the checkpoint', async (t) => {
  const env = running(t, setup(t), 'solo');
  const doc = document(env);
  doc.rooms[0].content = { ...doc.rooms[0].content, plugins: [{ id: 'p1', auto: false }] };
  const back = await restore(t, doc, { content: C2 });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  assert.ok(retained(back), back.warnings.join('\n'));
});

test('a document written before the data hashes were kept never crosses a code upgrade', async (t) => {
  const env = running(t, setup(t), 'solo');
  const doc = document(env);
  delete doc.rooms[0].contentData;
  const back = await restore(t, doc, { content: C2 });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  assert.ok(back.warnings.some((w) => /checkpoint cs 11111111 != content cs 22222222/.test(w)), back.warnings.join('\n'));
  assert.ok(retained(back), back.warnings.join('\n'));
});

test('a checkpoint whose cs is not the saved content cs still retains the checkpoint', async (t) => {
  const env = running(t, setup(t), 'solo');
  const doc = document(env);
  doc.rooms[0].content = { ...doc.rooms[0].content, cs: H('9') };
  const back = await restore(t, doc, { content: C2 });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  assert.ok(retained(back), back.warnings.join('\n'));
});

test('a version disabled on the new server retains the checkpoint with recoveryContentMissing', async (t) => {
  const env = running(t, setup(t), 'solo');
  const back = await restore(t, document(env), { enabled: false });
  assert.equal(back.stats.matches, 0);
  assert.equal(back.lobby.recoveryDocs.size, 1);
  const room = back.lobby.getRoom(env.key);
  assert.equal(room.recoveryContentMissing, true);
  assert.equal(room.version, DEFAULT_VERSION, 'the room itself falls back, the checkpoint waits');
  assert.ok(back.warnings.some((w) => /saved version act3autochess@V3_1 is unavailable/.test(w)), back.warnings.join('\n'));
  assert.ok(retained(back), back.warnings.join('\n'));
});

test('default-version rooms keep their old restore behaviour (with and without a saved version field)', async (t) => {
  const env = setup(t, { versions: false });
  const a = env.registry.create('Host');
  assert.deepEqual(env.lobby.create(a, { mode: 'solo', difficulty: 'NORMAL' }), { ok: true });
  const room = env.lobby.getRoom(a.roomCode);
  assert.deepEqual(env.lobby.startMatch(room), { ok: true });
  toPrep(room.match, [a.playerId]);
  const doc = snapshotServer({ ...env, matchDocs: new Map([[room.code, snapshotMatch(room.match)]]) });
  assert.equal(doc.rooms[0].version, DEFAULT_VERSION);
  assert.equal(doc.rooms[0].contentData, undefined, 'the default version stores no data hashes');
  const back = await restore(t, doc, { versions: false });
  assert.equal(back.stats.matches, 1);
  assert.equal(back.lobby.getRoom(room.code).version, DEFAULT_VERSION);
  assert.equal(back.lobby.getRoom(room.code).recoveryContentMissing, undefined);
  // a legacy document without version / content.version restores exactly as before
  const legacy = JSON.parse(JSON.stringify(doc));
  delete legacy.rooms[0].version;
  delete legacy.rooms[0].content;
  const older = await restore(t, legacy, { versions: false });
  assert.equal(older.stats.matches, 1);
  assert.equal(older.lobby.getRoom(room.code).version, DEFAULT_VERSION);
  assert.equal(older.lobby.recoveryDocs.size, 0);
});
