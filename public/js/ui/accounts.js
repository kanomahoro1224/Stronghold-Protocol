// Compat module (stronghold-ui package) — install ONLY when the target has no public/js/ui/accounts.js.
// The original deployment has player accounts kept by its own accounts service (login, avatar, #tag, name cards, the
// same records on every device). This module is the LOCAL stand-in: one "本机账号" per browser, everything in
// localStorage — the profile (avatar, #tag) under `sp.pref.localAccount`, the match records in the game's own
// `sp.pref.stats` (ui/stats.js). Nothing is stored on the server. What teammates see now comes from 头像 P2P
// (ui/peerAvatars.js, user request 2026-10-15): each browser offers this account straight to the others in its room
// over a WebRTC DataChannel, so an avatar costs the server nothing and never leaves the room. To connect a real
// account system later, replace this file with a module that has the same exports (AGENTS.md §3.2 lists them and
// what each must return).
import { html, AvatarFrame, MicroLabel, Icon, Modal, Button } from './components.js';
import { useEffect, useState } from '../../vendor/hooks.module.js';
import { render } from '../../vendor/preact.module.js';
import { store } from '../store.js';
import { t } from '../../../shared/i18n.js';
import { peerAccount, subscribePeerAccounts, setLocalPeerAccount, startPeerAvatars } from './peerAvatars.js';

/** This module keeps the account in the browser (other modules may check it to word their notes). */
export const LOCAL_ACCOUNT = true;

const KEY = 'sp.pref.localAccount';
const AVATAR_MAX = 160_000; // the stored data: URL (a 128×128 JPEG is ~10 kB)
const listeners = new Set();
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode / quota: kept for this page only */ } };

let profile = null;
function load() {
  if (profile) return profile;
  profile = read() || {};
  if (!/^\d{4}$/.test(profile.tag || '')) { profile.tag = String(1000 + Math.floor(Math.random() * 9000)); write(profile); }
  return profile;
}
function emit() {
  // 头像 P2P: this browser's own account is what teammates are offered (ui/peerAvatars.js); a rename or a new
  // avatar reaches an open channel immediately.
  try { setLocalPeerAccount(currentAccount()); } catch { /* nothing to offer yet */ }
  for (const fn of listeners) { try { fn(); } catch { /* a listener's own problem */ } }
}
// (guarded: the module is also imported by Node tests, where there is no window)
globalThis.addEventListener?.('storage', (e) => { if (e.key === KEY) { profile = null; emit(); } });

/** The local account: { id, name (the game's player name), tag, avatar (data: URL or null), card: null, local: true }. */
export function currentAccount() {
  const p = load();
  const name = store.get().me?.name || p.name || t('博士');
  return { id: `local-${p.tag}`, name, tag: p.tag, avatar: typeof p.avatar === 'string' ? p.avatar : null, card: null, local: true };
}
export function onAccountChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const GUEST_KEY = 'sp.pref.guest';
/** 游客模式（用户 2026-11-30）：不登录也能玩独立模拟；云端同步与同盟联机被禁（客户端 UI + 服务端 lobby 双重）。 */
export function isGuest() { try { return localStorage.getItem(GUEST_KEY) === '1'; } catch { return false; } }
export function setGuestMode(on) {
  try { if (on) localStorage.setItem(GUEST_KEY, '1'); else localStorage.removeItem(GUEST_KEY); } catch { /* private mode */ }
  emit();
}

/**
 * 换本机的 #识别号（标题页「博士代号 #____」那个框，用户 2026-11-15：输入 1224 就得变成 #1224）。
 * 4 位数字才收；本机账号的编号只影响这台设备的显示与 P2P 名片，登录后云端账号的编号仍由服务器保证唯一。
 * @param {string} tag
 * @returns {boolean} 存下了没有
 */
export function setLocalAccountTag(tag) {
  const value = String(tag || '').trim();
  if (!/^\d{4}$/.test(value)) return false;
  profile = { ...load(), tag: value };
  write(profile);
  emit();
  return true;
}

export async function refreshAccount() { return currentAccount(); }
export async function logoutAccount() { /* a local account cannot log out */ }
/** A fetch timeout signal (some modules import it from here). */
export function timeoutSignal(ms) { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; }

/** Preact: { me, loaded } — always loaded, `me` is the local account. */
export function useCurrentAccount() {
  const [me, setMe] = useState(currentAccount);
  useEffect(() => {
    const update = () => setMe(currentAccount());
    listeners.add(update);
    const off = store.subscribe ? store.subscribe(update) : null;
    return () => { listeners.delete(update); if (typeof off === 'function') off(); };
  }, []);
  return { me, loaded: true };
}

const isMe = (playerId) => !!playerId && playerId === store.get().me?.playerId;
/**
 * A player's account. This browser's own player has the local one; a teammate has whatever their browser sent
 * over the 头像 P2P mesh (ui/peerAvatars.js — a WebRTC DataChannel, so the server never sees it), and null while
 * nothing has arrived (an old client, a blocked WebRTC, or the feature switched off): the seat then shows the
 * namecard operator and the initial instead of a #tag.
 */
export function accountOf(playerId) { return isMe(playerId) ? currentAccount() : peerAccount(playerId); }
export function useAccount(playerId) {
  const { me } = useCurrentAccount();
  const [, bump] = useState(0);
  useEffect(() => subscribePeerAccounts(() => bump((v) => v + 1)), []);
  return isMe(playerId) ? me : peerAccount(playerId);
}
/** The small "#1234" after a name when that player has an account. */
export function AccountTag({ playerId }) {
  const info = useAccount(playerId);
  return info ? html`<span class="acct-tag" title=${t('本机账号 {name}#{tag}', { name: info.name, tag: info.tag })}>#${info.tag}</span>` : null;
}
/** Plain DOM (chats): the #tag after this browser's own name. */
export function decorateChatName(element, playerId) {
  const info = accountOf(playerId);
  if (element && info && !element.querySelector('.acct-tag')) {
    const tag = document.createElement('span'); tag.className = 'acct-tag'; tag.textContent = `#${info.tag}`; element.append(tag);
  }
  return element;
}

