'use strict';
// Aylıq abunə kodları. Verilənlər bazası tələb olunmur: kodun içində bitmə günü və imza var.
const crypto = require('crypto');
const DAY = 86400000;

const sign = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex').slice(0, 12).toUpperCase();

function makeCode(secret, days, now = Date.now()) {
  const until = Math.floor(now / DAY) + days;
  const body = `${until.toString(36)}-${crypto.randomBytes(4).toString('hex')}`.toUpperCase();
  return `MF-${body}-${sign(secret, body)}`;
}

// Düzgün və vaxtı bitməyibsə normallaşdırılmış kodu, əks halda null qaytarır
function checkCode(secret, raw, now = Date.now()) {
  const code = String(raw ?? '').trim().toUpperCase();
  const m = /^MF-([0-9A-Z]{1,8})-([0-9A-F]{8})-([0-9A-F]{12})$/.exec(code);
  if (!m) return null;
  const expected = sign(secret, `${m[1]}-${m[2]}`);
  if (!crypto.timingSafeEqual(Buffer.from(m[3]), Buffer.from(expected))) return null;
  return parseInt(m[1], 36) >= Math.floor(now / DAY) ? code : null;
}

module.exports = { makeCode, checkCode };
