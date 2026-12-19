// عالباب — خادم المنصة: الزبائن، المحلات، السائقون، والإدارة
// تشغيل: npm install ثم npm start
const VERSION = '1.1.0';
const BUILD = '2026-12-19 18:25';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');

// قراءة ملف .env إن وُجد (بدون مكتبات إضافية)
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const express = require('express');
const multer = require('multer');
const { Server } = require('socket.io');
const { db, hashPass, checkPass, DATA } = require('./db');
const pay = require('./payments');

const PORT = Number(process.env.PORT) || 3000;
const TZ = '+3 hours'; // توقيت الأردن
const secretFile = path.join(DATA, 'secret.key');
let SECRET = process.env.SECRET;
if (!SECRET) {
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'));
  SECRET = fs.readFileSync(secretFile, 'utf8').trim();
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false }));

// ---------------- أدوات ----------------
const r3 = x => Math.round((Number(x) || 0) * 1000) / 1000;
const S = k => db.prepare('SELECT v FROM settings WHERE k = ?').get(k)?.v;
const SN = k => Number(S(k));
const zones = () => JSON.parse(S('zones'));
const CATS = { r: 'مطاعم', p: 'صيدليات', m: 'سوبرماركت', b: 'مخابز وحلويات' };
const STATUS = {
  pending_payment: 'بانتظار الدفع', awaiting_quote: 'بانتظار تسعير الصيدلية', quoted: 'بانتظار موافقتك على السعر',
  placed: 'بانتظار قبول المحل', accepted: 'قيد التحضير', ready: 'جاهز للاستلام', picked: 'في الطريق إليك',
  delivered: 'تم التوصيل', rejected: 'اعتذر المحل', cancelled: 'ملغي', failed: 'تعذّر التسليم'
};
const ACTIVE = ['awaiting_quote', 'quoted', 'placed', 'accepted', 'ready', 'picked'];

