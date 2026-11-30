// Utilitários HTTP: respostas JSON, erros tipados, cabeçalhos de segurança e log estruturado.

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new HttpError(400, 'bad_request', msg, details);
export const unauthorized = (msg = 'Autenticação necessária.') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Acesso negado.') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'Recurso não encontrado.') => new HttpError(404, 'not_found', msg);
export const conflict = (msg) => new HttpError(409, 'conflict', msg);
export const tooLarge = (msg) => new HttpError(413, 'payload_too_large', msg);
export const tooMany = (msg, retryAfter) => {
  const e = new HttpError(429, 'too_many_requests', msg);
  e.retryAfter = retryAfter;
  return e;
};

const API_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

export function json(data, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(API_SECURITY_HEADERS)) headers.set(k, v);
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(err, requestId) {
  if (err instanceof HttpError) {
    const headers = {};
    if (err.retryAfter) headers['Retry-After'] = String(err.retryAfter);
    return json(
      { error: { code: err.code, message: err.message, details: err.details, requestId } },
      { status: err.status, headers }
    );
  }
  return json(
    { error: { code: 'internal_error', message: 'Erro interno. Tente novamente.', requestId } },
    { status: 500 }
  );
}

export async function readJson(request, maxBytes = 64 * 1024) {
  const ct = request.headers.get('Content-Type') || '';
  if (!ct.includes('application/json')) throw badRequest('Content-Type deve ser application/json.');
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) throw tooLarge('Corpo da requisição grande demais.');
  const text = await request.text();
  if (text.length > maxBytes) throw tooLarge('Corpo da requisição grande demais.');
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('JSON inválido.');
  }
}

export function clientIp(request) {
  // Em produção na Cloudflare este cabeçalho é definido pela borda e não pode ser forjado.
  return request.headers.get('CF-Connecting-IP') || '0.0.0.0';
}

export function log(level, msg, fields = {}) {
  // Logs estruturados → Workers Observability / wrangler tail.
  const line = JSON.stringify({ level, msg, ts: new Date().toISOString(), ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
