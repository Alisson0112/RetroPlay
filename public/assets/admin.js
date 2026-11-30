// Painel administrativo: login, CRUD de jogos/categorias, upload de capa e ROM (multipart R2).
import { api, esc, toast, formatBytes, LICENSE_LABEL } from './common.js';

const $ = (s) => document.querySelector(s);
const state = { consoles: [], categories: [], editing: null };

// ---------- Sessão ----------
async function checkSession() {
  try {
    await api('/api/admin/me');
    showApp();
  } catch {
    showLogin();
  }
}

function showLogin() {
  $('#loginView').classList.remove('hidden');
  $('#appView').classList.add('hidden');
  $('#logout').classList.add('hidden');
}

async function showApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  $('#logout').classList.remove('hidden');
  await loadRefs();
  showTab('games');
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  $('#loginMsg').classList.add('hidden');
  try {
    await api('/api/admin/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
    e.target.reset();
    showApp();
  } catch (err) {
    $('#loginMsg').textContent = err.message;
    $('#loginMsg').classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

/** Encaminha 401 de qualquer chamada para a tela de login. */
async function guarded(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.status === 401) { toast('Sessão expirada. Entre novamente.', true); showLogin(); }
    else toast(e.message, true);
    throw e;
  }
}

// ---------- Abas ----------
function showTab(name) {
  for (const t of ['games', 'editor', 'categories', 'audit']) $(`#tab-${t}`).classList.toggle('hidden', t !== name);
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  if (name === 'games') loadGames();
  if (name === 'categories') renderCategories();
  if (name === 'audit') loadAudit();
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

// ---------- Referências ----------
async function loadRefs() {
  const [{ consoles }, { categories }] = await Promise.all([api('/api/consoles'), api('/api/categories')]);
  state.consoles = consoles;
  state.categories = categories;
  $('#consoleSelect').innerHTML = consoles.map((c) =>
    `<option value="${esc(c.id)}">${esc(c.name)}${c.support === 'planned' ? ' (em breve — só rascunho)' : c.support === 'experimental' ? ' (beta)' : ''}</option>`).join('');
  $('#categorySelect').innerHTML = '<option value="">— sem categoria —</option>' +
    categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
}

// ---------- Lista de jogos ----------
let qTimer;
$('#adminQ').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(loadGames, 300); });
$('#adminStatus').addEventListener('change', loadGames);

async function loadGames() {
  const p = new URLSearchParams();
  if ($('#adminQ').value.trim()) p.set('q', $('#adminQ').value.trim());
  if ($('#adminStatus').value) p.set('status', $('#adminStatus').value);
  const { games } = await guarded(() => api(`/api/admin/games?${p}`));
  $('#gameList').innerHTML = games.length ? games.map((g) => `
    <div class="list-item">
      ${g.cover ? `<img src="${esc(g.cover)}" alt="">` : '<div class="thumb"></div>'}
      <div>
        <h3>${esc(g.title)}</h3>
        <div class="sub">
          <span class="badge ${g.status === 'published' ? 'badge-ok' : 'badge-muted'}">${g.status === 'published' ? 'Publicado' : 'Rascunho'}</span>
          <span>${esc(g.console_name)}</span>
          ${g.category_name ? `<span>· ${esc(g.category_name)}</span>` : ''}
          <span>· ${esc(LICENSE_LABEL[g.license_type])}</span>
          ${g.has_rom ? `<span>· ROM ${g.rom_size ? formatBytes(g.rom_size) : 'externa'}</span>` : '<span class="badge badge-warn">sem ROM</span>'}
        </div>
      </div>
      <button class="btn btn-sm" data-edit="${esc(g.id)}">Editar</button>
    </div>`).join('') : '<div class="empty">Nenhum jogo cadastrado. Toque em “+ Novo jogo”.</div>';
}

$('#gameList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-edit]');
  if (!b) return;
  const { game } = await guarded(() => api(`/api/admin/games/${b.dataset.edit}`));
  openEditor(game);
});

