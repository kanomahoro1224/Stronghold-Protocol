// Title screen: season-style backdrop, big title 卫戍协议：盟约, remembered nickname, 开始, the language menu
// (中文 | English | every pack in public/i18n/, ui/lang.js; a title in an alphabetic script — English — is the big one and
// the small wordmark above it hides).
//
// Pressing 开始 validates the nickname (1..NAME_MAX_LEN chars, no control characters), stores it,
// marks this tab as "entered" (so reloads skip the title) and hands the name to net.js, which
// sends `hello` (now, or as soon as the socket is open). The router then shows the lobby.
//
// A 规程 start (versions.js startupVersion: a first start, or a lobby set to 规程) wears 规程: with 规程's opening extracted
// (ui/regulationFilm.js, §37.147) the backdrop is that film's last frame — the season ground, key art, skyline and the
// official title art, which stands in for our heading (kept for screen readers) — and the login column starts under it;
// without it, the 规程 lobby's ground under 卫戍协议：规程 and the season emblem.
//
// Backdrop art: the night / dusk lobby once those files have loaded (useLobbyArt). Otherwise, if
// data/assets.json lists a UI backdrop (`ui.titleBackdrop`, or one of the entry/loading illustration
// names) it is layered under the CSS art; with neither, the screen is pure CSS/SVG (radar,
// ridgelines, glow). A listed sprite whose file fails does not replace that.
//
// Resource management uses the branch preload controller, including ZIP import/export.
//
// Plugins (DESIGN §32 P1a, the design study's §7.4): when the server has unofficial plugins (content.plugins of /healthz or
// welcome — content.js installedCount), the footer says 「本服务器安装了 N 个插件」 — a button that loads the list
// (ui/pluginPanel.js InstalledPlugins, which fetches the catalogue when it opens); nothing on a server without any, which
// the page never asks for its catalogue — and the title page loads none of the panel's code.

import { ReleaseNotesButton } from '../ui/releaseNotes.js';
import { ResumeMatchButton } from '../ui/resumeMatch.js';
import { ResourceManagerButton } from '../ui/resourceManager.js';
import { SettingsModal } from '../ui/settings.js';
import { ResourceLauncher } from '../ui/resourcePanel.js';
import { GIcon, Img } from '../ui/gameComponents.js';
import { installedCount } from '../content.js';
import { NoticesButton } from '../ui/notices.js';
import { sanitizeName, isValidName } from '../ui/playerName.js';
import { AllianceBackdrop, useLobbyArt } from '../ui/allianceScene.js';
import { RegulationBackdrop, RegulationStill, useRegulationPack, REGULATION, REGULATION_ART } from '../ui/regulationBackdrop.js';
import { REGULATION_ENTRY } from '../ui/regulationFilm.js';
import { seasonOf, startupVersion } from '../versions.js';
import { uiUrl } from '../ui/assetUrls.js';
// 合并时丢掉的导入（分支原版 fee500c2 与上游都有，正文仍在用这些标识符）
import { useEffect, useMemo, useState } from '../../vendor/hooks.module.js';
import { NAME_MAX_LEN, APP_VERSION, DEV_BUILD } from '../../../shared/constants.js';
import { html, Button, Icon, MicroLabel, TextField, PingPill, Modal } from '../ui/components.js';
import { AnnouncementButton } from '../ui/announcement.js';
import { GuideButton } from '../ui/guide.js';
import { openStats } from './stats.js';
import { openAccountPanel, LoginForm, cloudConfig, me, saveProfile } from '../ui/cloud.js';
import { currentAccount, setLocalAccountTag, isGuest, setGuestMode } from '../ui/accounts.js';
import { toast } from '../ui/toasts.js';
import { net, identity } from '../net.js';
import { store, useStore, shallowEqual } from '../store.js';
import { data, useData, localAsset } from '../data.js';
import { FullscreenButton, PwaInstallButton, detectFeatures } from '../ui/device.js';
import { updateSettings, useSettings } from '../ui/settings.js';
import { LangToggle, useLang } from '../ui/lang.js';
import { t, N_ } from '../../../shared/i18n.js';
import { scriptOf } from '../../../shared/i18nPacks.js';

