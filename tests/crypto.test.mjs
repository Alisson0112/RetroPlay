import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, signToken, verifyToken, hmacSign, hmacVerify, constantTimeEqual,
} from '../src/lib/crypto.js';

const SECRET = 'x'.repeat(48);

test('hash de senha verifica a senha correta e rejeita a errada', async () => {
  const h = await hashPassword('senha-muito-forte-123', 20_000);
  assert.match(h, /^pbkdf2\$sha256\$20000\$/);
  assert.equal(await verifyPassword('senha-muito-forte-123', h), true);
  assert.equal(await verifyPassword('senha-errada', h), false);
});

test('hash malformado ou com iterações fora do limite é rejeitado', async () => {
  assert.equal(await verifyPassword('a', 'texto-puro'), false);
  assert.equal(await verifyPassword('a', 'pbkdf2$sha256$999999$AA$AA'), false);
  assert.equal(await verifyPassword('a', undefined), false);
});

test('token de sessão: válido, adulterado e expirado', async () => {
  const now = Math.floor(Date.now() / 1000);
  const t = await signToken(SECRET, { sub: 'admin', role: 'admin', exp: now + 60 });
  assert.equal((await verifyToken(SECRET, t)).sub, 'admin');

  const [h, b, s] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'admin', role: 'admin', exp: now + 999999 })).toString('base64url');
  assert.equal(await verifyToken(SECRET, `${h}.${forged}.${s}`), null);
  assert.equal(await verifyToken('y'.repeat(48), t), null);

  const old = await signToken(SECRET, { sub: 'admin', role: 'admin', exp: now - 1 });
  assert.equal(await verifyToken(SECRET, old), null);
});

test('assinatura de ROM tem domínio separado da sessão', async () => {
  const sig = await hmacSign(SECRET, 'rom', 'game.123');
  assert.equal(await hmacVerify(SECRET, 'rom', 'game.123', sig), true);
  assert.equal(await hmacVerify(SECRET, 'session', 'game.123', sig), false);
  assert.equal(await hmacVerify(SECRET, 'rom', 'game.124', sig), false);
  assert.equal(await hmacVerify(SECRET, 'rom', 'game.123', '!!!'), false);
});

test('comparação em tempo constante', () => {
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2])), false);
});
