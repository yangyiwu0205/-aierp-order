/**
 * 景麒查貨的「庫位」（使用者 2026-12-23：庫位放進 APP，手機用起來比較方便）
 * 只有 AIERP 勾了「可以調庫位」的人，雲端才會給庫位（S.snap.items[].w），這裡才會出現。
 * 每搬一次記一筆存在手機（沒網路也能用），有網路就上傳；公司主機每分鐘拿去改 AIERP，改好標「已套用」，不行會寫原因。
 * 經手人不用選：雲端照這支手機的開通人記。
 * 位子只選倉、排、層，不選格（使用者 2026-12-10）。
 */

/* 庫位文字的規則：跟 erp-hub/web/locations.mjs 一樣，改那邊要一起改（test-staff-app 會拿真的庫位兩邊對） */
window.LOC_RULE = (() => {
  const WHS = ['總倉', '外倉'];
  const half = (s) => String(s ?? '').replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, ' ');
  const RE = /([A-Za-z])\s*排?\s*(\d{1,3})?(?:\s*-\s*(\d{1,2}))?([^\sA-Za-z0-9,，、/;；]*)/g;
  const code = (s) => `${s.row}${s.col ?? ''}${s.layer != null ? `-${s.layer}` : ''}`;
  function parse(text) {
    const src = half(text).trim(), out = { slots: [], notes: [] };
    if (!src) return out;
    const marks = [];
    for (const [re, wh] of [[/二廠|外倉/g, '外倉'], [/總倉/g, '總倉']]) for (const m of src.matchAll(re)) marks.push({ at: m.index, len: m[0].length, wh });
    marks.sort((a, b) => a.at - b.at);
    const segs = [];
    let pos = 0, wh = '總倉';
    for (const m of marks) { segs.push({ wh, s: src.slice(pos, m.at) }); wh = m.wh; pos = m.at + m.len; }
    segs.push({ wh, s: src.slice(pos) });
    for (const g of segs) {
      let rest = '', at = 0;
      for (const m of g.s.matchAll(RE)) {
        const prev = g.s[m.index - 1];
        if ((prev && /[A-Za-z0-9]/.test(prev)) || /[A-Za-z]/.test(g.s[m.index + 1] ?? '')) continue;
        out.slots.push({ wh: g.wh, row: m[1].toUpperCase(), col: m[2] != null ? +m[2] : null, layer: m[3] != null ? +m[3] : null, note: (m[4] ?? '').replace(/^排/, '').trim() });
        rest += g.s.slice(at, m.index) + ' '; at = m.index + m[0].length;
      }
      const left = (rest + g.s.slice(at)).replace(/[\s,，、/;；.?？]+/g, ' ').trim();
      if (left) out.notes.push({ wh: g.wh, text: left });
    }
    return out;
  }
  const format = (slots, notes) => WHS.map((wh) => {
    const b = [...slots.filter((s) => s.wh === wh).map((s) => code(s) + s.note), ...notes.filter((n) => n.wh === wh).map((n) => n.text)].join(' ');
    return b && (wh === '總倉' ? b : `${wh} ${b}`);
  }).filter(Boolean).join(' ');
  const one = (t) => { const p = parse(t); return p.slots.length === 1 ? p.slots[0] : null; };
  const same = (a, b) => a.wh === b.wh && code(a) === code(b);
  const txt = (s) => `${s.wh} ${code(s)}${s.note || ''}`;
  /** 一筆搬動套在庫位文字上；不合理（原本不在那一格）回 null */
  function apply(text, m) {
    if (m.act === 'clear') return '';
    if (m.act === 'photo') return text;
    const cur = parse(text), slots = cur.slots;
    if (m.act !== 'add') {
      const f = one(m.from), i = f ? slots.findIndex((s) => same(s, f)) : -1;
      if (i < 0) return null;
      slots.splice(i, 1);
    }
    if (m.act !== 'remove') {
      const t = one(m.to);
      if (!t) return null;
      const j = slots.findIndex((s) => same(s, t));
      if (j >= 0) slots.splice(j, 1);
      slots.push(t);
    }
    return format(slots, cur.notes);
  }
  return { WHS, code, parse, one, same, txt, apply };
})();

