// 干员调配's dialogs must stay reachable while the overlay is open (the 导入/导出 buttons "did nothing"):
//   - .lo sits at --z-modal + 4 (sweep.js's 前往干员调配 must cover the report). The dialogs the loadout itself opens carry
//     .lo-dialog on the .modal element (Modal / confirmDialog veilClass) at --z-modal + 6; every other modal keeps
//     --z-modal and stays below .lo — the S.W.E.E.P. report (.sw-veil) above all. No :has() anywhere in the stylesheet
//     (Firefox ESR 115 / Safari < 15.4 ignore it; test/client-static.test.js guards that).
//   - useModalFocus's topmost yields only to a .guide/.lo whose computed z-index outranks this modal, so the lifted
//     dialogs keep Esc / Tab / focus, while the report under .lo still yields to the overlay.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('loadout.css lifts only the loadout\'s own dialogs, and never with :has()', () => {
  const lo = read('public/css/screens/loadout.css').replace(/\/\*[\s\S]*?\*\//g, ''); // comments may name the banned syntax
  const base = Number(read('public/css/theme.css').match(/--z-modal:\s*(\d+)/)[1]);
  assert.doesNotMatch(lo, /:has\(/, ':has() is ignored by Firefox ESR 115 / Safari < 15.4');
  // the overlay keeps its place above the screens and above the report's own modal
  assert.match(lo, /\.lo \{[^}]*z-index: calc\(var\(--z-modal\) \+ 4\);/, '.lo stays at --z-modal + 4 (sweep.js relies on it)');
  const lift = lo.indexOf('.modal.lo-dialog {');
  assert.ok(lift > lo.indexOf('.lo-io__file { display: none; }'), 'the lift rides with the 导入/导出 rules');
  assert.match(lo, /\.modal\.lo-dialog \{ z-index: calc\(var\(--z-modal\) \+ 6\); \}/);
  assert.ok(base + 6 > base + 4, 'the loadout dialog outranks the overlay');
  // nothing else is lifted: no host-wide or blanket .modal rule here, the shared modal and the report keep --z-modal
  assert.doesNotMatch(lo, /(^|\n)[^{}\n]*\.app-root[^{}\n]*\.modal\s*\{/, 'no host-wide lift of every sibling modal');
  assert.doesNotMatch(lo, /(^|\n)\.modal\s*\{/, 'no blanket .modal rule');
  assert.match(read('public/css/components.css'), /\.modal \{[^}]*z-index: var\(--z-modal\);/, 'the shared modal keeps --z-modal (below .lo)');
  assert.doesNotMatch(read('public/css/screens/sweep.css'), /\.sw-veil[^}]*z-index/, 'the report veil adds no z-index of its own');
});

test('every dialog the loadout opens carries lo-dialog on the .modal element itself', () => {
  const lj = read('public/js/screens/loadout.js');
  assert.match(lj, /<\$\{Modal\} open=\$\{true\} onClose=\$\{onClose\} title=\$\{t\('卡片视图说明'\)\} micro="CARD VIEW" veilClass="lo-dialog"/, '卡片视图说明');
  assert.match(lj, /<\$\{Modal\} open=\$\{true\} onClose=\$\{\(\) => setIo\(null\)\} utility=\$\{true\} veilClass="lo-dialog"/, '导入/导出');
  for (const title of ['全部清空', '全部持有', '全部恢复默认']) {
    assert.match(lj, new RegExp(`confirmDialog\\(\\{[^\\n]*t\\('${title}'\\)[^\\n]*veilClass: 'lo-dialog'`), title);
  }
  assert.match(read('public/js/screens/diyDeck.js'), /confirmDialog\(\{[^\n]*t\('保存修改？'\)[^\n]*veilClass: 'lo-dialog'/, '自选「保存修改？」');
  // veilClass lands on the .modal root (not the box), and DialogHost forwards it through its keydown wrapper
  const cj = read('public/js/ui/components.js');
  assert.match(cj, /cx\('modal', utility && 'modal--utility', veilClass\)/);
  assert.match(cj, /utility = false, veilClass \} = d\.opts;/);
  assert.match(cj, /utility=\$\{utility\} veilClass=\$\{veilClass\}/);
});

test('useModalFocus yields only to an overlay that really outranks the modal', () => {
  const js = read('public/js/ui/components.js');
  assert.doesNotMatch(js, /!document\.querySelector\('\.guide, \.lo'\)/, 'no unconditional yield to any .guide/.lo on screen');
  assert.match(js, /const zOf = \(el\) => parseInt\(getComputedStyle\(el\)\.zIndex, 10\) \|\| 0;/);
  assert.match(js, /const mine = zOf\(box\.closest\('\.modal'\) \|\| box\);/);
  assert.match(js, /return \[\.\.\.document\.querySelectorAll\('\.guide, \.lo'\)\]\.some\(\(o\) => zOf\(o\) > mine\);/);
  assert.match(js, /const topmost = \(\) => modalStack\[modalStack\.length - 1\] === token && !overlayAbove\(\);/);
});
