// عالباب — تطبيق السائق
const V = $('#view');
let ST = null, SOCK = null, MAP = null, watch = null, lastSent = 0, myPos = null, seenOffers = new Set();

const nav = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;

async function load() {
  ST = await api('/api/driver/state');
  ME.online = ST.user.online;
  $('#tbx').innerHTML = `<label class="switch" style="color:#fff">${ME.online ? 'متاح' : 'غير متاح'} <input type="checkbox" id="onSw" ${ME.online ? 'checked' : ''}></label>`;
  $('#onSw').onchange = async e => {
    Ring.unlock();
    try { await api('/api/driver/online', { method: 'POST', body: { online: e.target.checked } }); toast(e.target.checked ? 'أنت متاح لاستلام الطلبات' : 'لن تصلك طلبات جديدة'); load(); } catch (er) { fail(er); }
  };
  const fresh = ST.offers.filter(o => !seenOffers.has(o.id));
  if (fresh.length) Ring.start(); else if (!ST.offers.length) Ring.stop();
  gps();
  draw();
}
function draw() {
  const t = ST.today;
  // لا نمسح الكود الذي يكتبه السائق عند التحديث اللحظي
  const typed = Object.fromEntries($$('.codein').map(i => [i.id, i.value]));
  const focused = document.activeElement?.id;
  if (MAP) { MAP.remove(); MAP = null; }
  V.innerHTML = `<div class="stack" style="max-width:720px;margin:0 auto">
    <div class="kpis"><div class="kpi main"><div class="muted">ربحك اليوم</div><div class="v">${JD(t.earned)}</div><div class="small" style="color:#D9EEE4">${t.count} توصيلة${ST.rating ? ' · تقييمك ★ ' + ST.rating : ''}</div></div>
      <div class="kpi"><div class="muted">كاش معك من الزبائن</div><div class="v">${JD(t.cash)}</div></div>
      <div class="kpi"><div class="muted">${t.net >= 0 ? 'تسلّمه للإدارة آخر اليوم' : 'لك عند الإدارة'}</div><div class="v">${JD(Math.abs(t.net))}</div><div class="small muted">${t.settled ? 'تمت التسوية' : 'بعد خصم أجرتك وإكرامياتك الإلكترونية'}</div></div></div>
    ${!ME.online ? '<div class="card"><b>أنت غير متاح.</b><p class="muted" style="margin:4px 0 0">فعّل «متاح» من الأعلى لتصلك عروض التوصيل، ويبدأ إرسال موقعك أثناء التوصيل فقط.</p></div>' : ''}
    ${ST.mine.length ? '<h2 style="font-size:20px">توصيلاتك الحالية</h2>' + ST.mine.map(mineBox).join('') : ''}
    ${ST.mine.length ? '<div id="dmap" class="map"></div>' : ''}
    ${ME.online ? `<h2 style="font-size:20px">عروض التوصيل ${ST.dispatch === 'manual' ? '<span class="muted">(التوزيع من الإدارة)</span>' : ''}</h2>
      ${ST.offers.map(offerBox).join('') || `<p class="muted">${ST.dispatch === 'manual' ? 'ستصلك الطلبات التي تعيّنها لك الإدارة هنا.' : 'لا عروض الآن. ستسمع تنبيهًا عند وصول طلب.'}</p>`}` : ''}
    <button class="btn line" id="out" style="justify-self:start">تسجيل الخروج</button>
  </div>`;
  for (const [id, v] of Object.entries(typed)) { const i = document.getElementById(id); if (i) i.value = v; }
  if (focused?.startsWith('code')) document.getElementById(focused)?.focus();
  $$('[data-take]').forEach(b => b.onclick = () => act(`/api/driver/orders/${b.dataset.take}/accept`, 'الطلب لك، توجّه إلى المحل'));
  $$('[data-pick]').forEach(b => b.onclick = () => act(`/api/driver/orders/${b.dataset.pick}/picked`, 'استلمت الطلب، توجّه إلى الزبون'));
  $$('form[data-done]').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const id = f.dataset.done, inp = $('#code' + id);
    if (!/^\d{4}$/.test(inp.value.trim())) return toast('اكتب الكود المكوّن من 4 أرقام', true);
    try { await api(`/api/driver/orders/${id}/delivered`, { method: 'POST', body: { code: inp.value.trim() } }); toast('أحسنت! تم التسليم'); load(); }
    catch (er) { fail(er); inp.select(); }
  });
  $$('[data-fail]').forEach(b => b.onclick = () => {
    if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'اضغط للتأكيد'; return setTimeout(() => { delete b.dataset.armed; b.textContent = 'تعذّر التسليم'; }, 4000); }
    act(`/api/driver/orders/${b.dataset.fail}/fail`, 'أُبلغت الإدارة');
  });
  $('#out').onclick = () => { api('/api/driver/online', { method: 'POST', body: { online: false } }).finally(() => logout()); };
  if (ST.mine.length) {
    const o = ST.mine[0];
    MAP = makeMap($('#dmap'), [o.store.lat, o.store.lng], 15);
    const pts = [];
    for (const x of ST.mine) {
      L.marker([x.store.lat, x.store.lng], { icon: pinIcon(x.store.cat) }).addTo(MAP).bindTooltip(esc(x.store.name), { permanent: true, direction: 'top', offset: [0, -14] });
      L.marker([x.lat, x.lng], { icon: homeIcon() }).addTo(MAP).bindTooltip('الزبون #' + x.id, { permanent: true, direction: 'top', offset: [0, -14] });
      pts.push([x.store.lat, x.store.lng], [x.lat, x.lng]);
    }
    if (myPos) { L.marker(myPos, { icon: drvIcon() }).addTo(MAP); pts.push(myPos); }
    MAP.fitBounds(pts, { padding: [40, 40], maxZoom: 17 });
  }
}
function offerBox(o) {
  const km = ((myPos ? dist(myPos, [o.store.lat, o.store.lng]) : 0) + o.distance) / 1000;
  return `<div class="ord new ${seenOffers.has(o.id) ? '' : 'ring'}"><div class="between"><b style="font-size:18px">عرض توصيل #${o.id}</b><span class="big-num" style="font-size:22px">${JD(o.driver_fee)}</span></div>
    <p style="margin:6px 0">من <b>${esc(o.store.name)}</b> إلى الزبون (${esc(o.zone)}) · حوالي ${km.toFixed(1)} كم</p>
    <p class="muted" style="margin:0 0 8px">${o.status === 'ready' ? 'الطلب جاهز الآن' : 'قيد التحضير، جاهز خلال ~' + o.prep_min + ' دقيقة'} · ${o.pay_method === 'cash' ? 'تحصّل كاش ' + JD(o.total) : 'مدفوع إلكترونيًا'}</p>
    <button class="btn big" data-take="${o.id}">قبول التوصيل</button></div>`;
}
function mineBox(o) {
  const atStore = ['accepted', 'ready'].includes(o.status);
  return `<div class="ord"><div class="between"><b style="font-size:18px">#${o.id} · ${esc(o.store.name)}</b><span class="badge ${o.status === 'ready' ? 'ok' : 'warn'}">${atStore ? (o.status === 'ready' ? 'جاهز للاستلام' : 'قيد التحضير') : 'في الطريق للزبون'}</span></div>
    <ul>${o.items.map(x => `<li>${x.qty} × ${esc(x.name)}</li>`).join('')}${o.has_rx ? '<li>وصفة طبية (مغلّفة من الصيدلية)</li>' : ''}</ul>
    ${o.pay_method === 'cash' ? `<p class="badge warn">حصّل من الزبون: ${JD(o.total)}</p>` : '<p class="badge">مدفوع — لا تحصّل شيئًا</p>'}
    <p style="margin:6px 0">الزبون: ${esc(o.customer.name || '')} · <a href="tel:${esc(o.customer.phone)}" dir="ltr">${esc(o.customer.phone)}</a>${o.note ? `<br><span class="muted">${esc(o.note)}</span>` : ''}</p>
    <div class="row">
    ${atStore ? `<a class="btn ghost" href="${nav(o.store.lat, o.store.lng)}" target="_blank" rel="noopener">توجيه إلى المحل</a>${o.store.phone ? `<a class="btn line" href="tel:${esc(o.store.phone)}">اتصل بالمحل</a>` : ''}<button class="btn" data-pick="${o.id}">استلمت الطلب</button>`
      : `<a class="btn ghost" href="${nav(o.lat, o.lng)}" target="_blank" rel="noopener">توجيه إلى الزبون</a><button class="btn bad" data-fail="${o.id}">تعذّر التسليم</button>`}
    </div>
    ${atStore ? '' : `<form class="stack" data-done="${o.id}" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
      <label class="f">كود الاستلام من الزبون<span class="muted" style="font-weight:400">اطلب من الزبون الكود المكوّن من 4 أرقام بعد أن يستلم الطلب</span>
      <input class="i codein" id="code${o.id}" inputmode="numeric" maxlength="4" autocomplete="off" dir="ltr" placeholder="••••" required></label>
      <button class="btn big">تأكيد التسليم</button></form>`}
    </div>`;
}
function dist(a, b) {
  const R = 6371000, t = Math.PI / 180, dA = (b[0] - a[0]) * t, dO = (b[1] - a[1]) * t;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a[0] * t) * Math.cos(b[0] * t) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