window.LOC_UI = ({ S, LS, $, $$, esc, num, say, call, kget, kset, go, back, scanCam, find, pic, pics }) => {
  const R = window.LOC_RULE, DONE = '已套用', BAD = '失敗';
  let Q = LS.get('locq') || [], OVR = LS.get('locovr') || {};       // 我的搬動、主機已改好但庫存資料還沒更新的
  const phMem = {}, memOnly = new Set();                              // memOnly：手機存不下、只在記憶體裡的照片，傳完之前 APP 不能關
  const on = () => !!LS.get('me')?.loc;
  const phErr = {};                                                     // 照片上次為什麼沒傳上去（只記在記憶體）
  const waiting = () => Q.filter((m) => m.st !== DONE && m.st !== BAD);
  const save = () => { LS.set('locq', Q); LS.set('locovr', OVR); badge(); };
  const item = (k) => S.snap?.items.find((x) => x.k === k);
  const badge = () => { const b = $('#lb'), n = waiting().length; if (b) { b.textContent = n; b.hidden = !n; } };

  /** 現在的庫位：庫存資料 → 主機後來改好的 → 還沒套用的搬動 */
  function cur(p) {
    let t = p.w || '';
    const o = OVR[p.k];
    if (o && o.at > (S.snap?.m || 0)) t = o.after;
    for (const m of Q) if (m.sku === p.k && m.st !== DONE && m.st !== BAD) t = R.apply(t, m) ?? t;
    return t;
  }
  const add = (p, act, from = '', to = '', more = {}) => {
    Q.push({ id: 'L' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 7).toUpperCase(), t: Date.now(), sku: p.k, name: p.n, act, from, to, ...more });
    save(); soon();
  };

  // --- 上傳、問結果 ---
  let busy = null, soonT;
  const soon = () => { clearTimeout(soonT); soonT = setTimeout(() => sync().catch(() => {}), 1200); };
  const pack = ({ id, t, sku, name, act, from, to }) => ({ id, t, sku, name, act, from, to });
  function sync() {
    if (!on()) return Promise.resolve();
    if (!busy) { const job = run().finally(() => { if (busy === job) busy = null; }); busy = job; }
    return busy;
  }
  async function run() {
    const seen = new Set(Q.map((m) => m.id));
    const got = (r) => r.forEach((x) => { const m = Q.find((y) => y.id === x.id); if (m && x.st !== '沒收到') { m.up = 1; m.st = x.st; m.err = x.err; } });
    // 搬動先送（照手機上的先後，一次最多 100 筆），照片再一張一張送：照片傳不上去不能擋住搬動和問結果
    const tok = LS.get('tok');
    const texts = async () => {
      const l = Q.filter((x) => !x.up && x.act !== 'photo');
      for (let i = 0; i < l.length; i += 100) { got(await call('locPut', { moves: l.slice(i, i + 100).map(pack) })); save(); }
    };
    await texts();
    for (const m of Q.filter((x) => !x.up && x.act === 'photo')) {
      const big = phMem[m.id] || await kget('lph:' + m.id);
      if (!big) { m.up = 1; m.st = BAD; m.err = '手機上的照片不見了，請重拍'; continue; }
      try { got(await call('locPut', { moves: [{ ...pack(m), photo: big }] })); delete phErr[m.id]; save(); }
      catch (e) {
        if (LS.get('tok') !== tok) throw e;                               // 被停用或登出了：後面都不要送
        phErr[m.id] = e.message;                                          // 留著下次再送
      }
      await texts();                                                      // 傳照片時又搬的，先送
    }
    // 往前多問 2 分鐘，同一批還沒寫完的下次補得到
    const since = Math.max((LS.get('locsince') || 0) - 120e3, (S.snap?.m || 0) - 60e3, 0);
    const r = await call('locGet', { ids: waiting().filter((m) => m.up).map((m) => m.id), since });
    let top = LS.get('locsince') || 0;
    const put = (k, v) => { if (!OVR[k] || OVR[k].at <= v.at) OVR[k] = v; top = Math.max(top, v.at); };
    for (const x of r.mine) {
      const m = Q.find((y) => y.id === x.id);
      if (!m) continue;
      m.st = x.st; m.err = x.err;
      if (x.st === DONE) { m.done = x.at; put(m.sku, { at: x.at, after: x.after }); }
      if (x.st === DONE || x.st === BAD) { delete phMem[m.id]; if (m.act === 'photo') kset('lph:' + m.id, null); }
    }
    for (const k in r.recent) put(k, r.recent[k]);                      // 後放：同一批裡以雲端算好的最後一格為準
    LS.set('locsince', top);
    const old = Date.now() - 2 * 864e5;                                 // 改好的留兩天給他看，失敗的留到他按「知道了」
    Q = Q.filter((m) => m.st !== DONE || (m.done || m.t) > old);
    for (const k in OVR) if (OVR[k].at <= (S.snap?.m || 0)) delete OVR[k];
    save();
    if (seen.size || Object.keys(r.recent).length) redraw();
  }
  // 還有沒套用的：開著的時候每 20 秒問一次
  setInterval(() => { if (!document.hidden && navigator.onLine && LS.get('tok') && waiting().length) sync().catch(() => {}); }, 20e3);
  addEventListener('online', soon);

  // --- 選位子：倉用大按鈕，排、層用下拉選單 ---
  const lastRow = (wh) => LS.get('locrow_' + wh) || '';
  const pick = (wh = LS.get('locwh') || '總倉') => ({ wh, row: lastRow(wh), layer: null });
  const slot = (P) => ({ wh: P.wh, row: P.row, col: null, layer: P.layer, note: '' });
  const ready = (P) => P.row && P.layer != null;
  const rows = (P) => (P.wh === '總倉' ? 'ABCDEFGH' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ').split('');
  const pickHtml = (P, all) => `<div class="whs">${R.WHS.map((w) => `<button type="button" data-wh="${w}" class="${P.wh === w ? 'on' : ''}">${w}</button>`).join('')}</div>
    <div class="sels"><select id="lrow" aria-label="排"><option value="">選排</option>${rows(P).map((v) => `<option value="${v}" ${P.row === v ? 'selected' : ''}>${v} 排</option>`).join('')}</select>
      <select id="llay" aria-label="層" ${P.row ? '' : 'disabled'}><option value="">${all ? '每一層' : '選層'}</option>${[1, 2, 3, 4, 5, 6, 7, 8].map((v) => `<option value="${v}" ${P.layer === v ? 'selected' : ''}>第 ${v} 層</option>`).join('')}</select></div>`;
  function pickOn(P, draw) {
    $$('[data-wh]').forEach((b) => { b.onclick = () => { P.wh = b.dataset.wh; P.row = lastRow(P.wh); P.layer = null; LS.set('locwh', P.wh); draw(); }; });
    $('#lrow').onchange = (e) => { P.row = e.target.value; P.layer = null; if (P.row) LS.set('locrow_' + P.wh, P.row); draw(); };
    $('#llay').onchange = (e) => { P.layer = e.target.value ? Number(e.target.value) : null; draw(); };
  }

  // --- 一個商品：現在放哪、搬走、多放一格、拿掉、拍照 ---
  let V = null;                                                         // { k, from 要搬的那一格, adding, P }
  function open(k) {
    V = { k };
    const p = item(k), s = p ? R.parse(cur(p)).slots : [];
    // 只放一格＝直接選搬到哪；還沒庫位＝直接選放哪；好幾格才先點要搬哪一格
    if (p && !p.x) { if (!s.length) start(null); else if (s.length === 1) start(s[0]); }
    S.tab = 'loc1'; page(); scrollTo(0, 0);
  }
  const start = (from) => { V.from = from; V.adding = !from; V.P = pick(from?.wh); };
  const stop = () => { V.from = null; V.adding = false; };
  function page() {
    const p = item(V.k), m = $('#m');
    if (!p) { m.innerHTML = '<button class="bk">← 回上一頁</button><div class="empty">找不到這個商品</div>'; $('.bk').onclick = back; return; }
    const c = R.parse(cur(p)), P = V.P, mine = Q.filter((x) => x.sku === p.k).slice(-5).reverse(), picking = V.from || V.adding;
    m.innerHTML = `<button class="bk">← 回上一頁</button>
      <div class="card"><div class="lt">${pic(p.k, p.p)}<div class="t"><b>${esc(p.n)}</b><div class="k">${esc(p.k)}${p.x ? '・停售' : ''}</div><div class="k">庫存 ${num(p.q)} ${esc(p.u || '')}</div></div></div>
        <h3>現在放在</h3>
        ${c.slots.map((s, i) => `<div class="slot ${V.from && R.same(V.from, s) ? 'on' : ''}"><b>${esc(R.txt(s))}</b>${c.slots.length > 1 ? `<button data-mv="${i}">搬走</button>` : ''}<button data-rm="${i}">拿掉</button></div>`).join('')
          || '<div class="slot"><b class="none">還沒有庫位</b></div>'}
        ${c.notes.length ? `<div class="k">備註：${esc(c.notes.map((n) => n.text).join(' '))}</div>` : ''}
        ${p.x && cur(p) ? '<button class="w red" id="clr">已經停售：清掉全部庫位</button>' : ''}</div>
      ${picking ? `<div class="card"><h3>${V.from ? `把 ${esc(R.txt(V.from))} 搬到哪？` : c.slots.length ? '多放一格：放在哪？' : '放在哪？'}</h3>${pickHtml(P)}
        <button class="pri w lgo" id="ok" ${ready(P) ? '' : 'disabled'}>${ready(P) ? `${V.from ? '搬到' : '放到'} ${esc(R.txt(slot(P)))}` : '請選排和層'}</button>
        ${c.slots.length && (V.adding || c.slots.length > 1) ? '<button class="w" id="no">取消</button>' : ''}</div>` : ''}
      ${c.slots.length && !V.adding ? '<button class="w" id="more1">＋ 多放一格（原本的留著）</button>' : ''}
      <label class="btn w">拍照記錄放在哪<input type="file" accept="image/*" capture="environment" id="ph" hidden></label>
      ${mine.length ? `<div class="card logs"><h3>最近的搬動</h3>${mine.map(line).join('')}</div>` : ''}`;
    $('.bk').onclick = back; pics(); logOn(page);
    $$('[data-mv]').forEach((b) => { b.onclick = () => { start(c.slots[b.dataset.mv]); page(); $('#ok').scrollIntoView({ block: 'center' }); }; });
    $$('[data-rm]').forEach((b) => { b.onclick = () => {
      const s = c.slots[b.dataset.rm];
      if (!confirm(`確定把 ${R.txt(s)} 拿掉？\n（東西已經不放那裡了）`)) return;
      add(p, 'remove', R.txt(s)); say('已拿掉 ' + R.txt(s)); stop(); page();
    }; });
    if ($('#clr')) $('#clr').onclick = () => { if (confirm(`確定清掉全部庫位？\n（${cur(p)}）`)) { add(p, 'clear', cur(p)); stop(); say('已清掉'); page(); } };
    if ($('#more1')) $('#more1').onclick = () => { start(null); page(); $('#ok').scrollIntoView({ block: 'center' }); };
    $('#ph').onchange = (e) => photo(p, e.target.files[0]);
    if (!picking) return;
    pickOn(P, page);
    if ($('#no')) $('#no').onclick = () => { stop(); page(); };
    $('#ok').onclick = () => {
      const to = slot(P);
      if (c.slots.some((s) => R.same(s, to))) return say('本來就在這一格了');
      add(p, V.from ? 'move' : 'add', V.from ? R.txt(V.from) : '', R.txt(to));
      say(`${V.from ? '已搬到' : '已放到'} ${R.txt(to)}`); stop(); page(); scrollTo(0, 0);
    };
  }

  const shrink = (file, max, q) => new Promise((ok, bad) => {
    const i = new Image(), u = URL.createObjectURL(file);
    i.onload = () => {
      const r = Math.min(1, max / Math.max(i.width, i.height)), c = document.createElement('canvas');
      c.width = Math.round(i.width * r); c.height = Math.round(i.height * r);
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', q));
    };
    i.onerror = () => { URL.revokeObjectURL(u); bad(new Error('讀不到這張照片，請再拍一次')); };
    i.src = u;
  });
  async function photo(p, f) {
    if (!f) return;
    try {
      let big = await shrink(f, 1280, 0.6);
      if (big.length > 800e3) big = await shrink(f, 900, 0.5);          // 雲端一張最多收 90 萬字
      const id = 'x' + Date.now(), thumb = await shrink(f, 140, 0.5);
      phMem[id] = big;
      add(p, 'photo', '', cur(p), { thumb });
      const m = Q[Q.length - 1];
      phMem[m.id] = big; delete phMem[id];
      const kept = await kset('lph:' + m.id, big).catch(() => null);     // 寫不進去不會丟錯，只回 null
      if (kept == null && !m.up) {
        memOnly.add(m.id); sync().catch(() => {});
        say('手機空間不夠，照片還沒存好，請先不要關掉，等上傳完成');
      } else say('照片存好了，會自動上傳');
      if (S.tab === 'loc1' && V?.k === p.k) page();                     // 等照片時人可能已經換頁，不要蓋掉他正在看的
    } catch (e) { say(e.message); }
  }

  // --- 搬動紀錄 ---
  const time = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function line(m) {
    const what = { move: `${m.from} → ${m.to}`, add: `放到 ${m.to}`, remove: `拿掉 ${m.from}`, clear: '清掉全部庫位', photo: `拍照（${m.to || '沒有庫位'}）` }[m.act];
    const st = m.st === DONE ? ['ok', '完成'] : m.st === BAD ? ['bad', '沒成功'] : ['wait', m.up ? '公司處理中' : '等網路上傳'];
    return `<div class="log">${m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : ''}<div class="t"><b>${esc(what)}</b><div class="k">${esc(m.name)}</div><div class="k">${time(m.t)}</div>${!m.up && phErr[m.id] ? `<div class="k">照片還沒傳上去：${esc(phErr[m.id])}（會自動再傳）</div>` : ''}
      ${m.st === BAD ? `<div class="msg bad">${esc(m.err || '')}<button data-ok="${esc(m.id)}">知道了</button></div>` : ''}</div><span class="st ${st[0]}">${st[1]}</span></div>`;
  }
  const logOn = (draw) => $$('[data-ok]').forEach((b) => { b.onclick = () => { Q = Q.filter((m) => m.id !== b.dataset.ok); save(); draw(); }; });

  // --- 庫位首頁：看這個位子放了什麼、掃東西放進來、勾好幾樣一起搬 ---
  let H = null, sel = null, to = null;                                  // H 正在看的位子；sel 勾選的；to 要搬去的位子
  const hit = (s) => s.wh === H.wh && s.row === H.row && (H.layer == null || s.layer === H.layer);
  function home() {
    H ??= pick();
    const m = $('#m'), here = H.row && S.snap ? S.snap.items.filter((p) => { const t = cur(p); return t && R.parse(t).slots.some(hit); }) : [];
    const name = `${H.wh} ${H.row} 排${H.layer != null ? ` 第 ${H.layer} 層` : ''}`, log = Q.slice(-8).reverse();
    if (to) return moveMany(m);
    m.innerHTML = `<div class="card"><h3>看這個位子放了什麼</h3>${pickHtml(H, true)}
        ${H.row ? `<button class="pri w lgo" id="put" ${H.layer == null ? 'disabled' : ''}>${H.layer == null ? '選了層，就可以掃東西放進來' : '掃條碼，把東西放進這裡'}</button>` : ''}</div>
      ${H.row ? `<div class="lh"><b>${esc(name)}：${here.length} 樣</b>${here.length ? `<button id="sel">${sel ? '不勾了' : '勾選搬走'}</button>` : ''}</div>` : '<div class="empty">選排，看那裡放了什麼。<br>要找商品，在上面打貨號或掃條碼</div>'}
      ${here.slice(0, 150).map((p) => `<button class="it ${sel?.has(p.k) ? 'on' : ''}" data-k="${esc(p.k)}">${sel ? `<span class="ck">${sel.has(p.k) ? '✓' : ''}</span>` : pic(p.k, p.p)}
        <div class="t"><div class="n">${esc(p.n)}</div><div class="k">${esc(p.k)}${p.x ? '・停售' : ''}</div><div class="where">${esc(cur(p))}</div></div><div class="q ${p.q > 0 ? '' : 'no'}"><b>${num(p.q)}</b>${esc(p.u || '')}</div></button>`).join('')}
      ${here.length > 150 ? '<div class="k mid">只列前 150 樣，請再選層</div>' : ''}
      ${sel?.size ? `<button class="pri w lgo stick" id="many">把勾的 ${sel.size} 樣搬到…</button>` : ''}
      ${log.length ? `<div class="card logs"><h3>我最近的搬動</h3>${log.map(line).join('')}</div>` : ''}`;
    pickOn(H, () => { sel = null; home(); }); pics(); logOn(home);
    if ($('#put')) $('#put').onclick = put;
    if ($('#sel')) $('#sel').onclick = () => { sel = sel ? null : new Set(); home(); };
    if ($('#many')) $('#many').onclick = () => { to = pick(H.wh); home(); scrollTo(0, 0); };
    $$('.it', m).forEach((b) => { b.onclick = () => {
      const k = b.dataset.k;
      if (!sel) return go('l=' + encodeURIComponent(k));
      if (!sel.delete(k)) sel.add(k);
      home();
    }; });
  }
  function moveMany(m) {
    const t = slot(to);
    m.innerHTML = `<div class="card"><h3>把 ${sel.size} 樣搬到哪？</h3>${pickHtml(to)}
      <button class="pri w lgo" id="ok" ${ready(to) ? '' : 'disabled'}>${ready(to) ? `全部搬到 ${esc(R.txt(t))}` : '請選排和層'}</button><button class="w" id="no">取消</button></div>
      <div class="card">${[...sel].map((k) => `<div class="k">${esc(item(k)?.n ?? k)}</div>`).join('')}</div>`;
    pickOn(to, home);
    $('#no').onclick = () => { to = null; home(); };
    $('#ok').onclick = () => {
      let n = 0;
      const skip = [];
      for (const k of sel) {
        const p = item(k); if (!p) continue;
        const s = R.parse(cur(p)).slots, f = s.filter(hit);
        if (s.some((x) => R.same(x, t))) skip.push(p.n + '：本來就在那裡');
        else if (f.length !== 1) skip.push(p.n + '：這裡放了好幾格，請點進去單獨搬');
        else { add(p, 'move', R.txt(f[0]), R.txt(t)); n++; }
      }
      to = null; sel = null; home(); scrollTo(0, 0);
      say(`已搬 ${n} 樣到 ${R.txt(t)}`);
      if (skip.length) alert(`這 ${skip.length} 樣沒有搬：\n${skip.join('\n')}`);
    };
  }
  /** 站在貨架前一個一個掃，相機不關；掃到的都多放一格到這裡，原本的位子留著 */
  function put() {
    const t = slot(H);
    let n = 0;
    scanCam({ tip: `放進 ${R.txt(t)}：一個一個掃`, stop: '掃完了', onCode: (c) => {
      const r = find(c);
      if (!r.length) return `找不到這個條碼：${c}`;
      if (r.length > 1) return `這個條碼有 ${r.length} 個商品，請回去打貨號`;
      const p = r[0];
      if (R.parse(cur(p)).slots.some((s) => R.same(s, t))) return `本來就在這裡：${p.n}`;
      add(p, 'add', '', R.txt(t)); n++;
      return `第 ${n} 樣 已放入：${p.n}`;
    }, onEnd: () => { if (S.tab === 'loc') home(); } });
  }

  function redraw() {
    if (document.activeElement?.tagName === 'SELECT' || $('#scan')) return;   // 正在選或掃描：不要重畫
    if (S.tab === 'loc1') page(); else if (S.tab === 'loc' && !S.q.trim()) home();
  }
  /** 員工編號：通行證的前段（雲端 App.gs 發的格式是「編號.亂數」） */
  const uid = () => String(LS.get('tok') || '').split('.')[0];
  /** 清掉之前叫：keep 時把還沒上傳的另外留著，回有沒有留 */
  function leave(keep) {
    const moves = keep && on() ? Q.filter((m) => !m.up) : [];
    if (moves.length) LS.set('locleft', { uid: uid(), moves }); else LS.del('locleft');
    return moves.length > 0;
  }
  /** 重新開通後叫：同一個人就接回來補傳，換人就丟掉；回有沒有接回來 */
  function resume() {
    const l = LS.get('locleft'), mine = !!l && l.uid === uid();
    if (mine) { Q = l.moves; save(); }
    LS.del('locleft');
    return mine;
  }
  const wipe = () => { busy = null; clearTimeout(soonT); Q = []; OVR = {}; H = sel = to = V = null; ['locq', 'locovr', 'locsince'].forEach(LS.del); };
  const busy_ = () => !!(sel?.size || to || Q.some((m) => !m.up && memOnly.has(m.id)));   // 勾到一半、照片只在記憶體裡：先不要換新版
  return { on, cur, busy: busy_, open, home, sync, wipe, leave, resume, redraw, badge, unsent: () => (on() ? Q.filter((m) => !m.up).length : 0) };
};
