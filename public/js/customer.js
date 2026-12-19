// عالباب — تطبيق الزبون
const V = $('#view');
let STORES = [];
let CART = store.get('albab_cart', { store_id: null, items: {} });
let LOC = store.get('albab_loc', null); // {lat,lng,note}
let RX = null; // صورة الوصفة (ملف) — تبقى في الذاكرة فقط
let SOCK = null;
let page = { name: '', id: null, map: null, drv: null };
let catSel = 'all';

const saveCart = () => { store.set('albab_cart', CART); drawCartCount(); };
const cartQty = () => Object.values(CART.items).reduce((t, x) => t + x.qty, 0);
const cartSub = () => Object.values(CART.items).reduce((t, x) => t + x.qty * x.price, 0);
function drawCartCount() { const n = cartQty(); const c = $('#cartCount'); c.textContent = n; c.hidden = !n; }
function meters(a, b) {
  const R = 6371000, t = Math.PI / 180, dA = (b[0] - a[0]) * t, dO = (b[1] - a[1]) * t;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a[0] * t) * Math.cos(b[0] * t) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const myPoint = () => LOC ? [LOC.lat, LOC.lng] : (ME?.home_lat ? [ME.home_lat, ME.home_lng] : null);
function zoneOf(d) { return d > CFG.max_distance ? null : CFG.zones.find(z => d <= z.max); }
function storeLine(s) {
  const p = myPoint();
  if (!p) return `${CAT_ONE[s.cat]}${s.rating ? ' · ★ ' + s.rating : ''}`;
  const d = meters([s.lat, s.lng], p), z = zoneOf(d);
  const eta = Math.round(s.prep_min + d / 350);
  return `${CAT_ONE[s.cat]}${s.rating ? ' · ★ ' + s.rating : ''} · ${eta}–${eta + 10} دقيقة · ${z ? 'توصيل ' + JD(z.fee) : 'خارج منطقة التوصيل'}`;
}
const storeCard = s => `<a class="sc ${s.open ? '' : 'closed'}" href="#/store/${s.id}"><span class="ic" style="background:${CAT_COL[s.cat]}">${catIcon(s.cat)}</span><span><b>${esc(s.name)}${s.open ? '' : ' <span class="badge">مغلق الآن</span>'}</b><small>${storeLine(s)}</small></span></a>`;

function killMap() { if (page.map) { page.map.remove(); page.map = null; } }

// ---------- الرئيسية: الخريطة والمحلات ----------
async function home() {
  STORES = await api('/api/stores');
  const p = myPoint();
  const list = STORES.filter(s => catSel === 'all' || s.cat === catSel)
    .sort((a, b) => (b.open - a.open) || (p ? meters([a.lat, a.lng], p) - meters([b.lat, b.lng], p) : 0));
  V.innerHTML = `<div class="stack">
    <div class="between"><div><span class="muted">التوصيل إلى</span><br><b>${p ? esc(LOC?.note || ME?.home_note || 'موقعك المحدد على الخريطة') : 'حدّد موقع بيتك'}</b></div>
    <button class="btn ghost" id="gps">موقعي الحالي</button></div>
    <div class="chips" role="group" aria-label="الأقسام"><button class="chip" data-cat="all" aria-pressed="${catSel === 'all'}">الكل</button>
    ${Object.entries(CFG.cats).map(([k, n]) => `<button class="chip" data-cat="${k}" aria-pressed="${catSel === k}"><i style="background:${CAT_COL[k]}"></i>${n}</button>`).join('')}</div>
    <div id="map" class="map tall" role="application" aria-label="خريطة المحلات"></div>
    <p class="muted" style="margin:0">اضغط على الخريطة لتحديد بيتك، أو على أي محل لفتحه.</p>
    <h2 style="font-size:20px">${p ? 'الأقرب إليك' : 'المحلات'} <span class="muted">(${list.length})</span></h2>
    <div class="list two">${list.map(storeCard).join('') || '<p class="muted">لا توجد محلات في هذا القسم.</p>'}</div>
  </div>`;
  const m = page.map = makeMap($('#map'), p || CFG.center, 16);
  const bounds = [];
  for (const s of list) {
    L.marker([s.lat, s.lng], { icon: pinIcon(s.cat), title: s.name, keyboard: true }).addTo(m)
      .bindTooltip(esc(s.name), { direction: 'top', offset: [0, -14] }).on('click', () => { location.hash = '#/store/' + s.id; });
    bounds.push([s.lat, s.lng]);
  }
  let hm = p ? L.marker(p, { icon: homeIcon(), draggable: true, title: 'بيتك' }).addTo(m) : null;
  if (p) bounds.push(p);
  if (bounds.length > 1) m.fitBounds(bounds, { padding: [30, 30], maxZoom: 17 });
  const setLoc = (ll, keep) => {
    LOC = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), note: keep ? (LOC?.note || '') : '' };
    store.set('albab_loc', LOC);
    if (TOKEN) api('/api/me/home', { method: 'POST', body: { ...LOC } }).catch(() => {});
    toast('تم تحديد موقع بيتك'); home();
  };
  m.on('click', e => setLoc(e.latlng));
  hm?.on('dragend', e => setLoc(e.target.getLatLng(), true));
  $$('[data-cat]').forEach(b => b.onclick = () => { catSel = b.dataset.cat; home(); });
  $('#gps').onclick = () => {
    if (!navigator.geolocation) return toast('جهازك لا يدعم تحديد الموقع', true);
    navigator.geolocation.getCurrentPosition(pos => setLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => toast('لم نتمكن من معرفة موقعك، حدده بالضغط على الخريطة', true), { enableHighAccuracy: true, timeout: 10000 });
  };
}