// ---------- Editor ----------
$('#newGame').addEventListener('click', () => openEditor(null));
$('#cancelEdit').addEventListener('click', () => showTab('games'));

function openEditor(game) {
  state.editing = game;
  showTab('editor');
  const f = $('#gameForm');
  f.reset();
  $('#formMsg').classList.add('hidden');
  $('#editorTitle').textContent = game ? `Editar: ${game.title}` : 'Novo jogo';
  $('#deleteGame').classList.toggle('hidden', !game);
  $('#uploads').classList.toggle('hidden', !game);
  if (game) {
    for (const k of ['title', 'console_id', 'year', 'developer', 'description', 'license_type', 'license_notes', 'rom_url', 'status']) {
      if (f.elements[k]) f.elements[k].value = game[k] ?? '';
    }
    f.elements.category_id.value = game.category_id ?? '';
    f.elements.requires_bios.checked = !!game.requires_bios;
    renderUploads(game);
  }
  f.elements.title.focus();
}

function formPayload() {
  const f = $('#gameForm');
  const v = (k) => f.elements[k].value.trim();
  return {
    title: v('title'), console_id: v('console_id'), category_id: v('category_id') || null,
    year: v('year') || null, developer: v('developer'), description: v('description'),
    license_type: v('license_type'), license_notes: v('license_notes'), rom_url: v('rom_url') || null,
    requires_bios: f.elements.requires_bios.checked, status: v('status'),
  };
}

$('#gameForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = formPayload();
  if (!payload.title) return showFormError('Informe o título.');
  $('#saveBtn').disabled = true;
  try {
    const { game } = state.editing
      ? await api(`/api/admin/games/${state.editing.id}`, { method: 'PUT', body: payload })
      : await api('/api/admin/games', { method: 'POST', body: payload });
    const wasNew = !state.editing;
    toast(wasNew ? 'Jogo criado. Agora envie a capa e a ROM.' : 'Alterações salvas.');
    openEditor(game);
  } catch (err) {
    if (err.status === 401) { showLogin(); return; }
    showFormError(err.message);
  } finally {
    $('#saveBtn').disabled = false;
  }
});

function showFormError(msg) {
  $('#formMsg').textContent = msg;
  $('#formMsg').classList.remove('hidden');
}

$('#deleteGame').addEventListener('click', async () => {
  const g = state.editing;
  if (!g || !confirm(`Excluir "${g.title}" e seus arquivos? Isso não pode ser desfeito.`)) return;
  await guarded(() => api(`/api/admin/games/${g.id}`, { method: 'DELETE' }));
  toast('Jogo excluído.');
  showTab('games');
});

// ---------- Uploads ----------
function renderUploads(game) {
  $('#coverPreview').src = game.cover || '';
  $('#coverPreview').style.visibility = game.cover ? 'visible' : 'hidden';
  $('#romInfo').textContent = game.rom_key
    ? `Atual: ${game.rom_filename} (${formatBytes(game.rom_size)})`
    : game.rom_url ? `Usando URL externa: ${game.rom_url}` : 'Nenhuma ROM associada.';
  $('#romRemove').classList.toggle('hidden', !(game.rom_key || game.rom_url));
}

$('#coverUpload').addEventListener('click', async () => {
  const file = $('#coverFile').files[0];
  if (!file) return toast('Escolha uma imagem.', true);
  if (file.size > 5 * 1024 * 1024) return toast('Imagem acima de 5 MB.', true);
  const btn = $('#coverUpload');
  btn.disabled = true;
  try {
    const { game } = await guarded(() => api(`/api/admin/games/${state.editing.id}/cover`, {
      method: 'PUT', body: file, headers: { 'Content-Type': file.type },
    }));
    state.editing = game;
    renderUploads(game);
    toast('Capa atualizada.');
  } finally {
    btn.disabled = false;
  }
});

