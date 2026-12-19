// عالباب — شاشة المحل (عند الكاشير)
const V = $('#view');
let ST = null, tab = 'orders', started = false, SOCK = null;

function orderBox(o) {
  const items = o.items.map(x => `<li>${x.qty} × ${esc(x.name)}${x.note ? ` — <i>${esc(x.note)}</i>` : ''}</li>`).join('');
  const head = `<div class="between"><b style="font-size:18px">طلب #${o.id}</b><span class="muted">${hhmm(o.created)}</span></div>
    <ul>${items || '<li class="muted">لا أصناف — وصفة فقط</li>'}</ul>
    ${o.rx_url ? `<p style="margin:4px 0"><a class="btn ghost" href="${o.rx_url}?t=${encodeURIComponent(TOKEN)}" target="_blank" rel="noopener">عرض صورة الوصفة</a></p>` : ''}
    ${o.note ? `<p class="muted" style="margin:4px 0">ملاحظة الزبون: ${esc(o.note)}</p>` : ''}
    <p class="muted" style="margin:4px 0">${esc(o.customer.name || '')} · <span dir="ltr">${esc(o.customer.phone || '')}</span> · ${PAY_AR[o.pay_method]} (${esc(PSTAT_AR[o.pay_status] || '')})</p>
    <p style="margin:4px 0"><b>قيمة الأصناف: ${JD(o.subtotal + o.rx_price)}</b></p>`;
  if (o.status === 'placed') return `<div class="ord new ring">${head}
    <div class="row"><label class="f" style="flex:1">وقت التحضير<select class="i" id="prep${o.id}">${[10, 15, 20, 30, 45].map(m => `<option value="${m}" ${m === (ST.store.prep_min || 15) ? 'selected' : ''}>${m} دقيقة</option>`).join('')}</select></label></div>
    <div class="row"><button class="btn big" style="flex:2" data-acc="${o.id}">قبول الطلب</button><button class="btn bad" data-rej="${o.id}">رفض</button></div></div>`;
  if (o.status === 'awaiting_quote') return `<div class="ord new ring">${head}
    <p class="badge warn">وصفة طبية — راجعها واكتب سعرها</p>
    <label class="f">سعر الوصفة (دينار)<input class="i" id="qp${o.id}" inputmode="decimal" dir="ltr"></label>
    <label class="f">ملاحظة للزبون (اختياري)<input class="i" id="qn${o.id}" placeholder="مثلًا: البديل المتوفر من شركة أخرى"></label>
    <div class="row"><button class="btn" style="flex:2" data-quote="${o.id}">إرسال السعر للزبون</button><button class="btn bad" data-rej="${o.id}">لا يمكن صرفها</button></div></div>`;
  if (o.status === 'quoted') return `<div class="ord">${head}<p class="badge">بانتظار موافقة الزبون على ${JD(o.rx_price)}</p></div>`;
  const drv = o.driver ? `السائق: <b>${esc(o.driver.name)}</b> · <span dir="ltr">${esc(o.driver.phone)}</span>` : 'بانتظار سائق';
  if (o.status === 'accepted') return `<div class="ord">${head}<p style="margin:4px 0">${drv}</p><button class="btn big" data-ready="${o.id}">الطلب جاهز للاستلام</button></div>`;
  return `<div class="ord">${head}<p class="badge ok">جاهز — ${drv}</p></div>`;
}