// ---------- صفحة المحل ----------
async function storePage(id) {
  const s = await api('/api/stores/' + id);
  const draw = () => {
    const sameStore = CART.store_id === s.id;
    const secs = [...new Set(s.items.map(i => i.section || 'الأصناف'))];
    V.innerHTML = `<div class="stack">
      <a href="#/" class="btn line" style="justify-self:start">رجوع</a>
      <div class="hero" style="background:${CAT_COL[s.cat]}"><h1>${esc(s.name)}</h1>
      <p style="margin:4px 0 0">${storeLine(s)}${s.rating ? ` · ${s.rating_cnt} تقييم` : ''}</p>
      ${s.open ? '' : '<p class="badge warn" style="margin-top:8px">المحل مغلق الآن</p>'}</div>
      ${s.descr ? `<p class="muted" style="margin:0">${esc(s.descr)}</p>` : ''}
      ${s.cat === 'p' ? `<div class="card" style="border-style:dashed;border-color:var(--g2);background:var(--soft)"><b>عندك وصفة طبية؟</b>
        <p class="muted" style="margin:4px 0 10px">صوّرها وأرسلها مع الطلب، فيراجعها الصيدلي ويرسل لك السعر لتوافق عليه قبل التحضير. الأدوية المراقبة لا تُطلب عبر التطبيق، والسائق لا يرى الوصفة.</p>
        <label class="btn ghost">${RX && sameStore ? 'تغيير صورة الوصفة' : 'ارفع صورة الوصفة'}<input type="file" accept="image/*" id="rxf" hidden></label>
        ${RX && sameStore ? `<span class="muted"> أُرفقت: ${esc(RX.name)}</span> <button class="btn line" id="rxdel">إزالة</button>` : ''}</div>` : ''}
      <div class="card">${secs.map(sec => `<h3 style="margin-top:6px">${esc(sec)}</h3>` + s.items.filter(i => (i.section || 'الأصناف') === sec).map(i => {
        const q = sameStore ? CART.items[i.id]?.qty || 0 : 0;
        return `<div class="it ${i.available ? '' : 'off'}"><div><b>${esc(i.name)}</b><span class="muted">${JD(i.price)}${i.available ? '' : ' · غير متوفر'}</span>${i.descr ? `<br><span class="small muted">${esc(i.descr)}</span>` : ''}</div>
        ${i.available && s.open ? `<div class="qty">${q ? `<button data-dec="${i.id}" aria-label="إنقاص">−</button><span>${q}</span>` : ''}<button class="add" data-inc="${i.id}" aria-label="إضافة ${esc(i.name)}">+</button></div>` : ''}</div>`;
      }).join('')).join('')}</div>
    </div>
    ${cartQty() || (RX && sameStore) ? `<div class="cartbar"><a class="btn big" href="#/checkout"><span>متابعة الطلب · ${cartQty()} أصناف${RX && sameStore ? ' + وصفة' : ''}</span><span>${JD(cartSub())}</span></a></div>` : ''}`;
    const add = (iid, d) => {
      const it = s.items.find(x => x.id == iid);
      if (CART.store_id !== s.id) {
        if (cartQty() && !confirmSwitch()) return;
        CART = { store_id: s.id, store_name: s.name, items: {} }; RX = null;
      }
      const cur = CART.items[iid] || { qty: 0, name: it.name, price: it.price };
      cur.qty = Math.max(0, cur.qty + d);
      if (cur.qty) CART.items[iid] = cur; else delete CART.items[iid];
      saveCart(); const y = scrollY; draw(); scrollTo(0, y);
    };
    $$('[data-inc]').forEach(b => b.onclick = () => add(b.dataset.inc, 1));
    $$('[data-dec]').forEach(b => b.onclick = () => add(b.dataset.dec, -1));
    const f = $('#rxf');
    if (f) f.onchange = () => {
      if (!f.files[0]) return;
      if (CART.store_id !== s.id) { if (cartQty() && !confirmSwitch()) return; CART = { store_id: s.id, store_name: s.name, items: {} }; saveCart(); }
      RX = f.files[0]; draw();
    };
    $('#rxdel')?.addEventListener('click', () => { RX = null; draw(); });
  };
  draw();
}
let switchArmed = 0;
function confirmSwitch() {
  // بدل نافذة التأكيد: ضغطتان خلال 4 ثوانٍ
  if (Date.now() - switchArmed < 4000) return true;
  switchArmed = Date.now();
  toast(`سلتك فيها أصناف من «${CART.store_name}». اضغط مرة أخرى لتفريغها والبدء من هذا المحل.`);
  return false;
}

