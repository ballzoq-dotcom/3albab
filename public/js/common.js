// عالباب — أدوات مشتركة لكل الشاشات
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const JD = v => (Number(v) || 0).toFixed(3) + ' د.أ';
const ROLE = document.body.dataset.role;
const TOKKEY = 'albab_tok_' + ROLE;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
let TOKEN = store.get(TOKKEY, null);
let ME = null;
let CFG = null;

async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let r;
  try { r = await fetch(path, { method, headers, body: payload }); }
  catch { throw new Error('لا يوجد اتصال بالإنترنت'); }
  let d = null;
  try { d = await r.json(); } catch {}
  if (r.status === 401 && path !== '/api/login') { logout(true); }
  if (!r.ok) throw new Error(d?.error || 'تعذّر الاتصال بالخادم');
  return d;
}
function toast(msg, bad) {
  let box = $('#toast');
  if (!box) { box = document.createElement('div'); box.id = 'toast'; box.setAttribute('role', 'status'); document.body.append(box); }
  const d = document.createElement('div');
  d.textContent = msg; if (bad) d.className = 'bad';
  box.append(d); setTimeout(() => d.remove(), 3800);
}
const fail = e => toast(e.message || String(e), true);
function logout(silent) {
  TOKEN = null; ME = null; store.del(TOKKEY);
  if (!silent) location.reload(); else if (typeof onLoggedOut === 'function') onLoggedOut();
}
// وقت SQLite (UTC) إلى توقيت الجهاز
function t2d(s) { return s ? new Date(s.replace(' ', 'T') + 'Z') : null; }
function hhmm(s) { const d = t2d(s); return d ? d.toLocaleTimeString('ar-JO', { hour: '2-digit', minute: '2-digit' }) : ''; }
function dmy(s) { const d = t2d(s); return d ? d.toLocaleDateString('ar-JO', { day: 'numeric', month: 'short' }) + ' ' + hhmm(s) : ''; }
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

