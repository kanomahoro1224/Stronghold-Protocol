// The in-match developer console (fork, ui/console.js) grants through actions.console → g.console. The wholesale
// in-match UI take from upstream (788e3d1d) cut this action out of gameActions.js while console.js kept calling it,
// so every grant (发放干员 / 装备 / 盟约层数) threw "actions.console is not a function". Guard the whole wire:
// client action → protocol shape → server intent, so a future UI take cannot silently drop it again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('the console grant wire stays connected: action, protocol, server intent', () => {
  const ga = read('public/js/ui/gameActions.js');
  assert.match(ga, /console: \(kind, id, amount\) => act\('g\.console', kind === 'bond' \? \{ kind, id, amount \} : \{ kind, id \}\),/,
    'only bonds carry a layer amount; chess / item grants send kind + id');
  assert.match(read('public/js/ui/console.js'), /const ok = await actions\.console\(grantKind, id, amount\);/, 'the console UI calls the action');
  assert.match(read('shared/protocol.js'), /'g\.console': \{\n\s*kind: \(v\) => v === 'item' \|\| v === 'chess' \|\| v === 'bond',/, 'protocol accepts the three grant kinds');
  const intents = read('server/match/match/intents.js');
  assert.match(intents, /case 'g\.console': return this\.consoleGrant\(ps, msg\.kind, msg\.id, msg\.amount\);/);
  assert.match(intents, /consoleGrant\(ps, kind, id, amount\) \{/, 'the server handler exists');
});