function normPhone(p) {
  let d = String(p || '').replace(/[^\d]/g, '');
  if (d.startsWith('00962')) d = '0' + d.slice(5);
  else if (d.startsWith('962')) d = '0' + d.slice(3);
  else if (d.length === 9 && d.startsWith('7')) d = '0' + d;
  return /^07\d{8}$/.test(d) ? d : null;
}
function meters(a1, o1, a2, o2) {
  const R = 6371000, t = Math.PI / 180;
  const dA = (a2 - a1) * t, dO = (o2 - o1) * t;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a1 * t) * Math.cos(a2 * t) * Math.sin(dO / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
function zoneFor(d) {
  if (d > SN('max_distance')) return null;
  return zones().find(z => d <= z.max) || null;
}
class E extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const wrap = fn => (req, res) => {
  try {
    const out = fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    if (!(e instanceof E)) console.error(e);
    res.status(e.code || 500).json({ error: e instanceof E ? e.message : 'حدث خطأ في الخادم' });
  }
};

// ---------------- الدخول والصلاحيات ----------------
function sign(o) {
  const b = Buffer.from(JSON.stringify(o)).toString('base64url');
  return b + '.' + crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
}
function unsign(t) {
  const [b, s] = String(t || '').split('.');
  if (!b || !s) return null;
  const e = crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
  if (e.length !== s.length || !crypto.timingSafeEqual(Buffer.from(e), Buffer.from(s))) return null;
  try { const o = JSON.parse(Buffer.from(b, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
}
function userFrom(t) {
  const o = unsign(t);
  if (!o) return null;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(o.id);
  return u && u.active && u.role === o.role ? u : null;
}
const auth = (...roles) => (req, res, next) => {
  const h = req.headers.authorization || '';
  const u = userFrom(h.startsWith('Bearer ') ? h.slice(7) : req.query.t);
  if (!u) return res.status(401).json({ error: 'سجّل الدخول أولًا' });
  if (roles.length && !roles.includes(u.role)) return res.status(403).json({ error: 'لا تملك صلاحية لهذا' });
  req.u = u; next();
};
const pubUser = u => ({ id: u.id, role: u.role, name: u.name, phone: u.phone, store_id: u.store_id, online: !!u.online,
  home_lat: u.home_lat, home_lng: u.home_lng, home_note: u.home_note });

const tries = new Map();
app.post('/api/login', wrap(req => {
  const phone = normPhone(req.body.phone);
  const key = phone || req.ip;
  const t = tries.get(key) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 10) throw new E('محاولات كثيرة، حاول بعد ربع ساعة', 429);
  const u = phone && db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
  if (!u || !checkPass(req.body.password, u.pass)) { t.n++; tries.set(key, t); throw new E('رقم الهاتف أو كلمة السر غير صحيحة', 401); }
  if (!u.active) throw new E('هذا الحساب موقوف، تواصل مع الإدارة', 403);
  if (req.body.role && req.body.role !== u.role) throw new E('هذا الحساب ليس لهذه الشاشة', 403);
  tries.delete(key);
  return { token: sign({ id: u.id, role: u.role, exp: Date.now() + 60 * 864e5 }), user: pubUser(u) };
}));
app.post('/api/register', wrap(req => {
  const phone = normPhone(req.body.phone);
  const name = String(req.body.name || '').trim().slice(0, 60);
  const pw = String(req.body.password || '');
  if (!name) throw new E('اكتب اسمك');
  if (!phone) throw new E('رقم الهاتف غير صحيح، مثال: 0791234567');
  if (pw.length < 4) throw new E('كلمة السر 4 أحرف على الأقل');
  if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw new E('هذا الرقم مسجّل، سجّل الدخول');
  const id = db.prepare('INSERT INTO users (role, name, phone, pass) VALUES (?, ?, ?, ?)').run('customer', name, phone, hashPass(pw)).lastInsertRowid;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return { token: sign({ id: u.id, role: u.role, exp: Date.now() + 60 * 864e5 }), user: pubUser(u) };
}));
app.get('/api/me', auth(), wrap(req => ({ user: pubUser(req.u) })));
app.post('/api/me/home', auth('customer'), wrap(req => {
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  if (!isFinite(lat) || !isFinite(lng)) throw new E('موقع غير صحيح');
  db.prepare('UPDATE users SET home_lat = ?, home_lng = ?, home_note = ? WHERE id = ?').run(lat, lng, String(req.body.note || '').slice(0, 200), req.u.id);
  return { ok: true };
}));
app.post('/api/me/password', auth(), wrap(req => {
  if (!checkPass(req.body.old, req.u.pass)) throw new E('كلمة السر الحالية غير صحيحة');
  if (String(req.body.new || '').length < 4) throw new E('كلمة السر الجديدة 4 أحرف على الأقل');
  db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(hashPass(req.body.new), req.u.id);
  return { ok: true };
}));

// ---------------- بيانات عامة ----------------
app.get('/api/config', wrap(() => ({
  version: VERSION, build: BUILD, app_name: S('app_name'), town: S('town'),
  center: [SN('center_lat'), SN('center_lng')], cats: CATS, status: STATUS, zones: zones(), max_distance: SN('max_distance'),
  pay: { card: S('pay_card') === '1', cliq: S('pay_cliq') === '1', cash: S('pay_cash') === '1' }, pay_mode: pay.MODE,
  cliq_alias: S('cliq_alias'), min_order: SN('min_order'), support_phone: S('support_phone'), commission_pct: SN('commission_pct')
})));
const storeOut = s => ({ id: s.id, name: s.name, cat: s.cat, lat: s.lat, lng: s.lng, phone: s.phone, descr: s.descr, open: !!s.open,
  prep_min: s.prep_min, rating: s.rating_cnt ? Math.round(s.rating_sum / s.rating_cnt * 10) / 10 : null, rating_cnt: s.rating_cnt });
app.get('/api/stores', wrap(() => db.prepare('SELECT * FROM stores WHERE active = 1 ORDER BY name').all().map(storeOut)));
app.get('/api/stores/:id', wrap(req => {
  const s = db.prepare('SELECT * FROM stores WHERE id = ? AND active = 1').get(req.params.id);
  if (!s) throw new E('المحل غير موجود', 404);
  const items = db.prepare('SELECT id, name, price, section, descr, available FROM items WHERE store_id = ? ORDER BY sort, id').all(s.id);
  return { ...storeOut(s), items };
}));

// ---------------- حساب الطلب (في الخادم فقط) ----------------
function priceOrder(store, lat, lng, list) {
  if (!isFinite(lat) || !isFinite(lng)) throw new E('حدّد موقع التوصيل على الخريطة');
  const distance = meters(store.lat, store.lng, lat, lng);
  const z = zoneFor(distance);
  if (!z) throw new E('موقعك خارج منطقة التوصيل حاليًا');
  const rows = [];
  let subtotal = 0;
  for (const it of Array.isArray(list) ? list : []) {
    const qty = Math.floor(Number(it.qty));
    if (!qty) continue;
    if (qty < 1 || qty > 50) throw new E('كمية غير صحيحة');
    const row = db.prepare('SELECT * FROM items WHERE id = ? AND store_id = ?').get(it.id, store.id);
    if (!row) throw new E('صنف غير موجود في هذا المحل');
    if (!row.available) throw new E(`«${row.name}» غير متوفر الآن`);
    const note = String(it.note || '').slice(0, 120);
    rows.push({ id: row.id, name: row.name, price: row.price, qty, note });
    subtotal += row.price * qty;
  }
  const pct = store.commission ?? SN('commission_pct');
  subtotal = r3(subtotal);
  return { items: rows, subtotal, distance, zone: z.name, fee: r3(z.fee), driver_fee: r3(z.driver), pct,
    commission: r3(subtotal * pct / 100), total: r3(subtotal + z.fee) };
}
app.post('/api/quote', wrap(req => {
  const s = db.prepare('SELECT * FROM stores WHERE id = ? AND active = 1').get(req.body.store_id);
  if (!s) throw new E('المحل غير موجود', 404);
  return priceOrder(s, Number(req.body.lat), Number(req.body.lng), req.body.items);
}));

// ---------------- عرض الطلب ----------------
function orderOut(o, viewer) {
  if (!o) return null;
  const s = db.prepare('SELECT id, name, cat, lat, lng, phone FROM stores WHERE id = ?').get(o.store_id);
  const c = db.prepare('SELECT name, phone FROM users WHERE id = ?').get(o.customer_id);
  const d = o.driver_id ? db.prepare('SELECT id, name, phone, lat, lng, loc_at, rating_sum, rating_cnt FROM users WHERE id = ?').get(o.driver_id) : null;
  const out = { ...o, items: JSON.parse(o.items), status_ar: STATUS[o.status] || o.status, store: s,
    driver: d && { id: d.id, name: d.name, phone: d.phone, lat: d.lat, lng: d.lng, loc_at: d.loc_at,
      rating: d.rating_cnt ? Math.round(d.rating_sum / d.rating_cnt * 10) / 10 : null },
    customer: { name: c?.name, phone: o.phone || c?.phone }, has_rx: !!o.has_rx };
  delete out.rx_file; delete out.code_tries;
  // كود التسليم: يراه الزبون صاحب الطلب والإدارة فقط، ولا يراه السائق ولا المحل
  if (!viewer || !['customer', 'admin'].includes(viewer.role)) delete out.delivery_code;
  out.rx_url = o.rx_file && viewer && ['merchant', 'admin', 'customer'].includes(viewer.role) ? `/api/rx/${o.id}` : null;
  if (viewer?.role === 'customer') { delete out.commission; delete out.commission_pct; delete out.driver_fee; delete out.settled; }
  if (viewer?.role === 'driver') { delete out.commission; delete out.commission_pct; delete out.settled; }
  return out;
}
const getOrder = id => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
function canSee(u, o) {
  if (!o) return false;
  if (u.role === 'admin') return true;
  if (u.role === 'customer') return o.customer_id === u.id;
  if (u.role === 'merchant') return o.store_id === u.store_id;
  if (u.role === 'driver') return o.driver_id === u.id || (!o.driver_id && ['accepted', 'ready'].includes(o.status) && u.online);
  return false;
}
function setOrder(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE orders SET ${keys.map(k => k + ' = ?').join(', ')}, updated = datetime('now') WHERE id = ?`).run(...keys.map(k => fields[k]), id);
  const o = getOrder(id);
  broadcast(o);
  return o;
}
function broadcast(o) {
  const msg = { id: o.id, status: o.status, status_ar: STATUS[o.status] };
  io.to('user:' + o.customer_id).to('store:' + o.store_id).to('admin').to('drivers').emit('order', msg);
  if (o.driver_id) io.to('user:' + o.driver_id).emit('order', msg);
}

// ---------------- الزبون ----------------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA, 'rx'),
    filename: (req, f, cb) => cb(null, crypto.randomBytes(12).toString('hex') + (path.extname(f.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg'))
  }),
  limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: (req, f, cb) => cb(null, /^image\//.test(f.mimetype))
});

app.post('/api/orders', auth('customer'), upload.single('rx'), wrap(req => {
  const b = req.body;
  const s = db.prepare('SELECT * FROM stores WHERE id = ? AND active = 1').get(b.store_id);
  if (!s) throw new E('المحل غير موجود', 404);
  if (!s.open) throw new E('المحل مغلق الآن');
  const list = typeof b.items === 'string' ? JSON.parse(b.items || '[]') : b.items;
  const rx = req.file && s.cat === 'p' ? req.file.filename : null;
  if (req.file && !rx) fs.rmSync(req.file.path, { force: true });
  const q = priceOrder(s, Number(b.lat), Number(b.lng), list);
  if (!q.items.length && !rx) throw new E('السلة فارغة');
  if (!rx && q.subtotal < SN('min_order')) throw new E(`أقل قيمة للطلب ${SN('min_order')} دينار`);
  const method = String(b.pay_method);
  if (!['card', 'cliq', 'cash'].includes(method) || S('pay_' + method) !== '1') throw new E('طريقة الدفع غير متاحة');
  const ref = String(b.pay_ref || '').trim().slice(0, 40);
  if (method === 'cliq' && !rx && !ref) throw new E('اكتب رقم مرجع تحويل كليك');
  let status, pstat;
  if (rx) { status = 'awaiting_quote'; pstat = method === 'cash' ? 'cod' : 'unpaid'; }
  else if (method === 'card') { status = 'pending_payment'; pstat = 'unpaid'; }
  else if (method === 'cliq') { status = 'placed'; pstat = 'cliq_pending'; }
  else { status = 'placed'; pstat = 'cod'; }
  const phone = normPhone(b.phone) || req.u.phone;
  const id = db.prepare(`INSERT INTO orders (customer_id, store_id, status, items, subtotal, fee, driver_fee, commission, commission_pct, total,
    zone, distance, pay_method, pay_status, pay_ref, lat, lng, note, phone, rx_file, has_rx, delivery_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.u.id, s.id, status, JSON.stringify(q.items), q.subtotal, q.fee, q.driver_fee, q.commission, q.pct, q.total,
      q.zone, q.distance, method, pstat, ref, Number(b.lat), Number(b.lng), String(b.note || '').slice(0, 300), phone, rx, rx ? 1 : 0,
      String(crypto.randomInt(0, 10000)).padStart(4, '0')).lastInsertRowid;
  if (b.save_home === '1' || b.save_home === true)
    db.prepare('UPDATE users SET home_lat = ?, home_lng = ?, home_note = ? WHERE id = ?').run(Number(b.lat), Number(b.lng), String(b.note || '').slice(0, 200), req.u.id);
  const o = getOrder(id);
  broadcast(o);
  let pay_url = null;
  if (status === 'pending_payment') pay_url = pay.createSession(SECRET, { orderId: id, kind: 'order', amount: o.total }).url;
  return { order: orderOut(o, req.u), pay_url };
}));
app.get('/api/orders/mine', auth('customer'), wrap(req =>
  db.prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 50').all(req.u.id).map(o => orderOut(o, req.u))));
app.get('/api/orders/:id', auth(), wrap(req => {
  const o = getOrder(req.params.id);
  if (!canSee(req.u, o)) throw new E('الطلب غير موجود', 404);
  return orderOut(o, req.u);
}));
app.post('/api/orders/:id/pay', auth('customer'), wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || o.customer_id !== req.u.id) throw new E('الطلب غير موجود', 404);
  if (o.status !== 'pending_payment') throw new E('هذا الطلب لا ينتظر الدفع');
  return { pay_url: pay.createSession(SECRET, { orderId: o.id, kind: 'order', amount: o.total }).url };
}));
app.post('/api/orders/:id/approve', auth('customer'), wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || o.customer_id !== req.u.id) throw new E('الطلب غير موجود', 404);
  if (o.status !== 'quoted') throw new E('لا يوجد سعر بانتظار موافقتك');
  const ref = String(req.body.pay_ref || '').trim().slice(0, 40);
  if (o.pay_method === 'cliq' && !ref) throw new E('اكتب رقم مرجع تحويل كليك');
  if (o.pay_method === 'card') {
    setOrder(o.id, { status: 'pending_payment' });
    return { pay_url: pay.createSession(SECRET, { orderId: o.id, kind: 'order', amount: o.total }).url };
  }
  const s = db.prepare('SELECT prep_min FROM stores WHERE id = ?').get(o.store_id);
  setOrder(o.id, { status: 'accepted', accepted_at: now(), prep_min: s.prep_min,
    pay_status: o.pay_method === 'cliq' ? 'cliq_pending' : 'cod', pay_ref: ref || o.pay_ref });
  return { ok: true };
}));
app.post('/api/orders/:id/cancel', auth('customer'), wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || o.customer_id !== req.u.id) throw new E('الطلب غير موجود', 404);
  if (!['pending_payment', 'awaiting_quote', 'quoted', 'placed'].includes(o.status)) throw new E('لا يمكن الإلغاء بعد قبول المحل للطلب، تواصل مع المحل');
  setOrder(o.id, { status: 'cancelled', reason: 'ألغاه الزبون', pay_status: refundState(o) });
  return { ok: true };
}));
app.post('/api/orders/:id/rate', auth('customer'), wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || o.customer_id !== req.u.id) throw new E('الطلب غير موجود', 404);
  if (o.status !== 'delivered') throw new E('التقييم بعد وصول الطلب');
  if (o.store_rating) throw new E('قيّمت هذا الطلب سابقًا');
  const sr = Math.round(Number(req.body.store_rating)), dr = Math.round(Number(req.body.driver_rating));
  if (!(sr >= 1 && sr <= 5) || !(dr >= 1 && dr <= 5)) throw new E('اختر من 1 إلى 5 نجوم');
  const tip = r3(Math.min(Math.max(Number(req.body.tip) || 0, 0), 20));
  const tipBy = tip ? (req.body.tip_method === 'card' && S('pay_card') === '1' ? 'pending' : 'cash') : '';
  db.prepare('UPDATE stores SET rating_sum = rating_sum + ?, rating_cnt = rating_cnt + 1 WHERE id = ?').run(sr, o.store_id);
  if (o.driver_id) db.prepare('UPDATE users SET rating_sum = rating_sum + ?, rating_cnt = rating_cnt + 1 WHERE id = ?').run(dr, o.driver_id);
  setOrder(o.id, { store_rating: sr, driver_rating: dr, rating_note: String(req.body.note || '').slice(0, 300), tip, tip_status: tipBy });
  if (tipBy === 'pending') return { pay_url: pay.createSession(SECRET, { orderId: o.id, kind: 'tip', amount: tip }).url };
  if (o.driver_id && tip) io.to('user:' + o.driver_id).emit('tip', { id: o.id, tip });
  return { ok: true };
}));
app.post('/api/complaints', auth(), wrap(req => {
  const text = String(req.body.text || '').trim().slice(0, 1000);
  if (!text) throw new E('اكتب الشكوى');
  db.prepare('INSERT INTO complaints (order_id, user_id, text) VALUES (?, ?, ?)').run(Number(req.body.order_id) || null, req.u.id, text);
  io.to('admin').emit('complaint', {});
  return { ok: true };
}));
app.get('/api/rx/:id', auth('merchant', 'admin', 'customer'), (req, res) => {
  const o = getOrder(req.params.id);
  if (!o || !o.rx_file || !canSee(req.u, o)) return res.status(404).end();
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(path.join(DATA, 'rx', path.basename(o.rx_file)));
});

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const refundState = o => (['paid', 'cliq_pending', 'cliq_verified'].includes(o.pay_status) ? 'refund_due' : o.pay_status);