export { stripLoneSurrogates, sanitizeName, isValidName } from '../ui/playerName.js';

/**
 * Enter the game shell with a nickname (title → lobby).
 * @param {string} rawName
 * @returns {boolean} false when the name is invalid
 */
export function enterSession(rawName) {
  if (net.lastError?.code === 'SERVER_FULL') return false;
  const name = sanitizeName(rawName);
  if (!name) return false;
  identity.saveName(name);
  identity.setEntered(true);
  store.set((s) => ({ me: { ...s.me, name }, session: { ...s.session, entered: true } }));
  net.setName(name);
  return true;
}

/** Name rejection or server capacity refusal returns to the title without abandoning the saved identity. */
export function returnToTitleAfterNameReview(error, connection = net, sessionIdentity = identity, state = store) {
  if (!['NAME_REJECTED', 'SERVER_FULL', 'LOGIN_REQUIRED'].includes(error?.code)
    && !(error?.code === 'BAD_MSG' && connection.status !== 'online')) return false;
  sessionIdentity.setEntered(false);
  state.patch('session', { entered: false });
  state.patch('ui', { restoring: false });
  return true;
}

// data/assets.json `ui` keys are 'group/key' (docs/ASSETS.md).
const BACKDROP_KEYS = ['titleBackdrop', 'entry/bkg_01', 'entry/bkg_02'];
const RIDGE_KEYS = ['titleRidges', 'entry/bg_mountains_tiled'];

/**
 * Find a UI image URL in data/assets.json (tolerant of a few plausible shapes).
 * @param {any} assets
 * @param {string[]} names
 * @returns {string|null}
 */
export function findUiAsset(assets, names) {
  if (!assets || typeof assets !== 'object') return null;
  const asUrl = (v) => {
    if (typeof v === 'string') return v;
    if (v && typeof v === 'object') return v.url || v.path || v.src || null;
    return null;
  };
  const ui = assets.ui;
  if (ui && typeof ui === 'object' && !Array.isArray(ui)) {
    for (const n of names) {
      const u = asUrl(ui[n]);
      if (u) return u;
    }
  }
  const lists = [Array.isArray(ui) ? ui : null, Array.isArray(assets.files) ? assets.files : null].filter(Boolean);
  for (const list of lists) {
    for (const n of names) {
      const hit = list.map(asUrl).find((u) => typeof u === 'string' && u.includes('/ui/') && u.toLowerCase().split('/').pop().startsWith(n.toLowerCase()));
      if (hit) return hit;
    }
  }
  return null;
}

// Dot-matrix watchtower emblem (13×14 bitmap; dots grow toward the base for depth).
const EMBLEM = [
  'XXX..XXX..XXX',
  'XXX..XXX..XXX',
  'XXXXXXXXXXXXX',
  '.XXXXXXXXXXX.',
  '..XXXXXXXXX..',
  '..XXXXXXXXX..',
  '..XXXX.XXXX..',
  '..XXXX.XXXX..',
  '..XXXXXXXXX..',
  '..XXXXXXXXX..',
  '..XXXXXXXXX..',
  '.XXXXXXXXXXX.',
  'XXXXXXXXXXXXX',
  'XXXXXXXXXXXXX',
];

export function Emblem() {
  const dots = useMemo(() => {
    const out = [];
    EMBLEM.forEach((row, r) => {
      [...row].forEach((ch, c) => {
        if (ch !== 'X') return;
        const rad = 0.2 + (r / (EMBLEM.length - 1)) * 0.2;
        const accent = (r === 6 || r === 7) && (c === 5 || c === 7);
        out.push({ cx: c + 0.5, cy: r + 0.5, r: rad, accent, d: (r * 13 + c) % 7 });
      });
    });
    return out;
  }, []);
  return html`<div class="emblem" aria-hidden="true">
    <span class="emblem__bracket emblem__bracket--l"></span>
    <svg class="emblem__svg" viewBox="-0.5 -0.5 14 15">
      ${dots.map((d, i) => html`<circle key=${i} cx=${d.cx} cy=${d.cy} r=${d.r} class=${d.accent ? 'is-accent' : `d${d.d}`} />`)}
    </svg>
    <span class="emblem__bracket emblem__bracket--r"></span>
  </div>`;
}

