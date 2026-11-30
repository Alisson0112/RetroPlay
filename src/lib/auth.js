// Autenticação do administrador (único papel autenticado do sistema).
// Sessão em cookie HttpOnly + Secure + SameSite=Strict, assinado com HMAC (SESSION_SECRET).
// Mutações exigem Origin igual ao host (defesa extra contra CSRF).

import { signToken, verifyToken, verifyPassword, constantTimeEqual } from './crypto.js';
import { unauthorized, forbidden, tooMany, clientIp, log } from './http.js';

export const COOKIE_NAME = '__Host-acrg_session';
const MAX_FAILURES = 5;
const WINDOW_SECONDS = 15 * 60;

const enc = new TextEncoder();

export function assertConfigured(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET ausente ou curto (mínimo 32 caracteres).');
  }
  if (!env.ADMIN_PASSWORD_HASH) throw new Error('ADMIN_PASSWORD_HASH ausente.');
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export function sessionCookie(token, maxAge) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

/** Retorna a sessão válida ou lança 401. */
export async function requireAdmin(request, env) {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) throw unauthorized();
  const session = await verifyToken(env.SESSION_SECRET, token);
  if (!session || session.role !== 'admin') throw unauthorized('Sessão inválida ou expirada.');
  return session;
}

/** Bloqueia requisições mutáveis vindas de outra origem. */
export function assertSameOrigin(request) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  const origin = request.headers.get('Origin');
  const host = new URL(request.url).host;
  if (!origin) throw forbidden('Origem ausente.');
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw forbidden('Origem inválida.');
  }
  if (originHost !== host) throw forbidden('Origem não permitida.');
}

async function recentFailures(env, ip, now) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ?1 AND success = 0 AND attempted_at > ?2'
  ).bind(ip, now - WINDOW_SECONDS).first();
  return row?.n ?? 0;
}

export async function login(request, env, { username, password }) {
  const ip = clientIp(request);
  const now = Math.floor(Date.now() / 1000);

  if ((await recentFailures(env, ip, now)) >= MAX_FAILURES) {
    log('warn', 'login_blocked', { ip });
    throw tooMany('Muitas tentativas. Aguarde 15 minutos.', WINDOW_SECONDS);
  }

  // Sempre roda o PBKDF2 (mesmo com usuário errado) para não vazar, por tempo, qual campo falhou.
  const passOk = await verifyPassword(String(password ?? ''), env.ADMIN_PASSWORD_HASH);
  const userOk = constantTimeEqual(enc.encode(String(username ?? '')), enc.encode(env.ADMIN_USER || 'admin'));
  const ok = passOk && userOk;

  await env.DB.prepare('INSERT INTO login_attempts (ip, attempted_at, success) VALUES (?1, ?2, ?3)')
    .bind(ip, now, ok ? 1 : 0).run();
  // Limpeza oportunista de registros antigos (> 1 dia).
  await env.DB.prepare('DELETE FROM login_attempts WHERE attempted_at < ?1').bind(now - 86400).run();

  if (!ok) {
    log('warn', 'login_failed', { ip });
    throw unauthorized('Usuário ou senha inválidos.');
  }

  const ttl = Number(env.SESSION_TTL_SECONDS || 28800);
  const token = await signToken(env.SESSION_SECRET, {
    sub: env.ADMIN_USER || 'admin',
    role: 'admin',
    iat: now,
    exp: now + ttl,
    jti: crypto.randomUUID(),
  });
  log('info', 'login_success', { ip });
  return { token, ttl };
}