// ---------------- الدفع ----------------
function onPaid(orderId, kind, ref) {
  const o = getOrder(orderId);
  if (!o) return null;
  if (kind === 'tip') {
    if (o.tip_status === 'pending') {
      setOrder(o.id, { tip_status: 'paid' });
      if (o.driver_id) io.to('user:' + o.driver_id).emit('tip', { id: o.id, tip: o.tip });
    }
    return o;
  }
  if (o.status !== 'pending_payment') return o;
  if (o.has_rx) {
    const s = db.prepare('SELECT prep_min FROM stores WHERE id = ?').get(o.store_id);
    return setOrder(o.id, { status: 'accepted', accepted_at: now(), prep_min: s.prep_min, pay_status: 'paid', pay_ref: ref });
  }
  return setOrder(o.id, { status: 'placed', pay_status: 'paid', pay_ref: ref });
}
const payPage = (title, body) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/css/app.css"></head><body class="paypage"><main class="card narrow">${body}</main></body></html>`;
app.get('/pay/:t', (req, res) => {
  const d = pay.readToken(SECRET, req.params.t);
  if (!d) return res.status(400).send(payPage('انتهت الجلسة', '<h1>انتهت جلسة الدفع</h1><p>ارجع إلى طلبك وحاول مرة أخرى.</p><a class="btn" href="/#/orders">طلباتي</a>'));
  const o = getOrder(d.orderId);
  res.send(payPage('الدفع الإلكتروني', `<p class="badge warn">بوابة دفع تجريبية — لا يُخصم أي مبلغ</p>
  <h1>الدفع لـ «عالباب»</h1><p>${d.kind === 'tip' ? 'إكرامية للسائق' : 'طلب رقم #' + d.orderId}${o ? '' : ''}</p>
  <p class="amount">${Number(d.amount).toFixed(3)} د.أ</p>
  <p class="muted">عند ربط بوابة الدفع الحقيقية، تظهر هنا صفحة البطاقة الخاصة بالبوابة.</p>
  <form method="post"><input type="hidden" name="ok" value="1"><button class="btn big">ادفع الآن (تجريبي)</button></form>
  <form method="post"><input type="hidden" name="ok" value="0"><button class="btn ghost">إلغاء</button></form>`));
});
app.post('/pay/:t', (req, res) => {
  const d = pay.readToken(SECRET, req.params.t);
  if (!d) return res.redirect('/#/orders');
  if (req.body.ok === '1') onPaid(d.orderId, d.kind, 'TEST-' + crypto.randomBytes(4).toString('hex').toUpperCase());
  res.redirect('/#/order/' + d.orderId);
});
app.post('/pay/webhook', (req, res) => {
  const ev = pay.verifyWebhook(req);
  if (!ev) return res.status(400).end();
  onPaid(ev.orderId, ev.kind, ev.ref);
  res.json({ ok: true });
});

