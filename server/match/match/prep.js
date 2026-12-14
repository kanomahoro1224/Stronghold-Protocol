// server/match/match/prep.js — Match methods: the PREP phase — its start (deferred item merges, onPrepStart), the AI
// seats' sliced preps (scheduleBotPrep: economy + layout, rehearsal, Ready), Ready and the deadline, and its end
// (onPrepEnd, PlayerState.endPrep, then COMBAT or the Final Assault / Hidden Core).
// Installed on Match.prototype by server/match/Match.js (a method container: never instantiated; `this` is the match).

import { PHASE } from '../../../shared/constants.js';
import { BotPrepTurn, prepNow } from '../botPrepTurn.js';
import { beginCommandPrep } from '../bandCommands.js';
import { beginPractice } from './practice.js';

/**
 * §37.72 [ASSUMED] Wall-clock ms the built-in bot's prep may still need once an external plan seat's decision ends (its
 * plan arrives or its budget runs out): server/match/externalAI.js keeps this much of a timed prep out of the plan's
 * budget (planReserveMs, never more than half of what is left). Measured in the round-62 coop4 终极 botbench (480
 * matches, about 9 busy threads; handoff/round65 diag coop-timing §4): 1.5 × the p99 of the four seats' summed prep wall
 * time — four plans can land together and then share one event loop — is at most 3.9 s in R1–R5, 8.0 s in R6–R8, 10.7 s
 * in R9–R13, 35.4 s at the Final Assault prep and 23.7 s at the Hidden Core prep. `rounds` lists [last round, ms] (a
 * later normal round takes the last entry), `boss` / `hidden` are gd.bossRound / gd.hiddenRound, `choice` a band, 机变
 * or offer decision (a weighted draw or the window's default, far below a millisecond; the second keeps the pick ahead
 * of the turn timer). Revisit when the prep gets heavier (§37.47 doubled the rehearsal candidates).
 */
export const BOT_PREP_RESERVE_MS = Object.freeze({
  rounds: Object.freeze([Object.freeze([5, 5000]), Object.freeze([8, 9000]), Object.freeze([13, 12000])]),
  boss: 36000,
  hidden: 24000,
  choice: 1000,
});

export class MatchPrep {
  enterPrep() {
    this.phase = PHASE.PREP;
    this._prepStartedAt = prepNow(this);
    this.sp = null;
    const alive = this.alivePlayers();
    for (const ps of alive) {
      ps.ready = false;
      beginCommandPrep(ps);
      // Items gained as the previous prep ended waited unmerged (acquireItem deferMerge), including a fusion
      // component. Merge them now, before this prep's onPrepStart grants and before the player acts — not in
      // endPrep, which runs in the same prep that granted them and would take an equipped copy off for the fight
      // about to start. releaseDeferred is this call only: a scroll's equipDirect must still see the mark.
      ps.checkItemMerges({ releaseDeferred: true });
      ps.recompute();
      try {
        this.dispatch(ps, 'onPrepStart', { round: this.round });
      } finally {
        delete ps.tempLayers;
      }
      ps.recompute();
    }
    // solo / single-human matches: untimed (soloUntimed); co-op: the round's prepTime
    const secs = this.soloUntimed ? null : this.gd.prepTime(this.round);
    this.setDeadline(secs, () => this.prepDeadline());
    let i = 0;
    for (const ps of alive) if (ps.botControlled) this.scheduleBotPrep(ps, i++, this._prepStartedAt);
    this.markPublic();
    this.maybeEndPrep();
  }

  scheduleBotPrep(ps, i = 0, started) {
    if (!ps.botControlled || ps.ready) return;
    if (ps._botPrep?.active()) {
      // Repeated kicks share one turn. A shortened phase must refresh the adapter's deadline without renewing
      // the seat's 30 s budget, including when an untimed prep becomes timed.
      if (!(this.deadline > 0 && this.deadline < ps._botPrep.phaseDeadline)) return;
      started = ps._botPrep.started;
    }
    ps._botPrep?.cancel();
    ps._botPrep = new BotPrepTurn(this, ps, started);
    ps._botPrep.start(i);
  }

  onReadyChanged(ps) {
    if (ps.ready) ps._botPrep?.onReady();
    this.markPublic();
    this.maybeEndPrep();
  }

  maybeEndPrep() {
    if (this.phase !== PHASE.PREP || this._prepEndQueued) return;
    const allReady = () => { const alive = this.alivePlayers(); return alive.length > 0 && alive.every((p) => p.ready); };
    if (!allReady()) return;
    const round = this.round;
    this._prepEndQueued = true;
    // the prep deadline stays armed until the phase really ends: a player may un-ready before this runs
    this.later(0, () => {
      this._prepEndQueued = false;
      if (this.phase === PHASE.PREP && this.round === round && allReady()) this.endPrep();
    });
  }

  prepDeadline() {
    if (this.phase !== PHASE.PREP) return;
    for (const ps of this.alivePlayers()) {
      if (ps.ready) continue;
      if (ps._botPrep?.active()) {
        ps._botPrep.reasons.push('phase-deadline');
        ps._botPrep.ready();
      } else {
        ps.autoPickCommands();
        this.autoPickPersonalChoice(ps, 'random');
        ps.resolveTemp();
        ps.ready = true;
        ps.dirty();
      }
    }
    this.endPrep();
  }

  endPrep() {
    if (this.phase !== PHASE.PREP) return;
    for (const ps of this.order) ps._botPrep?.cancel();
    // rehearsals still waiting for a host's answer die with the prep: their bots place the default layout, a late answer
    // is ignored (Match._takeOverRehearsal / MatchRehearsal) and nothing of them runs after the phase ended
    this._cancelRehearsal();
    this.setDeadline(0);
    const alive = this.alivePlayers();
    // The temp pieces due at this prep go before the <休整期结束时> effects however the prep ends (§37.356): the
    // deadline already resolved every seat that was not ready, and a 规程 seat that readied with overflow after the
    // cleanup confirmation must not carry them into a prep-end merge, a carried item's prep-end grant or a hand-count
    // gate. What arrives during the effects is due at the next prep (_tempDueNow) and stays.
    for (const ps of alive) ps.resolveTemp();
    for (const ps of alive) this.dispatch(ps, 'onPrepEnd', { round: this.round });
    for (const ps of alive) ps.endPrep();
    if (this.test) beginPractice(this);
    const r = this.round;
    if (r === this.gd.bossRound) {
      this.hiddenLayerSum = alive.reduce((s, p) => s + p.activatedLayers(), 0);
      this.startFinalAssault(false);
    } else if (r === this.gd.hiddenRound) {
      this.startFinalAssault(true);
    } else {
      this.startCombat();
    }
  }
}
