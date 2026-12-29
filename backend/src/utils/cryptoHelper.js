// backend/src/utils/cryptoHelper.js
const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const SECRET = process.env.DIGITAL_ENCRYPTION_KEY || 'bms_pos_default_key_change_in_prod_32!';
const KEY = crypto.createHash('sha256').update(String(SECRET)).digest();

const encryptJSON = (payload) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
};

const decryptJSON = (cipherText) => {
  if (!cipherText) return null;
  const [ivHex, tagHex, dataHex] = cipherText.split(':');
  const decipher = crypto.createDecipheriv(ALGORITHM, KEY, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final()
  ]);
  return JSON.parse(decrypted.toString('utf8'));
};

module.exports = { encryptJSON, decryptJSON };