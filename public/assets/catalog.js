// Catálogo público: consoles, busca, categorias, paginação, favoritos e histórico (locais).
import { api, esc, store, enableSpatialNav, LICENSE_LABEL } from './common.js';

const $ = (s) => document.querySelector(s);
const state = { console: '', category: '', q: '', page: 1, total: 0, games: [], onlyFav: false };
const FAV_KEY = 'acrg:favorites';
const HIST_KEY = 'acrg:history';

const favorites = new Set(store.get(FAV_KEY, []));
const saveFavs = () => store.set(FAV_KEY, [...favorites]);

function supportBadge(s) {
  if (s === 'supported') return '<span class="badge badge-ok">Disponível</span>';
  if (s === 'experimental') return '<span class="badge badge-warn">Beta</span>';
  return '<span class="badge badge-muted">Em breve</span>';
}

function card(g) {
  const fav = favorites.has(g.slug);
  const cover = g.cover
    ? `<img src="${esc(g.cover)}" alt="" loading="lazy" decoding="async">`
    : `<div class="placeholder">${esc(g.title)}</div>`;
  const sub = [g.console?.name, g.category?.name, g.year].filter(Boolean).map(esc).join(' · ');
  return `
    <article class="card" data-slug="${esc(g.slug)}">
      <button class="fav" data-fav="${esc(g.slug)}" aria-pressed="${fav}" aria-label="${fav ? 'Remover dos' : 'Adicionar aos'} favoritos">${fav ? '♥' : '♡'}</button>
      <div class="cover">${cover}</div>
      <div class="meta">
        <h3>${esc(g.title)}</h3>
        <div class="sub">${sub}</div>
        <div><span class="badge badge-violet">${esc(LICENSE_LABEL[g.license_type] || g.license_type)}</span></div>
        <div class="actions"><a class="btn btn-primary" href="/play.html?id=${encodeURIComponent(g.slug)}">▶ Jogar agora</a></div>
      </div>
    </article>`;
}

function setStatus(msg, kind = '') {
  const el = $('#status');
  el.className = `notice ${kind}` + (msg ? '' : ' hidden');
  el.textContent = msg || '';
}

async function loadConsoles() {
  const { consoles } = await api('/api/consoles');
  const all = `<button class="console-tab" data-console="" aria-pressed="true">Todos</button>`;
  $('#consoles').innerHTML = all + consoles.map((c) => `
    <button class="console-tab" data-console="${esc(c.id)}" aria-pressed="false">
      ${esc(c.name)} ${supportBadge(c.support)} <small>${c.games}</small>
    </button>`).join('');
}

async function loadCategories() {
  const { categories } = await api('/api/categories');
  $('#category').insertAdjacentHTML('beforeend',
    categories.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join(''));
}

async function loadGames(append = false) {
  const params = new URLSearchParams({ page: String(state.page), size: '24' });
  if (state.console) params.set('console', state.console);
  if (state.category) params.set('category', state.category);
  if (state.q) params.set('q', state.q);
  setStatus(append ? '' : 'Carregando…');
  try {
    const data = await api(`/api/games?${params}`);
    state.total = data.total;
    state.games = append ? state.games.concat(data.games) : data.games;
    render();
  } catch (e) {
    setStatus(`Não foi possível carregar o catálogo: ${e.message}`, 'err');
  }
}

function render() {
  const list = state.onlyFav ? state.games.filter((g) => favorites.has(g.slug)) : state.games;
  setStatus('');
  $('#games').innerHTML = list.length
    ? list.map(card).join('')
    : `<div class="empty" style="grid-column:1/-1">${state.onlyFav ? 'Nenhum favorito nesta lista ainda.' : 'Nenhum jogo encontrado. O catálogo é atualizado pelo administrador.'}</div>`;
  $('#more').classList.toggle('hidden', state.onlyFav || state.games.length >= state.total);
  $('#listTitle').textContent = state.onlyFav ? 'FAVORITOS' : `BIBLIOTECA (${state.total})`;
}

function renderHistory() {
  const hist = store.get(HIST_KEY, []).slice(0, 6);
  $('#historySection').classList.toggle('hidden', !hist.length);
  $('#history').innerHTML = hist.map(card).join('');
}

let debounce;
function wire() {
  $('#consoles').addEventListener('click', (e) => {
    const b = e.target.closest('[data-console]');
    if (!b) return;
    document.querySelectorAll('.console-tab').forEach((t) => t.setAttribute('aria-pressed', String(t === b)));
    state.console = b.dataset.console;
    state.page = 1;
    loadGames();
  });
  $('#category').addEventListener('change', (e) => { state.category = e.target.value; state.page = 1; loadGames(); });
  $('#q').addEventListener('input', (e) => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.q = e.target.value.trim(); state.page = 1; loadGames(); }, 300);
  });
  $('#more').addEventListener('click', () => { state.page++; loadGames(true); });
  $('#onlyFav').addEventListener('click', (e) => {
    state.onlyFav = !state.onlyFav;
    e.currentTarget.setAttribute('aria-pressed', String(state.onlyFav));
    render();
  });
  document.addEventListener('click', (e) => {
    const f = e.target.closest('[data-fav]');
    if (!f) return;
    const slug = f.dataset.fav;
    favorites.has(slug) ? favorites.delete(slug) : favorites.add(slug);
    saveFavs();
    render();
    renderHistory();
  });
}

wire();
enableSpatialNav();
renderHistory();
Promise.all([loadConsoles(), loadCategories()]).catch((e) => setStatus(e.message, 'err'));
loadGames();