// ---------- السلة وإتمام الطلب ----------
async function checkout() {
  if (!CART.store_id || (!cartQty() && !RX)) {
    V.innerHTML = `<div class="narrow card stack" style="text-align:center"><h1 style="font-size:24px">السلة فارغة</h1><p class="muted">اختر محلًا من الخريطة وأضف ما تريد.</p><a class="btn" href="#/">تصفّح المحلات</a></div>`;
    return;
  }
  if (!ME) {
    V.innerHTML = '<p class="muted" style="text-align:center">سجّل الدخول لإتمام الطلب. حسابك برقم هاتفك فقط.</p><div id="lg"></div>';
    loginView($('#lg'), { title: 'عالباب', sub: 'دخول أو حساب جديد', register: true, onDone: u => { ME = u; startSocket(); if (!LOC && u.home_lat) LOC = { lat: u.home_lat, lng: u.home_lng, note: u.home_note }; checkout(); } });
    return;
  }
  const s = await api('/api/stores/' + CART.store_id);
  if (!LOC && ME.home_lat) LOC = { lat: ME.home_lat, lng: ME.home_lng, note: ME.home_note || '' };
  const pay = Object.entries(CFG.pay).filter(([, on]) => on).map(([k]) => k);
  let method = store.get('albab_pay', pay[0]);
  if (!pay.includes(method)) method = pay[0];
  V.innerHTML = `<div class="stack" style="max-width:640px;margin:0 auto">
    <a href="#/store/${s.id}" class="btn line" style="justify-self:start">رجوع للمحل</a>
    <h1 style="font-size:26px">إتمام الطلب من ${esc(s.name)}</h1>
    <div class="card stack"><h2 style="font-size:18px">التوصيل إلى</h2>
      <div id="cmap" class="map" style="height:240px"></div>
      <p class="muted" style="margin:0">${LOC ? 'اسحب الدبوس ليكون على باب بيتك تمامًا.' : 'اضغط على الخريطة لتحديد بيتك.'}</p>
      <label class="f">وصف المكان<textarea class="i" id="note" placeholder="مثلًا: قرب المسجد، عمارة الأخضر، الطابق الثاني">${esc(LOC?.note || '')}</textarea></label>
      <label class="f">رقم للتواصل<input class="i" id="phone" inputmode="tel" dir="ltr" value="${esc(ME.phone)}"></label>
    </div>
    <div class="card stack"><h2 style="font-size:18px">طريقة الدفع</h2>
      ${pay.map(k => `<label class="opt"><input type="radio" name="pay" value="${k}" ${k === method ? 'checked' : ''}><span><b>${{ card: 'بطاقة — دفع إلكتروني', cliq: 'كليك CliQ', cash: 'كاش عند الاستلام' }[k]}</b>
      <span class="muted">${{ card: 'تدفع داخل التطبيق عبر بوابة الدفع', cliq: `حوّل المبلغ إلى الاسم المستعار <b dir="ltr">${esc(CFG.cliq_alias)}</b> ثم اكتب رقم المرجع`, cash: 'تدفع للسائق عند وصول الطلب' }[k]}</span></span></label>`).join('')}
      <label class="f" id="refBox" ${method === 'cliq' && !RX ? '' : 'hidden'}>رقم مرجع تحويل كليك<input class="i" id="ref" dir="ltr"></label>
      ${RX ? '<p class="muted" style="margin:0">طلبك فيه وصفة: الدفع يكون بعد أن تسعّرها الصيدلية وتوافق أنت على السعر.</p>' : ''}
    </div>
    <div class="card sum" id="sum"><p class="muted">جارٍ حساب الفاتورة…</p></div>
    <p class="err" id="cerr" hidden></p>
    <button class="btn big" id="place">أرسل الطلب</button>
  </div>`;
  const m = page.map = makeMap($('#cmap'), LOC ? [LOC.lat, LOC.lng] : [s.lat, s.lng], 17);
  L.marker([s.lat, s.lng], { icon: pinIcon(s.cat), title: s.name }).addTo(m);
  let hm = null;
  const putHome = ll => {
    LOC = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), note: $('#note').value };
    store.set('albab_loc', LOC);
    if (!hm) { hm = L.marker(ll, { icon: homeIcon(), draggable: true }).addTo(m); hm.on('dragend', e => putHome(e.target.getLatLng())); } else hm.setLatLng(ll);
    quote();
  };
  if (LOC) { hm = L.marker([LOC.lat, LOC.lng], { icon: homeIcon(), draggable: true }).addTo(m); hm.on('dragend', e => putHome(e.target.getLatLng())); }
  m.on('click', e => putHome(e.latlng));
  $$('[name=pay]').forEach(r => r.onchange = () => { method = r.value; store.set('albab_pay', method); $('#refBox').hidden = !(method === 'cliq' && !RX); drawPlace(); });
  let Q = null;
  const drawPlace = () => {
    const b = $('#place');
    b.disabled = !Q;
    b.textContent = RX ? 'أرسل الطلب للصيدلية' : (method === 'card' ? 'ادفع واطلب' : 'أكّد الطلب') + (Q ? ' · ' + JD(Q.total) : '');
  };
  async function quote() {
    const sum = $('#sum');
    if (!LOC) { sum.innerHTML = '<p class="muted">حدّد موقع بيتك على الخريطة لحساب رسوم التوصيل.</p>'; Q = null; return drawPlace(); }
    try {
      Q = await api('/api/quote', { method: 'POST', body: { store_id: s.id, lat: LOC.lat, lng: LOC.lng, items: Object.entries(CART.items).map(([id, x]) => ({ id: +id, qty: x.qty })) } });
      sum.innerHTML = `<h2 style="font-size:18px;margin-bottom:6px">الفاتورة</h2>
        ${Q.items.map(x => `<div class="r"><span>${x.qty} × ${esc(x.name)}</span><span>${JD(x.price * x.qty)}</span></div>`).join('')}
        ${RX ? '<div class="r"><span>وصفة طبية</span><span class="muted">تسعّرها الصيدلية</span></div>' : ''}
        <div class="r"><span>رسوم التوصيل (${esc(Q.zone)} · ${(Q.distance / 1000).toFixed(1)} كم)</span><span>${JD(Q.fee)}</span></div>
        <div class="r t"><span>الإجمالي</span><span>${JD(Q.total)}${RX ? ' + سعر الوصفة' : ''}</span></div>`;
      $('#cerr').hidden = true;
    } catch (e) { Q = null; sum.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    drawPlace();
  }
  await quote();
  $('#place').onclick = async () => {
    const b = $('#place'); b.disabled = true;
    try {
      const f = new FormData();
      f.append('store_id', s.id); f.append('lat', LOC.lat); f.append('lng', LOC.lng);
      f.append('items', JSON.stringify(Object.entries(CART.items).map(([id, x]) => ({ id: +id, qty: x.qty }))));
      f.append('note', $('#note').value); f.append('phone', $('#phone').value); f.append('pay_method', method);
      f.append('pay_ref', $('#ref')?.value || ''); f.append('save_home', '1');
      if (RX) f.append('rx', RX);
      LOC.note = $('#note').value; store.set('albab_loc', LOC);
      const d = await api('/api/orders', { method: 'POST', form: f });
      CART = { store_id: null, items: {} }; RX = null; saveCart();
      if (d.pay_url) location.href = d.pay_url; else location.hash = '#/order/' + d.order.id;
    } catch (e) { const p = $('#cerr'); p.textContent = e.message; p.hidden = false; b.disabled = false; }
  };
}