// ---- avatar file → 128×128 square ------------------------------------------------------------------------------------
async function squareAvatar(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('图片读取失败')); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas'); c.width = c.height = 128;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 128, 128);
    return c.toDataURL('image/jpeg', 0.86);
  } finally { URL.revokeObjectURL(url); }
}

// ---- the panel (opened from the hub's top-right chip) -------------------------------------------------------------------
function ensureStyle() {
  if (document.getElementById('local-acct-style')) return;
  const st = document.createElement('style');
  st.id = 'local-acct-style';
  st.textContent = `.acct-tag{margin-left:.06em;font-size:.8em;font-weight:600;opacity:.62;letter-spacing:.02em}
.lacct{display:flex;flex-direction:column;gap:.16rem;min-width:min(5.6rem,86vw)}
.lacct__who{display:flex;align-items:center;gap:.16rem}
.lacct__pic{width:.9rem;height:.9rem;flex:none;display:grid;place-items:center;overflow:hidden;border:2px solid var(--mint-700,#2b7);background:#101614;font-size:.4rem;font-weight:900}
.lacct__pic img{width:100%;height:100%;object-fit:cover}
.lacct__name{font-size:.3rem;font-weight:900}
.lacct__note{margin:0;font-size:.17rem;line-height:1.5;opacity:.72}
.lacct__btns{display:flex;flex-wrap:wrap;gap:.1rem}`;
  document.head.appendChild(st);
}
let host = null;
function AccountPanel({ onStats, onClose }) {
  const { me } = useCurrentAccount();
  const [busy, setBusy] = useState(false);
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      setBusy(true);
      try { const d = await squareAvatar(f); if (d.length <= AVATAR_MAX) { profile = { ...load(), avatar: d }; write(profile); emit(); } }
      catch { /* not an image */ } finally { setBusy(false); }
    };
    input.click();
  };
  const clear = () => { profile = { ...load(), avatar: null }; write(profile); emit(); };
  return html`<${Modal} open=${true} title=${t('本机账号')} micro="LOCAL ACCOUNT" onClose=${onClose}>
    <div class="lacct">
      <div class="lacct__who">
        <span class="lacct__pic">${me.avatar ? html`<img src=${me.avatar} alt="" />` : [...me.name][0]}</span>
        <span><b class="lacct__name">${me.name}<span class="acct-tag">#${me.tag}</span></b><br /><${MicroLabel}>${t('LOCAL · 本机')}<//></span>
      </div>
      <p class="lacct__note">${t('头像、编号和战绩都保存在这台设备的浏览器里，不上传服务器；只有和你同一个房间的队友会通过浏览器直连收到你的头像，换设备或清除浏览器数据后不会保留。昵称跟随游戏里的名字。')}</p>
      <div class="lacct__btns">
        <${Button} size="sm" variant="secondary" icon="edit" loading=${busy} onClick=${pick}>${t('更换头像')}<//>
        ${me.avatar ? html`<${Button} size="sm" variant="ghost" onClick=${clear}>${t('移除头像')}<//>` : null}
        ${onStats ? html`<${Button} size="sm" variant="primary" icon="chart" onClick=${() => { onClose(); onStats(); }}>${t('统计数据')}<//>` : null}
        <${Button} size="sm" variant="secondary" icon="user" onClick=${() => { onClose(); import('./cloud.js').then((m) => m.openCloudAccount()); }}>${t('云端账号')}<//>
      </div>
    </div>
  <//>`;
}
/** Open the account panel ({ onStats } adds the 统计数据 button). */
export function openAccountPanel(opts = {}) {
  ensureStyle();
  if (!host) { host = document.createElement('div'); host.className = 'local-acct-host'; document.body.appendChild(host); }
  const close = () => render(null, host);
  render(html`<${AccountPanel} onStats=${opts.onStats} onClose=${close} />`, host);
}

/**
 * The hub's top-right chip: avatar + name #tag; a click opens the account panel (with 统计数据).
 * `fallbackAvatar` (房间立绘头像 URL) 只在本机还没设置账号头像时顶上（用户 2026-10-17）：
 * 设了本机账号头像就优先它，没设才显示立绘头像；两个都没有时 AvatarFrame 自己画首字母/占位。
 */
export function AccountMeChip({ player, onStats, fallbackAvatar }) {
  const { me } = useCurrentAccount();
  useEffect(ensureStyle, []);
  const name = player?.name || me.name || t('博士');
  return html`<button type="button" class="me-chip me-chip--btn stats-entry" onClick=${() => openAccountPanel({ onStats })} title=${t('本机账号 · 统计数据')} aria-label=${t('本机账号')}>
    <${AvatarFrame} size="sm" name=${name} seat=${0} self=${true} src=${me.avatar || fallbackAvatar || undefined} />
    <span class="me-chip__text"><span class="me-chip__name">${name}<span class="acct-tag">#${me.tag}</span></span><${MicroLabel}>${t('LOCAL · 本机账号')}<//></span>
    <${Icon} name="user" class="me-chip__stats" />
  </button>`;
}

/**
 * Boot (main.js): offer this browser's account to the room's teammates over the 头像 P2P mesh. Started even
 * outside a room — the mesh only forms once the player is in one — and a no-op without WebRTC (Node tests).
 */
export function startAccounts() {
  try { setLocalPeerAccount(currentAccount()); } catch { /* no store yet */ }
  startPeerAvatars();
}
