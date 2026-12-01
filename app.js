// 旅行記帳・餐廳（測試版）主程式
// 網址加 ?mock=1 走模擬模式（不連 Firebase）；正式走 fb.js。
const QS = new URLSearchParams(location.search);
const MOCK = QS.has('mock');
// ?embed=行程ID：嵌在行程網站裡（iframe）。不顯示測試橫條、分頁移到上方、鎖在這一趟（沒有「我的行程」）
const EMBED = QS.get('embed') || '';
if (EMBED) document.documentElement.classList.add('embed');
// &wide=1：電腦版行程網站用。分頁列交給行程網站畫（不顯示），內容拆成左右兩欄（cols()），表單改成置中彈窗
const WIDE = !!EMBED && QS.get('wide') === '1';
if (WIDE) document.documentElement.classList.add('wide');
// 兩欄：手機照原本順序上下排；wide 時 a 在左、b 在右（sw＝a 放右邊，例如記帳把總額放右）
const cols = (a, b, sw) => `<div class="cols${sw ? ' sw' : ''}"><div class="cA">${a}</div><div class="cB">${b}</div></div>`;
const HOME = EMBED ? '#/t/' + encodeURIComponent(EMBED) + '/exp' : '#/';
let api;
try { api = (await import(MOCK ? './mock.js' : './fb.js')).default; }
catch (e) {   // 連不到 Firebase（沒網路、被擋）：不要停在「載入中…」
  document.getElementById('app').innerHTML = `<div class="hero"><div style="font-size:40px">📡</div><h1 class="cap">連不上記帳伺服器</h1><p>請確認網路連線後重新整理。</p><button class="btn s" onclick="location.reload()">重新整理</button></div>`;
  throw e;
}

const $ = s => document.querySelector(s);
const BOOKM = await import('./book.js?v=20261120r');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BASE = location.pathname.replace(/[^/]*$/, '');           // /trip-tools/
const KNOWN = ['IzuAtami-trip', 'Oita_Fukoka_2026', '2025-osaka-kanazawa-miokokoen-nagano-tokyo', 'Osaka_Kyoto_Kobe', 'TaiwanTrip2026', '2027-taiwan'];
const COLORS = ['#c67139', '#3f4f8a', '#b4507a', '#3c9a72', '#8a6d1f', '#5e3f7a', '#2b7a8a', '#a33b3b'];
const MEALS = ['早餐', '午餐', '點心', '晚餐'];
const ICONS = ['🍽', '🍣', '🍢', '🍜', '☕', '🍓', '🚕', '🚗', '🚆', '🎫', '♨', '🛍', '🏨', '✈', '💴'];

let me = null, cur = null; // cur：目前打開的行程 {id, trip, members, expenses, settles, restos, unsub[]}
let route = { page: 'home' };

