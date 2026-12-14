// Seat-local deadlines under a virtual clock. Keep the human at PREP to observe work that arrives late.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeMatch } from './harness.js';

function opening(t, options = {}) {
  const lines = [];
  const h = makeMatch({ bots: 3, seed: 6, botRehearsal: 3, log: { info: line => lines.push(line) }, ...options });
  t.after(() => h.m.dispose());
  h.start();
  assert.ok(h.drive(() => h.m.phase === 'PREP', { ready: false }));
  assert.equal(h.m.deadline, 0);
  return { h, lines, bots: h.m.order.filter(ps => ps.isBot) };
}

test('an empty command draft cannot keep an AI at PREP; a human can still wait fifteen minutes', t => {
  const { h, bots } = opening(t, { fake: true, botRehearsal: 0 });
  const human = h.ps('p_0');
  for (const ps of [bots[0], human]) ps.commandDrafts.push({ id: 'empty', cards: [] });
  h.sched.advance(30_000);
  assert.ok(bots.every(ps => ps.ready));
  assert.deepEqual(bots[0].commandDrafts, []);
  assert.ok(h.logs.warn.some(line => line.includes('round=1 seat=1 error=BAD_TARGET drafts=1 personal=0 temp=0')));
  h.sched.advance(15 * 60_000);
  assert.equal(h.m.phase, 'PREP');
  assert.equal(human.ready, false);
  assert.equal(human.commandDrafts.length, 1);
  human.commandDrafts.shift();
  assert.ok(human.setReady(true).ok);
  assert.ok(h.run(() => h.m.phase !== 'PREP'));
  assert.deepEqual(h.logs.error, []);
});

test('planning, a repeated schedule and a slow cleanup share the same 30 seconds', t => {
  let steps = 0, cleanup = 0;
  const strategy = { id: 'slow', *prepBegin() {
    for (let i = 0; i < 500; i++) { steps++; yield; }
  }, *prepEnd() {
    cleanup++;
    for (let i = 0; i < 500; i++) yield;
  } };
  const { h, bots, lines } = opening(t, { bots: 1, botSliceMs: 1e-9, botStrategy: strategy });
  h.sched.setWork = fn => h.sched.setTimeout(fn, 1000);
  h.sched.advance(20_000);
  h.m.scheduleBotPrep(bots[0]);
  h.sched.advance(9999);
  assert.ok(steps > 10 && steps < 35);
  assert.equal(cleanup, 1);
  assert.equal(bots[0].ready, false);
  h.sched.advance(1);
  assert.equal(bots[0].ready, true);
  assert.ok(lines.some(line => line.includes('reason=seat-budget totalMs=30000 prepToReadyMs=30000')));
  assert.deepEqual(h.logs.error, []);
});

test('autoplay on a human-owned seat does not add the AI preparation limit', t => {
  let finish = false, cleanup = 0;
  const strategy = { id: 'slow-human', *prepBegin() {
    while (!finish) yield; // loop-cap: the test releases the planner after observing the 30 s boundary
  }, *prepEnd() { cleanup++; yield; } };
  const { h } = opening(t, { bots: 0, fake: true, botSliceMs: 1e-9, botStrategy: strategy });
  h.sched.setWork = fn => h.sched.setTimeout(fn, 1000);
  const human = h.ps('p_0');
  human.autoplay = true;
  h.m.scheduleBotPrep(human);
  h.sched.advance(30_000);
  assert.equal(human.ready, false);
  assert.equal(h.m.phase, 'PREP');
  finish = true;
  assert.ok(h.run(() => human.ready), 'autoplay finishes and confirms Ready when its planner completes');
  assert.equal(cleanup, 1, 'the unbudgeted human seat runs its cleanup generator');
  assert.ok(h.run(() => h.m.phase !== 'PREP'));
});

for (const mode of ['solo', 'coop']) {
  test(`${mode} autoplay finishes its normal prep and enters battle without a phase deadline`, t => {
    const h = makeMatch({ mode, bots: mode === 'coop' ? 1 : 0, seed: 1, fake: true });
    t.after(() => h.m.dispose());
    h.autoHumans().start();
    assert.ok(h.run(() => h.m.phase === 'PREP'));
    assert.equal(h.m.deadline, 0);
    assert.ok(h.run(() => h.m.phase === 'COMBAT'), 'all seats readied and started combat');
    assert.ok(h.ps('p_0').board.size > 0, 'normal autoplay still deploys its layout');
    assert.deepEqual(h.logs.error, []);
  });
}

