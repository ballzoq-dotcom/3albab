// قاعدة البيانات — SQLite المدمجة في Node.js (بدون برامج إضافية)
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA = path.join(__dirname, 'data');
fs.mkdirSync(path.join(DATA, 'rx'), { recursive: true });
const FILE = path.join(DATA, '3albab.db');

if (process.argv.includes('--reset') && fs.existsSync(FILE)) {
  for (const f of [FILE, FILE + '-wal', FILE + '-shm']) fs.rmSync(f, { force: true });
  console.log('تم حذف قاعدة البيانات، وستُنشأ من جديد بالبيانات التجريبية.');
}

const db = new DatabaseSync(FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, cat TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
  phone TEXT DEFAULT '', descr TEXT DEFAULT '', open INTEGER DEFAULT 1, active INTEGER DEFAULT 1,
  commission REAL, prep_min INTEGER DEFAULT 15, rating_sum INTEGER DEFAULT 0, rating_cnt INTEGER DEFAULT 0,
  created TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL, price REAL NOT NULL, section TEXT DEFAULT '', descr TEXT DEFAULT '',
  available INTEGER DEFAULT 1, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, role TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, pass TEXT NOT NULL,
  store_id INTEGER REFERENCES stores(id), active INTEGER DEFAULT 1,
  online INTEGER DEFAULT 0, lat REAL, lng REAL, loc_at TEXT,
  rating_sum INTEGER DEFAULT 0, rating_cnt INTEGER DEFAULT 0,
  home_lat REAL, home_lng REAL, home_note TEXT DEFAULT '',
  created TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES users(id), store_id INTEGER NOT NULL REFERENCES stores(id),
  driver_id INTEGER REFERENCES users(id), status TEXT NOT NULL, items TEXT NOT NULL,
  subtotal REAL NOT NULL, rx_price REAL DEFAULT 0, fee REAL NOT NULL, driver_fee REAL NOT NULL, commission REAL NOT NULL,
  commission_pct REAL NOT NULL, tip REAL DEFAULT 0, tip_status TEXT DEFAULT '', total REAL NOT NULL, zone TEXT DEFAULT '',
  distance INTEGER DEFAULT 0, pay_method TEXT NOT NULL, pay_status TEXT NOT NULL, pay_ref TEXT DEFAULT '',
  lat REAL NOT NULL, lng REAL NOT NULL, note TEXT DEFAULT '', phone TEXT DEFAULT '',
  rx_file TEXT, has_rx INTEGER DEFAULT 0, prep_min INTEGER DEFAULT 0, reason TEXT DEFAULT '', late INTEGER DEFAULT 0,
  store_rating INTEGER, driver_rating INTEGER, rating_note TEXT DEFAULT '', settled INTEGER DEFAULT 0,
  created TEXT DEFAULT (datetime('now')), accepted_at TEXT, assigned_at TEXT, picked_at TEXT, delivered_at TEXT, updated TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS ix_orders_created ON orders(created);
CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY, order_id INTEGER, user_id INTEGER NOT NULL, text TEXT NOT NULL, resolved INTEGER DEFAULT 0,
  created TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS settlements (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref_id INTEGER NOT NULL, day TEXT NOT NULL, amount REAL NOT NULL,
  created TEXT DEFAULT (datetime('now')), UNIQUE(kind, ref_id, day));
`);

// ترقية قاعدة بيانات قديمة: إضافة الأعمدة الجديدة إن لم تكن موجودة
const ocols = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
if (!ocols.includes('delivery_code')) db.exec('ALTER TABLE orders ADD COLUMN delivery_code TEXT');
if (!ocols.includes('code_tries')) db.exec('ALTER TABLE orders ADD COLUMN code_tries INTEGER DEFAULT 0');

const DEFAULTS = {
  app_name: 'عالباب',
  town: 'الطرة',
  center_lat: '32.6390', center_lng: '35.9880',
  commission_pct: '7',
  zones: JSON.stringify([
    { name: 'منطقة 1', max: 800, fee: 1.0, driver: 0.75 },
    { name: 'منطقة 2', max: 1600, fee: 1.25, driver: 1.0 },
    { name: 'منطقة 3', max: 4000, fee: 1.5, driver: 1.0 }
  ]),
  max_distance: '4000',
  dispatch: 'offer',            // offer = العرض على كل السائقين المتاحين، manual = المدير يوزّع
  accept_timeout_min: '5',
  pay_card: '1', pay_cliq: '1', pay_cash: '1',
  cliq_alias: '3ALBAB',
  min_order: '1',
  support_phone: '',
  rx_keep_days: '7'
};
const insS = db.prepare('INSERT OR IGNORE INTO settings (k, v) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULTS)) insS.run(k, v);

function hashPass(p) {
  const s = crypto.randomBytes(16).toString('hex');
  return s + ':' + crypto.scryptSync(String(p), s, 32).toString('hex');
}
function checkPass(p, h) {
  const [s, k] = String(h).split(':');
  if (!s || !k) return false;
  const d = crypto.scryptSync(String(p), s, 32);
  const kb = Buffer.from(k, 'hex');
  return kb.length === d.length && crypto.timingSafeEqual(d, kb);
}

// ---------- بيانات أولية: محلات الطرة الحقيقية (من خرائط Google، تحديث 19-12-2026) ----------
const SEED_STORES = [
  ['مطعم باقة الحطب', 'r', 32.6385958, 35.9872282, '0791203173'],
  ['مطعم زكريا', 'r', 32.6391403, 35.9859511, '0780100999'],
  ['مطعم زين', 'r', 32.6389152, 35.990873, '0788821214'],
  ['مطعم أنوار المدينة', 'r', 32.6377015, 35.9872788, ''],
  ['شاورما باش', 'r', 32.6389418, 35.9851974, ''],
  ['صيدلية الراحة', 'p', 32.6392097, 35.9905501, ''],
  ['صيدلية اليازية', 'p', 32.6393934, 35.9879696, '0795677747'],
  ['صيدلية سرايا', 'p', 32.6389246, 35.985697, '0790844869'],
  ['سوبرماركت عطية', 'm', 32.6374234, 35.9874602, '0797433455'],
  ['سوبرماركت عطية 2', 'm', 32.6387808, 35.9859531, ''],
  ['سوبرماركت الراشد', 'm', 32.640417, 35.982753, ''],
  ['سوبرماركت الوفاء', 'm', 32.6287242, 35.9932996, ''],
  ['مخبز أنوار المدينة', 'b', 32.6377272, 35.9872406, '0789216681'],
  ['مخبز الليث', 'b', 32.6394209, 35.9907784, '0786037915'],
  ['فرن أبو حسام', 'b', 32.6420067, 35.9890829, '']
];
// الأصناف والأسعار أمثلة للعرض، تُستبدل بقائمة كل محل الحقيقية من لوحة المدير
const SEED_MENU = {
  r: [['شاورما', 'سندويش شاورما دجاج', 1.25], ['شاورما', 'وجبة شاورما عربي', 2.75], ['بروستد', 'وجبة بروستد 4 قطع', 3.5],
      ['سندويشات', 'سندويش زنجر', 1.75], ['إضافات', 'بطاطا مقلية', 0.75], ['مشروبات', 'مشروب غازي', 0.5]],
  p: [['أطفال', 'حفاضات أطفال (عبوة)', 6.5], ['أطفال', 'حليب أطفال', 8], ['عناية', 'معقّم يدين', 1.5],
      ['عناية', 'كريم مرطّب', 3.25], ['عناية', 'واقي شمس', 7], ['عناية', 'مناديل مبللة', 1.25]],
  m: [['مخبوزات', 'خبز عربي (ربطة)', 0.35], ['ألبان', 'حليب طازج لتر', 1.1], ['ألبان', 'بيض طبق 30', 3.25],
      ['مواد تموينية', 'أرز 4 كغ', 5.5], ['مواد تموينية', 'زيت دوار الشمس 1.8 لتر', 3.4], ['مشروبات', 'مياه 6 عبوات', 1.5]],
  b: [['خبز', 'خبز عربي (ربطة)', 0.35], ['معجنات', 'منقوشة زعتر', 0.35], ['معجنات', 'منقوشة جبنة', 0.5],
      ['خبز', 'كعك بسمسم', 0.25], ['معجنات', 'معجنات مشكلة كيلو', 3], ['حلويات', 'كنافة قطعة', 1.25]]
};

function seed() {
  const n = db.prepare('SELECT COUNT(*) c FROM stores').get().c;
  if (n > 0) return;
  const insStore = db.prepare('INSERT INTO stores (name, cat, lat, lng, phone, descr) VALUES (?, ?, ?, ?, ?, ?)');
  const insItem = db.prepare('INSERT INTO items (store_id, section, name, price, sort, descr) VALUES (?, ?, ?, ?, ?, ?)');
  for (const [name, cat, lat, lng, phone] of SEED_STORES) {
    const id = insStore.run(name, cat, lat, lng, phone, 'الأصناف والأسعار أمثلة للعرض').lastInsertRowid;
    SEED_MENU[cat].forEach(([sec, iname, price], i) => insItem.run(id, sec, iname, price, i, ''));
  }
  const insUser = db.prepare('INSERT INTO users (role, name, phone, pass, store_id) VALUES (?, ?, ?, ?, ?)');
  const adminPhone = process.env.ADMIN_PHONE || '0790000000';
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
  insUser.run('admin', 'المدير', adminPhone, hashPass(adminPass), null);
  // حسابات تجريبية للاختبار — عطّلها من لوحة المدير قبل الإطلاق
  insUser.run('merchant', 'كاشير باقة الحطب (تجريبي)', '0790000101', hashPass('1234'), 1);
  insUser.run('merchant', 'صيدلي اليازية (تجريبي)', '0790000107', hashPass('1234'), 7);
  insUser.run('merchant', 'كاشير سوبرماركت عطية (تجريبي)', '0790000109', hashPass('1234'), 9);
  insUser.run('driver', 'خالد (سائق تجريبي)', '0790000201', hashPass('1234'), null);
  insUser.run('driver', 'سامر (سائق تجريبي)', '0790000202', hashPass('1234'), null);
  insUser.run('customer', 'زبون تجريبي', '0790000301', hashPass('1234'), null);
  console.log('أُنشئت البيانات الأولية: 15 محلًا في الطرة + حسابات تجريبية (انظر README).');
}
seed();

module.exports = { db, hashPass, checkPass, DATA };
