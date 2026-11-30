// API administrativa (todas as rotas exigem sessão de admin, exceto login).

import { json, readJson, badRequest, notFound, conflict, tooLarge, clientIp, log } from '../lib/http.js';
import { login, requireAdmin, sessionCookie, clearSessionCookie } from '../lib/auth.js';
import {
  validateGameInput, assertPublishable, slugify, fileExtension, safeFilename,
  isValidR2Key, COVER_TYPES,
} from '../lib/validate.js';

// R2 exige que todas as partes (menos a última) tenham o MESMO tamanho, ≥ 5 MiB.
export const ROM_PART_SIZE = 10 * 1024 * 1024;

async function audit(env, request, session, action, target, details) {
  try {
    await env.DB.prepare('INSERT INTO audit_log (actor, action, target, details, ip) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(session?.sub || 'anon', action, target ?? null, details ? JSON.stringify(details) : null, clientIp(request))
      .run();
  } catch (e) {
    log('error', 'audit_failed', { action, error: String(e) });
  }
}

const ADMIN_SELECT = `
  SELECT g.*, c.name AS console_name, cat.name AS category_name
  FROM games g JOIN consoles c ON c.id = g.console_id
  LEFT JOIN categories cat ON cat.id = g.category_id`;

function adminGame(row) {
  return {
    ...row,
    requires_bios: !!row.requires_bios,
    cover: row.cover_key ? `/files/cover/${row.cover_key.split('/').slice(1).join('/')}` : null,
    has_rom: !!(row.rom_key || row.rom_url),
  };
}

async function loadGame(env, id) {
  const row = await env.DB.prepare(`${ADMIN_SELECT} WHERE g.id = ?1`).bind(id).first();
  if (!row) throw notFound('Jogo não encontrado.');
  return row;
}

async function loadConsole(env, id) {
  const c = await env.DB.prepare('SELECT * FROM consoles WHERE id = ?1').bind(id).first();
  if (!c) throw badRequest('Console inválido.', { field: 'console_id' });
  return c;
}

async function uniqueSlug(env, base, excludeId = null) {
  const root = base || 'jogo';
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const hit = await env.DB.prepare('SELECT id FROM games WHERE slug = ?1 AND id IS NOT ?2').bind(candidate, excludeId).first();
    if (!hit) return candidate;
  }
  return `${root}-${crypto.randomUUID().slice(0, 8)}`;
}

// ---------- Sessão ----------

export async function handleLogin(request, env) {
  const body = await readJson(request, 4096);
  const { token, ttl } = await login(request, env, body);
  return json({ ok: true, user: env.ADMIN_USER || 'admin' }, { headers: { 'Set-Cookie': sessionCookie(token, ttl) } });
}

export function handleLogout() {
  return json({ ok: true }, { headers: { 'Set-Cookie': clearSessionCookie() } });
}

export async function handleMe(request, env) {
  const s = await requireAdmin(request, env);
  return json({ user: s.sub, exp: s.exp });
}

// ---------- Jogos ----------

export async function adminListGames(env, url) {
  const status = url.searchParams.get('status');
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const where = [];
  const params = [];
  if (status === 'draft' || status === 'published') { params.push(status); where.push(`g.status = ?${params.length}`); }
  if (q) { params.push(`%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`); where.push(`g.title LIKE ?${params.length} ESCAPE '\\'`); }
  const sql = `${ADMIN_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY g.updated_at DESC LIMIT 500`;
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return json({ games: results.map(adminGame) });
}

export async function adminGetGame(env, id) {
  return json({ game: adminGame(await loadGame(env, id)) });
}