// ---------- طلباتي ----------
async function orders() {
  if (!ME) return needLogin();
  const list = await api('/api/orders/mine');
  V.innerHTML = `<div class="stack" style="max-width:720px;margin:0 auto"><h1 style="font-size:26px">طلباتي</h1>
  ${list.length ? list.map(o => `<a class="sc" href="#/order/${o.id}"><span class="ic" style="background:${CAT_COL[o.store.cat]}">${catIcon(o.store.cat)}</span>
    <span style="flex:1"><b>${esc(o.store.name)} <span class="muted">#${o.id}</span></b><small>${dmy(o.created)} · ${JD(o.total + o.tip)}</small></span>
    <span class="badge ${['delivered'].includes(o.status) ? 'ok' : ['rejected', 'cancelled', 'failed'].includes(o.status) ? 'bad' : 'warn'}">${esc(o.status_ar)}</span></a>`).join('')
    : '<div class="card"><p class="muted">لم تطلب شيئًا بعد.</p><a class="btn" href="#/">ابدأ أول طلب</a></div>'}</div>`;
}
function needLogin() {
  V.innerHTML = '<div id="lg"></div>';
  loginView($('#lg'), { title: 'عالباب', sub: 'دخول أو حساب جديد برقم هاتفك', register: true, onDone: u => { ME = u; startSocket(); route(); } });
}

