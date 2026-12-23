const crypto = require('crypto');
const env = require('../config/env');

exports.generate = () => String(crypto.randomInt(100000, 1000000));

exports.hash = (pin) => crypto.createHmac('sha256', env.jwt.secret).update(pin).digest('hex');

exports.verify = (pin, expectedHash) => {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin) || typeof expectedHash !== 'string') return false;
  const actual = Buffer.from(exports.hash(pin), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
};

exports.encrypt = (pin) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', crypto.createHash('sha256').update(env.jwt.secret).digest(), iv);
  const ciphertext = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
};

exports.decrypt = ({ iv, authTag, ciphertext }) => {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    crypto.createHash('sha256').update(env.jwt.secret).digest(),
    Buffer.from(iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
};
