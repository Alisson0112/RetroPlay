#!/usr/bin/env node
// Gera o valor de ADMIN_PASSWORD_HASH (PBKDF2-SHA256) e um SESSION_SECRET aleatório.
// Uso:  node scripts/hash-password.mjs            (pede a senha sem eco)
//       node scripts/hash-password.mjs "senha"    (não recomendado: fica no histórico do shell)

import { hashPassword } from '../src/lib/crypto.js';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';

async function ask(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes(prompt)) rl.output.write(s); };
  return new Promise((resolve) => rl.question(prompt, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); }));
}

const password = process.argv[2] ?? (await ask('Senha do administrador: '));
if (!password || password.length < 12) {
  console.error('A senha deve ter pelo menos 12 caracteres.');
  process.exit(1);
}

console.log('\nADMIN_PASSWORD_HASH=' + (await hashPassword(password)));
console.log('SESSION_SECRET=' + randomBytes(48).toString('base64url'));
console.log('\nProdução:  npx wrangler secret put ADMIN_PASSWORD_HASH   (cole o valor)');
console.log('           npx wrangler secret put SESSION_SECRET');
console.log('Local:     cole as duas linhas em .dev.vars');