async function load() {
  ST = await api('/api/merchant/state');
  $('#tbx').innerHTML = `<label class="switch" style="color:#fff">المحل مفتوح <input type="checkbox" id="openSw" ${ST.store.open ? 'checked' : ''}></label>`;
  $('#openSw').onchange = async e => { try { await api('/api/merchant/open', { method: 'POST', body: { open: e.target.checked } }); toast(e.target.checked ? 'المحل يظهر مفتوحًا للزبائن' : 'المحل يظهر مغلقًا'); } catch (er) { fail(er); } };
  const ringing = ST.active.some(o => ['placed', 'awaiting_quote'].includes(o.status));
  if (ringing && started) Ring.start(); else Ring.stop();
  document.title = (ringing ? '🔔 طلب جديد — ' : '') + 'عالباب — ' + ST.store.name;
  draw();
}
function draw() {
  const s = ST.summary;
  V.innerHTML = `<div class="stack">
    <div class="between"><h1 style="font-size:24px">${esc(ST.store.name)}</h1>
      <div class="row"><button class="btn ${tab === 'orders' ? '' : 'line'}" data-tab="orders">الطلبات</button><button class="btn ${tab === 'items' ? '' : 'line'}" data-tab="items">الأصناف</button></div></div>
    ${tab === 'orders' ? `
    <div class="kpis"><div class="kpi main"><div class="muted">صافي اليوم للمحل</div><div class="v">${JD(s.net)}</div></div>
      <div class="kpi"><div class="muted">طلبات مكتملة اليوم</div><div class="v">${s.count}</div></div>
      <div class="kpi"><div class="muted">قيمة الأصناف</div><div class="v">${JD(s.goods)}</div><div class="small muted">عمولة التطبيق ${JD(s.commission)}</div></div></div>
    <h2 style="font-size:20px">الطلبات الحالية</h2>
    <div class="list two">${ST.active.map(orderBox).join('') || '<p class="muted">لا توجد طلبات الآن. ستسمع رنينًا عند وصول طلب جديد.</p>'}</div>
    <h2 style="font-size:20px">طلبات اليوم المنتهية</h2>
    <div class="tw"><table><thead><tr><th>#</th><th>الوقت</th><th>الحالة</th><th>قيمة الأصناف</th><th>الدفع</th></tr></thead><tbody>
    ${ST.today.map(o => `<tr><td>${o.id}</td><td>${hhmm(o.created)}</td><td>${esc(o.status_ar)}</td><td>${JD(o.subtotal + o.rx_price)}</td><td>${PAY_AR[o.pay_method]}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">لا شيء بعد</td></tr>'}
    </tbody></table></div>` : '<div id="items" class="card"><p class="muted">جارٍ التحميل…</p></div>'}
  </div>`;
  $$('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
  $$('[data-acc]').forEach(b => b.onclick = () => act(`/api/merchant/orders/${b.dataset.acc}/accept`, { prep: +$('#prep' + b.dataset.acc).value }, 'قبلت الطلب'));
  $$('[data-rej]').forEach(b => b.onclick = () => {
    if (b.dataset.armed) return act(`/api/merchant/orders/${b.dataset.rej}/reject`, { reason: 'اعتذر المحل عن الطلب' }, 'رُفض الطلب');
    b.dataset.armed = 1; b.textContent = 'اضغط للتأكيد'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'رفض'; }, 4000);
  });
  $$('[data-quote]').forEach(b => b.onclick = () => act(`/api/merchant/orders/${b.dataset.quote}/quote`, { price: $('#qp' + b.dataset.quote).value, note: $('#qn' + b.dataset.quote).value }, 'أُرسل السعر للزبون'));
  $$('[data-ready]').forEach(b => b.onclick = () => act(`/api/merchant/orders/${b.dataset.ready}/ready`, {}, 'أُبلغ السائق أن الطلب جاهز'));
  if (tab === 'items') items();
}
async function act(url, body, ok) {
  Ring.unlock();
  try { await api(url, { method: 'POST', body }); toast(ok); load(); } catch (e) { fail(e); }
}
async function items() {
  const list = await api('/api/merchant/items');
  $('#items').innerHTML = `<p class="muted" style="margin-top:0">أوقف أي صنف نفد، فيختفي من طلبات الزبائن. لتعديل الأسعار أو إضافة أصناف، تواصل مع إدارة عالباب.</p>
  ${list.map(i => `<div class="it"><div><b>${esc(i.name)}</b><span class="muted">${JD(i.price)}</span></div><label class="switch">${i.available ? 'متوفر' : 'نفد'}<input type="checkbox" data-av="${i.id}" ${i.available ? 'checked' : ''}></label></div>`).join('')}`;
  $$('[data-av]').forEach(c => c.onchange = async () => { try { await api('/api/merchant/items/' + c.dataset.av, { method: 'POST', body: { available: c.checked } }); items(); } catch (e) { fail(e); } });
}
function startScreen() {
  V.innerHTML = `<div class="narrow card stack" style="text-align:center"><h1 style="font-size:26px">مرحبًا ${esc(ME.name)}</h1>
  <p class="muted">اضغط الزر لبدء استقبال الطلبات وتفعيل صوت الرنين. اترك هذه الشاشة مفتوحة والجهاز على الشاحن.</p>
  <button class="btn big" id="go">ابدأ استقبال الطلبات</button><button class="btn line" id="out">تسجيل الخروج</button></div>`;
  $('#go').onclick = () => { Ring.unlock(); started = true; Ring.beep(); load().catch(fail); };
  $('#out').onclick = () => logout();
}
function run() {
  SOCK = connect({ order: () => started && load().catch(() => {}), connect: () => started && load().catch(() => {}) });
  setInterval(() => started && load().catch(() => {}), 30000);
  startScreen();
}
function onLoggedOut() { location.reload(); }
(async () => {
  $('#brand').innerHTML = LOGO + '<b>عالباب · المحل</b>';
  await boot();
  $('#foot').innerHTML = footer();
  if (!ME) loginView(V, { title: 'شاشة المحل', sub: 'دخول بحساب المحل الذي أعطته لك الإدارة', onDone: () => run() });
  else run();
})();
