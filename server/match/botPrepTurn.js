// One seat's scheduled PREP. All continuations share its clock, including work that leaves the match thread.
import { PHASE } from '../../shared/constants.js';
import { DELAYS } from './match/common.js';
import { testSlice } from './testTrace.js';

export const BOT_PREP_MS = 30_000;
// Leave time inside the seat's budget to place the winner, resolve overflow and pass the real Ready gate.
const CLEANUP_MS = 500;

// Journals and virtual matches must see their scheduler's clock. Live budgets use monotonic elapsed time.
export const prepNow = m => m.sched.virtual || m.test ? m.sched.now() : performance.now();

export class BotPrepTurn {
  constructor(m, ps, started) {
    this.m = m;
    this.ps = ps;
    this.round = m.round;
    this.token = ++ps._botPrepToken;
    const manualSeats = m.externalAI?.config.seats;
    this.manual = !!m.externalAI?.config.manualWait
      && (!Array.isArray(manualSeats) || manualSeats.includes(ps.seat));
    // Autoplay may control a human-owned seat. The 30 s ceiling is for AI seats only;
    // manual external seats keep their explicit human wait behavior too.
    this.budgeted = !!ps.isBot && !this.manual;
    this.started = started ?? this.now();
    this.prepStartedAt = m._prepStartedAt ?? this.started;
    this.phaseDeadline = m.deadline || Infinity;
    this.control = testSlice(m);
    this.candidates = 0;
    this.queueMs = 0;
    this.simMs = 0;
    this.reasons = [];
    this.ending = false;
  }

  now() { return prepNow(this.m); }

  active() {
    const { m, ps } = this;
    return !m.disposed && !m.ended && m.phase === PHASE.PREP && m.round === this.round && ps.alive
      && !ps.ready && ps.botControlled && ps._botPrep === this && ps._botPrepToken === this.token;
  }

  remaining() { return this.budgeted ? BOT_PREP_MS - (this.now() - this.started) : Infinity; }

  cancel() {
    const { m, ps } = this;
    m.cancel(this.timer);
    m.cancel(this.work);
    this.stopRemote();
    if (ps._botPrep === this) ps._botPrep = null;
    this.job = null;
  }

  onReady() {
    this.cancel();
    const now = this.now();
    this.m.logBotPrep('info', `[match ${this.m.roomCode}] bot prep round=${this.round} seat=${this.ps.seat} ready=true`
      + ` candidates=${this.candidates} queueMs=${Math.round(this.queueMs)} simMs=${Math.round(this.simMs)}`
      + ` hostWaitMs=${Math.round(this.hostWaitMs || 0)} reason=${this.reasons.join(',') || 'completed'} totalMs=${Math.round(now - this.started)}`
      + ` prepToReadyMs=${Math.round(now - this.prepStartedAt)}`);
  }

  start(i) {
    if (this.budgeted) this.timer = this.m.later(Math.max(0, this.remaining() - CLEANUP_MS), () => this.cutoff());
    this.work = this.m.later(this.m.scaled(DELAYS.BOT_ACTION + i * DELAYS.BOT_STAGGER), () => {
      if (!this.canPlan()) return;
      const { m, ps } = this;
      const manual = this.manual;
      const deadline = Math.min(m.deadline || Infinity, m.sched.now() + this.remaining() - CLEANUP_MS);
      if (m.botFor(ps).decide?.(m, ps, { kind: 'prep', valid: () => this.active() && !this.ending,
        ...(manual ? {} : { deadline }), complete: () => ps.ready, fallback: () => {
          if (!this.active() || this.ending) return;
          // The manual adapter is a human playing through files; its wait remains outside the AI budget.
          this.work = m.later(0, () => this.begin());
        } })) {
        return;
      }
      this.begin();
    });
  }

  canPlan() {
    if (!this.active() || this.ending) return false;
    if (!this.budgeted || this.remaining() > CLEANUP_MS) return true;
    this.cutoff();
    return false;
  }

  cutoff() {
    if (!this.active()) return;
    this.m.cancel(this.timer);
    this.reasons.push('seat-budget');
    this.timer = this.m.later(Math.max(0, this.remaining()), () => this.ready());
    if (!this.ending) {
      this.m.cancel(this.work);
      this.stopRemote();
      if (this.job) this.job.done = true; // best is updated only after a candidate is scored
      this.end();
    }
  }

  ready() {
    if (!this.active()) return;
    this.ps.resolveTemp();
    this.ps.finishBotReady();
  }

  begin() {
    if (!this.canPlan()) return;
    const { m, ps } = this;
    this.drive(() => m.botFor(ps).prepBegin(m, ps, { delegate: m.botRehearsalDelegate, pooled: !!m.simPool }),
      job => this.rehearse(job));
  }

  end() {
    if (!this.active() || this.ending) return;
    this.ending = true;
    this.drive(() => this.m.botFor(this.ps).prepEnd(this.m, this.ps, this.job), () => this.ready());
  }