test('a host takeover runs local slices with the remaining seat time and keeps the best finished layout', t => {
  const { h, bots, lines } = opening(t, { hostId: 'p_0', botRehearsalDelegate: true, botRehearsalDelegateMs: 27_000 });
  let job;
  assert.ok(h.run(() => {
    job = [...h.m._rehearsalTasks.values()][0]?.job;
    return !!job;
  }));
  const bot = bots.find(ps => ps._botPrep?.job === job);
  assert.ok(bot);
  const budgets = [];
  job.run = remaining => { budgets.push(remaining); job.best = job.plans[1]; return false; };
  // Observe what the real prepEnd receives; give each subsequent local slice one second of queue time.
  const normal = h.m.bot;
  let applied;
  h.m.bot = { ...normal, *prepEnd(m, ps, picked) {
    if (ps === bot) applied = picked?.done && picked.best;
    yield* normal.prepEnd(m, ps, picked);
  } };
  h.sched.setWork = fn => h.sched.setTimeout(fn, 1000);
  h.sched.advance(30_000);
  assert.ok(budgets.length >= 1 && budgets.every(ms => ms > 0 && ms < 3000));
  assert.equal(applied, job.plans[1]);
  assert.equal(bot.ready, true);
  assert.equal(h.ps('p_0').ready, false);
  assert.ok(lines.some(line => line.includes(`seat=${bot.seat} ready=true`) && line.includes('reason=timeout,seat-budget')));
});

for (const outcome of ['queued', 'partial', 'TASK_TIMEOUT']) {
  test(`pool ${outcome} preserves the expected board and never starts a second simulation`, t => {
    const pending = [];
    let builds = 0;
    const { h, bots, lines } = opening(t, { simPool: { submit(type, payload, { onProgress }) {
      const task = { payload, onProgress, cancels: 0 };
      pending.push(task);
      return { promise: { then(ok, fail) { Object.assign(task, { ok, fail }); } }, cancel() { task.cancels++; } };
    } } });
    const local = h.m.newBattle.bind(h.m);
    h.m.newBattle = (opts, ...args) => {
      if (opts.fieldId?.startsWith('r:')) builds++;
      return local(opts, ...args);
    };
    const start = h.sched.now();
    h.sched.advance(5000);
    assert.ok(pending.length);
    const jobs = [...h.m._rehearsalTasks.values()];
    const boards = bots.map(ps => JSON.stringify([...ps.board]));
    const selected = new Map();
    const normal = h.m.bot;
    h.m.bot = { ...normal, *prepEnd(m, ps, job) {
      selected.set(ps.playerId, job?.best);
      yield* normal.prepEnd(m, ps, job);
    } };
    if (outcome !== 'queued') {
      for (const task of pending) task.onProgress({});
      h.sched.advance(10_000);
      for (const task of pending) task.onProgress({ bestIndex: 1 });
    }
    if (outcome === 'TASK_TIMEOUT') {
      for (const task of pending) task.fail(Object.assign(new Error('timeout'), { code: outcome }));
    }
    h.sched.advance(30_000 - (h.sched.now() - start));
    assert.ok(bots.every(ps => ps.ready));
    assert.equal(h.ps('p_0').ready, false);
    assert.equal(builds, 0);
    assert.equal(h.m._rehearsalTasks.size, 0);
    for (const { job, playerId } of jobs) {
      assert.equal(selected.get(playerId), job.plans[outcome === 'queued' ? 0 : 1]);
      if (outcome === 'queued') {
        const bot = h.ps(playerId);
        assert.equal(JSON.stringify([...bot.board]), boards[bots.indexOf(bot)]);
      }
      const summary = lines.find(line => line.includes(`seat=${h.ps(playerId).seat} ready=true`));
      assert.match(summary, /candidates=[2-9]\d* queueMs=[1-9]\d* simMs=\d+/);
      if (outcome === 'TASK_TIMEOUT') assert.match(summary, /simMs=10000 .*reason=TASK_TIMEOUT totalMs=15000/);
    }
    const settled = bots.map(ps => JSON.stringify([...ps.board]));
    for (const task of pending) {
      assert.equal(task.cancels, outcome === 'TASK_TIMEOUT' ? 0 : 1);
      task.ok({ bestIndex: 0 });
    }
    assert.deepEqual(bots.map(ps => JSON.stringify([...ps.board])), settled);
    assert.deepEqual(h.logs.error, []);
  });
}