// ---------- تتبع الطلب ----------
async function orderPage(id) {
  if (!ME) return needLogin();
  const o = await api('/api/orders/' + id);
  const st = stepOf(o);
  const bad = ['rejected', 'cancelled', 'failed'].includes(o.status);
  const goods = o.subtotal + (o.rx_price || 0);
  const eta = o.status === 'delivered' || bad ? '' : (() => {
    const base = o.status === 'picked' ? 0 : Math.max(0, (o.prep_min || 15) - (o.accepted_at ? (Date.now() - t2d(o.accepted_at)) / 60000 : 0));
    return `الوصول المتوقع خلال ${Math.round(base + o.distance / 350) + 3} دقيقة تقريبًا`;
  })();
  V.innerHTML = `<div class="stack" style="max-width:720px;margin:0 auto">
    <div class="between"><h1 style="font-size:24px">طلب #${o.id} · ${esc(o.store.name)}</h1><a class="btn line" href="#/orders">طلباتي</a></div>
    ${bad ? '' : '<div id="omap" class="map tall"></div>'}
    <div class="card stack">
      <h2 style="font-size:22px">${esc(o.status_ar)}</h2>
      ${eta ? `<p class="muted" style="margin:0">${eta}</p>` : ''}
      ${o.reason && bad ? `<p class="err" style="margin:0">${esc(o.reason)}</p>` : ''}
      ${o.pay_status === 'refund_due' ? '<p class="badge warn">سيُعاد المبلغ المدفوع إليك</p>' : ''}
      ${o.status === 'pending_payment' ? `<button class="btn big" id="payNow">أكمل الدفع · ${JD(o.total)}</button>` : ''}
      ${o.status === 'awaiting_quote' ? '<p style="margin:0">أرسلنا وصفتك للصيدلية، وستصلك قيمة الطلب هنا لتوافق عليها.</p>' : ''}
      ${o.status === 'quoted' ? `<div class="card" style="background:var(--warn)"><b>سعّرت الصيدلية الوصفة: ${JD(o.rx_price)}</b>${o.reason ? `<p class="muted" style="margin:4px 0">${esc(o.reason)}</p>` : ''}
        <p style="margin:4px 0">الإجمالي مع الأصناف والتوصيل: <b>${JD(o.total)}</b></p>
        ${o.pay_method === 'cliq' ? `<label class="f">رقم مرجع تحويل كليك إلى <span dir="ltr">${esc(CFG.cliq_alias)}</span><input class="i" id="qref" dir="ltr"></label>` : ''}
        <div class="row"><button class="btn" id="approve">${o.pay_method === 'card' ? 'موافق، ادفع' : 'موافق، حضّروا الطلب'}</button><button class="btn line" id="cancel2">لا، ألغِ الطلب</button></div></div>` : ''}
      ${o.delivery_code && ['placed', 'accepted', 'ready', 'picked'].includes(o.status) ? `<div class="codebox" id="dcodebox"><span>كود استلام الطلب</span>
        <b id="dcode" dir="ltr">${esc(o.delivery_code)}</b><small>أعطِ هذا الكود للسائق عند الباب فقط، بعد أن تستلم طلبك كاملًا. لا يستطيع السائق إنهاء الطلب بدونه.</small></div>` : ''}
      ${o.delivery_code && o.status === 'delivered' ? '<p class="badge ok" style="justify-self:start">تم تأكيد الاستلام بالكود</p>' : ''}
      ${st >= 0 ? `<ol class="steps">${STEPS.map((s, i) => `<li class="${i < st || st === 5 ? 'on' : ''} ${i === st ? 'now' : ''}"><i></i>${s[1]}</li>`).join('')}</ol>` : ''}
      ${o.driver ? `<div class="person"><span class="av">${esc(o.driver.name.trim()[0] || 'س')}</span><div style="flex:1"><b>${esc(o.driver.name)}</b> ${o.driver.rating ? `<span class="muted">★ ${o.driver.rating}</span>` : ''}<br><span class="muted">السائق</span></div><a class="btn ghost" href="tel:${esc(o.driver.phone)}">اتصال <span dir="ltr">${esc(o.driver.phone)}</span></a></div>` : ''}
      ${['pending_payment', 'awaiting_quote', 'placed'].includes(o.status) ? '<button class="btn bad" id="cancel">إلغاء الطلب</button>' : ''}
    </div>
    ${o.status === 'delivered' && !o.store_rating ? rateBox(o) : ''}
    ${o.store_rating ? `<div class="card"><b>تقييمك:</b> المحل ${stars(o.store_rating)} · السائق ${stars(o.driver_rating)}${o.tip ? ` · إكرامية ${JD(o.tip)}${o.tip_status === 'pending' ? ' (بانتظار الدفع)' : ''}` : ''}</div>` : ''}
    <div class="card sum"><h2 style="font-size:18px;margin-bottom:6px">تفاصيل الطلب</h2>
      ${o.items.map(x => `<div class="r"><span>${x.qty} × ${esc(x.name)}</span><span>${JD(x.price * x.qty)}</span></div>`).join('')}
      ${o.has_rx ? `<div class="r"><span>وصفة طبية</span><span>${o.rx_price ? JD(o.rx_price) : 'بانتظار التسعير'}</span></div>` : ''}
      <div class="r"><span>التوصيل (${esc(o.zone)})</span><span>${JD(o.fee)}</span></div>
      <div class="r t"><span>الإجمالي</span><span>${JD(o.total)}</span></div>
      <p class="muted" style="margin:6px 0 0">الدفع: ${PAY_AR[o.pay_method]} — ${esc(PSTAT_AR[o.pay_status] || o.pay_status)}</p>
    </div>
    <details class="card"><summary><b>عندك مشكلة في هذا الطلب؟</b></summary>
      <div class="stack" style="margin-top:10px"><textarea class="i" id="ctext" placeholder="اكتب المشكلة وسنتواصل معك"></textarea><button class="btn line" id="csend">إرسال للإدارة</button></div></details>
  </div>`;
  if (!bad) {
    const m = page.map = makeMap($('#omap'), [o.store.lat, o.store.lng], 16);
    L.marker([o.store.lat, o.store.lng], { icon: pinIcon(o.store.cat), title: o.store.name }).addTo(m).bindTooltip(esc(o.store.name), { permanent: true, direction: 'top', offset: [0, -14] });
    L.marker([o.lat, o.lng], { icon: homeIcon(), title: 'بيتك' }).addTo(m).bindTooltip('بيتك', { permanent: true, direction: 'top', offset: [0, -14] });
    const pts = [[o.store.lat, o.store.lng], [o.lat, o.lng]];
    if (o.driver?.lat && o.status !== 'delivered') { page.drv = L.marker([o.driver.lat, o.driver.lng], { icon: drvIcon(), title: 'السائق' }).addTo(m); pts.push([o.driver.lat, o.driver.lng]); }
    else page.drv = null;
    L.polyline([[o.store.lat, o.store.lng], [o.lat, o.lng]], { color: '#0B6E4F', weight: 4, dashArray: '8 8', opacity: .7 }).addTo(m);
    m.fitBounds(pts, { padding: [70, 70], maxZoom: 17 });
  }
  $('#payNow')?.addEventListener('click', async () => { try { location.href = (await api(`/api/orders/${o.id}/pay`, { method: 'POST' })).pay_url; } catch (e) { fail(e); } });
  const cancel = async () => { try { await api(`/api/orders/${o.id}/cancel`, { method: 'POST' }); toast('أُلغي الطلب'); orderPage(o.id); } catch (e) { fail(e); } };
  $('#cancel')?.addEventListener('click', cancel); $('#cancel2')?.addEventListener('click', cancel);
  $('#approve')?.addEventListener('click', async () => {
    try { const d = await api(`/api/orders/${o.id}/approve`, { method: 'POST', body: { pay_ref: $('#qref')?.value || '' } }); if (d.pay_url) location.href = d.pay_url; else orderPage(o.id); } catch (e) { fail(e); }
  });
  $('#csend').onclick = async () => { try { await api('/api/complaints', { method: 'POST', body: { order_id: o.id, text: $('#ctext').value } }); toast('وصلت رسالتك للإدارة'); $('#ctext').value = ''; } catch (e) { fail(e); } };
  if (o.status === 'delivered' && !o.store_rating) wireRate(o);
}
function rateBox(o) {
  return `<div class="card stack" id="rate"><h2 style="font-size:20px">وصل طلبك! كيف كانت التجربة؟</h2>
    <div class="between"><b>${esc(o.store.name)}</b><div class="stars" data-g="store_rating">${[1, 2, 3, 4, 5].map(n => `<button data-n="${n}" aria-label="${n} من 5">★</button>`).join('')}</div></div>
    ${o.driver ? `<div class="between"><b>السائق ${esc(o.driver.name)}</b><div class="stars" data-g="driver_rating">${[1, 2, 3, 4, 5].map(n => `<button data-n="${n}" aria-label="${n} من 5">★</button>`).join('')}</div></div>` : ''}
    <div><b>إكرامية للسائق (اختياري)</b><p class="muted" style="margin:0 0 8px">تذهب كاملة للسائق، بلا أي عمولة.</p>
    <div class="tips">${[0, 0.25, 0.5, 1].map(v => `<button data-tip="${v}" aria-pressed="${v === 0}">${v ? JD(v) : 'بدون'}</button>`).join('')}<input class="i" style="width:120px" id="tipx" inputmode="decimal" placeholder="مبلغ آخر" aria-label="مبلغ آخر"></div>
    <div class="row" style="margin-top:8px" id="tipm" hidden>${CFG.pay.card ? '<label class="opt" style="flex:1"><input type="radio" name="tm" value="card" checked><span>إلكترونيًا</span></label>' : ''}<label class="opt" style="flex:1"><input type="radio" name="tm" value="cash" ${CFG.pay.card ? '' : 'checked'}><span>أعطيتها للسائق نقدًا</span></label></div></div>
    <textarea class="i" id="rnote" placeholder="ملاحظة (اختياري)"></textarea>
    <button class="btn big" id="rsend">إرسال التقييم</button></div>`;
}
function wireRate(o) {
  const R = { store_rating: 0, driver_rating: o.driver ? 0 : 5, tip: 0 };
  $$('#rate .stars').forEach(g => $$('button', g).forEach(b => b.onclick = () => {
    R[g.dataset.g] = +b.dataset.n; $$('button', g).forEach(x => x.classList.toggle('on', +x.dataset.n <= R[g.dataset.g]));
  }));
  const tipUI = () => { $('#tipm').hidden = !R.tip; };
  $$('[data-tip]').forEach(b => b.onclick = () => { R.tip = +b.dataset.tip; $('#tipx').value = ''; $$('[data-tip]').forEach(x => x.setAttribute('aria-pressed', x === b)); tipUI(); });
  $('#tipx').oninput = e => { R.tip = Math.max(0, parseFloat(e.target.value) || 0); $$('[data-tip]').forEach(x => x.setAttribute('aria-pressed', 'false')); tipUI(); };
  $('#rsend').onclick = async () => {
    if (!R.store_rating || !R.driver_rating) return toast('اختر عدد النجوم للمحل والسائق', true);
    try {
      const d = await api(`/api/orders/${o.id}/rate`, { method: 'POST', body: { ...R, note: $('#rnote').value, tip_method: $('[name=tm]:checked')?.value || 'cash' } });
      if (d.pay_url) location.href = d.pay_url; else { toast('شكرًا لك! وصل تقييمك'); orderPage(o.id); }
    } catch (e) { fail(e); }
  };
}