async function act(url, ok) {
  try { await api(url, { method: 'POST' }); toast(ok); ST.offers.forEach(o => seenOffers.add(o.id)); Ring.stop(); load(); } catch (e) { fail(e); load(); }
}
// إرسال الموقع: فقط وأنت متاح، كل 10 ثوانٍ على الأكثر
function gps() {
  const want = ME.online && navigator.geolocation;
  if (want && watch == null) {
    watch = navigator.geolocation.watchPosition(p => {
      myPos = [p.coords.latitude, p.coords.longitude];
      if (Date.now() - lastSent > 10000 && SOCK) { SOCK.emit('loc', { lat: myPos[0], lng: myPos[1] }); lastSent = Date.now(); }
    }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
  } else if (!want && watch != null) { navigator.geolocation.clearWatch(watch); watch = null; }
}
function run() {
  SOCK = connect({
    order: () => load().catch(() => {}),
    tip: m => toast(`وصلتك إكرامية ${JD(m.tip)} على الطلب #${m.id}`),
    connect: () => load().catch(() => {})
  });
  setInterval(() => load().catch(() => {}), 30000);
  document.addEventListener('pointerdown', () => Ring.unlock(), { once: true });
  load().catch(fail);
}
function onLoggedOut() { location.reload(); }
(async () => {
  $('#brand').innerHTML = LOGO + '<b>عالباب · السائق</b>';
  await boot();
  $('#foot').innerHTML = footer();
  if (!ME) loginView(V, { title: 'تطبيق السائق', sub: 'دخول بالحساب الذي أعطته لك الإدارة', onDone: () => run() });
  else run();
})();