// ---------------- المحل ----------------
const mineStore = (u, o) => { if (!o || o.store_id !== u.store_id) throw new E('الطلب غير موجود', 404); };
app.get('/api/merchant/state', auth('merchant'), wrap(req => {
  const s = db.prepare('SELECT * FROM stores WHERE id = ?').get(req.u.store_id);
  const active = db.prepare(`SELECT * FROM orders WHERE store_id = ? AND status IN ('awaiting_quote','quoted','placed','accepted','ready') ORDER BY id`).all(s.id);
  const today = db.prepare(`SELECT * FROM orders WHERE store_id = ? AND date(created, '${TZ}') = date('now', '${TZ}') AND status NOT IN ('awaiting_quote','quoted','placed','accepted','ready','pending_payment') ORDER BY id DESC`).all(s.id);
  const done = today.filter(o => o.status === 'delivered' || o.status === 'picked');
  const goods = r3(done.reduce((t, o) => t + o.subtotal + o.rx_price, 0));
  const comm = r3(done.reduce((t, o) => t + o.commission, 0));
  return { store: storeOut(s), active: active.map(o => orderOut(o, req.u)), today: today.map(o => orderOut(o, req.u)),
    summary: { count: done.length, goods, commission: comm, net: r3(goods - comm) } };
}));
app.post('/api/merchant/orders/:id/accept', auth('merchant'), wrap(req => {
  const o = getOrder(req.params.id); mineStore(req.u, o);
  if (o.status !== 'placed') throw new E('لا يمكن قبول هذا الطلب الآن');
  const prep = Math.min(Math.max(Number(req.body.prep) || 15, 5), 120);
  setOrder(o.id, { status: 'accepted', accepted_at: now(), prep_min: prep, late: 0 });
  return { ok: true };
}));
app.post('/api/merchant/orders/:id/reject', auth('merchant'), wrap(req => {
  const o = getOrder(req.params.id); mineStore(req.u, o);
  if (!['placed', 'awaiting_quote', 'quoted'].includes(o.status)) throw new E('لا يمكن رفض الطلب بعد قبوله');
  setOrder(o.id, { status: 'rejected', reason: String(req.body.reason || 'اعتذر المحل').slice(0, 200), pay_status: refundState(o) });
  return { ok: true };
}));
app.post('/api/merchant/orders/:id/quote', auth('merchant'), wrap(req => {
  const o = getOrder(req.params.id); mineStore(req.u, o);
  if (o.status !== 'awaiting_quote') throw new E('هذا الطلب لا ينتظر تسعيرًا');
  const price = r3(Number(req.body.price));
  if (!(price >= 0 && price <= 1000)) throw new E('اكتب سعرًا صحيحًا');
  const goods = r3(o.subtotal + price);
  setOrder(o.id, { status: 'quoted', rx_price: price, commission: r3(goods * o.commission_pct / 100), total: r3(goods + o.fee),
    reason: String(req.body.note || '').slice(0, 200) });
  return { ok: true };
}));
app.post('/api/merchant/orders/:id/ready', auth('merchant'), wrap(req => {
  const o = getOrder(req.params.id); mineStore(req.u, o);
  if (o.status !== 'accepted') throw new E('الطلب ليس قيد التحضير');
  setOrder(o.id, { status: 'ready' });
  return { ok: true };
}));
app.post('/api/merchant/open', auth('merchant'), wrap(req => {
  db.prepare('UPDATE stores SET open = ? WHERE id = ?').run(req.body.open ? 1 : 0, req.u.store_id);
  io.emit('stores', {});
  return { ok: true };
}));
app.get('/api/merchant/items', auth('merchant'), wrap(req =>
  db.prepare('SELECT * FROM items WHERE store_id = ? ORDER BY sort, id').all(req.u.store_id)));