// ---------- حسابي ----------
function account() {
  if (!ME) return needLogin();
  V.innerHTML = `<div class="narrow stack"><div class="card stack"><h1 style="font-size:24px">${esc(ME.name)}</h1><p class="muted" style="margin:0" dir="ltr">${esc(ME.phone)}</p>
    <button class="btn line" id="out">تسجيل الخروج</button></div>
    <form class="card stack" id="pw"><h2 style="font-size:18px">تغيير كلمة السر</h2>
    <label class="f">الحالية<input class="i" type="password" id="p1" autocomplete="current-password"></label>
    <label class="f">الجديدة<input class="i" type="password" id="p2" autocomplete="new-password"></label><button class="btn">حفظ</button></form>
    ${CFG.support_phone ? `<div class="card">للمساعدة: <a href="tel:${esc(CFG.support_phone)}" dir="ltr">${esc(CFG.support_phone)}</a></div>` : ''}</div>`;
  $('#out').onclick = () => logout();
  $('#pw').onsubmit = async e => { e.preventDefault(); try { await api('/api/me/password', { method: 'POST', body: { old: $('#p1').value, new: $('#p2').value } }); toast('تم تغيير كلمة السر'); e.target.reset(); } catch (er) { fail(er); } };
}

// ---------- التنقل ----------
async function route() {
  killMap(); page.drv = null;
  const h = location.hash.replace(/^#\/?/, '').split('/');
  page.name = h[0] || 'home'; page.id = h[1] || null;
  try {
    if (page.name === 'store') await storePage(page.id);
    else if (page.name === 'cart' || page.name === 'checkout') await checkout();
    else if (page.name === 'orders') await orders();
    else if (page.name === 'order') await orderPage(page.id);
    else if (page.name === 'account') account();
    else await home();
  } catch (e) { V.innerHTML = `<div class="card narrow"><p class="err">${esc(e.message)}</p><a class="btn" href="#/">الرئيسية</a></div>`; }
  scrollTo(0, 0);
}
function startSocket() {
  if (SOCK || !TOKEN) return;
  SOCK = connect({
    order: m => {
      if (page.name === 'order' && page.id == m.id) { toast(m.status_ar); orderPage(page.id); }
      else if (page.name === 'orders') orders();
      else toast(`طلب #${m.id}: ${m.status_ar}`);
    },
    code: m => toast(`السائق في الطريق إليك. كود الاستلام: ${m.code}`),
    loc: m => { if (page.name === 'order' && page.id == m.order && page.map) { if (page.drv) page.drv.setLatLng([m.lat, m.lng]); else page.drv = L.marker([m.lat, m.lng], { icon: drvIcon(), title: 'السائق' }).addTo(page.map); } },
    stores: () => { if (page.name === 'home') home(); }
  });
}
function onLoggedOut() { SOCK?.disconnect(); SOCK = null; route(); }
(async () => {
  $('#brand').innerHTML = LOGO + '<b>عالباب</b>';
  try { await boot(); } catch (e) { V.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  $('#foot').innerHTML = footer();
  if (ME && !LOC && ME.home_lat) LOC = { lat: ME.home_lat, lng: ME.home_lng, note: ME.home_note };
  drawCartCount(); startSocket();
  addEventListener('hashchange', route);
  route();
})();