/* ───────── 小工具 ───────── */
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 1800); }
const yen = v => '¥' + Math.round(v).toLocaleString('en-US');
const nt = v => 'NT ' + Math.round(v).toLocaleString('en-US');
const money = (v, c) => c === 'TWD' ? nt(v) : yen(v);
const rnd = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join(''); };
const fmtD = s => { const [y, m, d] = s.split('-').map(Number); return m + '/' + d; };
const WD = '日一二三四五六';
const wd = s => WD[new Date(s + 'T12:00:00').getDay()];
function days(trip) { const out = []; if (!trip.start || !trip.end) return out; for (let t = new Date(trip.start + 'T12:00:00'); t <= new Date(trip.end + 'T12:00:00'); t.setDate(t.getDate() + 1)) out.push(t.toISOString().slice(0, 10)); return out; }
const todayISO = () => { const n = new Date(); return new Date(n.getTime() - n.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
function memberList() { return (cur.members || []).slice().sort((a, b) => (a.role === 'owner' ? -1 : 0) - (b.role === 'owner' ? -1 : 0) || (a.joinedAt || 0) - (b.joinedAt || 0)); }
function mInfo(uid) { const L = memberList(); const i = L.findIndex(m => m.uid === uid); const m = L[i]; return { name: m ? m.name : '（已離開）', color: COLORS[(i < 0 ? 7 : i) % COLORS.length], photo: m && m.photo }; }
function ava(uid, sz) { const m = mInfo(uid); const st = `background-color:${m.color};${sz ? `width:${sz}px;height:${sz}px;font-size:${Math.round(sz * .42)}px;` : ''}`; return m.photo ? `<span class="ava" style="${st}background-image:url('${esc(m.photo)}')"></span>` : `<span class="ava" style="${st}">${esc([...m.name][0] || '?')}</span>`; }
// isOwner＝有管理權限（主辦人或共辦人）；isMain＝主辦人本人（只有他能設定共辦人、移除共辦人）
const isMain = () => cur && cur.trip && me && cur.trip.owner === me.uid;
const coOf = uid => !!(cur && cur.trip && (cur.trip.coowners || []).includes(uid) && (cur.members || []).some(m => m.uid === uid));
const isOwner = () => isMain() || !!(me && coOf(me.uid));
async function tripMeta(repo) { try { const r = await fetch('/' + repo + '/trip.json', { cache: 'no-cache' }); if (r.ok) return await r.json(); } catch (e) {} return null; }
function errMsg(e) { return e && (e.code === 'permission-denied' || /permission/i.test(e.message || '')) ? '沒有權限（不是這趟的成員，或邀請連結已失效）' : '發生錯誤：' + (e && e.message || e); }

/* ───────── 算錢 ───────── */
// 每筆換成台幣；分攤：equal/ratio/treat 依份數、amount 依指定金額
function calc() {
  const rate = +cur.trip.rate || 4.8;
  const toNT = (v, c) => c === 'TWD' ? v : v / rate;
  const paid = {}, owe = {};
  memberList().forEach(m => { paid[m.uid] = 0; owe[m.uid] = 0; });
  let total = 0;
  // 只看得到跟自己有關的記帳（vis），所以結算改成「我跟每個人之間」：pair[u] > 0＝u 要給我，< 0＝我要給 u；pd[u]＝明細
  const pair = {}, pd = {}, mp = {}; let own = 0, shd = 0;
  const add = (u, v, x) => { pair[u] = (pair[u] || 0) + v; (pd[u] = pd[u] || []).push({ ...x, v }); };
  // 家庭之間：hh[k] > 0＝k 家要給我家；hd[k]＝明細
  const myH = hhOf(me.uid), hh = {}, hd = {};
  const hadd = (k, v, x) => { hh[k] = (hh[k] || 0) + v; (hd[k] = hd[k] || []).push({ ...x, v }); };
  for (const e of cur.expenses || []) {
    const v = toNT(+e.amount || 0, e.cur); total += v;
    paid[e.payer] = (paid[e.payer] || 0) + v;
    const sh = e.shares || {}; const sum = Object.values(sh).reduce((a, b) => a + (+b || 0), 0) || 1;
    for (const [u, s] of Object.entries(sh)) {
      const p = v * (+s || 0) / (e.mode === 'amount' ? (+e.amount || 1) : sum);
      owe[u] = (owe[u] || 0) + p;
      if (u === me.uid) { mp[e.id] = p; if (ePriv(e)) own += p; else shd += p; }
      if (u !== e.payer) { if (e.payer === me.uid) add(u, p, { e, who: u }); else if (u === me.uid) add(e.payer, -p, { e, who: me.uid }); }
      const hp = hhOf(e.payer), hu = hhOf(u);
      if (hp !== hu) { if (hp === myH) hadd(hu, p, { e, who: u }); else if (hu === myH) hadd(hp, -p, { e, who: u }); }
    }
  }
  const bal = {}; Object.keys({ ...paid, ...owe }).forEach(u => bal[u] = (paid[u] || 0) - (owe[u] || 0));
  for (const s of cur.settles || []) { bal[s.from] = (bal[s.from] || 0) + s.amount; bal[s.to] = (bal[s.to] || 0) - s.amount;
    if (s.to === me.uid) add(s.from, -s.amount, { s }); else if (s.from === me.uid) add(s.to, s.amount, { s });
    const hf = hhOf(s.from), ht = hhOf(s.to);
    if (hf !== ht) { if (ht === myH) hadd(hf, -s.amount, { s }); else if (hf === myH) hadd(ht, s.amount, { s }); } }
  // 最少轉帳筆數：欠最多的先付給收最多的
  const cr = Object.entries(bal).filter(x => x[1] < -1).map(x => [...x]), dr = Object.entries(bal).filter(x => x[1] > 1).map(x => [...x]);
  cr.sort((a, b) => a[1] - b[1]); dr.sort((a, b) => b[1] - a[1]);
  const tr = []; let i = 0, j = 0;
  while (i < cr.length && j < dr.length) { const x = Math.min(-cr[i][1], dr[j][1]); tr.push({ from: cr[i][0], to: dr[j][0], amount: x }); cr[i][1] += x; dr[j][1] -= x; if (cr[i][1] > -1) i++; if (dr[j][1] < 1) j++; }
  return { rate, total, paid, owe, bal, tr, toNT, pair, pd, mp, own, shd, hh, hd, myH };
}
// 看得到這筆的人：記帳的人＋付錢的人＋有分到的人（舊資料沒有 vis 就現算）
const eVis = e => Array.isArray(e.vis) && e.vis.length ? e.vis : [...new Set([e.by, e.payer, ...Object.keys(e.shares || {})].filter(Boolean))];
const ePriv = e => eVis(e).length === 1;   // 只有自己
const mkVis0 = d => [...new Set([d.by, d.payer, ...Object.keys(d.shares || {})].filter(Boolean))];
// 家庭：主辦人在「成員」頁把人分成一家一家（trip.fams＝{uid: 家庭名稱}）；沒分到家庭的人自己一家。
// 跟別人分的帳，看得到的人會加上這些人的家人（「只有我」的帳不擴大）；結算可以切「依家庭」看家庭之間的帳
const famOf = u => (cur && cur.trip && cur.trip.fams || {})[u] || '';
const hhOf = u => famOf(u) ? 'f:' + famOf(u) : 'u:' + u;
const hhMembers = k => memberList().filter(m => hhOf(m.uid) === k).map(m => m.uid);
const hhName = k => k.startsWith('f:') ? k.slice(2) : mInfo(k.slice(2)).name;
const hasFams = () => memberList().some(m => famOf(m.uid));
const famExpand = L => { const H = new Set(L.map(hhOf)); return [...new Set([...L, ...memberList().filter(m => H.has(hhOf(m.uid))).map(m => m.uid)])]; };
const mkVis = d => { const v = mkVis0(d); return v.length > 1 ? famExpand(v) : v; };

/* ───────── 路由 ───────── */
function parse() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  if (h[0] === 't' && h[1]) return { page: h[2] || 'exp', id: decodeURIComponent(h[1]), add: h[3] === 'add', edit: h[3] === 'edit' ? decodeURIComponent(h[4] || '') : '', aday: h[4] || '', ameal: h[5] ? decodeURIComponent(h[5]) : '' };   // …/resto/add[/YYYY-MM-DD/餐別]：行程網站的「＋ 新增餐廳」直接開推薦表單，可先帶好哪一天、哪一餐
  if (h[0] === 'join' && h[1]) return { page: 'join', id: decodeURIComponent(h[1]), key: h[2] || '' };
  return { page: 'home' };
}
const go = h => { location.hash = h; };
window.addEventListener('hashchange', () => { route = parse(); show(); });

function closeTrip() { if (cur) (cur.unsub || []).forEach(f => { try { f(); } catch (e) {} }); cur = null; }
function openTrip(id) {
  if (cur && cur.id === id) return;
  closeTrip();
  cur = { id, trip: null, members: [], expenses: [], settles: [], restos: [], budget: [], photos: [], pages: [], media: [], notes: [], bookpages: [], unsub: [], err: null, loaded: false };
  const c = cur, fail = e => { if (c !== cur) return; c.err = e; render(); };
  c.unsub.push(api.watchTrip(id, t => { if (c !== cur) return; c.trip = t; c.loaded = true; if (t && me && t.owner === me.uid) migrateVis(c); famFix(c); render(); }, fail));
  for (const sub of ['members', 'expenses', 'settles', 'restos', 'budget', 'photos', 'pages'])
    c.unsub.push(api.watch(id, sub, rows => { if (c !== cur) return; if (sub === 'restos') rows = rows.filter(r => !r.cfg); c[sub] = rows; if (sub === 'budget') c.bErr = null; if (sub === 'photos') c.phErr = null; if (sub === 'pages') c.pgErr = null; if (sub === 'expenses' || sub === 'settles' || sub === 'members') famFix(c); render(); },
      sub === 'budget' ? e => { if (c !== cur) return; c.bErr = e; render(); } : sub === 'photos' ? e => { if (c !== cur) return; c.phErr = e; render(); } : sub === 'pages' ? e => { if (c !== cur) return; c.pgErr = e; render(); } : fail,   // 預算／照片讀不到（規則還沒更新）只影響那一頁
      sub === 'expenses' || sub === 'settles' ? ['vis', me.uid, 'array-contains'] : undefined));   // 記帳、轉帳只讀自己在 vis 裡的
  // 書本版回憶錄的私人媒體與私人文字（只有 BOOK_TRIPS）；讀不到只影響「回憶錄」頁
  if (BOOKM.isBookTrip(id)) for (const sub of ['media', 'notes', 'bookpages'])
    c.unsub.push(api.watch(id, sub, rows => { if (c !== cur) return; c[sub] = rows; c.mErr = null; if (route.page === 'book') BOOKM.bkRender(render); }, e => { if (c !== cur) return; c.mErr = e; if (route.page === 'book') render(); }));
}
// 分了家庭之後，把自己記的、跟別人分的帳與轉帳補上家人（規則只讓記帳的人改；只會加人，不會把人拿掉）
function famFix(c) {
  clearTimeout(c.ffT); c.ffT = setTimeout(async () => {
    if (c !== cur || !c.trip || !me || !hasFams()) return; c.ffDone = c.ffDone || {};
    for (const sub of ['expenses', 'settles']) for (const r of c[sub] || []) {
      if (r.by !== me.uid) continue;
      const base = sub === 'settles' ? [r.from, r.to] : mkVis0(r); if (base.length < 2) continue;
      const cv = Array.isArray(r.vis) ? r.vis : [], want = famExpand([...new Set([...cv, ...base])]);
      const key = sub + r.id + want.join(); if (want.every(u => cv.includes(u)) || c.ffDone[key]) continue;
      c.ffDone[key] = 1; try { await api.update(c.id, sub, r.id, { vis: want }); } catch (e) {}
    }
  }, 600);
}
// 舊資料補 vis：新規則上線前，主辦人打開時把沒有 vis 的記帳、轉帳補上（舊規則下主辦人讀得到、改得到全部）。
// 新規則上線後 getAll 會被拒絕，就當作已經補完。結果顯示在「成員」頁，告訴主辦人什麼時候可以貼新規則。
async function migrateVis(c) {
  if (c.mig || !api.getAll) return; c.mig = { st: 'run', n: 0 };
  try {
    for (const sub of ['expenses', 'settles']) {
      const rows = await api.getAll(c.id, sub);
      for (const r of rows) { if (Array.isArray(r.vis) && r.vis.length) continue;
        const vis = sub === 'settles' ? [...new Set([r.from, r.to, r.by].filter(Boolean))] : mkVis0(r);
        await api.update(c.id, sub, r.id, { vis }); c.mig.n++; }
    }
    c.mig.st = 'ok';
  } catch (e) { c.mig.st = /permission/i.test((e && (e.code || e.message)) || '') ? 'new' : 'err'; c.mig.err = e && (e.message || e.code); }
  if (c === cur && route.page === 'mem') render();
}

/* ───────── 畫面 ───────── */
const app = () => $('#app');
const testBar = () => EMBED ? '' : `<div class="test">測試版${MOCK ? '（模擬資料）' : ''}・不影響正式行程網站</div>`;
// 嵌在行程網站時：推薦（餐廳頁裡）是一整頁、不顯示分頁列；行程網站的「記帳」分頁裡是 花費／記帳／結算／成員
function tabs(on) {
  if (EMBED && on === 'resto' || WIDE) return '';
  const T = EMBED ? [['budget', '📋', '花費'], ['exp', '🧾', '記帳'], ['settle', '⚖️', '結算'], ['mem', '👥', '成員']]
    : BOOKM.isBookTrip(cur.id) ? [['budget', '📋', '預算'], ['exp', '🧾', '記帳'], ['settle', '⚖️', '結算'], ['resto', '🍽', '餐廳'], ['book', '📚', '回憶錄'], ['mem', '👥', '成員']]   // 書本版：照片與排版換成「回憶錄」
    : [['budget', '📋', '預算'], ['exp', '🧾', '記帳'], ['settle', '⚖️', '結算'], ['resto', '🍽', '餐廳'], ['photo', '🖼', '照片'], ['layout', '📖', '排版'], ['mem', '👥', '成員']];
  return `<nav class="tabs" style="grid-template-columns:repeat(${T.length},1fr)">${T.map(([k, i, t]) => `<a href="#/t/${encodeURIComponent(cur.id)}/${k}" class="${k === on ? 'on' : ''}"><i>${i}</i>${t}</a>`).join('')}</nav>`;
}
function head(title) {
  const t = cur.trip;
  return `<div class="top"><div><div class="t">${EMBED ? '' : '<a href="#/" style="text-decoration:none">‹ 我的行程</a>　'}${esc(t.title)}　${t.start ? fmtD(t.start) + '–' + fmtD(t.end) : ''}</div><h1 class="cap">${title}</h1></div>${ava(me.uid, 32)}</div>`;
}

function show() {
  if (me === undefined) return;
  if (route.page === 'home' && EMBED) return go(HOME);
  if (route.page === 'home') { closeTrip(); return renderHome(); }
  if (route.page === 'join') { closeTrip(); return renderJoin(); }
  if (!me) { closeTrip(); return renderLogin('登入後才能看這趟的記帳與餐廳'); }
  openTrip(route.id); render();
}
function render() {
  if (!cur) return;
  if (cur.err) return app().innerHTML = testBar() + `<div class="hero"><div style="font-size:40px">🔒</div><h1 class="cap">進不去這趟</h1><p>${esc(errMsg(cur.err))}。<br>請向主辦人要一個新的邀請連結。</p>${EMBED ? '' : '<a class="btn s" href="#/">回我的行程</a>'}</div>`;
  if (!cur.loaded) return app().innerHTML = testBar() + '<div class="hero"><p>讀取中…</p></div>';
  if (!cur.trip) return app().innerHTML = testBar() + `<div class="hero"><h1 class="cap">找不到這趟</h1><p>可能還沒建立。</p>${EMBED ? '' : '<a class="btn s" href="#/">回我的行程</a>'}</div>`;
  const p = route.page;
  app().innerHTML = testBar() + ({ budget: pBudget, exp: pExp, settle: pSettle, resto: pResto, photo: pPhoto, layout: pLayout, book: BOOKM.pBook, mem: pMem }[p] || pExp)() + tabs(p);
  if (route.edit && p === 'resto' && (cur.restos || []).some(x => x.id === route.edit)) { const id = route.edit; route.edit = ''; history.replaceState(null, '', location.pathname + location.search + '#/t/' + encodeURIComponent(cur.id) + '/resto'); if (isOwner()) openPlace(id); }   // 行程網站名單的「編輯」：主辦人直接開那一家的編輯表單
  if (route.add && p === 'resto') { route.add = false; history.replaceState(null, '', location.pathname + location.search + '#/t/' + encodeURIComponent(cur.id) + '/resto'); RF = null; if (route.aday || route.ameal) RF = { name: '', url: '', ll: null, day: days(cur.trip).includes(route.aday) ? route.aday : '', meal: MEALS.includes(route.ameal) ? route.ameal : '', note: '', cuisine: '', price: '', video: '' }; route.aday = route.ameal = ''; openResto(); }
}

/* 登入：Google 不准在 LINE／FB／IG 內建瀏覽器登入，先提示改用 Safari／Chrome */
const INAPP = /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(navigator.userAgent);
const inappTip = () => INAPP ? `<div class="card" style="text-align:left;background:#fde3cf;margin:14px 0 0"><b>請改用 Safari 或 Chrome 開啟</b><div class="small" style="color:var(--ink)">Google 不允許在 LINE 裡面登入。請按右上角「⋯」或右下角的指南針圖示，選「用預設瀏覽器開啟」，或複製網址貼到 Safari／Chrome。</div><button class="btn s" data-act="copy" data-u="${esc(location.href)}">複製這個網址</button></div>` : '';
function renderLogin(msg) {
  app().innerHTML = testBar() + `<div class="hero"><div style="font-size:44px">🧳</div><h1 class="cap">旅行記帳・餐廳</h1><p>${esc(msg || '和同行的人一起記帳、分帳、推薦餐廳。')}${EMBED ? '<br>只有這趟同行的人看得到。' : '<br>行程內容不用登入也能在行程網站看。'}</p>
  ${inappTip()}<button class="btn g" data-act="login">用 Google 帳號登入</button>${EMBED ? `<p class="small" style="margin-top:14px">按了沒反應？<a class="lnk" href="${esc(BASE + location.hash)}" target="_blank" rel="noopener">改在新視窗打開記帳</a></p>` : ''}</div>`;
}
/* 首頁：我的行程 */
async function renderHome() {
  if (!me) return renderLogin();
  app().innerHTML = testBar() + `<div class="top"><div><div class="t">${esc(me.name)}</div><h1 class="cap">我的行程</h1></div><button data-act="logout" class="small">登出</button></div><div id="mt"><div class="empty">讀取中…</div></div>`;
  const u = await api.getUser(me.uid).catch(() => ({}));
  const L = Object.entries(u.trips || {}).sort((a, b) => (b[1].start || '') > (a[1].start || '') ? 1 : -1);
  let h = L.length ? L.map(([id, t]) => `<a class="tl" href="#/t/${encodeURIComponent(id)}/exp" style="--c:${esc(t.color || '#c67139')}"><div class="cv" style="${t.cover ? `background-image:url('/${esc(id)}/${esc(t.cover)}')` : ''}"></div><div class="b"><div class="n cap">${esc(t.title)}</div><div class="m">${t.start ? fmtD(t.start) + '–' + fmtD(t.end) : ''}・${t.role === 'owner' ? '我是主辦人' : '成員'}</div></div></a>`).join('')
    : `<div class="empty">還沒有加入任何行程。<br>向主辦人要邀請連結，或自己建立一趟。</div>`;
  h += `<div class="card"><b>建立一趟（你當主辦人）</b><div class="small" style="margin-top:4px">從你已經上線的行程網站挑一趟，標題和日期會自動帶入（讀網站的 trip.json）。</div><div id="mk" class="small" style="margin-top:8px">讀取中…</div></div>`;
  $('#mt').innerHTML = h;
  const metas = await Promise.all(KNOWN.map(async r => [r, await tripMeta(r)]));
  const mk = $('#mk'); if (!mk) return;
  mk.innerHTML = metas.filter(([r, m]) => m && !(u.trips || {})[r]).map(([r, m]) => `<button class="btn s" style="margin-top:6px;text-align:left" data-act="create" data-repo="${esc(r)}">＋ ${esc(m.title)}　<span class="small">${esc(m.start || '')}</span></button>`).join('') || '可以建立的行程都已經建好了。';
}
/* 邀請加入 */
async function renderJoin() {
  const { id, key } = route; const m = await tripMeta(id);
  const title = m ? m.title : id;
  app().innerHTML = testBar() + `<div class="hero"><div style="height:170px;border-radius:24px;background:${m && m.cover ? `url('/${esc(id)}/${esc(m.cover)}') center/cover` : esc(m && m.color || '#c67139')};margin-bottom:18px"></div>
  <p style="margin:0">你收到一趟行程的邀請</p><h1 class="cap">${esc(title)}</h1><p>登入後可以記一筆花費、看大家的分帳、推薦想吃的店。<br>只有這趟的成員看得到花費。</p>
  ${me ? `<button class="btn" data-act="join">以 ${esc(me.name)} 加入</button><button class="btn s" data-act="logout">換一個帳號</button>` : `${inappTip()}<button class="btn g" data-act="login">用 Google 帳號登入並加入</button>`}<div class="err" id="jerr"></div></div>`;
  if (me && !key) $('#jerr').textContent = '連結不完整，請向主辦人重新要一次。';
}

/* 記帳：只列跟我有關的（自己的、和我一起分的），金額都算「我的份」 */
const pairTxt = v => Math.abs(v) < 1 ? '兩清' : (v > 0 ? '給我 ' : '我給 ') + Math.round(Math.abs(v)).toLocaleString('en-US');
const visTag = e => ePriv(e) ? `<span class="vt me">👤 只有我</span>` : `<span class="vt sh">👥 ${e.mode === 'treat' ? '請客' : eSh(e) + ' 人分'}</span>`;
function pExp() { return WIDE ? pExpD() : pExpM(); }
/* 記帳頁共用：分類色、一筆一列、整趟／那天兩塊、結算提示 */
const ECOL = { 餐飲: '#c67139', '門票・體驗': '#3f6fa8', 交通: '#56633f', 住宿: '#7a4f8a', 機票: '#2b4c7e', 其他: '#8a3f5c', 選項: '#3f6fa8' };
const eCol = e => ECOL[eGroup(e)] || '#9a8a76';
function eRow(e, c) {
  const pv = ePriv(e), mine = c.mp[e.id] || 0, col = eCol(e), g = eGroup(e) || '未分類';
  return `<button class="er" data-act="edit" data-id="${esc(e.id)}" style="--c:${col}"><span class="ic" style="background:${col}1f">${esc(e.icon || '🧾')}</span><div class="b"><div class="n">${esc(e.title)}</div><div class="m"><i style="color:${col}">${esc(g)}</i>・${pv ? '只有我' : `${esc(mInfo(e.payer).name)}付・${e.mode === 'treat' ? '請客' : eSh(e) + ' 人分'}${mine ? '' : '・我沒分到'}`}${eDates(e).length > 1 ? `・${esc(dTxt(eDates(e), false))}` : ''}</div></div><div class="a">${mine || pv ? Math.round(mine).toLocaleString('en-US') : '—'}<small>${pv ? '自己的' : `共 ${money(+e.amount, e.cur)}`}</small></div></button>`;
}
const exSorted = () => (cur.expenses || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.at || 0) - (a.at || 0));
const dayMine = (c, d) => (cur.expenses || []).filter(e => e.date === d).reduce((a, e) => a + (c.mp[e.id] || 0), 0);
function dayGroups(c, ex) {   // 依日期分組：小標＋白卡
  let h = '', last = '';
  for (const e of ex) { if (e.date !== last) { if (last) h += '</div>'; last = e.date; h += `<div class="edh"><span>${fmtD(e.date)}（${wd(e.date)}）${e.date === todayISO() ? '・今天' : ''}</span><span>NT ${Math.round(dayMine(c, e.date)).toLocaleString('en-US')}</span></div><div class="ecard">`; } h += eRow(e, c); }
  return last ? h + '</div>' : h;
}
// 第二塊的那一天：選了某天就是那天；沒選（全部）時，旅途中＝今天，否則最近一天有記帳的
function tileDay(sel) { const D = days(cur.trip), t = todayISO(); if (sel && sel !== 'all') return sel; if (D.includes(t)) return t; const ex = exSorted(); return ex.length ? ex[0].date : (D[0] || t); }
function heroTiles(c, d) {
  const D = days(cur.trip), i = D.indexOf(d), n = (cur.expenses || []).length, nd = (cur.expenses || []).filter(e => e.date === d).length;
  return `<div class="etiles"><div class="et a"><em>🧳</em><div class="k">整趟我花了</div><div class="v"><small>NT</small>${Math.round(c.own + c.shd).toLocaleString('en-US')}</div><div class="s">${n} 筆・自己的 ${Math.round(c.own).toLocaleString('en-US')}</div></div>
    <div class="et b"><em>${d === todayISO() ? '☀️' : '🗓️'}</em><div class="k">${d === todayISO() ? '今天 ' : ''}${fmtD(d)}${d === todayISO() ? '' : `（${wd(d)}）`}</div><div class="v"><small>NT</small>${Math.round(dayMine(c, d)).toLocaleString('en-US')}</div><div class="s">${nd} 筆${i >= 0 ? `・Day ${i + 1}` : ''}</div></div></div>`;
}
function settleStrip(c) {
  const P = Object.entries(c.pair).filter(([u]) => u !== me.uid); if (!P.length) return '';
  const net = P.reduce((a, [, v]) => a + v, 0);
  return `<a class="estl" href="#/t/${encodeURIComponent(cur.id)}/settle">⚖️<span>${Math.abs(net) < 1 ? '跟大家都兩清' : net > 0 ? `別人要給我 NT ${Math.round(net).toLocaleString('en-US')}` : `我要給別人 NT ${Math.round(-net).toLocaleString('en-US')}`}</span>結算 ›</a>`;
}
const LOCK = `<div class="elock">🔒 只列跟你有關的記帳（自己的、和你一起分的），沒分到的人看不到。</div>`;
/* 手機（N3）：整趟／那天兩塊色塊、Day 1–8 小長條（點了看那天，「全部」看全部）、那天的帳 */
let MSEL = null;
function pExpM() {
  const c = calc(), D = days(cur.trip), ex = exSorted(), extra = [...new Set(ex.map(e => e.date))].filter(d => d && !D.includes(d)).sort();
  // 沒選過就自動：旅途中今天、否則最近一天（每次重畫重算，資料還沒載入時不會卡在第一天）
  const sel = MSEL || tileDay(null), td = tileDay(sel), all = D.concat(extra);
  let h = head('記帳') + heroTiles(c, td);
  // 日期方塊：星期／幾號（大字）／那天我的份（沒有就「—」），選中的整塊填橘色
  h += `<div class="edays"><button class="edy all${sel === 'all' ? ' on' : ''}" data-act="msel" data-d="all"><b>全部</b><em>${ex.length} 筆</em></button>${all.map(d => { const v = dayMine(c, d), i = D.indexOf(d), n = ex.filter(e => e.date === d).length;
    return `<button class="edy${sel === d ? ' on' : ''}${n ? '' : ' no'}" data-act="msel" data-d="${d}" title="${i >= 0 ? 'Day ' + (i + 1) : fmtD(d)}"><small>${wd(d)}</small><b>${+d.slice(8)}</b><em>${n ? Math.round(v).toLocaleString('en-US') : '—'}</em></button>`; }).join('')}</div>`;
  if (sel === 'all') { h += `<div class="ehd"><b>全部</b><span>${ex.length} 筆・NT ${Math.round(c.own + c.shd).toLocaleString('en-US')}</span></div>`; h += ex.length ? dayGroups(c, ex) : `<div class="empty">還沒有任何一筆。<br>按右下角「＋ 記一筆」開始。</div>`; }
  else { const L = ex.filter(e => e.date === sel), i = D.indexOf(sel);
    h += `<div class="ehd"><b>${fmtD(sel)}（${wd(sel)}）${i >= 0 ? `Day ${i + 1}` : ''}</b><span>${L.length} 筆・NT ${Math.round(dayMine(c, sel)).toLocaleString('en-US')}</span></div>`;
    h += L.length ? `<div class="ecard">${L.map(e => eRow(e, c)).join('')}</div>` : `<div class="empty">這天還沒有記帳。</div>`; }
  h += settleStrip(c) + LOCK + `<button class="fab" data-act="add">＋ 記一筆</button>`;
  return h;
}
/* 電腦（wide，F3 雜誌式）：左＝一張白卡（整趟大字、那天／分帳兩小塊、每天長條、分類、跟每個人）；右＝篩選列＋「＋ 記一筆」＋依日期的時間線 */
let DSEL = null, DFL = 'all';   // DSEL：'all' 或某天（點左邊長條）；DFL：all／me（只有我）／sh（分帳）
function pExpD() {
  const c = calc(), D = days(cur.trip), ex0 = exSorted(), t = todayISO();
  if (DSEL == null) DSEL = 'all';
  const extra = [...new Set(ex0.map(e => e.date))].filter(d => d && !D.includes(d)).sort(), all = D.concat(extra);
  const ex = ex0.filter(e => DFL === 'me' ? ePriv(e) : DFL === 'sh' ? !ePriv(e) : true).filter(e => DSEL === 'all' || e.date === DSEL);
  const n$ = v => Math.round(v).toLocaleString('en-US'), td = tileDay(DSEL), tdi = D.indexOf(td);
  // 左卡
  const P = memberList().filter(m => m.uid !== me.uid && c.pd[m.uid]).map(m => [m.uid, c.pair[m.uid] || 0]).sort((a, b) => b[1] - a[1]), net = P.reduce((a, [, v]) => a + v, 0);
  const mx = Math.max(1, ...all.map(d => dayMine(c, d)));
  const G = [...new Set((cur.expenses || []).map(eGroup))].map(g => [g, (cur.expenses || []).filter(e => eGroup(e) === g).reduce((a, e) => a + (c.mp[e.id] || 0), 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  const L = `<div class="f3l"><div class="f3big"><small>整趟我花了</small><b><em>NT</em>${n$(c.own + c.shd)}</b><span>${ex0.length} 筆・自己的 NT ${n$(c.own)}・分帳 NT ${n$(c.shd)}</span></div>
    <div class="f3row"><button class="f3mini td${DSEL === td ? ' on' : ''}" data-act="dsel" data-d="${td}"><small>${td === t ? '今天 ' : ''}${fmtD(td)}${tdi >= 0 ? `・D${tdi + 1}` : ''}</small><b>${n$(dayMine(c, td))}</b></button>
      <a class="f3mini ok" href="#/t/${encodeURIComponent(cur.id)}/settle"><small>${!P.length || Math.abs(net) < 1 ? '分帳' : net > 0 ? '別人要給我' : '我要給別人'}</small><b>${!P.length ? '—' : Math.abs(net) < 1 ? '兩清' : n$(Math.abs(net))}</b></a></div>
    <div class="f3sec">每天<span>${DSEL === 'all' ? '點一天只看那天' : `只看 ${fmtD(DSEL)}・<button class="lnk" data-act="dsel" data-d="all">看全部</button>`}</span></div>
    <div class="f3bars">${all.map((d, i) => { const v = dayMine(c, d), n = ex0.filter(e => e.date === d).length; return `<button class="${DSEL === d ? 'on' : ''}${n ? '' : ' no'}" data-act="dsel" data-d="${d}" title="${fmtD(d)}（${wd(d)}）${n ? '・NT ' + n$(v) : ''}"><i style="height:${n ? Math.max(6, v / mx * 70) : 3}px"></i><span>${i < D.length ? 'D' + (i + 1) : '＋'}</span></button>`; }).join('')}</div>
    ${G.length ? `<div class="f3sec">分類</div>${G.map(([g, v]) => `<div class="f3cb"><em style="background:${ECOL[g] || '#9a8a76'}"></em><span>${esc(g || '未分類')}</span><b>${n$(v)}</b></div>`).join('')}` : ''}
    ${P.length ? `<div class="f3sec">跟每個人</div>${P.map(([u, v]) => `<div class="f3cb">${ava(u, 20)}<span>${esc(mInfo(u).name)}</span><b class="${v >= 1 ? 'pos' : v <= -1 ? 'neg' : ''}">${Math.abs(v) < 1 ? '兩清' : (v > 0 ? '+' : '−') + n$(Math.abs(v))}</b></div>`).join('')}<a class="f3lnk" href="#/t/${encodeURIComponent(cur.id)}/settle">去結算 ›</a>` : ''}</div>`;
  // 右：篩選列＋記一筆、時間線
  const cnt = f => ex0.filter(e => DSEL === 'all' || e.date === DSEL).filter(e => f === 'me' ? ePriv(e) : f === 'sh' ? !ePriv(e) : true).length;
  let R = `<div class="f3top"><div class="f3fl">${[['all', '全部'], ['me', '👤 只有我'], ['sh', '👥 分帳']].map(([k, tx]) => `<button class="${DFL === k ? 'on' : ''}" data-act="dfl" data-f="${k}">${tx} ${cnt(k)}</button>`).join('')}</div><button class="f3add" data-act="add"><i>＋</i>記一筆</button></div>`;
  if (!ex.length) R += `<div class="empty">${ex0.length ? '這個條件下沒有記帳。' : '還沒有任何一筆。<br>按右上角「＋ 記一筆」開始。'}</div>`;
  else { let last = ''; R += '<div class="f3tl">';
    for (const e of ex) { if (e.date !== last) { if (last) R += '</div></div>'; last = e.date; const i = D.indexOf(e.date);
      R += `<div class="f3dd"><div class="f3dn"><b>${fmtD(e.date)}</b><span>（${wd(e.date)}）${i >= 0 ? `・Day ${i + 1}` : ''}${e.date === t ? '・今天' : ''}</span><em>NT ${n$(ex.filter(x => x.date === e.date).reduce((a, x) => a + (c.mp[x.id] || 0), 0))}</em></div><div class="ecard">`; }
      R += eRow(e, c); }
    R += '</div></div></div>'; }
  R += LOCK;
  return head('花費記帳') + `<div class="f3">${L}<div class="f3r">${R}</div></div>`;
}

/* 記一筆／修改 */
let F = null;
function openExp(id, pre) {
  const L = memberList(); const D = days(cur.trip); const t = todayISO();
  const e = id && (cur.expenses || []).find(x => x.id === id);
  F = e ? { id, date: e.date, dates: eDates(e), title: e.title, icon: e.icon || '🧾', amount: String(e.amount), cur: e.cur, payer: e.payer, mode: e.mode, shares: { ...e.shares }, uses: +e.uses > 0 ? String(e.uses) : '', by: e.by, bg: eGroup(e), bid: bItem(e) ? bItem(e).id : '', priv: ePriv(e) }
    : { date: D.includes(t) ? t : (D[0] || t), dates: [D.includes(t) ? t : (D[0] || t)], title: '', icon: '🍽', amount: '', cur: 'JPY', payer: me.uid, mode: 'equal', shares: Object.fromEntries(L.map(m => [m.uid, 1])), bg: '', bid: '', priv: lastPriv() };
  if (!e && pre) { Object.assign(F, pre); F.priv = false; if (pre.bg && !pre.icon) F.icon = GICO[pre.bg] || F.icon; }   // 從預算項目記成實際：預算是大家的，預設跟別人分
  drawExp();
}
// 只有我／跟別人分：新增時記住上次選的（第一次預設只有我，比較不會不小心把私人花費給別人看到）
function lastPriv() { try { return localStorage.getItem('tt-priv') !== '0'; } catch (e) { return true; } }
const privSeg = () => `<div class="lab">這筆花費是</div><div class="pvc"><button data-act="priv" data-v="1" class="${F.priv ? 'on' : ''}"><i>👤</i><b>只有我</b><small>自己的花費，別人看不到</small></button><button data-act="priv" data-v="0" class="${F.priv ? '' : 'on'}"><i>👥</i><b>跟別人分</b><small>選誰先付、怎麼分</small></button></div>`;
// 記帳 ↔ 預算：每筆記帳存 bg（分類）＋ bid（預算項目 id，空＝「其他（只選分類）」）
const GICO = { 機票: '✈', 住宿: '🏨', 交通: '🚆', '門票・體驗': '🎫', 餐飲: '🍽', 其他: '💴' };
// 沒選過項目的記帳（舊資料）自動推：分類看圖示，項目看日期（預算名稱開頭的「2/13–14」包含記帳的第一天），或該分類只有一項
const ICOG = { '✈': '機票', '🏨': '住宿', '🚆': '交通', '🚗': '交通', '🚕': '交通', '🎫': '門票・體驗', '♨': '門票・體驗', '🍽': '餐飲', '🍣': '餐飲', '🍢': '餐飲', '🍜': '餐飲', '☕': '餐飲', '🍓': '餐飲', '🛍': '其他', '💴': '其他' };
function bRange(it) { const m = /(\d{1,2})\/(\d{1,2})/.exec(it.name || ''); if (!m) return null; const y = (cur.trip.start || '2027').slice(0, 4), a = `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; return [a, dNext(a, Math.max(1, bNights(it)) - 1)]; }
function bGuess(e) {
  const g = e.bg || ICOG[e.icon] || ''; if (!g) return { g: '', it: null };
  const L = (cur.budget || []).filter(x => x.g === g), d = e.date;
  let it = L.find(x => { const r = bRange(x); return r && d >= r[0] && d <= r[1]; }) || null;
  if (!it && !e.bg && L.filter(x => !x.opt).length === 1) it = L.find(x => !x.opt);
  return { g, it };
}
const bItem = e => { if (!e) return null; if (e.bid) return (cur.budget || []).find(x => x.id === e.bid) || null; return e.bg && e.bid === '' ? null : bGuess(e).it; };   // bid === ''：使用者選了「其他」，不再自動推
const eGroup = e => { const it = bItem(e); return it ? it.g : (e && (e.bg || (e.bid === undefined ? ICOG[e.icon] : ''))) || ''; };
const eAuto = e => e && !e.bid && e.bid !== '' && !!bItem(e);
function eLabel(e) { const it = bItem(e), g = eGroup(e); return it ? `${it.g}・${it.name}` : g ? `${g}・其他` : ''; }
const bGroups = () => BG.concat([...new Set((cur.budget || []).map(x => x.g))].filter(g => !BG.includes(g)));
// 主辦人新增時可以切「實際花了／預計要花」；預計＝預算項目，不用選誰付
// 主辦人才有：記一筆 ↔ 預計要花（預算項目）的切換，放在表單最上面一條提示列（和下面「只有我／跟別人分」長得不一樣，不會看成四選一）
const kindSeg = k => !isOwner() ? '' : k === 'real'
  ? `<button class="kbar" data-act="kind" data-k="plan"><i>📋</i><span><b>還沒花、只是想先記預算？</b>預計要花的會列在「花費」頁</span><u>改記預計 ›</u></button>`
  : `<button class="kbar g" data-act="kind" data-k="real"><i>🧾</i><span><b>已經付錢了？</b>改成記一筆實際花費</span><u>改記實際 ›</u></button>`;
function itemPick() {
  const its = (cur.budget || []).filter(x => x.g === F.bg).sort((a, b) => (a.order || 0) - (b.order || 0)), A = bActual();
  return `<div class="lab">花費項目<span class="small" style="font-weight:500;margin-left:6px">對到「花費」頁的哪一項</span></div>
  <div class="chips">${bGroups().map(g => `<button class="chip ${F.bg === g ? 'on' : ''}" data-act="bgp" data-g="${esc(g)}">${BICO[g] || '•'} ${esc(g)}</button>`).join('')}</div>
  ${F.bg ? `<select class="inp" id="fBid" style="margin-top:8px"><option value="">其他（只選分類，不對到項目）</option>${its.map(it => { const p = bAllNT(it), a = (A.byId[it.id] || {}).v || 0; return `<option value="${esc(it.id)}" ${F.bid === it.id ? 'selected' : ''}>${esc(it.name)}${p != null ? `（預計 ${nt(p)}${a ? `・已記 ${nt(a)}` : ''}）` : a ? `（已記 ${nt(a)}）` : ''}</option>`; }).join('')}</select>` : ''}`;
}
function drawExp() {
  const L = memberList(), D = days(cur.trip), c = calc();
  const amt = +F.amount || 0;
  const can = !F.id || F.by === me.uid || isOwner(), mineRec = !F.id || F.by === me.uid;
  let rows = '';
  if (F.mode === 'treat') rows = `<div class="small" style="margin-top:6px">這筆算 <b>${esc(mInfo(F.payer).name)}</b> 請客，只記在他身上，不分給其他人。</div>`;
  else {
    const sum = Object.values(F.shares).reduce((a, b) => a + (+b || 0), 0) || 1;
    rows = L.map(m => {
      const on = m.uid in F.shares; const s = F.shares[m.uid];
      const each = !on ? 0 : F.mode === 'amount' ? (+s || 0) : amt * (+s || 0) / sum;
      const inp = F.mode === 'equal' ? '' : `<input inputmode="decimal" data-sh="${esc(m.uid)}" value="${on ? esc(s) : ''}" placeholder="${F.mode === 'ratio' ? '份數' : '金額'}" ${on ? '' : 'disabled'}>`;
      return `<div class="shr"><button class="chip ${on ? 'on' : ''}" data-act="tog" data-u="${esc(m.uid)}">${ava(m.uid)}${esc(m.name)}</button><span></span>${inp}<b data-ea="${esc(m.uid)}" style="min-width:70px;text-align:right">${on ? money(each, F.cur) : '—'}</b></div>`;
    }).join('');
    if (F.mode === 'amount') rows += `<div class="small" style="margin-top:6px" id="fChk">${amtChk()}</div>`;
  }
  const tg = $('#sheet');
  tg.innerHTML = `<div class="grab"></div><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">${F.id ? '修改這筆' : '記一筆'}</b><button class="small" data-act="close">取消</button></div>
  ${F.id ? '' : kindSeg('real')}${mineRec ? privSeg() : ''}
  <div class="lab">金額</div><div class="amt"><input id="fAmt" inputmode="decimal" placeholder="0" value="${esc(F.amount)}"><div class="cur"><button data-act="cur" data-c="JPY" class="${F.cur === 'JPY' ? 'on' : ''}">日圓</button><button data-act="cur" data-c="TWD" class="${F.cur === 'TWD' ? 'on' : ''}">台幣</button></div></div>
  <div class="small" style="margin-top:4px" id="fConv">${convTxt()}</div>
  <div class="lab">名稱</div><input class="inp" id="fTitle" placeholder="例如：まぐろ館 午餐" value="${esc(F.title)}">
  ${itemPick()}
  <div class="lab">日期<span class="small" style="font-weight:500;margin-left:6px">可以勾好幾天（機票去回、住宿每一晚）</span></div>
  <button class="inp dbtn" data-act="dcal"><span>${esc(dTxt(F.dates))}</span><small>${F.dates.length > 1 ? F.dates.length + ' 天' : ''}</small><i>📅</i></button>
  ${F.priv ? `<div class="lock">🔒 <b>這筆只有你看得到</b>。不用選誰付、怎麼分，會算進你自己的花費，不會出現在結算。</div>` : `
  <div class="lab">誰先付的</div><div class="chips">${L.map(m => `<button class="chip ${F.payer === m.uid ? 'on' : ''}" data-act="payer" data-u="${esc(m.uid)}">${ava(m.uid)}${esc(m.name)}</button>`).join('')}</div>
  <div class="lab">怎麼分</div><div class="split">${[['equal', '平均'], ['ratio', '比例'], ['amount', '指定金額'], ['treat', '有人請客']].map(([k, t]) => `<button data-act="mode" data-m="${k}" class="${F.mode === k ? 'on' : ''}">${t}</button>`).join('')}</div>
  <div style="margin-top:4px">${rows}</div>
  <div class="lab">幾個人用<span class="small" style="font-weight:500;margin-left:6px">花費頁的每人金額用這個算，不影響結算</span></div>
  <div class="uses"><input class="inp" id="fUses" inputmode="numeric" placeholder="${eSh(F)} 人（和分帳一樣）" value="${+F.uses > 0 ? esc(F.uses) : ''}"><span>人</span></div>
  ${visBox()}`}
  <div class="err" id="ferr"></div>
  ${can ? `<button class="btn" data-act="save">存檔</button>${F.id ? '<button class="btn s" data-act="del">刪除這筆</button>' : ''}` : '<div class="small" style="margin-top:12px">這筆是別人記的，只有記帳的人或主辦人能改。</div>'}`;
  $('#dim').hidden = false;
  tg.oninput = ev => { if (ev.target.id === 'fAmt' || ev.target.dataset.sh) liveExp(); };
  tg.onchange = ev => { if (ev.target.id !== 'fBid') return; readExp(); const it = (cur.budget || []).find(x => x.id === F.bid); if (it && !F.title.trim()) F.title = it.name; drawExp(); };
}
// 跟別人分：列出存檔後看得到這筆的人
function visBox() {
  const sh = F.mode === 'treat' ? { [F.payer]: 1 } : F.shares, V = mkVis({ by: F.by || me.uid, payer: F.payer, shares: sh }), no = memberList().filter(m => !V.includes(m.uid));
  return `<div class="visbox">👁 <b>看得到這筆的人：${V.map(u => esc(mInfo(u).name)).join('、')}</b><br>＝記帳的人＋付錢的人＋有分到的人${hasFams() ? '，再加上他們的家人' : ''}。${no.length ? no.map(m => esc(m.name)).join('、') + ' 看不到。' : ''}</div>`;
}
// 日期（可複選）：expenses 存 dates（排序好的陣列）＋ date＝第一天（排序、每日小計、舊版相容）
function eDates(e) { if (Array.isArray(e.dates) && e.dates.length) return e.dates.slice().sort(); if (e.date2 && e.date2 > e.date) { const o = []; for (let d = e.date; d <= e.date2; d = dNext(d, 1)) o.push(d); return o; } return [e.date]; }
function dNext(d, n) { const t = new Date(d + 'T12:00:00'); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10); }
// 「2/11–2/13、2/17」：連續的日期合成一段
function dTxt(L, wdOn = true) { L = (L || []).slice().sort(); if (!L.length) return '選日期'; const seg = []; let a = L[0], b = L[0];
  for (const d of L.slice(1).concat([null])) { if (d && d === dNext(b, 1)) { b = d; continue; } seg.push(a === b ? fmtD(a) + (wdOn && L.length === 1 ? `（${wd(a)}）` : '') : `${fmtD(a)}–${fmtD(b)}`); if (d) a = b = d; }
  return seg.join('、'); }
let CAL = null;   // 月曆：{m:'YYYY-MM', sel:[...]}
function openCal() { CAL = { m: (F.dates[0] || todayISO()).slice(0, 7), sel: F.dates.slice() }; drawCal(); }
function drawCal() {
  let el = $('#calp'); if (!el) { el = document.createElement('div'); el.id = 'calp'; el.className = 'calp'; document.body.appendChild(el); }
  const [y, m] = CAL.m.split('-').map(Number), first = new Date(y, m - 1, 1, 12), nd = new Date(y, m, 0).getDate(), D = days(cur.trip), today = todayISO();
  let cells = ''; for (let i = 0; i < first.getDay(); i++) cells += '<span></span>';
  for (let d = 1; d <= nd; d++) { const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, on = CAL.sel.includes(iso);
    cells += `<button data-act="cald" data-d="${iso}" class="${on ? 'on' : ''}${D.includes(iso) ? ' trip' : ''}${iso === today ? ' td' : ''}">${d}${on ? '<i>✓</i>' : ''}</button>`; }
  el.innerHTML = `<div class="cal"><div class="calh"><button data-act="calm" data-d="-1" aria-label="上個月">‹</button><b>${y} 年 ${m} 月</b><button data-act="calm" data-d="1" aria-label="下個月">›</button></div>
    <div class="calw">${'日一二三四五六'.split('').map(x => `<span>${x}</span>`).join('')}</div><div class="calg">${cells}</div>
    <div class="calf"><span>${CAL.sel.length ? `已選 ${CAL.sel.length} 天：${esc(dTxt(CAL.sel, false))}` : '至少選一天'}</span>${D.length ? '<em>底色＝行程期間</em>' : ''}</div>
    <div class="calb"><button class="btn s" data-act="calx">取消</button><button class="btn" data-act="calok" ${CAL.sel.length ? '' : 'disabled'}>完成</button></div></div>`;
}
function closeCal() { CAL = null; const el = $('#calp'); if (el) el.remove(); }
function convTxt() { const r = calc().rate; return F.cur === 'JPY' ? '≈ ' + nt((+F.amount || 0) / r) + `（匯率 1：${r}，可在結算頁改）` : ''; }
function amtChk() { const s = Object.values(F.shares).reduce((a, b) => a + (+b || 0), 0), amt = +F.amount || 0; return `指定金額合計 ${money(s, F.cur)}／這筆 ${money(amt, F.cur)}${Math.abs(s - amt) > .5 ? '　<b style="color:var(--bad)">對不上</b>' : '　✓'}`; }
function liveExp() {
  readExp(); const amt = +F.amount || 0; const sum = Object.values(F.shares).reduce((a, b) => a + (+b || 0), 0) || 1;
  document.querySelectorAll('[data-ea]').forEach(b => { const u = b.dataset.ea; if (!(u in F.shares)) return; const s = +F.shares[u] || 0; b.textContent = money(F.mode === 'amount' ? s : amt * (F.mode === 'equal' ? 1 : s) / (F.mode === 'equal' ? Object.keys(F.shares).length || 1 : sum), F.cur); });
  const c = $('#fConv'); if (c) c.textContent = convTxt(); const k = $('#fChk'); if (k) k.innerHTML = amtChk();
}
function readExp() { const a = $('#fAmt'), t = $('#fTitle'), b = $('#fBid'), us = $('#fUses'); if (b) F.bid = b.value; if (us) F.uses = us.value.replace(/\D/g, ''); if (a) F.amount = a.value.replace(/[^\d.]/g, ''); if (t) F.title = t.value; F.dates = (F.dates || [F.date]).slice().sort(); F.date = F.dates[0]; document.querySelectorAll('[data-sh]').forEach(i => { if (i.dataset.sh in F.shares) F.shares[i.dataset.sh] = i.value.replace(/[^\d.]/g, ''); }); }
async function saveExp() {
  readExp(); const amt = +F.amount; const err = $('#ferr');
  if (!(amt > 0)) return err.textContent = '請輸入金額';
  if (!F.title.trim()) return err.textContent = '請輸入名稱';
  if (!F.bg) return err.textContent = '請選這筆是哪一類花費';
  let shares = {};
  if (F.priv) { F.payer = F.by || me.uid; F.mode = 'equal'; F.uses = ''; shares = { [F.payer]: 1 }; }
  else if (F.mode === 'treat') shares = { [F.payer]: 1 };
  else {
    for (const [u, s] of Object.entries(F.shares)) shares[u] = F.mode === 'equal' ? 1 : (+s || 0);
    shares = Object.fromEntries(Object.entries(shares).filter(([, v]) => v > 0));
    if (!Object.keys(shares).length) return err.textContent = '至少要有一個人分';
    if (F.mode === 'amount') { const s = Object.values(shares).reduce((a, b) => a + b, 0); if (Math.abs(s - amt) > .5) return err.textContent = '指定金額加起來要等於這筆的金額'; }
  }
  const data = { date: F.dates[0], dates: F.dates, date2: null, title: F.title.trim(), icon: F.icon, amount: amt, cur: F.cur, payer: F.payer, mode: F.mode, shares, uses: +F.uses > 0 ? +F.uses : 0, bg: F.bg, bid: F.bid || '', by: F.by || me.uid, at: F.id ? (cur.expenses.find(x => x.id === F.id) || {}).at || Date.now() : Date.now() };
  data.vis = mkVis(data);   // 看得到這筆的人（規則只讓 vis 裡的人讀）
  if (!F.id) { try { localStorage.setItem('tt-priv', F.priv ? '1' : '0'); } catch (e) {} }
  bg(F.id ? api.set(cur.id, 'expenses', F.id, data) : api.add(cur.id, 'expenses', data)); closeSheet(); toast(navigator.onLine === false ? '已存在手機，連上網路後自動同步' : '已存檔');
}
// 寫入不等伺服器回應（離線時會一直等），失敗才跳提示
function bg(p) { Promise.resolve(p).catch(e => { toast(errMsg(e)); console.error(e); }); }
(function sheetSwipe() {
  const sh = document.getElementById('sheet'); if (!sh) return; let y0 = null, dy = 0, on = false;
  sh.addEventListener('touchstart', e => { if (sh.scrollTop > 0 || e.touches.length > 1 || e.target.closest('.lst, iframe, .lpv')) { y0 = null; return; } y0 = e.touches[0].clientY; dy = 0; on = false; }, { passive: true });
  sh.addEventListener('touchmove', e => { if (y0 == null) return; dy = e.touches[0].clientY - y0;
    if (!on && (dy < 6 || sh.scrollTop > 0)) { if (dy < 0) y0 = null; return; }
    on = true; e.preventDefault(); sh.classList.add('dragging'); sh.style.transform = `translateY(${Math.max(0, dy * .9)}px)`; }, { passive: false });
  sh.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; sh.classList.remove('dragging'); if (!on) return;
    if (dy > 100) { sh.style.transform = 'translateY(110%)'; setTimeout(() => { closeSheet(); sh.style.transform = ''; }, 200); } else sh.style.transform = ''; on = false; });
})();
function closeSheet() { closeCal(); $('#dim').hidden = true; F = null; RF = null; if (B) B.f = null; }

/* 結算：只算我跟每個人之間（兩個人都看得到的記帳互相抵掉），看不到別人之間的帳 */
function pairLines(u, net) {   // 明細：「おでん 妹妹的份 420 ＋ 咖啡 妹妹的份 130 − 柚木の郷 你的份 240」
  const sg = net >= 0 ? 1 : -1, L = (calc().pd[u] || []);
  return L.map((x, i) => { const pos = x.v * sg >= 0, lab = x.s ? (x.v > 0 ? '你已轉給他' : '他已轉給你') : `${x.e.title} ${x.who === me.uid ? '你' : mInfo(x.who).name}的份`;
    return `${i ? (pos ? ' ＋ ' : ' − ') : pos ? '' : '− '}${esc(lab)} ${Math.round(Math.abs(x.v)).toLocaleString('en-US')}`; }).join('');
}
function hhLines(k, net) {   // 家庭明細：「COMPASS STAY 叔叔的份 3,000 ＋ … − 踊子 你的份 1,200」
  const sg = net >= 0 ? 1 : -1, L = (calc().hd[k] || []);
  return L.map((x, i) => { const pos = x.v * sg >= 0, lab = x.s ? `${mInfo(x.s.from).name} 轉給 ${mInfo(x.s.to).name}` : `${x.e.title} ${x.who === me.uid ? '你' : mInfo(x.who).name}的份（${mInfo(x.e.payer).name} 付）`;
    return `${i ? (pos ? ' ＋ ' : ' − ') : pos ? '' : '− '}${esc(lab)} ${Math.round(Math.abs(x.v)).toLocaleString('en-US')}`; }).join('');
}
const SV = () => { try { return localStorage.getItem('tt-sv') || 'fam'; } catch (e) { return 'fam'; } };
function pSettle() {
  const c = calc(), L = memberList().filter(m => m.uid !== me.uid), fam = hasFams() && SV() === 'fam';
  let h = head('結算'), A = '', B = '';
  if (hasFams()) A += `<div class="seg sv"><button data-act="sv" data-v="fam" class="${fam ? 'on' : ''}">🏠 依家庭</button><button data-act="sv" data-v="one" class="${fam ? '' : 'on'}">👤 依個人</button></div>`;
  A += `<div class="rate"><span>匯率　1 台幣 ＝ <input id="rate" inputmode="decimal" value="${esc(c.rate)}"> 日圓</span><button class="lnk" data-act="rate">更新</button></div>`;
  if (fam) {
    const mine = hhMembers(c.myH), K = [...new Set(memberList().map(m => hhOf(m.uid)))].filter(k => k !== c.myH && c.hd[k]).map(k => [k, c.hh[k] || 0]).sort((a, b) => b[1] - a[1]), due = K.filter(x => Math.abs(x[1]) >= 1);
    // 記轉帳：我跟對方家裡跟我帳最多的那個人之間（每筆轉帳仍是兩個人之間，家人都看得到）
    const rep = k => { const M = hhMembers(k); return M.slice().sort((a, b) => Math.abs(c.pair[b] || 0) - Math.abs(c.pair[a] || 0))[0] || M[0]; };
    A += `<div class="card"><div style="font-weight:800;margin-bottom:4px">${K.length ? `${esc(hhName(c.myH))}${mine.length > 1 ? '' : '（我）'}跟每一家之間的帳${due.length ? '' : '：都兩清了 🎉'}` : '還沒有跨家庭的帳'}</div>
      <div class="small">同一家人之間的帳不算；兩家之間互相抵掉。我家：${mine.map(u => esc(mInfo(u).name)).join('、')}。</div>
      ${K.map(([k, v]) => { const s = Math.abs(v) < 1 ? 0 : v > 0 ? 1 : -1, nm = esc(hhName(k)), M = hhMembers(k), r = rep(k);
        return `<div class="pr"><div class="h"><span class="hav">${M.slice(0, 3).map(u => ava(u, 26)).join('')}</span><div class="t">${s > 0 ? `${nm} 要給我家` : s < 0 ? `我家要給 ${nm}` : `${nm}・兩清 ✓`}<div class="small" style="font-weight:400">${M.map(u => esc(mInfo(u).name)).join('、')}</div></div>${s ? `<div class="v">${nt(Math.abs(v))}<div class="small" style="font-weight:400">≈ ${yen(Math.abs(v) * c.rate)}</div></div><button class="sbtn" data-act="paid" data-f="${esc(s > 0 ? r : me.uid)}" data-t="${esc(s > 0 ? me.uid : r)}" data-a="${Math.round(Math.abs(v))}">${s > 0 ? '已收到' : '已付給他們'}</button>` : ''}</div><div class="d">明細：${hhLines(k, v)}</div></div>`; }).join('')}</div>`;
  } else {
  const P = L.filter(m => c.pd[m.uid]).map(m => [m.uid, c.pair[m.uid] || 0]).sort((a, b) => b[1] - a[1]), due = P.filter(x => Math.abs(x[1]) >= 1);
  A += `<div class="card"><div style="font-weight:800;margin-bottom:4px">${P.length ? `我跟每個人之間的帳${due.length ? '' : '：都兩清了 🎉'}` : '還沒有跟別人分的帳'}</div><div class="small">只算你和對方都有分到的記帳，兩人之間互相抵掉。收到錢按「已收到」、付完按「已付給他」，這筆紀錄只有你們兩個${hasFams() ? '（和你們的家人）' : ''}看得到。</div>
    ${P.map(([u, v]) => { const s = Math.abs(v) < 1 ? 0 : v > 0 ? 1 : -1, nm = esc(mInfo(u).name);
      return `<div class="pr"><div class="h">${ava(u)}<div class="t">${s > 0 ? `${nm} 要給你` : s < 0 ? `你要給 ${nm}` : `${nm}・兩清 ✓`}</div>${s ? `<div class="v">${nt(Math.abs(v))}<div class="small" style="font-weight:400">≈ ${yen(Math.abs(v) * c.rate)}</div></div><button class="sbtn" data-act="paid" data-f="${esc(s > 0 ? u : me.uid)}" data-t="${esc(s > 0 ? me.uid : u)}" data-a="${Math.round(Math.abs(v))}">${s > 0 ? '已收到' : '已付給他'}</button>` : ''}</div><div class="d">明細：${pairLines(u, v)}</div></div>`; }).join('')}</div>`;
  }
  const S = (cur.settles || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0));
  if (S.length) A += `<div class="day"><span>已付的轉帳</span></div><div class="card">${S.map(s => `<div class="tr">${ava(s.from)}<span class="arr">→</span>${ava(s.to)}<div class="v">${nt(s.amount)}<div class="small" style="font-weight:400">${esc(mInfo(s.from).name)} → ${esc(mInfo(s.to).name)}</div></div><button class="small" data-act="unpaid" data-id="${esc(s.id)}">取消</button></div>`).join('')}</div>`;
  const b = c.bal[me.uid] || 0;
  B += `<div class="day"><span>我的合計</span></div><div class="card"><div class="pc">${ava(me.uid)}<div><div class="n">${esc(me.name)}（我）</div><div class="m">先付 ${nt(c.paid[me.uid] || 0)}・我的份 ${nt(c.own + c.shd)}（自己的 ${nt(c.own)}）</div></div><div class="bal ${b >= 0 ? 'posd' : 'negd'}">${Math.abs(b) < 1 ? '兩清' : (b > 0 ? '+' : '−') + Math.round(Math.abs(b)).toLocaleString()}</div></div></div>`;
  B += `<div class="small" style="margin:6px 20px">看不到別人之間的帳（例如另外兩個人分的），所以不顯示全團的轉帳。「有人請客」的帳只算在請客的人身上。<button class="lnk" data-act="csv">匯出我的帳（CSV）</button></div>`;
  return h + cols(A, B);
}
function csv() {   // 只有自己看得到的記帳
  const c = calc(); const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  const rows = [['日期', '名稱', '金額', '幣別', '台幣', '誰付', '分法', '分攤', '我的份（台幣）']];
  for (const e of (cur.expenses || []).slice().sort((a, b) => a.date.localeCompare(b.date)))
    rows.push([eDates(e).join(' '), e.title, e.amount, e.cur === 'TWD' ? '台幣' : '日圓', Math.round(c.toNT(+e.amount, e.cur)), mInfo(e.payer).name, ePriv(e) ? '只有我' : { equal: '平均', ratio: '比例', amount: '指定金額', treat: '請客' }[e.mode], Object.entries(e.shares || {}).map(([u, s]) => mInfo(u).name + ':' + s).join(' '), Math.round(c.mp[e.id] || 0)]);
  rows.push([]); rows.push(['對象', '台幣（正＝對方要給我）']);
  memberList().filter(m => m.uid !== me.uid && c.pd[m.uid]).forEach(m => rows.push([m.name, Math.round(c.pair[m.uid] || 0)]));
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = cur.trip.title + '-' + me.name + '的記帳.csv'; a.click();
}

/* 預算（出發前的預估花費）：只有成員看得到，只有主辦人能改。
   每項 {g 分組, name, note, amt(null＝未知), cur 'NT'|'JPY', mode, rooms, approx, opt(選項不計入), order}
   mode：total 總價÷人數、pp 每人單價×人數、room 每間×間數÷人數。人數＝trip.ppl（主辦人設定，預設 4）。 */
const BG = ['機票', '住宿', '交通', '門票・體驗', '餐飲', '其他', '選項'];
let B = null;
const pplOf = () => Math.max(1, +(cur.trip && cur.trip.ppl) || 4);
// 人數：每一項自己填（ppl），沒填用行程的預設人數
const bPpl = it => Math.max(1, +it.ppl || pplOf());
function bPer(it) { const v = it.amt; if (v == null || v === '') return null; const n = bPpl(it); return it.mode === 'pp' ? +v : it.mode === 'room' ? v * (+it.rooms || 1) / n : v / n; }
function bAll(it) { const v = it.amt; if (v == null || v === '') return null; const n = bPpl(it); return it.mode === 'pp' ? v * n : it.mode === 'room' ? v * (+it.rooms || 1) : +v; }
const bMoney = (v, c) => v == null ? '' : money(v, c === 'NT' ? 'TWD' : 'JPY');
// 晚數：有填 nights 用 nights；住宿組沒填時從說明裡的「N 晚」讀（舊資料也能顯示每人每晚）
function bNights(it) { if (+it.nights > 0) return +it.nights; if (it.g !== '住宿') return 0; const m = /(\d+)\s*晚/.exec(it.note || ''); if (m) return +m[1];
  const r = /(\d{1,2})\/(\d{1,2})\s*[–\-～~]\s*(?:\d{1,2}\/)?(\d{1,2})/.exec(it.name || ''); if (r && +r[3] >= +r[2]) return +r[3] - +r[2] + 1; // 名稱「2/15–16」＝住 15、16 兩晚
  return /^\s*\d{1,2}\/\d{1,2}(?!\s*[–\-～~])/.test(it.name || '') ? 1 : 0; }
function bNightTxt(it) { const p = bPer(it), n = bNights(it); return p != null && n > 0 && +it.amt !== 0 ? `每人每晚 ${bMoney(p / n, it.cur)}` : ''; }
function bHow(it) { const n = bPpl(it); return it.mode === 'pp' ? `每人價 × ${n} 人` : it.mode === 'room' ? `每間 × ${+it.rooms || 1} 間 ÷ ${n} 人` : `總價 ÷ ${n} 人`; }
function bSum(list) { const per = { NT: 0, JPY: 0 }, all = { NT: 0, JPY: 0 }; let u = 0; for (const it of list) { const p = bPer(it); if (p == null) { u++; continue; } per[it.cur] += p; all[it.cur] += bAll(it); } return { per, all, u }; }
// 預計（全體、換成台幣）與實際（記帳）：實際依 bid 對到項目；對不到的依 bg 歸到分類的「（沒對到項目）」，沒分類的歸「未分類」
function bPerNT(it) { const v = bPer(it); return v == null ? null : it.cur === 'NT' ? v : v / (+cur.trip.rate || 4.8); }
const eSh = e => e.mode === 'treat' ? 1 : Math.max(1, Object.keys(e.shares || {}).length);   // 結算上幾個人分
const eN = e => +e.uses > 0 ? +e.uses : eSh(e);   // 花費頁的每人＝金額 ÷ 幾個人用（有填用填的，沒填＝分帳人數）
function bAllNT(it) { const v = bAll(it); return v == null ? null : it.cur === 'NT' ? v : v / (+cur.trip.rate || 4.8); }
function bActual() {
  const c = calc(), byId = {}, loose = {};
  for (const e of cur.expenses || []) { const v = c.toNT(+e.amount || 0, e.cur), it = bItem(e);
    if (it) { const o = byId[it.id] = byId[it.id] || { v: 0, n: 0, L: [] }; o.v += v; o.n++; o.L.push(e); } else { const g = eGroup(e); (loose[g] = loose[g] || []).push(e); } }
  return { byId, loose, toNT: c.toNT, total: c.total };
}
function bTxt(o) { const t = []; if (o.NT) t.push(nt(o.NT)); if (o.JPY) t.push(yen(o.JPY)); return t.join(' ＋ ') || '—'; }
const BICO = { 機票: '✈️', 住宿: '🛏', 交通: '🚆', '門票・體驗': '🎟', 餐飲: '🍜', 其他: '📦', 選項: '✨' };
const BCOL = ['#2b4c7e', '#c67139', '#56633f', '#b2622d', '#8a3f5c', '#7a8a5e', '#3f6fa8'];
const BOPEN = {};   // 明細展開的分組（只存在這次開啟）；手機、電腦都預設收起來
const bOpen = g => !!BOPEN[g];
// 每人每晚長條：住宿項目依名稱的起始日期攤成一晚一根；讀不到日期的排在後面
function bNightBars(L, rate, eff) {
  const toNT = (v, c) => c === 'NT' ? v : v / rate, bars = [], hotels = [];
  for (const it of L.filter(x => x.g === '住宿')) {
    const E = eff && eff(it); if (it.opt && !E) continue;
    const n = bNights(it), p = E ? E.v : bPer(it); if (!n || p == null || (!E && +it.amt === 0)) continue;
    const lab = E ? E.lab : (it.name || '').replace(/^[\s\d/–\-～~（）()一二三四五六日・]+/, '').replace(/（.*?）|\(.*?\)/g, '').trim() || it.name;
    if (!hotels.includes(lab)) hotels.push(lab);
    const d = /(\d{1,2})\/(\d{1,2})/.exec(it.name || '');
    for (let i = 0; i < n; i++) bars.push({ m: d ? +d[1] : 99, dd: d ? +d[2] + i : 99, v: E ? p / n : toNT(p / n, it.cur), lab, ord: it.order || 0 });
  }
  bars.sort((x, y) => x.m - y.m || x.dd - y.dd || x.ord - y.ord);
  return { bars, hotels };
}
function pBudget() {
  const own = isOwner(), L = (cur.budget || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0)), n = pplOf(), rate = +cur.trip.rate || 4.8;
  let h = head('花費預算');
  if (cur.bErr) return h + `<div class="empty">預算還讀不到。<br>${own ? '請到 Firebase 主控台把最新的 firestore.rules 貼上並發布（多了「預算」的權限）。' : '主辦人還在設定，晚點再來看。'}</div>`;
  const rateH = `<div class="rate"><span>預設人數<small style="display:block;font-size:11px;color:var(--mute)">新增項目先帶這個，每一項可以自己改</small></span>${own ? `<span class="ppl"><button data-act="ppl" data-d="-1">−</button><b>${n} 人</b><button data-act="ppl" data-d="1">＋</button></span>` : `<b>${n} 人</b>`}</div>`;
  if (!WIDE) h += rateH;
  if (!L.length) return h + (WIDE ? rateH : '') + (own ? `<div class="empty">還沒有預算項目。<br><button class="btn" data-act="bimport" id="bimp" hidden>匯入行程網站原本的預估</button><button class="btn s" data-act="badd">＋ 自己新增一項</button></div>` : `<div class="empty">主辦人還沒填預算。</div>`) + (own ? (setTimeout(bSeedCheck, 0), '') : '');
  // 有記帳的項目改用記帳（名稱、金額都照記的），預計金額不再顯示；沒記帳的才用預計
  // 每人＝每一項自己的人數：預計項目用它的「幾個人分」，記帳用那一筆實際分的人數
  const AC = bActual(), recs = it => (AC.byId[it.id] || {}).L || [], aOf = it => (AC.byId[it.id] || {}).v || 0;
  // 我的份：有分到才算（金額 ÷ 幾個人用）；看得到但沒分到（例如幫別人記的）算 0
  const rPer = e => (me.uid in (e.shares || {})) ? AC.toNT(+e.amount || 0, e.cur) / eN(e) : 0, lz = g => AC.loose[g] || [];
  const lsum = g => lz(g).reduce((s, e) => s + AC.toNT(+e.amount || 0, e.cur), 0), lper = g => lz(g).reduce((s, e) => s + rPer(e), 0);
  const effAll = it => recs(it).length ? aOf(it) : bAllNT(it), effPer = it => recs(it).length ? recs(it).reduce((s, e) => s + rPer(e), 0) : bPerNT(it);
  const incl = it => !it.opt || recs(it).length > 0;
  const gTot = g => L.filter(x => x.g === g && incl(x)).reduce((s, it) => s + (effAll(it) || 0), 0) + lsum(g);
  const gPer = g => L.filter(x => x.g === g && incl(x)).reduce((s, it) => s + (effPer(it) || 0), 0) + lper(g);
  const unk = L.filter(it => incl(it) && !recs(it).length && bAllNT(it) == null).length, LG = Object.keys(AC.loose);
  const AT = AC.total, T = L.filter(incl).reduce((s, it) => s + (effAll(it) || 0), 0) + LG.reduce((s, g) => s + lsum(g), 0), pct = T ? AT / T * 100 : 0;
  const TP = L.filter(incl).reduce((s, it) => s + (effPer(it) || 0), 0) + LG.reduce((s, g) => s + lper(g), 0);
  const AP = (cur.expenses || []).reduce((s, e) => s + rPer(e), 0), APo = (cur.expenses || []).filter(ePriv).reduce((s, e) => s + rPer(e), 0), mpct = TP ? AP / TP * 100 : 0;
  let A = WIDE ? rateH : '', B = '';
  A += `<div class="sum bsum"><div class="k">我大約要準備</div><div class="v">${nt(TP)}</div>
    <div class="k" style="margin-top:3px">共同項目我的份 ${nt(TP - APo)} ＋ 我自己的花費 ${nt(APo)}${unk ? `・另有 ${unk} 項金額未知` : ''}</div>
    <div class="k" style="margin-top:2px">預算是全團共用、主辦人編輯；記帳只算你看得到的、你的那一份</div></div>`;
  A += `<div class="bprog"><div class="hd"><b>我已記帳 ${nt(AP)}</b><span>／我大約要準備 ${nt(TP)}</span></div>
    <div class="t"><i style="width:${Math.min(100, mpct).toFixed(1)}%"></i></div>
    <p>${Math.round(mpct)}%・分帳我的份 ${nt(AP - APo)}＋自己的 ${nt(APo)}・還沒記帳的預計 ${nt(Math.max(0, TP - AP))}</p>
    <p class="s">記過帳的項目改用記帳的名稱與金額，還沒記的才用預計。記帳時挑「花費項目」就會對到這裡。選項有記帳才算進合計。</p></div>`;
  const groups = BG.concat([...new Set(L.map(x => x.g).concat(Object.keys(AC.loose).filter(Boolean)))].filter(g => !BG.includes(g))).filter(g => L.some(x => x.g === g) || (AC.loose[g] || []).length);
  // 各類每人花費長條（台幣）
  const gs = groups.filter(g => g !== '選項').map((g, i) => ({ g, v: gPer(g), c: BCOL[i % BCOL.length] }));
  const mx = Math.max(1, ...gs.map(x => x.v));
  A += `<div class="bbars">${gs.map(x => `<div class="bb"><b>${esc(x.g)}</b><div class="t"><i style="width:${Math.max(x.v ? 3 : 0, x.v / mx * 100).toFixed(1)}%;background:${x.c}"></i></div><span>${x.v ? Math.round(x.v).toLocaleString('en-US') : '—'}</span></div>`).join('')}
    <div class="bbn">我的份・台幣（日圓 ÷ ${rate}）・有記帳的用實際</div></div>`;
  // 每人每晚住宿（有記帳的用記帳金額與名稱）
  const NB = bNightBars(L, rate, it => recs(it).length ? { v: effPer(it), lab: recs(it)[0].title } : null);
  if (NB.bars.length) {
    const nmx = Math.max(...NB.bars.map(x => x.v)), avg = NB.bars.reduce((a, x) => a + x.v, 0) / NB.bars.length, col = l => BCOL[NB.hotels.indexOf(l) % BCOL.length];
    const top = NB.bars.reduce((a, x) => x.v > a.v ? x : a, NB.bars[0]);
    A += `<div class="bnight"><b>每人每晚住宿</b><p>${NB.bars.length} 晚・平均 ${nt(avg)}／晚${NB.hotels.length > 1 ? `・最貴：${esc(top.lab)}` : ''}</p>
      <div class="nc" style="grid-template-columns:repeat(${NB.bars.length},1fr)">${NB.bars.map(x => `<div><em>${Math.round(x.v).toLocaleString('en-US')}</em><i style="height:${Math.max(4, x.v / nmx * 92).toFixed(0)}px;background:${col(x.lab)}"></i><small>${x.m < 99 ? x.m + '/' + x.dd : ''}</small></div>`).join('')}</div>
      <div class="lg">${NB.hotels.map(l => `<span><i style="background:${col(l)}"></i>${esc(l)}</span>`).join('')}</div></div>`;
  }
  if (WIDE && own) B += `<div class="whd"><b>明細</b><span>點分類展開・點項目可修改</span><button class="lnk" data-act="badd">＋ 新增項目</button></div>`;
  // 明細：每類一張卡，點開才列項目
  for (const g of groups) {
    const G = L.filter(x => x.g === g), opt = g === '選項', on = bOpen(g), LZ = AC.loose[g] || [];
    const gA = G.reduce((s, it) => s + recs(it).reduce((a, e) => a + rPer(e), 0), 0) + lper(g), left = G.filter(it => incl(it) && !recs(it).length), gU = left.filter(it => bAllNT(it) == null).length, gT = gTot(g), gP = gPer(g);
    const sub = [];
    if (gA) sub.push(`<span class="ga">我已記帳 ${nt(gA)}</span>`);
    if (left.length) sub.push(`${left.length} 項還沒記`); if (gU) sub.push(`${gU} 項未知`); if (opt) sub.push('去了才算');
    if (g === '住宿' && NB.bars.length) sub.push(`共 ${NB.bars.length} 晚`);
    B += `<div class="bcard${opt ? ' opt' : ''}${on ? ' on' : ''}"><button class="bch" data-act="btog" data-g="${esc(g)}"><i>${BICO[g] || '•'}</i><div><b>${esc(g)}</b><small>${sub.join('・') || `${G.length} 項`}</small></div><div class="r">${gT ? nt(gP) : '—'}${gT ? `<small>全體 ${nt(gT)}</small>` : ''}</div><span class="ar">${on ? '⌄' : '›'}</span></button>`;
    if (on) for (const it of G) {
      const R = recs(it);
      if (R.length) {   // 記過帳：只列記的那幾筆
        const ni = g === '住宿' ? bNights(it) : 0, pn = ni ? effPer(it) / ni : 0;
        B += R.map((e, j) => bRow(e, AC, j === 0 && pn ? `每人每晚 ${nt(pn)}${R.length > 1 ? `（${R.length} 筆合計）` : ''}` : '')).join('');
        continue;
      }
      const unk = it.amt == null || it.amt === '', free = +it.amt === 0 && !unk, ap = it.approx ? '約 ' : '', ni = bNights(it), nTxt = bNightTxt(it);
      const meta = [ni && g === '住宿' ? `${ni} 晚` : '', esc(it.note), unk || free ? '' : bHow(it)].filter(Boolean).join('・');
      const right = (unk ? '<span class="unk">未知</span>' : free ? '<b>免費</b>' : `<b>${ap}${bMoney(bPer(it), it.cur)}</b><small>全體 ${bMoney(bAll(it), it.cur)}</small>`) + '<small class="act no">預計・還沒記帳</small>';
      B += `<${own ? 'button' : 'div'} class="bit"${own ? ` data-act="bedit" data-id="${esc(it.id)}"` : ''}><div><b>${esc(it.name)}</b>${meta ? `<span>${meta}</span>` : ''}${nTxt ? `<em>${nTxt}</em>` : ''}</div><div class="r">${right}</div></${own ? 'button' : 'div'}>`;
    }
    if (on) B += LZ.map(e => bRow(e, AC, '', true)).join('');
    B += `</div>`;
  }
  const UN = AC.loose[''] || [];
  if (UN.length) { const on = bOpen('未分類'), v = lsum('');
    B += `<div class="bcard un${on ? ' on' : ''}"><button class="bch" data-act="btog" data-g="未分類"><i>❔</i><div><b>未分類</b><small>${UN.length} 筆記帳沒選花費項目・點一筆補上</small></div><div class="r">${nt(UN.reduce((s, e) => s + rPer(e), 0))}<small>全體 ${nt(v)}</small></div><span class="ar">${on ? '⌄' : '›'}</span></button>${on ? UN.map(e => bRow(e, AC, '', true)).join('') : ''}</div>`; }
  B += `<div class="small" style="margin:8px 20px">${own ? '點分類展開明細，點任一項可以修改金額與計算方式。' : '點分類展開明細；只有主辦人能修改預算。'}記過帳的項目點了會打開那一筆記帳。</div>`;
  h += cols(A, B);
  if (own && !WIDE) h += `<button class="fab" data-act="badd">＋ 新增項目</button>`;
  return h;
}
// 記帳那一筆當成花費的一列：名稱、金額照記的（loose＝沒對到預算項目）
function bRow(e, AC, em, loose) { const v = AC.toNT(+e.amount || 0, e.cur), n = eN(e), pv = ePriv(e), inn = me.uid in (e.shares || {});
  return `<button class="bit br${loose ? ' bx' : ''}" data-act="edit" data-id="${esc(e.id)}"><div><b><i class="bri">${esc(e.icon || '🧾')}</i>${esc(e.title)}</b><span>${esc(dTxt(eDates(e), false))}・${pv ? '👤 只有我' : `${esc(mInfo(e.payer).name)} 付・${+e.uses > 0 ? `${n} 人用` : `${n} 人分`}${inn ? '' : '・我沒分到'}`}・${loose ? '沒對到預算項目' : eAuto(e) ? '記帳（自動對到）' : '記帳'}</span>${em ? `<em>${em}</em>` : ''}</div><div class="r"><b>${inn ? nt(v / n) : '—'}</b><small>${pv ? '' : '全體 '}${e.cur === 'TWD' ? nt(v) : `${yen(+e.amount)}≈${nt(v)}`}</small><small class="act ok">✓ 已記帳</small></div></button>`; }
async function bSeedCheck() { const b = $('#bimp'); if (!b) return; try { const r = await fetch('seeds/' + encodeURIComponent(cur.id) + '.json', { cache: 'no-cache' }); if (!r.ok) return; const d = await r.json(); B = { seed: d }; b.hidden = false; b.textContent = `匯入行程網站原本的預估（${d.items.length} 項）`; } catch (e) {} }
function openBudget(id, pre) {
  const it = id && (cur.budget || []).find(x => x.id === id);
  B = Object.assign(B || {}, { f: it ? { ...it } : Object.assign({ g: '交通', name: '', note: '', amt: null, cur: 'JPY', mode: 'pp', rooms: 1, approx: false, opt: false, order: ((cur.budget || []).reduce((m, x) => Math.max(m, x.order || 0), 0)) + 10 }, pre || {}) });
  drawBudget();
}
function drawBudget() {
  const f = B.f, groups = BG.concat([...new Set((cur.budget || []).map(x => x.g))].filter(g => !BG.includes(g)));
  const n = pplOf(), prev = { ...f, amt: f.amt === '' ? null : f.amt };
  $('#sheet').innerHTML = `<div class="grab"></div><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">${f.id ? '修改預算項目' : '預計要花'}</b><button class="small" data-act="close">取消</button></div>
  ${f.id ? '' : kindSeg('plan')}
  <div class="two2"><div><div class="lab">分組</div><select class="inp" id="bG">${groups.map(g => `<option ${g === f.g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></div>
  <div><div class="lab">住幾晚<span class="small" style="font-weight:500">住宿才填</span></div><input class="inp" id="bNi" inputmode="numeric" placeholder="—" value="${f.nights ? esc(f.nights) : (f.g === '住宿' && bNights(f) ? bNights(f) : '')}"></div></div>
  <div class="lab">名稱</div><input class="inp" id="bN" value="${esc(f.name)}" placeholder="例如：2/13–14 La Vista 熱海">
  <div class="lab">說明（選填）</div><input class="inp" id="bNote" value="${esc(f.note)}" placeholder="例如：2 人一間，訂 2 間">
  <div class="lab">金額</div><div class="amt"><input id="bA" inputmode="decimal" placeholder="不知道就留空" value="${f.amt == null ? '' : esc(f.amt)}"><div class="cur"><button data-act="bcur" data-c="JPY" class="${f.cur === 'JPY' ? 'on' : ''}">日圓</button><button data-act="bcur" data-c="NT" class="${f.cur === 'NT' ? 'on' : ''}">台幣</button></div></div>
  <div class="lab">計算方式</div><div class="bmc">${[['total', '🧾', '總價', '÷ 人數'], ['pp', '🙋', '每人單價', '× 人數'], ['room', '🛏', '每間', '× 間數 ÷ 人數']].map(([k, i, t, d]) => `<button data-act="bmode" data-m="${k}" class="${f.mode === k ? 'on' : ''}"><i>${i}</i><b>${t}</b><small>${d}</small></button>`).join('')}</div>
  <div class="two2${f.mode === 'room' ? '' : ' one'}"><div><div class="lab">幾個人分</div><input class="inp" id="bP" inputmode="numeric" value="${esc(bPpl(f))}"></div>
  ${f.mode === 'room' ? `<div><div class="lab">間數</div><input class="inp" id="bR" inputmode="numeric" value="${esc(f.rooms || 1)}"></div>` : ''}</div>
  <div class="bprev" id="bPrev">${bPrevTxt(prev)}</div>
  <label class="ck"><input type="checkbox" id="bAp" ${f.approx ? 'checked' : ''}> 金額是估的（顯示「約」）</label>
  <label class="ck"><input type="checkbox" id="bOpt" ${f.opt ? 'checked' : ''}> 選項，去了才算（不計入合計）</label>
  <div class="err" id="berr"></div><button class="btn" data-act="bsave">存檔</button>${f.id ? '<button class="btn s" data-act="breal">🧾 記成實際（記一筆）</button><button class="btn s" data-act="bdel">刪除這項</button>' : ''}`;
  $('#dim').hidden = false;
  $('#sheet').oninput = () => { readBudget(); const p = $('#bPrev'); if (p) p.innerHTML = bPrevTxt(B.f); };
  $('#sheet').onchange = null;
}
function bPrevTxt(f) { const n = bPpl(f); const pp = bPer(f), aa = bAll(f), ni = bNightTxt(f); if (pp == null) return `${n} 人分・金額留空會顯示「未知」`; if (ni) return `${n} 人分 → 每人 <b>${bMoney(pp, f.cur)}</b>・全體 <b>${bMoney(aa, f.cur)}</b>・<b>${ni}</b>`; return `${n} 人分 → 每人 <b>${bMoney(pp, f.cur)}</b>・全體 <b>${bMoney(aa, f.cur)}</b>`; }
function readBudget() { const f = B.f, v = id => { const e = $(id); return e ? e.value : null; };
  if ($('#bG')) f.g = v('#bG'); if ($('#bN')) f.name = v('#bN'); if ($('#bNote')) f.note = v('#bNote');
  if ($('#bA')) { const a = v('#bA').replace(/[^\d.]/g, ''); f.amt = a === '' ? null : +a; }
  if ($('#bP')) f.ppl = Math.max(1, +v('#bP').replace(/\D/g, '') || pplOf());
  if ($('#bR')) f.rooms = Math.max(1, +v('#bR').replace(/\D/g, '') || 1);
  if ($('#bNi')) { const x = v('#bNi').replace(/\D/g, ''); f.nights = x ? +x : 0; }
  if ($('#bAp')) f.approx = $('#bAp').checked; if ($('#bOpt')) f.opt = $('#bOpt').checked; }
function saveBudget() { readBudget(); const f = B.f; if (!f.name.trim()) return $('#berr').textContent = '請填名稱';
  const data = { g: f.g, name: f.name.trim(), note: (f.note || '').trim(), nights: +f.nights || 0, amt: f.amt, cur: f.cur, mode: f.mode, ppl: bPpl(f), rooms: f.mode === 'room' ? (+f.rooms || 1) : 1, approx: !!f.approx, opt: !!f.opt, order: f.order || 0, by: me.uid, at: Date.now() };
  bg(f.id ? api.set(cur.id, 'budget', f.id, data) : api.add(cur.id, 'budget', data)); closeSheet(); toast('已存檔'); }

/* 餐廳 */
let RTAB = 'pending', RF = null;
const CURS = [['¥', '日圓'], ['NT$', '台幣']];   // 推薦餐廳的價格：自己填，預設日圓；存成「¥2,000–4,000」這種文字
const vidOk = u => /^https:\/\/[^\s"<>]+$/.test(u || '');
const rateTxt = r => [r.grating != null ? '⭐ Google ' + r.grating : '', r.tabelog != null ? 'Tabelog ' + r.tabelog : ''].filter(Boolean).join('・');
function parseG(txt) { // 從貼上的 Google 地圖連結讀店名與座標（和行程網站的口袋名單同一套規則）
  const o = {}; const u = (txt || '').match(/https?:\/\/\S+/); if (u) o.url = u[0].replace(/[)）\]」]+$/, '');
  const before = u ? txt.slice(0, u.index).trim() : (txt || '').trim(); if (before && !/^https?:/.test(before)) o.name = before.split(/\n/)[0].trim().replace(/^[「『]|[」』]$/g, '');
  if (o.url) { let m = /\/maps\/place\/([^/@?]+)/.exec(o.url); if (m && !o.name) { try { o.name = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) {} }
    m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(o.url) || /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(o.url) || /[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/.exec(o.url);
    if (m) o.ll = [+m[1], +m[2]]; }
  return o;
}
function pResto() {
  const R = cur.restos || [], own = isOwner();
  const cnt = s => R.filter(r => r.status === s).length;
  const tabsR = [['in', '正式名單'], ['pending', '待收錄'], ['no', '已婉拒']];
  let h = head(EMBED ? '家人推薦・收錄' : '餐廳') + `<div class="seg">${tabsR.map(([k, t]) => `<button data-act="rtab" data-k="${k}" class="${RTAB === k ? 'on' : ''}">${t} ${cnt(k)}</button>`).join('')}</div>`;
  h += `<div class="small" style="margin:0 20px 8px">${own ? '家人推薦的店先放在「待收錄」，你按「收錄」才進正式名單，並出現在行程網站的「餐廳」頁。' : '你推薦的店會先進「待收錄」，等主辦人收錄。'}</div>`;
  const L = R.filter(r => r.status === RTAB).sort((a, b) => (a.day || '9').localeCompare(b.day || '9') || (b.at || 0) - (a.at || 0));
  if (!L.length) h += `<div class="empty">${RTAB === 'pending' ? '目前沒有待收錄的店。按「＋ 推薦一家」貼 Google 地圖連結。' : '這裡還沒有店。'}</div>`;
  for (const r of L) {
    const q = r.url || 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(r.name);
    const acts = own && r.status === 'pending' ? `<div class="acts"><button class="y" data-act="rin" data-id="${esc(r.id)}">收錄</button><button data-act="rno" data-id="${esc(r.id)}">婉拒</button></div>`
      : own && r.status === 'in' ? `<div class="acts"><button data-act="rin" data-id="${esc(r.id)}">編輯</button><button data-act="rback" data-id="${esc(r.id)}">移回待收錄</button></div>`
      : own ? `<div class="acts"><button data-act="rback" data-id="${esc(r.id)}">移回待收錄</button><button data-act="rdel" data-id="${esc(r.id)}">刪除</button></div>`
      : r.by === me.uid && r.status === 'pending' ? `<div class="acts"><button data-act="rdel" data-id="${esc(r.id)}">撤回推薦</button></div>` : '';
    h += `<div class="rs">${rphList(r).length ? `<div class="ph" style="background:#ddd center/cover url('${esc(rphList(r)[0])}')">${rphList(r).length > 1 ? `<i>${rphList(r).length}</i>` : ''}</div>` : `<div class="ph" style="background:${mInfo(r.by).color}">${esc([...(r.name || '?')][0])}</div>`}<div class="b"><div class="n">${esc(r.name)}</div>
      <div class="m">${esc(mInfo(r.by).name)} 推薦・${r.day ? fmtD(r.day) + '（' + wd(r.day) + '）' : '日期未定'}${r.meal ? ' ' + esc(r.meal) : ''}</div>${r.cuisine || r.price || rateTxt(r) ? `<div class="m">${[r.cuisine ? esc(r.cuisine) : '', r.price ? '💴 ' + esc(r.price) : '', esc(rateTxt(r))].filter(Boolean).join('・')}</div>` : ''}${r.note ? `<div class="m">${esc(r.note)}</div>` : ''}<div class="m"><a href="${esc(q)}" target="_blank" rel="noopener">📍 Google 地圖</a>${vidOk(r.video) ? `　<a href="${esc(r.video)}" target="_blank" rel="noopener">▶ 影片</a>` : ''}</div>${acts}</div></div>`;
  }
  h += `<button class="fab" data-act="radd">＋ 推薦一家</button>`;
  return h;
}
function openResto() {
  RPH.r = { list: [], ch: false }; RF = RF || { name: '', url: '', ll: null, day: '', meal: '', note: '', cuisine: '', price: '', video: '' };
  const D = days(cur.trip);
  $('#sheet').innerHTML = `<div class="grab"></div><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">推薦一家</b><button class="small" data-act="close">取消</button></div>
  <div class="lab">Google 地圖連結</div><textarea class="inp" id="rLink" rows="2" placeholder="在 Google 地圖按「分享」→ 複製連結，貼在這裡"></textarea><div class="small" id="rHint" style="margin-top:4px"></div>
  <div class="lab">店名</div><input class="inp" id="rName" value="${esc(RF.name)}" placeholder="必填">
  <div class="row2"><div><div class="lab">哪一天</div><select class="inp" id="rDay"><option value="">未定</option>${D.map(d => `<option value="${d}" ${RF.day === d ? 'selected' : ''}>${fmtD(d)}（${wd(d)}）</option>`).join('')}</select></div>
  <div><div class="lab">哪一餐</div><select class="inp" id="rMeal"><option value="">未定</option>${MEALS.map(m => `<option ${RF.meal === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
  ${restoExtra(RF, 'r')}
  <div class="lab">為什麼推薦（選填）</div><input class="inp" id="rNote" value="${esc(RF.note)}" placeholder="例如：金目鯛煮付很有名、要排隊">
  <div class="err" id="rerr"></div><button class="btn" data-act="rsave">送出推薦</button>`;
  $('#dim').hidden = false;
  $('#rLink').addEventListener('input', e => { const o = parseG(e.target.value); RF.url = o.url || ''; RF.ll = o.ll || null; if (o.name && !$('#rName').value) $('#rName').value = o.name;
    $('#rHint').textContent = !o.url ? '' : o.ll ? '已讀到位置 ✓' : /goo\.gl|maps\.app/.test(o.url) ? '短網址讀不到位置，沒關係，店名填好就可以' : ''; });
}
function openPlace(id) {   // 主辦人收錄：確認排在哪天哪餐
  const r = (cur.restos || []).find(x => x.id === id); if (!r) return; RPH.p = { list: rphList(r), ch: false }; const D = days(cur.trip);
  $('#sheet').innerHTML = `<div class="grab"></div><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">${r.status === 'in' ? '編輯' : '收錄'}：${esc(r.name)}</b><button class="small" data-act="close">取消</button></div>
  <div class="small" style="margin-top:6px">${esc(mInfo(r.by).name)} 推薦</div>
  <div class="lab">店名</div><input class="inp" id="pName" value="${esc(r.name)}">
  ${restoExtra(r, 'p')}
  <div class="lab">推薦原因</div><input class="inp" id="pNote" value="${esc(r.note || '')}">
  <div class="row2"><div><div class="lab">排進哪一天</div><select class="inp" id="pDay"><option value="">未定</option>${D.map(d => `<option value="${d}" ${r.day === d ? 'selected' : ''}>${fmtD(d)}（${wd(d)}）</option>`).join('')}</select></div>
  <div><div class="lab">哪一餐</div><select class="inp" id="pMeal">${MEALS.map(m => `<option ${(r.meal || '晚餐') === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
  <div class="small" style="margin-top:8px">收錄後會出現在行程網站的「餐廳」頁，標「家人推薦」。</div>
  <div class="err" id="perr"></div><button class="btn" data-act="rinok" data-id="${esc(id)}">${r.status === 'in' ? '存檔' : '收錄進正式名單'}</button>`;
  $('#dim').hidden = false;
}
/* 店家照片：推薦表單與主辦人編輯可以附一張，縮成長邊 640px、< 150 KB 存在 restos 文件的 photo（data URL）。
   正式名單的店任何人都讀得到，所以照片是公開的：只放店面、餐點，不要放人。 */
const RPH = {};   // 表單裡目前的照片：{list:[data URL…], ch:有沒有改過}
const RPH_MAX = 6;   // 一家最多 6 張；每張長邊 640px、< 100 KB，整筆文件不會超過 Firestore 的 1 MB
const rphList = r => Array.isArray(r.photos) ? r.photos.filter(Boolean) : r.photo ? [r.photo] : [];
const rphOf = p => RPH[p] || (RPH[p] = { list: [], ch: false });
const rphHTML = p => { const L = rphOf(p).list, full = L.length >= RPH_MAX;
  return `${L.length ? `<div class="rph-g">${L.map((u, i) => `<div class="rph-t${i ? '' : ' c'}"><img src="${esc(u)}" alt="" data-act="rphcov" data-p="${p}" data-i="${i}">${i ? '' : '<em>封面</em>'}<button type="button" data-act="rphdel" data-p="${p}" data-i="${i}" aria-label="拿掉這張">✕</button></div>`).join('')}</div>
    <div class="small" style="margin:4px 0 6px">${L.length} / ${RPH_MAX} 張${L.length > 1 ? '・點照片設成封面' : ''}</div>` : ''}
  ${full ? `<div class="small">已經 ${RPH_MAX} 張了，要換的話先拿掉一張。</div>` : `<div class="rph-two"><button type="button" class="rph-add" data-act="rphpaste" data-p="${p}">📋 貼上剛複製的圖片<small>在網頁或 Google 地圖長按照片 →「拷貝」</small></button>
     <button type="button" class="rph-add s" data-act="rphpick" data-p="${p}">📷 從相簿選<small>可以一次選多張</small></button></div>
     <textarea class="rph-paste" data-p="${p}" rows="1" placeholder="貼不進來的話：在這裡長按 →「貼上」（電腦按 Ctrl＋V，也可以把圖片拖進來）"></textarea>`}
  <div class="small" style="margin-top:4px">只放店面或餐點，不要拍到人；照片會公開在行程網站上。</div>`; };
const rphDraw = p => { const box = $('#' + p + 'PhBox'); if (box) box.innerHTML = rphHTML(p); };
async function rphPick(p, files) {
  const R = rphOf(p), fs = [...files].filter(Boolean), room = RPH_MAX - R.list.length; if (!fs.length) return;
  if (room <= 0) return toast('最多 ' + RPH_MAX + ' 張');
  const box = $('#' + p + 'PhBox'); if (box) box.insertAdjacentHTML('afterbegin', '<div class="small rph-wait" style="padding:6px 0">照片處理中…</div>');
  let bad = 0; for (const f of fs.slice(0, room)) { try { const { data } = await phShrink(f, 640, 100); R.list.push(data); R.ch = true; } catch (e) { bad++; } }
  rphDraw(p); if (bad) toast(bad + ' 張讀不到，請換 JPEG 或 PNG'); else if (fs.length > room) toast('最多 ' + RPH_MAX + ' 張，多的沒有加');
}
// 貼上：剪貼簿裡的圖片（網頁或 Google 地圖長按照片「拷貝」）。表單開著時，在表單任何地方 Ctrl＋V 都收；電腦也可以拖曳圖片進照片區
const clipImgs = dt => [...((dt && dt.items) || [])].filter(it => it.kind === 'file' && /^image\//.test(it.type)).map(it => it.getAsFile());
const rphOpen = () => { const box = $('#rPhBox') || $('#pPhBox'); return box && !$('#dim').hidden ? box.id[0] : null; };
document.addEventListener('paste', e => { const p = rphOpen(); if (!p) return;
  const fs = clipImgs(e.clipboardData);
  if (fs.length) { e.preventDefault(); return rphPick(p, fs); }
  if (e.target.classList && e.target.classList.contains('rph-paste')) { e.preventDefault();
    toast(/<img/i.test(e.clipboardData.getData('text/html') || '') ? '這個網頁的圖片沒辦法直接貼，請先存到相簿再按「從相簿選」' : '剪貼簿裡沒有圖片，請先在照片上長按 →「拷貝」'); } });
document.addEventListener('dragover', e => { if (rphOpen() && e.target.closest && e.target.closest('.rph')) e.preventDefault(); });
document.addEventListener('drop', e => { const p = rphOpen(); if (!p || !(e.target.closest && e.target.closest('.rph'))) return; e.preventDefault();
  const fs = [...((e.dataTransfer && e.dataTransfer.files) || [])].filter(f => /^image\//.test(f.type)); if (fs.length) rphPick(p, fs); else toast('拖進來的不是圖片檔，請先存到電腦再拖'); });
async function rphClip(p) {   // 按鈕讀剪貼簿（Chrome／Safari 會問一次要不要允許貼上）
  try { const L = await navigator.clipboard.read(), fs = [];
    for (const it of L) { const t = it.types.find(x => /^image\//.test(x)); if (t) fs.push(new File([await it.getType(t)], 'paste.' + t.split('/')[1], { type: t })); }
    if (fs.length) return rphPick(p, fs);
    toast('剪貼簿裡沒有圖片，請先在照片上長按 →「拷貝」'); }
  catch (e) { const ta = document.querySelector('.rph-paste[data-p="' + p + '"]'); if (ta) ta.focus(); toast('這個瀏覽器不能直接讀剪貼簿，請在下面的框長按 →「貼上」'); }
}
document.addEventListener('change', e => { const m = /^(r|p)PhF$/.exec(e.target.id || ''); if (m) { rphPick(m[1], e.target.files); e.target.value = ''; } });
function restoExtra(o, p) {   // 料理類型、價格、影片網址（推薦表單與主辦人編輯共用）
  return `<div class="lab">料理類型</div><input class="inp" id="${p}Cui" value="${esc(o.cuisine || '')}" placeholder="例如：壽司、拉麵、燒肉">
  <div><div class="lab">價格（每人大約，可以填範圍）</div><div style="display:flex;gap:6px"><select class="inp" id="${p}Cur" style="flex:none;width:auto">${CURS.map(([c, l]) => `<option value="${c}" ${(o.price || '').startsWith(c) ? 'selected' : ''}>${l}</option>`).join('')}</select>
  <input class="inp" id="${p}Pri" inputmode="numeric" value="${esc((o.price || '').replace(/^(NT\$|¥)/, '').replace(/,/g, '').replace('–', '-'))}" placeholder="例如 2500 或 2000-4000"></div></div>
  <div class="row2"><div><div class="lab">Google 地圖評分</div><input class="inp" id="${p}Gr" inputmode="decimal" value="${o.grating != null ? esc(o.grating) : ''}" placeholder="例如 4.3"></div>
  <div><div class="lab">Tabelog 評分</div><input class="inp" id="${p}Tb" inputmode="decimal" value="${o.tabelog != null ? esc(o.tabelog) : ''}" placeholder="例如 3.52"></div></div>
  <div class="lab">店家照片（選填，最多 ${RPH_MAX} 張）</div><div class="rph" id="${p}PhBox">${rphHTML(p)}</div><input type="file" id="${p}PhF" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden>
  <div class="lab">介紹影片網址（選填）</div><input class="inp" id="${p}Vid" value="${esc(o.video || '')}" placeholder="YouTube、Instagram、TikTok 的影片連結">`;
}
function readExtra(p) {
  const video = $('#' + p + 'Vid').value.trim();
  if (video && !vidOk(video)) return { err: '影片網址要是 https:// 開頭的完整連結' };
  const num = (id, lab, dp) => { const t = $('#' + p + id).value.trim().replace('，', '.'); if (!t) return null; const n = +t;
    return isFinite(n) && n >= 0 && n <= 5 ? Math.round(n * 10 ** dp) / 10 ** dp : { err: lab + '評分要是 0 到 5 的數字' }; };
  const grating = num('Gr', 'Google 地圖', 1), tabelog = num('Tb', 'Tabelog ', 2);
  const pt = $('#' + p + 'Pri').value.trim().replace(/[,，\s]/g, '').replace(/[〜~～－—–]/g, '-'), pm = /^(\d{1,7})(?:-(\d{1,7}))?$/.exec(pt);
  if (pt && !pm) return { err: '價格請填數字，或像 2000-4000 這樣的範圍' };
  const fmt = n => (+n).toLocaleString('en-US'), price = pm ? $('#' + p + 'Cur').value + fmt(pm[1]) + (pm[2] ? '–' + fmt(pm[2]) : '') : '';
  for (const x of [grating, tabelog]) if (x && x.err) return x;
  const o = { cuisine: $('#' + p + 'Cui').value.trim().slice(0, 40), price, video, grating, tabelog }; if (rphOf(p).ch) o.photos = rphOf(p).list.slice(); return o;
}
async function saveResto() {
  const name = $('#rName').value.trim(); if (!name) return $('#rerr').textContent = '請填店名';
  const ex = readExtra('r'); if (ex.err) return $('#rerr').textContent = ex.err;
  const data = { name, url: RF.url || '', ll: RF.ll || null, day: $('#rDay').value, meal: $('#rMeal').value, note: $('#rNote').value.trim(), cuisine: ex.cuisine, price: ex.price, video: ex.video, grating: ex.grating, tabelog: ex.tabelog, photos: ex.photos || [], by: me.uid, byName: me.name, status: isOwner() ? 'in' : 'pending', at: Date.now(), ...(isOwner() ? { decidedAt: Date.now() } : {}) };   // 主辦人自己推薦的直接進已收錄
  try { await api.add(cur.id, 'restos', data); closeSheet(); RTAB = data.status === 'in' ? 'in' : 'pending'; render(); toast(data.status === 'in' ? '已加進名單' : '已送出，等主辦人收錄'); } catch (e) { $('#rerr').textContent = errMsg(e); }
}

/* 成員 */

/* ───────── 私人照片（2026-11-16）─────────
   有家人朋友的照片不放公開的行程網站，存在 Firestore trips/{id}/photos（base64 WebP，長邊 1000px，每張 < 700 KB）。
   成員看得到、只有主辦人能上傳／改卡片／刪除。回憶錄網站登入後讀同一個集合，把照片併進對應的卡片。
   卡片清單從 /<repo>/cards.json（同網域，{key: 名稱}）讀，讀不到就自己打 key。 */
let CARDS = null, CARDS_FOR = '';   // {key: 名稱}
async function loadCards() {
  if (CARDS_FOR === cur.id) return; CARDS_FOR = cur.id; CARDS = null;
  try { const r = await fetch('/' + cur.id + '/cards.json', { cache: 'no-cache' }); if (r.ok) CARDS = await r.json(); } catch (e) {}
  if (cur && (route.page === 'photo' || route.page === 'layout')) render();
}
const phCardName = k => k ? (CARDS && CARDS[k]) || k : '私人相簿（不屬於哪張卡片）';
const phGroupKey = p => p.card ? 'c:' + p.card : p.day ? 'd:' + p.day : '';
const phGroupName = k => k.startsWith('c:') ? phCardName(k.slice(2)) : k.startsWith('d:') ? `Day ${k.slice(2)} 隨手拍（沒對到卡片）` : '私人相簿（不屬於哪一天、哪張卡片）';
const phSize = L => L.reduce((a, p) => a + (p.data ? p.data.length * 3 / 4 : 0), 0);
/* 一次貼很多支影片：ytLines 從文字裡逐行抓連結（連結後面的字當這支的備註）；ytFromHtml 從複製來的網頁內容（YouTube 播放清單頁、Studio 內容頁）的超連結抓 */
const YT_RE = /(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/|studio\.youtube\.com\/video\/)([\w-]{11})(?![\w-])/;
function ytLines(text) { const out = [], seen = {}; String(text || '').split(/\n/).forEach(line => { const parts = line.trim().split(/\s+/), i = parts.findIndex(w => YT_RE.test(w)); if (i < 0) return;
    const w = parts[i], id = w.match(YT_RE)[1]; if (seen[id]) return; seen[id] = 1; out.push({ id, url: /\/shorts\//.test(w) ? 'https://youtube.com/shorts/' + id : 'https://youtu.be/' + id, note: parts.slice(i + 1).join(' ').slice(0, 80) }); }); return out; }
function ytFromHtml(html) { const map = new Map(); let doc; try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch (e) { return []; }
  doc.querySelectorAll('a[href]').forEach(a => { const h = a.getAttribute('href') || '', m = h.match(YT_RE) || ('https://www.youtube.com' + h).match(YT_RE); if (!m) return; const id = m[1], t = (a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim();
    const o = map.get(id) || { id, short: false, title: '' }; if (/\/shorts\//.test(h)) o.short = true; if (t.length > o.title.length && t.length <= 80 && !/^[\d:.\s]+$/.test(t)) o.title = t; map.set(id, o); });
  return [...map.values()]; }
document.addEventListener('paste', ev => { if (!ev.target || ev.target.id !== 'phvid' || !ev.clipboardData) return; const html = ev.clipboardData.getData('text/html'); if (!html) return; const L = ytFromHtml(html); if (!L.length) return;
  ev.preventDefault(); const ta = ev.target, add = L.map(o => (o.short ? 'https://youtube.com/shorts/' : 'https://youtu.be/') + o.id + (o.title ? '　' + o.title : '')).join('\n'); ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + add; ta.rows = Math.min(12, Math.max(3, ta.value.split('\n').length + 1)); toast('抓到 ' + L.length + ' 支影片，確認後按「加入影片」'); });
const ytId = u => { const m = String(u || '').match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/); return m ? m[1] : ''; };
let PHSEL = '', PHDAY = 0;   // 上傳時選的卡片、哪一天
function pPhoto() {
  loadCards();
  const own = isOwner(), L = (cur.photos || []).slice().sort((a, b) => (a.card || '').localeCompare(b.card || '') || (a.order || 0) - (b.order || 0) || (a.at || 0) - (b.at || 0));
  let h = head('照片');
  if (cur.phErr) return h + `<div class="card small">讀不到照片：${esc(errMsg(cur.phErr))}。<br>主辦人請確認 Firebase 的 firestore.rules 已經加上 photos 並發布。</div>`;
  let A = '';
  if (own) {
    const opts = CARDS ? Object.entries(CARDS).map(([k, n]) => `<option value="${esc(k)}"${k === PHSEL ? ' selected' : ''}>${esc(n)}</option>`).join('') : '';
    A += `<div class="card"><b>上傳私人照片</b><div class="small" style="margin-top:4px">有家人朋友的照片放這裡，只有這趟的成員登入後看得到。照片會在手機上先縮到長邊 1000px，不會上傳原檔。</div>
      <div style="margin-top:10px"><div class="small">放進哪張卡片</div>
      ${CARDS ? `<select id="phcard" class="inp" style="width:100%;margin-top:4px"><option value="">私人相簿（不屬於哪張卡片）</option>${opts}</select>`
        : `<input id="phcard" class="inp" style="width:100%;margin-top:4px" placeholder="卡片 key（例如 kinrinko），空白＝私人相簿" value="${esc(PHSEL)}">`}</div>
      <div style="margin-top:10px;display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><div class="small">哪一天（沒對到卡片時用）</div><select id="phday" class="inp" style="width:100%;margin-top:4px"><option value="0">不指定</option>${days(cur.trip).map((d, i) => `<option value="${i + 1}"${PHDAY === i + 1 ? ' selected' : ''}>Day ${i + 1}　${fmtD(d)}（${wd(d)}）</option>`).join('')}</select></div>
      <div><div class="small">時間（選填，例如 14:30）</div><input id="phtime" class="inp" style="width:100%;margin-top:4px" placeholder="HH:MM" inputmode="numeric"></div></div>
      <div style="margin-top:10px"><div class="small">備註（會變成照片下面的手寫註記；這批每張都一樣，之後可以逐張改）</div><textarea id="phnote" class="inp" rows="2" style="width:100%;margin-top:4px" placeholder="例如：臨時看到的夕陽、在車上吃的烤飯糰"></textarea></div>
      <label class="btn phdrop" id="phdrop" style="cursor:pointer"><b>選照片（可多張）</b><span>或把照片直接拖到這裡</span><input id="phfile" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden></label>
      <div id="phprog" class="small" style="margin-top:6px"></div>
      <div style="margin-top:14px;border-top:1px dashed var(--line);padding-top:10px"><div class="small">影片：先上傳到 YouTube 設「不公開」，把連結貼這裡（用上面選的卡片／天／時間／備註）。連結只存在這裡，登入的成員才看得到。<br><b>可以一次貼很多支</b>：每行一個連結，連結後面空一格可以接這支的備註；或在 YouTube 的播放清單／內容頁把影片清單選起來複製，直接貼上會自動抓出每一支。</div>
      <textarea id="phvid" class="inp" rows="3" style="width:100%;margin-top:4px;font-size:13px" placeholder="https://youtu.be/…&#10;https://youtu.be/…　湖面的影片"></textarea>
      <button class="btn s" style="width:auto;margin:6px 0 0;padding:10px 14px" data-act="phvidadd">加入影片</button></div>
      <button class="lnk" data-act="phlist" style="margin-top:12px;font-size:12px">📋 複製清單（貼給 Claude 調版面）</button></div>`;
  }
  const n = L.length, mb = phSize(L) / 1048576;
  A += `<div class="card small">${n ? `共 ${n} 張・約 ${mb.toFixed(1)} MB（Firestore 免費額度 1 GB）` : '還沒有私人照片。'}${own ? '' : '　只有主辦人能上傳。'}</div>`;
  const groups = []; L.forEach(p => { const k = phGroupKey(p); let g = groups.find(x => x.k === k); if (!g) { g = { k, L: [] }; groups.push(g); } g.L.push(p); });
  let B = groups.map(g => `<div class="card"><div class="bh" style="display:flex;justify-content:space-between"><b>${esc(phGroupName(g.k))}</b><i>${g.L.length} 張</i></div>
    <div class="phgrid">${g.L.map(p => `<figure class="phc${p.kind === 'video' ? ' vid' : ''}">${p.kind === 'video' ? `<a href="${esc(p.url)}" target="_blank" rel="noopener" class="vth" style="background-image:url('https://i.ytimg.com/vi/${esc(ytId(p.url))}/hqdefault.jpg')"><span>▶</span></a>` : `<img src="${p.data}" alt="" loading="lazy" data-act="phview" data-id="${p.id}">`}
      ${own ? `<div class="pht"><select data-phcard="${p.id}" aria-label="改放到哪張卡片"><option value=""${p.card ? '' : ' selected'}>私人相簿</option>${CARDS ? Object.entries(CARDS).map(([k, nm]) => `<option value="${esc(k)}"${k === p.card ? ' selected' : ''}>${esc(nm)}</option>`).join('') : (p.card ? `<option value="${esc(p.card)}" selected>${esc(p.card)}</option>` : '')}</select>
      <select data-phday="${p.id}" aria-label="哪一天"><option value="0"${p.day ? '' : ' selected'}>天</option>${days(cur.trip).map((d, i) => `<option value="${i + 1}"${p.day === i + 1 ? ' selected' : ''}>D${i + 1}</option>`).join('')}</select>
      <button class="lnk" data-act="phnote" data-id="${p.id}" title="改備註">📝</button><button class="lnk" data-act="phfirst" data-id="${p.id}" title="設為第一張">↑</button><button class="lnk bad" data-act="phdel" data-id="${p.id}" title="刪除">✕</button></div>` : ''}${p.note ? `<figcaption class="phn">${esc(p.note)}</figcaption>` : ''}</figure>`).join('')}</div></div>`).join('');
  if (!groups.length && !own) B = '';
  return h + cols(A, B);
}
// 縮圖：長邊 1000px、WebP q0.8；超過 700 KB 再降畫質（Firestore 一筆 1 MiB）
async function phShrink(file, MX = 1000, CAP = 700) {
  const bmp = await createImageBitmap(file).catch(() => null);
  let img = bmp; if (!img) { img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(file); }); }
  const w0 = img.width, h0 = img.height, k = Math.min(1, MX / Math.max(w0, h0)), w = Math.round(w0 * k), h = Math.round(h0 * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h);
  let q = .8, data = cv.toDataURL('image/webp', q);
  if (!/^data:image\/webp/.test(data)) data = cv.toDataURL('image/jpeg', q);   // 舊瀏覽器不支援 WebP 輸出
  while (data.length > CAP * 1024 * 4 / 3 && q > .4) { q -= .1; data = cv.toDataURL(data.slice(5, 15) === 'image/webp' ? 'image/webp' : 'image/jpeg', q); }
  return { data, w, h };
}
(function phDrag() {
  const isPh = () => cur && route.page === 'photo' && isOwner();
  let depth = 0;
  document.addEventListener('dragenter', e => { if (!isPh() || ![...(e.dataTransfer.types || [])].includes('Files')) return; e.preventDefault(); depth++; document.documentElement.classList.add('phdrag'); });
  document.addEventListener('dragover', e => { if (!isPh()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  document.addEventListener('dragleave', e => { if (!isPh()) return; if (--depth <= 0) { depth = 0; document.documentElement.classList.remove('phdrag'); } });
  document.addEventListener('drop', async e => { if (!isPh()) return; e.preventDefault(); depth = 0; document.documentElement.classList.remove('phdrag');
    const fs = [...(e.dataTransfer.files || [])].filter(f => /^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (!fs.length) return toast('只收 JPEG、PNG、WebP 圖片');
    await phUpload(fs); });
})();
async function phUpload(files) {
  const prog = $('#phprog'), card = ($('#phcard') || {}).value || '', day = +(($('#phday') || {}).value || 0), t = (($('#phtime') || {}).value || '').trim(), note = (($('#phnote') || {}).value || '').trim(); PHSEL = card; PHDAY = day;
  const base = (cur.photos || []).filter(p => phGroupKey(p) === phGroupKey({ card, day })).reduce((a, p) => Math.max(a, p.order || 0), 0);
  let n = 0;
  for (const f of files) {
    n++; if (prog) prog.textContent = `處理中 ${n}/${files.length}：${f.name}`;
    try { if (/heic|heif/i.test(f.type + f.name)) throw new Error(f.name + '：HEIC 瀏覽器讀不了，請先在相簿匯出成 JPEG 再傳'); const { data, w, h } = await phShrink(f);
      await api.add(cur.id, 'photos', { card, day, t, note, order: base + n, data, w, h, name: f.name, by: me.uid, at: Date.now() }); }
    catch (e) { toast(/HEIC/.test(e.message) ? e.message : errMsg(e)); console.error(e); n--; }
  }
  if (prog) prog.textContent = `完成，上傳了 ${n} 張`; if (n) toast('已上傳 ' + n + ' 張');
}
function phView(id) {
  const p = (cur.photos || []).find(x => x.id === id); if (!p) return;
  let v = $('#phv'); if (!v) { v = document.createElement('div'); v.id = 'phv'; v.innerHTML = '<img alt=""><button class="x" aria-label="關閉">×</button>'; document.body.appendChild(v); v.addEventListener('click', () => v.hidden = true); }
  v.querySelector('img').src = p.data; v.hidden = false;
}
function pMem() {
  const L = memberList(), own = isOwner(), main = isMain();
  const roleOf = m => m.uid === cur.trip.owner ? '主辦人' : coOf(m.uid) ? '共辦人' : '成員';
  const canKick = m => m.uid !== me.uid && m.uid !== cur.trip.owner && (main || (own && !coOf(m.uid)));   // 共辦人不能移除主辦人和其他共辦人
  let h = head('成員'), A = `<div class="card">${L.map(m => `<div class="mrow">${ava(m.uid)}<b>${esc(m.name)}${m.uid === me.uid ? '（我）' : ''}</b><span class="r">${roleOf(m)}${own && m.email ? '<br>' + esc(m.email) : ''}</span>${main && m.uid !== me.uid ? `<button class="small" data-act="co" data-u="${esc(m.uid)}" style="margin-left:6px">${coOf(m.uid) ? '取消共辦人' : '設為共辦人'}</button>` : ''}${canKick(m) ? `<button class="small" data-act="kick" data-u="${esc(m.uid)}" style="margin-left:6px">移除</button>` : ''}</div>`).join('')}</div>`;
  if (main) A += `<div class="card small">共辦人：權限和主辦人一樣（預算、餐廳、照片、邀請連結、改別人的帳等），但不能設定共辦人、不能移除主辦人或其他共辦人、不能刪掉這一趟。</div>`;
  else if (own) A += `<div class="card small">你是共辦人：權限和主辦人一樣，但不能設定共辦人、不能移除主辦人或其他共辦人。</div>`;
  A += famCard(L, own);
  let B = '';
  if (own) B += `<div class="card"><b>邀請連結</b><div class="small" style="margin-top:4px">傳到 LINE 群組，家人點開、用 Google 登入就會加入這趟。</div><div id="inv"><div class="small" style="margin-top:8px">讀取中…</div></div></div>`;
  else B += `<div class="card small">要邀請其他人，請主辦人 ${esc((L.find(m => m.role === 'owner') || {}).name || '')} 產生邀請連結。</div>`;
  B += `<div class="card small">登入帳號：${esc(me.name)}　<button class="lnk" data-act="logout">登出</button></div>`;
  if (own) { const g = cur.mig || {};
    B += `<div class="card small"><b style="color:var(--ink)">記帳隱私（vis）</b><div style="margin-top:4px">${g.st === 'ok' ? `舊記帳都補好「看得到的人」了${g.n ? `（這次補了 ${g.n} 筆）` : ''} ✓<br>可以到 Firebase 主控台貼上最新的 firestore.rules 並發布。` : g.st === 'new' ? '新規則已經生效：每筆記帳只有相關的人看得到 ✓' : g.st === 'err' ? `補舊資料時出錯：${esc(g.err || '')}，重新整理會再試一次。` : '檢查舊記帳中…'}</div></div>`; }
  if (own) setTimeout(drawInvite, 0);
  return h + cols(A, B);
}
// 家庭：主辦人幫每個人選「哪一家」；結算可以依家庭算，跟別人分的帳家人也看得到
function famCard(L, own) {
  const names = [...new Set(L.map(m => famOf(m.uid)).filter(Boolean))];
  const opt = m => `<select data-fam="${esc(m.uid)}"><option value="">自己一家</option>${names.map(n => `<option${famOf(m.uid) === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="__new">＋ 新的家庭…</option></select>`;
  const H = [...new Set(L.map(m => hhOf(m.uid)))];
  return `<div class="card fam"><b>🏠 家庭</b><div class="small" style="margin-top:4px">同一家的人結算時算在一起（結算頁可切「依家庭／依個人」），跟別人分的帳家人也看得到；「只有我」的帳還是只有自己看得到。${own ? '' : '由主辦人設定。'}</div>
    ${own ? L.map(m => `<div class="mrow">${ava(m.uid)}<b>${esc(m.name)}</b><span class="r">${opt(m)}</span></div>`).join('')
      : H.map(k => `<div class="mrow"><span class="hav">${hhMembers(k).map(u => ava(u, 26)).join('')}</span><b>${esc(hhName(k))}</b><span class="r">${hhMembers(k).map(u => esc(mInfo(u).name)).join('、')}</span></div>`).join('')}</div>`;
}
document.addEventListener('change', async ev => {
  if (ev.target.id === 'phfile' && cur && isOwner()) { const fs = [...ev.target.files]; ev.target.value = ''; if (fs.length) await phUpload(fs); return; }
  const pc = ev.target.closest('select[data-phcard]'); if (pc && cur && isOwner()) { try { await api.update(cur.id, 'photos', pc.dataset.phcard, { card: pc.value }); toast('已移到' + phCardName(pc.value)); } catch (e) { toast(errMsg(e)); } return; }
  const pd = ev.target.closest('select[data-phday]'); if (pd && cur && isOwner()) { try { await api.update(cur.id, 'photos', pd.dataset.phday, { day: +pd.value }); toast(+pd.value ? '已改成 Day ' + pd.value : '已取消天數'); } catch (e) { toast(errMsg(e)); } return; }
  const s = ev.target.closest('select[data-fam]'); if (!s || !cur || !isOwner()) return;
  let v = s.value; if (v === '__new') { v = (prompt('家庭名稱（例如：王家）') || '').trim(); if (!v) return render(); }
  const fams = { ...(cur.trip.fams || {}) }; if (v) fams[s.dataset.fam] = v; else delete fams[s.dataset.fam];
  try { await api.updateTrip(cur.id, { fams }); toast('已更新家庭'); } catch (e) { toast(errMsg(e)); }
});
async function drawInvite() {
  const box = $('#inv'); if (!box) return;
  let inv = null; try { inv = await api.getInvite(cur.id); } catch (e) {}
  const live = inv && inv.expires > Date.now();
  const url = live ? location.origin + BASE + (MOCK ? '?mock=1&' : '?') + 'openExternalBrowser=1#/join/' + encodeURIComponent(cur.id) + '/' + inv.key : '';
  box.innerHTML = live ? `<div class="link"><code>${esc(url)}</code><button class="lnk" data-act="copy" data-u="${esc(url)}">複製</button></div><div class="small" style="margin-top:8px">${new Date(inv.expires).toLocaleDateString('zh-TW')} 失效・<button class="lnk" data-act="newinv">重新產生（舊連結作廢）</button></div>`
    : `<div class="small" style="margin-top:8px">${inv ? '舊的邀請連結已過期。' : '還沒有邀請連結。'}</div><button class="btn" data-act="newinv">產生邀請連結（7 天有效）</button>`;
}

/* ───────── 動作 ───────── */
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act]'); if (!el) { if (ev.target.id === 'calp') closeCal(); else if (ev.target.id === 'dim') closeSheet(); return; }
  const a = el.dataset.act;
  try {
    if (a === 'login') { try { return await api.signIn(); } catch (e) { if (e && e.code === 'auth/popup-closed-by-user') return; return toast(e && e.code === 'auth/popup-blocked' ? '登入視窗被瀏覽器擋住了，請允許彈出視窗後再按一次' : e && e.code === 'auth/unauthorized-domain' ? '這個網址還沒加進 Firebase 已授權的網域' : '登入失敗：' + (e && (e.code || e.message))); } }
    if (a === 'logout') { await api.signOut(); return go(HOME); }
    if (a === 'create') {
      const repo = el.dataset.repo, m = await tripMeta(repo); if (!m) return toast('讀不到這趟的 trip.json');
      const ex = await api.getTrip(repo).catch(e => 'deny');   // 別人建的、自己不是成員 → 讀不到

      if (ex) return toast('這趟已經有人建立了');
      try { await api.createTrip(repo, { title: m.title, start: m.start || '', end: m.end || '', color: m.color || '#c67139', cover: m.cover || '', owner: me.uid, rate: 4.8, createdAt: Date.now() }); }
      catch (e) { if (e && e.code === 'permission-denied') return toast('只有網站主人可以建立新的一趟'); throw e; }
      await api.set(repo, 'members', me.uid, { uid: me.uid, name: me.name, photo: me.photo, email: me.email, role: 'owner', joinedAt: Date.now() });
      await api.setUserTrip(me.uid, repo, { title: m.title, start: m.start || '', end: m.end || '', color: m.color || '', cover: m.cover || '', role: 'owner' });
      return go('#/t/' + encodeURIComponent(repo) + '/mem');
    }
    if (a === 'join') {
      const { id, key } = route; const err = $('#jerr');
      try { await api.set(id, 'members', me.uid, { uid: me.uid, name: me.name, photo: me.photo, email: me.email, role: 'member', key, joinedAt: Date.now() }); }
      catch (e) { const t = await api.getTrip(id).catch(() => null); if (!t) return err.textContent = errMsg(e); }   // 已經是成員就直接進去
      const t = await api.getTrip(id);
      await api.setUserTrip(me.uid, id, { title: t.title, start: t.start, end: t.end, color: t.color || '', cover: t.cover || '', role: t.owner === me.uid ? 'owner' : 'member' });
      return go('#/t/' + encodeURIComponent(id) + '/exp');
    }
    if (a === 'add') { openExp(); const d = WIDE ? DSEL : MSEL; if (F && d && d !== 'all') { F.dates = [d]; F.date = d; drawExp(); } return; }   // 選了某天就先帶那天
    if (a === 'msel') { MSEL = el.dataset.d; return render(); }
    if (a === 'dsel') { DSEL = el.dataset.d === DSEL && WIDE ? 'all' : el.dataset.d; return render(); }   // 電腦版再點同一天＝看全部
    if (a === 'dfl') { DFL = el.dataset.f; return render(); }
    if (a === 'edit') return openExp(el.dataset.id);
    if (a === 'close') return closeSheet();
    if (a === 'kind' && isOwner()) {   // 記一筆 ↔ 新增預算項目，帶著已填的名稱、金額、分類過去
      if (el.dataset.k === 'plan' && F && !F.id) { readExp(); const p = { name: F.title, amt: F.amount === '' ? null : +F.amount, cur: F.cur === 'TWD' ? 'NT' : 'JPY', mode: 'total', g: F.bg || '其他', ppl: +F.uses > 0 ? +F.uses : F.mode === 'treat' ? 1 : Math.max(1, Object.keys(F.shares).length) };
        if (p.g === '住宿' && F.dates.length) p.nights = F.dates.length; closeSheet(); return openBudget(null, p); }
      if (el.dataset.k === 'real' && B && B.f && !B.f.id) { readBudget(); const f = B.f, v = bAll(f), p = { title: f.name || '', amount: v == null ? '' : String(Math.round(v)), cur: f.cur === 'NT' ? 'TWD' : 'JPY', bg: f.g };
        closeSheet(); return openExp(null, p); }
      return;
    }
    if (F) {
      if (a === 'bgp') { readExp(); if (F.bg !== el.dataset.g) { F.bg = el.dataset.g; F.bid = ''; if (!F.id && GICO[F.bg]) F.icon = GICO[F.bg]; } return drawExp(); }
      readExp();
      if (a === 'cur') { F.cur = el.dataset.c; return drawExp(); }
      if (a === 'icon') { F.icon = el.dataset.i; return drawExp(); }
      if (a === 'dcal') return openCal();
      if (CAL && a === 'cald') { const d = el.dataset.d, i = CAL.sel.indexOf(d); if (i >= 0) CAL.sel.splice(i, 1); else CAL.sel.push(d); CAL.sel.sort(); return drawCal(); }
      if (CAL && a === 'calm') { const [y, m] = CAL.m.split('-').map(Number), t = new Date(y, m - 1 + (+el.dataset.d), 1, 12); CAL.m = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0'); return drawCal(); }
      if (CAL && a === 'calok') { if (!CAL.sel.length) return; F.dates = CAL.sel.slice(); F.date = F.dates[0]; closeCal(); return drawExp(); }
      if (a === 'calx') { closeCal(); return; }
      if (a === 'priv') { const v = el.dataset.v === '1'; if (v !== F.priv) { F.priv = v;
        if (!v && Object.keys(F.shares).length <= 1) { F.payer = F.by || me.uid; F.mode = 'equal'; F.shares = Object.fromEntries(memberList().map(m => [m.uid, 1])); } } return drawExp(); }
      if (a === 'payer') { F.payer = el.dataset.u; return drawExp(); }
      if (a === 'mode') { const m = el.dataset.m; if (m !== F.mode) { F.mode = m; const amt = +F.amount || 0, ks = Object.keys(F.shares).length ? Object.keys(F.shares) : memberList().map(x => x.uid); F.shares = Object.fromEntries(ks.map(u => [u, m === 'amount' ? Math.round(amt / ks.length) : 1])); } return drawExp(); }
      if (a === 'tog') { const u = el.dataset.u; if (u in F.shares) delete F.shares[u]; else F.shares[u] = F.mode === 'amount' ? 0 : 1; return drawExp(); }
      if (a === 'save') return await saveExp();
      if (a === 'del') { if (!confirm('確定刪除這筆？')) return; bg(api.remove(cur.id, 'expenses', F.id)); closeSheet(); return toast('已刪除'); }
    }
    if (a === 'ppl') { const v = Math.max(1, Math.min(20, pplOf() + (+el.dataset.d))); bg(api.updateTrip(cur.id, { ppl: v })); return; }
    if (a === 'badd') return openBudget();
    if (a === 'bedit') return openBudget(el.dataset.id);
    if (a === 'btog') { const g = el.dataset.g; BOPEN[g] = !BOPEN[g]; return render(); }
    if (B && B.f && ['bcur', 'bmode', 'bsave', 'bdel', 'breal'].includes(a)) {
      readBudget();
      if (a === 'breal') { const f = B.f, v = bAll(f); const p = { title: f.name, amount: v == null ? '' : String(Math.round(v)), cur: f.cur === 'NT' ? 'TWD' : 'JPY', bg: f.g, bid: f.id }; closeSheet(); return openExp(null, p); }
      if (a === 'bcur') { B.f.cur = el.dataset.c; return drawBudget(); }
      if (a === 'bmode') { B.f.mode = el.dataset.m; return drawBudget(); }
      if (a === 'bsave') return saveBudget();
      if (a === 'bdel') { if (!confirm('確定刪除這項？')) return; bg(api.remove(cur.id, 'budget', B.f.id)); closeSheet(); return toast('已刪除'); }
    }
    if (a === 'bimport') { const d = B && B.seed; if (!d) return; el.disabled = true; el.textContent = '匯入中…';
      if (d.ppl && !cur.trip.ppl) await api.updateTrip(cur.id, { ppl: d.ppl });
      for (const it of d.items) await api.add(cur.id, 'budget', { ...it, by: me.uid, at: Date.now() });
      return toast(`已匯入 ${d.items.length} 項`); }
    if (a === 'sv') { try { localStorage.setItem('tt-sv', el.dataset.v); } catch (e) {} return render(); }
    if (a === 'rate') { const v = +$('#rate').value; if (!(v > 0)) return toast('匯率要大於 0'); await api.updateTrip(cur.id, { rate: v }); return toast('匯率已更新'); }
    if (a === 'paid') { const f = el.dataset.f, t = el.dataset.t; bg(api.add(cur.id, 'settles', { from: f, to: t, amount: +el.dataset.a, at: Date.now(), by: me.uid, vis: famExpand([f, t]) })); return toast('已記成一筆轉帳'); }
    if (a === 'unpaid') { bg(api.remove(cur.id, 'settles', el.dataset.id)); return; }
    if (a === 'csv') return csv();
    if (a === 'rtab') { RTAB = el.dataset.k; return render(); }
    if (a === 'radd') { RF = null; return openResto(); }
    if (a === 'rsave') return await saveResto();
    if (a === 'rphpick') return $('#' + el.dataset.p + 'PhF').click();
    if (a === 'rphpaste') return rphClip(el.dataset.p);
    if (a === 'rphdel') { const R = rphOf(el.dataset.p); R.list.splice(+el.dataset.i, 1); R.ch = true; return rphDraw(el.dataset.p); }
    if (a === 'rphcov') { const R = rphOf(el.dataset.p), i = +el.dataset.i; if (i) { R.list.unshift(R.list.splice(i, 1)[0]); R.ch = true; rphDraw(el.dataset.p); } return; }
    if (a === 'rin') return openPlace(el.dataset.id);
    if (a === 'rinok') { const was = ((cur.restos || []).find(x => x.id === el.dataset.id) || {}).status, name = $('#pName').value.trim(), ex = readExtra('p');
      if (!name) return $('#perr').textContent = '請填店名'; if (ex.err) return $('#perr').textContent = ex.err;
      bg(api.update(cur.id, 'restos', el.dataset.id, { status: 'in', day: $('#pDay').value, meal: $('#pMeal').value, name, note: $('#pNote').value.trim(), cuisine: ex.cuisine, price: ex.price, video: ex.video, grating: ex.grating, tabelog: ex.tabelog, ...(ex.photos ? { photos: ex.photos, photo: '' } : {}), decidedAt: Date.now() })); closeSheet(); return toast(was === 'in' ? '已更新' : '已收錄'); }
    if (a === 'rno') { bg(api.update(cur.id, 'restos', el.dataset.id, { status: 'no', decidedAt: Date.now() })); return toast('已婉拒'); }
    if (a === 'rback') { await api.update(cur.id, 'restos', el.dataset.id, { status: 'pending' }); return; }
    if (a === 'rdel') { if (!confirm('確定刪除？')) return; await api.remove(cur.id, 'restos', el.dataset.id); return; }
    if (a === 'newinv') { await api.setInvite(cur.id, { key: rnd(20), expires: Date.now() + 7 * 864e5 }); return drawInvite(); }
    if (a === 'copy') { try { await navigator.clipboard.writeText(el.dataset.u); toast('已複製，貼到 LINE 群組'); } catch (e) { prompt('複製這個連結', el.dataset.u); } return; }
    if (a && a.startsWith('l_')) return await layoutAct(a, el);   // 要 await，存檔失敗（例如規則還沒發布）才會被下面的 catch 接到、跳出訊息
    if (a === 'phview') return phView(el.dataset.id);
    if (a === 'phvidadd') { const L = ytLines($('#phvid').value || ''); if (!L.length) return toast('沒有找到 YouTube 連結');
      const card = ($('#phcard') || {}).value || '', day = +(($('#phday') || {}).value || 0), t = (($('#phtime') || {}).value || '').trim(), note = (($('#phnote') || {}).value || '').trim();
      const have = new Set((cur.photos || []).filter(p => p.kind === 'video').map(p => ytId(p.url))), todo = L.filter(x => !have.has(x.id)), skip = L.length - todo.length;
      const base = (cur.photos || []).filter(p => phGroupKey(p) === phGroupKey({ card, day })).reduce((m, p) => Math.max(m, p.order || 0), 0);
      el.disabled = true; try { let n = 0; for (const x of todo) await api.add(cur.id, 'photos', { kind: 'video', url: x.url, card, day, t, note: x.note || note, order: base + (++n), by: me.uid, at: Date.now() + n }); } finally { el.disabled = false; }
      if ($('#phvid')) $('#phvid').value = ''; return toast(todo.length ? '加入了 ' + todo.length + ' 支影片' + (skip ? '（' + skip + ' 支之前加過，略過）' : '') : '這 ' + skip + ' 支之前都加過了'); }
    if (a === 'phlist') { const L = (cur.photos || []).slice().sort((x, y) => phGroupKey(x).localeCompare(phGroupKey(y)) || (x.order || 0) - (y.order || 0));
      const txt = ['Oita_Fukoka_2026 私人照片清單（' + L.length + ' 項）', '格式：類型 | 卡片 | 天 | 時間 | 尺寸 | 備註', ...L.map(p => [p.kind === 'video' ? '影片' : '照片', p.card || '-', p.day || '-', p.t || '-', p.kind === 'video' ? p.url : (p.w + 'x' + p.h), (p.note || '').replace(/\n/g, ' / ')].join(' | '))].join('\n');
      try { await navigator.clipboard.writeText(txt); toast('已複製 ' + L.length + ' 項，貼到聊天視窗'); } catch (e) { prompt('複製這段', txt); } return; }
    if (a === 'phnote') { const p = (cur.photos || []).find(x => x.id === el.dataset.id); if (!p) return; const v = prompt('這張照片的備註（會變成照片下面的手寫註記）', p.note || ''); if (v === null) return; await api.update(cur.id, 'photos', p.id, { note: v.trim() }); return toast('已更新備註'); }
    if (a === 'phdel') { if (!confirm('確定刪除這張照片？')) return; await api.remove(cur.id, 'photos', el.dataset.id); return toast('已刪除'); }
    if (a === 'phfirst') { const p = (cur.photos || []).find(x => x.id === el.dataset.id); if (!p) return; const mn = (cur.photos || []).filter(x => (x.card || '') === (p.card || '')).reduce((m, x) => Math.min(m, x.order || 0), 0); await api.update(cur.id, 'photos', p.id, { order: mn - 1 }); return; }
    if (a === 'kick') { if (!confirm('把這位成員移出這趟？（他記過的帳會保留）')) return; const u = el.dataset.u; await api.remove(cur.id, 'members', u); if (isMain() && (cur.trip.coowners || []).includes(u)) await api.updateTrip(cur.id, { coowners: cur.trip.coowners.filter(x => x !== u) }); return; }
    if (a === 'co' && isMain()) { const u = el.dataset.u, L = (cur.trip.coowners || []).filter(x => x !== u), on = !(cur.trip.coowners || []).includes(u), nm = mInfo(u).name;
      if (on && !confirm(`把 ${nm} 設為共辦人？\n共辦人的權限和你一樣（預算、餐廳、照片、邀請連結、改別人的帳），但不能設定共辦人、不能移除你。`)) return;
      await api.updateTrip(cur.id, { coowners: on ? L.concat(u) : L }); return toast(on ? `${nm} 是共辦人了` : `已取消 ${nm} 的共辦人`); }
  } catch (e) { toast(errMsg(e)); console.error(e); }
});

/* ───────── 啟動 ───────── */
me = undefined;
api.onAuth(u => { me = u; route = parse(); show(); });

/* ================= 排版（2026-11-17）：回憶錄網站每一頁由主辦人自己排 =================
   資料 trips/{id}/pages/{auto}：{day, order, layout, media:['pub:card:i'|'pubvid:card:i'|'priv:<photos 文件 id>'|'vid:<photos 文件 id>'], title, time, kind, memo, text, leg:{a,b}, by, at}
   layout：single 單張滿版／main 主圖＋縮圖列／pair 雙拼／quad 四宮格／collage 拼貼 1＋2／video 影片主頁／photovideo 照片＋影片／text 文字頁＋小地圖。
   可選的公開媒體從 /<repo>/media.json 讀（回憶錄 repo 的 tools/make_media.js 產生）；私人的就是這裡的 photos。
   pages 任何人都讀得到（只有文字與媒體編號），私人照片本身仍要登入；回憶錄網站有排頁的那天就照排的、沒有的照原本自動產生。 */
const LAYOUTS = [
  ['single', '① 單張滿版', '1 張照片，不裁切'], ['main', '② 主圖＋縮圖列', '2–9 格，照片為主、可混 1–3 支影片；點縮圖換主畫面'], ['pair', '③ 雙拼', '2 張照片並排，直幅最好'],
  ['quad', '④ 四宮格', '4 張照片，裁成正方形'], ['collage', '⑤ 拼貼 1＋2', '3 張：左邊 1 張直幅、右邊 2 張'], ['video', '⑥ 影片主頁', '1 支影片，整張相紙就是影片'],
  // 整頁構圖（2026-11-18）：不是「左相紙右文字」，整個畫面一起排
  ['full', 'Ⓑ 滿版大圖', '1 張照片鋪滿整頁，文字是角落的紙條'], ['scatter', 'Ⓒ 散落拼貼', '3–5 格大小不一、歪斜重疊（照片或影片）'], ['wide', 'Ⓓ 上圖下文', '1 張橫幅或全景照片放到全寬'],
  ['film', 'Ⓔ 底片條', '4–6 格排成一條底片（照片或影片）'], ['bigtext', 'Ⓕ 大字頁', '大標題＋一段話，照片 0–1 張'], ['wall', 'Ⓖ 拍立得牆', '6–9 格小拍立得（照片或影片），各有手寫字'], ['diptych', 'Ⓗ 雙聯夾文字', '左右各 1 格（照片或影片），文字在中間'],
  // 影片＋照片（2026-11-18）
  ['vmain', 'Ⓘ 影片＋照片縮圖', '1 支影片當主角＋1–6 張照片小縮圖'], ['vstack', 'Ⓙ 影片在上、照片一排', '1 支大影片＋下面 2–4 張小照片'], ['vtrio', 'Ⓛ 影片並排', '2–3 支影片並排＋0–3 張小照片'],
  // 一支影片＋一張照片（2026-11-19）
  ['vpin', 'Ⓜ 影片大、照片貼角落', '1 支影片當主角＋1 張照片斜貼在右下角'], ['ppin', 'Ⓝ 照片大、影片貼角落', '1 張照片當主角＋1 支影片小窗'], ['vfull', 'Ⓞ 影片鋪滿整頁', '1 支影片佔滿畫面＋1 張照片拍立得'],
  // 直式影片（Shorts）專用（2026-11-19）：不管連結是不是 /shorts/，一律用直的框
  ['sfull', 'Ⓟ 直式影片置中', '1 支直式影片放正中間、模糊背景；可加 1 張照片'], ['sduo', 'Ⓠ 直式影片＋直幅照片', '1 支直式影片＋1–2 張直幅照片排一排'], ['srow', 'Ⓡ 直式影片並排', '2–3 支直式影片像手機螢幕排開'],
  // 依實際的景點組合做的（2026-11-19）
  ['just', 'Ⓢ 原比例相片牆', '2–9 張，直的橫的混在一起也不裁切（本館 9 張、水壩 6 張、新鶴田 3 張）'], ['vgrid', 'Ⓣ 影片＋照片格', '1 支影片＋4–6 張照片（鳥田）'],
  ['sgrid', 'Ⓤ 直式影片＋照片格', '1 支直式影片＋3–4 張照片（Kawakami）'], ['pano', 'Ⓥ 全景＋影片', '第 1 張放全景或橫幅照片＋1 支影片，可再加 1–2 張（巨人新館）']];
const LFIT = { just: 1, vgrid: 1, sgrid: 1, pano: 1 };
const LMIX = { vmain: 1, vstack: 1, vduo: 1, vtrio: 1, vpin: 1, ppin: 1, vfull: 1 };
const LTALL = { sfull: 1, sduo: 1, srow: 1 };
const LOLD = { photovideo: '⑦ 照片＋影片', text: '⑧ 文字頁＋小地圖', vduo: 'Ⓚ 照片與影片並排' };   // 2026-11-19 使用者移除：選單不再出現，已經存的頁面照舊顯示、可以改選別的
const LCANVAS = { full: 1, scatter: 1, wide: 1, film: 1, bigtext: 1, wall: 1, diptych: 1, vstack: 1, vduo: 1, vtrio: 1, vpin: 1, ppin: 1, vfull: 1, sfull: 1, sduo: 1, srow: 1, just: 1, vgrid: 1, sgrid: 1, pano: 1 };
const LCAP = { single: [1, 1, 0, 0], main: [1, 9, 0, 3, 2, 9], pair: [2, 2, 0, 0], quad: [4, 4, 0, 0], collage: [3, 3, 0, 0], video: [0, 0, 1, 1], photovideo: [1, 1, 1, 3], text: [0, 0, 0, 0],
  full: [1, 1, 0, 0], scatter: [0, 5, 0, 5, 3, 5], wide: [1, 1, 0, 0], film: [0, 6, 0, 6, 4, 6], bigtext: [0, 1, 0, 0], wall: [0, 9, 0, 9, 6, 9], diptych: [0, 2, 0, 2, 2, 2],
  vmain: [1, 6, 1, 1], vstack: [2, 4, 1, 1], vduo: [1, 1, 1, 1], vtrio: [0, 3, 2, 3], vpin: [1, 1, 1, 1], ppin: [1, 1, 1, 1], vfull: [1, 1, 1, 1], sfull: [0, 1, 1, 1], sduo: [1, 2, 1, 1], srow: [0, 0, 2, 3], just: [2, 9, 0, 0], vgrid: [4, 6, 1, 1], sgrid: [3, 4, 1, 1], pano: [1, 3, 1, 1] };   // [照片最少, 照片最多, 影片最少, 影片最多, (合計最少, 合計最多：照片影片可以混)]
const lRng = (a, b) => a === b ? a : a + '–' + b;
function lNeed(k) { const c = LCAP[k]; if (k === 'text') return '這個版型不放照片（可以放小地圖與文字）'; if (c[4] != null) return '需要 ' + lRng(c[4], c[5]) + ' 格' + (c[0] || c[3] < c[5] ? (c[0] ? '，照片至少 ' + c[0] + ' 張' : '') + (c[3] < c[5] ? '，影片最多 ' + c[3] + ' 支' : '') : '，照片或影片都可以');
  return (c[1] ? '需要照片 ' + lRng(c[0], c[1]) + ' 張' : '不放照片') + (c[3] ? '、影片 ' + lRng(c[2], c[3]) + ' 支' : ''); }
function lOk(k, nPh, nVd) { const c = LCAP[k]; return k === 'text' || (nPh >= c[0] && nPh <= c[1] && nVd >= c[2] && nVd <= c[3] && (c[4] == null || (nPh + nVd >= c[4] && nPh + nVd <= c[5]))); }
let MEDIA = null, MEDIA_FOR = '', LDAY = 1, LF = null;
async function loadMedia() {
  if (!cur || MEDIA_FOR === cur.id) return; MEDIA_FOR = cur.id; MEDIA = null;
  try { const r = await fetch('/' + cur.id + '/media.json', { cache: 'no-cache' }); if (r.ok) MEDIA = await r.json(); } catch (e) {}
  if (cur && route.page === 'layout') render();
}
const lPages = day => (cur.pages || []).filter(p => p.day === day).sort((a, b) => (a.order || 0) - (b.order || 0) || (a.at || 0) - (b.at || 0));
const lName = k => (LAYOUTS.find(x => x[0] === k) || [k, LOLD[k] ? LOLD[k] + '（已停用）' : k])[1];
function mItem(id) {   // 媒體編號 → {kind:'photo'|'video', thumb, name, priv}
  const [t, a, b] = id.split(':');
  if (t === 'pub') { const m = MEDIA && MEDIA.photos.find(x => x.id === id); return m ? { kind: 'photo', thumb: '/' + cur.id + '/' + m.src, name: m.name, priv: 0 } : null; }
  if (t === 'pubvid') { const m = MEDIA && MEDIA.videos.find(x => x.id === id); return m ? { kind: 'video', thumb: 'https://i.ytimg.com/vi/' + ytId(m.url) + '/hqdefault.jpg', name: m.name, priv: 0 } : null; }
  const p = (cur.photos || []).find(x => x.id === a); if (!p) return null;
  return p.kind === 'video' ? { kind: 'video', thumb: 'https://i.ytimg.com/vi/' + ytId(p.url) + '/hqdefault.jpg', name: p.note || (CARDS && CARDS[p.card]) || '私人影片', priv: 1 }
    : { kind: 'photo', thumb: p.data, name: p.note || (CARDS && CARDS[p.card]) || '私人照片', priv: 1 };
}
function pLayout() {
  loadCards(); loadMedia();
  const own = isOwner(), dl = cur.trip ? days(cur.trip) : [];
  let h = head('排版');
  if (cur.pgErr) return h + `<div class="card small">讀不到排版：${esc(errMsg(cur.pgErr))}。<br>主辦人請確認 Firebase 的 firestore.rules 已經加上 pages 並發布。</div>`;
  if (!MEDIA) return h + `<div class="card small">讀取可選的照片清單中（/${esc(cur.id)}/media.json）…</div>`;
  const L = lPages(LDAY), dinfo = (MEDIA.days || []).find(d => d.n === LDAY) || {};
  let A = `<div class="card"><div class="small">回憶錄網站每一天的頁面由你自己排：選版型、挑照片或影片、寫一句心得。沒排的那一天會照原本的方式自動產生。</div>
    <div class="lchips" style="margin-top:8px">${dl.map((d, i) => `<button class="chip${LDAY === i + 1 ? ' on' : ''}" data-act="l_day" data-d="${i + 1}">Day ${i + 1}<small>${fmtD(d)}</small></button>`).join('')}</div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:10px;gap:8px"><b>Day ${LDAY}　${esc(dinfo.title || '')}</b><a class="lnk small" href="/${esc(cur.id)}/#/day/${LDAY}" target="_blank" rel="noopener">在回憶錄網站預覽 ↗</a></div></div>`;
  let B = `<div class="card">${L.length ? `<ol class="lrows">${L.map((p, i) => { const ph = (p.media || []).filter(x => (mItem(x) || {}).kind === 'photo').length, vd = (p.media || []).length - ph, th = (p.media || []).map(mItem).find(Boolean);
      return `<li class="lrow"><span class="n">${i + 1}</span><span class="th">${th ? `<img src="${esc(th.thumb)}" alt="" loading="lazy">` : '<i>Aa</i>'}</span><span class="b"><b>${esc(p.title || '（沒有標題）')}</b><small>${esc(lName(p.layout))}・${ph ? ph + ' 張' : ''}${vd ? (ph ? '＋' : '') + vd + ' 支影片' : ''}${!ph && !vd ? '文字' : ''}${p.time ? '・' + esc(p.time) : ''}</small></span>
      ${own ? `<span class="act"><button class="lnk" data-act="l_up" data-id="${p.id}" title="往上" ${i ? '' : 'disabled'}>↑</button><button class="lnk" data-act="l_down" data-id="${p.id}" title="往下" ${i < L.length - 1 ? '' : 'disabled'}>↓</button><button class="lnk" data-act="l_edit" data-id="${p.id}" title="修改">✎</button><button class="lnk bad" data-act="l_del" data-id="${p.id}" title="刪除">✕</button></span>` : ''}</li>`; }).join('')}</ol>`
    : `<div class="empty">Day ${LDAY} 還沒有排頁，回憶錄網站會照原本自動產生。${own ? '按「自動帶入」先用有照片的站排一版，再慢慢改。' : ''}</div>`}
    ${own ? `<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn s" style="width:auto;margin:0;padding:10px 14px" data-act="l_add">＋ 新增一頁</button>${L.length ? '' : `<button class="btn s" style="width:auto;margin:0;padding:10px 14px;background:var(--soft);color:var(--ink)" data-act="l_seed">自動帶入這天的照片與影片</button>`}</div>` : '<div class="small" style="margin-top:8px">只有主辦人能排。</div>'}</div>`;
  return h + cols(A, B);
}
function lMediaList() {   // 可選媒體：公開照片 → 私人照片 → 公開影片 → 私人影片
  const out = [];
  (MEDIA.photos || []).forEach(m => out.push({ id: m.id, kind: 'photo', thumb: '/' + cur.id + '/' + m.src, name: m.name, card: m.card, priv: 0 }));
  (cur.photos || []).filter(p => p.kind !== 'video').sort((a, b) => (a.card || '').localeCompare(b.card || '') || (a.order || 0) - (b.order || 0)).forEach(p => out.push({ id: 'priv:' + p.id, kind: 'photo', thumb: p.data, name: p.note || (CARDS && CARDS[p.card]) || (p.day ? 'Day ' + p.day + ' 隨手拍' : '私人相簿'), card: p.card, day: p.day, priv: 1, ar: p.w && p.h ? p.w / p.h : 0, note: p.note || '', order: p.order || 0 }));
  (MEDIA.videos || []).forEach(m => out.push({ id: m.id, kind: 'video', thumb: 'https://i.ytimg.com/vi/' + ytId(m.url) + '/hqdefault.jpg', name: m.name, card: m.card, priv: 0, tall: /\/shorts\//.test(m.url || '') }));
  (cur.photos || []).filter(p => p.kind === 'video').forEach(p => out.push({ id: 'vid:' + p.id, kind: 'video', thumb: 'https://i.ytimg.com/vi/' + ytId(p.url) + '/hqdefault.jpg', name: p.note || (CARDS && CARDS[p.card]) || '私人影片', card: p.card, day: p.day, priv: 1, tall: /\/shorts\//.test(p.url || ''), note: p.note || '', order: p.order || 0 }));
  return out;
}
function lSuggest(ph, vd) {   // 依一站的照片／影片組合挑版型，回傳 [版型, 媒體編號]。ph、vd 是 lMediaList 的項目
  const P = ph.map(m => m.id), V = vd.map(m => m.id), tall = vd.length > 0 && vd.every(m => m.tall), pano = ph.findIndex(m => m.ar > 1.9);
  if (!V.length) return P.length === 1 ? ['single', P] : ['just', P.slice(0, 9)];
  if (V.length === 1) {
    if (!P.length) return [tall ? 'sfull' : 'video', V];
    if (tall) return P.length <= 2 ? ['sduo', V.concat(P)] : ['sgrid', V.concat(P.slice(0, 4))];
    if (pano >= 0 && P.length <= 3) return ['pano', [P[pano]].concat(V, P.filter((x, i) => i !== pano))];
    if (P.length === 1) return ['vpin', V.concat(P)];
    if (P.length <= 3) return ['vstack', V.concat(P)];
    return ['vgrid', V.concat(P.slice(0, 6))];
  }
  if (tall && !P.length) return ['srow', V.slice(0, 3)];
  if (P.length > 3) { const v = V.slice(0, 3); return ['main', P.slice(0, 9 - v.length).concat(v)]; }
  return ['vtrio', V.slice(0, 3).concat(P.slice(0, 3))];
}
function openPage(id) {
  const p = id ? (cur.pages || []).find(x => x.id === id) : null;
  LF = p ? { id, day: p.day, layout: p.layout, media: (p.media || []).slice(), title: p.title || '', time: p.time || '', kind: p.kind || '', memo: p.memo || '', text: p.text || '', leg: p.leg || null, filt: 'all', flip: !!p.flip, caps: Object.fromEntries((p.media || []).map((id, i) => [id, (p.caps || [])[i] || ''])) }
    : { id: null, day: LDAY, layout: 'single', media: [], title: '', time: '', kind: '', memo: '', text: '', leg: null, filt: 'all', flip: false, caps: {} };
  $('#sheet').innerHTML = ''; drawPage();
}
function drawPage() {
  const f = LF, cap = LCAP[f.layout], all = lMediaList(), legs = (MEDIA.legs || {})[f.day] || [], stops = (MEDIA.stops || {})[f.day] || [];
  const list = f.filt === 'all' ? all : f.filt === 'priv' ? all.filter(m => m.priv) : f.filt === 'video' ? all.filter(m => m.kind === 'video') : all.filter(m => m.day === f.day || stops.some(s => s.card && s.card === m.card));
  const nPh = f.media.filter(x => (mItem(x) || {}).kind === 'photo').length, nVd = f.media.length - nPh;
  const ok = lOk(f.layout, nPh, nVd), need = lNeed(f.layout);
  const lOpt = L => L.map(([k, n, d]) => `<option value="${k}"${k === f.layout ? ' selected' : ''}>${n}　${d}</option>`).join('');
  if (!$('#lForm')) $('#sheet').innerHTML = `<div class="grab"></div><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">${f.id ? '修改這一頁' : 'Day ' + f.day + '　新增一頁'}</b><button class="small" data-act="close">取消</button></div>
  <div class="lprev" id="lPrev"><div class="lpvbar"><b>預覽</b><span>${[['m', '📱 手機'], ['d', '🖥 電腦'], ['x', '收起']].map(([k, n]) => `<button class="chip${LPV === k ? ' on' : ''}" data-act="l_pv" data-m="${k}">${n}</button>`).join('')}<button class="chip" data-act="l_pvbig" id="lPvBig">⤢ 放大</button></span></div><div class="lpvbox" id="lPvBox"><iframe id="lPvF" src="/${esc(cur.id)}/?embedpreview=1" title="這一頁的預覽" loading="eager"></iframe></div><div class="small" id="lPvTip" style="margin-top:4px">還沒存檔的內容也會顯示；影片在這裡不能播放。</div></div><div id="lForm"></div>`;
  const fit = f.media.length ? LAYOUTS.filter(x => lOk(x[0], nPh, nVd)) : [], onlyFit = fit.length > 0 && !f.all, curFits = fit.some(x => x[0] === f.layout);
  $('#lForm').innerHTML = `<div class="lab">版型${fit.length ? `<span class="small" style="font-weight:500;margin-left:6px">${onlyFit ? '只列出放得進目前選的照片／影片的' : '全部 ' + LAYOUTS.length + ' 種'}</span>` : ''}</div><select id="lLayout" class="inp" style="width:100%">${LOLD[f.layout] ? `<option value="${f.layout}" selected>${LOLD[f.layout]}（已停用，建議換一種）</option>` : ''}${onlyFit ? `${curFits || LOLD[f.layout] ? '' : `<optgroup label="目前選的（張數不合）"><option value="${f.layout}" selected>${lName(f.layout)}</option></optgroup>`}<optgroup label="適合目前選的 ${nPh ? nPh + ' 張照片' : ''}${nPh && nVd ? '＋' : ''}${nVd ? nVd + ' 支影片' : ''}（${fit.length} 種）">${lOpt(fit)}</optgroup><optgroup label="其他"><option value="__all">全部版型（${LAYOUTS.length} 種）…</option></optgroup>` : `${fit.length ? '<optgroup label="篩選"><option value="__fit">← 只列出適合的（' + fit.length + ' 種）</option></optgroup>' : ''}<optgroup label="相紙＋文字（左右排）">${lOpt(LAYOUTS.filter(x => !LCANVAS[x[0]] && !LMIX[x[0]]))}</optgroup><optgroup label="依你的景點組合">${lOpt(LAYOUTS.filter(x => LFIT[x[0]]))}</optgroup><optgroup label="整頁構圖">${lOpt(LAYOUTS.filter(x => LCANVAS[x[0]] && !LMIX[x[0]] && !LTALL[x[0]] && !LFIT[x[0]]))}</optgroup><optgroup label="影片＋照片">${lOpt(LAYOUTS.filter(x => LMIX[x[0]]))}</optgroup><optgroup label="直式影片（Shorts）">${lOpt(LAYOUTS.filter(x => LTALL[x[0]]))}</optgroup>`}</select>
  ${LCANVAS[f.layout] ? '' : `<label class="small" style="display:flex;align-items:center;gap:6px;margin-top:6px"><input type="checkbox" id="lFlip"${f.flip ? ' checked' : ''}> Ⓐ 左右對調（電腦版照片在右、文字在左）</label>`}
  <div class="small" style="margin-top:4px;color:${ok ? 'var(--mute)' : '#b4321f'}">${need}${f.layout !== 'text' ? `　目前 ${nPh} 張${nVd ? '＋' + nVd + ' 支' : ''}` : ''}</div>
  ${f.layout === 'text' ? '' : `<div class="lab">照片／影片<span class="small" style="font-weight:500;margin-left:6px">點了依序編號，第 1 張是主圖；再點一次取消</span></div>
  <div class="lchips">${[['day', 'Day ' + f.day + ' 的'], ['all', '全部'], ['priv', '🔒 私人'], ['video', '▶ 影片']].map(([k, n]) => `<button class="chip${f.filt === k ? ' on' : ''}" data-act="l_filt" data-k="${k}">${n}</button>`).join('')}</div>
  <div class="lpick">${list.map(m => { const at = f.media.indexOf(m.id); return `<button type="button" class="lp${at >= 0 ? ' on' : ''}${m.kind === 'video' ? ' vid' : ''}" data-act="l_pick" data-id="${esc(m.id)}" title="${esc(m.name)}"><img src="${esc(m.thumb)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">${m.kind === 'video' ? '<i>▶</i>' : ''}${m.priv ? '<s>🔒</s>' : ''}${at >= 0 ? `<b>${at + 1}</b>` : ''}<small>${esc(m.name)}</small></button>`; }).join('') || '<div class="small">這個分類沒有東西</div>'}</div>`}
  ${f.layout !== 'text' && f.media.some(x => mItem(x)) ? `<div class="lab">每張照片／影片的手寫字<span class="small" style="font-weight:500;margin-left:6px">選填；留白就用標題或私人照片的備註</span></div><div class="lcaps">${f.media.map((id, i) => { const m = mItem(id); return m ? `<div class="lcap"><span>${i + 1}</span><img src="${esc(m.thumb)}" alt=""><input class="inp" data-cap="${esc(id)}" placeholder="例如：湖上的鳥居" value="${esc(f.caps[id] || '')}"></div>` : ''; }).join('')}</div>` : ''}
  ${f.layout === 'text' ? `<div class="lab">小地圖畫哪一段</div><select id="lLeg" class="inp" style="width:100%"><option value="">整天的路線</option>${legs.map((l, i) => `<option value="${i}"${f.leg && f.leg.a === l.a && f.leg.b === l.b ? ' selected' : ''}>${esc(l.label)}</option>`).join('')}</select>` : ''}
  <div class="lab">標題<span class="small" style="font-weight:500;margin-left:6px">也可以從這天的站挑</span></div><input class="inp" id="lTitle" placeholder="例如：金鱗湖" value="${esc(f.title)}" list="lStops"><datalist id="lStops">${stops.map(s => `<option value="${esc(s.n)}">${esc(s.t)}</option>`).join('')}</datalist>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><div class="lab">時間</div><input class="inp" id="lTime" placeholder="08:00" value="${esc(f.time)}" inputmode="numeric"></div><div><div class="lab">類型</div><input class="inp" id="lKind" placeholder="景點／美食／住宿／移動" value="${esc(f.kind)}"></div></div>
  <div class="lab">一句心得<span class="small" style="font-weight:500;margin-left:6px">黃色便利貼</span></div><input class="inp" id="lMemo" placeholder="例如：沒有霧，但很安靜。" value="${esc(f.memo)}">
  <div class="lab">文字<span class="small" style="font-weight:500;margin-left:6px">可以長一點、可以換行；留白就不顯示</span></div><textarea class="inp" id="lText" rows="3">${esc(f.text)}</textarea>
  ${ok ? '' : `<div class="small" id="lWhy" style="margin-top:12px;color:#b4321f">還不能存：${need}${f.layout !== 'text' ? `，目前 ${nPh} 張${nVd ? '＋' + nVd + ' 支影片' : ''}` : ''}。請回上面調整照片，或換一個版型。</div>`}
  <button class="btn${ok ? '' : ' off'}" data-act="l_save" data-ok="${ok ? 1 : 0}" data-why="${esc(need)}" style="margin-top:14px">${f.id ? '儲存' : '加到 Day ' + f.day}</button>`;
  $('#dim').hidden = false;   // 先顯示表單再算預覽大小：表單還藏著的時候寬度是 0，預覽框會縮成 0 高（修改既有頁面時一打開看不到預覽）
  fitPrev(); sendPreview();
  $('#sheet').oninput = ev => { sendPreview(); if (ev.target.dataset && ev.target.dataset.cap !== undefined) { LF.caps[ev.target.dataset.cap] = ev.target.value; return; } LF.title = $('#lTitle').value; LF.time = $('#lTime').value; LF.kind = $('#lKind').value; LF.memo = $('#lMemo').value; LF.text = $('#lText').value; };
  $('#sheet').onchange = ev => { sendPreview(); if (ev.target.id === 'lFlip') LF.flip = ev.target.checked; if (ev.target.id === 'lLayout') { const v = ev.target.value; if (v === '__all') LF.all = true; else if (v === '__fit') LF.all = false; else LF.layout = v; drawPage(); } if (ev.target.id === 'lLeg') { const l = legs[+ev.target.value]; LF.leg = l ? { a: l.a, b: l.b } : null; } };
  $('#dim').hidden = false;
}
/* 即時預覽：iframe 開回憶錄網站的 ?embedpreview=1，用 postMessage 把目前表單的內容（含用到的私人照片）送過去，由它用真正的版面畫出來 */
let LPV = (() => { try { return localStorage.getItem('tt-lpv') || 'm'; } catch (e) { return 'm'; } })(), LPT = 0;
function pageData(f) { return { day: f.day, layout: f.layout, media: f.layout === 'text' ? [] : f.media, title: f.title.trim(), time: f.time.trim(), kind: f.kind.trim(), memo: f.memo.trim(), text: f.text.trim(), leg: f.layout === 'text' ? (f.leg || null) : null, flip: !LCANVAS[f.layout] && !!f.flip, caps: f.layout === 'text' ? [] : f.media.map(id => (f.caps[id] || '').trim()) }; }
function fitPrev() { const box = $('#lPvBox'), fr = $('#lPvF'), tip = $('#lPvTip'); if (!box || !fr) return; if (LPV === 'x') { box.style.display = 'none'; if (tip) tip.style.display = 'none'; return; } box.style.display = ''; if (tip) tip.style.display = '';
  const big = $('#lPrev').classList.contains('big'), W = LPV === 'd' ? 1280 : 390, H = LPV === 'd' ? 720 : 700, cw = box.clientWidth, sc = Math.min(cw / W, (innerHeight * (big ? .84 : .42)) / H, big ? 1.4 : 1);
  fr.style.width = W + 'px'; fr.style.height = H + 'px'; fr.style.transform = 'scale(' + sc + ')'; fr.style.left = Math.max(0, (cw - W * sc) / 2) + 'px'; box.style.height = Math.round(H * sc) + 'px'; }
function sendPreview() { clearTimeout(LPT); LPT = setTimeout(() => { const fr = $('#lPvF'); if (!fr || !fr.contentWindow || !LF || LPV === 'x') return;
  if ($('#lTitle')) { LF.title = $('#lTitle').value; LF.time = $('#lTime').value; LF.kind = $('#lKind').value; LF.memo = $('#lMemo').value; LF.text = $('#lText').value; }
  const page = pageData(LF), priv = {}; page.id = LF.id || 'preview';
  page.media.forEach(id => { const [t, a] = id.split(':'); if (t === 'priv' || t === 'vid') { const p = (cur.photos || []).find(x => x.id === a); if (p) priv[a] = { kind: p.kind || '', data: p.data || '', url: p.url || '', note: p.note || '' }; } });
  try { fr.contentWindow.postMessage({ type: 'kyu-preview', page, priv }, location.origin); } catch (e) {} }, 180); }
addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.type === 'kyu-preview-ready') sendPreview(); });
addEventListener('resize', () => fitPrev());
async function layoutAct(a, el) {
  if (a === 'l_pvbig') { const pv = $('#lPrev'), on = pv.classList.toggle('big'); el.textContent = on ? '✕ 縮回' : '⤢ 放大'; if (on && LPV === 'x') { LPV = 'm'; document.querySelectorAll('[data-act=l_pv]').forEach(b => b.classList.toggle('on', b.dataset.m === LPV)); } fitPrev(); return sendPreview(); }
  if (a === 'l_pv') { LPV = el.dataset.m; try { localStorage.setItem('tt-lpv', LPV); } catch (e) {} document.querySelectorAll('[data-act=l_pv]').forEach(b => b.classList.toggle('on', b.dataset.m === LPV)); fitPrev(); return sendPreview(); }
  if (a === 'l_day') { LDAY = +el.dataset.d; return render(); }
  if (a === 'l_add') return openPage(null);
  if (a === 'l_edit') return openPage(el.dataset.id);
  if (a === 'l_del') { if (!confirm('確定刪掉這一頁？')) return; await api.remove(cur.id, 'pages', el.dataset.id); return toast('已刪除'); }
  if (a === 'l_up' || a === 'l_down') { const L = lPages(LDAY), i = L.findIndex(p => p.id === el.dataset.id), j = a === 'l_up' ? i - 1 : i + 1; if (i < 0 || j < 0 || j >= L.length) return;
    // 重新編號整天（避免 order 相同）
    const seq = L.slice(); [seq[i], seq[j]] = [seq[j], seq[i]];
    for (let k = 0; k < seq.length; k++) if ((seq[k].order || 0) !== k + 1) await api.update(cur.id, 'pages', seq[k].id, { order: k + 1 });
    return; }
  if (a === 'l_filt') { LF.filt = el.dataset.k; return drawPage(); }
  if (a === 'l_pick') { const id = el.dataset.id, at = LF.media.indexOf(id); if (at >= 0) LF.media.splice(at, 1); else LF.media.push(id); return drawPage(); }
  if (a === 'l_save') { const f = LF, base = lPages(f.day).reduce((m, p) => Math.max(m, p.order || 0), 0);
    if (el.dataset.ok !== '1') { const w = $('#lWhy'); if (w) w.scrollIntoView({ block: 'center', behavior: 'smooth' }); return toast('還不能存：' + el.dataset.why); }
    if (el.dataset.busy) return; el.dataset.busy = 1; const lbl = el.textContent; el.textContent = '儲存中…';
    const data = Object.assign(pageData(f), { by: me.uid, at: Date.now() });
    try { if (f.id) { const old = (cur.pages || []).find(x => x.id === f.id); data.order = old && old.order != null ? old.order : base + 1; await api.set(cur.id, 'pages', f.id, data); } else { data.order = base + 1; await api.add(cur.id, 'pages', data); } }
    catch (e) { delete el.dataset.busy; el.textContent = lbl; console.error(e); return toast(/permission/i.test((e && (e.code || e.message)) || '') ? '存不進去：Firebase 的規則還沒有 pages，請把 firestore.rules 貼到主控台發布' : '存不進去：' + errMsg(e)); }
    closeSheet(); return toast((f.id ? '已儲存' : '已加到 Day ' + f.day) + '，回憶錄網站重新整理就會更新'); }
  if (a === 'l_seed') { if (lPages(LDAY).length) return; const stops = (MEDIA.stops || {})[LDAY] || [], all = lMediaList(), seen = {}; let n = 0;
    const addPg = async (ph, vd, title, time, kind) => { const [layout, media] = lSuggest(ph, vd); await api.add(cur.id, 'pages', { day: LDAY, order: ++n, layout, media, title, time, kind, memo: '', text: '', leg: null, by: me.uid, at: Date.now() }); };
    const earlier = c => Object.keys(MEDIA.stops || {}).some(k => +k < LDAY && (MEDIA.stops[k] || []).some(x => x.card === c));   // 前幾天已經出現過的站（例如前一晚的住宿）不重複帶
    for (const s of stops) { if (!s.card || seen[s.card] || earlier(s.card)) continue; seen[s.card] = 1; const ph = all.filter(m => m.kind === 'photo' && m.card === s.card), vd = all.filter(m => m.kind === 'video' && m.card === s.card); if (!ph.length && !vd.length) continue;
      await addPg(ph, vd, (CARDS && CARDS[s.card]) || s.n, s.t, s.k); }
    const snaps = all.filter(m => m.priv && !m.card && m.day === LDAY).sort((x, y) => x.order - y.order), groups = [];
    snaps.forEach(m => { const g = groups.find(x => x.note === m.note && m.note); if (g) g.items.push(m); else groups.push({ note: m.note, items: [m] }); });
    for (const g of groups) await addPg(g.items.filter(m => m.kind === 'photo'), g.items.filter(m => m.kind === 'video'), (g.note || '隨手拍').split('\n')[0], '', '隨手拍');
    return toast(n ? '帶入了 ' + n + ' 頁，可以再改' : '這天沒有照片或影片'); }
}

// 書本版回憶錄的私人媒體（book.js）：把主程式的工具交給它
BOOKM.bookInit({ api, cur: () => cur, me: () => me, esc, toast, render: () => { if (cur && route.page === 'book') render(); }, head, tabs, isOwner });
