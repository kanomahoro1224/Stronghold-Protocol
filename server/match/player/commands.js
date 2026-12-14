import { makeCtx } from '../effectsMeta.js';
import { useCommand, pickCommandDraft } from '../bandCommands.js';

export class PlayerCommands {
  useCommand(effectId, target) {
    const ctx = makeCtx(this.m, this, { kind: 'band', key: 'band:command', bandId: this.bandId }, 'onCommand');
    return useCommand(this, effectId, target, ctx);
  }

  pickCommand(id, idx) { return pickCommandDraft(this, id, idx); }

  autoPickCommands({ lapseInvalid = false } = {}) {
    let guard = 0;
    while (this.commandDrafts?.length && guard++ < 16) { // loop-cap: 16 queued drafts (each pick shifts one)
      const draft = this.commandDrafts[0];
      const cards = draft?.cards;
      if (cards?.length && this.command && this.pickCommand(draft.id, this.m.rngMeta.int(cards.length)).ok) continue;
      if (!lapseInvalid) break;
      if (this.command && Array.isArray(cards) && cards.some((_, i) => this.pickCommand(draft.id, i).ok)) continue;
      this.commandDrafts.shift();
      this.dirty();
    }
  }
}
