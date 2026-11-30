// Página do jogador: inicia o EmulatorJS com ROM do catálogo (URL assinada) ou arquivo local.
import { api, esc, store, enableSpatialNav } from './common.js';

// Versão fixa do EmulatorJS via CDN oficial. Para auto-hospedar, troque por '/emulatorjs/data/'.
const EJS_DATA = 'https://cdn.emulatorjs.org/stable/data/';
const CORES = { snes: 'snes9x', psx: 'pcsx_rearmed' };
const HIST_KEY = 'acrg:history';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);

function showError(msg) {
  const el = $('#msg');
  el.className = 'notice err';
  el.textContent = msg;
  $('#playerBox').classList.add('hidden');
}

function addToHistory(game) {
  const hist = store.get(HIST_KEY, []).filter((g) => g.slug !== game.slug);
  hist.unshift({ ...game, playedAt: Date.now() });
  store.set(HIST_KEY, hist.slice(0, 20));
}

let started = false;
function startEmulator({ core, romUrl, gameName, biosUrl }) {
  if (started) return; // EmulatorJS não suporta reinicializar na mesma página
  started = true;
  $('#playerBox').classList.remove('hidden');
  $('#game').innerHTML = '';

  Object.assign(window, {
    EJS_player: '#game',
    EJS_core: core,
    EJS_gameUrl: romUrl,
    EJS_gameName: gameName,
    EJS_pathtodata: EJS_DATA,
    EJS_color: '#9b5cff',
    EJS_startOnLoaded: true,
    EJS_backgroundColor: '#07070d',
  });
  if (biosUrl) window.EJS_biosUrl = biosUrl;

  const s = document.createElement('script');
  s.src = `${EJS_DATA}loader.js`;
  s.onerror = () => showError('Não foi possível carregar o emulador (CDN indisponível ou bloqueado). Verifique sua conexão.');
  document.body.appendChild(s);
}

async function playFromCatalog(id) {
  $('#info').classList.remove('hidden');
  $('#title').textContent = 'Carregando…';
  $('#playerBox').classList.remove('hidden');
  try {
    const { game, emulator } = await api(`/api/games/${encodeURIComponent(id)}/play`, { method: 'POST' });
    document.title = `${game.title} — AC Retro Games`;
    $('#title').textContent = game.title;
    $('#subtitle').innerHTML = [game.console?.name, game.developer, game.year].filter(Boolean).map(esc).join(' · ');
    if (emulator.requiresBios) {
      const el = $('#msg');
      el.className = 'notice warn';
      el.textContent = 'Este jogo pode exigir BIOS do console. Se não iniciar, use “Jogar arquivo local” com sua BIOS obtida legalmente.';
    }
    addToHistory(game);
    startEmulator({ core: emulator.core, romUrl: emulator.romUrl, gameName: game.slug });
  } catch (e) {
    $('#title').textContent = 'Não foi possível abrir o jogo';
    showError(e.message);
  }
}

function setupLocal() {
  $('#localForm').classList.remove('hidden');
  $('#localStart').addEventListener('click', () => {
    const consoleId = $('#localConsole').value;
    const file = $('#localFile').files[0];
    const bios = $('#localBios').files[0];
    if (!CORES[consoleId]) return showError('Console ainda não disponível.');
    if (!file) return showError('Escolha o arquivo do jogo.');
    $('#msg').className = 'notice hidden';
    $('#localForm').classList.add('hidden');
    $('#info').classList.remove('hidden');
    $('#title').textContent = file.name;
    startEmulator({
      core: CORES[consoleId],
      romUrl: URL.createObjectURL(file), // fica só na memória do navegador
      gameName: file.name.replace(/\.[^.]+$/, ''),
      biosUrl: bios ? URL.createObjectURL(bios) : undefined,
    });
  });
}

$('#fullscreen').addEventListener('click', () => {
  const box = $('#playerBox');
  if (document.fullscreenElement) document.exitFullscreen?.();
  else box.requestFullscreen?.().catch(() => {});
});

enableSpatialNav();
if (params.get('id')) playFromCatalog(params.get('id'));
else setupLocal();