async function putPartWithRetry(url, blob, attempts = 4) {
  for (let i = 1; ; i++) {
    try {
      return await api(url, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
    } catch (e) {
      if (i >= attempts || e.status === 401 || e.status === 400) throw e;
      await new Promise((r) => setTimeout(r, 800 * 2 ** i)); // backoff exponencial
    }
  }
}

$('#romUpload').addEventListener('click', async () => {
  const file = $('#romFile').files[0];
  if (!file) return toast('Escolha o arquivo da ROM.', true);
  const btn = $('#romUpload');
  const bar = $('#romProgress');
  btn.disabled = true;
  bar.classList.remove('hidden');
  bar.firstElementChild.style.width = '0%';
  let session;
  try {
    session = await guarded(() => api('/api/admin/uploads/rom/start', {
      method: 'POST', body: { gameId: state.editing.id, filename: file.name, size: file.size },
    }));
    const { key, uploadId, partSize, parts: total } = session;
    const results = new Array(total);
    let next = 0, done = 0;

    // 3 envios em paralelo: bom equilíbrio entre velocidade e estabilidade em redes móveis.
    async function worker() {
      while (next < total) {
        const idx = next++;
        const blob = file.slice(idx * partSize, Math.min(file.size, (idx + 1) * partSize));
        const q = new URLSearchParams({ key, uploadId, part: String(idx + 1) });
        results[idx] = await putPartWithRetry(`/api/admin/uploads/rom/part?${q}`, blob);
        done++;
        bar.firstElementChild.style.width = `${Math.round((done / total) * 100)}%`;
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, total) }, worker));

    const { game } = await api('/api/admin/uploads/rom/complete', {
      method: 'POST', body: { gameId: state.editing.id, key, uploadId, filename: file.name, parts: results },
    });
    state.editing = game;
    renderUploads(game);
    toast('ROM enviada. Mude o status para “Publicado” e salve para exibir no catálogo.');
  } catch (e) {
    if (session) api('/api/admin/uploads/rom/abort', { method: 'POST', body: { key: session.key, uploadId: session.uploadId } }).catch(() => {});
    if (e.status !== 401) toast(`Falha no envio: ${e.message}`, true);
  } finally {
    btn.disabled = false;
    setTimeout(() => bar.classList.add('hidden'), 1200);
  }
});

$('#romRemove').addEventListener('click', async () => {
  if (!confirm('Remover a ROM deste jogo?')) return;
  const { game } = await guarded(() => api(`/api/admin/games/${state.editing.id}/rom`, { method: 'DELETE' }));
  state.editing = game;
  openEditor(game);
  toast('ROM removida.');
});

// ---------- Categorias ----------
function renderCategories() {
  $('#catList').innerHTML = state.categories.map((c) => `
    <div class="list-item" style="grid-template-columns:1fr auto">
      <div><h3>${esc(c.name)}</h3><div class="sub">${esc(c.slug)}</div></div>
      <button class="btn btn-sm btn-danger" data-delcat="${c.id}">Excluir</button>
    </div>`).join('');
}

$('#catForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = e.target.elements.name.value.trim();
  if (!name) return;
  await guarded(() => api('/api/admin/categories', { method: 'POST', body: { name } }));
  e.target.reset();
  await loadRefs();
  renderCategories();
});

$('#catList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-delcat]');
  if (!b || !confirm('Excluir categoria? Os jogos ficarão sem categoria.')) return;
  await guarded(() => api(`/api/admin/categories/${b.dataset.delcat}`, { method: 'DELETE' }));
  await loadRefs();
  renderCategories();
});

// ---------- Auditoria ----------
async function loadAudit() {
  const { entries } = await guarded(() => api('/api/admin/audit'));
  $('#auditList').innerHTML = entries.map((a) => `
    <div class="list-item" style="grid-template-columns:1fr">
      <div><h3>${esc(a.action)}</h3>
      <div class="sub">${esc(new Date(a.created_at).toLocaleString('pt-BR'))} · ${esc(a.actor)} · ${esc(a.ip || '')}</div></div>
    </div>`).join('') || '<div class="empty">Sem atividade.</div>';
}

checkSession();
