// 報價只保留單據需要的欄位，不把庫存商品整筆帶入。
window.QUOTE_UI = ({ S, LS, $, esc, num, say, call, go, route, scanCam, exact, match, pic, pics, icon, canQuote }) => {
  let draft = LS.get('draft'), pending, saving, sharing, retry, picker, view = 0;
  const page = h => ['quote', 'customer', 'pick', 'quotes'].includes(h);
  function resolve(h) {
    if (h !== 'customer') pending = null;
    return !draft && (h === 'quote' || h === 'pick') ? 'customer' : h;
  }
  function clear() {
    draft = pending = retry = picker = saving = sharing = null;
    view++;
    LS.del('draft');
  }
  const cid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
  function persist() {
    try { LS.set('draft', draft); }
    catch { say('手機空間不足，草稿無法保留'); }
  }
  function changed() {
    draft.dirty = true;
    draft.rev++;
    retry = null;
    persist();
    if (S.tab === 'quote') buttons();
  }
  const replaceOK = () => !draft?.dirty || confirm('這張報價單還沒存到雲端，確定捨棄草稿換單？');
  const toEditor = () => location.hash === '#quote' ? route() : go('quote');
  function customer() {
    const here = view;
    $('#m').innerHTML = `<form class="cf" id="lookup"><input id="customer" placeholder="輸入客戶名稱" aria-label="客戶名稱" type="search"><button class="pri">查詢</button></form>
      <button class="w" id="direct">名單裡沒有，直接用這個名字</button><div id="results"></div>`;
    const name = () => $('#customer').value.trim();
    function choose(customer, c = '') {
      if (!customer) return say('請輸入客戶名稱');
      if (!replaceOK()) return;
      draft = { id: '', cid: cid(), customer, c, note: '', items: [], rev: 0 };
      changed();
      if (pending) add([pending]);
      pending = null;
      toEditor();
    }
    $('#direct').onclick = () => choose(name());
    let request = 0;
    $('#lookup').onsubmit = async e => {
      e.preventDefault();
      const q = name(), out = $('#results'), current = ++request;
      if (!q) return say('請輸入客戶名稱');
      $('#customer').blur();
      out.innerHTML = '<p>查詢中…</p>';
      try {
        const { list } = await call('custs', { q });
        if (view !== here || current !== request) return;
        out.innerHTML = list.map((x,i) => `<button class="w" id="cust${i}">${esc(x.n)} <small>${esc(x.k)}</small></button>`).join('') || '<p>找不到客戶，可以直接打名字</p>';
        list.forEach((x,i) => $('#cust'+i).onclick = () => choose(x.n, x.k));
      } catch (e) { if (view === here && current === request) out.textContent = e.message; }
    };
  }

  function addProduct(p) {
    if (!draft) { pending = p; go('customer'); return; }
    add([p]);
    toEditor();
  }
  function add(products) {
    const added = [], codes = new Set(draft.items.map(x => x.code));
    for (const p of products) {
      if (codes.has(p.k)) continue;
      codes.add(p.k);
      const item = { code: p.k, name: p.n, spec: p.s || '', n: 1, q: '' };
      draft.items.push(item);
      added.push(item);
    }
    if (!added.length) return say('商品已在報價單中');
    changed();
    prices(draft, added);
  }
  async function prices(doc, items) {
    try {
      const data = await call('qprice', { c: doc.c, ks: items.map(x => x.code) });
      if (doc !== draft) return;
      for (const x of items) {
        const price = data[x.code], i = doc.items.indexOf(x);
        if (i < 0 || x.manual || price?.p == null) continue;
        x.q = price.p;
        x.source = price.f === 'last' ? '上次價' : '標價';
        if (S.tab === 'quote') {
          $('#price'+i).value = x.q;
          $('#source'+i).textContent = x.source;
        }
      }
      persist();
      if (S.tab === 'quote') totals();
    } catch (e) { if (doc === draft) say(e.message + '，請手動填單價'); }
  }

  function pick() {
    const selected = new Map();
    const existing = new Set(draft.items.map(x => x.code));
    $('#m').innerHTML = `<div class="find"><input id="term" type="search" placeholder="品名或貨號" aria-label="搜尋商品"><button id="barcode">${icon('scan')}掃條碼</button></div>
      <div class="lh"><button id="all">全選</button><button id="cancel">返回</button></div>
      <div id="choices"></div><button id="include" class="pri w stick"></button>`;
    const term = $('#term');
    let limit = 30;
    function draw() {
      const hits = (term.value.trim() ? match(term.value) : S.snap?.items || []).filter(p => !existing.has(p.k));
      const all = hits.length && hits.every(p => selected.has(p.k));
      $('#all').textContent = all ? '取消全選' : '全選';
      $('#all').onclick = () => {
        hits.forEach(p => all ? selected.delete(p.k) : selected.set(p.k,p));
        draw();
      };
      $('#choices').innerHTML = hits.slice(0,limit).map((p,i) => `<label class="it choice">${pic(p.k,p.p)}
        <span class="t">${esc(p.n)}<br><small>${esc(p.k)} ${esc(p.s)}</small></span>
        <input type="checkbox" id="pick${i}" ${selected.has(p.k) ? 'checked' : ''}></label>`).join('') ||
        `<p>${S.snap ? '沒有可加入的商品' : esc(S.snapError || '正在下載庫存…')}</p>`;
      hits.slice(0,limit).forEach((p,i) => $('#pick'+i).onchange = e => {
        if (e.target.checked) selected.set(p.k,p); else selected.delete(p.k);
        draw();
      });
      if (hits.length > limit) {
        $('#choices').insertAdjacentHTML('beforeend','<button class="w" id="more">再看更多</button>');
        $('#more').onclick = () => { limit += 30; draw(); };
      }
      $('#include').textContent = `加入報價單（${selected.size}）`;
      $('#include').disabled = !selected.size;
      pics();
    }
    term.oninput = () => { limit = 30; draw(); };
    $('#barcode').onclick = () => scanCam({ onCode(c) {
      const hits = exact(c);
      if (!hits.length) return '查無商品，請再掃一次';
      if (hits.length === 1) {
        if (existing.has(hits[0].k)) return '已在報價單中';
        selected.set(hits[0].k,hits[0]);
      }
      term.value = c;
      draw();
    } });
    $('#cancel').onclick = () => go('quote');
    $('#include').onclick = () => { add(selected.values()); go('quote'); };
    picker = draw;
    draw();
  }

  // 數量可含小數。用十進位整數相乘，每一項先四捨五入到分再合計。
  function amount({ n, q }) {
    if (!/^\d+(\.\d+)?$/.test(n) || !(Number(n) > 0) || !Number.isFinite(+n)) return '數量要大於 0';
    if (!/^\d+(\.\d{1,2})?$/.test(q) || !Number.isFinite(+q)) return '請填單價，最多兩位小數';
    const [whole, fraction = ''] = String(n).split('.');
    const [units, cents = ''] = String(q).split('.');
    const scale = 10n ** BigInt(fraction.length);
    return (BigInt(whole + fraction) * BigInt(units + cents.padEnd(2,'0')) + scale / 2n) / scale;
  }
  const money = cents => '$' + (cents / 100n).toLocaleString('zh-TW') +
    (cents % 100n ? '.' + String(cents % 100n).padStart(2,'0') : '');
  function totals() {
    let sum = 0n, error = draft.items.length ? '' : '請先加商品';
    draft.items.forEach((x,i) => {
      const v = amount(x), bad = typeof v === 'string';
      if (bad) error ||= `第 ${i+1} 項 ${x.name}：${v}`;
      else sum += v;
      const out = $('#sub'+i);
      out.textContent = bad ? v : money(v);
      out.classList.toggle('none',bad);
    });
    $('#sum').textContent = error ? '—' : money(sum);
    return { sum, error };
  }
  function line(x,i,photos) {
    const photo = photos.get(x.code);
    return `<details class="card lineItem" id="line${i}" ${draft.items.length === 1 ? 'open' : ''}>
      <summary><span>${esc(x.name)}</span><b id="sub${i}"></b></summary>
      <div class="k">${esc(x.code)} ${esc(x.spec)}</div>
      ${photo ? pic(x.code,photo,'big') : ''}
      <div class="step"><button id="minus${i}" aria-label="減少數量">−</button>
      <input id="qty${i}" aria-label="數量" inputmode="decimal" value="${esc(x.n)}"><button id="plus${i}" aria-label="增加數量">＋</button></div>
      <label class="unit">單價<small id="source${i}">${esc(x.source)}</small><input id="price${i}" inputmode="decimal" value="${esc(x.q)}"></label>
      <div class="lh"><button id="remove${i}">移除</button><button class="pri" id="done${i}">完成</button></div></details>`;
  }
  function editor() {
    const photos = new Map(S.snap?.items.map(p => [p.k,p.p]));
    $('#m').innerHTML = `<div class="customer">${icon('shop')}${esc(draft.customer)}</div>
      <div class="lh"><span id="docId">${esc(draft.id || '草稿')}</span><button id="newDoc">另開新單</button></div>
      ${draft.items.map((x,i) => line(x,i,photos)).join('')}
      <button class="w" id="add">＋ 加商品</button>
      <input class="w" id="note" placeholder="備註" aria-label="備註" value="${esc(draft.note)}">
      <div class="sum">合計<b id="sum"></b></div>
      <button class="pri w" id="send">傳給客戶</button><button class="w" id="save">存起來</button>`;
    $('#newDoc').onclick = () => go('customer');
    $('#add').onclick = () => go('pick');
    $('#note').oninput = e => { draft.note = e.target.value; changed(); };
    draft.items.forEach((x,i) => {
      const qty = $('#qty'+i), price = $('#price'+i);
      qty.oninput = () => { x.n = qty.value.trim(); changed(); totals(); };
      price.oninput = () => {
        x.manual = true;
        x.source = $('#source'+i).textContent = '';
        x.q = price.value.trim();
        changed(); totals();
      };
      const step = delta => {
        const [whole, decimals] = /^\d+(?:\.\d+)?$/.test(x.n) ? String(x.n).split('.') : ['0'];
        const next = BigInt(whole) + BigInt(delta);
        qty.value = next < 0n || next === 0n && !Number(decimals) ? '1' : String(next) + (decimals ? '.' + decimals : '');
        qty.oninput();
      };
      $('#minus'+i).onclick = () => step(-1);
      $('#plus'+i).onclick = () => step(1);
      $('#done'+i).onclick = () => {
        if (typeof amount(x) === 'string') return say(amount(x));
        $('#line'+i).open = false;
      };
      $('#remove'+i).onclick = () => { draft.items.splice(i,1); changed(); editor(); };
    });
    $('#save').onclick = () => save(false);
    $('#send').onclick = () => retry ? share(retry) : save(true);
    totals(); buttons(); pics();
  }
  function buttons() {
    $('#save').disabled = $('#send').disabled = !!saving || !!sharing;
    $('#save').textContent = saving ? '儲存中…' : '存起來';
    $('#send').textContent = retry ? '按這裡傳送' : '傳給客戶';
  }
  function message(doc, sum) {
    return [doc.customer, new Date().toLocaleDateString('zh-TW'), '單號 ' + doc.id,
      ...doc.items.map(x => `${x.name} ${x.n}×${x.q}＝${money(amount(x))}`),
      '合計 ' + money(sum), '以上未稅'].join('\n');
  }
  async function share(text) {
    if (sharing || !canQuote()) return;
    const doc = sharing = draft;
    buttons();
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); say('已複製報價單，請貼給客戶'); }
      if (draft === doc && retry === text) retry = null;
    } catch (e) {
      if (doc !== draft || doc.dirty || e.name === 'AbortError') return;
      retry = text;
      say('已存好，請再按一次傳送');
    } finally {
      if (sharing === doc) sharing = null;
      if (S.tab === 'quote' && draft) buttons();
    }
  }
  async function save(send) {
    if (saving || sharing || !canQuote()) return;
    const { sum, error } = totals();
    if (error) {
      const i = draft.items.findIndex(x => typeof amount(x) === 'string');
      if (i >= 0) {
        $('#line'+i).open = true;
        $('#line'+i).scrollIntoView({ block: 'center' });
      }
      return say(error);
    }
    const doc = saving = draft, { id, cid, customer, note, rev } = doc;
    const items = doc.items.map(({code,name,spec,n,q}) => ({code,name,spec,n:+n,q:+q}));
    buttons();
    try {
      const result = await call('quotePut', { q: { id, cid, customer, note, items } });
      if (doc !== draft) return;
      if (!result.id) throw new Error('未收到單號');
      doc.id = result.id;
      doc.dirty = rev !== doc.rev;
      persist();
      if (doc.dirty) return say('已存前一版，請再存最新修改');
      if (S.tab !== 'quote') return;
      $('#docId').textContent = doc.id;
      if (send) await share(message(doc,sum));
      else say('已存到雲端');
    } catch (e) { if (doc === draft) say(e.message + '，草稿仍在手機'); }
    finally {
      if (saving === doc) saving = null;
      if (draft && S.tab === 'quote') buttons();
    }
  }
  async function historyList() {
    const here = view, m = $('#m');
    m.innerHTML = '<p>讀取中…</p>';
    try {
      const { list } = await call('quotes');
      if (view !== here || S.tab !== 'quotes') return;
      m.innerHTML = list.map((x,i) => `<button class="w record" id="record${i}">${esc(x.customer)}
        <b>${money(BigInt(Math.round((Number(x.total) || 0) * 100)))}</b><small>${esc(x.id)} · ${esc(x.updated || x.created)} · ${esc(x.count)} 項</small></button>`).join('') || '<p>目前沒有報價單</p>';
      let opening = false;
      list.forEach(({id},i) => $('#record'+i).onclick = async () => {
        if (opening) return;
        if (draft?.dirty && draft.id === id) return go('quote');
        opening = true;
        try {
          const data = await call('quoteGet',{ id });
          if (view !== here || S.tab !== 'quotes' || !replaceOK()) return;
          const items = data.items.map(({code,name,spec,n,q}) => ({code,name,spec,n,q}));
          draft = { id, cid: cid(), customer: data.customer, note: data.note || '', c: '', items, rev: 0 };
          retry = null;
          persist();
          go('quote');
        } catch (e) { say(e.message); }
        finally { opening = false; }
      });
    } catch (e) { if (view === here && S.tab === 'quotes') m.textContent = e.message; }
  }
  function render() {
    view++;
    picker = null;
    ({ customer, quote: editor, pick, quotes: historyList })[S.tab]();
  }
  return { page, resolve, render, clear, addProduct, refresh: () => { if (S.tab === 'pick') picker?.(); } };
};