/**
 * The event's logo in the emblem's brackets, sized as the entry film leaves it (its 1280×720 stage fitted to the
 * screen: the logo 144 px wide, the brackets 12 × 129 px, 4 px from it), so the film lands on the title screen.
 */
function FilmLogo({ src }) {
  const k = (px) => `min(${(px / 12.8).toFixed(3)}vw,${(px / 7.2).toFixed(3)}vh)`;
  const br = `width:${k(12)};height:${k(129)}`;
  return html`<div class="emblem emblem--logo" aria-hidden="true" style=${`gap:${k(4)}`}>
    <span class="emblem__bracket emblem__bracket--l" style=${br}></span>
    <${Img} src=${src} class="emblem__logo" style=${`width:${k(144)};height:auto`} fallback=${html`<${Emblem} />`} />
    <span class="emblem__bracket emblem__bracket--r" style=${br}></span>
  </div>`;
}

function Ridges() {
  return html`<svg class="title-bg__ridges" viewBox="0 0 1920 420" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="ridge-far" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#16231f" /><stop offset="1" stop-color="#0a0e0d" />
      </linearGradient>
      <linearGradient id="ridge-near" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#0f1714" /><stop offset=".6" stop-color="#080b0a" />
      </linearGradient>
      <linearGradient id="ridge-edge" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#17f9b7" stop-opacity="0" />
        <stop offset=".3" stop-color="#17f9b7" stop-opacity=".55" />
        <stop offset=".7" stop-color="#17f9b7" stop-opacity=".55" />
        <stop offset="1" stop-color="#17f9b7" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path class="ridge ridge--far" fill="url(#ridge-far)" stroke="url(#ridge-edge)"
      d="M0 420V250l120-40 90 30 90-70 60 20 80-70 80 55 80-25 90 70 90-20 80 50 100-15 90 25 90-55 90-55 70-55 70 45 80-20 90 65 80-20 100 55 100-20 100 40v180z" />
    <path class="ridge ridge--near" fill="url(#ridge-near)" stroke="url(#ridge-edge)"
      d="M0 420V322l160-32 100 20 120-50 90 40 130-20 120 50 140-30 140 35 120-35 140 20 140-50 120 30 120-20 120 40 160-20v147z" />
  </svg>`;
}

const STATUS_TEXT = {
  idle: N_('准备连接'), connecting: N_('正在连接服务器'), connected: N_('已连接服务器'), handshaking: N_('正在验证身份'),
  online: N_('已连接服务器'), reconnecting: N_('连接中断，正在重连'), closed: N_('连接已关闭'),
};