  drive(makeIterator, then) {
    const ending = this.ending;
    let gen;
    const slice = () => {
      if (!this.active() || this.ending !== ending) return;
      const start = performance.now();
      let r;
      try {
        gen ??= makeIterator();
        do {
          // Cleanup runs for both AI teammates and human autoplay. canPlan() deliberately rejects an ending turn.
          if (ending) {
            if (this.budgeted && this.remaining() <= 0) { this.ready(); return; }
          } else if (!this.canPlan()) return;
          r = gen.next();
          if (typeof r?.done !== 'boolean') throw new TypeError('Bot prep hooks must return a synchronous iterator');
          this.control?.note(1);
          // loop-cap: generator, slice and seat deadline
        } while (!r.done && !(this.control ? this.control.wall(performance.now() - start, this.m.botSliceMs)
          : performance.now() - start >= this.m.botSliceMs));
      } catch (err) {
        this.m.reportError(`bot ${this.ps.playerId}`, err);
        then(null);
        return;
      }
      if (r.done) then(r.value);
      else if (this.active()) this.work = this.m.laterWork(slice);
    };
    slice();
  }

  // The host or pool may answer while prepBegin is still placing the default layout.
  remote(job, kind) {
    this.job = job;
    this.candidates = job.inputs.length;
    this.remoteKind = kind;
    this.queuedAt = this.now();
  }

  progress(job, { bestIndex } = {}) {
    if (job !== this.job || this.queuedAt == null || !this.active()) return;
    this.runningAt ??= this.now();
    if (Number.isInteger(bestIndex) && bestIndex >= 0 && bestIndex < this.candidates) {
      job.best = job.plans[bestIndex];
      job.hasRemotePick = true;
    }
  }

  settled(reason) {
    if (this.queuedAt != null) {
      const now = this.now();
      if (this.remoteKind === 'host' && this.runningAt == null) {
        // Older hosts only send the final choice. Their queue and compute cannot be separated.
        this.hostWaitMs = (this.hostWaitMs || 0) + now - this.queuedAt;
      } else {
        this.queueMs += (this.runningAt ?? now) - this.queuedAt;
        if (this.runningAt != null) this.simMs += now - this.runningAt;
      }
      this.queuedAt = this.runningAt = null;
    }
    if (reason) this.reasons.push(reason);
  }

  stopRemote() {
    this.settled();
    this.worker?.cancel();
    this.worker = null;
    this.m.cancelSeatRehearsal(this.ps.playerId);
  }

  rehearse(job) {
    this.job = job;
    if (!this.canPlan()) return;
    if (!job) { this.end(); return; }
    this.candidates = job.inputs?.length ?? job.plans.length;
    if (job.done) { this.finish(); return; }
    if (job.pending) {
      job.onSettled = () => {
        if (!this.canPlan()) return;
        if (job.done) this.finish();
        else this.runLocal();
      };
    } else if (this.m.workerPool && job.workerPayload) {
      this.remote(job, 'worker');
      this.worker = this.m._submitWorker('rehearsal', { ...job.workerPayload, progress: true }, {
        valid: () => this.active() && !this.ending,
        progress: p => this.progress(job, p),
        complete: ({ bestIndex }) => {
          this.worker = null;
          if (Number.isInteger(bestIndex) && bestIndex >= 0 && bestIndex < this.candidates) {
            job.best = job.plans[bestIndex];
          }
          this.settled();
          if (!this.canPlan()) return;
          job.done = true;
          this.finish();
        },
        failed: err => {
          this.worker = null;
          this.settled(err.code || 'worker-failed');
          if (!this.canPlan()) return;
          if (err.code === 'TASK_TIMEOUT' || job.hasRemotePick) { job.done = true; this.finish(); }
          else this.runLocal();
        },
        fallback: 'settling bot rehearsal within seat budget',
      });
    } else this.runLocal();
  }

  finish() {
    if (Number.isFinite(this.m.botSliceMs)) this.work = this.m.laterWork(() => this.end());
    else this.end();
  }

  runLocal() {
    this.remoteKind = 'local';
    this.queuedAt = this.now();
    const slice = () => {
      this.runningAt = this.now();
      if (!this.canPlan()) return;
      let done = true;
      try { done = this.job.run(Math.min(Number.isFinite(this.m.botSliceMs) ? this.m.botSliceMs : Infinity,
        this.remaining() - CLEANUP_MS), this.control); }
      catch (err) { this.m.reportError(`bot ${this.ps.playerId} rehearsal`, err); }
      this.settled();
      if (!this.canPlan()) return;
      if (done) this.finish();
      else {
        this.queuedAt = this.now();
        this.work = this.m.laterWork(slice);
      }
    };
    if (Number.isFinite(this.m.botSliceMs)) this.work = this.m.laterWork(slice);
    else slice();
  }
}
