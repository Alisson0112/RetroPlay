// Validação e normalização de entrada (sem dependências externas).

import { badRequest } from './http.js';

export const LICENSE_TYPES = ['homebrew', 'public_domain', 'licensed', 'authorized'];
export const STATUSES = ['draft', 'published'];
export const COVER_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

export function slugify(input) {
  return String(input)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function str(v, field, { max, required = false, def = '' } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw badRequest(`Campo obrigatório: ${field}.`, { field });
    return def;
  }
  if (typeof v !== 'string') throw badRequest(`Campo ${field} deve ser texto.`, { field });
  const t = v.trim();
  if (required && !t) throw badRequest(`Campo obrigatório: ${field}.`, { field });
  if (max && t.length > max) throw badRequest(`Campo ${field} excede ${max} caracteres.`, { field });
  return t;
}

export function isHttpsUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !!u.hostname;
  } catch {
    return false;
  }
}

/**
 * Valida o payload de criação/edição de jogo.
 * @param {object} body  JSON recebido
 * @param {boolean} partial  true na edição (campos ausentes são mantidos)
 */
export function validateGameInput(body, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Corpo inválido.');
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

  if (!partial || has('title')) out.title = str(body.title, 'title', { max: 120, required: true });
  if (!partial || has('description')) out.description = str(body.description, 'description', { max: 4000 });
  if (!partial || has('developer')) out.developer = str(body.developer, 'developer', { max: 120 });
  if (!partial || has('console_id')) out.console_id = str(body.console_id, 'console_id', { max: 16, required: true });

  if (!partial || has('category_id')) {
    const c = body.category_id;
    if (c === null || c === undefined || c === '') out.category_id = null;
    else if (Number.isInteger(Number(c)) && Number(c) > 0) out.category_id = Number(c);
    else throw badRequest('category_id inválido.', { field: 'category_id' });
  }

  if (!partial || has('year')) {
    const y = body.year;
    if (y === null || y === undefined || y === '') out.year = null;
    else {
      const n = Number(y);
      if (!Number.isInteger(n) || n < 1970 || n > 2100) throw badRequest('Ano inválido.', { field: 'year' });
      out.year = n;
    }
  }

  if (!partial || has('license_type')) {
    const l = str(body.license_type, 'license_type', { required: true });
    if (!LICENSE_TYPES.includes(l)) {
      throw badRequest('Licença deve ser homebrew, public_domain, licensed ou authorized.', { field: 'license_type' });
    }
    out.license_type = l;
  }
  if (!partial || has('license_notes')) out.license_notes = str(body.license_notes, 'license_notes', { max: 1000 });

  if (!partial || has('rom_url')) {
    const u = str(body.rom_url, 'rom_url', { max: 2048 });
    if (u && !isHttpsUrl(u)) throw badRequest('rom_url deve ser uma URL HTTPS.', { field: 'rom_url' });
    out.rom_url = u || null;
  }

  if (!partial || has('requires_bios')) out.requires_bios = body.requires_bios ? 1 : 0;

  if (!partial || has('status')) {
    const s = str(body.status, 'status', { def: 'draft' });
    if (!STATUSES.includes(s)) throw badRequest('Status inválido.', { field: 'status' });
    out.status = s;
  }

  if (has('slug') && body.slug) out.slug = slugify(body.slug);
  return out;
}

/** Regras para publicar: console jogável, ROM associada e licença declarada. */
export function assertPublishable(game, consoleRow) {
  if (game.status !== 'published') return;
  if (!consoleRow || consoleRow.support === 'planned') {
    throw badRequest(`${consoleRow?.name || 'Console'} ainda não é suportado; salve como rascunho.`);
  }
  if (!game.rom_key && !game.rom_url) {
    throw badRequest('Associe uma ROM (upload ou URL) antes de publicar.');
  }
  if (!game.license_type) throw badRequest('Informe a licença/autorização antes de publicar.');
}

export function fileExtension(filename) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(String(filename || ''));
  return m ? m[1].toLowerCase() : '';
}

/** Nome de arquivo seguro para o cabeçalho Content-Disposition e exibição. */
export function safeFilename(name) {
  return String(name || 'arquivo')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .slice(0, 120);
}

export function isValidR2Key(key, prefix) {
  return typeof key === 'string' && key.startsWith(prefix) && /^[a-z]+\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{1,5}$/.test(key);
}
