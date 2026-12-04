const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(scrypt);
// OWASP Password Storage Cheat Sheet: scrypt N=2^17, r=8, p=1 (128 MiB).
const cost = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const format = /^scrypt\$131072\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/;
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = value => value.length <= 254 && /^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/.test(value);
const validPassword = value => typeof value === 'string' && value.length >= 15 && value.length <= 128 && !value.includes('\0');

async function hashPassword(password) {
  if (!validPassword(password)) throw new Error('Use a unique password between 15 and 128 characters.');
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, cost);
  return `scrypt$131072$8$1$${salt}$${key.toString('hex')}`;
}
async function verifyPassword(password, saved) {
  if (typeof password !== 'string' || password.length > 128 || password.includes('\0')) return false;
  const parts = typeof saved === 'string' && saved.match(format);
  const key = await derive(password, parts ? parts[1] : '0'.repeat(32), 64, cost);
  return timingSafeEqual(key, Buffer.from(parts ? parts[2] : '0'.repeat(128), 'hex')) && Boolean(parts);
}
module.exports = { hashPassword, verifyPassword, normalizeEmail, validEmail, validPassword };
