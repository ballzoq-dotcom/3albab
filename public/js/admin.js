// عالباب — لوحة المالك
const V = $('#view'), DLG = $('#dlg');
const TABS = [['home', 'نظرة عامة'], ['orders', 'الطلبات'], ['stores', 'المحلات والأصناف'], ['users', 'الحسابات'], ['statements', 'الكشوفات'], ['complaints', 'الشكاوى'], ['settings', 'الإعدادات']];
let tab = 'home', MAP = null, DRV = {}, filt = { status: '', pay: '', day: '', q: '' }, ROLEF = 'driver', DRIVERS = [];
let refreshT = null;
const refresh = () => { clearTimeout(refreshT); refreshT = setTimeout(() => { if (!DLG.open && !document.activeElement?.matches('input,select,textarea')) show(); }, 400); };
const STATUS_OPTS = () => Object.entries(CFG.status);

function setTab(t) { tab = t; $$('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === t)); show(); }
async function show() {
  if (MAP) { MAP.remove(); MAP = null; DRV = {}; }
  try { await ({ home, orders, stores, users, statements, complaints, settings })[tab](); }
  catch (e) { V.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
async function post(url, body, ok, method = 'POST') {
  try { const d = await api(url, { method, body }); if (ok) toast(ok); return d; } catch (e) { fail(e); throw e; }
}

// ---------- أزرار الإجراءات على الطلب ----------
function orderActions(o) {
  const b = [];
  if (['placed', 'accepted', 'ready'].includes(o.status))
    b.push(`<select class="i" style="min-width:130px;width:auto" data-assign="${o.id}" aria-label="تعيين سائق"><option value="">${o.driver ? 'تغيير السائق' : 'تعيين سائق…'}</option>${DRIVERS.filter(d => d.active).map(d => `<option value="${d.id}">${esc(d.name)}${d.online ? ' (متاح)' : ''}</option>`).join('')}</select>`);
  if (o.pay_status === 'cliq_pending') b.push(`<button class="btn warn" data-verify="${o.id}">تأكيد كليك ${esc(o.pay_ref)}</button>`);
  if (o.pay_status === 'refund_due') b.push(`<button class="btn warn" data-refunded="${o.id}">أُرجع المبلغ</button>`);
  if (['picked', 'failed'].includes(o.status)) b.push(`<button class="btn line" data-deliv="${o.id}">تم التسليم</button>`);
  if (!['delivered', 'cancelled', 'rejected'].includes(o.status)) b.push(`<button class="btn bad" data-cancel="${o.id}">إلغاء</button>`);
  return `<div class="row" style="flex-wrap:nowrap">${b.join('')}</div>`;
}
function wireOrderActions() {
  $$('[data-assign]').forEach(s => s.onchange = async () => { if (!s.value) return; await post(`/api/admin/orders/${s.dataset.assign}/assign`, { driver_id: +s.value }, 'عُيّن السائق').catch(() => {}); show(); });
  $$('[data-verify]').forEach(b => b.onclick = async () => { await post(`/api/admin/orders/${b.dataset.verify}/verify`, {}, 'تم تأكيد التحويل').catch(() => {}); show(); });
  $$('[data-refunded]').forEach(b => b.onclick = async () => { await post(`/api/admin/orders/${b.dataset.refunded}/refunded`, {}, 'سُجّل الإرجاع').catch(() => {}); show(); });
  $$('[data-deliv]').forEach(b => b.onclick = async () => { await post(`/api/admin/orders/${b.dataset.deliv}/delivered`, {}, 'سُجّل التسليم').catch(() => {}); show(); });
  $$('[data-cancel]').forEach(b => b.onclick = async () => {
    if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'تأكيد الإلغاء'; return setTimeout(() => { delete b.dataset.armed; b.textContent = 'إلغاء'; }, 4000); }
    await post(`/api/admin/orders/${b.dataset.cancel}/cancel`, { reason: 'ألغته الإدارة' }, 'أُلغي الطلب').catch(() => {}); show();
  });
}
const orderRow = o => `<tr ${o.late ? 'style="background:var(--warn)"' : ''}><td><b>#${o.id}</b>${o.late ? '<br><span class="badge bad">متأخر</span>' : ''}${o.delivery_code && ['placed', 'accepted', 'ready', 'picked', 'failed'].includes(o.status) ? `<br><span class="muted small" title="للدعم فقط">كود ${esc(o.delivery_code)}</span>` : ''}</td><td>${dmy(o.created)}</td><td>${esc(o.store.name)}</td>
  <td>${esc(o.customer.name || '')}<br><span dir="ltr" class="muted">${esc(o.customer.phone || '')}</span></td><td>${esc(o.status_ar)}${o.has_rx ? '<br><span class="badge">وصفة</span>' : ''}</td>
  <td>${JD(o.total)}${o.tip ? `<br><span class="muted">+ إكرامية ${JD(o.tip)}</span>` : ''}</td><td>${PAY_AR[o.pay_method]}<br><span class="muted">${esc(PSTAT_AR[o.pay_status] || o.pay_status)}</span></td>
  <td>${o.driver ? esc(o.driver.name) : '—'}</td><td>${JD(o.commission + o.fee - o.driver_fee)}</td><td>${orderActions(o)}</td></tr>`;
const orderHead = '<thead><tr><th>الطلب</th><th>الوقت</th><th>المحل</th><th>الزبون</th><th>الحالة</th><th>المبلغ</th><th>الدفع</th><th>السائق</th><th>دخلك</th><th>إجراءات</th></tr></thead>';

// ---------- نظرة عامة ----------
async function home() {
  const [d, us] = await Promise.all([api('/api/admin/overview'), api('/api/admin/users?role=driver')]);
  DRIVERS = us;
  const a = d.alerts;
  const al = [[a.late, 'طلبات لم يقبلها المحل', 'placed'], [a.cliq, 'تحويلات كليك بانتظار التأكيد', 'p:cliq_pending'], [a.refunds, 'مبالغ يجب إرجاعها', 'p:refund_due'], [a.failed, 'طلبات تعذّر تسليمها', 'failed']]
    .filter(x => x[0]).map(x => `<button class="badge bad" style="border:0;min-height:36px" data-go="${x[2]}">${x[0]} ${x[1]}</button>`).join('')
    + (a.complaints ? `<button class="badge bad" style="border:0;min-height:36px" data-gotab="complaints">${a.complaints} شكاوى جديدة</button>` : '');
  V.innerHTML = `<div class="stack">
    <div class="kpis"><div class="kpi main"><div class="muted">دخلك اليوم</div><div class="v">${JD(d.earnings)}</div><div class="small" style="color:#D9EEE4">عمولات ${JD(d.commission)} + هامش التوصيل ${JD(d.delivery_margin)}</div></div>
      <div class="kpi"><div class="muted">طلبات اليوم</div><div class="v">${d.orders_today}</div><div class="small muted">${d.delivered} مكتملة</div></div>
      <div class="kpi"><div class="muted">قيمة الطلبات المكتملة</div><div class="v">${JD(d.gross)}</div></div>
      <div class="kpi"><div class="muted">سائقون متاحون</div><div class="v">${d.drivers.filter(x => x.online).length} / ${d.drivers.length}</div></div></div>
    ${al ? `<div class="alerts">${al}</div>` : ''}
    <div id="amap" class="map tall"></div>
    <h2 style="font-size:20px">الطلبات الجارية (${d.active.length})</h2>
    <div class="tw"><table>${orderHead}<tbody>${d.active.map(orderRow).join('') || '<tr><td colspan="10" class="muted">لا طلبات جارية الآن</td></tr>'}</tbody></table></div>
  </div>`;
  wireOrderActions();
  $$('[data-go]').forEach(b => b.onclick = () => { const g = b.dataset.go; filt = { status: g.startsWith('p:') ? '' : g, pay: g.startsWith('p:') ? g.slice(2) : '', day: '', q: '' }; setTab('orders'); });
  $$('[data-gotab]').forEach(b => b.onclick = () => setTab(b.dataset.gotab));
  MAP = makeMap($('#amap'), CFG.center, 15);
  const stores = await api('/api/stores');
  for (const s of stores) L.marker([s.lat, s.lng], { icon: pinIcon(s.cat), opacity: s.open ? 1 : .5 }).addTo(MAP).bindTooltip(esc(s.name));
  if (stores.length > 1) MAP.fitBounds(stores.map(s => [s.lat, s.lng]).concat(d.active.map(o => [o.lat, o.lng])), { padding: [40, 40], maxZoom: 17 });
  for (const o of d.active) L.marker([o.lat, o.lng], { icon: homeIcon() }).addTo(MAP).bindTooltip(`#${o.id} — ${esc(o.status_ar)}`);
  for (const x of d.drivers) if (x.lat) DRV[x.id] = L.marker([x.lat, x.lng], { icon: drvIcon(), opacity: x.online ? 1 : .4 }).addTo(MAP).bindTooltip(esc(x.name) + (x.online ? ' · متاح' : ' · غير متاح'));
}

// ---------- الطلبات ----------
async function orders() {
  const qs = new URLSearchParams(Object.entries(filt).filter(([, v]) => v)).toString();
  const [list, us] = await Promise.all([api('/api/admin/orders?' + qs), api('/api/admin/users?role=driver')]);
  DRIVERS = us;
  V.innerHTML = `<div class="stack"><form class="toolbar" id="ff">
    <label class="f">الحالة<select class="i" id="fs"><option value="">الكل</option>${STATUS_OPTS().map(([k, v]) => `<option value="${k}" ${filt.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="f">الدفع<select class="i" id="fp"><option value="">الكل</option>${Object.entries(PSTAT_AR).map(([k, v]) => `<option value="${k}" ${filt.pay === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="f">اليوم<input class="i" type="date" id="fd" value="${filt.day}"></label>
    <label class="f">بحث (رقم الطلب أو الهاتف)<input class="i" id="fq" value="${esc(filt.q)}"></label>
    <button class="btn">عرض</button><button class="btn line" type="button" id="fr">مسح</button></form>
    <p class="muted" style="margin:0">${list.length} طلب${list.length === 300 ? ' (أحدث 300)' : ''}</p>
    <div class="tw"><table>${orderHead}<tbody>${list.map(orderRow).join('') || '<tr><td colspan="10" class="muted">لا نتائج</td></tr>'}</tbody></table></div></div>`;
  $('#ff').onsubmit = e => { e.preventDefault(); filt = { status: $('#fs').value, pay: $('#fp').value, day: $('#fd').value, q: $('#fq').value.trim() }; orders(); };
  $('#fr').onclick = () => { filt = { status: '', pay: '', day: '', q: '' }; orders(); };
  wireOrderActions();
}

// ---------- المحلات ----------
async function stores() {
  const list = await api('/api/admin/stores');
  V.innerHTML = `<div class="stack"><div class="between"><h2 style="font-size:22px">المحلات (${list.length})</h2><button class="btn" id="newS">إضافة محل</button></div>
    <div class="tw"><table><thead><tr><th>المحل</th><th>القسم</th><th>الحالة</th><th>العمولة</th><th>التقييم</th><th>الهاتف</th><th></th></tr></thead><tbody>
    ${list.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${CFG.cats[s.cat]}</td><td>${s.active ? (s.open ? '<span class="badge ok">مفتوح</span>' : '<span class="badge">مغلق</span>') : '<span class="badge bad">موقوف</span>'}</td>
      <td>${s.commission ?? CFG.commission_pct + ' (افتراضي)'}%</td><td>${s.rating_cnt ? (s.rating_sum / s.rating_cnt).toFixed(1) + ' ★ (' + s.rating_cnt + ')' : '—'}</td><td dir="ltr">${esc(s.phone)}</td>
      <td><div class="row" style="flex-wrap:nowrap"><button class="btn line" data-edit="${s.id}">تعديل</button><button class="btn ghost" data-items="${s.id}">الأصناف</button></div></td></tr>`).join('')}
    </tbody></table></div></div>`;
  $('#newS').onclick = () => storeForm(null);
  $$('[data-edit]').forEach(b => b.onclick = () => storeForm(list.find(s => s.id == b.dataset.edit)));
  $$('[data-items]').forEach(b => b.onclick = () => itemsEditor(list.find(s => s.id == b.dataset.items)));
}
function storeForm(s) {
  const x = s || { name: '', cat: 'r', lat: CFG.center[0], lng: CFG.center[1], phone: '', descr: '', open: 1, active: 1, commission: null, prep_min: 15 };
  DLG.innerHTML = `<form method="dialog" id="sf"><h2 style="font-size:20px">${s ? 'تعديل ' + esc(s.name) : 'محل جديد'}</h2>
    <label class="f">الاسم<input class="i" name="name" value="${esc(x.name)}" required></label>
    <div class="grid2"><label class="f">القسم<select class="i" name="cat">${Object.entries(CFG.cats).map(([k, v]) => `<option value="${k}" ${x.cat === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="f">الهاتف<input class="i" name="phone" dir="ltr" value="${esc(x.phone)}"></label>
    <label class="f">عمولة خاصة % (فارغ = ${CFG.commission_pct}%)<input class="i" name="commission" inputmode="decimal" value="${x.commission ?? ''}"></label>
    <label class="f">وقت التحضير المعتاد (دقيقة)<input class="i" name="prep_min" inputmode="numeric" value="${x.prep_min}"></label></div>
    <label class="f">وصف قصير<input class="i" name="descr" value="${esc(x.descr)}"></label>
    <div class="row"><label class="switch">مفتوح <input type="checkbox" name="open" ${x.open ? 'checked' : ''}></label><label class="switch">مفعّل في التطبيق <input type="checkbox" name="active" ${x.active ? 'checked' : ''}></label></div>
    <div><b>الموقع</b> <span class="muted">— اضغط على الخريطة أو اسحب الدبوس</span><div id="smap" class="map" style="height:240px;margin-top:6px"></div></div>
    <p class="err" id="serr" hidden></p>
    <div class="row"><button class="btn" value="save">حفظ</button><button class="btn line" value="cancel" formnovalidate>إغلاق</button></div></form>`;
  DLG.showModal();
  const m = makeMap($('#smap'), [x.lat, x.lng], 17);
  let ll = { lat: x.lat, lng: x.lng };
  const mk = L.marker([x.lat, x.lng], { draggable: true, icon: pinIcon(x.cat) }).addTo(m);
  mk.on('dragend', e => ll = e.target.getLatLng());
  m.on('click', e => { ll = e.latlng; mk.setLatLng(ll); });
  setTimeout(() => m.invalidateSize(), 50);
  $('#sf').onsubmit = async e => {
    if (e.submitter?.value !== 'save') { m.remove(); return; }
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { name: f.get('name'), cat: f.get('cat'), phone: f.get('phone'), descr: f.get('descr'), commission: f.get('commission'), prep_min: f.get('prep_min'),
      open: !!f.get('open'), active: !!f.get('active'), lat: +ll.lat.toFixed(7), lng: +ll.lng.toFixed(7) };
    try { await api(s ? '/api/admin/stores/' + s.id : '/api/admin/stores', { method: s ? 'PUT' : 'POST', body }); m.remove(); DLG.close(); toast('حُفظ المحل'); stores(); }
    catch (er) { const p = $('#serr'); p.textContent = er.message; p.hidden = false; }
  };
}
async function itemsEditor(s) {
  const list = await api(`/api/admin/stores/${s.id}/items`);
  const row = i => `<tr data-row="${i.id || 'new'}"><td><input class="i" name="section" value="${esc(i.section || '')}" style="min-width:110px"></td><td><input class="i" name="name" value="${esc(i.name || '')}" style="min-width:170px"></td>
    <td><input class="i" name="price" inputmode="decimal" dir="ltr" value="${i.price ?? ''}" style="width:90px"></td><td><input type="checkbox" name="available" ${i.available !== 0 ? 'checked' : ''} aria-label="متوفر"></td>
    <td><div class="row" style="flex-wrap:nowrap"><button type="button" class="btn" data-save>${i.id ? 'حفظ' : 'إضافة'}</button>${i.id ? '<button type="button" class="btn bad" data-del>حذف</button>' : ''}</div></td></tr>`;
  DLG.innerHTML = `<form method="dialog" style="max-width:100%"><h2 style="font-size:20px">أصناف ${esc(s.name)}</h2>
    <p class="muted" style="margin:0">عدّل ثم اضغط «حفظ» في السطر. السطر الأخير لإضافة صنف جديد.</p>
    <div class="tw"><table><thead><tr><th>القسم</th><th>الصنف</th><th>السعر</th><th>متوفر</th><th></th></tr></thead><tbody id="ib">${list.map(row).join('')}${row({})}</tbody></table></div>
    <button class="btn line">إغلاق</button></form>`;
  DLG.style.maxWidth = 'min(860px,96vw)';
  DLG.showModal();
  DLG.addEventListener('close', () => { DLG.style.maxWidth = ''; }, { once: true });
  $$('#ib tr').forEach(tr => {
    const get = () => ({ section: $('[name=section]', tr).value, name: $('[name=name]', tr).value, price: $('[name=price]', tr).value, available: $('[name=available]', tr).checked });
    $('[data-save]', tr).onclick = async () => {
      const id = tr.dataset.row;
      try { await api(id === 'new' ? `/api/admin/stores/${s.id}/items` : '/api/admin/items/' + id, { method: id === 'new' ? 'POST' : 'PUT', body: get() }); toast('حُفظ الصنف'); DLG.close(); itemsEditor(s); } catch (e) { fail(e); }
    };
    const del = $('[data-del]', tr);
    if (del) del.onclick = async () => {
      if (!del.dataset.armed) { del.dataset.armed = 1; del.textContent = 'تأكيد'; return; }
      try { await api('/api/admin/items/' + tr.dataset.row, { method: 'DELETE' }); DLG.close(); itemsEditor(s); } catch (e) { fail(e); }
    };
  });
}

// ---------- الحسابات ----------
async function users() {
  const [list, st] = await Promise.all([api('/api/admin/users?role=' + ROLEF), api('/api/admin/stores')]);
  const R = { driver: 'السائقون', merchant: 'حسابات المحلات', customer: 'الزبائن', admin: 'المدراء' };
  V.innerHTML = `<div class="stack"><div class="between"><div class="chips">${Object.entries(R).map(([k, v]) => `<button class="chip" data-r="${k}" aria-pressed="${ROLEF === k}">${v}</button>`).join('')}</div>
    ${ROLEF !== 'customer' ? '<button class="btn" id="newU">حساب جديد</button>' : ''}</div>
    <div class="tw"><table><thead><tr><th>الاسم</th><th>الهاتف</th>${ROLEF === 'merchant' ? '<th>المحل</th>' : ''}${ROLEF === 'driver' ? '<th>الحالة</th><th>التقييم</th>' : ''}${ROLEF === 'customer' ? '<th>الطلبات</th>' : ''}<th>الحساب</th><th>كلمة سر جديدة</th></tr></thead><tbody>
    ${list.map(u => `<tr><td><b>${esc(u.name)}</b></td><td dir="ltr">${esc(u.phone)}</td>${ROLEF === 'merchant' ? `<td>${esc(u.store_name || '')}</td>` : ''}
      ${ROLEF === 'driver' ? `<td>${u.online ? '<span class="badge ok">متاح</span>' : '<span class="badge">غير متاح</span>'}</td><td>${u.rating_cnt ? (u.rating_sum / u.rating_cnt).toFixed(1) + ' ★' : '—'}</td>` : ''}
      ${ROLEF === 'customer' ? `<td>${u.orders_cnt}</td>` : ''}
      <td><label class="switch">${u.active ? 'فعّال' : 'موقوف'}<input type="checkbox" data-act="${u.id}" ${u.active ? 'checked' : ''}></label></td>
      <td><div class="row" style="flex-wrap:nowrap"><input class="i" style="width:120px" type="password" id="np${u.id}" autocomplete="new-password" aria-label="كلمة سر جديدة"><button class="btn line" data-pw="${u.id}">تغيير</button></div></td></tr>`).join('') || '<tr><td colspan="6" class="muted">لا حسابات</td></tr>'}
    </tbody></table></div></div>`;
  $$('[data-r]').forEach(b => b.onclick = () => { ROLEF = b.dataset.r; users(); });
  $$('[data-act]').forEach(c => c.onchange = async () => { await post('/api/admin/users/' + c.dataset.act, { active: c.checked }, c.checked ? 'فُعّل الحساب' : 'أُوقف الحساب', 'PUT').catch(() => {}); users(); });
  $$('[data-pw]').forEach(b => b.onclick = async () => { const v = $('#np' + b.dataset.pw).value; if (v.length < 4) return toast('اكتب كلمة سر من 4 أحرف على الأقل', true); await post('/api/admin/users/' + b.dataset.pw, { password: v }, 'تغيّرت كلمة السر', 'PUT').catch(() => {}); $('#np' + b.dataset.pw).value = ''; });
  $('#newU')?.addEventListener('click', () => {
    DLG.innerHTML = `<form method="dialog" id="uf"><h2 style="font-size:20px">حساب جديد — ${R[ROLEF]}</h2>
      <label class="f">الاسم<input class="i" name="name" required></label><label class="f">رقم الهاتف (للدخول)<input class="i" name="phone" dir="ltr" required></label>
      <label class="f">كلمة السر<input class="i" name="password" type="text" required></label>
      ${ROLEF === 'merchant' ? `<label class="f">المحل<select class="i" name="store_id">${st.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>` : ''}
      <p class="err" id="uerr" hidden></p><div class="row"><button class="btn" value="save">إنشاء</button><button class="btn line" value="x" formnovalidate>إغلاق</button></div></form>`;
    DLG.showModal();
    $('#uf').onsubmit = async e => {
      if (e.submitter?.value !== 'save') return;
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      try { await api('/api/admin/users', { method: 'POST', body: { ...f, role: ROLEF } }); DLG.close(); toast('أُنشئ الحساب، أعطِ صاحبه الرقم وكلمة السر'); users(); }
      catch (er) { const p = $('#uerr'); p.textContent = er.message; p.hidden = false; }
    };
  });
}

// ---------- الكشوفات ----------
let sday = today(), sfrom = today().slice(0, 8) + '01', sto = today();
async function statements() {
  const [drv, sts] = await Promise.all([api('/api/admin/statement/drivers?day=' + sday), api(`/api/admin/statement/stores?from=${sfrom}&to=${sto}`)]);
  const tot = sts.reduce((t, s) => ({ goods: t.goods + s.goods, commission: t.commission + s.commission, payable: t.payable + s.payable }), { goods: 0, commission: 0, payable: 0 });
  V.innerHTML = `<div class="stack">
    <div class="between"><h2 style="font-size:22px">كشف السائقين اليومي</h2><label class="f">اليوم<input class="i" type="date" id="sd" value="${sday}"></label></div>
    <p class="muted" style="margin:0">السائق يجمع الكاش من طلبات الدفع النقدي. الصافي = الكاش الذي معه − أجرته − إكرامياته الإلكترونية. موجب: يسلّمه لك. سالب: تدفعه له.</p>
    <div class="tw"><table><thead><tr><th>السائق</th><th>توصيلات</th><th>أجرته</th><th>إكراميات إلكترونية</th><th>إكراميات نقدية</th><th>كاش معه</th><th>الصافي</th><th></th></tr></thead><tbody>
    ${drv.map(d => `<tr><td><b>${esc(d.name)}</b></td><td>${d.count}</td><td>${JD(d.fees)}</td><td>${JD(d.tips_online)}</td><td>${JD(d.tips_cash)}</td><td>${JD(d.cash)}</td>
      <td><b>${d.net >= 0 ? 'يسلّمك ' + JD(d.net) : 'تدفع له ' + JD(-d.net)}</b></td><td>${d.settled ? '<span class="badge ok">تمت التسوية</span>' : d.count ? `<button class="btn line" data-settle="${d.id}">تمت التسوية</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="between" style="margin-top:12px"><h2 style="font-size:22px">كشف المحلات</h2><div class="row"><label class="f">من<input class="i" type="date" id="sf" value="${sfrom}"></label><label class="f">إلى<input class="i" type="date" id="st" value="${sto}"></label></div></div>
    <div class="kpis"><div class="kpi"><div class="muted">قيمة الأصناف</div><div class="v">${JD(tot.goods)}</div></div><div class="kpi main"><div class="muted">عمولاتك</div><div class="v">${JD(tot.commission)}</div></div><div class="kpi"><div class="muted">مستحق للمحلات</div><div class="v">${JD(tot.payable)}</div></div></div>
    <div class="tw"><table><thead><tr><th>المحل</th><th>طلبات مكتملة</th><th>قيمة الأصناف</th><th>العمولة</th><th>المستحق للمحل</th></tr></thead><tbody>
    ${sts.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${s.cnt}</td><td>${JD(s.goods)}</td><td>${JD(s.commission)}</td><td><b>${JD(s.payable)}</b></td></tr>`).join('')}</tbody></table></div></div>`;
  $('#sd').onchange = e => { sday = e.target.value || today(); statements(); };
  $('#sf').onchange = e => { sfrom = e.target.value; statements(); };
  $('#st').onchange = e => { sto = e.target.value; statements(); };
  $$('[data-settle]').forEach(b => b.onclick = async () => { await post('/api/admin/statement/drivers/settle', { driver_id: +b.dataset.settle, day: sday }, 'سُجّلت التسوية').catch(() => {}); statements(); });
}

// ---------- الشكاوى ----------
async function complaints() {
  const list = await api('/api/admin/complaints');
  V.innerHTML = `<div class="stack"><h2 style="font-size:22px">الشكاوى والرسائل</h2>${list.map(c => `<div class="card ${c.resolved ? '' : 'ord new'}">
    <div class="between"><b>${esc(c.name)} <span class="muted" dir="ltr">${esc(c.phone)}</span></b><span class="muted">${dmy(c.created)}${c.order_id ? ' · طلب #' + c.order_id : ''}</span></div>
    <p style="white-space:pre-wrap">${esc(c.text)}</p>${c.resolved ? '<span class="badge ok">تمت المعالجة</span>' : `<button class="btn line" data-res="${c.id}">تمت المعالجة</button>`}</div>`).join('') || '<p class="muted">لا شكاوى.</p>'}</div>`;
  $$('[data-res]').forEach(b => b.onclick = async () => { await post(`/api/admin/complaints/${b.dataset.res}/resolve`, {}, 'تم').catch(() => {}); complaints(); });
}

// ---------- الإعدادات ----------
async function settings() {
  const s = await api('/api/admin/settings');
  const z = JSON.parse(s.zones);
  const zr = (x, i) => `<tr><td><input class="i" name="zn" value="${esc(x.name || 'منطقة ' + (i + 1))}" style="min-width:100px"></td><td><input class="i" name="zm" inputmode="numeric" dir="ltr" value="${x.max ?? ''}" style="width:90px"></td>
    <td><input class="i" name="zf" inputmode="decimal" dir="ltr" value="${x.fee ?? ''}" style="width:90px"></td><td><input class="i" name="zd" inputmode="decimal" dir="ltr" value="${x.driver ?? ''}" style="width:90px"></td><td class="muted">${x.fee != null ? JD(x.fee - x.driver) : ''}</td></tr>`;
  V.innerHTML = `<form class="stack" id="setf" style="max-width:820px">
    <div class="card stack"><h2 style="font-size:20px">العمولة ورسوم التوصيل</h2>
      <div class="grid2"><label class="f">عمولتك من قيمة الأصناف %<input class="i" name="commission_pct" inputmode="decimal" value="${esc(s.commission_pct)}"></label>
      <label class="f">أقل قيمة للطلب (دينار)<input class="i" name="min_order" inputmode="decimal" value="${esc(s.min_order)}"></label>
      <label class="f">أقصى مسافة توصيل (متر)<input class="i" name="max_distance" inputmode="numeric" value="${esc(s.max_distance)}"></label></div>
      <p class="muted" style="margin:0">المناطق حسب المسافة بين المحل وبيت الزبون. أجرة السائق جزء من رسوم التوصيل، والباقي لك.</p>
      <div class="tw"><table><thead><tr><th>الاسم</th><th>حتى (متر)</th><th>يدفع الزبون</th><th>للسائق</th><th>لك</th></tr></thead><tbody id="zb">${z.map(zr).join('')}${zr({}, z.length)}</tbody></table></div>
      <p class="muted" style="margin:0">لإضافة منطقة املأ السطر الأخير. لحذف منطقة امسح رقم «حتى».</p></div>
    <div class="card stack"><h2 style="font-size:20px">الدفع</h2>
      <div class="row"><label class="switch">بطاقة (بوابة الدفع)<input type="checkbox" name="pay_card" ${s.pay_card === '1' ? 'checked' : ''}></label>
      <label class="switch">كليك<input type="checkbox" name="pay_cliq" ${s.pay_cliq === '1' ? 'checked' : ''}></label>
      <label class="switch">كاش عند الاستلام<input type="checkbox" name="pay_cash" ${s.pay_cash === '1' ? 'checked' : ''}></label></div>
      <label class="f">الاسم المستعار لكليك (CliQ Alias)<input class="i" name="cliq_alias" dir="ltr" value="${esc(s.cliq_alias)}"></label></div>
    <div class="card stack"><h2 style="font-size:20px">التشغيل</h2>
      <div class="grid2"><label class="f">توزيع الطلبات على السائقين<select class="i" name="dispatch"><option value="offer" ${s.dispatch === 'offer' ? 'selected' : ''}>عرض على كل السائقين المتاحين، أول من يقبل</option><option value="manual" ${s.dispatch === 'manual' ? 'selected' : ''}>أنا أوزّع يدويًا</option></select></label>
      <label class="f">تنبيه إن لم يقبل المحل خلال (دقائق)<input class="i" name="accept_timeout_min" inputmode="numeric" value="${esc(s.accept_timeout_min)}"></label>
      <label class="f">حذف صور الوصفات بعد (أيام)<input class="i" name="rx_keep_days" inputmode="numeric" value="${esc(s.rx_keep_days)}"></label>
      <label class="f">هاتف الدعم للزبائن<input class="i" name="support_phone" dir="ltr" value="${esc(s.support_phone)}"></label></div></div>
    <div class="card stack"><h2 style="font-size:20px">البلدة</h2>
      <div class="grid2"><label class="f">اسم التطبيق<input class="i" name="app_name" value="${esc(s.app_name)}"></label><label class="f">البلدة<input class="i" name="town" value="${esc(s.town)}"></label>
      <label class="f">مركز الخريطة — خط العرض<input class="i" name="center_lat" dir="ltr" value="${esc(s.center_lat)}"></label><label class="f">مركز الخريطة — خط الطول<input class="i" name="center_lng" dir="ltr" value="${esc(s.center_lng)}"></label></div></div>
    <p class="err" id="seterr" hidden></p><button class="btn big">حفظ الإعدادات</button></form>`;
  $('#setf').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const zones = $$('#zb tr').map(tr => ({ name: $('[name=zn]', tr).value, max: +$('[name=zm]', tr).value, fee: +$('[name=zf]', tr).value, driver: +$('[name=zd]', tr).value })).filter(x => x.max > 0);
    const body = Object.fromEntries([...f.entries()].filter(([k]) => !['zn', 'zm', 'zf', 'zd'].includes(k)));
    for (const k of ['pay_card', 'pay_cliq', 'pay_cash']) body[k] = f.get(k) ? '1' : '0';
    body.zones = JSON.stringify(zones);
    try { await api('/api/admin/settings', { method: 'PUT', body }); CFG = await api('/api/config'); toast('حُفظت الإعدادات'); settings(); }
    catch (er) { const p = $('#seterr'); p.textContent = er.message; p.hidden = false; }
  };
}

// ---------- التشغيل ----------
function run() {
  $('#tabs').hidden = false; $('#out').hidden = false;
  $('#out').onclick = () => logout();
  $('#tabs').innerHTML = TABS.map(([k, v]) => `<button role="tab" data-t="${k}" aria-selected="${k === tab}">${v}</button>`).join('');
  $$('#tabs button').forEach(b => b.onclick = () => setTab(b.dataset.t));
  connect({
    order: () => { if (['home', 'orders'].includes(tab)) refresh(); },
    alert: m => { toast(m.text, true); Ring.beep(); if (tab === 'home') refresh(); },
    complaint: () => { toast('وصلت شكوى جديدة'); if (tab === 'home' || tab === 'complaints') refresh(); },
    drivers: () => { if (tab === 'home') refresh(); },
    loc: m => { if (MAP && DRV[m.driver]) DRV[m.driver].setLatLng([m.lat, m.lng]); }
  });
  document.addEventListener('click', () => Ring.unlock(), { once: true });
  setInterval(() => { if (tab === 'home') refresh(); }, 60000);
  show();
}
function onLoggedOut() { location.reload(); }
(async () => {
  $('#brand').innerHTML = LOGO + '<b>عالباب · الإدارة</b>';
  await boot();
  $('#foot').innerHTML = footer();
  if (!ME) loginView(V, { title: 'لوحة الإدارة', sub: 'للمالك فقط', onDone: () => run() });
  else run();
})();