app.post('/api/merchant/items/:id', auth('merchant'), wrap(req => {
  const r = db.prepare('UPDATE items SET available = ? WHERE id = ? AND store_id = ?').run(req.body.available ? 1 : 0, req.params.id, req.u.store_id);
  if (!r.changes) throw new E('الصنف غير موجود', 404);
  return { ok: true };
}));

// ---------------- السائق ----------------
const DRIVER_ACTIVE = `('accepted','ready','picked')`;
app.post('/api/driver/online', auth('driver'), wrap(req => {
  const on = req.body.online ? 1 : 0;
  db.prepare('UPDATE users SET online = ? WHERE id = ?').run(on, req.u.id);
  if (on) io.in('user:' + req.u.id).socketsJoin('drivers'); else io.in('user:' + req.u.id).socketsLeave('drivers');
  io.to('admin').emit('drivers', {});
  return { ok: true };
}));
app.get('/api/driver/state', auth('driver'), wrap(req => {
  const u = req.u;
  const mine = db.prepare(`SELECT * FROM orders WHERE driver_id = ? AND status IN ${DRIVER_ACTIVE} ORDER BY id`).all(u.id);
  const offers = u.online && S('dispatch') === 'offer'
    ? db.prepare(`SELECT * FROM orders WHERE driver_id IS NULL AND status IN ('accepted','ready') ORDER BY id`).all() : [];
  const st = driverDay(u.id, null);
  return { user: pubUser(u), dispatch: S('dispatch'), mine: mine.map(o => orderOut(o, u)), offers: offers.map(o => orderOut(o, u)),
    today: st, rating: u.rating_cnt ? Math.round(u.rating_sum / u.rating_cnt * 10) / 10 : null };
}));
app.post('/api/driver/orders/:id/accept', auth('driver'), wrap(req => {
  if (S('dispatch') !== 'offer') throw new E('التوزيع يدوي من الإدارة');
  if (!req.u.online) throw new E('فعّل وضع «متاح» أولًا');
  const n = db.prepare(`SELECT COUNT(*) c FROM orders WHERE driver_id = ? AND status IN ${DRIVER_ACTIVE}`).get(req.u.id).c;
  if (n >= 2) throw new E('عندك طلبان قيد التوصيل، أكملهما أولًا');
  const r = db.prepare(`UPDATE orders SET driver_id = ?, assigned_at = datetime('now'), updated = datetime('now') WHERE id = ? AND driver_id IS NULL AND status IN ('accepted','ready')`).run(req.u.id, req.params.id);
  if (!r.changes) throw new E('أخذ سائق آخر هذا الطلب');
  broadcast(getOrder(req.params.id));
  return { ok: true };
}));
const mineDriver = (u, o) => { if (!o || o.driver_id !== u.id) throw new E('الطلب غير موجود', 404); };
app.post('/api/driver/orders/:id/picked', auth('driver'), wrap(req => {
  const o = getOrder(req.params.id); mineDriver(req.u, o);
  if (!['accepted', 'ready'].includes(o.status)) throw new E('لا يمكن الاستلام الآن');
  setOrder(o.id, { status: 'picked', picked_at: now() });
  if (o.delivery_code) io.to('user:' + o.customer_id).emit('code', { id: o.id, code: o.delivery_code });
  return { ok: true };
}));
app.post('/api/driver/orders/:id/delivered', auth('driver'), wrap(req => {
  const o = getOrder(req.params.id); mineDriver(req.u, o);
  if (o.status !== 'picked') throw new E('استلم الطلب من المحل أولًا');
  // تأكيد التسليم بكود من 4 أرقام يعطيه الزبون للسائق عند الباب
  if (o.delivery_code) {
    if (o.code_tries >= 5) throw new E('أُقفل إدخال الكود بعد 5 محاولات خاطئة، اتصل بالإدارة لتأكيد التسليم', 423);
    const code = String(req.body.code || '').replace(/\D/g, '');
    if (code !== o.delivery_code) {
      const n = o.code_tries + 1;
      db.prepare('UPDATE orders SET code_tries = ? WHERE id = ?').run(n, o.id);
      if (n >= 5) io.to('admin').emit('alert', { id: o.id, text: `الطلب #${o.id}: أُدخل كود التسليم خطأ 5 مرات` });
      throw new E(n >= 5 ? 'أُقفل إدخال الكود، اتصل بالإدارة' : `الكود غير صحيح، اطلبه من الزبون (بقي ${5 - n} محاولات)`);
    }
  }
  const f = { status: 'delivered', delivered_at: now() };
  if (o.pay_method === 'cash') f.pay_status = 'cash_collected';
  setOrder(o.id, f);
  return { ok: true };
}));
app.post('/api/driver/orders/:id/fail', auth('driver'), wrap(req => {
  const o = getOrder(req.params.id); mineDriver(req.u, o);
  if (o.status !== 'picked') throw new E('غير ممكن الآن');
  setOrder(o.id, { status: 'failed', reason: String(req.body.reason || 'تعذّر الوصول للزبون').slice(0, 200) });
  io.to('admin').emit('alert', { id: o.id, text: `تعذّر تسليم الطلب #${o.id}` });
  return { ok: true };
}));

