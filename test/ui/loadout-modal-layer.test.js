// 干员调配's dialogs must stay reachable while the overlay is open (the 导入/导出 buttons "did nothing"):
//   - .lo sits at --z-modal + 4 (sweep.js's 前往干员调配 must cover the report), the shared Modal/confirmDialog at
//     --z-modal, so loadout.css lifts the dialogs above .lo while a .lo is a direct child of .app-root: one rule for the
//     siblings of .lo (导入/导出, 卡片视图说明) and one for DialogHost's keydown wrapper div, which carries the shared
//     confirmDialog (全部恢复默认/清空/持有, 自选「保存修改？」) one level below .app-root.
//   - useModalFocus's topmost no longer yields to any .guide/.lo on screen: only one whose computed z-index actually
//     outranks this modal takes Esc / Tab / focus, so the lifted dialogs keep their keyboard ownership.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('loadout.css lifts the shared dialogs above .lo without giving up its +4', () => {
  const lo = read('public/css/screens/loadout.css');
  const base = Number(read('public/css/theme.css').match(/--z-modal:\s*(\d+)/)[1]);
  // the overlay keeps its place above the screens and the report's own modal
  assert.match(lo, /\.lo \{[^}]*z-index: calc\(var\(--z-modal\) \+ 4\);/, '.lo stays at --z-modal + 4 (sweep.js relies on it)');
  const lift = lo.indexOf('.app-root:has(> .lo) > .modal {');
  assert.ok(lift > lo.indexOf('.lo-io__file { display: none; }'), 'the lift rides with the 导入/导出 rules');
  assert.match(lo, /\.app-root:has\(> \.lo\) > \.modal \{ z-index: calc\(var\(--z-modal\) \+ 6\); \}/);
  assert.ok(base + 6 > base + 4, 'the lifted modal outranks the overlay');
  // DialogHost wraps its Modal in a keydown div, mounted straight under .app-root by UiHosts: the second rule covers it
  assert.match(read('public/js/ui/components.js'), /return html`<div onKeyDown=\$\{onKey\}>/, 'confirmDialog is one level below .app-root');
  assert.match(read('public/js/ui/components.js'), /return html`<\$\{Fragment\}><\$\{DialogHost\} \/>/, 'UiHosts adds no wrapper of its own');
  assert.match(lo, /\.app-root:has\(> \.lo\) > div > \.modal \{ z-index: calc\(var\(--z-modal\) \+ 6\); \}/);
});

test('useModalFocus yields only to an overlay that really outranks the modal', () => {
  const js = read('public/js/ui/components.js');
  assert.doesNotMatch(js, /!document\.querySelector\('\.guide, \.lo'\)/, 'no unconditional yield to any .guide/.lo on screen');
  assert.match(js, /const zOf = \(el\) => parseInt\(getComputedStyle\(el\)\.zIndex, 10\) \|\| 0;/);
  assert.match(js, /const mine = zOf\(box\.closest\('\.modal'\) \|\| box\);/);
  assert.match(js, /return \[\.\.\.document\.querySelectorAll\('\.guide, \.lo'\)\]\.some\(\(o\) => zOf\(o\) > mine\);/);
  assert.match(js, /const topmost = \(\) => modalStack\[modalStack\.length - 1\] === token && !overlayAbove\(\);/);
});
