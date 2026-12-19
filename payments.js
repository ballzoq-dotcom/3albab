// طبقة الدفع الإلكتروني
// -----------------------------------------------------------------------------
// المشروع يعمل الآن بوضع "تجريبي" (PAY_MODE=mock): صفحة دفع وهمية لا تخصم أي مبلغ،
// حتى تكتمل إجراءات التعاقد مع بوابة دفع أردنية (تطلب سجلًا تجاريًا وحسابًا بنكيًا باسم المنشأة).
//
// عند التعاقد مع البوابة:
//   1) ضع بياناتها في ملف .env (PAY_MODE=live و PAY_API_KEY و PAY_SECRET و PAY_BASE_URL ...).
//   2) اكتب داخل createSession() طلب إنشاء "جلسة دفع" حسب توثيق البوابة، وأرجع رابط صفحة الدفع.
//   3) اجعل البوابة ترسل إشعار نجاح الدفع (Webhook) إلى المسار /pay/webhook،
//      وتحقق من توقيعه داخل verifyWebhook()، ثم استدعِ onPaid(orderId, kind, amount, ref).
// كل الحسابات (المبلغ، العمولة، أجرة السائق) تُحسب في الخادم، ولا يُقبل أي مبلغ من المتصفح.
// -----------------------------------------------------------------------------
const crypto = require('crypto');

const MODE = process.env.PAY_MODE || 'mock';

function makeToken(secret, data) {
  const b = Buffer.from(JSON.stringify(data)).toString('base64url');
  return b + '.' + crypto.createHmac('sha256', secret).update('pay:' + b).digest('base64url');
}
function readToken(secret, t) {
  const [b, s] = String(t || '').split('.');
  if (!b || !s) return null;
  const e = crypto.createHmac('sha256', secret).update('pay:' + b).digest('base64url');
  if (e.length !== s.length || !crypto.timingSafeEqual(Buffer.from(e), Buffer.from(s))) return null;
  const d = JSON.parse(Buffer.from(b, 'base64url').toString());
  if (d.exp < Date.now()) return null;
  return d;
}

function createSession(secret, { orderId, kind, amount }) {
  if (MODE === 'mock') {
    const t = makeToken(secret, { orderId, kind, amount, exp: Date.now() + 20 * 60 * 1000 });
    return { url: '/pay/' + t };
  }
  // TODO: الربط مع بوابة الدفع الحقيقية هنا
  throw new Error('بوابة الدفع غير مربوطة بعد. اضبط PAY_MODE=mock أو أكمل الربط في payments.js');
}

function verifyWebhook(/* req */) {
  // TODO: تحقق من توقيع البوابة وأرجع { orderId, kind, amount, ref } أو null
  return null;
}

module.exports = { MODE, createSession, readToken, verifyWebhook };
