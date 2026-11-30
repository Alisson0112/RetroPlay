// Entrega de arquivos do R2: capas (públicas, com cache) e ROMs (URL assinada + Range).

import { hmacVerify } from '../lib/crypto.js';
import { forbidden, notFound } from '../lib/http.js';

function objectHeaders(obj) {
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set('ETag', obj.httpEtag);
  h.set('Accept-Ranges', 'bytes');
  h.set('X-Content-Type-Options', 'nosniff');
  return h;
}

function withRange(obj, h, status) {
  if (obj.range && 'offset' in obj.range) {
    const start = obj.range.offset ?? 0;
    const end = start + (obj.range.length ?? obj.size - start) - 1;
    h.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
    h.set('Content-Length', String(end - start + 1));
    return 206;
  }
  h.set('Content-Length', String(obj.size));
  return status;
}

export async function serveCover(request, env, rest) {
  // rest = "<gameId>/<uuid>.<ext>"
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|avif)$/.test(rest)) throw notFound();
  const obj = await env.FILES.get(`covers/${rest}`, { onlyIf: request.headers });
  if (!obj) throw notFound();
  const h = objectHeaders(obj);
  // Chave imutável (UUID novo a cada troca de capa) → cache longo é seguro.
  h.set('Cache-Control', 'public, max-age=31536000, immutable');
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  return new Response(obj.body, { status: 200, headers: h });
}

export async function serveRom(request, env, gameId, url) {
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') || '';
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(exp) || exp < now) throw forbidden('Link expirado. Abra o jogo novamente.');
  if (!(await hmacVerify(env.SESSION_SECRET, 'rom', `${gameId}.${exp}`, sig))) throw forbidden('Assinatura inválida.');

  const game = await env.DB.prepare("SELECT rom_key, rom_filename FROM games WHERE id = ?1 AND status = 'published'")
    .bind(gameId).first();
  if (!game?.rom_key) throw notFound();

  const obj = await env.FILES.get(game.rom_key, { range: request.headers, onlyIf: request.headers });
  if (!obj) throw notFound();
  const h = objectHeaders(obj);
  h.set('Content-Type', 'application/octet-stream');
  h.set('Cache-Control', 'private, max-age=600');
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  const status = withRange(obj, h, 200);
  if (request.method === 'HEAD') return new Response(null, { status, headers: h });
  return new Response(obj.body, { status, headers: h });
}