const CAT_COL = { r: '#C2410C', p: '#1D4ED8', m: '#0F766E', b: '#92400E' };
const CAT_ONE = { r: 'مطعم', p: 'صيدلية', m: 'سوبرماركت', b: 'مخبز وحلويات' };
const CAT_IC = {
  r: 'M-3 -6v5M-5 -6v3a2 2 0 0 0 4 0v-3M-3 -1v7M4 6v-12c2 1 3 3 3 6h-3',
  p: 'M0 -5.5v11M-5.5 0h11',
  m: 'M-7 -5h2.5l2 8h7.5l2-5.5h-11M-2 6.5v.1M4 6.5v.1',
  b: 'M-6.5 3a6.5 6 0 0 1 13 0v2.5h-13zM-2.5 -1.5l1 2M1.5 -1.5l1 2'
};
const catIcon = c => `<svg viewBox="-9 -9 18 18" aria-hidden="true"><path d="${CAT_IC[c]}" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const LOGO = `<svg class="logo" viewBox="0 0 120 120" aria-hidden="true"><rect width="120" height="120" rx="28" fill="#fff"/><g stroke="#F4B400" stroke-width="7" stroke-linecap="round"><line x1="12" y1="52" x2="32" y2="52"/><line x1="17" y1="66" x2="35" y2="66"/><line x1="12" y1="80" x2="32" y2="80"/></g><path d="M44 102V52a28 28 0 0 1 56 0v50z" fill="#0B6E4F"/><circle cx="82" cy="80" r="5" fill="#F4B400"/><line x1="38" y1="104" x2="106" y2="104" stroke="#0B6E4F" stroke-width="6" stroke-linecap="round"/></svg>`;
const STEPS = [['placed', 'استلمنا طلبك'], ['accepted', 'المحل يحضّر الطلب'], ['assigned', 'السائق في الطريق إلى المحل'], ['picked', 'السائق استلم طلبك وهو في الطريق إليك'], ['delivered', 'وصل الطلب']];
function stepOf(o) {
  if (o.status === 'delivered') return 5;
  if (o.status === 'picked') return 3;
  if (['accepted', 'ready'].includes(o.status)) return o.driver ? 2 : 1;
  if (o.status === 'placed') return 0;
  return -1;
}
function stars(n) { return n ? '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n)) : ''; }
const PAY_AR = { card: 'بطاقة', cliq: 'كليك', cash: 'كاش' };
const PSTAT_AR = { unpaid: 'غير مدفوع', paid: 'مدفوع', cod: 'كاش عند الاستلام', cash_collected: 'كاش — مع السائق', cliq_pending: 'كليك — بانتظار التأكيد',
  cliq_verified: 'كليك — مؤكد', refund_due: 'يجب إرجاع المبلغ', refunded: 'أُرجع المبلغ' };

// الخرائط (Leaflet + OpenStreetMap)
function makeMap(el, center, zoom = 16) {
  // بدون حركات تكبير، لأن الشاشات تُعاد رسمها عند كل تحديث لحظي
  const m = L.map(el, { zoomControl: true, attributionControl: true, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView(center, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  return m;
}
const pinIcon = c => L.divIcon({ className: '', html: `<div class="pin" style="background:${CAT_COL[c]}">${catIcon(c)}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
const homeIcon = () => L.divIcon({ className: '', html: `<div class="pin home"><svg viewBox="-9 -9 18 18" aria-hidden="true"><path d="M-6 1l6-6 6 6v6h-12z" fill="#0B6E4F"/></svg></div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
const drvIcon = () => L.divIcon({ className: '', html: `<div class="pin drv"><svg viewBox="-9 -9 18 18" aria-hidden="true"><circle r="3.5" fill="#fff"/></svg></div>`, iconSize: [30, 30], iconAnchor: [15, 15] });

// شاشة الدخول
function loginView(el, { title, sub, register = false, onDone }) {
  let mode = 'login';
  const draw = () => {
    el.innerHTML = `<div class="narrow card stack">
      <div class="row">${LOGO.replace('class="logo"', 'style="width:56px;height:56px"')}<div><h1 style="font-size:26px">${esc(title)}</h1><p class="muted" style="margin:0">${esc(sub || '')}</p></div></div>
      <form id="lf" class="stack" novalidate>
        ${mode === 'reg' ? '<label class="f">الاسم<input class="i" id="ln" autocomplete="name" required></label>' : ''}
        <label class="f">رقم الهاتف<input class="i" id="lp" inputmode="tel" autocomplete="tel" placeholder="07XXXXXXXX" dir="ltr" required></label>
        <label class="f">كلمة السر<input class="i" id="lw" type="password" autocomplete="${mode === 'reg' ? 'new-password' : 'current-password'}" required></label>
        <p class="err" id="le" hidden></p>
        <button class="btn big">${mode === 'reg' ? 'إنشاء الحساب' : 'دخول'}</button>
      </form>
      ${register ? `<button class="btn ghost" id="lt">${mode === 'reg' ? 'عندي حساب — دخول' : 'حساب جديد'}</button>` : ''}
    </div>`;
    $('#lt', el)?.addEventListener('click', () => { mode = mode === 'reg' ? 'login' : 'reg'; draw(); });
    $('#lf', el).addEventListener('submit', async e => {
      e.preventDefault();
      const b = { phone: $('#lp', el).value, password: $('#lw', el).value };
      try {
        const d = mode === 'reg' ? await api('/api/register', { method: 'POST', body: { ...b, name: $('#ln', el).value } })
          : await api('/api/login', { method: 'POST', body: { ...b, role: ROLE } });
        TOKEN = d.token; ME = d.user; store.set(TOKKEY, TOKEN); onDone(d.user);
      } catch (er) { const p = $('#le', el); p.textContent = er.message; p.hidden = false; }
    });
  };
  draw();
}
async function boot() {
  CFG = await api('/api/config');
  if (TOKEN) { try { ME = (await api('/api/me')).user; } catch { ME = null; } }
  return ME;
}
function connect(handlers) {
  const s = io({ auth: { token: TOKEN } });
  for (const [ev, fn] of Object.entries(handlers)) s.on(ev, fn);
  return s;
}
// نغمة تنبيه مستمرة (للمحل والسائق) — تحتاج ضغطة واحدة لتفعيل الصوت في المتصفح
const Ring = {
  ctx: null, timer: null,
  unlock() { try { this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)(); this.ctx.resume(); } catch {} },
  beep() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const [f, d] of [[880, 0], [660, 0.22], [880, 0.44]]) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.frequency.value = f; o.type = 'square'; g.gain.setValueAtTime(0.18, t + d); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.2);
      o.connect(g).connect(this.ctx.destination); o.start(t + d); o.stop(t + d + 0.21);
    }
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  },
  start() { if (this.timer) return; this.beep(); this.timer = setInterval(() => this.beep(), 2000); },
  stop() { clearInterval(this.timer); this.timer = null; }
};
function footer() { return `<p class="foot">عالباب ${esc(CFG?.version || '')} · ${esc(CFG?.build || '')} — فريق النسيج العنكبوتي للبرمجيات${CFG?.pay_mode === 'mock' ? ' · الدفع الإلكتروني تجريبي' : ''}</p>`; }
