// AC Retro Games v0.3 — Worker principal (API + entrega de arquivos).
// A interface estática em public/ é servida pelo Workers Static Assets; este código só roda
// para /api/* e /files/* (ver run_worker_first no wrangler.jsonc).

import { json, errorResponse, notFound, HttpError, log } from './lib/http.js';
import { requireAdmin, assertSameOrigin, assertConfigured } from './lib/auth.js';
import * as pub from './routes/public.js';
import * as admin from './routes/admin.js';
import { serveCover, serveRom } from './routes/files.js';

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const m = request.method;
  let match;

  // ---------- Arquivos ----------
  if ((m === 'GET' || m === 'HEAD') && (match = path.match(/^\/files\/rom\/([0-9a-f-]{36})(?:\/[^/]+)?$/))) {
    return serveRom(request, env, match[1], url);
  }
  if (m === 'GET' && (match = path.match(/^\/files\/cover\/(.+)$/))) {
    return serveCover(request, env, match[1]);
  }

  // ---------- API pública ----------
  if (m === 'GET' && path === '/api/health') return json({ ok: true, version: '0.3.0' });
  if (m === 'GET' && path === '/api/consoles') return pub.listConsoles(env);
  if (m === 'GET' && path === '/api/categories') return pub.listCategories(env);
  if (m === 'GET' && path === '/api/games') return pub.listGames(env, url);
  if (m === 'GET' && (match = path.match(/^\/api\/games\/([a-z0-9-]{1,80})$/))) return pub.getGame(env, match[1]);
  if (m === 'POST' && (match = path.match(/^\/api\/games\/([a-z0-9-]{1,80})\/play$/))) {
    return pub.startPlay(env, match[1], url.origin);
  }

  // ---------- API administrativa ----------
  if (path.startsWith('/api/admin/')) {
    assertSameOrigin(request);
    if (m === 'POST' && path === '/api/admin/login') return admin.handleLogin(request, env);
    if (m === 'POST' && path === '/api/admin/logout') return admin.handleLogout();

    const session = await requireAdmin(request, env);
    const sub = path.slice('/api/admin'.length);

    if (m === 'GET' && sub === '/me') return json({ user: session.sub, exp: session.exp });
    if (m === 'GET' && sub === '/games') return admin.adminListGames(env, url);
    if (m === 'POST' && sub === '/games') return admin.adminCreateGame(request, env, session);
    if ((match = sub.match(/^\/games\/([0-9a-f-]{36})$/))) {
      if (m === 'GET') return admin.adminGetGame(env, match[1]);
      if (m === 'PUT') return admin.adminUpdateGame(request, env, session, match[1]);
      if (m === 'DELETE') return admin.adminDeleteGame(request, env, session, match[1]);
    }
    if (m === 'PUT' && (match = sub.match(/^\/games\/([0-9a-f-]{36})\/cover$/))) {
      return admin.adminUploadCover(request, env, session, match[1]);
    }
    if (m === 'DELETE' && (match = sub.match(/^\/games\/([0-9a-f-]{36})\/rom$/))) {
      return admin.adminRemoveRom(request, env, session, match[1]);
    }
    if (m === 'POST' && sub === '/uploads/rom/start') return admin.adminRomStart(request, env, session);
    if (m === 'PUT' && sub === '/uploads/rom/part') return admin.adminRomPart(request, env, url);
    if (m === 'POST' && sub === '/uploads/rom/complete') return admin.adminRomComplete(request, env, session);
    if (m === 'POST' && sub === '/uploads/rom/abort') return admin.adminRomAbort(request, env);
    if (m === 'POST' && sub === '/categories') return admin.adminCreateCategory(request, env, session);
    if (m === 'DELETE' && (match = sub.match(/^\/categories\/(\d+)$/))) {
      return admin.adminDeleteCategory(request, env, session, match[1]);
    }
    if (m === 'GET' && sub === '/audit') return admin.adminAudit(env);
  }

  throw notFound('Rota não encontrada.');
}

export default {
  async fetch(request, env, ctx) {
    const requestId = request.headers.get('CF-Ray') || crypto.randomUUID();
    const started = Date.now();
    try {
      assertConfigured(env);
      const res = await route(request, env, ctx);
      return res;
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      log(status >= 500 ? 'error' : 'warn', 'request_failed', {
        requestId,
        method: request.method,
        path: new URL(request.url).pathname,
        status,
        error: err instanceof HttpError ? err.code : String(err?.stack || err),
        ms: Date.now() - started,
      });
      return errorResponse(err, requestId);
    }
  },
};
