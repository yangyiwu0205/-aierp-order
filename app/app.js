/**
 * 景麒查貨 —— 公司員工手機（安卓 APP、iPhone 加到主畫面共用這一份）
 * 查庫存（照片、貨號、條碼）、看新品；勾了「可以調庫位」的人多一個「庫位」（loc.js）。
 * 資料由雲端 sales-quote/App.gs 給；看不看得到成本是雲端決定的，這裡只是有給才顯示。
 * 成本、成交價、客戶賣價都要點了才出現（使用者 2026-12-17：客戶在旁邊會看到），成本 15 秒後自動蓋回去。
 */
(() => {
  const API = window.APP_API || 'https://script.google.com/macros/s/AKfycbxbcwAR4-lWp-8ybzAAev1yzBTmz-6ITqWSoGP5blVMvHoOCl5OUgPzF6Aaq03b651E/exec';
  const APK = 'jingqi-app.apk';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: 2 }));
  const LS = {
    get: (k) => { try { return JSON.parse(localStorage.getItem('jq_' + k)); } catch { return null; } },
    set: (k, v) => localStorage.setItem('jq_' + k, JSON.stringify(v)),
    del: (k) => localStorage.removeItem('jq_' + k),
  };
  const native = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.StaffNative : null;
  const ua = navigator.userAgent;
  const IOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const ANDROID = /Android/.test(ua);
  const INSTALLED = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const S = { tab: 'home', q: '', snap: null, news: null, show: 30, at: 0, moved: false, seen: 0 };

  let toastT;
  const say = (t) => {
    const e = $('#toast');
    e.textContent = t; e.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { e.hidden = true; }, 3500);
  };

  // --- 手機裡存的資料（沒網路也能查上次的庫存；照片看過就不用再下載） ---
  const dbp = new Promise((ok) => {
    const r = indexedDB.open('jingqi', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ok(null);
  });
  const kv = async (mode, fn) => {
    const d = await dbp;
    if (!d) return null;
    return new Promise((ok) => {
      const t = d.transaction('kv', mode), q = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(q?.result ?? null);
      t.onerror = t.onabort = () => ok(null);
    });
  };
  const kget = (k) => kv('readonly', (s) => s.get(k));
  const kset = (k, v) => kv('readwrite', (s) => s.put(v, k));
  const kclear = () => kv('readwrite', (s) => s.clear());
  const kclearKeep = () => kv('readwrite', (s) => { s.delete(IDBKeyRange.upperBound('lph:', true)); return s.delete(IDBKeyRange.lowerBound('lph;')); });   // 只留還沒上傳的庫位照片（lph: 開頭）

  // 登出或被停用：手機裡存的庫存、新品也清掉。keep＝被停用：還沒上傳的庫位先留著，同一個人重新開通再補傳
  async function wipe(keep) {
    const left = L.leave(keep);                                          // 要在刪掉 tok、me 之前
    Q.clear();
    ['tok', 'me', 'seen', 'asked'].forEach(LS.del);
    S.snap = null; S.snapError = ''; S.news = null; running = null; L.wipe();          // running：讓下一個登入的人馬上重新抓
    await (left ? kclearKeep() : kclear());
    native?.clear?.();
  }

  async function call(a, arg = {}) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 45000);
    const tok = LS.get('tok') || '';
    let j;
    try {
      // text/plain：Google 不收預檢請求
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ page: 'app', a, tok, ...arg }), signal: ac.signal });
      j = await r.json();
    } catch { throw new Error('連不上網路，請稍後再試'); } finally { clearTimeout(t); }
    if ((LS.get('tok') || '') !== tok) throw new Error('這支手機已經登出');   // 等的時候登出或換人了：晚到的資料不能再寫回手機
    if (j.ok) return j.data ?? true;
    if (j.err === 'OUT' && LS.get('tok')) { await wipe(true); join(j.msg); }
    throw new Error(j.msg || j.err || '出了點問題，請再試一次');
  }

  // --- 安裝／開通 ---
  const shell = (html) => { $('#app').innerHTML = `<header><div class="bar"><b>景麒查貨</b></div></header><main>${html}</main>`; };

  function install() {
    const inLine = /Line\//.test(ua);
    if (IOS) {
      const safari = /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua) && !inLine;
      return shell(`<div class="card"><h2>iPhone 安裝方法</h2>
        ${safari ? '' : '<div class="msg">請先用 <b>Safari</b> 打開這個網址，再照下面做。</div>'}
        <ol><li>按 Safari 的<b>分享</b>按鈕（方框加往上的箭頭）</li><li>往下找到<b>加入主畫面</b>，再按右上角<b>加入</b></li>
        <li>回到手機桌面，打開<b>景麒查貨</b></li><li>輸入公司給你的開通碼</li></ol></div>`);
    }
    shell(`<div class="card"><h2>安卓手機安裝方法</h2>
      ${inLine ? '<div class="msg">在 LINE 裡不能下載。請按右上角的選單，選「用其他瀏覽器開啟」。</div>' : ''}
      <a href="${APK}" download><button class="pri w">下載 APP</button></a>
      <ol><li>下載完按<b>開啟</b></li><li>如果手機問能不能安裝，選<b>允許</b></li><li>打開<b>景麒查貨</b>，輸入公司給你的開通碼</li></ol></div>`);
  }

  function join(msg) {
    const left = LS.get('locleft')?.moves.length;
    shell(`${msg ? `<div class="msg bad">${esc(msg)}</div>` : ''}${left ? `<div class="msg">還有 ${left} 筆庫位沒上傳，先留在這支手機。同一個人重新開通會自動補傳，換別人開通就會清掉。</div>` : ''}<div class="card"><h2>第一次使用</h2>
      <div>請輸入公司給你的 8 位數開通碼，只要輸入這一次。</div>
      <input class="code" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" aria-label="開通碼">
      <div id="jm"></div><button class="pri w" id="go">開始使用</button></div>`);
    const bad = (t) => { $('#jm').innerHTML = `<div class="msg bad">${esc(t)}</div>`; };
    const go = async () => {
      const code = $('#code').value.replace(/\D/g, ''), b = $('#go');
      if (code.length !== 8) return bad('開通碼是 8 個數字');
      b.disabled = true; b.textContent = '確認中…';
      try {
        const d = await call('join', { code, ua: native ? '安卓 APP' : IOS ? 'iPhone' : ANDROID ? '安卓網頁' : '電腦' });
        LS.set('tok', d.tok); LS.set('me', { name: d.name, cost: d.cost, loc: d.loc, vapid: d.vapid });
        if (!L.resume()) await kclear();
        start();
      } catch (e) { bad(e.message); b.disabled = false; b.textContent = '開始使用'; }
    };
    $('#go').onclick = go;
    $('#code').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }

  // --- 畫面 ---
  const go = (h) => { location.hash = h; };
  const back = () => { if (S.moved) history.back(); else go('home'); };
  const when = (s) => String(s || '').replace(/^\d{4}-0?(\d+)-0?(\d+)[ T](\d+:\d+).*$/, '$1/$2 $3');
  const asof = () => `<div class="k mid asof">庫存是 ${esc(when(S.snap.at))} 的</div>`;
  const row = (l, v) => (v ? `<div class="row"><span>${l}</span><b>${esc(v)}</b></div>` : '');
  const money = (l, v) => (v == null ? '' : row(l, '$' + num(v)));      // 雲端只給勾了成本的人，沒給就不顯示
  // 成本預設蓋住：點了才看，15 秒後、切到別的 APP 都會自動蓋回去
  let hideT;
  const hideAll = () => { clearTimeout(hideT); $$('[data-hide]').forEach((b) => b.hide?.()); if ($('#pr')) $('#pr').innerHTML = ''; };
  function reveal(b, html, box, tip) {
    const cover = box.innerHTML, text = b === box ? null : b.textContent;
    b.hide = () => { b.on = false; box.innerHTML = cover; if (text) b.textContent = text; };
    b.onclick = () => {
      const on = b.on; hideAll();
      if (on) return;
      b.on = true; box.innerHTML = html; if (text) b.textContent = tip;
      hideT = setTimeout(hideAll, 15e3);
    };
  }
  const pic = (k, h, cls = 'ph') => (h ? `<div class="${cls}" data-pic="${esc(k)}" data-h="${esc(h)}">…</div>` : `<div class="${cls}">沒有照片</div>`);
  const unseen = () => (S.news?.list ?? []).filter((x) => x.t > (LS.get('seen') || 0)).length;

  let findT;                                       // 打字後延遲搜尋；換頁要取消（route）

  const canQuote = () => !!LS.get('me')?.cost;
  const greeting = () => {
    const hour = new Date().getHours();
    return hour < 12 ? '早安' : hour < 18 ? '午安' : '晚安';
  };
  const icons = {
    find: 'M16 16l6 6 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    quote: 'M4 2h11l5 5v15H4z M14 2v6h6 M8 12h8 M8 16h8',
    news: 'M2 7l10-5 10 5v11l-10 5-10-5z M2 7l10 5 10-5 M12 12v11',
    quotes: 'M3 6h13v16H3z M8 6V2h13v15h-5 M7 11h5 M7 15h4',
    loc: 'M12 22S4 14 4 9a8 8 0 0 1 16 0q0 5-8 13 M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    scan: 'M2 5v14 M6 5v14 M9 5v14 M14 5v14 M16 5v14 M21 5v14',
    shop: 'M3 10v12h18V10 M1 9l3-7h16l3 7q-4 4-7 0-4 4-8 0-3 4-7 0 M9 22v-7h6v7'
  };
  const icon = (key) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[key]}"/></svg>`;
  function home(n) {
    const tile = (key, label, cls = '') => `<button class="${cls}" data-page="${key}">${icon(key)}${label}</button>`;
    $('#m').innerHTML = `<div class="tiles">${tile('find','查庫存','hero pri')}
      ${canQuote() ? tile('quote','做報價','hero orange') : ''}
      ${tile('news','新品' + (n ? '<span class="dot">' + n + '</span>' : ''))}
      ${canQuote() ? tile('quotes','我的報價單') : ''}${L.on() ? tile('loc','庫位') : ''}</div>`;
    $$('[data-page]').forEach(b => { b.onclick = () => { if (b.dataset.page === 'loc') S.q = ''; go(b.dataset.page); }; });
  }
  function frame() {
    const n = unseen(), loc = S.tab === 'loc', find = S.tab === 'find' || loc;
    const title = { home: greeting(), find: '查庫存', loc: '庫位', loc1: '庫位', news: '新品', set: '設定', quote: '報價單', quotes: '我的報價單', customer: '選客戶', pick: '加商品' };
    $('#app').innerHTML = `<header><div class="bar"><b>${title[S.tab]}</b><button id="set">設定</button></div>
      ${find ? `<form class="find" id="ff"><input id="q" type="search" enterkeyhint="search" placeholder="貨號、品名、條碼" value="${esc(S.q)}" autocomplete="off" aria-label="貨號、品名、條碼"><button type="button" id="cam">${icon("scan")}掃條碼</button></form>` : ''}</header>
      <main id="m"></main>
      <nav><button data-t="home" class="${S.tab === 'home' ? 'on' : ''}">首頁</button><button data-t="find" class="${S.tab === 'find' ? 'on' : ''}">查庫存</button>
        ${L.on() ? `<button data-t="loc" class="${loc || S.tab === 'loc1' ? 'on' : ''}">庫位<span class="dot wait" id="lb" hidden></span></button>` : ''}
        ${canQuote() ? `<button data-t="quote" class="${Q.page(S.tab) ? 'on' : ''}">報價</button>` : ''}
        <button data-t="news" class="${S.tab === 'news' ? 'on' : ''}">新品${n ? `<span class="dot">${n}</span>` : ''}</button></nav>`;
    $$('nav [data-t]').forEach((b) => { b.onclick = () => { if (b.dataset.t === 'loc') S.q = ''; if (location.hash === '#' + b.dataset.t) route(); else go(b.dataset.t); }; });
    L.badge();
    $('#set').onclick = () => go('set');
    if (S.tab === 'home') return home(n);
    if (Q.page(S.tab)) return Q.render();
    if (S.tab === 'news') return news();
    if (S.tab === 'set') return settings();
    if (S.tab === 'loc1') return;                 // 內容由 loc.js 畫
    const q = $('#q');
    const run = () => { S.q = q.value; S.show = 30; list(); };
    q.oninput = () => { S.q = q.value; S.show = 30; clearTimeout(findT); findT = setTimeout(list, 200); };   // 字先記住，換頁回來才不會少字
    $('#ff').onsubmit = (e) => { e.preventDefault(); clearTimeout(findT); run(); q.blur(); };
    $('#cam').onclick = scan;
    list();
  }

  const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase();
  const index = new WeakMap();              // 搜尋用的小寫文字，不存進手機
  function match(query = S.q) {
    const q = norm(query).trim();
    if (!q || !S.snap) return [];
    const words = q.split(/\s+/), hit = [];
    for (const p of S.snap.items) {
      let x = index.get(p);
      if (!x) index.set(p, x = { k: norm(p.k), b: norm(p.b), all: [p.k, p.n, p.b, p.s].map(norm).join(' ') });
      if (!words.every((w) => x.all.includes(w))) continue;
      const rank = x.k === q || x.b === q ? 0 : x.k.startsWith(q) ? 1 : x.b.startsWith(q) ? 2 : 3;
      hit.push([rank, p.q > 0 ? 0 : 1, p]);
    }
    return hit.sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2].k < b[2].k ? -1 : 1)).map((h) => h[2]);
  }

  const where = (p) => { const t = L.cur(p); return `<div class="where ${t ? '' : 'no'}">${t ? esc(t) : '沒有庫位'}</div>`; };
  function list() {
    const m = $('#m');
    if (!m) return;
    if (!S.snap) { m.innerHTML = '<div class="empty">' + esc(S.snapError || '正在下載庫存…') + '</div>'; return; }
    if (!S.q.trim() && S.tab === 'loc') return L.home();
    if (!S.q.trim()) { m.innerHTML = `<div class="empty">打貨號或品名，<br>或按「掃條碼」</div>${asof()}`; return; }
    const r = match();
    if (!r.length) { m.innerHTML = `<div class="empty">找不到「${esc(S.q)}」<br>請少打幾個字再試</div>${asof()}`; return; }
    m.innerHTML = r.slice(0, S.show).map((p) => `<button class="it" data-k="${esc(p.k)}">${pic(p.k, p.p)}
        <div class="t"><div class="n">${esc(p.n)}</div><div class="k">${esc(p.k)}${p.x ? '・停售' : ''}</div>${p.b ? `<div class="k">${esc(p.b)}</div>` : ''}${L.on() ? where(p) : ''}${p.r != null ? `<div class="pr">$${num(p.r)}</div>` : ''}</div>
        <div class="q ${p.q > 0 ? '' : 'no'}"><b>${num(p.q)}</b>${esc(p.u || '')}</div></button>`).join('')
      + (r.length > S.show ? `<button class="w" id="more">再看更多（共 ${r.length} 個）</button>` : '') + asof();
    $$('.it', m).forEach((b) => { b.onclick = () => go((S.tab === 'loc' ? 'l=' : 'p=') + encodeURIComponent(b.dataset.k)); });
    if ($('#more')) $('#more').onclick = () => { S.show += 30; list(); };
    pics();
  }

  function detail(k) {
    const p = S.snap?.items.find((x) => x.k === k);
    S.tab = 'find'; frame(); $('.find').hidden = true;
    // 使用者 2027-01-02：主要看 照片、庫存、庫位、價格、歷史價格 → 放最上面、字最大，其他資料放後面
    const cost = LS.get('me')?.cost, lo = L.on(), fact = (l, v, c = '') => `<div class="fact ${c}"><span>${l}</span>${v}</div>`;
    $('#m').innerHTML = `<button class="bk">← 回上一頁</button>${p ? `<div class="card item">${pic(p.k, p.p, 'big')}<h2>${esc(p.n)}</h2>
      <div class="facts">${fact('庫存', `<b class="stock ${p.q > 0 ? '' : 'no'}">${num(p.q)} ${esc(p.u || '')}</b>`, lo ? '' : 'wide')}
        ${lo ? fact('庫位', where(p)) : ''}
        ${cost ? fact('售價', p.r == null ? '<b class="nil">沒有標價</b>' : `<b>$${num(p.r)}</b>`) + '<button class="fact" id="sp"><span>歷史價格</span><b>點我看</b></button>' : ''}</div>
      ${cost ? '<div id="pp"></div><button class="pri w" id="addQuote">加入報價單</button>' : ''}
      ${lo ? '<button class="w" id="lc">調庫位</button>' : ''}
      ${cost ? '<button class="w" id="sc" data-hide>看成本</button><div id="cs"></div>' : ''}
      <div class="more">${row('貨號', p.k)}${row('條碼', p.b)}${row('規格', p.s)}${p.x ? row('狀態', '停售') : ''}</div></div>${asof()}` : '<div class="empty">找不到這個商品</div>'}`;
    $('.bk').onclick = back;
    if ($('#lc')) $('#lc').onclick = () => go('l=' + encodeURIComponent(p.k));
    if (p && canQuote()) $('#addQuote').onclick = () => Q.addProduct(p);
    if ($('#sc')) reveal($('#sc'), money('成本', p.c) + money('上次成交價', p.l) || '<div class="k mid">這個商品沒有成本資料</div>', $('#cs'), '蓋起來');
    if ($('#sp')) $('#sp').onclick = () => prices(p);
    scrollTo(0, 0); pics();
  }

  // 歷史價格：先問要查哪個客戶，不會一打開就把別的客戶的價錢亮出來
  function prices(p) {
    const box = $('#pp');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    box.innerHTML = `<form class="cf"><input id="cq" type="search" enterkeyhint="search" placeholder="客戶名稱" autocomplete="off" aria-label="客戶名稱"><button class="pri">查</button></form>
      <button class="w" id="rc">看最近賣過的價格</button><div id="pr"></div>`;
    let n = 0;
    const ask = async (q) => {
      const me = ++n, out = $('#pr');
      hideAll(); out.innerHTML = '<div class="empty">查詢中…</div>';
      let h;
      try {
        const r = await call('sales', { k: p.k, q });
        h = r.list.map((x) => `<div class="row"><span>${esc(x.n)}<br><small>${esc(x.d.replace(/-/g, '/'))}　${num(x.q)} ${esc(p.u || '')}</small></span><b>$${num(x.p)}</b></div>`).join('')
          || `<div class="empty">${!q ? '兩年內沒有賣過' : r.found ? '這個客戶兩年內沒買過這個商品' : `找不到客戶「${esc(q)}」`}</div>`;
        if (r.total > r.list.length) h += `<div class="k mid">只列最近 ${r.list.length} 個客戶，要找別的請打客戶名稱</div>`;
      } catch (e) { h = `<div class="msg bad">${esc(e.message)}</div>`; }
      if (me !== n || !out.isConnected) return;
      out.innerHTML = h; out.scrollIntoView({ block: 'center' });
    };
    $('.cf').onsubmit = (e) => { e.preventDefault(); const q = $('#cq').value.trim(); if (!q) return say('請先打客戶名稱'); $('#cq').blur(); ask(q); };
    $('#rc').onclick = () => ask('');
    box.scrollIntoView({ block: 'nearest' });
  }

  function news() {
    const m = $('#m'), seen = S.seen, l = S.news?.list;   // 用進這一頁時的時間，背景重畫「新」才不會不見
    if (!l) { m.innerHTML = '<div class="empty">正在下載新品…</div>'; return; }
    if (!l.length) { m.innerHTML = '<div class="empty">目前沒有新品</div>'; return; }
    m.innerHTML = l.map((x) => `<div class="card">${pic('N:' + x.id, x.p, 'big')}<h2>${x.t > seen ? '<span class="new">新</span>' : ''}${esc(x.title)}</h2>
      <div class="pay">${S.news.cost ? `<button class="eye" data-hide data-c="${esc(num(x.cost))}">成本<b>點我看</b></button>` : ''}<div>廠商售價<b>$${num(x.price)}</b></div></div>
      ${row('貨號', x.sku)}${row('規格', x.spec)}${row('廠商', x.vendor)}${row('說明', x.note)}
      <div class="k">${new Date(x.t).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} 發佈</div></div>`).join('');
    $$('.eye').forEach((b) => reveal(b, `成本<b>$${esc(b.dataset.c)}</b>`, b));
    pics();
    const t = Math.max(...l.map((x) => x.t));
    if (t > (LS.get('seen') || 0)) { LS.set('seen', t); native?.seen?.({ t }); $('[data-t="news"] .dot')?.remove(); }
  }

  // --- 照片：捲到才抓，一次抓一批縮圖；大張的先顯示縮圖再換清楚的 ---
  const mem = new Map();
  const jpg = (d) => 'data:image/jpeg;base64,' + d;
  function put(el, src) {
    const i = new Image();
    i.className = el.className; i.alt = ''; i.src = src;
    i.dataset.pic = el.dataset.pic; i.dataset.h = el.dataset.h;
    el.replaceWith(i);
    if (i.classList.contains('big')) full(i);
  }
  const boxes = (k) => $$('div[data-pic]').filter((x) => x.dataset.pic === k);
  let io, picT;
  const want = new Set();
  function pics() {
    io?.disconnect();
    io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); one(e.target); } }), { rootMargin: '500px' });
    $$('div[data-pic]').forEach((e) => io.observe(e));
  }
  async function one(el) {
    const { pic: k, h } = el.dataset;
    const hit = mem.get(h) || await kget('t:' + h);
    if (hit) { mem.set(h, hit); if (el.isConnected) put(el, hit); return; }
    want.add(k);
    clearTimeout(picT); picT = setTimeout(fetchPics, 120);
  }
  async function fetchPics() {
    const ks = [...want].slice(0, 20);
    if (!ks.length) return;
    ks.forEach((k) => want.delete(k));
    try {
      const r = await call('thumbs', { ks });
      for (const k of ks) {
        const g = r[k];
        if (g) { mem.set(g.h, jpg(g.d)); kset('t:' + g.h, jpg(g.d)); }
        boxes(k).forEach((el) => { if (g) put(el, jpg(g.d)); else el.textContent = '沒有照片'; });
      }
    } catch { ks.flatMap(boxes).forEach((x) => { x.textContent = '照片沒載到'; }); }
    if (want.size) fetchPics();
  }
  async function full(img) {
    const { pic: k, h } = img.dataset;
    let d = await kget('f:' + h);
    if (!d) {
      try { const r = await call('photo', { k }); if (r.d) { d = jpg(r.d); kset('f:' + r.h, d); } } catch { /* 先看縮圖 */ }
    }
    if (d) img.src = d;
  }

  // --- 掃條碼 ---
  let zx;
  const loadZX = () => (zx ??= new Promise((ok, bad) => {
    const s = document.createElement('script');
    s.src = 'zxing.min.js'; s.onload = ok;
    s.onerror = () => { zx = null; bad(new Error('掃描程式沒載到，請再試一次')); };
    document.head.append(s);
  }));
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
  /** 回一個 (video) => 條碼或 null */
  async function reader() {
    try {
      if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) {
        const bd = new BarcodeDetector({ formats: FORMATS });
        return async (v) => (await bd.detect(v))[0]?.rawValue ?? null;
      }
    } catch { /* 用 ZXing */ }
    await loadZX();
    const Z = window.ZXing, rd = new Z.MultiFormatReader();
    rd.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, FORMATS.map((f) => Z.BarcodeFormat[f.toUpperCase()])], [Z.DecodeHintType.TRY_HARDER, true]]));
    const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
    return async (v) => {
      cv.width = v.videoWidth; cv.height = Math.round(v.videoHeight / 2);
      g.drawImage(v, 0, -v.videoHeight / 5);          // 只看紅線附近那一段
      return rd.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(cv)))).getText();
    };
  }
  let camAsk = null;                               // 正在等相機打開的那一次；擋連按
  /** 開相機掃：onCode(條碼) 回一句話＝顯示出來、相機不關繼續掃；沒回＝關掉 */
  async function scanCam({ tip = '把條碼對準紅線', stop: quit = '取消', onCode, onEnd }) {
    if (camAsk || $('#scan')) return;
    const me = camAsk = { left: false };
    const free = () => { if (camAsk === me) camAsk = null; };
    const leave = () => { me.left = true; free(); };                    // 等的時候換頁：這次不算，新的一頁可以再按
    addEventListener('hashchange', leave, { once: true });
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }); }
    catch (e) { return me.left ? undefined : say(e.name === 'NotAllowedError' ? '請到手機設定，允許「景麒查貨」使用相機' : '相機打不開，請關掉其他用相機的程式再試'); }
    finally { free(); removeEventListener('hashchange', leave); }
    if (me.left) return stream.getTracks().forEach((t) => t.stop());
    const box = document.createElement('div');
    box.id = 'scan';
    box.innerHTML = '<video playsinline muted autoplay></video><div class="line"></div><p></p><button></button>';
    $('p', box).textContent = tip; $('button', box).textContent = quit;
    document.body.append(box);
    let on = true;
    const stop = () => { on = false; stream.getTracks().forEach((t) => t.stop()); box.remove(); removeEventListener('hashchange', stop); onEnd?.(); };
    $('button', box).onclick = stop;
    addEventListener('hashchange', stop, { once: true });
    const v = $('video', box);
    v.srcObject = stream;
    let read, last = '', lastAt = 0;
    try { await v.play(); read = await reader(); } catch (e) { stop(); return say(e.message); }
    while (on) {
      await new Promise((r) => setTimeout(r, 130));
      if (!on || !v.videoWidth) continue;
      let c = null;
      try { c = await read(v); } catch { /* 這一格沒有條碼 */ }
      if (!c || !on) continue;
      if (c === last && Date.now() - lastAt < 3000) { lastAt = Date.now(); continue; }   // 同一個還在鏡頭前，不要算兩次
      last = c; lastAt = Date.now(); navigator.vibrate?.(60);
      const t = onCode(c);
      if (t) $('p', box).textContent = t; else stop();
    }
  }
  const scan = () => scanCam({ onCode: (c) => {
    S.q = c; S.show = 30; frame();
    const r = match();
    if (r.length === 1) go((S.tab === 'loc' ? 'l=' : 'p=') + encodeURIComponent(r[0].k));
  } });
  /** 條碼或貨號完全一樣的商品（一個商品可能有好幾個條碼） */
  const exact = (c) => { const q = norm(c).trim(); return (S.snap?.items ?? []).filter((p) => norm(p.k) === q || norm(p.b).split(/[\s,;/]+/).includes(q)); };

  // --- 通知：安卓 APP 由手機背景問雲端；iPhone 用網頁推播 ---
  const un64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const canPush = () => !native && 'serviceWorker' in navigator && 'PushManager' in window;
  async function pushState() {
    if (native) return (await native.status()).on;
    if (!canPush() || Notification.permission !== 'granted') return false;
    return !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription());
  }
  async function pushOn() {
    const DENY = '請到手機設定，允許「景麒查貨」的通知';
    if (native) {
      const r = await native.enable({ url: API, tok: LS.get('tok'), seen: LS.get('seen') || Date.now() });
      if (!r.on) throw new Error(DENY);
      return;
    }
    if (!canPush()) throw new Error(IOS ? 'iPhone 要更新到 iOS 16.4 以上才有通知' : '這個瀏覽器不支援通知');
    if (await Notification.requestPermission() !== 'granted') throw new Error(DENY);
    const vapid = LS.get('me')?.vapid;
    if (!vapid) throw new Error('公司主機還沒設定好通知，請晚點再試');
    const pm = (await navigator.serviceWorker.ready).pushManager;
    let s = await pm.getSubscription();
    if (s && LS.get('vapid') !== vapid) { await s.unsubscribe(); s = null; }      // 公司換了主機：重新登記
    s ??= await pm.subscribe({ userVisibleOnly: true, applicationServerKey: un64(vapid) });
    await call('sub', { sub: s.toJSON() });
    LS.set('vapid', vapid);
  }

  async function settings() {
    const me = LS.get('me') || {}, on = await pushState().catch(() => false);
    if (S.tab !== 'set') return;
    $('#m').innerHTML = `<button class="bk">← 回上一頁</button>
      <div class="card"><h2>${esc(me.name || '')}</h2>
        <div class="row"><span>新品通知</span><b>${on ? '已打開' : '沒打開'}</b></div>
        ${on ? '' : '<button class="pri w" id="pn">打開新品通知</button>'}</div>
      <div class="card"><div class="row" style="border:0"><span>庫存時間</span><b>${esc(when(S.snap?.at))}</b></div>
        <button class="w" id="rf">重新抓最新資料</button></div>
      <button class="w" id="lo">登出這支手機</button>`;
    $('.bk').onclick = back;
    if ($('#pn')) $('#pn').onclick = async () => { try { await pushOn(); say('新品通知已打開'); settings(); } catch (e) { say(e.message); } };
    $('#rf').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = '抓資料中…';
      try { await refresh(true); say('已經是最新的'); } catch (x) { say(x.message); }
      if (S.tab === 'set' && LS.get('tok')) settings();
    };
    $('#lo').onclick = async () => {
      const n = L.unsent();
      if (!confirm(`${n ? `還有 ${n} 筆庫位沒上傳，登出就不見了！\n` : ''}登出後要公司給新的開通碼才能再用，確定登出？`)) return;
      try { await call('leave'); } catch { /* 沒網路也讓他登出 */ }
      await wipe(); go(''); join();
    };
  }

  // --- 資料更新：打開時、開著每 3 分鐘、切回來（超過 1 分鐘）自動抓；沒變就不重畫 ---
  let running = null;
  function refresh(force, gap = 3 * 60e3) {
    if (running) return running;
    if (!force && Date.now() - S.at < gap) return Promise.resolve();
    const job = (async () => {
      try {
        const [me, sn, nw] = await Promise.all([call('me'), call('snap', { ver: S.snap?.ver || '' }), call('news')]);
        const access = canQuote() !== !!me.cost, had = L.on(), newer = JSON.stringify(nw) !== JSON.stringify(S.news), fresh = !sn.same || newer;
        LS.set('me', me);
        if (!sn.same) { S.snap = sn; kset('snap', sn); }
        S.news = nw; kset('news', nw); S.at = Date.now();
        L.sync().catch(() => {});                                       // 好了會自己重畫
        if (access && !canQuote()) Q.clear();
        if (access || had !== L.on()) return S.tab === 'news' ? frame() : route();
        if (!fresh) return;
        if (Q.page(S.tab)) {
          const n = unseen();
          $('nav [data-t="news"]').innerHTML = '新品' + (n ? '<span class="dot">' + n + '</span>' : '');
          return Q.refresh();
        }
        if (!L.on() && /^loc/.test(S.tab)) return go('find');            // 公司把「可以調庫位」拿掉了
        if (/^loc/.test(S.tab)) return S.tab === 'loc' && S.q.trim() ? list() : L.redraw();
        if (location.hash.startsWith('#p=')) return patch(decodeURIComponent(location.hash.slice(3)));
        if (S.tab === 'set' || (S.tab === 'news' && !newer)) return;   // 新品沒變：不重畫，點開的成本才不會被蓋回去
        const y = scrollY;
        if (document.activeElement?.id === 'q') list(); else frame();
        scrollTo(0, y);
      } finally { if (running === job) running = null; }
    })();
    return (running = job);
  }
  /** 正在看商品：只換數量、庫位、時間，打開的成本和賣價不動 */
  function patch(k) {
    const p = S.snap?.items.find((x) => x.k === k), b = $('.stock');
    if (!p || !b) return;
    b.textContent = `${num(p.q)} ${p.u || ''}`; b.classList.toggle('no', !(p.q > 0));
    if ($('.where')) $('.where').outerHTML = where(p);
    $('.asof').outerHTML = asof();
  }
  function route() {
    clearTimeout(findT);
    if (!LS.get('tok')) return;
    const h = location.hash.slice(1);
    if (h.startsWith('p=')) return detail(decodeURIComponent(h.slice(2)));
    if (h.startsWith('l=') && L.on()) { S.tab = 'loc1'; frame(); return L.open(decodeURIComponent(h.slice(2))); }
    S.tab = ['news', 'set', 'find'].includes(h) || h === 'loc' && L.on() ? h : 'home';
    if (canQuote() && Q.page(h)) S.tab = Q.resolve(h);
    if (S.tab === 'news') S.seen = LS.get('seen') || 0;
    frame(); scrollTo(0, 0);
  }
  const fromNotice = () => native?.launch?.().then((r) => { if (r.news) go('news'); }).catch(() => {});
  const L = window.LOC_UI({ S, LS, $, $$, esc, num, say, call, kget, kset, go, back, scanCam, find: exact, pic, pics });
  const Q = window.QUOTE_UI({ S, LS, $, esc, num, say, call, go, route, scanCam, exact, match, pic, pics, icon, canQuote });
  async function start() {
    const tok = LS.get('tok');
    S.snap = await kget('snap'); S.news = await kget('news');
    route();
    refresh(true).catch((e) => {
      if (LS.get('tok') !== tok) return;
      if (!S.snap) S.snapError = e.message;
      if (S.tab === 'pick') Q.refresh();
      if (Q.page(S.tab) || S.tab === 'home') return say(e.message);
      if (S.snap) return say(e.message.replace(/，請稍後再試$/, '') + '，先顯示上次的庫存');
      $('#m').innerHTML = `<div class="msg bad">${esc(e.message)}</div><button class="w" id="again">再試一次</button>`;
      $('#again').onclick = () => location.reload();
    });
    fromNotice();
    if (native) pushOn().catch(() => {});                                       // 安卓：開通後會問一次通知權限，背景檢查一起開
    else if (await pushState().catch(() => false)) pushOn().catch(() => {});     // iPhone：訂閱過期、換主機自動補登記
    else if (canPush() && !LS.get('asked')) { LS.set('asked', 1); go('set'); }   // iPhone 規定要使用者自己按，先帶他到設定
  }

  addEventListener('hashchange', () => { S.moved = true; route(); });
  // --- 版本更新：打開、切回來、開著每 10 分鐘問有沒有新版；下載好就自己換上，不打斷正在做的事 ---
  let reg = null, askedAt = 0, newVer = false, touched = 0;               // touched：最後一次碰畫面；0＝打開後還沒碰
  const askVer = (gap) => { if (reg && Date.now() - askedAt > gap) { askedAt = Date.now(); reg.update().catch(() => {}); } };
  function swap() {
    if (!newVer || document.hidden || (touched && Date.now() - touched < 30e3)) return;
    if ($('#scan') || L.busy() || /^(INPUT|SELECT)$/.test(document.activeElement?.tagName) || $$('input:not([type=file])').some((i) => i.id !== 'q' && i.value)) return;
    newVer = false;
    try { sessionStorage.setItem('jq_q', S.q); } catch { /* 搜尋字沒留住而已 */ }
    location.reload();
  }
  try { S.q = sessionStorage.getItem('jq_q') || ''; sessionStorage.removeItem('jq_q'); } catch { /* 不能存 */ }
  ['pointerdown', 'keydown'].forEach((e) => addEventListener(e, () => { touched = Date.now(); }, { passive: true, capture: true }));
  if ('serviceWorker' in navigator) {
    let old = !!navigator.serviceWorker.controller;                    // 第一次安裝不算換版
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (old) { newVer = true; swap(); } old = true; });
    navigator.serviceWorker.register('sw.js', { scope: './' }).then((r) => { reg = r; askedAt = Date.now(); }).catch(() => {});
  }
  const auto = (gap) => { if (LS.get('tok') && navigator.onLine) refresh(false, gap).catch(() => {}); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return hideAll();
    touched = S.tab === 'loc1' ? Date.now() : 0;                         // 庫位頁可能是拍完照回來，照片還沒存好，不能馬上換
    swap(); askVer(60e3); auto(60e3);
    if (LS.get('tok')) fromNotice();
  });
  addEventListener('online', () => auto(60e3));
  setInterval(() => { if (document.hidden) return; auto(3 * 60e3); askVer(10 * 60e3); }, 60e3);
  setInterval(swap, 10e3);
  if (LS.get('tok')) start();
  else if (native || INSTALLED || /[?&]web=1/.test(location.search)) join();    // 電腦上要看：網址加 ?web=1
  else install();
})();
