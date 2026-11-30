// API pública (sem cadastro): catálogo, detalhes e início de partida.

import { json, notFound, badRequest } from '../lib/http.js';
import { hmacSign } from '../lib/crypto.js';

const PAGE_SIZE_MAX = 60;

/** Campos expostos ao público — nunca chaves internas do R2. */
export function publicGame(row) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    console: { id: row.console_id, name: row.console_name },
    category: row.category_id ? { id: row.category_id, name: row.category_name, slug: row.category_slug } : null,
    year: row.year,
    developer: row.developer,
    cover: row.cover_key ? `/files/cover/${row.cover_key.split('/').slice(1).join('/')}` : null,
    rom_format: row.rom_format,
    requires_bios: !!row.requires_bios,
    license_type: row.license_type,
  };
}

const BASE_SELECT = `
  SELECT g.*, c.name AS console_name, cat.name AS category_name, cat.slug AS category_slug
  FROM games g
  JOIN consoles c ON c.id = g.console_id
  LEFT JOIN categories cat ON cat.id = g.category_id`;

export async function listConsoles(env) {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.name, c.slug, c.support, c.extensions,
            (SELECT COUNT(*) FROM games g WHERE g.console_id = c.id AND g.status = 'published') AS games
     FROM consoles c ORDER BY c.sort_order`
  ).all();
  return json({ consoles: results }, { headers: { 'Cache-Control': 'public, max-age=60' } });
}

export async function listCategories(env) {
  const { results } = await env.DB.prepare('SELECT id, name, slug FROM categories ORDER BY name').all();
  return json({ categories: results }, { headers: { 'Cache-Control': 'public, max-age=60' } });
}

export async function listGames(env, url) {
  const where = ["g.status = 'published'"];
  const params = [];
  const consoleId = url.searchParams.get('console');
  const category = url.searchParams.get('category');
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const size = Math.min(PAGE_SIZE_MAX, Math.max(1, Number.parseInt(url.searchParams.get('size') || '24', 10) || 24));

  if (consoleId) { params.push(consoleId); where.push(`g.console_id = ?${params.length}`); }
  if (category) { params.push(category); where.push(`cat.slug = ?${params.length}`); }
  if (q) {
    // Escapa curingas do LIKE para que a busca seja literal.
    params.push(`%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`);
    where.push(`(g.title LIKE ?${params.length} ESCAPE '\\' OR g.developer LIKE ?${params.length} ESCAPE '\\')`);
  }

  const whereSql = where.join(' AND ');
  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM games g LEFT JOIN categories cat ON cat.id = g.category_id WHERE ${whereSql}`
  ).bind(...params).first();

  params.push(size, (page - 1) * size);
  const { results } = await env.DB.prepare(
    `${BASE_SELECT} WHERE ${whereSql} ORDER BY g.title COLLATE NOCASE LIMIT ?${params.length - 1} OFFSET ?${params.length}`
  ).bind(...params).all();

  return json(
    { games: results.map(publicGame), page, size, total: countRow?.n ?? 0 },
    { headers: { 'Cache-Control': 'public, max-age=30' } }
  );
}

async function getPublishedGame(env, idOrSlug) {
  return env.DB.prepare(`${BASE_SELECT} WHERE (g.id = ?1 OR g.slug = ?1) AND g.status = 'published'`)
    .bind(idOrSlug).first();
}

export async function getGame(env, idOrSlug) {
  const row = await getPublishedGame(env, idOrSlug);
  if (!row) throw notFound('Jogo não encontrado.');
  return json({ game: publicGame(row) }, { headers: { 'Cache-Control': 'public, max-age=30' } });
}

/**
 * Inicia uma partida: devolve a configuração do emulador e uma URL de ROM.
 * - ROM no R2 → URL assinada e temporária servida por /files/rom/:id
 * - ROM externa → a própria URL HTTPS (precisa de CORS no servidor de origem)
 */
export async function startPlay(env, idOrSlug, origin) {
  const row = await getPublishedGame(env, idOrSlug);
  if (!row) throw notFound('Jogo não encontrado.');
  const consoleRow = await env.DB.prepare('SELECT * FROM consoles WHERE id = ?1').bind(row.console_id).first();
  if (!consoleRow?.ejs_core || consoleRow.support === 'planned') {
    throw badRequest(`${consoleRow?.name || 'Console'} ainda não está disponível para jogar.`);
  }

  let romUrl;
  if (row.rom_key) {
    const ttl = Number(env.ROM_URL_TTL_SECONDS || 1800);
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const sig = await hmacSign(env.SESSION_SECRET, 'rom', `${row.id}.${exp}`);
    // O nome do arquivo no final do caminho ajuda o EmulatorJS a detectar a extensão.
    const name = encodeURIComponent(row.rom_filename || `game.${row.rom_format || 'bin'}`);
    romUrl = `${origin}/files/rom/${row.id}/${name}?exp=${exp}&sig=${sig}`;
  } else if (row.rom_url) {
    romUrl = row.rom_url;
  } else {
    throw badRequest('Este jogo ainda não tem ROM associada.');
  }

  return json({
    game: publicGame(row),
    emulator: {
      core: consoleRow.ejs_core,
      system: consoleRow.id,
      romUrl,
      romSize: row.rom_size,
      requiresBios: !!row.requires_bios,
    },
  });
}