// كشف السائق اليومي: ما جمعه نقدًا، وما يستحقه (أجرة + إكراميات إلكترونية)
function driverDay(driverId, day) {
  const d = day || new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const rows = db.prepare(`SELECT * FROM orders WHERE driver_id = ? AND status = 'delivered' AND date(delivered_at, '${TZ}') = ?`).all(driverId, d);
  const fees = r3(rows.reduce((t, o) => t + o.driver_fee, 0));
  const etips = r3(rows.filter(o => o.tip_status === 'paid').reduce((t, o) => t + o.tip, 0));
  const ctips = r3(rows.filter(o => o.tip_status === 'cash').reduce((t, o) => t + o.tip, 0));
  const cash = r3(rows.filter(o => o.pay_method === 'cash').reduce((t, o) => t + o.total, 0));
  const net = r3(cash - fees - etips);
  const settled = db.prepare(`SELECT amount FROM settlements WHERE kind = 'driver' AND ref_id = ? AND day = ?`).get(driverId, d);
  return { day: d, count: rows.length, fees, tips_online: etips, tips_cash: ctips, cash, earned: r3(fees + etips + ctips), net, settled: !!settled };
}

// ---------------- الإدارة ----------------
const A = auth('admin');
app.get('/api/admin/overview', A, wrap(() => {
  const today = `date(created, '${TZ}') = date('now', '${TZ}')`;
  const del = db.prepare(`SELECT * FROM orders WHERE status = 'delivered' AND date(delivered_at, '${TZ}') = date('now', '${TZ}')`).all();
  const active = db.prepare(`SELECT * FROM orders WHERE status IN ('awaiting_quote','quoted','placed','accepted','ready','picked') ORDER BY id`).all();
  return {
    orders_today: db.prepare(`SELECT COUNT(*) c FROM orders WHERE ${today} AND status != 'pending_payment'`).get().c,
    delivered: del.length,
    gross: r3(del.reduce((t, o) => t + o.total, 0)),
    earnings: r3(del.reduce((t, o) => t + o.commission + o.fee - o.driver_fee, 0)),
    commission: r3(del.reduce((t, o) => t + o.commission, 0)),
    delivery_margin: r3(del.reduce((t, o) => t + o.fee - o.driver_fee, 0)),
    active: active.map(o => orderOut(o, { role: 'admin' })),
    drivers: db.prepare(`SELECT id, name, phone, online, lat, lng, loc_at FROM users WHERE role = 'driver' AND active = 1`).all(),
    alerts: {
      late: active.filter(o => o.late).length,
      cliq: db.prepare(`SELECT COUNT(*) c FROM orders WHERE pay_status = 'cliq_pending' AND status NOT IN ('cancelled','rejected')`).get().c,
      refunds: db.prepare(`SELECT COUNT(*) c FROM orders WHERE pay_status = 'refund_due'`).get().c,
      complaints: db.prepare('SELECT COUNT(*) c FROM complaints WHERE resolved = 0').get().c,
      failed: db.prepare(`SELECT COUNT(*) c FROM orders WHERE status = 'failed'`).get().c
    }
  };
}));
app.get('/api/admin/orders', A, wrap(req => {
  const w = [], p = [];
  if (req.query.status) { w.push('status = ?'); p.push(req.query.status); }
  if (req.query.pay) { w.push('pay_status = ?'); p.push(req.query.pay); }
  if (req.query.day) { w.push(`date(created, '${TZ}') = ?`); p.push(req.query.day); }
  if (req.query.q) { w.push('(id = ? OR phone LIKE ?)'); p.push(Number(req.query.q) || 0, '%' + req.query.q + '%'); }
  return db.prepare(`SELECT * FROM orders ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT 300`).all(...p).map(o => orderOut(o, { role: 'admin' }));
}));
app.post('/api/admin/orders/:id/assign', A, wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || !['accepted', 'ready', 'placed'].includes(o.status)) throw new E('لا يمكن تعيين سائق لهذا الطلب الآن');
  const d = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'driver' AND active = 1`).get(req.body.driver_id);
  if (!d) throw new E('السائق غير موجود');
  setOrder(o.id, { driver_id: d.id, assigned_at: now() });
  return { ok: true };
}));
app.post('/api/admin/orders/:id/verify', A, wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || o.pay_status !== 'cliq_pending') throw new E('لا يوجد تحويل كليك بانتظار التأكيد');
  setOrder(o.id, { pay_status: 'cliq_verified' });
  return { ok: true };
}));
app.post('/api/admin/orders/:id/refunded', A, wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || o.pay_status !== 'refund_due') throw new E('لا يوجد مبلغ للاسترداد');
  setOrder(o.id, { pay_status: 'refunded' });
  return { ok: true };
}));
app.post('/api/admin/orders/:id/cancel', A, wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || ['delivered', 'cancelled', 'rejected'].includes(o.status)) throw new E('لا يمكن إلغاء هذا الطلب');
  setOrder(o.id, { status: 'cancelled', reason: String(req.body.reason || 'ألغته الإدارة').slice(0, 200), pay_status: refundState(o) });
  return { ok: true };
}));
app.post('/api/admin/orders/:id/delivered', A, wrap(req => {
  const o = getOrder(req.params.id);
  if (!o || !['picked', 'failed'].includes(o.status)) throw new E('غير ممكن');
  setOrder(o.id, { status: 'delivered', delivered_at: now(), ...(o.pay_method === 'cash' ? { pay_status: 'cash_collected' } : {}) });
  return { ok: true };
}));

// المحلات والأصناف
const storeFields = b => {
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw new E('اكتب اسم المحل');
  if (!CATS[b.cat]) throw new E('اختر القسم');
  const lat = Number(b.lat), lng = Number(b.lng);
  if (!isFinite(lat) || !isFinite(lng) || !lat || !lng) throw new E('حدّد موقع المحل على الخريطة');
  const c = b.commission === '' || b.commission == null ? null : Number(b.commission);
  if (c != null && !(c >= 0 && c <= 50)) throw new E('نسبة العمولة بين 0 و 50');
  return [name, b.cat, lat, lng, String(b.phone || '').slice(0, 20), String(b.descr || '').slice(0, 200), b.open ? 1 : 0, b.active ? 1 : 0, c,
    Math.min(Math.max(Number(b.prep_min) || 15, 5), 120)];
};
app.get('/api/admin/stores', A, wrap(() => db.prepare('SELECT * FROM stores ORDER BY active DESC, name').all()));
app.post('/api/admin/stores', A, wrap(req => {
  const id = db.prepare('INSERT INTO stores (name, cat, lat, lng, phone, descr, open, active, commission, prep_min) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...storeFields(req.body)).lastInsertRowid;
  io.emit('stores', {});
  return { id };
}));
app.put('/api/admin/stores/:id', A, wrap(req => {
  db.prepare('UPDATE stores SET name=?, cat=?, lat=?, lng=?, phone=?, descr=?, open=?, active=?, commission=?, prep_min=? WHERE id = ?').run(...storeFields(req.body), req.params.id);
  io.emit('stores', {});
  return { ok: true };
}));
app.get('/api/admin/stores/:id/items', A, wrap(req => db.prepare('SELECT * FROM items WHERE store_id = ? ORDER BY sort, id').all(req.params.id)));
const itemFields = b => {
  const name = String(b.name || '').trim().slice(0, 100);
  const price = r3(Number(b.price));
  if (!name) throw new E('اكتب اسم الصنف');
  if (!(price >= 0 && price <= 1000)) throw new E('السعر غير صحيح');
  return [name, price, String(b.section || '').slice(0, 40), String(b.descr || '').slice(0, 200), b.available === false || b.available === 0 ? 0 : 1, Number(b.sort) || 0];
};
app.post('/api/admin/stores/:id/items', A, wrap(req => {
  if (!db.prepare('SELECT 1 FROM stores WHERE id = ?').get(req.params.id)) throw new E('المحل غير موجود', 404);
  const id = db.prepare('INSERT INTO items (name, price, section, descr, available, sort, store_id) VALUES (?,?,?,?,?,?,?)').run(...itemFields(req.body), req.params.id).lastInsertRowid;
  return { id };
}));
app.put('/api/admin/items/:id', A, wrap(req => {
  db.prepare('UPDATE items SET name=?, price=?, section=?, descr=?, available=?, sort=? WHERE id = ?').run(...itemFields(req.body), req.params.id);
  return { ok: true };
}));
app.delete('/api/admin/items/:id', A, wrap(req => { db.prepare('DELETE FROM items WHERE id = ?').run(req.params.id); return { ok: true }; }));

// المستخدمون (كاشير المحلات، السائقون، الزبائن)
app.get('/api/admin/users', A, wrap(req => db.prepare(`SELECT u.id, u.role, u.name, u.phone, u.store_id, u.active, u.online, u.lat, u.lng, u.loc_at, u.rating_sum, u.rating_cnt, u.created, s.name store_name,
  (SELECT COUNT(*) FROM orders o WHERE o.customer_id = u.id) orders_cnt FROM users u LEFT JOIN stores s ON s.id = u.store_id
  ${req.query.role ? 'WHERE u.role = ?' : ''} ORDER BY u.role, u.name`).all(...(req.query.role ? [req.query.role] : []))));
app.post('/api/admin/users', A, wrap(req => {
  const b = req.body;
  if (!['merchant', 'driver', 'admin'].includes(b.role)) throw new E('نوع الحساب غير صحيح');
  const phone = normPhone(b.phone);
  if (!phone) throw new E('رقم الهاتف غير صحيح');
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) throw new E('اكتب الاسم');
  if (String(b.password || '').length < 4) throw new E('كلمة السر 4 أحرف على الأقل');
  if (b.role === 'merchant' && !db.prepare('SELECT 1 FROM stores WHERE id = ?').get(b.store_id)) throw new E('اختر المحل');
  if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw new E('هذا الرقم مسجّل مسبقًا');
  const id = db.prepare('INSERT INTO users (role, name, phone, pass, store_id) VALUES (?,?,?,?,?)').run(b.role, name, phone, hashPass(b.password), b.role === 'merchant' ? Number(b.store_id) : null).lastInsertRowid;
  return { id };
}));
app.put('/api/admin/users/:id', A, wrap(req => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) throw new E('الحساب غير موجود', 404);
  if (u.id === req.u.id && req.body.active === false) throw new E('لا يمكنك إيقاف حسابك');
  if (req.body.active !== undefined) db.prepare('UPDATE users SET active = ?, online = CASE WHEN ? = 0 THEN 0 ELSE online END WHERE id = ?').run(req.body.active ? 1 : 0, req.body.active ? 1 : 0, u.id);
  if (req.body.name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(req.body.name).slice(0, 60), u.id);
  if (req.body.password) {
    if (String(req.body.password).length < 4) throw new E('كلمة السر 4 أحرف على الأقل');
    db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(hashPass(req.body.password), u.id);
  }
  if (req.body.active === false) io.in('user:' + u.id).disconnectSockets(true);
  return { ok: true };
}));

// الكشوفات
app.get('/api/admin/statement/drivers', A, wrap(req => {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : null;
  return db.prepare(`SELECT id, name, phone FROM users WHERE role = 'driver' ORDER BY name`).all()
    .map(d => ({ ...d, ...driverDay(d.id, day) }));
}));
app.post('/api/admin/statement/drivers/settle', A, wrap(req => {
  const st = driverDay(Number(req.body.driver_id), req.body.day);
  db.prepare(`INSERT OR IGNORE INTO settlements (kind, ref_id, day, amount) VALUES ('driver', ?, ?, ?)`).run(Number(req.body.driver_id), st.day, st.net);
  return { ok: true };
}));
app.get('/api/admin/statement/stores', A, wrap(req => {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '2000-01-01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '2999-12-31';
  return db.prepare(`SELECT s.id, s.name, s.cat, COUNT(o.id) cnt, ROUND(COALESCE(SUM(o.subtotal + o.rx_price), 0), 3) goods,
    ROUND(COALESCE(SUM(o.commission), 0), 3) commission, ROUND(COALESCE(SUM(o.subtotal + o.rx_price - o.commission), 0), 3) payable
    FROM stores s LEFT JOIN orders o ON o.store_id = s.id AND o.status = 'delivered' AND date(o.delivered_at, '${TZ}') BETWEEN ? AND ?
    GROUP BY s.id ORDER BY goods DESC, s.name`).all(from, to);
}));

// الإعدادات والشكاوى
const EDITABLE = ['app_name', 'town', 'center_lat', 'center_lng', 'commission_pct', 'zones', 'max_distance', 'dispatch', 'accept_timeout_min',
  'pay_card', 'pay_cliq', 'pay_cash', 'cliq_alias', 'min_order', 'support_phone', 'rx_keep_days'];
app.get('/api/admin/settings', A, wrap(() => Object.fromEntries(EDITABLE.map(k => [k, S(k)]))));
app.put('/api/admin/settings', A, wrap(req => {
  for (const k of EDITABLE) {
    if (req.body[k] === undefined) continue;
    let v = String(req.body[k]);
    if (k === 'zones') {
      const z = JSON.parse(v);
      if (!Array.isArray(z) || !z.length || z.some(x => !(x.max > 0) || !(x.fee >= 0) || !(x.driver >= 0) || x.driver > x.fee))
        throw new E('بيانات المناطق غير صحيحة (أجرة السائق لا تزيد عن رسوم التوصيل)');
      z.sort((a, b) => a.max - b.max);
      v = JSON.stringify(z.map((x, i) => ({ name: x.name || 'منطقة ' + (i + 1), max: Number(x.max), fee: r3(x.fee), driver: r3(x.driver) })));
    }
    if (k === 'dispatch' && !['offer', 'manual'].includes(v)) throw new E('طريقة التوزيع غير صحيحة');
    if (['commission_pct', 'max_distance', 'accept_timeout_min', 'min_order', 'center_lat', 'center_lng', 'rx_keep_days'].includes(k) && !isFinite(Number(v))) throw new E('قيمة غير صحيحة: ' + k);
    db.prepare('UPDATE settings SET v = ? WHERE k = ?').run(v, k);
  }
  io.emit('config', {});
  return { ok: true };
}));
app.get('/api/admin/complaints', A, wrap(() => db.prepare(`SELECT c.*, u.name, u.phone, u.role FROM complaints c JOIN users u ON u.id = c.user_id ORDER BY c.resolved, c.id DESC LIMIT 200`).all()));
app.post('/api/admin/complaints/:id/resolve', A, wrap(req => { db.prepare('UPDATE complaints SET resolved = 1 WHERE id = ?').run(req.params.id); return { ok: true }; }));

// ---------------- الصفحات ----------------
const PUB = path.join(__dirname, 'public');
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), { maxAge: '7d' }));
app.use(express.static(PUB, { extensions: ['html'] }));
app.get(['/merchant', '/driver', '/admin'], (req, res) => res.sendFile(path.join(PUB, req.path.slice(1) + '.html')));
app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود' }));

// ---------------- الاتصال اللحظي ----------------
io.use((socket, next) => {
  const u = userFrom(socket.handshake.auth?.token);
  if (!u) return next(new Error('unauthorized'));
  socket.data.u = u; next();
});
io.on('connection', socket => {
  const u = socket.data.u;
  socket.join('user:' + u.id);
  if (u.role === 'admin') socket.join('admin');
  if (u.role === 'merchant') socket.join('store:' + u.store_id);
  if (u.role === 'driver') {
    const fresh = db.prepare('SELECT online FROM users WHERE id = ?').get(u.id);
    if (fresh.online) socket.join('drivers');
    socket.on('loc', p => {
      const lat = Number(p?.lat), lng = Number(p?.lng);
      if (!isFinite(lat) || !isFinite(lng)) return;
      db.prepare(`UPDATE users SET lat = ?, lng = ?, loc_at = datetime('now') WHERE id = ?`).run(lat, lng, u.id);
      for (const o of db.prepare(`SELECT id, customer_id FROM orders WHERE driver_id = ? AND status IN ${DRIVER_ACTIVE}`).all(u.id))
        io.to('user:' + o.customer_id).emit('loc', { order: o.id, lat, lng });
      io.to('admin').emit('loc', { driver: u.id, lat, lng });
    });
  }
});

// ---------------- مهام دورية ----------------
setInterval(() => {
  try {
    const tmo = SN('accept_timeout_min') || 5;
    for (const o of db.prepare(`SELECT * FROM orders WHERE status = 'placed' AND late = 0 AND updated < datetime('now', ?)`).all(`-${tmo} minutes`)) {
      setOrder(o.id, { late: 1 });
      io.to('admin').emit('alert', { id: o.id, text: `الطلب #${o.id} لم يُقبل منذ ${tmo} دقائق — اتصل بالمحل` });
    }
    for (const o of db.prepare(`SELECT * FROM orders WHERE status = 'pending_payment' AND updated < datetime('now', '-30 minutes')`).all())
      setOrder(o.id, { status: 'cancelled', reason: 'لم يكتمل الدفع' });
    const keep = SN('rx_keep_days') || 7;
    for (const o of db.prepare(`SELECT id, rx_file FROM orders WHERE rx_file IS NOT NULL AND created < datetime('now', ?)`).all(`-${keep} days`)) {
      fs.rmSync(path.join(DATA, 'rx', path.basename(o.rx_file)), { force: true });
      db.prepare('UPDATE orders SET rx_file = NULL WHERE id = ?').run(o.id);
    }
  } catch (e) { console.error(e); }
}, 30e3);

server.listen(PORT, () => {
  console.log(`\nعالباب ${VERSION} (${BUILD}) يعمل الآن`);
  console.log(`  الزبائن:  http://localhost:${PORT}/`);
  console.log(`  المحلات:  http://localhost:${PORT}/merchant`);
  console.log(`  السائقون: http://localhost:${PORT}/driver`);
  console.log(`  الإدارة:  http://localhost:${PORT}/admin`);
  console.log(`  الدفع: ${pay.MODE === 'mock' ? 'تجريبي (لا يُخصم أي مبلغ)' : 'حقيقي'}\n`);
});