export async function adminCreateGame(request, env, session) {
  const input = validateGameInput(await readJson(request));
  const consoleRow = await loadConsole(env, input.console_id);
  const id = crypto.randomUUID();
  const slug = await uniqueSlug(env, input.slug || slugify(input.title));
  const game = { ...input, id, slug, rom_key: null };
  assertPublishable(game, consoleRow);

  await env.DB.prepare(
    `INSERT INTO games (id, slug, title, description, console_id, category_id, year, developer,
       rom_url, requires_bios, license_type, license_notes, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
  ).bind(id, slug, game.title, game.description, game.console_id, game.category_id, game.year, game.developer,
    game.rom_url, game.requires_bios, game.license_type, game.license_notes, game.status).run();

  await audit(env, request, session, 'game.create', id, { title: game.title, status: game.status });
  return json({ game: adminGame(await loadGame(env, id)) }, { status: 201 });
}

export async function adminUpdateGame(request, env, session, id) {
  const current = await loadGame(env, id);
  const input = validateGameInput(await readJson(request), true);
  const merged = { ...current, ...input };
  if (input.slug) merged.slug = await uniqueSlug(env, input.slug, id);
  else if (input.title && input.title !== current.title && current.status === 'draft') {
    merged.slug = await uniqueSlug(env, slugify(input.title), id); // slug só muda livremente em rascunho
  }
  if (input.rom_url) {
    merged.rom_format = fileExtension(new URL(input.rom_url).pathname) || merged.rom_format;
  }
  assertPublishable(merged, await loadConsole(env, merged.console_id));

  await env.DB.prepare(
    `UPDATE games SET slug=?2, title=?3, description=?4, console_id=?5, category_id=?6, year=?7, developer=?8,
       rom_url=?9, rom_format=?10, requires_bios=?11, license_type=?12, license_notes=?13, status=?14,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id=?1`
  ).bind(id, merged.slug, merged.title, merged.description, merged.console_id, merged.category_id, merged.year,
    merged.developer, merged.rom_url, merged.rom_format, merged.requires_bios, merged.license_type,
    merged.license_notes, merged.status).run();

  await audit(env, request, session, 'game.update', id, { fields: Object.keys(input) });
  return json({ game: adminGame(await loadGame(env, id)) });
}

export async function adminDeleteGame(request, env, session, id) {
  const game = await loadGame(env, id);
  const keys = [game.cover_key, game.rom_key].filter(Boolean);
  const { results: assets } = await env.DB.prepare('SELECT r2_key FROM game_assets WHERE game_id = ?1').bind(id).all();
  keys.push(...assets.map((a) => a.r2_key));

  await env.DB.prepare('DELETE FROM games WHERE id = ?1').bind(id).run();
  if (keys.length) await env.FILES.delete(keys); // remove arquivos órfãos do R2
  await audit(env, request, session, 'game.delete', id, { title: game.title, files: keys.length });
  return json({ ok: true });
}

// ---------- Categorias ----------

export async function adminCreateCategory(request, env, session) {
  const body = await readJson(request, 2048);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 60) throw badRequest('Nome de categoria inválido (1–60 caracteres).');
  const slug = slugify(name);
  if (!slug) throw badRequest('Nome de categoria inválido.');
  const exists = await env.DB.prepare('SELECT id FROM categories WHERE slug = ?1').bind(slug).first();
  if (exists) throw conflict('Categoria já existe.');
  const res = await env.DB.prepare('INSERT INTO categories (name, slug) VALUES (?1, ?2) RETURNING id, name, slug')
    .bind(name, slug).first();
  await audit(env, request, session, 'category.create', String(res.id), { name });
  return json({ category: res }, { status: 201 });
}

export async function adminDeleteCategory(request, env, session, id) {
  const n = Number(id);
  if (!Number.isInteger(n)) throw badRequest('ID inválido.');
  await env.DB.prepare('UPDATE games SET category_id = NULL WHERE category_id = ?1').bind(n).run();
  const r = await env.DB.prepare('DELETE FROM categories WHERE id = ?1').bind(n).run();
  if (!r.meta.changes) throw notFound('Categoria não encontrada.');
  await audit(env, request, session, 'category.delete', id);
  return json({ ok: true });
}

// ---------- Upload de capa (upload simples, arquivo pequeno) ----------

export async function adminUploadCover(request, env, session, gameId) {
  const game = await loadGame(env, gameId);
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim();
  const ext = COVER_TYPES[type];
  if (!ext) throw badRequest('Capa deve ser JPG, PNG, WEBP ou AVIF.');
  const max = Number(env.MAX_COVER_BYTES || 5 * 1024 * 1024);
  const len = Number(request.headers.get('Content-Length') || 0);
  if (!len) throw badRequest('Content-Length obrigatório.');
  if (len > max) throw tooLarge(`Capa excede ${Math.round(max / 1048576)} MB.`);

  const key = `covers/${gameId}/${crypto.randomUUID()}.${ext}`;
  await env.FILES.put(key, request.body, { httpMetadata: { contentType: type } });
  await env.DB.prepare("UPDATE games SET cover_key=?2, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1")
    .bind(gameId, key).run();
  if (game.cover_key) await env.FILES.delete(game.cover_key);
  await audit(env, request, session, 'cover.upload', gameId, { bytes: len });
  return json({ game: adminGame(await loadGame(env, gameId)) });
}

// ---------- Upload de ROM (multipart, suporta arquivos grandes de PS1) ----------

function allowedExtensions(consoleRow) {
  return consoleRow.extensions.split(',').map((e) => e.trim()).filter(Boolean);
}

export async function adminRomStart(request, env, session) {
  const body = await readJson(request, 4096);
  const game = await loadGame(env, String(body.gameId || ''));
  const consoleRow = await loadConsole(env, game.console_id);
  const filename = safeFilename(body.filename);
  const ext = fileExtension(filename);
  const size = Number(body.size);
  const max = Number(env.MAX_ROM_BYTES || 1073741824);

  if (!allowedExtensions(consoleRow).includes(ext)) {
    throw badRequest(`Extensão .${ext || '?'} não aceita para ${consoleRow.name}. Aceitas: ${consoleRow.extensions}.`);
  }
  if (!Number.isInteger(size) || size <= 0) throw badRequest('Tamanho inválido.');
  if (size > max) throw tooLarge(`ROM excede ${Math.round(max / 1048576)} MB.`);
  if (ext === 'cue' || ext === 'bin') {
    // BIN/CUE separados exigem os dois arquivos; avisamos para empacotar.
    log('info', 'rom_bin_cue_single', { gameId: game.id, ext });
  }

  const key = `roms/${game.id}/${crypto.randomUUID()}.${ext}`;
  const mpu = await env.FILES.createMultipartUpload(key, {
    httpMetadata: { contentType: 'application/octet-stream' },
    customMetadata: { filename, gameId: game.id },
  });
  await audit(env, request, session, 'rom.upload_start', game.id, { filename, size });
  return json({ key, uploadId: mpu.uploadId, partSize: ROM_PART_SIZE, parts: Math.ceil(size / ROM_PART_SIZE) });
}

export async function adminRomPart(request, env, url) {
  const key = url.searchParams.get('key');
  const uploadId = url.searchParams.get('uploadId');
  const partNumber = Number(url.searchParams.get('part'));
  if (!isValidR2Key(key, 'roms/') || !uploadId) throw badRequest('Parâmetros de upload inválidos.');
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) throw badRequest('Número de parte inválido.');
  const len = Number(request.headers.get('Content-Length') || 0);
  if (!len || len > ROM_PART_SIZE) throw badRequest(`Parte deve ter entre 1 byte e ${ROM_PART_SIZE} bytes.`);
  if (!request.body) throw badRequest('Corpo vazio.');

  const mpu = env.FILES.resumeMultipartUpload(key, uploadId);
  const part = await mpu.uploadPart(partNumber, request.body);
  return json({ partNumber: part.partNumber, etag: part.etag });
}

export async function adminRomComplete(request, env, session) {
  const body = await readJson(request, 512 * 1024);
  const game = await loadGame(env, String(body.gameId || ''));
  const { key, uploadId, parts } = body;
  if (!isValidR2Key(key, 'roms/') || !key.startsWith(`roms/${game.id}/`) || !uploadId) {
    throw badRequest('Parâmetros de upload inválidos.');
  }
  if (!Array.isArray(parts) || !parts.length) throw badRequest('Lista de partes vazia.');
  const clean = parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag || '') }))
    .filter((p) => Number.isInteger(p.partNumber) && p.etag)
    .sort((a, b) => a.partNumber - b.partNumber);
  if (clean.length !== parts.length) throw badRequest('Partes inválidas.');

  const mpu = env.FILES.resumeMultipartUpload(key, uploadId);
  const obj = await mpu.complete(clean);
  const filename = safeFilename(body.filename);
  const format = fileExtension(key);

  await env.DB.prepare(
    `UPDATE games SET rom_key=?2, rom_filename=?3, rom_format=?4, rom_size=?5, rom_url=NULL,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1`
  ).bind(game.id, key, filename, format, obj.size).run();
  if (game.rom_key && game.rom_key !== key) await env.FILES.delete(game.rom_key);

  await audit(env, request, session, 'rom.upload_complete', game.id, { filename, size: obj.size });
  return json({ game: adminGame(await loadGame(env, game.id)) });
}

export async function adminRomAbort(request, env) {
  const body = await readJson(request, 4096);
  if (!isValidR2Key(body.key, 'roms/') || !body.uploadId) throw badRequest('Parâmetros inválidos.');
  try {
    await env.FILES.resumeMultipartUpload(body.key, body.uploadId).abort();
  } catch (e) {
    log('warn', 'rom_abort_failed', { error: String(e) });
  }
  return json({ ok: true });
}

export async function adminRemoveRom(request, env, session, gameId) {
  const game = await loadGame(env, gameId);
  if (game.status === 'published') throw badRequest('Despublique o jogo (rascunho) antes de remover a ROM.');
  if (game.rom_key) await env.FILES.delete(game.rom_key);
  await env.DB.prepare(
    `UPDATE games SET rom_key=NULL, rom_filename=NULL, rom_format=NULL, rom_size=NULL, rom_url=NULL,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1`
  ).bind(gameId).run();
  await audit(env, request, session, 'rom.remove', gameId);
  return json({ game: adminGame(await loadGame(env, gameId)) });
}

export async function adminAudit(env) {
  const { results } = await env.DB.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100').all();
  return json({ entries: results });
}