/** Title screen component. */
export function TitleScreen() {
  const conn = useStore((s) => s.connection, shallowEqual);
  const pendingJoin = useStore((s) => s.ui.pendingJoin);
  const settings = useSettings();
  useLang(); // re-render on a language switch
  const currentName = useStore((s) => s.me.name);
  const [name, setName] = useState(() => currentName || identity.loadName() || '');
  // An import may restore the current name while this screen remains behind the stats overlay.
  useEffect(() => {
    if (currentName) setName((draft) => draft || currentName);
  }, [currentName]);
  const [aboutOpen, setAboutOpen] = useState(false);
  // 用户 2026-10-16 要求隐藏标题页的「关于本服务器」入口：按钮不再渲染，弹窗实现与文案保留，
  // 需要时把开关改回 true 即可恢复（`official-damage-numbers.test.js` 仍校验弹窗内的链接与免责声明）。
  const SHOW_ABOUT = false;
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 云端账号（server/accounts/*）：账号服务开着才显示入口。SP_REQUIRE_ACCOUNT=1 时标题页也拦住「开始」，
  // 但真正的强制在服务端（server/net.js gateHello 校验升级请求里的 HttpOnly 会话 cookie），这里只是提前给出
  // 可读的提示，免得玩家点了「开始」才发现要登录。
  const [accountOn, setAccountOn] = useState(false);
  const [account, setAccount] = useState(null);
  const [needAccount, setNeedAccount] = useState(false);
  const [authMode, setAuthMode] = useState('login'); // 右侧面板的两个按钮：登录 / 注册
  const [guest, setGuest] = useState(isGuest);
  // 博士代号后面的 #识别号（4 位数字）：本机账号的编号就地保存（大厅右上角的名片显示的就是它），登录后跟着云端
  // 账号存进数据库、换设备自动带回；账号已经定了编号的，输入框置灰不可改。
  const [tag, setTag] = useState(() => currentAccount().tag || '');
  /** 账号变化时把代号 / 识别号带回输入框（只填空位，不动玩家正在输入的内容）。 */
  const applyAccount = (a) => {
    setAccount(a || null);
    if (a) { setGuestMode(false); setGuest(false); }
    if (a?.tag) {
      setTag(a.tag);
      // 云端编号也写进本机账号：界面上的 #xxxx 与本机名片用的是同一个号
      setLocalAccountTag(a.tag);
    }
    if (a?.name) setName((draft) => draft || a.name);
  };
  useEffect(() => {
    let live = true;
    cloudConfig().then((cfg) => {
      if (!live || !cfg?.accounts) return;
      setAccountOn(true);
      setNeedAccount(!!cfg.requireAccount);
      me().then((a) => { if (live && a) applyAccount(a); }, () => {});
    }, () => {});
    return () => { live = false; };
  }, []);
  // 账号面板是独立挂载的（ui/cloud.js），在里面退出登录不会通知本组件；回到本页时重新读一次。
  useEffect(() => {
    if (!accountOn) return undefined;
    const sync = () => me().then((a) => applyAccount(a || null), () => {});
    globalThis.addEventListener?.('focus', sync);
    return () => globalThis.removeEventListener?.('focus', sync);
  }, [accountOn]);
  // the list of the server's plugins once loaded (ui/pluginPanel.js — a component in state: set through an updater)
  const [Installed, setInstalled] = useState(null);
  const openPlugins = () => {
    import('../ui/pluginPanel.js').then((m) => setInstalled(() => m.InstalledPlugins), (err) => console.warn('[plugins] the list did not load', err));
  };
  const installed = useStore(installedCount);
  const assetsSettled = useData('assets');
  const assets = data.get('assets');
  const backdrop = findUiAsset(assets, BACKDROP_KEYS);
  // the event's night / dusk lobby (ui/allianceScene.js) behind the title, the scene the entry film ends on, and its
  // logo at the size the film leaves it; the old art above / the dot emblem until those sprites have loaded
  // the start-up version's look (versions.js startupVersion: the stored lobby version, else 规程): 规程's season ground,
  // or the event's night / dusk lobby of a 盟约 start
  const regStart = useStore((s) => seasonOf(startupVersion(s)) === REGULATION);
  // 规程's opening (ui/regulationFilm.js): its last frame is this screen's ground and title art (RegulationStill);
  // undefined while it loads, null without the extracted group (the lobby's drawn ground and our own title then). The
  // still's layout from the first drawing when the local manifest lists the group, so the column does not jump
  useData('local');
  const regPack = useRegulationPack(regStart);
  const regStill = regStart && (regPack ? true : regPack === undefined && !!localAsset(REGULATION_ENTRY, 'prefabs.json'));
  const regLogo = regStart && !regStill ? localAsset(REGULATION_ART, 'entry_anim_season_logo') : null;
  const allianceArt = useLobbyArt();
  const alliance = !regStart && allianceArt;
  const logo = uiUrl(assets, 'entry/season_logo');
  const ridges = findUiAsset(assets, RIDGE_KEYS);
  // Track load/fail per URL (not as booleans reset in effects: an image can load before an effect runs).
  const [bgLoadedUrl, setBgLoadedUrl] = useState(null);
  const [ridgesLoadedUrl, setRidgesLoadedUrl] = useState(null);
  const [ridgesFailedUrl, setRidgesFailedUrl] = useState(null);
  const bgLoaded = !!backdrop && bgLoadedUrl === backdrop;
  const ridgesLoaded = !!ridges && ridgesLoadedUrl === ridges;
  const ridgesFailed = !!ridges && ridgesFailedUrl === ridges;
  // CSS ridgelines only when there is no ridge art (avoids a swap flash when the art arrives).
  const cssRidges = assetsSettled && (!ridges || ridgesFailed);

  const valid = isValidName(name);
  const serverFull = conn.lastError?.code === 'SERVER_FULL';
  const tagLocked = !!account?.tag; // 账号上已经有识别号：跟着账号走，改不了
  /**
   * 失焦时收下识别号：先写本机账号（大厅名片上的 #xxxx 立刻变），登录了且账号还没编号时再存进云端账号
   * （服务器保证不重复；被占用就把本机编号也退回去）。没登录时留到注册 / 登录时随表单一起提交。
   */
  const commitTag = async () => {
    if (tag.length !== 4) return;
    const before = currentAccount().tag || '';
    if (!setLocalAccountTag(tag)) return;
    if (!account || tagLocked) return;
    const r = await saveProfile({ tag });
    if (r.ok) { setAccount(r.data.account); toast(t('识别号 #{tag} 已保存', { tag }), 'success'); return; }
    if (r.data?.error === 'TAG_TAKEN') {
      setTag(before); setLocalAccountTag(before);
      toast(t('这个识别号已经被占用，换一个'), 'warn');
      return;
    }
    toast(t('识别号保存失败，请稍后再试'), 'error');
  };
  const start = () => {
    if (serverFull) return;
    if (!valid) { toast(t('请输入博士代号'), 'warn'); return; }
    // 不注册就无法进入游戏：右侧账号面板登录后才能开始（服务端 gateHello 还会再校验一次会话 cookie）。
    if (needAccount && !account && !guest) {
      toast(t('请先登录或注册账号后再进入游戏'), 'warn');
      document.querySelector?.('.title-auth .cloud__input')?.focus?.();
      return;
    }
    enterSession(name);
  };

  const online = conn.status === 'online' || conn.status === 'connected';
  const dotClass = online ? 'is-on' : conn.status === 'reconnecting' || conn.status === 'connecting' || conn.status === 'handshaking' ? 'is-warn' : 'is-bad';

  // touch screens: no autofocus (it would pop the on-screen keyboard over a landscape phone's whole view)
  const touchUi = useMemo(() => detectFeatures().coarse, []);
  // a title in an alphabetic script (English, French …) is the big one in the display face and the wordmark above it
  // hides; a CJK / kana / Hangul title keeps the Chinese layout (shared/i18nPacks.js scriptOf — a pack needs no flag)
  const alphabetic = scriptOf(t('卫戍协议')) === 'alphabetic';
  return html`<div class=${`screen title-screen${regStill ? ' is-reg-still' : ''}`}>
    <div class=${`title-bg${bgLoaded || alliance || regStart ? ' has-art' : ''}${alliance ? ' has-alliance' : ''}${regStart ? ' has-reg' : ''}${ridgesLoaded ? ' has-ridges' : ''}`} aria-hidden="true">
      ${regStart ? html`<div class="title-reg" data-season=${REGULATION}>
        ${regStill ? html`<${RegulationStill} pack=${regPack} />` : regPack === null ? html`<${RegulationBackdrop} />` : null}
      </div>` : null}
      ${alliance ? html`<${AllianceBackdrop} />` : null}
      ${backdrop && !alliance && !regStart ? html`<img class="title-bg__art" src=${backdrop} alt="" draggable=${false}
        onLoad=${() => setBgLoadedUrl(backdrop)} />` : null}
      <div class="title-bg__glow"></div>
      <div class="title-bg__radar"><div class="title-bg__sweep"></div></div>
      <div class="title-bg__target"></div>
      ${cssRidges && !alliance && !regStart ? html`<${Ridges} />` : null}
      ${ridges && !ridgesFailed && !alliance && !regStart ? html`<div class="title-bg__ridge-art" style=${`background-image:url("${ridges}")`}>
        <img src=${ridges} alt="" hidden onLoad=${() => setRidgesLoadedUrl(ridges)} onError=${() => setRidgesFailedUrl(ridges)} />
      </div>` : null}
      <div class="title-bg__haze"></div>
      <span class="cross" style="left:7%;top:22%"></span>
      <span class="cross" style="left:93%;top:30%"></span>
      <span class="cross" style="left:14%;top:70%"></span>
      <span class="cross" style="left:88%;top:62%"></span>
      <span class="cross" style="left:60%;top:12%"></span>
    </div>

    <div class="title-corner title-corner--tl">
      <span class="title-corner__mark"></span>
      <div><${MicroLabel} tone="mint">RHODES ISLAND // SIMULATION SERVICE<//><br /><${MicroLabel}>TACTICAL CO-OP NODE · 02<//></div>
    </div>
    <div class="title-corner title-corner--tr">
      <div>
        <div class="title-corner__tools">
          <${Button} variant="ghost" size="sm" icon="chart" class="title-stats" onClick=${openStats} title=${t('统计数据')}>${t('统计')}<//>
          <${LangToggle} class="title-lang" />
        </div>
        <${MicroLabel} tone="hi">TARGET POINT<//><br /><${MicroLabel}>STRONGHOLD PROTOCOL<//>
      </div>
    </div>

    ${regStill ? html`<i class="title-reg-gap" aria-hidden="true"></i>` : null}
    <main class=${`title-main${regStill ? ' title-main--reg' : ''}`}>
      ${regStill ? null : regStart ? (regLogo ? html`<${FilmLogo} src=${regLogo} />` : html`<${Emblem} />`) : logo ? html`<${FilmLogo} src=${logo} />` : html`<${Emblem} />`}
      ${alphabetic || regStill ? null : html`<div class="title-en">
        <span class="title-en__a">STRONGHOLD PROTOCOL</span>
        <span class="title-en__b">${regStart ? 'REGULATION' : 'ALLIANCE'}</span>
      </div>`}
      <h1 class=${`title-cn${alphabetic ? ' title-cn--latin' : ''}${regStill ? ' sr-only' : ''}`}>${t('卫戍协议')}<span class="title-cn__colon">${alphabetic ? ': ' : '：'}</span><em>${regStart ? t('规程') : t('盟约')}</em></h1>
      <p class="title-tag">${t('调配资金与干员，与同伴协同布防，抵御多波次进攻，直至击败敌方领袖。')}</p>

      <div class="title-entry">
        <div class="title-login">
          ${pendingJoin ? html`<div class="title-invite">
            <${Icon} name="key" />
            <span>${t('收到同盟邀请')}</span><b class="num">${pendingJoin}</b><span class="t-lo">${t('· 输入代号后将自动加入')}</span>
          </div>` : null}
          <div class="title-name">
            <${TextField} class="title-name__field" label=${t('博士代号')} micro="CALLSIGN" size="lg" icon="user" value=${name} maxLength=${NAME_MAX_LEN}
              placeholder=${t('输入你的代号（最多 {NAME_MAX_LEN} 字）', { NAME_MAX_LEN })} placeholderShort=${t('输入你的代号')}
              autoFocus=${!touchUi} onInput=${setName} onEnter=${start} />
            ${accountOn ? html`<label class=${`title-idtag${tagLocked ? ' is-locked' : ''}`}
              title=${tagLocked ? t('识别号跟账号绑定，不能修改') : t('4 位数字，跟账号绑定且不能重复')}>
              <span class="field__label">${t('识别号')}</span>
              <span class="field__box brackets title-idtag__box">
                <span class="title-idtag__hash">#</span>
                <input class="field__input title-idtag__input" inputmode="numeric" maxlength="4" value=${tag}
                  placeholder="0000" disabled=${tagLocked} aria-label=${t('识别号（4 位数字）')}
                  onFocus=${(e) => {
                    // 框里已经有 4 位数字时 maxlength 会把新输入全挡掉（用户 2026-11-15：「输入 1224 但没变成 1224」）：
                    // 聚焦就把旧号整段选中，直接打字即覆盖。等鼠标抬起后再选，免得点击把选区收掉。
                    const el = e.currentTarget;
                    setTimeout(() => { if (document.activeElement === el) el.select(); }, 0);
                  }}
                  onInput=${(e) => setTag(e.currentTarget.value.replace(/\D/g, '').slice(0, 4))}
                  onBlur=${commitTag}
                  onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing) { e.currentTarget.blur(); start(); } }} />
              </span>
            </label>` : null}
          </div>
          <${Button} variant="primary" size="xl" block=${true} iconRight="chevrons"
            class=${needAccount && !account && !guest ? 'is-gated' : undefined}
            disabled=${!valid || serverFull || (needAccount && !account && !guest)} onClick=${start}>${needAccount && !account && !guest ? t('登录账号后可开始') : t('开始')}<//>
          <div class="title-conn">
            <span class=${`status-dot ${dotClass}`}></span>
            <span role=${serverFull ? 'alert' : undefined}>${serverFull ? t('当前服务器容量已满') : STATUS_TEXT[conn.status] ? t(STATUS_TEXT[conn.status]) : conn.status}</span>
            ${conn.status === 'online' ? html`<${PingPill} ms=${conn.ping} />` : null}
            <${GuideButton} class="title-guide" label=${t('玩法说明')} />
            <button type="button" class="title-settings fsbtn tapx" aria-label=${t('设置')} title=${t('设置')}
              onClick=${() => setSettingsOpen(true)}><${GIcon} name="gear" /></button>
            <${FullscreenButton} class="title-fs" />
          </div>
        </div>
        ${accountOn ? html`<aside class="title-auth" aria-label=${t('账号')}>
          ${account ? html`<div class="title-auth__in">
            <b class="title-auth__title">${account.email}</b>
            <p class="title-auth__note">${account.tag
              ? t('识别号 #{tag} 跟这个账号绑定，换设备登录会自动填入。', { tag: account.tag })
              : t('已登录：编队、设置与战绩会同步到这个账号。')}</p>
            <${Button} variant="ghost" size="md" block=${true} onClick=${() => openAccountPanel(account)}>${t('账号与云同步')}<//>
          </div>` : html`<div class="title-auth__in">
            <div class="title-auth__modes" role="tablist" aria-label=${t('登录或注册')}>
              <button type="button" role="tab" aria-selected=${authMode === 'login'} class=${authMode === 'login' ? 'is-on' : ''}
                onClick=${() => setAuthMode('login')}>${t('登录')}</button>
              <button type="button" role="tab" aria-selected=${authMode === 'register'} class=${authMode === 'register' ? 'is-on' : ''}
                onClick=${() => setAuthMode('register')}>${t('注册')}</button>
            </div>
            <${LoginForm} mode=${authMode} onDone=${(acc) => applyAccount(acc)}
              profile=${() => ({ name: sanitizeName(name), tag: tag.length === 4 ? tag : '' })} />
            <${Button} variant=${guest ? 'primary' : 'ghost'} size="md" block=${true} icon="user"
              onClick=${() => { const next = !guest; setGuestMode(next); setGuest(next); }}>${guest ? t('退出游客模式') : t('游客模式进入')}<//>
            ${guest ? html`<p class="title-auth__note">${t('游客模式：可玩独立模拟；云端同步与同盟联机不可用，登录账号后解锁。')}</p>` : null}
          </div>`}
        </aside>` : null}
      </div>
      <div class="title-about-wrap">
        <${AnnouncementButton} variant="ghost" />
        ${SHOW_ABOUT ? html`<${Button} variant="ghost" size="sm" class="title-about-button" aria-haspopup="dialog"
          onClick=${() => setAboutOpen(true)}>${t('关于本服务器')}<//>` : null}
      </div>
      <div class="title-assets">
        <${ResourceManagerButton} />
      </div>
    </main>

    <div class="title-preload"><${ResourceLauncher} enabled=${settings.preload} onChange=${(v) => updateSettings({ preload: v })} /></div>
    <${SettingsModal} open=${settingsOpen} onClose=${() => setSettingsOpen(false)} />
    ${Installed ? html`<${Installed} open=${true} onClose=${() => setInstalled(null)} />` : null}

    <footer class="title-foot">
      <${ResumeMatchButton} />
      <${PwaInstallButton} />
      <${NoticesButton} />
      ${installed ? html`<button type="button" class="title-plugins" data-testid="title-plugins" onClick=${openPlugins}>
        <${Icon} name="info" />${t('本服务器安装了 {n} 个插件', { n: installed })}</button>` : null}
      <span>${t('非官方同人复刻 · 游戏素材版权归 上海鹰角网络 / Yostar 所有')}</span>
      <span class="title-foot__meta">
        <${ReleaseNotesButton} />
        <a class="title-repo" href="https://github.com/sganggs/Stronghold-Protocol" target="_blank" rel="noopener noreferrer">${t('项目仓库')}</a>
        <${MicroLabel}>v${APP_VERSION} · WEB SIMULATION<//>
        ${DEV_BUILD ? html`<span class="title-dev" role="note">${t('开发版 · 不稳定，请勿用于公开服务器')}</span>` : null}
      </span>
    </footer>
    <${Modal} open=${aboutOpen} title=${t('关于本服务器')} class="title-about" width="min(7.4rem, 94vw)" utility=${true}
      onClose=${() => setAboutOpen(false)}
      actions=${html`<${Button} variant="primary" data-autofocus onClick=${() => setAboutOpen(false)}>${t('关闭')}<//>`}>
      <dl class="title-about__links">
        <div>
          <dt>${t('联系邮箱')}</dt>
          <dd><a href="mailto:linxia@fastmail.com">linxia@fastmail.com</a></dd>
        </div>
        <div>
          <dt>${t('问题反馈')}</dt>
          <dd><a href="https://space.bilibili.com/401522003" target="_blank" rel="noopener noreferrer">${t('B 站：临夏俨然')}</a></dd>
          <p class="title-about__hint">${t('如果遇到服务器方面的问题，可以通过 B 站私信或发送邮件联系。')}</p>
        </div>
        <div>
          <dt>${t('本服务器使用的 GitHub 仓库')}</dt>
          <dd><a href="https://github.com/xinhai-ai/Stronghold-Protocol" target="_blank" rel="noopener noreferrer">https://github.com/xinhai-ai/Stronghold-Protocol</a></dd>
        </div>
        <div>
          <dt>${t('UI 制作')}</dt>
          <dd><a href="https://space.bilibili.com/27675079" target="_blank" rel="noopener noreferrer">${t('B站雨千代Chiyo')}</a></dd>
        </div>
      </dl>
      <div class="title-about__disclaimer">
        <h3>${t('版权与免责声明')}</h3>
        <p>${t('本站为纯公益的非官方同人复刻，仅供学习、研究和个人非商业娱乐，不收取任何费用；与上海鹰角网络、Yostar 及其关联方没有任何关联，也未获得其授权或认可。')}</p>
        <p>${t('《明日方舟》及「卫戍协议」相关名称、角色、美术、模型、界面、音乐音效、文本与游戏数据的版权归上海鹰角网络及其授权方所有。项目自编代码采用 GPL-3.0-or-later 许可证，游戏素材与数据不属于该许可证的授权范围；第三方库和字体保留各自的许可证。')}</p>
        <p>${t('请勿将游戏素材与数据用于盈利，包括出售或付费分发、收费开服、付费房间或会员、植入广告、与本项目挂钩的打赏、赞助或众筹，以及打包进收费产品或服务。上述限制针对游戏素材与数据，GPL 本身允许在其条款下商业使用代码。')}</p>
        <p>${t('本站按「原样」提供，不附带任何明示或暗示的担保。使用、架设或公开本项目涉及的网络安全、第三方工具与服务及当地法律法规等风险，由使用者自行承担。本站不需要也不会索取任何游戏账号。')}</p>
        <p>${t('如相关权利人认为本站内容不妥，请通过上方邮箱联系，我们会尽快核实并删除相关内容，必要时停止提供服务。')}</p>
        <p>${t('完整声明请参阅上游项目的')} <a href="https://github.com/sganggs/Stronghold-Protocol/blob/v0.1.4/NOTICE.md" target="_blank" rel="noopener noreferrer">${t('版权与使用声明（NOTICE）')}</a>${t('及')} <a href="https://github.com/sganggs/Stronghold-Protocol/blob/v0.1.4/LICENSE" target="_blank" rel="noopener noreferrer">${t('代码许可证')}</a>。</p>
      </div>
    <//>
  </div>`;
}
