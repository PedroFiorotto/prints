// ============================================================================
// CLOUD PRINTS — INTERFACE, ANIMAÇÕES, HORAS JOGADAS & GALERIA AVANÇADA
// ============================================================================

import {
  USER_FIREBASE_CONFIG,
  GAME_STATUSES,
  PRINT_TAGS,
  normalizeHours,
  normalizeWhiteboardRecord,
  generateZeldaCover,
  generateCloudCover,
  compressImageFile,
  parseFirebaseConfigInput,
  createStore
} from './storage.js';

// ============================================================================
// 1. CONSTANTES DE UI & ESTADO LOCAL DE VISUALIZAÇÃO
// ============================================================================

const GALLERY_SORT_STORAGE_KEY = 'cloud_prints_gallery_sort';
const SLIDESHOW_INTERVAL_MS = 3500;

const WB_WIRE_COLORS = [
  { hex: '#f37335', name: 'Laranja' },
  { hex: '#ef4444', name: 'Vermelho' },
  { hex: '#20b2aa', name: 'Turquesa' },
  { hex: '#f7c548', name: 'Ouro' },
  { hex: '#c084fc', name: 'Roxo' }
];

const WB_NOTE_THEMES = [
  { key: 'yellow', label: 'Amarelo', hex: '#fef08a' },
  { key: 'cream', label: 'Creme', hex: '#f7ebd5' },
  { key: 'teal', label: 'Turquesa', hex: '#99f6e4' },
  { key: 'orange', label: 'Laranja', hex: '#fed7aa' },
  { key: 'purple', label: 'Lilás', hex: '#e9d5ff' }
];

const TAG_ICONS = {
  GAMEPLAY: '🎮',
  BOSS: '💀',
  PAISAGEM: '🌄',
  CONQUISTA: '🏆',
  'HISTÓRIA': '📖',
  'ENGRAÇADO': '😂',
  'BUG/GLITCH': '👾'
};

const MASCOT_TIPS = [
  'WOOF! Abra a 🕸️ WHITEBOARD INFINITA para interconectar pistas das suas prints!',
  'Use ☑ EDITAR EM MASSA na galeria para renomear e categorizar várias prints de uma vez!',
  'Cole prints direto com CTRL+V na galeria ou dentro da Whiteboard!',
  'Quantas horas você jogou hoje? Use +0.5h ou +1h! ⏱',
  'DICA: Na Whiteboard, aperte C para marcar pontos exatos dentro das prints! 📍',
  'Gere um 🪪 CARD VERTICAL 9:16 do jogo para postar nos Stories ou Status!',
  'Abra 📊 ESTATÍSTICAS para ver seu Top 5 mais jogados!',
  'Use o Link Mágico em CLOUD_SYNC.EXE p/ conectar o celular! ☁️'
];

let appState = {
  gamesList: [],
  screenshotsList: [],
  storageMode: 'local',
  activeCloudConfig: null,
  isSyncingPrints: false
};

let currentGameId = null;
let gameActiveTab = 'gallery'; // 'gallery' | 'whiteboard'
let libraryFilter = 'ALL';
let librarySort = 'recent';
let librarySearchQuery = '';

let galleryOnlyFavorites = false;
let galleryTagFilter = 'ALL';
let gallerySearchQuery = '';
let gallerySort = 'newest';

// Estado da Edição em Massa de Prints (GALERIA_PRINTS.EXE)
let bulkEditMode = false;
let bulkSelectedIds = new Set();
let bulkLastClickedIndex = null;

try {
  const savedSort = localStorage.getItem(GALLERY_SORT_STORAGE_KEY);
  if (savedSort) gallerySort = savedSort;
} catch (_) {}

let currentFilteredScreenshots = [];
let currentViewerIndex = 0;
let currentViewerShotId = null;
let isViewerZoomed = false;
let slideshowTimer = null;

// Estado Interativo da Whiteboard Infinita
const WB_DRAW_TOOLS = new Set(['pen', 'highlighter', 'rect', 'circle']);
const SESSION_STORAGE_KEY = 'cloud_prints_active_session';

let wbLoadedGameId = null;
let wbWorking = {
  nodes: [],
  pins: [],
  edges: [],
  strokes: [],
  viewport: { panX: 60, panY: 60, zoom: 1 },
  updatedAt: 0
};
let wbTool = 'select'; // 'select' | 'connect' | 'note' | 'pen' | 'highlighter' | 'rect' | 'circle' | 'eraser'
let wbActiveColor = '#f37335';
let wbDrawSize = 5;
let wbActiveStrokeDraft = null;
let wbLineStyle = 'curve'; // 'curve' | 'straight'
let wbLineDashed = false;
let wbLineDirected = true;
let wbDrawerOpen = true;
let wbIsFullscreen = false;
let wbSelection = null; // { type: 'node' | 'pin' | 'edge', id: string }
let wbConnectingFromPinId = null;
let wbDraftCursorWorld = null;
let wbIsInteracting = false;
let wbSpacePressed = false;
let wbSaveDebounceTimer = null;
let wbLastLocalUpdatedAt = 0;
let wbLastLocalMutationAt = 0;

// Feature 3: Cronômetro de Sessão Ao Vivo (SESSION_TIMER.EXE)
let activeSession = null; // { gameId, gameName, accumulatedMs, startedAtMs, isPaused }
let sessionTickTimer = null;

// Feature 1B: Anotação Direta na Print (ANNOTATE.EXE)
let annShot = null;
let annBaseImage = null;
let annStrokes = [];
let annDraftStroke = null;
let annTool = 'pen';
let annColor = '#f37335';
let annSize = 6;

let uploadQueue = []; // [{ uid, file, previewUrl }]
let pendingCoverDataUrl = null;
let formFavoriteState = false;
let confirmCallback = null;
let mascotTipIndex = 0;

let prevMetrics = {
  games: null,
  prints: null,
  hours: null,
  detailHours: null
};

// ============================================================================
// 2. HELPERS DE FORMATAÇÃO E ANIMAÇÃO
// ============================================================================

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatHoursNumber(val) {
  const h = normalizeHours(val);
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

function formatHoursLabel(val) {
  return `${formatHoursNumber(val)}h`;
}

function formatDatePtBR(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return (
    d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
    ' ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  );
}

function detectDeviceType() {
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)
    ? 'MOBILE'
    : 'DESKTOP';
}

function triggerStatPop(el) {
  if (!el) return;
  el.classList.remove('stat-pop');
  void el.offsetWidth;
  el.classList.add('stat-pop');
}

function triggerViewEnter(el) {
  if (!el) return;
  el.classList.remove('anim-view-enter');
  void el.offsetWidth;
  el.classList.add('anim-view-enter');
}

function getFallbackCover(game) {
  if (game?.id === 'zelda-ocarina-of-time') {
    return generateZeldaCover();
  }
  return generateCloudCover(game?.name || 'CLOUD PRINTS', game?.platform || 'CLOUD PRINTS', 'indigo');
}

function getStatusMeta(statusKey) {
  return GAME_STATUSES[statusKey] || GAME_STATUSES.PLAYING;
}

function getTagLabelWithIcon(tag) {
  const key = String(tag || 'GAMEPLAY').toUpperCase();
  const icon = TAG_ICONS[key] || '📸';
  return `${icon} ${key}`;
}

// ============================================================================
// 3. TOASTS E CONFIRMAÇÃO (SEM USAR alert() OU confirm())
// ============================================================================

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const colors = {
    success: 'bg-[#20b2aa] text-[#11111e]',
    error: 'bg-[#f37335] text-[#11111e]',
    info: 'bg-[#f7c548] text-[#11111e]'
  };

  const el = document.createElement('div');
  el.className = `toast-item pointer-events-auto border-2 border-[#11111e] pixel-shadow-sm px-3.5 py-2.5 text-xs font-bold ${
    colors[type] || colors.info
  }`;
  el.textContent = message;
  container.appendChild(el);

  setTimeout(() => {
    el.classList.add('toast-exit');
    setTimeout(() => el.remove(), 240);
  }, 3400);
}

function openConfirmModal(message, onConfirm) {
  const modal = document.getElementById('confirm-modal');
  const msgEl = document.getElementById('confirm-message');
  if (!modal || !msgEl) return;
  msgEl.textContent = message;
  confirmCallback = onConfirm;
  modal.classList.remove('hidden');
}

function closeConfirmModal() {
  const modal = document.getElementById('confirm-modal');
  if (modal) modal.classList.add('hidden');
  confirmCallback = null;
}

async function copyTextToClipboard(text, successMsg) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, 'success');
      return;
    }
  } catch (_) {}

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast(successMsg, 'success');
  } catch (_) {
    showToast('Não foi possível copiar automaticamente.', 'error');
  }
  document.body.removeChild(ta);
}

// ============================================================================
// 4. INICIALIZAÇÃO DA STORE (INDEXEDDB + FIREBASE SYNC)
// ============================================================================

const store = createStore({
  onStateChange(nextState) {
    appState = nextState;
    renderAllViews();
  },
  onPermissionDenied() {
    const banner = document.getElementById('permission-warning-banner');
    if (banner) banner.classList.remove('hidden');
  },
  onToast(message, type) {
    showToast(message, type);
  }
});

// ============================================================================
// 5. SINCRONIZAÇÃO DE STATUS & CONTADORES GLOBAIS
// ============================================================================

function computeTotalHours(games) {
  const sum = (games || []).reduce((acc, g) => acc + normalizeHours(g.hoursPlayed), 0);
  return normalizeHours(sum);
}

function updateSyncUI() {
  const dot = document.getElementById('header-sync-dot');
  const text = document.getElementById('header-sync-text');
  const bannerText = document.getElementById('banner-status-text');
  const detailBadge = document.getElementById('game-detail-mode-badge');
  const modalLabel = document.getElementById('sync-modal-status-label');
  const modalBadge = document.getElementById('sync-modal-badge');
  const connectedPanel = document.getElementById('sync-connected-panel');

  const isCloud =
    appState.storageMode === 'cloud-canvas' || appState.storageMode === 'cloud-custom';

  if (isCloud) {
    if (dot) dot.className = 'w-2.5 h-2.5 bg-[#20b2aa] inline-block border border-[#11111e]';
    if (text) text.textContent = appState.isSyncingPrints ? 'NUVEM (SYNC)' : 'NUVEM ON';
    if (bannerText) {
      bannerText.textContent = appState.isSyncingPrints
        ? 'Sincronizando prints da nuvem em segundo plano...'
        : 'Sincronização na nuvem ativa • Prints e horas sincronizados entre dispositivos';
    }
    if (detailBadge) detailBadge.textContent = appState.isSyncingPrints ? '☁️ SYNC...' : '☁️ NUVEM ON';
    if (modalLabel) {
      const hasStaticCfg = Boolean(USER_FIREBASE_CONFIG && USER_FIREBASE_CONFIG.projectId);
      const proj = appState.activeCloudConfig?.projectId || 'FIREBASE';
      modalLabel.textContent =
        appState.storageMode === 'cloud-canvas'
          ? 'MODO NUVEM (PREVIEW)'
          : `NUVEM (${proj}${hasStaticCfg ? ' • GITHUB PAGES' : ''})`;
    }
    if (modalBadge) {
      modalBadge.textContent = 'ONLINE';
      modalBadge.className =
        'px-2.5 py-1 bg-[#20b2aa] text-[#11111e] border-2 border-[#11111e] text-[10px] font-bold';
    }
    if (connectedPanel) connectedPanel.classList.remove('hidden');
  } else {
    if (dot) dot.className = 'w-2.5 h-2.5 bg-[#f7c548] inline-block border border-[#11111e]';
    if (text) text.textContent = 'MODO LOCAL';
    if (bannerText) {
      bannerText.textContent =
        'Modo Local (IndexedDB) • Clique em uma capa para ver prints ou registrar horas jogadas';
    }
    if (detailBadge) detailBadge.textContent = '💾 MODO LOCAL';
    if (modalLabel) modalLabel.textContent = 'MODO LOCAL (IndexedDB)';
    if (modalBadge) {
      modalBadge.textContent = 'LOCAL';
      modalBadge.className =
        'px-2.5 py-1 bg-[#f7c548] text-[#11111e] border-2 border-[#11111e] text-[10px] font-bold';
    }
    if (connectedPanel) connectedPanel.classList.add('hidden');
  }
}

function updateGlobalCounters() {
  const gamesCount = appState.gamesList.length;
  const printsCount = appState.screenshotsList.length;
  const totalHoursLabel = formatHoursLabel(computeTotalHours(appState.gamesList));

  const gamesEl = document.getElementById('stat-total-games');
  const printsEl = document.getElementById('stat-total-prints');
  const hoursEl = document.getElementById('stat-total-hours');

  if (gamesEl) {
    gamesEl.textContent = String(gamesCount);
    if (prevMetrics.games !== null && prevMetrics.games !== gamesCount) {
      triggerStatPop(gamesEl);
    }
    prevMetrics.games = gamesCount;
  }

  if (printsEl) {
    printsEl.textContent = String(printsCount);
    if (prevMetrics.prints !== null && prevMetrics.prints !== printsCount) {
      triggerStatPop(printsEl);
    }
    prevMetrics.prints = printsCount;
  }

  if (hoursEl) {
    hoursEl.textContent = totalHoursLabel;
    if (prevMetrics.hours !== null && prevMetrics.hours !== totalHoursLabel) {
      triggerStatPop(hoursEl);
    }
    prevMetrics.hours = totalHoursLabel;
  }
}

// ============================================================================
// 6. ROTEAMENTO (#home vs #game/<id>) E RENDERIZAÇÃO GERAL
// ============================================================================

function renderAllViews() {
  updateSyncUI();
  updateGlobalCounters();
  renderGamesGrid();

  if (currentGameId) {
    renderGameDetail();
  }

  renderSessionTimerUI();

  const statsModal = document.getElementById('stats-modal');
  if (statsModal && !statsModal.classList.contains('hidden')) {
    renderStatsModalContent();
  }
}

function handleRoute() {
  const hash = window.location.hash || '#home';
  const homeView = document.getElementById('home-view');
  const gameView = document.getElementById('game-view');

  if (hash.startsWith('#game/')) {
    const rawSegment = hash.replace('#game/', '').trim();
    const [gamePart, subMode] = rawSegment.split('/');
    const nextGameId = decodeURIComponent(gamePart || '');
    const changed = currentGameId !== nextGameId;
    currentGameId = nextGameId;
    if (changed) {
      prevMetrics.detailHours = null;
      clearUploadQueue();
      bulkEditMode = false;
      bulkSelectedIds.clear();
      bulkLastClickedIndex = null;
      wbLoadedGameId = null;
      wbSelection = null;
      wbConnectingFromPinId = null;
      wbDraftCursorWorld = null;
      setWhiteboardFullscreen(false);
      setGameActiveTab(subMode === 'whiteboard' ? 'whiteboard' : 'gallery', false);
    } else if (subMode === 'whiteboard') {
      setGameActiveTab('whiteboard', false);
    }
    if (homeView) homeView.classList.add('hidden');
    if (gameView) {
      gameView.classList.remove('hidden');
      triggerViewEnter(gameView);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderGameDetail();
  } else {
    currentGameId = null;
    bulkEditMode = false;
    bulkSelectedIds.clear();
    bulkLastClickedIndex = null;
    wbLoadedGameId = null;
    wbSelection = null;
    wbConnectingFromPinId = null;
    setWhiteboardFullscreen(false);
    stopSlideshow();
    if (gameView) gameView.classList.add('hidden');
    if (homeView) {
      homeView.classList.remove('hidden');
      triggerViewEnter(homeView);
    }
    renderGamesGrid();
  }
}

// ============================================================================
// 7. BIBLIOTECA DE CAPAS (BUSCA + CHIPS DE FILTRO + ORDENAÇÃO + CARDS)
// ============================================================================

function getPrintCountByGameMap() {
  const map = new Map();
  for (const s of appState.screenshotsList) {
    if (!s.gameId) continue;
    map.set(s.gameId, (map.get(s.gameId) || 0) + 1);
  }
  return map;
}

function renderStarsStaticHtml(rating) {
  const r = Math.min(5, Math.max(0, Math.round(Number(rating) || 0)));
  if (r === 0) {
    return '<span class="text-[10px] text-[#593e99]/65 font-semibold">Sem nota</span>';
  }
  let stars = '';
  for (let i = 1; i <= 5; i++) {
    stars += `<span class="${i <= r ? 'text-[#f7c548]' : 'text-[#c9bca3]'} text-xs leading-none">★</span>`;
  }
  return `<span class="inline-flex items-center gap-0.5" aria-label="Nota ${r} de 5">${stars}</span>`;
}

function renderGamesGrid() {
  const grid = document.getElementById('games-grid');
  const summaryEl = document.getElementById('library-results-summary');
  if (!grid) return;

  const printCounts = getPrintCountByGameMap();
  const term = librarySearchQuery.toLowerCase().trim();

  const filtered = appState.gamesList.filter((game) => {
    if (libraryFilter === 'FAVORITES' && !game.favorite) return false;
    if (
      libraryFilter !== 'ALL' &&
      libraryFilter !== 'FAVORITES' &&
      (game.status || 'PLAYING') !== libraryFilter
    ) {
      return false;
    }

    if (!term) return true;
    return (
      (game.name || '').toLowerCase().includes(term) ||
      (game.platform || '').toLowerCase().includes(term) ||
      (game.notes || '').toLowerCase().includes(term)
    );
  });

  filtered.sort((a, b) => {
    if (librarySort === 'hours') {
      const diff = normalizeHours(b.hoursPlayed) - normalizeHours(a.hoursPlayed);
      if (diff !== 0) return diff;
    } else if (librarySort === 'prints') {
      const diff = (printCounts.get(b.id) || 0) - (printCounts.get(a.id) || 0);
      if (diff !== 0) return diff;
    } else if (librarySort === 'rating') {
      const diff = (Number(b.rating) || 0) - (Number(a.rating) || 0);
      if (diff !== 0) return diff;
    } else if (librarySort === 'alpha') {
      return (a.name || '').localeCompare(b.name || '', 'pt-BR');
    }
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });

  if (summaryEl) {
    const total = appState.gamesList.length;
    if (libraryFilter !== 'ALL' || term) {
      summaryEl.textContent = `Exibindo ${filtered.length} de ${total} ${
        total === 1 ? 'jogo' : 'jogos'
      }`;
    } else {
      const totalHours = formatHoursLabel(computeTotalHours(appState.gamesList));
      summaryEl.textContent = `${total} ${total === 1 ? 'jogo' : 'jogos'} • ⏱ ${totalHours} acumuladas`;
    }
  }

  grid.innerHTML = '';

  if (filtered.length === 0 && (libraryFilter !== 'ALL' || term)) {
    const emptyState = document.createElement('div');
    emptyState.className =
      'col-span-full py-10 px-4 text-center bg-[#fffdf7] border-2 border-dashed border-[#11111e]/40 space-y-3';
    emptyState.innerHTML = `
      <p class="font-pixel text-[10px] sm:text-xs text-[#593e99]">NENHUM JOGO COM ESSE FILTRO</p>
      <p class="text-xs font-semibold text-[#11111e]">Tente limpar a busca ou mudar a categoria selecionada.</p>
      <button type="button" id="btn-reset-library-filters" class="btn-cloud px-3.5 py-1.5 bg-[#f7c548] text-[#11111e] text-xs font-bold">
        LIMPAR FILTROS
      </button>
    `;
    grid.appendChild(emptyState);
    const resetBtn = document.getElementById('btn-reset-library-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        setSearchQuery('');
        setLibraryFilter('ALL');
      });
    }
  }

  filtered.forEach((game, idx) => {
    const count = printCounts.get(game.id) || 0;
    const statusKey = game.status || 'PLAYING';
    const statusMeta = getStatusMeta(statusKey);
    const hoursText = formatHoursLabel(game.hoursPlayed);
    const coverSrc = game.coverUrl || getFallbackCover(game);

    const card = document.createElement('a');
    card.href = `#game/${encodeURIComponent(game.id)}`;
    card.style.setProperty('--stagger', String(Math.min(idx, 14)));
    card.className =
      'game-card group flex flex-col bg-[#fffdf7] border-[3px] border-[#11111e] overflow-hidden';

    card.innerHTML = `
      <div class="relative bg-[#141236] border-b-[3px] border-[#11111e] aspect-[2/3] overflow-hidden">
        <img
          src="${escapeHtml(coverSrc)}"
          alt="${escapeHtml(game.name)}"
          class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          loading="lazy"
        />
        <div class="cover-shine"></div>

        <button
          type="button"
          data-fav-game="${escapeHtml(game.id)}"
          class="fav-btn ${game.favorite ? 'is-active' : ''} absolute top-2 left-2 z-10 text-xs"
          title="${game.favorite ? 'Remover dos favoritos' : 'Favoritar jogo'}"
          aria-label="Favoritar ${escapeHtml(game.name)}"
          aria-pressed="${game.favorite ? 'true' : 'false'}"
        >
          ♥
        </button>

        <span class="absolute top-2 right-2 z-10 px-2 py-0.5 bg-[#11111e]/90 text-[#f7c548] border border-[#f7c548] text-[10px] font-bold">
          ${count} ${count === 1 ? 'PRINT' : 'PRINTS'}
        </span>

        <div class="absolute bottom-2 left-2 right-2 z-10 flex flex-wrap items-center justify-between gap-1">
          <span class="hours-badge text-[10px]">⏱ ${escapeHtml(hoursText)}</span>
          <span class="status-pill text-[9px]" data-status="${escapeHtml(statusKey)}">
            ${statusMeta.icon} ${escapeHtml(statusMeta.label)}
          </span>
        </div>
      </div>

      <div class="p-2.5 sm:p-3 flex-1 flex flex-col justify-between text-center bg-[#fffdf7] group-hover:bg-[#fff3d6] transition-colors gap-1.5">
        <div>
          <h3 class="font-bold text-xs sm:text-sm text-[#11111e] leading-snug line-clamp-2">
            ${escapeHtml(game.name)}
          </h3>
          ${
            game.platform
              ? `<p class="text-[10px] font-semibold text-[#593e99] mt-0.5 truncate">${escapeHtml(
                  game.platform
                )}</p>`
              : ''
          }
        </div>
        <div class="pt-0.5">
          ${renderStarsStaticHtml(game.rating)}
        </div>
      </div>
    `;

    const favBtn = card.querySelector('[data-fav-game]');
    if (favBtn) {
      favBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          const nextFav = await store.toggleGameFavorite(game.id);
          showToast(
            nextFav ? `"${game.name}" adicionado aos favoritos! ♥` : `"${game.name}" removido dos favoritos.`,
            'info'
          );
        } catch (_) {
          showToast('Erro ao atualizar favorito.', 'error');
        }
      });
    }

    grid.appendChild(card);
  });

  // Card tracejado "+ ADICIONAR JOGO"
  const addCard = document.createElement('button');
  addCard.type = 'button';
  addCard.addEventListener('click', () => openGameModal());
  addCard.className =
    'aspect-[2/3] border-[3px] border-dashed border-[#11111e] bg-[#e8d9bd]/70 hover:bg-[#f7c548]/35 flex flex-col items-center justify-center gap-3 p-4 text-center transition-colors cursor-pointer';
  addCard.innerHTML = `
    <div class="w-12 h-12 bg-[#f37335] border-2 border-[#11111e] pixel-shadow-sm flex items-center justify-center font-pixel text-lg text-[#11111e]">+</div>
    <span class="font-pixel text-[10px] text-[#11111e] leading-relaxed">ADICIONAR<br/>JOGO</span>
  `;
  grid.appendChild(addCard);
}

function setSearchQuery(value) {
  librarySearchQuery = value;
  const navInput = document.getElementById('search-games-input');
  const libInput = document.getElementById('library-search-input');
  const clearBtn = document.getElementById('btn-clear-search');

  if (navInput && navInput.value !== value) navInput.value = value;
  if (libInput && libInput.value !== value) libInput.value = value;
  if (clearBtn) clearBtn.classList.toggle('hidden', !value.trim());

  renderGamesGrid();
}

function setLibraryFilter(nextFilter) {
  libraryFilter = nextFilter;
  const container = document.getElementById('library-filter-chips');
  if (container) {
    container.querySelectorAll('.filter-chip').forEach((btn) => {
      const active = btn.getAttribute('data-filter') === nextFilter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  renderGamesGrid();
}

// ============================================================================
// 8. PÁGINA INDIVIDUAL DO JOGO + CONTROLE INTERATIVO DE HORAS JOGADAS
// ============================================================================

function renderInteractiveStars(container, currentRating, onSelect) {
  if (!container) return;
  const activeRating = Math.min(5, Math.max(0, Math.round(Number(currentRating) || 0)));
  container.innerHTML = '';

  for (let star = 1; star <= 5; star++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `star-btn text-base sm:text-lg ${star <= activeRating ? 'is-filled' : ''}`;
    btn.textContent = '★';
    btn.title = `${star} ${star === 1 ? 'estrela' : 'estrelas'}`;
    btn.setAttribute('aria-label', `${star} estrelas`);
    btn.setAttribute('aria-pressed', star <= activeRating ? 'true' : 'false');
    btn.addEventListener('click', () => onSelect(star));
    container.appendChild(btn);
  }
}

function setGameActiveTab(nextTab, scrollIntoView = false) {
  gameActiveTab = nextTab === 'whiteboard' ? 'whiteboard' : 'gallery';
  const tabGallery = document.getElementById('tab-game-gallery');
  const tabWb = document.getElementById('tab-game-whiteboard');
  const galleryPane = document.getElementById('game-gallery-pane');
  const wbPane = document.getElementById('game-whiteboard-pane');

  const isWb = gameActiveTab === 'whiteboard';
  if (tabGallery) {
    tabGallery.classList.toggle('is-active', !isWb);
    tabGallery.setAttribute('aria-selected', !isWb ? 'true' : 'false');
  }
  if (tabWb) {
    tabWb.classList.toggle('is-active', isWb);
    tabWb.setAttribute('aria-selected', isWb ? 'true' : 'false');
  }
  if (galleryPane) galleryPane.classList.toggle('hidden', isWb);
  if (wbPane) wbPane.classList.toggle('hidden', !isWb);

  if (!isWb && wbIsFullscreen) {
    setWhiteboardFullscreen(false);
  }

  if (isWb) {
    requestAnimationFrame(() => {
      renderWhiteboard();
      if (scrollIntoView) {
        document.getElementById('wb-window')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }
}

function updateGameWhiteboardCounters(gamePrintsCount = null) {
  const wbCountEl = document.getElementById('game-detail-wb-count');
  const tabGalleryBadge = document.getElementById('tab-gallery-badge');
  const tabWbBadge = document.getElementById('tab-wb-badge');
  const wbStatsPill = document.getElementById('wb-stats-pill');
  const wbDrawerCount = document.getElementById('wb-drawer-count');

  const edgesCount = wbWorking.edges.length;
  const nodesCount = wbWorking.nodes.length;
  const pinsCount = wbWorking.pins.length;

  if (wbCountEl) wbCountEl.textContent = String(edgesCount);
  if (tabWbBadge) tabWbBadge.textContent = `${nodesCount} • ${edgesCount}🔗`;
  if (wbStatsPill) {
    wbStatsPill.textContent = `${nodesCount} ${nodesCount === 1 ? 'card' : 'cards'} • ${pinsCount} ${
      pinsCount === 1 ? 'ponto' : 'pontos'
    } • ${edgesCount} ${edgesCount === 1 ? 'conexão' : 'conexões'}`;
  }

  const pCount =
    gamePrintsCount !== null
      ? gamePrintsCount
      : appState.screenshotsList.filter((s) => s.gameId === currentGameId).length;
  if (tabGalleryBadge) tabGalleryBadge.textContent = String(pCount);
  if (wbDrawerCount) wbDrawerCount.textContent = String(pCount);
}

function loadSavedViewportForGame(gameId, fallbackVp) {
  try {
    const raw = localStorage.getItem(`cloud_prints_wb_vp_${gameId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        Number.isFinite(Number(parsed?.panX)) &&
        Number.isFinite(Number(parsed?.panY)) &&
        Number.isFinite(Number(parsed?.zoom))
      ) {
        return {
          panX: Number(parsed.panX),
          panY: Number(parsed.panY),
          zoom: Math.min(3, Math.max(0.2, Number(parsed.zoom)))
        };
      }
    }
  } catch (_) {}
  return {
    panX: Number(fallbackVp?.panX) || 60,
    panY: Number(fallbackVp?.panY) || 60,
    zoom: Number(fallbackVp?.zoom) || 1
  };
}

function saveViewportLocally(gameId, vp) {
  if (!gameId || !vp) return;
  try {
    localStorage.setItem(`cloud_prints_wb_vp_${gameId}`, JSON.stringify(vp));
  } catch (_) {}
}

function isWhiteboardTextFocused() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  if (tag !== 'TEXTAREA' && tag !== 'INPUT' && !active.isContentEditable) return false;
  return Boolean(active.closest('#wb-nodes-layer') || active.closest('#wb-inspector'));
}

function syncWhiteboardFromGame(game) {
  if (!game) return false;
  const normalized = normalizeWhiteboardRecord(game.whiteboard);
  if (wbLoadedGameId !== game.id) {
    wbLoadedGameId = game.id;
    wbWorking = {
      ...normalized,
      viewport: loadSavedViewportForGame(game.id, normalized.viewport)
    };
    wbLastLocalUpdatedAt = Number(normalized.updatedAt) || 0;
    wbLastLocalMutationAt = 0;
    wbSelection = null;
    wbConnectingFromPinId = null;
    wbDraftCursorWorld = null;
    return true;
  }

  const incomingUpdatedAt = Number(normalized.updatedAt) || 0;
  const hasActiveLocalEdit =
    wbIsInteracting ||
    isWhiteboardTextFocused() ||
    wbSaveDebounceTimer !== null ||
    Date.now() - wbLastLocalMutationAt < 3500;

  if (hasActiveLocalEdit) {
    return false;
  }

  if (wbLastLocalUpdatedAt > 0 && incomingUpdatedAt <= wbLastLocalUpdatedAt) {
    return false;
  }

  const currentVp = { ...wbWorking.viewport };
  wbWorking = {
    ...normalized,
    viewport: currentVp
  };
  if (incomingUpdatedAt > wbLastLocalUpdatedAt) {
    wbLastLocalUpdatedAt = incomingUpdatedAt;
  }
  return true;
}

function renderGameDetail() {
  const game = appState.gamesList.find((g) => g.id === currentGameId);
  if (!game) return;

  const wbDidSync = syncWhiteboardFromGame(game);

  const gamePrints = appState.screenshotsList.filter((s) => s.gameId === game.id);
  const statusKey = game.status || 'PLAYING';
  const statusMeta = getStatusMeta(statusKey);
  const hoursFormatted = formatHoursLabel(game.hoursPlayed);
  const hoursNumberStr = formatHoursNumber(game.hoursPlayed);

  const winTitle = document.getElementById('game-window-title');
  const nameEl = document.getElementById('game-detail-name');
  const platEl = document.getElementById('game-detail-platform');
  const coverEl = document.getElementById('game-detail-cover');
  const countEl = document.getElementById('game-detail-count');
  const favBtn = document.getElementById('btn-fav-current-game');
  const statusBadge = document.getElementById('game-detail-status');
  const statusSelect = document.getElementById('game-detail-status-select');
  const starsBox = document.getElementById('game-detail-stars');
  const notesBox = document.getElementById('game-detail-notes-box');
  const notesText = document.getElementById('game-detail-notes');
  const hoursBadge = document.getElementById('game-detail-hours');
  const inlineHoursInput = document.getElementById('game-hours-inline-input');
  const shotHoursInput = document.getElementById('screenshot-hours-input');
  const sortPrintsSelect = document.getElementById('sort-prints-select');

  if (winTitle) winTitle.textContent = game.name.toUpperCase();
  if (nameEl) nameEl.textContent = game.name;
  if (platEl) platEl.textContent = game.platform || 'CLOUD PRINTS';
  if (coverEl) coverEl.src = game.coverUrl || getFallbackCover(game);
  if (countEl) countEl.textContent = String(gamePrints.length);
  if (sortPrintsSelect && sortPrintsSelect.value !== gallerySort) {
    sortPrintsSelect.value = gallerySort;
  }

  if (favBtn) {
    favBtn.classList.toggle('is-active', Boolean(game.favorite));
    favBtn.setAttribute('aria-pressed', game.favorite ? 'true' : 'false');
  }

  if (statusBadge) {
    statusBadge.setAttribute('data-status', statusKey);
    statusBadge.textContent = `${statusMeta.icon} ${statusMeta.label}`;
  }

  if (statusSelect && statusSelect.value !== statusKey) {
    statusSelect.value = statusKey;
  }

  renderInteractiveStars(starsBox, game.rating, async (selectedRating) => {
    const nextRating = selectedRating === game.rating ? 0 : selectedRating;
    try {
      await store.saveGame(game.id, { rating: nextRating });
      showToast(
        nextRating > 0 ? `Avaliação salva: ${nextRating} ★` : 'Avaliação removida.',
        'success'
      );
    } catch (_) {
      showToast('Erro ao salvar avaliação.', 'error');
    }
  });

  if (notesBox && notesText) {
    const cleanNotes = (game.notes || '').trim();
    if (cleanNotes) {
      notesText.textContent = cleanNotes;
      notesBox.classList.remove('hidden');
    } else {
      notesText.textContent = '';
      notesBox.classList.add('hidden');
    }
  }

  if (hoursBadge) {
    hoursBadge.textContent = `⏱ ${hoursFormatted}`;
    if (prevMetrics.detailHours !== null && prevMetrics.detailHours !== hoursFormatted) {
      triggerStatPop(hoursBadge);
    }
    prevMetrics.detailHours = hoursFormatted;
  }

  if (inlineHoursInput && document.activeElement !== inlineHoursInput) {
    inlineHoursInput.value = hoursNumberStr;
  }

  if (shotHoursInput) {
    shotHoursInput.placeholder = `Ex: ${hoursNumberStr} (atual)`;
  }

  updateSyncUI();
  updateGameWhiteboardCounters(gamePrints.length);
  renderScreenshotsGrid(gamePrints);
  const isEditingWbNow =
    wbIsInteracting ||
    isWhiteboardTextFocused() ||
    wbSaveDebounceTimer !== null ||
    Date.now() - wbLastLocalMutationAt < 3500;
  if (!isEditingWbNow) {
    renderWhiteboard();
  } else {
    renderWhiteboardDrawer();
  }
}

async function adjustCurrentGameHours(delta) {
  if (!currentGameId) return;
  const game = appState.gamesList.find((g) => g.id === currentGameId);
  if (!game) return;

  const nextHours = normalizeHours((Number(game.hoursPlayed) || 0) + delta);
  try {
    await store.updateGameHours(game.id, nextHours);
    const inlineHoursInput = document.getElementById('game-hours-inline-input');
    if (inlineHoursInput) inlineHoursInput.value = formatHoursNumber(nextHours);
    showToast(`Horas jogadas atualizadas: ⏱ ${formatHoursLabel(nextHours)}`, 'success');
  } catch (_) {
    showToast('Erro ao atualizar horas jogadas.', 'error');
  }
}

async function saveInlineGameHours() {
  if (!currentGameId) return;
  const input = document.getElementById('game-hours-inline-input');
  if (!input) return;

  const nextHours = normalizeHours(input.value);
  try {
    await store.updateGameHours(currentGameId, nextHours);
    input.value = formatHoursNumber(nextHours);
    showToast(`Total salvo: ⏱ ${formatHoursLabel(nextHours)} jogadas!`, 'success');
  } catch (_) {
    showToast('Erro ao salvar horas jogadas.', 'error');
  }
}

// ============================================================================
// 9. GALERIA DE PRINTS DO JOGO (BUSCA + FAVORITOS + TAGS + ORDENAÇÃO COMPLETA)
// ============================================================================

function sortGamePrintsList(list, sortKey) {
  const arr = [...list];
  arr.sort((a, b) => {
    if (sortKey === 'oldest') {
      return (a.createdAt || 0) - (b.createdAt || 0);
    }
    if (sortKey === 'alpha-asc') {
      const nameA = (a.caption || '').trim() || 'Print sem legenda';
      const nameB = (b.caption || '').trim() || 'Print sem legenda';
      const cmp = nameA.localeCompare(nameB, 'pt-BR', { numeric: true, sensitivity: 'base' });
      return cmp !== 0 ? cmp : (b.createdAt || 0) - (a.createdAt || 0);
    }
    if (sortKey === 'alpha-desc') {
      const nameA = (a.caption || '').trim() || 'Print sem legenda';
      const nameB = (b.caption || '').trim() || 'Print sem legenda';
      const cmp = nameB.localeCompare(nameA, 'pt-BR', { numeric: true, sensitivity: 'base' });
      return cmp !== 0 ? cmp : (b.createdAt || 0) - (a.createdAt || 0);
    }
    if (sortKey === 'hours-desc') {
      const hasA = a.hoursAtCapture !== null && a.hoursAtCapture !== undefined;
      const hasB = b.hoursAtCapture !== null && b.hoursAtCapture !== undefined;
      if (hasA && !hasB) return -1;
      if (!hasA && hasB) return 1;
      if (hasA && hasB) {
        const diff = Number(b.hoursAtCapture) - Number(a.hoursAtCapture);
        if (diff !== 0) return diff;
      }
      return (b.createdAt || 0) - (a.createdAt || 0);
    }
    if (sortKey === 'hours-asc') {
      const hasA = a.hoursAtCapture !== null && a.hoursAtCapture !== undefined;
      const hasB = b.hoursAtCapture !== null && b.hoursAtCapture !== undefined;
      if (hasA && !hasB) return -1;
      if (!hasA && hasB) return 1;
      if (hasA && hasB) {
        const diff = Number(a.hoursAtCapture) - Number(b.hoursAtCapture);
        if (diff !== 0) return diff;
      }
      return (a.createdAt || 0) - (b.createdAt || 0);
    }
    if (sortKey === 'favorites') {
      const favDiff = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
      if (favDiff !== 0) return favDiff;
      return (b.createdAt || 0) - (a.createdAt || 0);
    }
    if (sortKey === 'updated') {
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    }
    // Default: 'newest' (Adicionadas por último / Mais recentes)
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
  return arr;
}

function resetGalleryFilters() {
  gallerySearchQuery = '';
  galleryOnlyFavorites = false;
  galleryTagFilter = 'ALL';

  const searchInput = document.getElementById('search-prints-input');
  const clearSearchBtn = document.getElementById('btn-clear-prints-search');
  const favBtn = document.getElementById('filter-fav-prints-btn');
  const tagSelect = document.getElementById('filter-tag-select');

  if (searchInput) searchInput.value = '';
  if (clearSearchBtn) clearSearchBtn.classList.add('hidden');
  if (favBtn) {
    favBtn.classList.remove('is-active');
    favBtn.setAttribute('aria-pressed', 'false');
  }
  if (tagSelect) tagSelect.value = 'ALL';

  if (currentGameId) {
    renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
  }
}

function syncBulkNameFieldsUI() {
  const mode = document.getElementById('bulk-name-mode')?.value || 'keep';
  const fieldsWrap = document.getElementById('bulk-name-fields-wrap');
  const seqWrap = document.getElementById('bulk-seq-start-wrap');
  const nameInput = document.getElementById('bulk-name-input');

  if (fieldsWrap) {
    fieldsWrap.classList.toggle('hidden', mode === 'keep');
  }
  if (seqWrap) {
    seqWrap.classList.toggle('hidden', mode !== 'sequence');
  }
  if (nameInput) {
    if (mode === 'sequence') {
      nameInput.placeholder = 'Ex: Templo da Floresta (vira #1, #2...)';
    } else if (mode === 'prefix') {
      nameInput.placeholder = 'Ex: [Cap. 3]';
    } else {
      nameInput.placeholder = 'Ex: Luta contra Ganondorf';
    }
  }
}

function updateBulkPrintsCounterUI() {
  const toggleBtn = document.getElementById('btn-toggle-bulk-prints');
  const panel = document.getElementById('bulk-prints-panel');
  const countEl = document.getElementById('bulk-selected-count');

  if (toggleBtn) {
    toggleBtn.classList.toggle('is-active', bulkEditMode);
    toggleBtn.setAttribute('aria-pressed', bulkEditMode ? 'true' : 'false');
    toggleBtn.textContent = bulkEditMode
      ? `☑ EDITANDO EM MASSA (${bulkSelectedIds.size})`
      : '☑ EDITAR EM MASSA';
  }
  if (panel) {
    panel.classList.toggle('hidden', !bulkEditMode);
  }
  if (countEl) {
    const n = bulkSelectedIds.size;
    countEl.textContent = `${n} ${n === 1 ? 'selecionada' : 'selecionadas'}`;
  }
  syncBulkNameFieldsUI();
}

function syncBulkCardsSelectionDOM() {
  const grid = document.getElementById('screenshots-grid');
  if (!grid) return;
  grid.querySelectorAll('[data-bulk-card-id]').forEach((cardEl) => {
    const shotId = cardEl.getAttribute('data-bulk-card-id');
    const isSel = Boolean(shotId && bulkSelectedIds.has(shotId));
    cardEl.classList.toggle('print-card-bulk-selected', bulkEditMode && isSel);
    const checkEl = cardEl.querySelector('[data-bulk-check]');
    if (checkEl) {
      checkEl.classList.toggle('is-checked', isSel);
      checkEl.textContent = isSel ? '✓' : '';
    }
    const actionLabel = cardEl.querySelector('[data-card-action-label]');
    if (actionLabel && bulkEditMode) {
      actionLabel.textContent = isSel ? '✓ SELECIONADA' : 'MARCAR ☐';
      actionLabel.className = isSel
        ? 'text-[#16857f] font-bold'
        : 'text-[#593e99] font-bold';
    }
  });
  updateBulkPrintsCounterUI();
}

function setBulkEditMode(enabled) {
  bulkEditMode = Boolean(enabled);
  if (!bulkEditMode) {
    bulkSelectedIds.clear();
    bulkLastClickedIndex = null;
  }
  if (currentGameId) {
    renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
  } else {
    updateBulkPrintsCounterUI();
  }
}

async function applyBulkPrintsEdit() {
  if (!currentGameId) return;
  if (bulkSelectedIds.size === 0) {
    showToast('Selecione pelo menos 1 print clicando nos cards abaixo!', 'info');
    return;
  }

  const nameMode = document.getElementById('bulk-name-mode')?.value || 'keep';
  const rawName = (document.getElementById('bulk-name-input')?.value || '').trim();
  const seqStart = Math.max(
    1,
    parseInt(document.getElementById('bulk-seq-start')?.value || '1', 10) || 1
  );
  const nextTag = document.getElementById('bulk-tag-select')?.value || 'KEEP';

  if (nameMode === 'keep' && nextTag === 'KEEP') {
    showToast('Escolha uma ação para o nome e/ou uma nova categoria para aplicar.', 'info');
    return;
  }

  if (nameMode !== 'keep' && !rawName) {
    showToast('Digite o novo nome ou prefixo para aplicar nas prints selecionadas.', 'error');
    document.getElementById('bulk-name-input')?.focus();
    return;
  }

  // Ordenar as prints selecionadas na mesma ordem visual que aparece na galeria
  const visibleSelected = currentFilteredScreenshots.filter((s) => bulkSelectedIds.has(s.id));
  const visibleIdSet = new Set(visibleSelected.map((s) => s.id));
  const hiddenSelected = sortGamePrintsList(
    appState.screenshotsList.filter(
      (s) => s.gameId === currentGameId && bulkSelectedIds.has(s.id) && !visibleIdSet.has(s.id)
    ),
    gallerySort
  );
  const orderedShots = [...visibleSelected, ...hiddenSelected];

  if (orderedShots.length === 0) {
    showToast('Nenhuma print válida selecionada.', 'info');
    return;
  }

  const entries = orderedShots.map((shot, idx) => {
    const patch = {};
    if (nameMode === 'replace') {
      patch.caption = rawName;
    } else if (nameMode === 'sequence') {
      const num = seqStart + idx;
      patch.caption = rawName.endsWith('#') ? `${rawName}${num}` : `${rawName} #${num}`;
    } else if (nameMode === 'prefix') {
      const currentCap = (shot.caption || '').trim();
      patch.caption = currentCap ? `${rawName} ${currentCap}` : rawName;
    }
    if (nextTag !== 'KEEP') {
      patch.tag = nextTag;
    }
    return { id: shot.id, patch };
  });

  const applyBtn = document.getElementById('btn-bulk-apply');
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = 'SALVANDO...';
  }

  try {
    const updatedCount = await store.bulkUpdateScreenshots(entries);
    bulkEditMode = false;
    bulkSelectedIds.clear();
    bulkLastClickedIndex = null;
    const nameInput = document.getElementById('bulk-name-input');
    if (nameInput) nameInput.value = '';
    updateBulkPrintsCounterUI();
    showToast(`${updatedCount} print(s) atualizada(s) em massa com sucesso!`, 'success');
  } catch (err) {
    console.error('Erro na edição em massa:', err);
    showToast('Erro ao atualizar prints em massa.', 'error');
  } finally {
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = '✓ APLICAR';
    }
  }
}

function renderScreenshotsGrid(gamePrints) {
  const grid = document.getElementById('screenshots-grid');
  if (!grid) return;

  const validGameShotIds = new Set(gamePrints.map((s) => s.id));
  for (const selId of Array.from(bulkSelectedIds)) {
    if (!validGameShotIds.has(selId)) bulkSelectedIds.delete(selId);
  }
  updateBulkPrintsCounterUI();

  const query = gallerySearchQuery.toLowerCase().trim();
  const clearSearchBtn = document.getElementById('btn-clear-prints-search');
  const resetFiltersBtn = document.getElementById('btn-reset-prints-filters');
  const summaryEl = document.getElementById('gallery-prints-summary');

  if (clearSearchBtn) clearSearchBtn.classList.toggle('hidden', !query);

  const hasActiveFilter = Boolean(query || galleryOnlyFavorites || galleryTagFilter !== 'ALL');
  if (resetFiltersBtn) resetFiltersBtn.classList.toggle('hidden', !hasActiveFilter);

  const filteredUnsorted = gamePrints.filter((shot) => {
    if (galleryOnlyFavorites && !shot.favorite) return false;
    if (galleryTagFilter !== 'ALL' && shot.tag !== galleryTagFilter) return false;
    if (!query) return true;
    const hoursStr =
      shot.hoursAtCapture !== null && shot.hoursAtCapture !== undefined
        ? `${formatHoursNumber(shot.hoursAtCapture)}h`
        : '';
    return (
      (shot.caption || '').toLowerCase().includes(query) ||
      (shot.tag || '').toLowerCase().includes(query) ||
      hoursStr.toLowerCase().includes(query)
    );
  });

  const filtered = sortGamePrintsList(filteredUnsorted, gallerySort);

  if (summaryEl) {
    const total = gamePrints.length;
    if (hasActiveFilter) {
      summaryEl.textContent = `Exibindo ${filtered.length} de ${total} ${
        total === 1 ? 'print' : 'prints'
      }`;
    } else {
      summaryEl.textContent = `${total} ${total === 1 ? 'print salva' : 'prints salvas'}`;
    }
  }

  currentFilteredScreenshots = filtered;
  grid.innerHTML = '';

  const viewerModal = document.getElementById('viewer-modal');
  if (viewerModal && !viewerModal.classList.contains('hidden')) {
    if (filtered.length === 0) {
      closeViewer();
    } else {
      const updatedIdx = currentViewerShotId
        ? filtered.findIndex((s) => s.id === currentViewerShotId)
        : -1;
      currentViewerIndex =
        updatedIdx >= 0 ? updatedIdx : Math.min(currentViewerIndex, filtered.length - 1);
      currentViewerShotId = filtered[currentViewerIndex]?.id || null;
      updateViewerContent(true);
    }
  }

  if (filtered.length === 0) {
    if (gamePrints.length === 0 && appState.isSyncingPrints) {
      grid.innerHTML = `
        <div class="col-span-full py-10 text-center bg-[#fffdf7] border-2 border-dashed border-[#11111e]/40 p-5">
          <p class="font-pixel text-[10px] sm:text-xs text-[#593e99] animate-pulse mb-2">SINCRONIZANDO PRINTS DA NUVEM...</p>
          <p class="text-xs font-medium text-[#11111e]">
            Aguarde alguns segundos enquanto as imagens são carregadas e salvas no cache local.
          </p>
        </div>
      `;
      return;
    }

    grid.innerHTML = `
      <div class="col-span-full py-10 text-center bg-[#fffdf7] border-2 border-dashed border-[#11111e]/40 p-5 space-y-3">
        <p class="font-pixel text-[10px] sm:text-xs text-[#593e99]">NENHUM PRINT ENCONTRADO</p>
        <p class="text-xs font-medium text-[#11111e]">
          ${
            gamePrints.length === 0
              ? 'Arraste imagens acima ou pressione CTRL+V para enviar seu primeiro print deste jogo!'
              : 'Nenhum print corresponde aos filtros selecionados na galeria.'
          }
        </p>
        ${
          gamePrints.length > 0
            ? '<button type="button" id="btn-empty-reset-prints" class="btn-cloud px-3.5 py-1.5 bg-[#f7c548] text-[#11111e] text-xs font-bold">LIMPAR FILTROS</button>'
            : ''
        }
      </div>
    `;
    document.getElementById('btn-empty-reset-prints')?.addEventListener('click', resetGalleryFilters);
    return;
  }

  const onBoardShotIds = new Set(
    wbWorking.nodes.filter((n) => n.type === 'print').map((n) => n.screenshotId)
  );

  filtered.forEach((shot, index) => {
    const hasHours = shot.hoursAtCapture !== null && shot.hoursAtCapture !== undefined;
    const isOnBoard = onBoardShotIds.has(shot.id);
    const isBulkSel = bulkEditMode && bulkSelectedIds.has(shot.id);
    const card = document.createElement('div');
    card.setAttribute('data-bulk-card-id', shot.id);
    card.className = `bg-white border-[3px] border-[#11111e] pixel-shadow-sm flex flex-col overflow-hidden cursor-pointer group hover:-translate-y-1 transition-transform ${
      bulkEditMode ? 'print-card-bulk-mode' : ''
    } ${isBulkSel ? 'print-card-bulk-selected' : ''}`;

    card.addEventListener('click', (e) => {
      if (bulkEditMode) {
        e.preventDefault();
        const willSelect = !bulkSelectedIds.has(shot.id);
        if (
          e.shiftKey &&
          bulkLastClickedIndex !== null &&
          bulkLastClickedIndex >= 0 &&
          bulkLastClickedIndex < filtered.length
        ) {
          const from = Math.min(bulkLastClickedIndex, index);
          const to = Math.max(bulkLastClickedIndex, index);
          for (let i = from; i <= to; i++) {
            const targetId = filtered[i]?.id;
            if (!targetId) continue;
            if (willSelect) bulkSelectedIds.add(targetId);
            else bulkSelectedIds.delete(targetId);
          }
        } else if (willSelect) {
          bulkSelectedIds.add(shot.id);
        } else {
          bulkSelectedIds.delete(shot.id);
        }
        bulkLastClickedIndex = index;
        syncBulkCardsSelectionDOM();
        return;
      }
      openViewer(index);
    });

    card.innerHTML = `
      <div class="relative bg-[#141236] aspect-video overflow-hidden border-b-2 border-[#11111e]">
        <img
          src="${escapeHtml(shot.imageUrl)}"
          alt="${escapeHtml(shot.caption || 'Print')}"
          class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          loading="lazy"
        />
        <div class="absolute top-2 left-2 flex flex-wrap items-center gap-1.5">
          ${
            bulkEditMode
              ? `<span data-bulk-check class="bulk-check-indicator ${
                  isBulkSel ? 'is-checked' : ''
                }">${isBulkSel ? '✓' : ''}</span>`
              : ''
          }
          <span class="px-2 py-0.5 bg-[#f7c548] text-[#11111e] border border-[#11111e] text-[10px] font-bold">
            ${escapeHtml(shot.tag || 'GAMEPLAY')}
          </span>
          ${
            hasHours
              ? `<span class="hours-badge text-[10px]">⏱ ${escapeHtml(
                  formatHoursLabel(shot.hoursAtCapture)
                )}</span>`
              : ''
          }
        </div>

        <div class="absolute top-2 right-2 flex items-center gap-1">
          <button
            type="button"
            data-wb-shot="${escapeHtml(shot.id)}"
            class="px-1.5 py-0.5 border-2 border-[#11111e] text-[10px] font-bold cursor-pointer transition-transform hover:scale-105 ${
              isOnBoard ? 'bg-[#20b2aa] text-[#11111e]' : 'bg-[#fffdf7] text-[#11111e]'
            }"
            title="${
              isOnBoard
                ? 'Já está na Whiteboard (clique para focar no quadro)'
                : 'Enviar esta print para a Whiteboard Infinita'
            }"
          >
            🕸️${isOnBoard ? '✓' : '+'}
          </button>
          <span class="px-2 py-0.5 bg-[#11111e]/85 text-[#9ed8d7] border border-[#20b2aa] text-[10px] font-bold">
            ${shot.device === 'MOBILE' ? '📱' : '🖥️'}
          </span>
          <button
            type="button"
            data-fav-shot="${escapeHtml(shot.id)}"
            class="fav-btn ${shot.favorite ? 'is-active' : ''} text-[11px] px-1.5 py-0.5"
            title="${shot.favorite ? 'Remover favorito' : 'Favoritar print'}"
            aria-label="Favoritar print"
          >
            ♥
          </button>
        </div>
      </div>

      <div class="p-3 bg-[#fffdf7] flex-1 flex flex-col justify-between gap-2">
        <p class="text-xs font-bold text-[#11111e] line-clamp-2">
          ${escapeHtml(shot.caption || 'Print sem legenda')}
        </p>
        <div class="flex items-center justify-between text-[10px] font-semibold text-[#593e99]">
          <span>${escapeHtml(formatDatePtBR(shot.createdAt))}</span>
          <span data-card-action-label class="${
            bulkEditMode
              ? isBulkSel
                ? 'text-[#16857f] font-bold'
                : 'text-[#593e99] font-bold'
              : 'text-[#f37335] font-bold'
          }">${
            bulkEditMode
              ? isBulkSel
                ? '✓ SELECIONADA'
                : 'MARCAR ☐'
              : 'AMPLIAR ⤢'
          }</span>
        </div>
      </div>
    `;

    const favShotBtn = card.querySelector('[data-fav-shot]');
    if (favShotBtn) {
      favShotBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          await store.updateScreenshot(shot.id, { favorite: !shot.favorite });
        } catch (_) {
          showToast('Erro ao favoritar print.', 'error');
        }
      });
    }

    const wbShotBtn = card.querySelector('[data-wb-shot]');
    if (wbShotBtn) {
      wbShotBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        sendScreenshotToWhiteboard(shot.id, true);
      });
    }

    grid.appendChild(card);
  });
}

// ============================================================================
// 9B. WHITEBOARD INFINITA (WHITEBOARD.EXE — CARDS, PONTOS NAS PRINTS & FIOS)
// ============================================================================

function generateWbId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getNextWbZIndex() {
  let maxZ = 0;
  for (const n of wbWorking.nodes) {
    if ((n.zIndex || 0) > maxZ) maxZ = n.zIndex;
  }
  return Math.min(2800, maxZ + 1);
}

function persistWhiteboardNow() {
  if (!currentGameId) return;
  if (wbSaveDebounceTimer) {
    clearTimeout(wbSaveDebounceTimer);
    wbSaveDebounceTimer = null;
  }
  const now = Date.now();
  wbWorking.updatedAt = now;
  wbLastLocalUpdatedAt = now;
  wbLastLocalMutationAt = now;
  updateGameWhiteboardCounters();
  saveViewportLocally(currentGameId, wbWorking.viewport);
  store.saveGameWhiteboard(currentGameId, wbWorking, { silent: true }).catch((err) => {
    console.error('Erro ao salvar whiteboard:', err);
  });
}

function persistWhiteboardDebounced(delayMs = 700) {
  if (!currentGameId) return;
  const now = Date.now();
  wbWorking.updatedAt = now;
  wbLastLocalUpdatedAt = now;
  wbLastLocalMutationAt = now;
  updateGameWhiteboardCounters();
  saveViewportLocally(currentGameId, wbWorking.viewport);
  if (wbSaveDebounceTimer) clearTimeout(wbSaveDebounceTimer);
  wbSaveDebounceTimer = setTimeout(() => {
    wbSaveDebounceTimer = null;
    if (currentGameId) {
      const flushTs = Date.now();
      wbWorking.updatedAt = flushTs;
      wbLastLocalUpdatedAt = flushTs;
      wbLastLocalMutationAt = flushTs;
      store.saveGameWhiteboard(currentGameId, wbWorking, { silent: true }).catch((err) => {
        console.error('Erro ao salvar whiteboard:', err);
      });
    }
  }, delayMs);
}

function screenToWorld(clientX, clientY) {
  const viewport = document.getElementById('wb-viewport');
  if (!viewport) return { x: 0, y: 0 };
  const rect = viewport.getBoundingClientRect();
  const vp = wbWorking.viewport;
  return {
    x: (clientX - rect.left - vp.panX) / vp.zoom,
    y: (clientY - rect.top - vp.panY) / vp.zoom
  };
}

function getViewportCenterWorld() {
  const viewport = document.getElementById('wb-viewport');
  if (!viewport) return { x: 200, y: 160 };
  const rect = viewport.getBoundingClientRect();
  const vp = wbWorking.viewport;
  const w = rect.width || 800;
  const h = rect.height || 520;
  return {
    x: (w / 2 - vp.panX) / vp.zoom,
    y: (h / 2 - vp.panY) / vp.zoom
  };
}

function applyWhiteboardViewportTransform() {
  const viewport = document.getElementById('wb-viewport');
  const world = document.getElementById('wb-world');
  const zoomBtn = document.getElementById('btn-wb-zoom-reset');
  const vp = wbWorking.viewport;

  if (world) {
    world.style.transform = `translate(${vp.panX}px, ${vp.panY}px) scale(${vp.zoom})`;
  }
  if (viewport) {
    const s1 = Math.max(8, 28 * vp.zoom);
    const s2 = Math.max(40, 140 * vp.zoom);
    viewport.style.backgroundSize = `${s1}px ${s1}px, ${s2}px ${s2}px`;
    viewport.style.backgroundPosition = `${vp.panX}px ${vp.panY}px, ${vp.panX}px ${vp.panY}px`;
  }
  if (zoomBtn) {
    zoomBtn.textContent = `${Math.round(vp.zoom * 100)}%`;
  }
  renderWhiteboardMinimap();
}

function zoomWhiteboardAt(newZoomRaw, clientX = null, clientY = null) {
  const viewport = document.getElementById('wb-viewport');
  if (!viewport) return;
  const rect = viewport.getBoundingClientRect();
  const oldZoom = wbWorking.viewport.zoom || 1;
  const nextZoom = Math.min(3, Math.max(0.2, Math.round(newZoomRaw * 1000) / 1000));

  const focalX = clientX !== null ? clientX - rect.left : rect.width / 2;
  const focalY = clientY !== null ? clientY - rect.top : rect.height / 2;

  const worldX = (focalX - wbWorking.viewport.panX) / oldZoom;
  const worldY = (focalY - wbWorking.viewport.panY) / oldZoom;

  wbWorking.viewport.zoom = nextZoom;
  wbWorking.viewport.panX = Math.round((focalX - worldX * nextZoom) * 10) / 10;
  wbWorking.viewport.panY = Math.round((focalY - worldY * nextZoom) * 10) / 10;

  applyWhiteboardViewportTransform();
  saveViewportLocally(currentGameId, wbWorking.viewport);
}

function fitWhiteboardToContent() {
  const viewport = document.getElementById('wb-viewport');
  if (!viewport) return;
  const rect = viewport.getBoundingClientRect();
  const vw = rect.width || 800;
  const vh = rect.height || 520;

  if (wbWorking.nodes.length === 0) {
    wbWorking.viewport = { panX: 60, panY: 60, zoom: 1 };
    applyWhiteboardViewportTransform();
    saveViewportLocally(currentGameId, wbWorking.viewport);
    return;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  wbWorking.nodes.forEach((node) => {
    const el = document.querySelector(`[data-wb-node-id="${CSS.escape(node.id)}"]`);
    const w = node.width || 320;
    const h = el ? el.offsetHeight : (node.type === 'note' ? 150 : Math.round(w * 0.62) + 32);
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + w);
    maxY = Math.max(maxY, node.y + h);
  });

  const pad = 70;
  const contentW = Math.max(200, maxX - minX + pad * 2);
  const contentH = Math.max(160, maxY - minY + pad * 2);
  const fitZoom = Math.min(1.25, Math.max(0.22, Math.min(vw / contentW, vh / contentH)));

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  wbWorking.viewport.zoom = Math.round(fitZoom * 1000) / 1000;
  wbWorking.viewport.panX = Math.round((vw / 2 - centerX * wbWorking.viewport.zoom) * 10) / 10;
  wbWorking.viewport.panY = Math.round((vh / 2 - centerY * wbWorking.viewport.zoom) * 10) / 10;

  applyWhiteboardViewportTransform();
  renderWhiteboardEdges();
  saveViewportLocally(currentGameId, wbWorking.viewport);
}

function focusWhiteboardNode(node) {
  const viewport = document.getElementById('wb-viewport');
  if (!viewport || !node) return;
  const rect = viewport.getBoundingClientRect();
  const vw = rect.width || 800;
  const vh = rect.height || 520;
  const w = node.width || 320;
  const h = node.type === 'note' ? 140 : Math.round(w * 0.62);
  const z = wbWorking.viewport.zoom || 1;

  wbWorking.viewport.panX = Math.round((vw / 2 - (node.x + w / 2) * z) * 10) / 10;
  wbWorking.viewport.panY = Math.round((vh / 2 - (node.y + h / 2) * z) * 10) / 10;
  applyWhiteboardViewportTransform();
  saveViewportLocally(currentGameId, wbWorking.viewport);
}

function setWhiteboardFullscreen(enabled) {
  wbIsFullscreen = Boolean(enabled);
  const win = document.getElementById('wb-window');
  const btn = document.getElementById('btn-wb-fullscreen');
  if (win) win.classList.toggle('is-fullscreen', wbIsFullscreen);
  if (btn) btn.textContent = wbIsFullscreen ? '🗗 SAIR TELA CHEIA' : '⛶ TELA CHEIA';
  document.body.style.overflow = wbIsFullscreen ? 'hidden' : '';
  requestAnimationFrame(() => {
    applyWhiteboardViewportTransform();
    renderWhiteboardEdges();
  });
}

function setWhiteboardTool(nextTool) {
  const valid = ['select', 'connect', 'note', 'pen', 'highlighter', 'rect', 'circle', 'eraser'];
  wbTool = valid.includes(nextTool) ? nextTool : 'select';
  if (wbTool !== 'connect') {
    wbConnectingFromPinId = null;
    wbDraftCursorWorld = null;
  }
  wbActiveStrokeDraft = null;
  updateWhiteboardToolbarUI();
  updateWhiteboardHud();
  renderWhiteboardEdges();
  renderWhiteboardDrawings();
}

function updateWhiteboardToolbarUI() {
  const viewport = document.getElementById('wb-viewport');
  if (viewport) viewport.setAttribute('data-wb-tool', wbTool);

  document.querySelectorAll('[data-wb-set-tool]').forEach((btn) => {
    const t = btn.getAttribute('data-wb-set-tool');
    const isActive = t === wbTool;
    const isDraw = WB_DRAW_TOOLS.has(t) || t === 'eraser';
    btn.classList.toggle('is-active', isActive && !isDraw);
    btn.classList.toggle('is-draw-active', isActive && isDraw);
  });

  document.querySelectorAll('[data-wb-color]').forEach((sw) => {
    sw.classList.toggle(
      'is-active',
      sw.getAttribute('data-wb-color')?.toLowerCase() === wbActiveColor.toLowerCase()
    );
  });

  const sizeSelect = document.getElementById('wb-draw-size');
  if (sizeSelect && Number(sizeSelect.value) !== wbDrawSize) {
    sizeSelect.value = String(wbDrawSize);
  }

  const styleBtn = document.getElementById('btn-wb-line-style');
  const dashBtn = document.getElementById('btn-wb-line-dashed');
  const arrowBtn = document.getElementById('btn-wb-line-arrow');
  const drawerBtn = document.getElementById('btn-wb-toggle-drawer');
  const drawerEl = document.getElementById('wb-prints-drawer');

  if (styleBtn) styleBtn.textContent = wbLineStyle === 'curve' ? '~ CURVA' : '/ RETA';
  if (dashBtn) {
    dashBtn.textContent = wbLineDashed ? '-- TRACEJADA' : '— SÓLIDA';
    dashBtn.classList.toggle('is-active', wbLineDashed);
  }
  if (arrowBtn) {
    arrowBtn.textContent = wbLineDirected ? '▶ SETA' : '— SEM SETA';
    arrowBtn.classList.toggle('is-active', wbLineDirected);
  }
  if (drawerEl) drawerEl.classList.toggle('hidden', !wbDrawerOpen);
  if (drawerBtn) drawerBtn.classList.toggle('is-teal-active', wbDrawerOpen);
}

function updateWhiteboardHud() {
  const hud = document.getElementById('wb-hud-banner');
  if (!hud) return;

  if (wbConnectingFromPinId) {
    hud.textContent =
      '🔗 ORIGEM MARCADA! Clique em qualquer ponto de outra print (ou nota) para criar a conexão • ESC cancela';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'connect') {
    hud.textContent =
      '📍 MODO CONECTAR: Clique exatamente sobre um detalhe da print (1º ponto) e depois em outro ponto (2º ponto)';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'note') {
    hud.textContent = '📝 MODO NOTA: Clique em qualquer espaço do quadro para colar uma nota de teoria';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'pen') {
    hud.textContent = '🖊 CANETA LIVRE: Arraste em qualquer lugar (mesmo sobre prints) para desenhar rotas e rabiscos';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'highlighter') {
    hud.textContent = '🖍 MARCA-TEXTO: Destaque áreas, mapas ou textos com traço semitransparente';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'rect') {
    hud.textContent = '▭ RETÂNGULO: Arraste para destacar uma região quadrada ou moldura no quadro';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'circle') {
    hud.textContent = '◯ CÍRCULO: Arraste para circular segredos, portas ou itens ocultos';
    hud.classList.remove('hidden');
    return;
  }

  if (wbTool === 'eraser') {
    hud.textContent = '⌫ BORRACHA: Clique sobre qualquer traço ou forma desenhada para apagá-la';
    hud.classList.remove('hidden');
    return;
  }

  hud.classList.add('hidden');
}

function sendScreenshotToWhiteboard(shotId, switchAndFocus = true) {
  if (!currentGameId || !shotId) return;
  let existingNode = wbWorking.nodes.find(
    (n) => n.type === 'print' && n.screenshotId === shotId
  );

  if (!existingNode) {
    const center = getViewportCenterWorld();
    const offsetIdx = wbWorking.nodes.length % 6;
    const x = Math.round(center.x - 170 + offsetIdx * 28);
    const y = Math.round(center.y - 110 + offsetIdx * 24);
    existingNode = {
      id: generateWbId('wbnode'),
      type: 'print',
      screenshotId: shotId,
      x,
      y,
      width: 340,
      zIndex: getNextWbZIndex()
    };
    wbWorking.nodes.push(existingNode);
    wbSelection = { type: 'node', id: existingNode.id };
    persistWhiteboardNow();
    renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
    showToast('Print adicionada à Whiteboard Infinita! 🕸️', 'success');
  } else {
    existingNode.zIndex = getNextWbZIndex();
    wbSelection = { type: 'node', id: existingNode.id };
  }

  if (switchAndFocus) {
    if (gameActiveTab !== 'whiteboard') {
      setGameActiveTab('whiteboard', true);
      requestAnimationFrame(() => {
        focusWhiteboardNode(existingNode);
        renderWhiteboard();
      });
    } else {
      focusWhiteboardNode(existingNode);
      renderWhiteboard();
    }
  } else {
    renderWhiteboard();
  }
}

function addAllPrintsToWhiteboard() {
  if (!currentGameId) return;
  const gamePrints = sortGamePrintsList(
    appState.screenshotsList.filter((s) => s.gameId === currentGameId),
    gallerySort
  );
  if (gamePrints.length === 0) {
    showToast('Envie prints na galeria primeiro para adicioná-las ao quadro!', 'info');
    return;
  }

  const existingIds = new Set(
    wbWorking.nodes.filter((n) => n.type === 'print').map((n) => n.screenshotId)
  );
  const missing = gamePrints.filter((s) => !existingIds.has(s.id));

  if (missing.length === 0) {
    showToast('Todas as prints deste jogo já estão no quadro!', 'info');
    fitWhiteboardToContent();
    return;
  }

  const startCount = wbWorking.nodes.length;
  const cols = 3;
  missing.forEach((shot, i) => {
    const slot = startCount + i;
    const col = slot % cols;
    const row = Math.floor(slot / cols);
    wbWorking.nodes.push({
      id: generateWbId('wbnode'),
      type: 'print',
      screenshotId: shot.id,
      x: 60 + col * 390,
      y: 60 + row * 280,
      width: 340,
      zIndex: getNextWbZIndex()
    });
  });

  persistWhiteboardNow();
  renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
  renderWhiteboard();
  requestAnimationFrame(() => fitWhiteboardToContent());
  showToast(`${missing.length} print(s) adicionada(s) ao quadro!`, 'success');
}

function addStickyNoteToWhiteboard(worldX = null, worldY = null) {
  const center = getViewportCenterWorld();
  const x = Math.round(worldX !== null ? worldX - 115 : center.x - 115);
  const y = Math.round(worldY !== null ? worldY - 60 : center.y - 60);

  const noteNode = {
    id: generateWbId('wbnode'),
    type: 'note',
    x,
    y,
    width: 240,
    title: '',
    text: '',
    color: 'yellow',
    zIndex: getNextWbZIndex()
  };

  wbWorking.nodes.push(noteNode);
  wbSelection = { type: 'node', id: noteNode.id };
  if (wbTool === 'note') {
    setWhiteboardTool('select');
  }
  persistWhiteboardNow();
  renderWhiteboard();

  requestAnimationFrame(() => {
    const ta = document.querySelector(
      `[data-wb-node-id="${CSS.escape(noteNode.id)}"] .wb-note-textarea`
    );
    ta?.focus();
  });
}

function createPinOnNode(nodeId, u, v, label = '') {
  const cleanU = Math.min(0.98, Math.max(0.02, Math.round(u * 10000) / 10000));
  const cleanV = Math.min(0.98, Math.max(0.02, Math.round(v * 10000) / 10000));
  const pin = {
    id: generateWbId('wbpin'),
    nodeId,
    u: cleanU,
    v: cleanV,
    label,
    color: wbActiveColor
  };
  wbWorking.pins.push(pin);
  return pin;
}

function completeOrStartPinConnection(pinId) {
  if (!pinId) return;

  if (!wbConnectingFromPinId) {
    wbConnectingFromPinId = pinId;
    wbSelection = { type: 'pin', id: pinId };
    updateWhiteboardHud();
    renderWhiteboard();
    return;
  }

  if (wbConnectingFromPinId === pinId) {
    wbConnectingFromPinId = null;
    wbDraftCursorWorld = null;
    updateWhiteboardHud();
    renderWhiteboard();
    return;
  }

  const existingEdge = wbWorking.edges.find(
    (e) =>
      (e.fromPinId === wbConnectingFromPinId && e.toPinId === pinId) ||
      (!e.directed && e.fromPinId === pinId && e.toPinId === wbConnectingFromPinId)
  );

  if (existingEdge) {
    wbSelection = { type: 'edge', id: existingEdge.id };
    wbConnectingFromPinId = null;
    wbDraftCursorWorld = null;
    updateWhiteboardHud();
    renderWhiteboard();
    showToast('Esses dois pontos já estão conectados!', 'info');
    return;
  }

  const newEdge = {
    id: generateWbId('wbedge'),
    fromPinId: wbConnectingFromPinId,
    toPinId: pinId,
    label: '',
    color: wbActiveColor,
    style: wbLineStyle,
    dashed: wbLineDashed,
    directed: wbLineDirected
  };

  wbWorking.edges.push(newEdge);
  wbConnectingFromPinId = null;
  wbDraftCursorWorld = null;
  wbSelection = { type: 'edge', id: newEdge.id };
  persistWhiteboardNow();
  updateWhiteboardHud();
  renderWhiteboard();
  showToast('Pontos interconectados! Adicione um rótulo abaixo se quiser.', 'success');
}

function deleteWhiteboardSelection(target = wbSelection) {
  if (!target) return;

  if (target.type === 'edge') {
    wbWorking.edges = wbWorking.edges.filter((e) => e.id !== target.id);
    if (wbSelection?.id === target.id) wbSelection = null;
    persistWhiteboardNow();
    renderWhiteboard();
    return;
  }

  if (target.type === 'pin') {
    wbWorking.pins = wbWorking.pins.filter((p) => p.id !== target.id);
    wbWorking.edges = wbWorking.edges.filter(
      (e) => e.fromPinId !== target.id && e.toPinId !== target.id
    );
    if (wbConnectingFromPinId === target.id) {
      wbConnectingFromPinId = null;
      wbDraftCursorWorld = null;
    }
    if (wbSelection?.id === target.id) wbSelection = null;
    persistWhiteboardNow();
    updateWhiteboardHud();
    renderWhiteboard();
    return;
  }

  if (target.type === 'node') {
    const removedPinIds = new Set(
      wbWorking.pins.filter((p) => p.nodeId === target.id).map((p) => p.id)
    );
    wbWorking.nodes = wbWorking.nodes.filter((n) => n.id !== target.id);
    wbWorking.pins = wbWorking.pins.filter((p) => p.nodeId !== target.id);
    wbWorking.edges = wbWorking.edges.filter(
      (e) => !removedPinIds.has(e.fromPinId) && !removedPinIds.has(e.toPinId)
    );
    if (wbConnectingFromPinId && removedPinIds.has(wbConnectingFromPinId)) {
      wbConnectingFromPinId = null;
      wbDraftCursorWorld = null;
    }
    if (wbSelection?.id === target.id) wbSelection = null;
    persistWhiteboardNow();
    renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
    updateWhiteboardHud();
    renderWhiteboard();
  }
}

function renderWhiteboardDrawer() {
  const listEl = document.getElementById('wb-drawer-list');
  if (!listEl || !currentGameId) return;

  const gamePrints = sortGamePrintsList(
    appState.screenshotsList.filter((s) => s.gameId === currentGameId),
    gallerySort
  );
  const onBoardMap = new Map();
  wbWorking.nodes.forEach((n) => {
    if (n.type === 'print') onBoardMap.set(n.screenshotId, n);
  });

  listEl.innerHTML = '';

  if (gamePrints.length === 0) {
    listEl.innerHTML = `
      <div class="p-3 bg-[#fffdf7] border-2 border-dashed border-[#11111e]/40 text-center space-y-2">
        <p class="text-[11px] font-bold text-[#593e99]">Nenhuma print salva neste jogo ainda.</p>
        <p class="text-[10px] font-medium text-[#11111e]">Cole com <strong>Ctrl+V</strong> aqui mesmo ou envie na aba Galeria!</p>
      </div>
    `;
    return;
  }

  gamePrints.forEach((shot) => {
    const existingNode = onBoardMap.get(shot.id);
    const item = document.createElement('div');
    item.className =
      'bg-[#fffdf7] border-2 border-[#11111e] pixel-shadow-sm overflow-hidden flex flex-col';
    item.innerHTML = `
      <div class="relative bg-[#141236] aspect-video border-b border-[#11111e]">
        <img src="${escapeHtml(shot.imageUrl)}" alt="${escapeHtml(shot.caption || 'Print')}" class="w-full h-full object-cover block" loading="lazy" />
        <span class="absolute top-1 left-1 px-1.5 py-0.5 bg-[#f7c548] text-[#11111e] border border-[#11111e] text-[9px] font-bold">
          ${escapeHtml(shot.tag || 'GAMEPLAY')}
        </span>
      </div>
      <div class="p-2 flex items-center justify-between gap-1.5">
        <span class="text-[10px] font-bold text-[#11111e] truncate flex-1" title="${escapeHtml(shot.caption || 'Print sem legenda')}">
          ${escapeHtml(shot.caption || 'Print sem legenda')}
        </span>
        <button
          type="button"
          class="px-2 py-0.5 border border-[#11111e] text-[9.5px] font-bold cursor-pointer flex-shrink-0 ${
            existingNode
              ? 'bg-[#e8d9bd] text-[#11111e] hover:bg-[#f7c548]'
              : 'bg-[#20b2aa] text-[#11111e] hover:bg-[#f7c548]'
          }"
        >
          ${existingNode ? '🎯 FOCAR' : '+ QUADRO'}
        </button>
      </div>
    `;
    const btn = item.querySelector('button');
    btn?.addEventListener('click', () => {
      sendScreenshotToWhiteboard(shot.id, true);
    });
    listEl.appendChild(item);
  });
}

function getPinWorldPositionFromDOM(pin) {
  const viewport = document.getElementById('wb-viewport');
  if (!viewport || !pin) return null;
  const surface = document.querySelector(
    `[data-wb-node-id="${CSS.escape(pin.nodeId)}"] .wb-node-surface`
  );
  if (!surface) return null;

  const vpRect = viewport.getBoundingClientRect();
  const surfRect = surface.getBoundingClientRect();
  if (surfRect.width === 0 && surfRect.height === 0) return null;

  const vp = wbWorking.viewport;
  const screenX = surfRect.left + pin.u * surfRect.width;
  const screenY = surfRect.top + pin.v * surfRect.height;

  return {
    x: (screenX - vpRect.left - vp.panX) / vp.zoom,
    y: (screenY - vpRect.top - vp.panY) / vp.zoom
  };
}

function computeEdgeGeometry(p1, p2, style) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy) || 1;

  // Shorten hit-area endpoints by 14px so clicking directly on a Pin never hits the edge stroke
  const trim = Math.min(14, dist * 0.25);
  const ux = dx / dist;
  const uy = dy / dist;
  const h1 = { x: p1.x + ux * trim, y: p1.y + uy * trim };
  const h2 = { x: p2.x - ux * trim, y: p2.y - uy * trim };

  if (style === 'straight' || dist < 30) {
    return {
      pathD: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
      hitD: `M ${h1.x.toFixed(1)} ${h1.y.toFixed(1)} L ${h2.x.toFixed(1)} ${h2.y.toFixed(1)}`,
      midX: (p1.x + p2.x) / 2,
      midY: (p1.y + p2.y) / 2
    };
  }

  const bend = Math.min(140, Math.max(28, dist * 0.24));
  let c1x;
  let c1y;
  let c2x;
  let c2y;

  if (Math.abs(dx) >= Math.abs(dy) * 0.65) {
    const dirX = dx >= 0 ? 1 : -1;
    const sag = Math.min(45, dist * 0.08);
    c1x = p1.x + dirX * bend;
    c1y = p1.y + sag;
    c2x = p2.x - dirX * bend;
    c2y = p2.y + sag;
  } else {
    const dirY = dy >= 0 ? 1 : -1;
    c1x = p1.x;
    c1y = p1.y + dirY * bend;
    c2x = p2.x;
    c2y = p2.y - dirY * bend;
  }

  // Exact midpoint of cubic Bezier at t = 0.5
  const midX = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const midY = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;

  return {
    pathD: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
    hitD: `M ${h1.x.toFixed(1)} ${h1.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${h2.x.toFixed(1)} ${h2.y.toFixed(1)}`,
    midX,
    midY,
    c1x,
    c1y,
    c2x,
    c2y
  };
}

function renderWhiteboardEdges() {
  const svg = document.getElementById('wb-edges-svg');
  const labelsLayer = document.getElementById('wb-edge-labels-layer');
  if (!svg || !labelsLayer) return;

  const pinCoords = new Map();
  wbWorking.pins.forEach((pin) => {
    const pos = getPinWorldPositionFromDOM(pin);
    if (pos) pinCoords.set(pin.id, pos);
  });

  const usedColors = new Set([wbActiveColor]);
  wbWorking.edges.forEach((e) => usedColors.add(e.color || '#f37335'));

  let defsHtml = '<defs>';
  const markerIdByColor = new Map();
  Array.from(usedColors).forEach((color, idx) => {
    const mId = `wb-arrow-${idx}`;
    markerIdByColor.set(color, mId);
    defsHtml += `
      <marker id="${mId}" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 1 1 L 11 6 L 1 11 z" fill="${escapeHtml(color)}" stroke="#11111e" stroke-width="1.2" />
      </marker>
    `;
  });
  defsHtml += '</defs>';

  let pathsHtml = '';
  labelsLayer.innerHTML = '';

  wbWorking.edges.forEach((edge) => {
    const p1 = pinCoords.get(edge.fromPinId);
    const p2 = pinCoords.get(edge.toPinId);
    if (!p1 || !p2) return;

    const color = edge.color || '#f37335';
    const markerId = markerIdByColor.get(color);
    const isSelected = wbSelection?.type === 'edge' && wbSelection.id === edge.id;
    const geom = computeEdgeGeometry(p1, p2, edge.style);
    const dashAttr = edge.dashed ? 'stroke-dasharray="9 7"' : '';
    const markerAttr = edge.directed && markerId ? `marker-end="url(#${markerId})"` : '';

    pathsHtml += `
      <g class="wb-edge-group ${isSelected ? 'is-selected' : ''}" data-wb-edge-id="${escapeHtml(edge.id)}">
        <path class="wb-edge-shadow" d="${geom.pathD}" ${dashAttr} />
        <path class="wb-edge-path" d="${geom.pathD}" stroke="${escapeHtml(color)}" ${dashAttr} ${markerAttr} />
        <path class="wb-edge-hit" d="${geom.hitD}" data-wb-edge-hit="${escapeHtml(edge.id)}" />
      </g>
    `;

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `wb-edge-pill ${isSelected ? 'is-selected' : ''}`;
    pill.style.left = `${geom.midX.toFixed(1)}px`;
    pill.style.top = `${geom.midY.toFixed(1)}px`;
    pill.style.borderColor = isSelected ? '#11111e' : color;

    if (edge.label && edge.label.trim()) {
      pill.innerHTML = `<span class="w-2 h-2 rounded-full inline-block flex-shrink-0" style="background:${escapeHtml(color)}"></span><span>${escapeHtml(edge.label)}</span>`;
    } else {
      pill.innerHTML = `<span class="w-2.5 h-2.5 rounded-full inline-block" style="background:${escapeHtml(color)}"></span>`;
      pill.classList.add('!px-1', '!py-1');
      pill.title = 'Clique para nomear ou editar esta conexão';
    }

    pill.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    pill.addEventListener('click', (ev) => {
      ev.stopPropagation();
      wbSelection = { type: 'edge', id: edge.id };
      renderWhiteboardEdges();
      renderWhiteboardInspector();
    });

    labelsLayer.appendChild(pill);
  });

  if (wbConnectingFromPinId && wbDraftCursorWorld) {
    const originPos = pinCoords.get(wbConnectingFromPinId);
    if (originPos) {
      const draftGeom = computeEdgeGeometry(originPos, wbDraftCursorWorld, wbLineStyle);
      const mId = markerIdByColor.get(wbActiveColor);
      const markerAttr = wbLineDirected && mId ? `marker-end="url(#${mId})"` : '';
      pathsHtml += `
        <path class="wb-edge-shadow" d="${draftGeom.pathD}" stroke-dasharray="7 6" />
        <path class="wb-edge-draft" d="${draftGeom.pathD}" stroke="${escapeHtml(wbActiveColor)}" ${markerAttr} />
      `;
    }
  }

  svg.innerHTML = defsHtml + pathsHtml;

  svg.querySelectorAll('[data-wb-edge-hit]').forEach((hitEl) => {
    hitEl.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    hitEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const edgeId = hitEl.getAttribute('data-wb-edge-hit');
      if (edgeId) {
        wbSelection = { type: 'edge', id: edgeId };
        renderWhiteboardEdges();
        renderWhiteboardInspector();
      }
    });
  });
}

function renderWhiteboardInspector() {
  const box = document.getElementById('wb-inspector');
  if (!box) return;

  if (!wbSelection) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  if (wbSelection.type === 'edge') {
    const edge = wbWorking.edges.find((e) => e.id === wbSelection.id);
    if (!edge) {
      wbSelection = null;
      box.classList.add('hidden');
      return;
    }

    const swatches = WB_WIRE_COLORS.map(
      (c) => `
        <button
          type="button"
          data-insp-edge-color="${c.hex}"
          class="wb-color-swatch ${(edge.color || '').toLowerCase() === c.hex.toLowerCase() ? 'is-active' : ''}"
          style="background:${c.hex}"
          title="Cor ${c.name}"
        ></button>
      `
    ).join('');

    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="font-pixel text-[9px] text-[#593e99]">🔗 CONEXÃO:</span>
        <input
          id="wb-insp-edge-label"
          type="text"
          maxlength="80"
          value="${escapeHtml(edge.label || '')}"
          placeholder="Rótulo (ex: Abre esta porta)..."
          class="px-2 py-1 bg-white border-2 border-[#11111e] text-xs font-bold w-44 sm:w-52 focus:outline-none"
        />
        <div class="flex items-center gap-1">${swatches}</div>
        <button type="button" id="wb-insp-edge-style" class="wb-tool-btn !py-1 !px-2 text-[10px]">
          ${edge.style === 'straight' ? '/ Reta' : '~ Curva'}
        </button>
        <button type="button" id="wb-insp-edge-dash" class="wb-tool-btn !py-1 !px-2 text-[10px]">
          ${edge.dashed ? '-- Tracejada' : '— Sólida'}
        </button>
        <button type="button" id="wb-insp-edge-arrow" class="wb-tool-btn !py-1 !px-2 text-[10px]">
          ${edge.directed ? '▶ Seta' : '— Sem Seta'}
        </button>
        <button type="button" id="wb-insp-edge-flip" class="wb-tool-btn !py-1 !px-2 text-[10px]" title="Inverter sentido da seta">
          &lt;-&gt;
        </button>
        <button type="button" id="wb-insp-delete" class="wb-tool-btn !py-1 !px-2 text-[10px] !bg-[#f37335]" title="Excluir conexão (Delete)">
          🗑
        </button>
      </div>
    `;

    const labelInput = document.getElementById('wb-insp-edge-label');
    labelInput?.addEventListener('input', (e) => {
      edge.label = e.target.value;
      renderWhiteboardEdges();
      persistWhiteboardDebounced();
    });
    labelInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        labelInput.blur();
      }
    });

    box.querySelectorAll('[data-insp-edge-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        edge.color = btn.getAttribute('data-insp-edge-color') || '#f37335';
        persistWhiteboardNow();
        renderWhiteboardEdges();
        renderWhiteboardInspector();
      });
    });

    document.getElementById('wb-insp-edge-style')?.addEventListener('click', () => {
      edge.style = edge.style === 'straight' ? 'curve' : 'straight';
      persistWhiteboardNow();
      renderWhiteboardEdges();
      renderWhiteboardInspector();
    });

    document.getElementById('wb-insp-edge-dash')?.addEventListener('click', () => {
      edge.dashed = !edge.dashed;
      persistWhiteboardNow();
      renderWhiteboardEdges();
      renderWhiteboardInspector();
    });

    document.getElementById('wb-insp-edge-arrow')?.addEventListener('click', () => {
      edge.directed = !edge.directed;
      persistWhiteboardNow();
      renderWhiteboardEdges();
      renderWhiteboardInspector();
    });

    document.getElementById('wb-insp-edge-flip')?.addEventListener('click', () => {
      const tmp = edge.fromPinId;
      edge.fromPinId = edge.toPinId;
      edge.toPinId = tmp;
      edge.directed = true;
      persistWhiteboardNow();
      renderWhiteboardEdges();
      renderWhiteboardInspector();
    });

    document.getElementById('wb-insp-delete')?.addEventListener('click', () => {
      deleteWhiteboardSelection({ type: 'edge', id: edge.id });
    });
    return;
  }

  if (wbSelection.type === 'pin') {
    const pin = wbWorking.pins.find((p) => p.id === wbSelection.id);
    if (!pin) {
      wbSelection = null;
      box.classList.add('hidden');
      return;
    }

    const swatches = WB_WIRE_COLORS.map(
      (c) => `
        <button
          type="button"
          data-insp-pin-color="${c.hex}"
          class="wb-color-swatch ${(pin.color || '').toLowerCase() === c.hex.toLowerCase() ? 'is-active' : ''}"
          style="background:${c.hex}"
          title="Cor ${c.name}"
        ></button>
      `
    ).join('');

    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="font-pixel text-[9px] text-[#593e99]">📍 PONTO:</span>
        <input
          id="wb-insp-pin-label"
          type="text"
          maxlength="60"
          value="${escapeHtml(pin.label || '')}"
          placeholder="Nome do ponto (ex: Porta Trancada)..."
          class="px-2 py-1 bg-white border-2 border-[#11111e] text-xs font-bold w-44 sm:w-52 focus:outline-none"
        />
        <div class="flex items-center gap-1">${swatches}</div>
        <button type="button" id="wb-insp-pin-connect" class="wb-tool-btn !py-1 !px-2.5 text-[10px] !bg-[#20b2aa]">
          🔗 CONECTAR DAQUI
        </button>
        <button type="button" id="wb-insp-delete" class="wb-tool-btn !py-1 !px-2 text-[10px] !bg-[#f37335]" title="Excluir ponto e conexões ligadas">
          🗑
        </button>
      </div>
    `;

    const labelInput = document.getElementById('wb-insp-pin-label');
    labelInput?.addEventListener('input', (e) => {
      pin.label = e.target.value;
      const pinEl = document.querySelector(`[data-wb-pin-id="${CSS.escape(pin.id)}"]`);
      if (pinEl) {
        let tagEl = pinEl.querySelector('.wb-pin-tag');
        if (pin.label.trim()) {
          if (!tagEl) {
            tagEl = document.createElement('span');
            tagEl.className = 'wb-pin-tag';
            pinEl.appendChild(tagEl);
          }
          tagEl.textContent = pin.label.trim();
        } else if (tagEl) {
          tagEl.remove();
        }
      }
      persistWhiteboardDebounced();
    });

    box.querySelectorAll('[data-insp-pin-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pin.color = btn.getAttribute('data-insp-pin-color') || '#f37335';
        persistWhiteboardNow();
        renderWhiteboard();
      });
    });

    document.getElementById('wb-insp-pin-connect')?.addEventListener('click', () => {
      setWhiteboardTool('connect');
      wbConnectingFromPinId = pin.id;
      updateWhiteboardHud();
      renderWhiteboard();
    });

    document.getElementById('wb-insp-delete')?.addEventListener('click', () => {
      deleteWhiteboardSelection({ type: 'pin', id: pin.id });
    });
    return;
  }

  if (wbSelection.type === 'node') {
    const node = wbWorking.nodes.find((n) => n.id === wbSelection.id);
    if (!node) {
      wbSelection = null;
      box.classList.add('hidden');
      return;
    }

    box.classList.remove('hidden');
    if (node.type === 'note') {
      const noteSwatches = WB_NOTE_THEMES.map(
        (t) => `
          <button
            type="button"
            data-insp-note-theme="${t.key}"
            class="wb-color-swatch ${node.color === t.key ? 'is-active' : ''}"
            style="background:${t.hex}"
            title="${t.label}"
          ></button>
        `
      ).join('');

      box.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="font-pixel text-[9px] text-[#593e99]">📝 POST-IT:</span>
          <div class="flex items-center gap-1">${noteSwatches}</div>
          <button type="button" id="wb-insp-node-pin" class="wb-tool-btn !py-1 !px-2 text-[10px] !bg-[#20b2aa]">
            📍 CONECTAR NOTA
          </button>
          <button type="button" id="wb-insp-delete" class="wb-tool-btn !py-1 !px-2 text-[10px] !bg-[#f37335]">
            🗑 EXCLUIR NOTA
          </button>
        </div>
      `;

      box.querySelectorAll('[data-insp-note-theme]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextTheme = btn.getAttribute('data-insp-note-theme') || 'yellow';
          node.color = nextTheme;
          const noteEl = document.querySelector(`[data-wb-node-id="${CSS.escape(node.id)}"]`);
          if (noteEl) {
            WB_NOTE_THEMES.forEach((t) => noteEl.classList.remove(`wb-note-${t.key}`));
            noteEl.classList.add(`wb-note-${nextTheme}`);
          }
          persistWhiteboardNow();
          renderWhiteboardInspector();
        });
      });

      document.getElementById('wb-insp-node-pin')?.addEventListener('click', () => {
        let pin = wbWorking.pins.find((p) => p.nodeId === node.id);
        if (!pin) {
          pin = createPinOnNode(node.id, 0.5, 0.08, '');
          persistWhiteboardNow();
        }
        setWhiteboardTool('connect');
        wbConnectingFromPinId = pin.id;
        updateWhiteboardHud();
        renderWhiteboard();
      });

      document.getElementById('wb-insp-delete')?.addEventListener('click', () => {
        deleteWhiteboardSelection({ type: 'node', id: node.id });
      });
    } else {
      box.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="font-pixel text-[9px] text-[#593e99]">🖼 PRINT NO QUADRO:</span>
          <button type="button" id="wb-insp-print-connect" class="wb-tool-btn !py-1 !px-2.5 text-[10px] !bg-[#20b2aa]">
            📍 MARCAR PONTO NESTA PRINT
          </button>
          <button type="button" id="wb-insp-print-view" class="wb-tool-btn !py-1 !px-2 text-[10px]">
            🔍 ABRIR VIEWER
          </button>
          <button type="button" id="wb-insp-delete" class="wb-tool-btn !py-1 !px-2 text-[10px] !bg-[#f37335]" title="Remove apenas do quadro (a print continua salva na galeria)">
            🗑 TIRAR DO QUADRO
          </button>
        </div>
      `;

      document.getElementById('wb-insp-print-connect')?.addEventListener('click', () => {
        setWhiteboardTool('connect');
        showToast('Clique sobre o ponto exato da print que deseja marcar!', 'info');
      });

      document.getElementById('wb-insp-print-view')?.addEventListener('click', () => {
        const idx = currentFilteredScreenshots.findIndex((s) => s.id === node.screenshotId);
        if (idx >= 0) {
          openViewer(idx);
        } else {
          resetGalleryFilters();
          const allIdx = currentFilteredScreenshots.findIndex((s) => s.id === node.screenshotId);
          if (allIdx >= 0) openViewer(allIdx);
        }
      });

      document.getElementById('wb-insp-delete')?.addEventListener('click', () => {
        deleteWhiteboardSelection({ type: 'node', id: node.id });
      });
    }
  }
}

function attachNodeDragBehavior(handleEl, node, nodeEl) {
  handleEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || wbSpacePressed) return;
    if (e.target.closest('button') || e.target.closest('input') || e.target.closest('textarea')) {
      return;
    }
    e.stopPropagation();

    node.zIndex = getNextWbZIndex();
    nodeEl.style.zIndex = String(node.zIndex);
    wbSelection = { type: 'node', id: node.id };
    document.querySelectorAll('.wb-node').forEach((el) => {
      el.classList.toggle('is-selected', el === nodeEl);
    });
    renderWhiteboardInspector();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startNodeX = node.x;
    const startNodeY = node.y;
    let moved = false;
    wbIsInteracting = true;

    handleEl.setPointerCapture?.(e.pointerId);

    const onMove = (ev) => {
      const dx = (ev.clientX - startClientX) / (wbWorking.viewport.zoom || 1);
      const dy = (ev.clientY - startClientY) / (wbWorking.viewport.zoom || 1);
      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) moved = true;
      node.x = Math.round((startNodeX + dx) * 10) / 10;
      node.y = Math.round((startNodeY + dy) * 10) / 10;
      nodeEl.style.left = `${node.x}px`;
      nodeEl.style.top = `${node.y}px`;
      renderWhiteboardEdges();
      renderWhiteboardMinimap();
    };

    const onUp = (ev) => {
      handleEl.releasePointerCapture?.(ev.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      wbIsInteracting = false;
      if (moved) persistWhiteboardNow();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function attachNodeResizeBehavior(resizeEl, node, nodeEl) {
  resizeEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const startClientX = e.clientX;
    const startWidth = node.width || 320;
    const minW = node.type === 'note' ? 170 : 190;
    const maxW = node.type === 'note' ? 620 : 920;
    wbIsInteracting = true;
    resizeEl.setPointerCapture?.(e.pointerId);

    const onMove = (ev) => {
      const dx = (ev.clientX - startClientX) / (wbWorking.viewport.zoom || 1);
      node.width = Math.min(maxW, Math.max(minW, Math.round(startWidth + dx)));
      nodeEl.style.width = `${node.width}px`;
      renderWhiteboardEdges();
      renderWhiteboardMinimap();
    };

    const onUp = (ev) => {
      resizeEl.releasePointerCapture?.(ev.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      wbIsInteracting = false;
      persistWhiteboardNow();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function attachPinBehavior(pinEl, pin, surfaceEl) {
  pinEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    if (wbTool === 'connect' || wbConnectingFromPinId || e.shiftKey) {
      completeOrStartPinConnection(pin.id);
      return;
    }

    wbSelection = { type: 'pin', id: pin.id };
    document.querySelectorAll('.wb-pin').forEach((el) => {
      el.classList.toggle('is-selected', el === pinEl);
    });
    document.querySelectorAll('.wb-node').forEach((el) => el.classList.remove('is-selected'));
    renderWhiteboardEdges();
    renderWhiteboardInspector();

    const startX = e.clientX;
    const startY = e.clientY;
    let dragged = false;
    wbIsInteracting = true;
    pinEl.setPointerCapture?.(e.pointerId);

    const onMove = (ev) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) {
        dragged = true;
      }
      if (!dragged) return;
      const rect = surfaceEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nextU = Math.min(0.98, Math.max(0.02, (ev.clientX - rect.left) / rect.width));
      const nextV = Math.min(0.98, Math.max(0.02, (ev.clientY - rect.top) / rect.height));
      pin.u = Math.round(nextU * 10000) / 10000;
      pin.v = Math.round(nextV * 10000) / 10000;
      pinEl.style.left = `${pin.u * 100}%`;
      pinEl.style.top = `${pin.v * 100}%`;
      renderWhiteboardEdges();
    };

    const onUp = (ev) => {
      pinEl.releasePointerCapture?.(ev.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      wbIsInteracting = false;
      if (dragged) persistWhiteboardNow();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function renderWhiteboard() {
  const nodesLayer = document.getElementById('wb-nodes-layer');
  const emptyOverlay = document.getElementById('wb-empty-overlay');
  if (!nodesLayer) return;

  updateWhiteboardToolbarUI();
  updateWhiteboardHud();
  updateGameWhiteboardCounters();
  renderWhiteboardDrawer();

  const shotsById = new Map();
  appState.screenshotsList.forEach((s) => shotsById.set(s.id, s));

  const pinsByNode = new Map();
  wbWorking.pins.forEach((pin, idx) => {
    const arr = pinsByNode.get(pin.nodeId) || [];
    arr.push({ pin, globalNumber: idx + 1 });
    pinsByNode.set(pin.nodeId, arr);
  });

  nodesLayer.innerHTML = '';

  if (emptyOverlay) {
    emptyOverlay.classList.toggle('hidden', wbWorking.nodes.length > 0);
  }

  wbWorking.nodes.forEach((node) => {
    if (node.type === 'print') {
      const shot = shotsById.get(node.screenshotId);
      if (!shot) return;

      const isSelected = wbSelection?.type === 'node' && wbSelection.id === node.id;
      const nodeEl = document.createElement('div');
      nodeEl.className = `wb-node wb-node-print ${isSelected ? 'is-selected' : ''}`;
      nodeEl.setAttribute('data-wb-node-id', node.id);
      nodeEl.style.left = `${node.x}px`;
      nodeEl.style.top = `${node.y}px`;
      nodeEl.style.width = `${node.width || 340}px`;
      nodeEl.style.zIndex = String(node.zIndex || 1);

      const hasHours = shot.hoursAtCapture !== null && shot.hoursAtCapture !== undefined;
      nodeEl.innerHTML = `
        <div class="wb-node-header">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="px-1.5 py-0.5 bg-[#f7c548] text-[#11111e] border border-[#11111e] text-[9px] font-bold flex-shrink-0">
              ${escapeHtml(shot.tag || 'GAMEPLAY')}
            </span>
            ${
              hasHours
                ? `<span class="px-1 py-0.5 bg-[#141236] text-[#f7c548] text-[9px] font-bold flex-shrink-0">⏱${escapeHtml(
                    formatHoursLabel(shot.hoursAtCapture)
                  )}</span>`
                : ''
            }
            <span class="text-[10.5px] font-bold truncate" title="${escapeHtml(shot.caption || 'Print')}">
              ${escapeHtml(shot.caption || 'Print sem legenda')}
            </span>
          </div>
          <div class="flex items-center gap-1 flex-shrink-0">
            <button type="button" data-wb-card-pin class="wb-node-mini-btn" title="Marcar/conectar ponto nesta print">📍</button>
            <button type="button" data-wb-card-view class="wb-node-mini-btn" title="Ampliar no Viewer">🔍</button>
            <button type="button" data-wb-card-remove class="wb-node-mini-btn hover:!bg-[#f37335]" title="Remover do quadro">×</button>
          </div>
        </div>
        <div class="wb-node-surface wb-print-surface">
          <img src="${escapeHtml(shot.imageUrl)}" alt="${escapeHtml(shot.caption || 'Print')}" class="wb-print-img" />
        </div>
        <div class="wb-resize-handle" title="Arraste para redimensionar"></div>
      `;

      const headerEl = nodeEl.querySelector('.wb-node-header');
      const surfaceEl = nodeEl.querySelector('.wb-node-surface');
      const imgEl = nodeEl.querySelector('.wb-print-img');
      const resizeEl = nodeEl.querySelector('.wb-resize-handle');

      if (imgEl) {
        imgEl.addEventListener('load', () => {
          renderWhiteboardEdges();
          renderWhiteboardMinimap();
        });
      }

      if (headerEl) attachNodeDragBehavior(headerEl, node, nodeEl);
      if (resizeEl) attachNodeResizeBehavior(resizeEl, node, nodeEl);

      nodeEl.querySelector('[data-wb-card-pin]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setWhiteboardTool('connect');
        showToast('Clique exatamente no ponto da print que deseja conectar!', 'info');
      });

      nodeEl.querySelector('[data-wb-card-view]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const idx = currentFilteredScreenshots.findIndex((s) => s.id === shot.id);
        if (idx >= 0) {
          openViewer(idx);
        } else {
          resetGalleryFilters();
          const allIdx = currentFilteredScreenshots.findIndex((s) => s.id === shot.id);
          if (allIdx >= 0) openViewer(allIdx);
        }
      });

      nodeEl.querySelector('[data-wb-card-remove]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        deleteWhiteboardSelection({ type: 'node', id: node.id });
      });

      // Clicking or dragging on print image surface
      if (surfaceEl) {
        surfaceEl.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0 || wbSpacePressed) return;
          if (ev.target.closest('.wb-pin')) return;

          if (wbTool === 'connect' || wbConnectingFromPinId || ev.shiftKey) {
            ev.stopPropagation();
            const rect = surfaceEl.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const u = (ev.clientX - rect.left) / rect.width;
            const v = (ev.clientY - rect.top) / rect.height;
            const createdPin = createPinOnNode(node.id, u, v, '');
            persistWhiteboardNow();
            completeOrStartPinConnection(createdPin.id);
            return;
          }
        });

        // In 'select' mode, allow dragging card by its body OR double-clicking to drop a pin
        attachNodeDragBehavior(surfaceEl, node, nodeEl);

        surfaceEl.addEventListener('dblclick', (ev) => {
          if (ev.target.closest('.wb-pin')) return;
          ev.stopPropagation();
          const rect = surfaceEl.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const u = (ev.clientX - rect.left) / rect.width;
          const v = (ev.clientY - rect.top) / rect.height;
          const pin = createPinOnNode(node.id, u, v, '');
          wbSelection = { type: 'pin', id: pin.id };
          persistWhiteboardNow();
          renderWhiteboard();
          requestAnimationFrame(() => {
            document.getElementById('wb-insp-pin-label')?.focus();
          });
        });
      }

      // Render attached pins on this print
      const nodePins = pinsByNode.get(node.id) || [];
      nodePins.forEach(({ pin, globalNumber }) => {
        const pinEl = document.createElement('button');
        pinEl.type = 'button';
        const isPinSelected = wbSelection?.type === 'pin' && wbSelection.id === pin.id;
        const isOrigin = wbConnectingFromPinId === pin.id;
        pinEl.className = `wb-pin ${isPinSelected ? 'is-selected' : ''} ${
          isOrigin ? 'is-origin' : ''
        }`;
        pinEl.setAttribute('data-wb-pin-id', pin.id);
        pinEl.style.left = `${pin.u * 100}%`;
        pinEl.style.top = `${pin.v * 100}%`;
        pinEl.style.backgroundColor = pin.color || '#f37335';
        pinEl.innerHTML = `<span>${globalNumber}</span>${
          pin.label && pin.label.trim()
            ? `<span class="wb-pin-tag">${escapeHtml(pin.label.trim())}</span>`
            : ''
        }`;
        if (surfaceEl) {
          attachPinBehavior(pinEl, pin, surfaceEl);
          surfaceEl.appendChild(pinEl);
        }
      });

      nodesLayer.appendChild(nodeEl);
    } else {
      // Post-it Sticky Note Node (clean post-it without title header)
      const isSelected = wbSelection?.type === 'node' && wbSelection.id === node.id;
      const themeClass = `wb-note-${WB_NOTE_THEMES.some((t) => t.key === node.color) ? node.color : 'yellow'}`;
      const nodeEl = document.createElement('div');
      nodeEl.className = `wb-node wb-node-note ${themeClass} ${isSelected ? 'is-selected' : ''}`;
      nodeEl.setAttribute('data-wb-node-id', node.id);
      nodeEl.style.left = `${node.x}px`;
      nodeEl.style.top = `${node.y}px`;
      nodeEl.style.width = `${node.width || 240}px`;
      nodeEl.style.zIndex = String(node.zIndex || 1);

      nodeEl.innerHTML = `
        <div class="wb-postit-strip" title="Arraste pela borda superior para mover o post-it">
          <button type="button" data-wb-note-pin class="wb-node-mini-btn" title="Conectar este post-it a um ponto">📍</button>
          <button type="button" data-wb-card-remove class="wb-node-mini-btn hover:!bg-[#f37335]" title="Excluir post-it">×</button>
        </div>
        <div class="wb-node-surface wb-note-body">
          <textarea
            class="wb-note-textarea"
            placeholder="Escreva sua nota..."
            aria-label="Texto da nota"
          ></textarea>
        </div>
        <div class="wb-resize-handle" title="Arraste para redimensionar"></div>
      `;

      const stripEl = nodeEl.querySelector('.wb-postit-strip');
      const surfaceEl = nodeEl.querySelector('.wb-node-surface');
      const textareaEl = nodeEl.querySelector('.wb-note-textarea');
      const resizeEl = nodeEl.querySelector('.wb-resize-handle');

      if (textareaEl) {
        textareaEl.value = node.text || '';
      }

      if (stripEl) attachNodeDragBehavior(stripEl, node, nodeEl);
      if (resizeEl) attachNodeResizeBehavior(resizeEl, node, nodeEl);

      textareaEl?.addEventListener('pointerdown', (ev) => {
        if (wbSpacePressed || wbTool === 'connect' || wbConnectingFromPinId || ev.shiftKey || WB_DRAW_TOOLS.has(wbTool)) {
          return;
        }
        ev.stopPropagation();
      });

      textareaEl?.addEventListener('focus', () => {
        node.zIndex = getNextWbZIndex();
        nodeEl.style.zIndex = String(node.zIndex);
        wbSelection = { type: 'node', id: node.id };
        document.querySelectorAll('.wb-node').forEach((el) => {
          el.classList.toggle('is-selected', el === nodeEl);
        });
        renderWhiteboardInspector();
      });

      textareaEl?.addEventListener('input', (ev) => {
        node.text = ev.target.value;
        persistWhiteboardDebounced(700);
      });

      textareaEl?.addEventListener('blur', () => {
        if (wbSaveDebounceTimer) {
          persistWhiteboardNow();
        }
      });

      nodeEl.querySelector('[data-wb-note-pin]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        let pin = wbWorking.pins.find((p) => p.nodeId === node.id);
        if (!pin) {
          pin = createPinOnNode(node.id, 0.5, 0.08, '');
          persistWhiteboardNow();
        }
        if (wbTool !== 'connect' && !wbConnectingFromPinId) {
          setWhiteboardTool('connect');
        }
        completeOrStartPinConnection(pin.id);
      });

      nodeEl.querySelector('[data-wb-card-remove]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        deleteWhiteboardSelection({ type: 'node', id: node.id });
      });

      if (surfaceEl) {
        surfaceEl.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0 || wbSpacePressed) return;
          if (ev.target.closest('.wb-pin')) return;
          if (wbTool === 'connect' || wbConnectingFromPinId || ev.shiftKey) {
            ev.stopPropagation();
            ev.preventDefault();
            const rect = surfaceEl.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const u = (ev.clientX - rect.left) / rect.width;
            const v = (ev.clientY - rect.top) / rect.height;
            const createdPin = createPinOnNode(node.id, u, v, '');
            persistWhiteboardNow();
            completeOrStartPinConnection(createdPin.id);
          }
        });
      }

      const nodePins = pinsByNode.get(node.id) || [];
      nodePins.forEach(({ pin, globalNumber }) => {
        const pinEl = document.createElement('button');
        pinEl.type = 'button';
        const isPinSelected = wbSelection?.type === 'pin' && wbSelection.id === pin.id;
        const isOrigin = wbConnectingFromPinId === pin.id;
        pinEl.className = `wb-pin ${isPinSelected ? 'is-selected' : ''} ${
          isOrigin ? 'is-origin' : ''
        }`;
        pinEl.setAttribute('data-wb-pin-id', pin.id);
        pinEl.style.left = `${pin.u * 100}%`;
        pinEl.style.top = `${pin.v * 100}%`;
        pinEl.style.backgroundColor = pin.color || '#f37335';
        pinEl.innerHTML = `<span>${globalNumber}</span>${
          pin.label && pin.label.trim()
            ? `<span class="wb-pin-tag">${escapeHtml(pin.label.trim())}</span>`
            : ''
        }`;
        if (surfaceEl) {
          attachPinBehavior(pinEl, pin, surfaceEl);
          surfaceEl.appendChild(pinEl);
        }
      });

      nodesLayer.appendChild(nodeEl);
    }
  });

  applyWhiteboardViewportTransform();
  renderWhiteboardDrawings();
  renderWhiteboardEdges();
  renderWhiteboardInspector();
}

function buildStrokeSvgMarkup(st, includeHit = true) {
  const color = escapeHtml(st.color || '#f37335');
  const size = Number(st.size) || 4;
  const opacity = st.opacity !== undefined ? Number(st.opacity) : (st.tool === 'highlighter' ? 0.38 : 1);
  const idAttr = st.id ? `data-wb-stroke-id="${escapeHtml(st.id)}"` : '';

  if (st.tool === 'pen' || st.tool === 'highlighter') {
    const pts = Array.isArray(st.points) ? st.points : [];
    if (pts.length < 2) return '';
    const d = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${Number(pt.x).toFixed(1)} ${Number(pt.y).toFixed(1)}`)
      .join(' ');
    return `
      <g class="wb-stroke-group" ${idAttr}>
        <path class="wb-stroke-visual" d="${d}" fill="none" stroke="${color}" stroke-width="${size}" stroke-opacity="${opacity}" stroke-linecap="round" stroke-linejoin="round" />
        ${includeHit && st.id ? `<path class="wb-stroke-hit" d="${d}" data-wb-stroke-hit="${escapeHtml(st.id)}" />` : ''}
      </g>
    `;
  }

  const x = Math.min(st.x1, st.x2);
  const y = Math.min(st.y1, st.y2);
  const w = Math.abs(st.x2 - st.x1);
  const h = Math.abs(st.y2 - st.y1);
  if (w < 2 && h < 2) return '';

  if (st.tool === 'rect') {
    return `
      <g class="wb-stroke-group" ${idAttr}>
        <rect class="wb-stroke-visual" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${size}" stroke-opacity="${opacity}" stroke-linejoin="miter" />
        ${includeHit && st.id ? `<rect class="wb-stroke-hit" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" data-wb-stroke-hit="${escapeHtml(st.id)}" />` : ''}
      </g>
    `;
  }

  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = Math.max(1, w / 2);
  const ry = Math.max(1, h / 2);
  return `
    <g class="wb-stroke-group" ${idAttr}>
      <ellipse class="wb-stroke-visual" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${size}" stroke-opacity="${opacity}" />
      ${includeHit && st.id ? `<ellipse class="wb-stroke-hit" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" data-wb-stroke-hit="${escapeHtml(st.id)}" />` : ''}
    </g>
  `;
}

function renderWhiteboardDrawings() {
  const svg = document.getElementById('wb-drawings-svg');
  if (!svg) return;

  const list = Array.isArray(wbWorking.strokes) ? wbWorking.strokes : [];
  let html = list.map((st) => buildStrokeSvgMarkup(st, true)).join('');
  if (wbActiveStrokeDraft) {
    html += buildStrokeSvgMarkup(wbActiveStrokeDraft, false);
  }
  svg.innerHTML = html;

  if (wbTool === 'eraser') {
    svg.querySelectorAll('[data-wb-stroke-hit]').forEach((el) => {
      el.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        const sid = el.getAttribute('data-wb-stroke-hit');
        if (!sid) return;
        wbWorking.strokes = (wbWorking.strokes || []).filter((s) => s.id !== sid);
        persistWhiteboardNow();
        renderWhiteboardDrawings();
      });
    });
  }
}

function undoWhiteboardStroke() {
  const list = Array.isArray(wbWorking.strokes) ? wbWorking.strokes : [];
  if (list.length === 0) {
    showToast('Nenhum traço ou forma para desfazer.', 'info');
    return;
  }
  list.pop();
  wbWorking.strokes = list;
  persistWhiteboardNow();
  renderWhiteboardDrawings();
  showToast('Último traço desfeito.', 'info');
}

function getWhiteboardWorldBounds() {
  const viewport = document.getElementById('wb-viewport');
  const vpRect = viewport?.getBoundingClientRect();
  const vw = (vpRect?.width || 800) / (wbWorking.viewport.zoom || 1);
  const vh = (vpRect?.height || 500) / (wbWorking.viewport.zoom || 1);
  const camX = -wbWorking.viewport.panX / (wbWorking.viewport.zoom || 1);
  const camY = -wbWorking.viewport.panY / (wbWorking.viewport.zoom || 1);

  let minX = camX;
  let minY = camY;
  let maxX = camX + vw;
  let maxY = camY + vh;

  wbWorking.nodes.forEach((n) => {
    const w = n.width || 320;
    const h = n.type === 'note' ? 140 : Math.round(w * 0.62);
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + w);
    maxY = Math.max(maxY, n.y + h);
  });

  const pad = 120;
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
    camX,
    camY,
    vw,
    vh
  };
}

function renderWhiteboardMinimap() {
  const canvas = document.getElementById('wb-minimap-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cw = canvas.width;
  const ch = canvas.height;
  ctx.fillStyle = '#0e0c24';
  ctx.fillRect(0, 0, cw, ch);

  const b = getWhiteboardWorldBounds();
  const worldW = Math.max(1, b.maxX - b.minX);
  const worldH = Math.max(1, b.maxY - b.minY);
  const scale = Math.min(cw / worldW, ch / worldH);
  const offX = (cw - worldW * scale) / 2;
  const offY = (ch - worldH * scale) / 2;

  const toMini = (wx, wy) => ({
    x: offX + (wx - b.minX) * scale,
    y: offY + (wy - b.minY) * scale
  });

  // Nodes
  const nodeCenters = new Map();
  wbWorking.nodes.forEach((n) => {
    const w = n.width || 320;
    const h = n.type === 'note' ? 140 : Math.round(w * 0.62);
    const p = toMini(n.x, n.y);
    ctx.fillStyle = n.type === 'note' ? '#f7c548' : '#20b2aa';
    ctx.fillRect(p.x, p.y, Math.max(4, w * scale), Math.max(3, h * scale));
    nodeCenters.set(n.id, toMini(n.x + w / 2, n.y + h / 2));
  });

  // Simplified Edges
  const pinToNode = new Map();
  wbWorking.pins.forEach((pin) => pinToNode.set(pin.id, pin.nodeId));
  ctx.lineWidth = 1.2;
  wbWorking.edges.forEach((e) => {
    const c1 = nodeCenters.get(pinToNode.get(e.fromPinId));
    const c2 = nodeCenters.get(pinToNode.get(e.toPinId));
    if (!c1 || !c2) return;
    ctx.strokeStyle = e.color || '#f37335';
    ctx.beginPath();
    ctx.moveTo(c1.x, c1.y);
    ctx.lineTo(c2.x, c2.y);
    ctx.stroke();
  });

  // Camera Viewport Rect
  const camP = toMini(b.camX, b.camY);
  ctx.strokeStyle = '#f7ebd5';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(
    camP.x,
    camP.y,
    Math.max(8, b.vw * scale),
    Math.max(6, b.vh * scale)
  );
}

async function exportWhiteboardAsPng() {
  if (wbWorking.nodes.length === 0) {
    showToast('Adicione prints ou notas ao quadro antes de exportar o PNG.', 'info');
    return;
  }

  showToast('Renderizando imagem PNG do quadro...', 'info');

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const nodeRects = [];
  wbWorking.nodes.forEach((node) => {
    const el = document.querySelector(`[data-wb-node-id="${CSS.escape(node.id)}"]`);
    const surfEl = el?.querySelector('.wb-node-surface');
    const w = node.width || 320;
    const h = el ? el.offsetHeight : (node.type === 'note' ? 150 : Math.round(w * 0.62) + 32);
    const headerH = surfEl ? surfEl.offsetTop : 30;
    const surfH = surfEl ? surfEl.offsetHeight : h - headerH;
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + w);
    maxY = Math.max(maxY, node.y + h);
    nodeRects.push({ node, w, h, headerH, surfH });
  });

  const pad = 70;
  const rawW = Math.max(400, maxX - minX + pad * 2);
  const rawH = Math.max(300, maxY - minY + pad * 2);
  const dpr = Math.min(2, 3800 / Math.max(rawW, rawH));

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(rawW * dpr);
  canvas.height = Math.round(rawH * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(dpr, dpr);
  const ox = -minX + pad;
  const oy = -minY + pad;

  // Background & Blueprint Dots
  ctx.fillStyle = '#131130';
  ctx.fillRect(0, 0, rawW, rawH);
  ctx.fillStyle = 'rgba(127, 242, 240, 0.2)';
  for (let gx = 14; gx < rawW; gx += 28) {
    for (let gy = 14; gy < rawH; gy += 28) {
      ctx.fillRect(gx, gy, 2, 2);
    }
  }

  const shotsById = new Map();
  appState.screenshotsList.forEach((s) => shotsById.set(s.id, s));

  const loadImage = (src) =>
    new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = src;
    });

  const sortedRects = [...nodeRects].sort(
    (a, b) => (a.node.zIndex || 1) - (b.node.zIndex || 1)
  );
  const pinWorldMap = new Map();

  for (const item of sortedRects) {
    const { node, w, h, headerH, surfH } = item;
    const x = node.x + ox;
    const y = node.y + oy;

    // Shadow & Border
    ctx.fillStyle = '#0a0a14';
    ctx.fillRect(x + 5, y + 5, w, h);

    if (node.type === 'print') {
      const shot = shotsById.get(node.screenshotId);
      ctx.fillStyle = '#fffdf7';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#593e99';
      ctx.fillRect(x, y, w, headerH);

      ctx.fillStyle = '#fffdf7';
      ctx.font = 'bold 11px "IBM Plex Mono", monospace';
      const title = (shot?.caption || 'Print').slice(0, 38);
      ctx.fillText(title, x + 8, y + 19);

      if (shot?.imageUrl) {
        const im = await loadImage(shot.imageUrl);
        if (im) {
          ctx.drawImage(im, x + 3, y + headerH, w - 6, surfH);
        }
      }
    } else {
      const themeObj = WB_NOTE_THEMES.find((t) => t.key === node.color) || WB_NOTE_THEMES[0];
      ctx.fillStyle = themeObj.hex;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(17, 17, 30, 0.08)';
      ctx.fillRect(x, y, w, Math.min(22, headerH));

      ctx.fillStyle = '#11111e';
      ctx.font = '600 12.5px "IBM Plex Mono", monospace';
      const lines = String(node.text || '').split('\n');
      let ty = y + Math.min(22, headerH) + 20;
      const maxTextW = w - 24;
      lines.forEach((rawLine) => {
        const words = rawLine.split(/\s+/);
        let cur = '';
        words.forEach((wd) => {
          const test = cur ? `${cur} ${wd}` : wd;
          if (ctx.measureText(test).width > maxTextW && cur) {
            if (ty < y + h - 10) ctx.fillText(cur, x + 10, ty);
            ty += 16;
            cur = wd;
          } else {
            cur = test;
          }
        });
        if (cur && ty < y + h - 10) {
          ctx.fillText(cur, x + 10, ty);
          ty += 16;
        }
      });
    }

    ctx.strokeStyle = '#11111e';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);

    wbWorking.pins
      .filter((p) => p.nodeId === node.id)
      .forEach((p) => {
        pinWorldMap.set(p.id, {
          x: x + 3 + p.u * (w - 6),
          y: y + headerH + p.v * surfH,
          pin: p
        });
      });
  }

  // Draw Edges
  wbWorking.edges.forEach((edge) => {
    const p1 = pinWorldMap.get(edge.fromPinId);
    const p2 = pinWorldMap.get(edge.toPinId);
    if (!p1 || !p2) return;

    const geom = computeEdgeGeometry(p1, p2, edge.style);
    ctx.save();
    if (edge.dashed) ctx.setLineDash([9, 7]);

    const strokeCurve = () => {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      if (geom.c1x !== undefined) {
        ctx.bezierCurveTo(geom.c1x, geom.c1y, geom.c2x, geom.c2y, p2.x, p2.y);
      } else {
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();
    };

    ctx.strokeStyle = 'rgba(17, 17, 30, 0.9)';
    ctx.lineWidth = 6;
    strokeCurve();

    ctx.strokeStyle = edge.color || '#f37335';
    ctx.lineWidth = 3.2;
    strokeCurve();
    ctx.restore();

    if (edge.directed) {
      const refX = geom.c2x !== undefined ? geom.c2x : p1.x;
      const refY = geom.c2y !== undefined ? geom.c2y : p1.y;
      const angle = Math.atan2(p2.y - refY, p2.x - refX);
      const headLen = 12;
      ctx.save();
      ctx.translate(p2.x, p2.y);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(-2, 0);
      ctx.lineTo(-headLen, -6);
      ctx.lineTo(-headLen, 6);
      ctx.closePath();
      ctx.fillStyle = edge.color || '#f37335';
      ctx.fill();
      ctx.strokeStyle = '#11111e';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    if (edge.label && edge.label.trim()) {
      ctx.font = 'bold 11px "IBM Plex Mono", monospace';
      const txt = edge.label.trim();
      const tw = ctx.measureText(txt).width + 16;
      ctx.fillStyle = '#141236';
      ctx.fillRect(geom.midX - tw / 2, geom.midY - 11, tw, 22);
      ctx.strokeStyle = edge.color || '#f37335';
      ctx.lineWidth = 2;
      ctx.strokeRect(geom.midX - tw / 2, geom.midY - 11, tw, 22);
      ctx.fillStyle = '#f7ebd5';
      ctx.textAlign = 'center';
      ctx.fillText(txt, geom.midX, geom.midY + 4);
      ctx.textAlign = 'left';
    }
  });

  // Draw Pins
  wbWorking.pins.forEach((pin, idx) => {
    const pos = pinWorldMap.get(pin.id);
    if (!pos) return;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = pin.color || '#f37335';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#11111e';
    ctx.stroke();

    ctx.fillStyle = '#11111e';
    ctx.font = 'bold 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(idx + 1), pos.x, pos.y + 3.5);

    if (pin.label && pin.label.trim()) {
      const lbl = pin.label.trim();
      ctx.font = 'bold 10px "IBM Plex Mono", monospace';
      const lw = ctx.measureText(lbl).width + 12;
      ctx.fillStyle = 'rgba(20, 18, 54, 0.94)';
      ctx.fillRect(pos.x - lw / 2, pos.y + 14, lw, 18);
      ctx.strokeStyle = '#11111e';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pos.x - lw / 2, pos.y + 14, lw, 18);
      ctx.fillStyle = '#fffdf7';
      ctx.fillText(lbl, pos.x, pos.y + 26.5);
    }
    ctx.textAlign = 'left';
  });

  // Draw freehand strokes & shapes on top of cards
  (wbWorking.strokes || []).forEach((st) => {
    ctx.save();
    ctx.strokeStyle = st.color || '#f37335';
    ctx.lineWidth = Number(st.size) || 4;
    ctx.globalAlpha = st.opacity !== undefined ? Number(st.opacity) : (st.tool === 'highlighter' ? 0.38 : 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (st.tool === 'pen' || st.tool === 'highlighter') {
      const pts = Array.isArray(st.points) ? st.points : [];
      if (pts.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x + ox, pts[0].y + oy);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x + ox, pts[i].y + oy);
        }
        ctx.stroke();
      }
    } else if (st.tool === 'rect') {
      const rx = Math.min(st.x1, st.x2) + ox;
      const ry = Math.min(st.y1, st.y2) + oy;
      ctx.strokeRect(rx, ry, Math.abs(st.x2 - st.x1), Math.abs(st.y2 - st.y1));
    } else if (st.tool === 'circle') {
      const cx = (st.x1 + st.x2) / 2 + ox;
      const cy = (st.y1 + st.y2) / 2 + oy;
      const rx = Math.max(1, Math.abs(st.x2 - st.x1) / 2);
      const ry = Math.max(1, Math.abs(st.y2 - st.y1) / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  });

  const game = appState.gamesList.find((g) => g.id === currentGameId);
  const slug = (game?.name || 'jogo')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '');
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = `whiteboard-${slug || 'cloud-prints'}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast('Mapa da Whiteboard exportado em PNG! 📸', 'success');
}

// ============================================================================
// 9C. FEATURE 1B: ANNOTATE.EXE (DESENHO LIVRE & FORMAS DIRETO NA PRINT)
// ============================================================================

function drawCanvasStroke(ctx, st) {
  ctx.save();
  ctx.strokeStyle = st.color || '#f37335';
  ctx.lineWidth = Number(st.size) || 5;
  ctx.globalAlpha = st.tool === 'highlighter' ? 0.38 : 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (st.tool === 'pen' || st.tool === 'highlighter') {
    const pts = st.points || [];
    if (pts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
    }
  } else if (st.tool === 'rect') {
    ctx.strokeRect(
      Math.min(st.x1, st.x2),
      Math.min(st.y1, st.y2),
      Math.abs(st.x2 - st.x1),
      Math.abs(st.y2 - st.y1)
    );
  } else if (st.tool === 'circle') {
    ctx.beginPath();
    ctx.ellipse(
      (st.x1 + st.x2) / 2,
      (st.y1 + st.y2) / 2,
      Math.max(1, Math.abs(st.x2 - st.x1) / 2),
      Math.max(1, Math.abs(st.y2 - st.y1) / 2),
      0,
      0,
      Math.PI * 2
    );
    ctx.stroke();
  }
  ctx.restore();
}

function renderAnnotateCanvas() {
  const canvas = document.getElementById('annotate-canvas');
  if (!canvas || !annBaseImage) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(annBaseImage, 0, 0, canvas.width, canvas.height);
  annStrokes.forEach((st) => drawCanvasStroke(ctx, st));
  if (annDraftStroke) drawCanvasStroke(ctx, annDraftStroke);
}

function updateAnnotateToolbarUI() {
  document.querySelectorAll('[data-ann-tool]').forEach((btn) => {
    btn.classList.toggle('is-draw-active', btn.getAttribute('data-ann-tool') === annTool);
  });
  document.querySelectorAll('[data-ann-color]').forEach((sw) => {
    sw.classList.toggle(
      'is-active',
      sw.getAttribute('data-ann-color')?.toLowerCase() === annColor.toLowerCase()
    );
  });
  const sel = document.getElementById('ann-size-select');
  if (sel && Number(sel.value) !== annSize) sel.value = String(annSize);
}

function openAnnotateModal(shot) {
  if (!shot || !shot.imageUrl) return;
  annShot = shot;
  annStrokes = [];
  annDraftStroke = null;
  annTool = 'pen';
  updateAnnotateToolbarUI();

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    annBaseImage = img;
    const canvas = document.getElementById('annotate-canvas');
    if (canvas) {
      const maxDim = 1280;
      const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      canvas.width = Math.max(1, Math.round((img.naturalWidth || 640) * ratio));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || 360) * ratio));
      renderAnnotateCanvas();
    }
    document.getElementById('annotate-modal')?.classList.remove('hidden');
  };
  img.onerror = () => showToast('Não foi possível abrir esta print para anotação.', 'error');
  img.src = shot.imageUrl;
}

function closeAnnotateModal() {
  document.getElementById('annotate-modal')?.classList.add('hidden');
  annDraftStroke = null;
}

function exportAnnotateDataUrl(format = 'image/jpeg') {
  const canvas = document.getElementById('annotate-canvas');
  if (!canvas) return '';
  if (format === 'image/png') return canvas.toDataURL('image/png');
  let quality = 0.84;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 360000 * 1.37 && quality > 0.4) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

// ============================================================================
// 9D. FEATURE 3: SESSION_TIMER.EXE (CRONÔMETRO DE SESSÃO AO VIVO)
// ============================================================================

function formatTimerClock(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}

function getActiveSessionElapsedMs() {
  if (!activeSession) return 0;
  const base = Number(activeSession.accumulatedMs) || 0;
  if (activeSession.isPaused || !activeSession.startedAtMs) return base;
  return base + Math.max(0, Date.now() - activeSession.startedAtMs);
}

function getLiveTotalHoursForGame(gameId) {
  const game = appState.gamesList.find((g) => g.id === gameId);
  const baseHours = normalizeHours(game?.hoursPlayed || 0);
  if (!activeSession || activeSession.gameId !== gameId) return baseHours;
  const elapsedHours = getActiveSessionElapsedMs() / 3600000;
  return normalizeHours(baseHours + elapsedHours);
}

function persistActiveSession() {
  try {
    if (activeSession) {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(activeSession));
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch (_) {}
}

function loadActiveSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.gameId === 'string' && parsed.gameId.trim()) {
      activeSession = {
        gameId: parsed.gameId,
        gameName: parsed.gameName || 'Jogo em sessão',
        accumulatedMs: Number(parsed.accumulatedMs) || 0,
        startedAtMs: parsed.isPaused ? null : (Number(parsed.startedAtMs) || Date.now()),
        isPaused: Boolean(parsed.isPaused)
      };
      ensureSessionTicker();
    }
  } catch (_) {}
}

function ensureSessionTicker() {
  if (sessionTickTimer) {
    clearInterval(sessionTickTimer);
    sessionTickTimer = null;
  }
  if (!activeSession) return;
  sessionTickTimer = setInterval(() => {
    renderSessionTimerUI();
  }, 1000);
}

function renderSessionTimerUI() {
  const readout = document.getElementById('game-session-readout');
  const dot = document.getElementById('game-session-dot');
  const clock = document.getElementById('game-session-clock');
  const hint = document.getElementById('game-session-hint');
  const btnStart = document.getElementById('btn-session-start');
  const btnPause = document.getElementById('btn-session-pause');
  const btnStop = document.getElementById('btn-session-stop');
  const btnDiscard = document.getElementById('btn-session-discard');

  const fab = document.getElementById('session-timer-fab');
  const fabDot = document.getElementById('fab-session-dot');
  const fabLink = document.getElementById('fab-session-game-link');
  const fabClock = document.getElementById('fab-session-clock');
  const fabPause = document.getElementById('fab-session-pause');

  const hasSession = Boolean(activeSession);
  const isCurrentGame = hasSession && activeSession.gameId === currentGameId;
  const elapsedMs = getActiveSessionElapsedMs();
  const clockStr = formatTimerClock(elapsedMs);

  // Inline game detail panel
  if (isCurrentGame) {
    if (readout) {
      readout.classList.remove('hidden');
      readout.classList.toggle('is-paused', activeSession.isPaused);
    }
    if (dot) dot.classList.toggle('is-paused', activeSession.isPaused);
    if (clock) clock.textContent = clockStr;
    if (hint) {
      const liveTotal = formatHoursLabel(getLiveTotalHoursForGame(currentGameId));
      hint.textContent = activeSession.isPaused
        ? `Sessão pausada • Total estimado: ${liveTotal}`
        : `Sessão ativa • Ctrl+V marca automaticamente ⏱ ${liveTotal}`;
    }
    if (btnStart) btnStart.classList.add('hidden');
    if (btnPause) {
      btnPause.classList.remove('hidden');
      btnPause.textContent = activeSession.isPaused ? '▶ RETOMAR' : '⏸ PAUSAR';
    }
    if (btnStop) btnStop.classList.remove('hidden');
    if (btnDiscard) btnDiscard.classList.remove('hidden');

    const shotHoursInput = document.getElementById('screenshot-hours-input');
    if (shotHoursInput && document.activeElement !== shotHoursInput) {
      shotHoursInput.placeholder = `Auto: ${formatHoursNumber(getLiveTotalHoursForGame(currentGameId))}h (sessão)`;
    }
  } else {
    if (readout) readout.classList.add('hidden');
    if (btnStart) {
      btnStart.classList.remove('hidden');
      btnStart.textContent = hasSession ? '▶ TROCAR SESSÃO' : '▶ JOGANDO AGORA';
    }
    if (btnPause) btnPause.classList.add('hidden');
    if (btnStop) btnStop.classList.add('hidden');
    if (btnDiscard) btnDiscard.classList.add('hidden');
    if (hint) {
      hint.textContent = hasSession
        ? `Sessão ativa em "${activeSession.gameName}" (${clockStr})`
        : 'Cronometre a sessão atual e some automaticamente às horas.';
    }
  }

  // Floating FAB shown whenever a session is running and user is NOT looking at that game's header
  if (fab) {
    if (hasSession && !isCurrentGame) {
      fab.classList.remove('hidden');
      if (fabDot) fabDot.classList.toggle('is-paused', activeSession.isPaused);
      if (fabLink) {
        fabLink.href = `#game/${encodeURIComponent(activeSession.gameId)}`;
        fabLink.textContent = activeSession.gameName || 'Jogo em sessão';
      }
      if (fabClock) fabClock.textContent = clockStr;
      if (fabPause) fabPause.textContent = activeSession.isPaused ? '▶' : '⏸';
    } else {
      fab.classList.add('hidden');
    }
  }
}

function startSessionForCurrentGame() {
  if (!currentGameId) return;
  const game = appState.gamesList.find((g) => g.id === currentGameId);
  if (!game) return;

  if (activeSession && activeSession.gameId !== currentGameId) {
    openConfirmModal(
      `Já existe uma sessão ativa em "${activeSession.gameName}". Deseja descartá-la e iniciar em "${game.name}"?`,
      () => {
        activeSession = {
          gameId: game.id,
          gameName: game.name,
          accumulatedMs: 0,
          startedAtMs: Date.now(),
          isPaused: false
        };
        persistActiveSession();
        ensureSessionTicker();
        renderSessionTimerUI();
        showToast(`Sessão iniciada em "${game.name}"! Bom jogo! 🎮`, 'success');
      }
    );
    return;
  }

  activeSession = {
    gameId: game.id,
    gameName: game.name,
    accumulatedMs: 0,
    startedAtMs: Date.now(),
    isPaused: false
  };
  persistActiveSession();
  ensureSessionTicker();
  renderSessionTimerUI();
  showToast(`Cronômetro iniciado para "${game.name}"! ⏱`, 'success');
}

function togglePauseActiveSession() {
  if (!activeSession) return;
  if (activeSession.isPaused) {
    activeSession.isPaused = false;
    activeSession.startedAtMs = Date.now();
    showToast('Sessão retomada! ▶', 'info');
  } else {
    activeSession.accumulatedMs = getActiveSessionElapsedMs();
    activeSession.startedAtMs = null;
    activeSession.isPaused = true;
    showToast('Sessão pausada. ⏸', 'info');
  }
  persistActiveSession();
  renderSessionTimerUI();
}

async function stopAndSaveActiveSession() {
  if (!activeSession) return;
  const elapsedMs = getActiveSessionElapsedMs();
  const elapsedHoursRaw = elapsedMs / 3600000;
  const addedHours = elapsedHoursRaw > 0 ? Math.max(0.1, Math.round(elapsedHoursRaw * 10) / 10) : 0;
  const targetGame = appState.gamesList.find((g) => g.id === activeSession.gameId);
  const gameName = targetGame?.name || activeSession.gameName;
  const targetGameId = activeSession.gameId;

  activeSession = null;
  persistActiveSession();
  if (sessionTickTimer) {
    clearInterval(sessionTickTimer);
    sessionTickTimer = null;
  }

  if (targetGame && addedHours > 0) {
    const newTotal = normalizeHours((Number(targetGame.hoursPlayed) || 0) + addedHours);
    try {
      await store.updateGameHours(targetGameId, newTotal);
      showToast(
        `Sessão salva! +${formatHoursLabel(addedHours)} somadas a "${gameName}" (Total: ${formatHoursLabel(newTotal)})`,
        'success'
      );
    } catch (_) {
      showToast('Erro ao somar horas da sessão.', 'error');
    }
  } else {
    showToast('Sessão encerrada.', 'info');
  }
  renderSessionTimerUI();
}

function discardActiveSession() {
  if (!activeSession) return;
  activeSession = null;
  persistActiveSession();
  if (sessionTickTimer) {
    clearInterval(sessionTickTimer);
    sessionTickTimer = null;
  }
  renderSessionTimerUI();
  showToast('Sessão descartada sem alterar horas.', 'info');
}

// ============================================================================
// 9E. FEATURE 8: SHARE_CARD.EXE (CARD COMPARTILHÁVEL DE REVIEW / PLATINA)
// ============================================================================

const SHARE_CARD_THEMES = {
  cloud: {
    bg1: '#141236',
    bg2: '#332269',
    cardBg: '#f7ebd5',
    accent: '#20b2aa',
    accent2: '#f7c548',
    bar: '#593e99'
  },
  gold: {
    bg1: '#1b1408',
    bg2: '#5c3f0e',
    cardBg: '#fff8e1',
    accent: '#f7c548',
    accent2: '#f37335',
    bar: '#8f6514'
  },
  teal: {
    bg1: '#0a1f28',
    bg2: '#13505b',
    cardBg: '#eefcf9',
    accent: '#20b2aa',
    accent2: '#f7c548',
    bar: '#16857f'
  },
  sunset: {
    bg1: '#240f19',
    bg2: '#7a2f1d',
    cardBg: '#fff5ec',
    accent: '#f37335',
    accent2: '#f7c548',
    bar: '#c24e1e'
  }
};

function drawCoverFitImage(ctx, img, x, y, w, h) {
  const ir = (img.naturalWidth || img.width || 1) / (img.naturalHeight || img.height || 1);
  const tr = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth || img.width;
  let sh = img.naturalHeight || img.height;
  if (ir > tr) {
    sw = sh * tr;
    sx = ((img.naturalWidth || img.width) - sw) / 2;
  } else {
    sh = sw / tr;
    sy = ((img.naturalHeight || img.height) - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

const SHARE_CARD_HEADLINES = {
  COMPLETED: 'JOGO ZERADO',
  MASTERED: 'JOGO PLATINADO',
  PLAYING: 'JOGANDO AGORA',
  PAUSED: 'JOGO PAUSADO',
  BACKLOG: 'NA FILA'
};

function wrapCanvasTextLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = '';
  for (const wd of words) {
    const test = current ? `${current} ${wd}` : wd;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      if (lines.length >= maxLines) {
        const lastIdx = lines.length - 1;
        let truncated = lines[lastIdx];
        while (truncated.length > 3 && ctx.measureText(`${truncated}…`).width > maxWidth) {
          truncated = truncated.slice(0, -1);
        }
        lines[lastIdx] = `${truncated}…`;
        return lines;
      }
      current = wd;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function drawShareCardStar(ctx, cx, cy, outerR, innerR, isFilled, accentColor) {
  const buildPath = (ox, oy) => {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = cx + ox + Math.cos(angle) * r;
      const y = cy + oy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  if (isFilled) {
    buildPath(4, 4);
    ctx.fillStyle = '#11111e';
    ctx.fill();
  }

  buildPath(0, 0);
  ctx.fillStyle = isFilled ? accentColor : '#dfd2b8';
  ctx.fill();
  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = isFilled ? 4.5 : 3.5;
  ctx.lineJoin = 'miter';
  ctx.stroke();
}

function formatHoursLongLabel(val) {
  const h = normalizeHours(val);
  const numStr = formatHoursNumber(h);
  return h === 1 ? `${numStr} HORA DE JOGO` : `${numStr} HORAS DE JOGO`;
}

async function renderShareCardCanvas() {
  const canvas = document.getElementById('share-card-canvas');
  if (!canvas || !currentGameId) return;
  const game = appState.gamesList.find((g) => g.id === currentGameId);
  if (!game) return;

  const W = 1080;
  const H = 1920;
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const themeKey = document.getElementById('share-card-theme')?.value || 'cloud';
  const includeNotes = Boolean(document.getElementById('share-card-include-notes')?.checked);
  const includeMosaic = Boolean(document.getElementById('share-card-include-mosaic')?.checked);
  const t = SHARE_CARD_THEMES[themeKey] || SHARE_CARD_THEMES.cloud;

  const cleanNotes = (game.notes || '').trim();
  const hasNotes = includeNotes && cleanNotes.length > 0;

  const gamePrints = appState.screenshotsList.filter((s) => s.gameId === game.id);
  const favPrintsOnly = [...gamePrints]
    .filter((s) => Boolean(s.favorite))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const fallbackPrints = [...gamePrints].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const chosenPrints = (favPrintsOnly.length > 0 ? favPrintsOnly : fallbackPrints).slice(0, 3);
  const hasPrints = includeMosaic && chosenPrints.length > 0;

  const loadImg = (src) =>
    new Promise((resolve) => {
      if (!src) {
        resolve(null);
        return;
      }
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = src;
    });

  // 1. Fundo Neo-90s Vertical (Story 9:16 — 1080x1920)
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, t.bg1);
  bgGrad.addColorStop(1, t.bg2);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(255,255,255,0.055)';
  for (let gx = 0; gx < W; gx += 32) ctx.fillRect(gx, 0, 1, H);
  for (let gy = 0; gy < H; gy += 32) ctx.fillRect(0, gy, W, 1);

  // 2. Janela Principal Neo-OS em formato Story 9:16
  const wx = 46;
  const wy = 52;
  const ww = W - 92; // 988
  const wh = H - 104; // 1816
  const padX = 54;
  const ix = wx + padX;
  const iw = ww - padX * 2; // 880
  const tbH = 88;

  ctx.fillStyle = '#090912';
  ctx.fillRect(wx + 14, wy + 14, ww, wh);
  ctx.fillStyle = t.cardBg;
  ctx.fillRect(wx, wy, ww, wh);
  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = 6;
  ctx.strokeRect(wx, wy, ww, wh);

  // 3. Barra Superior: "JOGO ZERADO" (ou status atual) + botões Neo-OS
  ctx.fillStyle = t.bar;
  ctx.fillRect(wx, wy, ww, tbH);
  ctx.fillStyle = '#11111e';
  ctx.fillRect(wx, wy + tbH - 5, ww, 5);

  const statusKey = game.status || 'PLAYING';
  const headline = SHARE_CARD_HEADLINES[statusKey] || SHARE_CARD_HEADLINES.PLAYING;
  ctx.fillStyle = '#f7ebd5';
  ctx.font = 'bold 28px "Press Start 2P", "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(headline, wx + 32, wy + 57);

  ['-', '□', '×'].forEach((sym, i) => {
    const bx = wx + ww - 56 - (2 - i) * 44;
    const by = wy + 25;
    ctx.fillStyle = t.cardBg;
    ctx.fillRect(bx, by, 34, 34);
    ctx.strokeStyle = '#11111e';
    ctx.lineWidth = 3;
    ctx.strokeRect(bx, by, 34, 34);
    ctx.fillStyle = '#11111e';
    ctx.font = 'bold 20px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(sym, bx + 17, by + 24);
  });
  ctx.textAlign = 'left';

  // Extrair plataforma e ano de lançamento a partir de game.platform (ex: "Nintendo 64 • 1998")
  const rawPlatStr = String(game.platform || '').trim();
  const platParts = rawPlatStr
    .split('•')
    .map((s) => s.trim())
    .filter((s) => s && s.toUpperCase() !== 'CLOUD PRINTS');
  let platformName = '';
  let releaseYear = '';
  if (platParts.length >= 2) {
    platformName = platParts[0].toUpperCase().slice(0, 26);
    releaseYear = platParts.slice(1).join(' • ').toUpperCase().slice(0, 14);
  } else if (platParts.length === 1) {
    if (/^\d{4}$/.test(platParts[0])) {
      releaseYear = platParts[0];
    } else {
      platformName = platParts[0].toUpperCase().slice(0, 26);
    }
  }
  const hasMetaPills = Boolean(platformName || releaseYear);

  // Dimensionar elementos com equilíbrio vertical para o Story 9:16
  let coverW = 530;
  if (hasPrints && hasNotes) coverW = 290;
  else if (hasPrints) coverW = 348;
  else if (hasNotes) coverW = 440;
  const coverH = Math.round(coverW * 1.5);

  const titleFontSize = hasPrints ? 40 : 48;
  const titleLineH = hasPrints ? 50 : 60;
  ctx.font = `bold ${titleFontSize}px "IBM Plex Mono", monospace`;
  const titleLines = wrapCanvasTextLines(
    ctx,
    String(game.name || 'JOGO').toUpperCase(),
    iw - 24,
    2
  );
  const titleBlockH = Math.max(1, titleLines.length) * titleLineH;

  const metaPillH = hasPrints ? 40 : 46;
  const hoursPlaqueH = hasPrints ? 74 : 92;

  const starOuterR = hasPrints ? 35 : 46;
  const starInnerR = Math.round(starOuterR * 0.46);
  const starBlockH = starOuterR * 2 + 10;

  const notesMaxLines = hasPrints ? 3 : 5;
  ctx.font = '600 22px "IBM Plex Mono", monospace';
  const noteLines = hasNotes ? wrapCanvasTextLines(ctx, cleanNotes, iw - 48, notesMaxLines) : [];
  const notesBoxH = hasNotes ? 56 + noteLines.length * 31 + 18 : 0;

  const gapAfterCover = hasPrints ? 28 : 48;
  const gapAfterTitle = hasMetaPills ? (hasPrints ? 16 : 24) : (hasPrints ? 22 : 34);
  const gapAfterMeta = hasPrints ? 24 : 40;
  const gapAfterHours = hasPrints ? 28 : 48;
  const gapBeforeNotes = 32;
  const gapBeforePrints = 32;
  const bottomInnerPad = 48;

  const bodyTop = wy + tbH;
  const bodyBottom = wy + wh - bottomInnerPad;
  const availBodyH = bodyBottom - bodyTop;

  let cy = bodyTop + 42;
  if (!hasPrints) {
    const contentH =
      coverH +
      gapAfterCover +
      titleBlockH +
      gapAfterTitle +
      (hasMetaPills ? metaPillH + gapAfterMeta : 0) +
      hoursPlaqueH +
      gapAfterHours +
      starBlockH +
      (hasNotes ? gapBeforeNotes + notesBoxH : 0);
    cy = bodyTop + Math.max(42, Math.round((availBodyH - contentH) / 2));
  }

  const centerX = wx + ww / 2;

  // 4. CAPA centralizada (2:3) com moldura Neo-OS
  const coverX = Math.round(centerX - coverW / 2);
  ctx.fillStyle = '#11111e';
  ctx.fillRect(coverX + 12, cy + 12, coverW, coverH);
  ctx.fillStyle = '#141236';
  ctx.fillRect(coverX, cy, coverW, coverH);

  const coverImg = await loadImg(game.coverUrl || getFallbackCover(game));
  if (coverImg) {
    drawCoverFitImage(ctx, coverImg, coverX, cy, coverW, coverH);
  }
  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = 6;
  ctx.strokeRect(coverX, cy, coverW, coverH);
  cy += coverH + gapAfterCover;

  // 5. TÍTULO centralizado
  ctx.fillStyle = '#11111e';
  ctx.font = `bold ${titleFontSize}px "IBM Plex Mono", monospace`;
  ctx.textAlign = 'center';
  titleLines.forEach((ln) => {
    ctx.fillText(ln, centerX, cy + Math.round(titleFontSize * 0.85));
    cy += titleLineH;
  });
  ctx.textAlign = 'left';
  cy += gapAfterTitle;

  // 5B. PLATAFORMA & ANO DE LANÇAMENTO centralizados
  if (hasMetaPills) {
    const metaFont = hasPrints ? 19 : 22;
    ctx.font = `bold ${metaFont}px "IBM Plex Mono", monospace`;
    const pills = [];
    if (platformName) {
      pills.push({ text: platformName, bg: '#593e99', fg: '#f7c548' });
    }
    if (releaseYear) {
      pills.push({ text: releaseYear, bg: '#fffdf7', fg: '#11111e' });
    }
    const pillGap = 14;
    const pillPadX = hasPrints ? 22 : 28;
    const pillWidths = pills.map((p) => Math.ceil(ctx.measureText(p.text).width) + pillPadX * 2);
    const totalPillsW = pillWidths.reduce((acc, w) => acc + w, 0) + pillGap * (pills.length - 1);
    let px = Math.round(centerX - totalPillsW / 2);

    pills.forEach((p, idx) => {
      const pw = pillWidths[idx];
      ctx.fillStyle = '#11111e';
      ctx.fillRect(px + 4, cy + 4, pw, metaPillH);
      ctx.fillStyle = p.bg;
      ctx.fillRect(px, cy, pw, metaPillH);
      ctx.strokeStyle = '#11111e';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(px, cy, pw, metaPillH);
      ctx.fillStyle = p.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.text, px + pw / 2, cy + metaPillH / 2 + 1);
      px += pw + pillGap;
    });
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    cy += metaPillH + gapAfterMeta;
  }

  // 6. TEMPO DE JOGO — Placa Neo-OS bipartida (Rótulo + Visor Digital)
  const hoursValueTxt = formatHoursLabel(game.hoursPlayed);
  const hoursLabelTxt =
    statusKey === 'COMPLETED' || statusKey === 'MASTERED' ? '⏱ TEMPO QUE LEVOU' : '⏱ TEMPO DE JOGO';

  const labelFont = hasPrints ? 20 : 23;
  const valFont = hasPrints ? 34 : 42;
  ctx.font = `bold ${labelFont}px "IBM Plex Mono", monospace`;
  const leftW = Math.ceil(ctx.measureText(hoursLabelTxt).width) + (hasPrints ? 44 : 56);
  ctx.font = `bold ${valFont}px "IBM Plex Mono", monospace`;
  const rightW = Math.max(hasPrints ? 170 : 210, Math.ceil(ctx.measureText(hoursValueTxt).width) + (hasPrints ? 48 : 64));
  const totalPlaqueW = Math.min(iw, leftW + rightW);
  const plaqueX = Math.round(centerX - totalPlaqueW / 2);
  const finalLeftW = Math.round((leftW / (leftW + rightW)) * totalPlaqueW);
  const finalRightW = totalPlaqueW - finalLeftW;

  // Sombra da placa
  ctx.fillStyle = '#11111e';
  ctx.fillRect(plaqueX + 7, cy + 7, totalPlaqueW, hoursPlaqueH);

  // Compartimento esquerdo (rótulo)
  ctx.fillStyle = t.bar;
  ctx.fillRect(plaqueX, cy, finalLeftW, hoursPlaqueH);

  // Compartimento direito (visor digital escuro)
  ctx.fillStyle = '#141236';
  ctx.fillRect(plaqueX + finalLeftW, cy, finalRightW, hoursPlaqueH);

  // Divisória vertical e borda externa
  ctx.fillStyle = '#11111e';
  ctx.fillRect(plaqueX + finalLeftW - 2, cy, 4, hoursPlaqueH);
  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = 5;
  ctx.strokeRect(plaqueX, cy, totalPlaqueW, hoursPlaqueH);

  // Textos centralizados verticalmente dentro da placa
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f7ebd5';
  ctx.font = `bold ${labelFont}px "IBM Plex Mono", monospace`;
  ctx.fillText(hoursLabelTxt, plaqueX + finalLeftW / 2, cy + hoursPlaqueH / 2 + 1);

  ctx.fillStyle = '#f7c548';
  ctx.font = `bold ${valFont}px "IBM Plex Mono", monospace`;
  ctx.fillText(hoursValueTxt, plaqueX + finalLeftW + finalRightW / 2, cy + hoursPlaqueH / 2 + 2);
  ctx.textBaseline = 'alphabetic';
  cy += hoursPlaqueH + gapAfterHours;

  // 7. 5 ESTRELAS (★★★★★) desenhadas em vetor com contorno Neo-OS
  const rating = Math.min(5, Math.max(0, Math.round(Number(game.rating) || 0)));
  const starStep = Math.round(starOuterR * 2.55);
  const firstStarX = centerX - starStep * 2;
  const starY = cy + starOuterR;
  for (let i = 0; i < 5; i++) {
    drawShareCardStar(
      ctx,
      firstStarX + i * starStep,
      starY,
      starOuterR,
      starInnerR,
      i < rating,
      t.accent2 || '#f7c548'
    );
  }
  ctx.textAlign = 'left';
  cy += starBlockH;

  // 8. Caixa de Review / Notas (Opcional)
  if (hasNotes && noteLines.length > 0) {
    cy += gapBeforeNotes;
    ctx.fillStyle = '#11111e';
    ctx.fillRect(ix + 5, cy + 5, iw, notesBoxH);
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(ix, cy, iw, notesBoxH);
    ctx.strokeStyle = '#11111e';
    ctx.lineWidth = 3.5;
    ctx.strokeRect(ix, cy, iw, notesBoxH);

    ctx.fillStyle = t.bar;
    ctx.font = 'bold 17px "IBM Plex Mono", monospace';
    ctx.fillText('💬 REVIEW / NOTAS:', ix + 22, cy + 33);

    ctx.fillStyle = '#11111e';
    ctx.font = '600 22px "IBM Plex Mono", monospace';
    let ny = cy + 68;
    noteLines.forEach((ln) => {
      ctx.fillText(ln, ix + 22, ny);
      ny += 31;
    });
    cy += notesBoxH;
  }

  // 9. Vitrine de Prints Favoritas (Opcional — até 3 prints)
  if (hasPrints) {
    cy += gapBeforePrints;
    const bodyBottom = wy + wh - bottomInnerPad;
    const remainingTotal = bodyBottom - cy;
    if (remainingTotal >= 140) {
      const sectionLabel =
        favPrintsOnly.length > 0 ? '♥ PRINTS FAVORITAS' : '📸 PRINTS EM DESTAQUE';
      ctx.fillStyle = t.bar;
      ctx.font = 'bold 18px "IBM Plex Mono", monospace';
      ctx.fillText(sectionLabel, ix, cy + 18);
      cy += 32;

      const availH = Math.max(120, bodyBottom - cy);
      const gap = 18;

      const drawFramedPrint = async (shot, pxRect, pyRect, pwRect, phRect) => {
        ctx.fillStyle = '#11111e';
        ctx.fillRect(pxRect + 5, pyRect + 5, pwRect, phRect);
        ctx.fillStyle = '#141236';
        ctx.fillRect(pxRect, pyRect, pwRect, phRect);
        const im = await loadImg(shot.imageUrl);
        if (im) {
          drawCoverFitImage(ctx, im, pxRect, pyRect, pwRect, phRect);
        }
        ctx.strokeStyle = '#11111e';
        ctx.lineWidth = 4;
        ctx.strokeRect(pxRect, pyRect, pwRect, phRect);
      };

      if (chosenPrints.length === 1) {
        const h1 = Math.min(400, availH);
        await drawFramedPrint(chosenPrints[0], ix, cy, iw, h1);
      } else if (chosenPrints.length === 2) {
        const eachW = Math.floor((iw - gap) / 2);
        const eachH = Math.min(265, availH);
        await drawFramedPrint(chosenPrints[0], ix, cy, eachW, eachH);
        await drawFramedPrint(chosenPrints[1], ix + eachW + gap, cy, eachW, eachH);
      } else {
        const heroH = Math.max(180, Math.round((availH - gap) * 0.56));
        const bottomH = Math.max(120, availH - gap - heroH);
        const bottomW = Math.floor((iw - gap) / 2);
        await drawFramedPrint(chosenPrints[0], ix, cy, iw, heroH);
        await drawFramedPrint(chosenPrints[1], ix, cy + heroH + gap, bottomW, bottomH);
        await drawFramedPrint(
          chosenPrints[2],
          ix + bottomW + gap,
          cy + heroH + gap,
          bottomW,
          bottomH
        );
      }
    }
  }
}

function openShareCardModal() {
  if (!currentGameId) return;
  document.getElementById('share-card-modal')?.classList.remove('hidden');
  renderShareCardCanvas();
}

function closeShareCardModal() {
  document.getElementById('share-card-modal')?.classList.add('hidden');
}

// ============================================================================
// 10. UPLOAD DE PRINTS + FILA DE MINIATURAS + CTRL+V CLIPBOARD PASTE
// ============================================================================

function initProgressSegments() {
  const progressTrack = document.getElementById('upload-progress-track');
  if (!progressTrack) return;
  progressTrack.innerHTML = '';
  for (let i = 0; i < 20; i++) {
    const seg = document.createElement('div');
    seg.className = 'cloud-progress-segment';
    progressTrack.appendChild(seg);
  }
}

function updateProgressBar(percent, text) {
  const container = document.getElementById('upload-progress-container');
  const pctEl = document.getElementById('upload-progress-percent');
  const txtEl = document.getElementById('upload-progress-text');
  const track = document.getElementById('upload-progress-track');

  if (container) container.classList.remove('hidden');
  if (pctEl) pctEl.textContent = `${Math.round(percent)}%`;
  if (text && txtEl) txtEl.textContent = text;
  if (track) {
    const filled = Math.round((percent / 100) * 20);
    track.querySelectorAll('.cloud-progress-segment').forEach((seg, idx) => {
      seg.classList.toggle('filled', idx < filled);
    });
  }
}

function clearUploadQueue() {
  uploadQueue.forEach((item) => {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  });
  uploadQueue = [];
  const fileInput = document.getElementById('screenshot-file-input');
  if (fileInput) fileInput.value = '';
  renderUploadQueueUI();
}

function removeQueuedFile(uid) {
  const idx = uploadQueue.findIndex((item) => item.uid === uid);
  if (idx >= 0) {
    const [removed] = uploadQueue.splice(idx, 1);
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
  }
  if (uploadQueue.length === 0) {
    const fileInput = document.getElementById('screenshot-file-input');
    if (fileInput) fileInput.value = '';
  }
  renderUploadQueueUI();
}

function renderUploadQueueUI() {
  const badge = document.getElementById('selected-files-badge');
  const wrap = document.getElementById('upload-preview-wrap');
  const strip = document.getElementById('upload-preview-strip');

  if (!badge || !wrap || !strip) return;

  if (uploadQueue.length === 0) {
    badge.classList.add('hidden');
    wrap.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }

  badge.textContent = `${uploadQueue.length} ${
    uploadQueue.length === 1 ? 'imagem pronta' : 'imagens prontas'
  } na fila de envio`;
  badge.classList.remove('hidden');
  wrap.classList.remove('hidden');
  strip.innerHTML = '';

  uploadQueue.forEach((item, idx) => {
    const thumb = document.createElement('div');
    thumb.className =
      'relative w-24 flex-shrink-0 bg-white border-2 border-[#11111e] pixel-shadow-sm overflow-hidden';
    thumb.innerHTML = `
      <img src="${escapeHtml(item.previewUrl)}" alt="Preview ${idx + 1}" class="w-full h-14 object-cover block bg-[#141236]" />
      <button
        type="button"
        class="os-btn absolute top-1 right-1 !w-5 !h-5 text-[10px] hover:bg-[#f37335]"
        title="Remover da fila"
        aria-label="Remover imagem da fila"
      >×</button>
      <div class="px-1.5 py-0.5 text-[9px] font-bold truncate text-[#11111e] bg-[#fffdf7] border-t border-[#11111e]">
        ${escapeHtml(item.file.name || `print-${idx + 1}`)}
      </div>
    `;
    const removeBtn = thumb.querySelector('button');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeQueuedFile(item.uid);
      });
    }
    strip.appendChild(thumb);
  });
}

function enqueueImageFiles(files, sourceLabel = null) {
  const valid = Array.from(files || []).filter((f) => f && f.type && f.type.startsWith('image/'));
  if (!valid.length) {
    showToast('Selecione apenas arquivos de imagem válidos.', 'error');
    return;
  }

  valid.forEach((file, idx) => {
    const uid = `q_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
    const previewUrl = URL.createObjectURL(file);
    uploadQueue.push({ uid, file, previewUrl });
  });

  renderUploadQueueUI();
  if (sourceLabel) {
    showToast(sourceLabel, 'info');
  }
}

async function executeQueuedUpload() {
  if (!currentGameId) return;
  const fileInput = document.getElementById('screenshot-file-input');

  if (uploadQueue.length === 0) {
    if (fileInput) fileInput.click();
    return;
  }

  const btn = document.getElementById('btn-start-upload');
  const captionInput = document.getElementById('screenshot-caption');
  const tagSelect = document.getElementById('screenshot-tag');
  const hoursInput = document.getElementById('screenshot-hours-input');

  const caption = (captionInput?.value || '').trim();
  const tag = tagSelect?.value || 'GAMEPLAY';
  const rawHours = (hoursInput?.value || '').trim();
  const hasLiveSessionHere = Boolean(activeSession && activeSession.gameId === currentGameId);
  const hoursAtCapture =
    rawHours !== ''
      ? normalizeHours(rawHours)
      : (hasLiveSessionHere ? getLiveTotalHoursForGame(currentGameId) : null);
  const device = detectDeviceType();
  const totalFiles = uploadQueue.length;

  if (btn) btn.disabled = true;
  updateProgressBar(5, `PREPARANDO ${totalFiles} PRINT(S)...`);

  try {
    for (let i = 0; i < totalFiles; i++) {
      const { file } = uploadQueue[i];
      const base = (i / totalFiles) * 100;
      updateProgressBar(base + 15 / totalFiles, `COMPRIMINDO (${i + 1}/${totalFiles})...`);
      const compressedDataUrl = await compressImageFile(file, 1280, 340000, false);

      updateProgressBar(base + 60 / totalFiles, `SALVANDO (${i + 1}/${totalFiles})...`);
      const defaultCaption = (file.name || `Print ${i + 1}`).replace(/\.[^/.]+$/, '');
      await store.addScreenshot({
        gameId: currentGameId,
        imageUrl: compressedDataUrl,
        caption: caption || defaultCaption,
        tag,
        device,
        hoursAtCapture,
        favorite: false
      });

      updateProgressBar(((i + 1) / totalFiles) * 100, `CONCLUÍDO (${i + 1}/${totalFiles})!`);
    }

    showToast(`${totalFiles} print(s) salvo(s) com sucesso!`, 'success');
    clearUploadQueue();
    if (captionInput) captionInput.value = '';
    if (hoursInput) hoursInput.value = '';
    setTimeout(() => {
      document.getElementById('upload-progress-container')?.classList.add('hidden');
    }, 1100);
  } catch (err) {
    console.error('Erro no upload:', err);
    showToast('Erro ao salvar print. Tente uma imagem menor.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleGlobalPasteUpload(e) {
  const gameView = document.getElementById('game-view');
  if (!gameView || gameView.classList.contains('hidden') || !currentGameId) return;

  const openModalIds = [
    'game-modal',
    'stats-modal',
    'sync-modal',
    'viewer-modal',
    'confirm-modal',
    'annotate-modal',
    'share-card-modal'
  ];
  for (const id of openModalIds) {
    const m = document.getElementById(id);
    if (m && !m.classList.contains('hidden')) return;
  }

  const active = document.activeElement;
  if (
    active &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.isContentEditable) &&
    active.type !== 'file'
  ) {
    return;
  }

  const items = e.clipboardData?.items;
  if (!items) return;

  const pastedImages = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type && item.type.startsWith('image/')) {
      const blob = item.getAsFile();
      if (blob) {
        const ext = (blob.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
        const namedFile = new File([blob], `clipboard-print-${Date.now()}.${ext}`, {
          type: blob.type
        });
        pastedImages.push(namedFile);
      }
    }
  }

  if (pastedImages.length > 0) {
    e.preventDefault();
    const liveHours =
      activeSession && activeSession.gameId === currentGameId
        ? getLiveTotalHoursForGame(currentGameId)
        : null;

    if (gameActiveTab === 'whiteboard') {
      showToast(`📋 Salvando ${pastedImages.length} print(s) direto na Whiteboard...`, 'info');
      const device = detectDeviceType();
      try {
        for (let i = 0; i < pastedImages.length; i++) {
          const compressedDataUrl = await compressImageFile(pastedImages[i], 1280, 340000, false);
          const shotId = await store.addScreenshot({
            gameId: currentGameId,
            imageUrl: compressedDataUrl,
            caption: `Print colado ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
            tag: 'GAMEPLAY',
            device,
            hoursAtCapture: liveHours,
            favorite: false
          });
          if (shotId) {
            sendScreenshotToWhiteboard(shotId, true);
          }
        }
      } catch (_) {
        showToast('Erro ao colar imagem na Whiteboard.', 'error');
      }
      return;
    }

    enqueueImageFiles(
      pastedImages,
      `📋 ${pastedImages.length} print(s) colado(s) com Ctrl+V! Clique em ENVIAR AGORA.`
    );
    document.getElementById('upload-section')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

// ============================================================================
// 11. MODAL NOVO_JOGO.EXE / EDITAR_JOGO.EXE
// ============================================================================

function syncFormRatingStars(ratingVal) {
  const input = document.getElementById('game-rating-input');
  const box = document.getElementById('game-form-stars');
  const clean = Math.min(5, Math.max(0, Math.round(Number(ratingVal) || 0)));
  if (input) input.value = String(clean);
  renderInteractiveStars(box, clean, (picked) => {
    const next = picked === clean ? 0 : picked;
    syncFormRatingStars(next);
  });
}

function syncFormFavoriteButton(isFav) {
  formFavoriteState = Boolean(isFav);
  const btn = document.getElementById('game-favorite-btn');
  if (btn) {
    btn.classList.toggle('is-active', formFavoriteState);
    btn.setAttribute('aria-pressed', formFavoriteState ? 'true' : 'false');
  }
}

function formatPlatformYear() {
  const p = (document.getElementById('game-platform-input')?.value || '').trim();
  const y = (document.getElementById('game-year-input')?.value || '').trim();
  if (p && y) return `${p} • ${y}`;
  return p || y || '';
}

function updateAutoCoverPreview() {
  const urlVal = (document.getElementById('game-cover-url-input')?.value || '').trim();
  if (pendingCoverDataUrl || urlVal) return;

  const existingId = (document.getElementById('game-form-id')?.value || '').trim();
  if (existingId) {
    const existing = appState.gamesList.find((g) => g.id === existingId);
    if (existing?.coverUrl) return;
  }

  const name = document.getElementById('game-name-input')?.value || 'NOVO JOGO';
  const plat = formatPlatformYear() || 'CLOUD PRINTS';
  const theme = document.getElementById('game-cover-theme')?.value || 'indigo';
  const preview = document.getElementById('game-cover-preview');
  if (preview) {
    preview.src = generateCloudCover(name, plat, theme);
  }
}

function openGameModal(gameToEdit = null) {
  const modal = document.getElementById('game-modal');
  const titleEl = document.getElementById('game-modal-title');
  const idInput = document.getElementById('game-form-id');
  const nameInput = document.getElementById('game-name-input');
  const platformInput = document.getElementById('game-platform-input');
  const yearInput = document.getElementById('game-year-input');
  const hoursInput = document.getElementById('game-hours-input');
  const statusInput = document.getElementById('game-status-input');
  const notesInput = document.getElementById('game-notes-input');
  const urlInput = document.getElementById('game-cover-url-input');
  const fileInput = document.getElementById('game-cover-file');
  const previewImg = document.getElementById('game-cover-preview');

  if (!modal) return;
  if (fileInput) fileInput.value = '';
  if (urlInput) urlInput.value = '';
  pendingCoverDataUrl = null;

  if (gameToEdit) {
    if (titleEl) titleEl.textContent = 'EDITAR_JOGO.EXE';
    if (idInput) idInput.value = gameToEdit.id;
    if (nameInput) nameInput.value = gameToEdit.name || '';
    const parts = (gameToEdit.platform || '').split('•').map((s) => s.trim());
    if (platformInput) platformInput.value = parts[0] || '';
    if (yearInput) yearInput.value = parts.slice(1).join(' • ') || '';
    if (hoursInput) hoursInput.value = formatHoursNumber(gameToEdit.hoursPlayed);
    if (statusInput) statusInput.value = gameToEdit.status || 'PLAYING';
    if (notesInput) notesInput.value = gameToEdit.notes || '';
    syncFormRatingStars(gameToEdit.rating ?? 0);
    syncFormFavoriteButton(Boolean(gameToEdit.favorite));
    if (previewImg) previewImg.src = gameToEdit.coverUrl || getFallbackCover(gameToEdit);
  } else {
    if (titleEl) titleEl.textContent = 'NOVO_JOGO.EXE';
    if (idInput) idInput.value = '';
    if (nameInput) nameInput.value = '';
    if (platformInput) platformInput.value = '';
    if (yearInput) yearInput.value = '';
    if (hoursInput) hoursInput.value = '';
    if (statusInput) statusInput.value = 'PLAYING';
    if (notesInput) notesInput.value = '';
    syncFormRatingStars(5);
    syncFormFavoriteButton(false);
    const theme = document.getElementById('game-cover-theme')?.value || 'indigo';
    if (previewImg) previewImg.src = generateCloudCover('NOVO JOGO', 'CLOUD PRINTS', theme);
  }

  modal.classList.remove('hidden');
  setTimeout(() => nameInput?.focus(), 40);
}

function closeGameModal() {
  document.getElementById('game-modal')?.classList.add('hidden');
}

// ============================================================================
// 12. PAINEL DE ESTATÍSTICAS (STATS.EXE)
// ============================================================================

function renderStatsModalContent() {
  const games = appState.gamesList;
  const shots = appState.screenshotsList;

  const totalHours = computeTotalHours(games);
  const avgHours = games.length > 0 ? normalizeHours(totalHours / games.length) : 0;
  const favGames = games.filter((g) => g.favorite).length;
  const favShots = shots.filter((s) => s.favorite).length;

  const kpiHours = document.getElementById('stats-kpi-hours');
  const kpiAvg = document.getElementById('stats-kpi-avg');
  const kpiGames = document.getElementById('stats-kpi-games');
  const kpiPrints = document.getElementById('stats-kpi-prints');

  if (kpiHours) kpiHours.textContent = `⏱ ${formatHoursLabel(totalHours)}`;
  if (kpiAvg) kpiAvg.textContent = `${formatHoursLabel(avgHours)}`;
  if (kpiGames) kpiGames.textContent = `${games.length} (${favGames} ♥)`;
  if (kpiPrints) kpiPrints.textContent = `${shots.length} (${favShots} ♥)`;

  const topGamesBox = document.getElementById('stats-top-games');
  if (topGamesBox) {
    const ranked = [...games]
      .sort((a, b) => normalizeHours(b.hoursPlayed) - normalizeHours(a.hoursPlayed))
      .slice(0, 5);
    const maxHours = Math.max(1, normalizeHours(ranked[0]?.hoursPlayed || 0));

    if (ranked.length === 0) {
      topGamesBox.innerHTML =
        '<p class="text-xs text-[#593e99] font-semibold">Nenhum jogo cadastrado ainda.</p>';
    } else {
      topGamesBox.innerHTML = '';
      ranked.forEach((game, i) => {
        const h = normalizeHours(game.hoursPlayed);
        const filledSegments = h > 0 ? Math.max(1, Math.round((h / maxHours) * 12)) : 0;
        let segmentsHtml = '';
        for (let s = 0; s < 12; s++) {
          segmentsHtml += `<div class="cloud-progress-segment ${s < filledSegments ? 'filled' : ''}"></div>`;
        }

        const row = document.createElement('a');
        row.href = `#game/${encodeURIComponent(game.id)}`;
        row.className =
          'flex items-center gap-3 p-2 bg-[#f7ebd5]/60 hover:bg-[#fff3d6] border-2 border-[#11111e] transition-colors';
        row.addEventListener('click', () => closeStatsModal());

        row.innerHTML = `
          <span class="font-pixel text-[10px] w-6 text-center text-[#593e99]">#${i + 1}</span>
          <img
            src="${escapeHtml(game.coverUrl || getFallbackCover(game))}"
            alt="${escapeHtml(game.name)}"
            class="w-9 h-12 object-cover border border-[#11111e] flex-shrink-0 bg-[#141236]"
          />
          <div class="flex-1 min-w-0 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-[#11111e] truncate">${escapeHtml(game.name)}</span>
              <span class="hours-badge text-[10px]">⏱ ${escapeHtml(formatHoursLabel(h))}</span>
            </div>
            <div class="cloud-progress-track !h-3.5 !p-0.5">${segmentsHtml}</div>
          </div>
        `;
        topGamesBox.appendChild(row);
      });
    }
  }

  const statusBox = document.getElementById('stats-status-breakdown');
  if (statusBox) {
    statusBox.innerHTML = '';
    Object.entries(GAME_STATUSES).forEach(([key, meta]) => {
      const count = games.filter((g) => (g.status || 'PLAYING') === key).length;
      const pct = games.length > 0 ? Math.round((count / games.length) * 100) : 0;
      const item = document.createElement('div');
      item.className = 'flex items-center justify-between gap-2 text-xs font-bold';
      item.innerHTML = `
        <span class="status-pill" data-status="${escapeHtml(key)}">${meta.icon} ${escapeHtml(meta.label)}</span>
        <div class="flex-1 h-2.5 bg-[#e8d9bd] border border-[#11111e] overflow-hidden mx-1">
          <div class="h-full bg-[#20b2aa]" style="width: ${pct}%"></div>
        </div>
        <span class="text-[11px] text-[#11111e] w-14 text-right">${count} (${pct}%)</span>
      `;
      statusBox.appendChild(item);
    });
  }

  const tagsBox = document.getElementById('stats-top-tags');
  if (tagsBox) {
    const tagCounts = new Map();
    PRINT_TAGS.forEach((t) => tagCounts.set(t, 0));
    shots.forEach((s) => {
      const t = (s.tag || 'GAMEPLAY').toUpperCase();
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    });

    const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]);
    const maxTag = Math.max(1, sortedTags[0]?.[1] || 0);
    tagsBox.innerHTML = '';

    sortedTags.forEach(([tag, count]) => {
      const pct = shots.length > 0 ? Math.round((count / maxTag) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'flex items-center justify-between gap-2 text-xs font-bold';
      row.innerHTML = `
        <span class="px-2 py-0.5 bg-[#f7c548] border border-[#11111e] text-[10px] w-32 truncate">
          ${escapeHtml(getTagLabelWithIcon(tag))}
        </span>
        <div class="flex-1 h-2.5 bg-[#e8d9bd] border border-[#11111e] overflow-hidden">
          <div class="h-full bg-[#593e99]" style="width: ${count > 0 ? pct : 0}%"></div>
        </div>
        <span class="text-[11px] text-[#11111e] w-8 text-right">${count}</span>
      `;
      tagsBox.appendChild(row);
    });
  }
}

function openStatsModal() {
  renderStatsModalContent();
  document.getElementById('stats-modal')?.classList.remove('hidden');
}

function closeStatsModal() {
  document.getElementById('stats-modal')?.classList.add('hidden');
}

// ============================================================================
// 13. MODAL CLOUD_SYNC.EXE (FIREBASE SYNC, LINK MÁGICO & BACKUP JSON)
// ============================================================================

function openSyncModal() {
  updateSyncUI();
  document.getElementById('sync-modal')?.classList.remove('hidden');
}

function closeSyncModal() {
  document.getElementById('sync-modal')?.classList.add('hidden');
}

// ============================================================================
// 14. VISUALIZADOR AVANÇADO (VIEWER.EXE: EDIÇÃO INLINE, FAVORITO, SLIDESHOW, ZOOM)
// ============================================================================

function stopSlideshow() {
  if (slideshowTimer) {
    clearInterval(slideshowTimer);
    slideshowTimer = null;
  }
  updateSlideshowButtonUI();
}

function toggleSlideshow() {
  if (slideshowTimer) {
    stopSlideshow();
    showToast('Slideshow pausado.', 'info');
    return;
  }
  if (currentFilteredScreenshots.length <= 1) {
    showToast('Adicione pelo menos 2 prints para reproduzir o Slideshow.', 'info');
    return;
  }
  slideshowTimer = setInterval(() => {
    stepViewer(1);
  }, SLIDESHOW_INTERVAL_MS);
  updateSlideshowButtonUI();
  showToast('Slideshow iniciado (avanço a cada 3,5s)!', 'info');
}

function updateSlideshowButtonUI() {
  const btn = document.getElementById('viewer-slideshow-btn');
  if (!btn) return;
  if (slideshowTimer) {
    btn.textContent = '⏸ PAUSAR';
    btn.className = 'btn-cloud px-2 py-0.5 bg-[#20b2aa] text-[#11111e] text-[11px] font-bold';
  } else {
    btn.textContent = '▶ SLIDESHOW';
    btn.className = 'btn-cloud px-2 py-0.5 bg-[#f7c548] text-[#11111e] text-[11px] font-bold';
  }
}

function setViewerZoom(zoomed) {
  isViewerZoomed = Boolean(zoomed);
  const win = document.getElementById('viewer-window');
  const stage = document.getElementById('viewer-stage');
  const img = document.getElementById('viewer-img');
  const btn = document.getElementById('viewer-zoom-btn');

  if (win) {
    win.classList.toggle('max-w-5xl', !isViewerZoomed);
    win.classList.toggle('max-w-[98vw]', isViewerZoomed);
  }
  if (stage) {
    stage.classList.toggle('max-h-[64vh]', !isViewerZoomed);
    stage.classList.toggle('max-h-[80vh]', isViewerZoomed);
  }
  if (img) {
    img.classList.toggle('max-h-[60vh]', !isViewerZoomed);
    img.classList.toggle('max-h-[78vh]', isViewerZoomed);
  }
  if (btn) {
    btn.textContent = isViewerZoomed ? '🗗 NORMAL' : '🔍 ZOOM';
  }
}

function openViewer(index, startSlideshowImmediately = false) {
  if (!currentFilteredScreenshots.length) {
    showToast('Nenhum print disponível para visualizar.', 'info');
    return;
  }
  currentViewerIndex = Math.max(0, Math.min(index, currentFilteredScreenshots.length - 1));
  currentViewerShotId = currentFilteredScreenshots[currentViewerIndex]?.id || null;
  document.getElementById('viewer-edit-panel')?.classList.add('hidden');
  setViewerZoom(false);
  updateViewerContent(false);
  document.getElementById('viewer-modal')?.classList.remove('hidden');

  if (startSlideshowImmediately && currentFilteredScreenshots.length > 1) {
    stopSlideshow();
    slideshowTimer = setInterval(() => stepViewer(1), SLIDESHOW_INTERVAL_MS);
    updateSlideshowButtonUI();
  }
}

function closeViewer() {
  stopSlideshow();
  setViewerZoom(false);
  document.getElementById('viewer-edit-panel')?.classList.add('hidden');
  document.getElementById('viewer-modal')?.classList.add('hidden');
}

function stepViewer(direction) {
  if (!currentFilteredScreenshots.length) return;
  currentViewerIndex =
    (currentViewerIndex + direction + currentFilteredScreenshots.length) %
    currentFilteredScreenshots.length;
  currentViewerShotId = currentFilteredScreenshots[currentViewerIndex]?.id || null;
  document.getElementById('viewer-edit-panel')?.classList.add('hidden');
  updateViewerContent(false);
}

function updateViewerContent(preserveEditForm = false) {
  const shot = currentFilteredScreenshots[currentViewerIndex];
  if (!shot) return;
  currentViewerShotId = shot.id;

  const titleEl = document.getElementById('viewer-title');
  const imgEl = document.getElementById('viewer-img');
  const captionEl = document.getElementById('viewer-caption');
  const tagEl = document.getElementById('viewer-tag');
  const hoursEl = document.getElementById('viewer-hours');
  const deviceEl = document.getElementById('viewer-device');
  const dateEl = document.getElementById('viewer-date');
  const favBtn = document.getElementById('viewer-fav-btn');

  if (titleEl) {
    titleEl.textContent = `VIEWER.EXE (${currentViewerIndex + 1}/${currentFilteredScreenshots.length})`;
  }
  if (imgEl) imgEl.src = shot.imageUrl;
  if (captionEl) captionEl.textContent = shot.caption || 'Print sem legenda';
  if (tagEl) tagEl.textContent = shot.tag || 'GAMEPLAY';

  if (hoursEl) {
    if (shot.hoursAtCapture !== null && shot.hoursAtCapture !== undefined) {
      hoursEl.textContent = `⏱ ${formatHoursLabel(shot.hoursAtCapture)}`;
      hoursEl.classList.remove('hidden');
    } else {
      hoursEl.classList.add('hidden');
    }
  }

  if (deviceEl) deviceEl.textContent = shot.device === 'MOBILE' ? '📱 MOBILE' : '🖥️ DESKTOP';
  if (dateEl) dateEl.textContent = formatDatePtBR(shot.createdAt);

  if (favBtn) {
    favBtn.classList.toggle('is-active', Boolean(shot.favorite));
    favBtn.setAttribute('aria-pressed', shot.favorite ? 'true' : 'false');
    favBtn.textContent = shot.favorite ? '♥ FAVORITO' : '♥ FAVORITAR';
  }

  if (!preserveEditForm) {
    const editCaption = document.getElementById('viewer-edit-caption');
    const editTag = document.getElementById('viewer-edit-tag');
    const editHours = document.getElementById('viewer-edit-hours');
    if (editCaption) editCaption.value = shot.caption || '';
    if (editTag) editTag.value = shot.tag || 'GAMEPLAY';
    if (editHours) {
      editHours.value =
        shot.hoursAtCapture !== null && shot.hoursAtCapture !== undefined
          ? formatHoursNumber(shot.hoursAtCapture)
          : '';
    }
  }
}

// ============================================================================
// 15. MASCOTE INTERATIVO
// ============================================================================

function initInteractiveMascot() {
  const widget = document.getElementById('mascot-widget');
  const bubble = document.getElementById('mascot-bubble');
  const dogSvg = document.getElementById('mascot-dog-svg');
  if (!widget || !bubble || !dogSvg) return;

  widget.addEventListener('click', () => {
    dogSvg.classList.remove('mascot-jump');
    void dogSvg.offsetWidth;
    dogSvg.classList.add('mascot-jump');

    bubble.textContent = MASCOT_TIPS[mascotTipIndex % MASCOT_TIPS.length];
    mascotTipIndex += 1;

    setTimeout(() => {
      dogSvg.classList.remove('mascot-jump');
    }, 560);
  });
}

// ============================================================================
// 16. BINDING DE TODOS OS EVENTOS DE INTERFACE E TECLADO
// ============================================================================

function populateTagSelects() {
  const uploadTagSelect = document.getElementById('screenshot-tag');
  const filterTagSelect = document.getElementById('filter-tag-select');
  const viewerEditTag = document.getElementById('viewer-edit-tag');
  const bulkTagSelect = document.getElementById('bulk-tag-select');

  if (uploadTagSelect) {
    uploadTagSelect.innerHTML = PRINT_TAGS.map(
      (t) => `<option value="${escapeHtml(t)}">${escapeHtml(getTagLabelWithIcon(t))}</option>`
    ).join('');
  }
  if (filterTagSelect) {
    filterTagSelect.innerHTML =
      '<option value="ALL">TODAS AS TAGS</option>' +
      PRINT_TAGS.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  }
  if (viewerEditTag) {
    viewerEditTag.innerHTML = PRINT_TAGS.map(
      (t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`
    ).join('');
  }
  if (bulkTagSelect) {
    bulkTagSelect.innerHTML =
      '<option value="KEEP">Manter categoria atual</option>' +
      PRINT_TAGS.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  }
}

function bindEvents() {
  window.addEventListener('hashchange', handleRoute);

  document.getElementById('btn-open-new-game-nav')?.addEventListener('click', () => openGameModal());
  document.getElementById('btn-open-stats')?.addEventListener('click', openStatsModal);
  document.getElementById('btn-open-stats-game')?.addEventListener('click', openStatsModal);
  document.getElementById('btn-close-stats-modal')?.addEventListener('click', closeStatsModal);

  document.getElementById('btn-open-sync')?.addEventListener('click', openSyncModal);
  document.getElementById('btn-open-sync-game')?.addEventListener('click', openSyncModal);
  document.getElementById('btn-close-sync-modal')?.addEventListener('click', closeSyncModal);

  document.getElementById('btn-close-permission-warning')?.addEventListener('click', () => {
    document.getElementById('permission-warning-banner')?.classList.add('hidden');
  });

  [
    ['game-modal', closeGameModal],
    ['stats-modal', closeStatsModal],
    ['sync-modal', closeSyncModal],
    ['viewer-modal', closeViewer],
    ['confirm-modal', closeConfirmModal]
  ].forEach(([id, closeFn]) => {
    const backdrop = document.getElementById(id);
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeFn();
      });
    }
  });

  document.getElementById('search-games-input')?.addEventListener('input', (e) => {
    setSearchQuery(e.target.value);
  });
  document.getElementById('library-search-input')?.addEventListener('input', (e) => {
    setSearchQuery(e.target.value);
  });
  document.getElementById('btn-clear-search')?.addEventListener('click', () => {
    setSearchQuery('');
  });
  document.getElementById('sort-games-select')?.addEventListener('change', (e) => {
    librarySort = e.target.value || 'recent';
    renderGamesGrid();
  });
  document.getElementById('library-filter-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    setLibraryFilter(chip.getAttribute('data-filter') || 'ALL');
  });

  document.getElementById('btn-scroll-upload')?.addEventListener('click', () => {
    if (gameActiveTab !== 'gallery') {
      setGameActiveTab('gallery', false);
    }
    requestAnimationFrame(() => {
      document.getElementById('upload-section')?.scrollIntoView({ behavior: 'smooth' });
    });
  });

  document.getElementById('btn-open-whiteboard-quick')?.addEventListener('click', () => {
    setGameActiveTab('whiteboard', true);
  });
  document.getElementById('btn-gallery-open-wb')?.addEventListener('click', () => {
    setGameActiveTab('whiteboard', true);
  });
  document.getElementById('tab-game-gallery')?.addEventListener('click', () => {
    setGameActiveTab('gallery', false);
  });
  document.getElementById('tab-game-whiteboard')?.addEventListener('click', () => {
    setGameActiveTab('whiteboard', false);
  });

  document.getElementById('btn-fav-current-game')?.addEventListener('click', async () => {
    if (!currentGameId) return;
    try {
      const nextFav = await store.toggleGameFavorite(currentGameId);
      showToast(nextFav ? 'Jogo marcado como favorito! ♥' : 'Removido dos favoritos.', 'info');
    } catch (_) {
      showToast('Erro ao favoritar jogo.', 'error');
    }
  });

  document.getElementById('game-detail-status-select')?.addEventListener('change', async (e) => {
    if (!currentGameId) return;
    const nextStatus = e.target.value;
    try {
      await store.saveGame(currentGameId, { status: nextStatus });
      const meta = getStatusMeta(nextStatus);
      showToast(`Status atualizado para ${meta.icon} ${meta.label}!`, 'success');
    } catch (_) {
      showToast('Erro ao atualizar status do jogo.', 'error');
    }
  });

  document.getElementById('hours-quick-steps')?.addEventListener('click', (e) => {
    const stepBtn = e.target.closest('[data-hours-step]');
    if (!stepBtn) return;
    const step = Number(stepBtn.getAttribute('data-hours-step'));
    if (Number.isFinite(step)) {
      adjustCurrentGameHours(step);
    }
  });

  document.getElementById('btn-save-inline-hours')?.addEventListener('click', saveInlineGameHours);
  document.getElementById('game-hours-inline-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveInlineGameHours();
    }
  });

  document.getElementById('btn-edit-current-game')?.addEventListener('click', () => {
    const game = appState.gamesList.find((g) => g.id === currentGameId);
    if (game) openGameModal(game);
  });

  document.getElementById('btn-delete-current-game')?.addEventListener('click', () => {
    const game = appState.gamesList.find((g) => g.id === currentGameId);
    if (!game) return;
    const count = appState.screenshotsList.filter((s) => s.gameId === game.id).length;
    openConfirmModal(
      `Deseja excluir "${game.name}" e todos os seus ${count} prints permanentemente?`,
      async () => {
        try {
          await store.deleteGame(game.id);
          showToast('Jogo excluído com sucesso.', 'success');
          window.location.hash = '#home';
        } catch (_) {
          showToast('Erro ao excluir jogo.', 'error');
        }
      }
    );
  });

  const dropzone = document.getElementById('upload-dropzone');
  const fileInput = document.getElementById('screenshot-file-input');

  dropzone?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', (e) => enqueueImageFiles(e.target.files));

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dropzone-active');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dropzone-active'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dropzone-active');
    enqueueImageFiles(e.dataTransfer?.files);
  });

  document.getElementById('btn-clear-upload-queue')?.addEventListener('click', clearUploadQueue);
  document.getElementById('btn-start-upload')?.addEventListener('click', executeQueuedUpload);
  window.addEventListener('paste', handleGlobalPasteUpload);

  // Filtros e Ordenação da Galeria de Prints do Jogo
  document.getElementById('search-prints-input')?.addEventListener('input', (e) => {
    gallerySearchQuery = e.target.value || '';
    if (currentGameId) {
      renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
    }
  });

  document.getElementById('btn-clear-prints-search')?.addEventListener('click', () => {
    gallerySearchQuery = '';
    const input = document.getElementById('search-prints-input');
    if (input) input.value = '';
    if (currentGameId) {
      renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
    }
  });

  document.getElementById('sort-prints-select')?.addEventListener('change', (e) => {
    gallerySort = e.target.value || 'newest';
    try {
      localStorage.setItem(GALLERY_SORT_STORAGE_KEY, gallerySort);
    } catch (_) {}
    if (currentGameId) {
      renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
      renderWhiteboardDrawer();
    }
  });

  document.getElementById('filter-fav-prints-btn')?.addEventListener('click', (e) => {
    galleryOnlyFavorites = !galleryOnlyFavorites;
    e.currentTarget.classList.toggle('is-active', galleryOnlyFavorites);
    e.currentTarget.setAttribute('aria-pressed', galleryOnlyFavorites ? 'true' : 'false');
    if (currentGameId) {
      renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
    }
  });

  document.getElementById('filter-tag-select')?.addEventListener('change', (e) => {
    galleryTagFilter = e.target.value || 'ALL';
    if (currentGameId) {
      renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
    }
  });

  document.getElementById('btn-reset-prints-filters')?.addEventListener('click', resetGalleryFilters);

  // Edição em Massa de Nome e Categoria das Prints (GALERIA_PRINTS.EXE)
  document.getElementById('btn-toggle-bulk-prints')?.addEventListener('click', () => {
    setBulkEditMode(!bulkEditMode);
  });

  document.getElementById('btn-bulk-cancel')?.addEventListener('click', () => {
    setBulkEditMode(false);
  });

  document.getElementById('btn-bulk-select-all')?.addEventListener('click', () => {
    currentFilteredScreenshots.forEach((s) => bulkSelectedIds.add(s.id));
    syncBulkCardsSelectionDOM();
  });

  document.getElementById('btn-bulk-select-none')?.addEventListener('click', () => {
    bulkSelectedIds.clear();
    bulkLastClickedIndex = null;
    syncBulkCardsSelectionDOM();
  });

  document.getElementById('bulk-name-mode')?.addEventListener('change', () => {
    syncBulkNameFieldsUI();
    if ((document.getElementById('bulk-name-mode')?.value || 'keep') !== 'keep') {
      document.getElementById('bulk-name-input')?.focus();
    }
  });

  document.getElementById('bulk-name-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyBulkPrintsEdit();
    }
  });

  document.getElementById('btn-bulk-apply')?.addEventListener('click', applyBulkPrintsEdit);

  document.getElementById('btn-gallery-slideshow')?.addEventListener('click', () => {
    if (!currentFilteredScreenshots.length) {
      showToast('Envie prints primeiro para iniciar o Slideshow.', 'info');
      return;
    }
    openViewer(0, true);
  });

  // Eventos da Whiteboard Infinita (WHITEBOARD.EXE)
  document.getElementById('btn-wb-toggle-drawer')?.addEventListener('click', () => {
    wbDrawerOpen = !wbDrawerOpen;
    updateWhiteboardToolbarUI();
    requestAnimationFrame(() => renderWhiteboardEdges());
  });
  document.getElementById('btn-wb-close-drawer')?.addEventListener('click', () => {
    wbDrawerOpen = false;
    updateWhiteboardToolbarUI();
    requestAnimationFrame(() => renderWhiteboardEdges());
  });
  document.getElementById('btn-wb-add-all-prints')?.addEventListener('click', addAllPrintsToWhiteboard);
  document.getElementById('btn-wb-empty-add-prints')?.addEventListener('click', () => {
    const gamePrints = appState.screenshotsList.filter((s) => s.gameId === currentGameId);
    if (gamePrints.length === 0) {
      setGameActiveTab('gallery', false);
      showToast('Envie ou cole prints com Ctrl+V primeiro!', 'info');
      document.getElementById('upload-section')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    wbDrawerOpen = true;
    updateWhiteboardToolbarUI();
    addAllPrintsToWhiteboard();
  });
  document.getElementById('btn-wb-empty-add-note')?.addEventListener('click', () => {
    addStickyNoteToWhiteboard();
  });

  document.querySelectorAll('[data-wb-set-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-wb-set-tool') || 'select';
      if (next === 'note' && wbWorking.nodes.length === 0) {
        addStickyNoteToWhiteboard();
        return;
      }
      setWhiteboardTool(next);
    });
  });

  document.getElementById('wb-color-palette')?.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-wb-color]');
    if (!sw) return;
    wbActiveColor = sw.getAttribute('data-wb-color') || '#f37335';
    updateWhiteboardToolbarUI();
    if (wbSelection?.type === 'edge') {
      const edge = wbWorking.edges.find((ed) => ed.id === wbSelection.id);
      if (edge) {
        edge.color = wbActiveColor;
        persistWhiteboardNow();
        renderWhiteboardEdges();
        renderWhiteboardInspector();
      }
    } else if (wbSelection?.type === 'pin') {
      const pin = wbWorking.pins.find((p) => p.id === wbSelection.id);
      if (pin) {
        pin.color = wbActiveColor;
        persistWhiteboardNow();
        renderWhiteboard();
      }
    }
  });

  document.getElementById('btn-wb-line-style')?.addEventListener('click', () => {
    wbLineStyle = wbLineStyle === 'curve' ? 'straight' : 'curve';
    updateWhiteboardToolbarUI();
    renderWhiteboardEdges();
  });
  document.getElementById('btn-wb-line-dashed')?.addEventListener('click', () => {
    wbLineDashed = !wbLineDashed;
    updateWhiteboardToolbarUI();
  });
  document.getElementById('btn-wb-line-arrow')?.addEventListener('click', () => {
    wbLineDirected = !wbLineDirected;
    updateWhiteboardToolbarUI();
    renderWhiteboardEdges();
  });

  document.getElementById('btn-wb-zoom-in')?.addEventListener('click', () => {
    zoomWhiteboardAt((wbWorking.viewport.zoom || 1) * 1.22);
    renderWhiteboardEdges();
  });
  document.getElementById('btn-wb-zoom-out')?.addEventListener('click', () => {
    zoomWhiteboardAt((wbWorking.viewport.zoom || 1) / 1.22);
    renderWhiteboardEdges();
  });
  document.getElementById('btn-wb-zoom-reset')?.addEventListener('click', () => {
    zoomWhiteboardAt(1);
    renderWhiteboardEdges();
  });
  document.getElementById('btn-wb-fit')?.addEventListener('click', fitWhiteboardToContent);
  document.getElementById('btn-wb-export-png')?.addEventListener('click', exportWhiteboardAsPng);
  document.getElementById('btn-wb-fullscreen')?.addEventListener('click', () => {
    setWhiteboardFullscreen(!wbIsFullscreen);
  });

  document.getElementById('btn-wb-clear')?.addEventListener('click', () => {
    if (wbWorking.nodes.length === 0) {
      showToast('O quadro já está limpo.', 'info');
      return;
    }
    openConfirmModal(
      'Deseja limpar todos os cards, pontos e conexões da Whiteboard deste jogo? (Suas prints continuarão salvas na galeria)',
      () => {
        wbWorking.nodes = [];
        wbWorking.pins = [];
        wbWorking.edges = [];
        wbWorking.strokes = [];
        wbSelection = null;
        wbConnectingFromPinId = null;
        wbDraftCursorWorld = null;
        wbActiveStrokeDraft = null;
        persistWhiteboardNow();
        renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
        renderWhiteboard();
        showToast('Whiteboard limpa com sucesso.', 'info');
      }
    );
  });

  document.getElementById('wb-draw-size')?.addEventListener('change', (e) => {
    wbDrawSize = Math.min(36, Math.max(2, Number(e.target.value) || 5));
  });
  document.getElementById('btn-wb-undo-stroke')?.addEventListener('click', undoWhiteboardStroke);

  // Viewport Infinita: Pan, Zoom com Roda do Mouse, Fio em Tempo Real, Desenho Livre e Notas
  const wbViewport = document.getElementById('wb-viewport');
  if (wbViewport) {
    wbViewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.11 : 1 / 1.11;
        zoomWhiteboardAt((wbWorking.viewport.zoom || 1) * factor, e.clientX, e.clientY);
        renderWhiteboardEdges();
      },
      { passive: false }
    );

    wbViewport.addEventListener('pointermove', (e) => {
      if (!wbConnectingFromPinId) return;
      wbDraftCursorWorld = screenToWorld(e.clientX, e.clientY);
      renderWhiteboardEdges();
    });

    wbViewport.addEventListener('contextmenu', (e) => {
      if (wbConnectingFromPinId) {
        e.preventDefault();
        wbConnectingFromPinId = null;
        wbDraftCursorWorld = null;
        updateWhiteboardHud();
        renderWhiteboard();
      }
    });

    wbViewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#wb-inspector') || e.target.closest('#wb-minimap-wrap') || e.target.closest('#wb-empty-overlay')) {
        return;
      }

      const isMiddle = e.button === 1;
      const isLeft = e.button === 0;
      if (!isLeft && !isMiddle) return;

      // Feature 1: Freehand / Shape Drawing on Whiteboard (works even on top of prints!)
      if (isLeft && !wbSpacePressed && WB_DRAW_TOOLS.has(wbTool)) {
        e.preventDefault();
        e.stopPropagation();
        const startPt = screenToWorld(e.clientX, e.clientY);
        const toolName = wbTool;
        const sizeVal = toolName === 'highlighter' ? Math.max(10, wbDrawSize * 2) : wbDrawSize;
        const opacityVal = toolName === 'highlighter' ? 0.38 : 1;

        wbActiveStrokeDraft =
          toolName === 'pen' || toolName === 'highlighter'
            ? {
                id: generateWbId('wbstroke'),
                tool: toolName,
                color: wbActiveColor,
                size: sizeVal,
                opacity: opacityVal,
                points: [startPt]
              }
            : {
                id: generateWbId('wbstroke'),
                tool: toolName,
                color: wbActiveColor,
                size: sizeVal,
                opacity: opacityVal,
                x1: startPt.x,
                y1: startPt.y,
                x2: startPt.x,
                y2: startPt.y
              };

        wbIsInteracting = true;
        wbViewport.setPointerCapture?.(e.pointerId);
        renderWhiteboardDrawings();

        const onDrawMove = (ev) => {
          if (!wbActiveStrokeDraft) return;
          const pt = screenToWorld(ev.clientX, ev.clientY);
          if (wbActiveStrokeDraft.tool === 'pen' || wbActiveStrokeDraft.tool === 'highlighter') {
            const pts = wbActiveStrokeDraft.points;
            const last = pts[pts.length - 1];
            if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 2.2) {
              pts.push(pt);
              renderWhiteboardDrawings();
            }
          } else {
            wbActiveStrokeDraft.x2 = pt.x;
            wbActiveStrokeDraft.y2 = pt.y;
            renderWhiteboardDrawings();
          }
        };

        const onDrawUp = (ev) => {
          wbViewport.releasePointerCapture?.(ev.pointerId);
          window.removeEventListener('pointermove', onDrawMove);
          window.removeEventListener('pointerup', onDrawUp);
          window.removeEventListener('pointercancel', onDrawUp);
          wbIsInteracting = false;

          const finished = wbActiveStrokeDraft;
          wbActiveStrokeDraft = null;
          if (finished) {
            const validFreehand =
              (finished.tool === 'pen' || finished.tool === 'highlighter') &&
              finished.points.length >= 2;
            const validShape =
              (finished.tool === 'rect' || finished.tool === 'circle') &&
              (Math.abs(finished.x2 - finished.x1) >= 4 || Math.abs(finished.y2 - finished.y1) >= 4);
            if (validFreehand || validShape) {
              if (!Array.isArray(wbWorking.strokes)) wbWorking.strokes = [];
              wbWorking.strokes.push(finished);
              persistWhiteboardNow();
            }
          }
          renderWhiteboardDrawings();
        };

        window.addEventListener('pointermove', onDrawMove);
        window.addEventListener('pointerup', onDrawUp);
        window.addEventListener('pointercancel', onDrawUp);
        return;
      }

      const clickedInsideNode = Boolean(e.target.closest('.wb-node'));
      if (clickedInsideNode && !isMiddle && !wbSpacePressed) {
        return;
      }

      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const startPanX = wbWorking.viewport.panX;
      const startPanY = wbWorking.viewport.panY;
      let panned = false;

      wbViewport.classList.add('is-panning');
      wbViewport.setPointerCapture?.(e.pointerId);

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.hypot(dx, dy) > 4) panned = true;
        wbWorking.viewport.panX = Math.round((startPanX + dx) * 10) / 10;
        wbWorking.viewport.panY = Math.round((startPanY + dy) * 10) / 10;
        applyWhiteboardViewportTransform();
      };

      const onUp = (ev) => {
        wbViewport.classList.remove('is-panning');
        wbViewport.releasePointerCapture?.(ev.pointerId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);

        if (panned) {
          saveViewportLocally(currentGameId, wbWorking.viewport);
          return;
        }

        if (isLeft && !clickedInsideNode) {
          if (wbTool === 'note') {
            const wPos = screenToWorld(ev.clientX, ev.clientY);
            addStickyNoteToWhiteboard(wPos.x, wPos.y);
            return;
          }
          if (wbConnectingFromPinId) {
            wbConnectingFromPinId = null;
            wbDraftCursorWorld = null;
            updateWhiteboardHud();
          }
          if (wbSelection) {
            wbSelection = null;
            renderWhiteboard();
          } else {
            renderWhiteboardEdges();
          }
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  // Minimapa Clicável
  document.getElementById('wb-minimap-canvas')?.addEventListener('click', (e) => {
    const canvas = e.currentTarget;
    const viewport = document.getElementById('wb-viewport');
    if (!canvas || !viewport) return;
    const cRect = canvas.getBoundingClientRect();
    const vpRect = viewport.getBoundingClientRect();
    const b = getWhiteboardWorldBounds();
    const worldW = Math.max(1, b.maxX - b.minX);
    const worldH = Math.max(1, b.maxY - b.minY);
    const scale = Math.min(canvas.width / worldW, canvas.height / worldH);
    const offX = (canvas.width - worldW * scale) / 2;
    const offY = (canvas.height - worldH * scale) / 2;

    const mx = ((e.clientX - cRect.left) / cRect.width) * canvas.width;
    const my = ((e.clientY - cRect.top) / cRect.height) * canvas.height;
    const targetWorldX = b.minX + (mx - offX) / scale;
    const targetWorldY = b.minY + (my - offY) / scale;
    const z = wbWorking.viewport.zoom || 1;

    wbWorking.viewport.panX = Math.round(((vpRect.width || 800) / 2 - targetWorldX * z) * 10) / 10;
    wbWorking.viewport.panY = Math.round(((vpRect.height || 500) / 2 - targetWorldY * z) * 10) / 10;
    applyWhiteboardViewportTransform();
    saveViewportLocally(currentGameId, wbWorking.viewport);
  });

  document.getElementById('btn-close-game-modal')?.addEventListener('click', closeGameModal);
  document.getElementById('btn-cancel-game-modal')?.addEventListener('click', closeGameModal);

  document.getElementById('game-favorite-btn')?.addEventListener('click', () => {
    syncFormFavoriteButton(!formFavoriteState);
  });

  document.getElementById('btn-clear-form-rating')?.addEventListener('click', () => {
    syncFormRatingStars(0);
  });

  ['game-name-input', 'game-platform-input', 'game-year-input'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateAutoCoverPreview);
  });
  document.getElementById('game-cover-theme')?.addEventListener('change', () => {
    const urlVal = (document.getElementById('game-cover-url-input')?.value || '').trim();
    if (!pendingCoverDataUrl && !urlVal) {
      const name = document.getElementById('game-name-input')?.value || 'NOVO JOGO';
      const plat = formatPlatformYear() || 'CLOUD PRINTS';
      const theme = document.getElementById('game-cover-theme')?.value || 'indigo';
      const preview = document.getElementById('game-cover-preview');
      if (preview) preview.src = generateCloudCover(name, plat, theme);
    }
  });

  document.getElementById('game-cover-url-input')?.addEventListener('input', (e) => {
    const url = e.target.value.trim();
    const preview = document.getElementById('game-cover-preview');
    if (url) {
      pendingCoverDataUrl = null;
      if (preview) preview.src = url;
    } else {
      updateAutoCoverPreview();
    }
  });

  document.getElementById('game-cover-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const urlInput = document.getElementById('game-cover-url-input');
      if (urlInput) urlInput.value = '';
      pendingCoverDataUrl = await compressImageFile(file, 600, 260000, true);
      const preview = document.getElementById('game-cover-preview');
      if (preview) preview.src = pendingCoverDataUrl;
    } catch (_) {
      showToast('Erro ao processar imagem da capa.', 'error');
    }
  });

  document.getElementById('game-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = (document.getElementById('game-form-id')?.value || '').trim();
    const name = (document.getElementById('game-name-input')?.value || '').trim();
    if (!name) return;

    const platform = formatPlatformYear();
    const hoursPlayed = normalizeHours(document.getElementById('game-hours-input')?.value || 0);
    const status = document.getElementById('game-status-input')?.value || 'PLAYING';
    const rating = Number(document.getElementById('game-rating-input')?.value || 0);
    const notes = (document.getElementById('game-notes-input')?.value || '').trim();
    const coverUrlInput = (document.getElementById('game-cover-url-input')?.value || '').trim();
    const theme = document.getElementById('game-cover-theme')?.value || 'indigo';

    const btn = document.getElementById('btn-save-game');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'SALVANDO...';
    }

    try {
      const existing = id ? appState.gamesList.find((g) => g.id === id) : null;
      const previewSrc = document.getElementById('game-cover-preview')?.getAttribute('src') || '';
      const coverUrl =
        pendingCoverDataUrl ||
        coverUrlInput ||
        (previewSrc.startsWith('data:image/') ? previewSrc : '') ||
        existing?.coverUrl ||
        generateCloudCover(name, platform || 'CLOUD PRINTS', theme);

      const savedId = await store.saveGame(id || null, {
        name,
        platform,
        coverUrl,
        hoursPlayed,
        status,
        rating,
        favorite: formFavoriteState,
        notes
      });

      showToast(id ? 'Jogo atualizado com sucesso!' : 'Novo jogo adicionado!', 'success');
      closeGameModal();
      if (!id && savedId) {
        window.location.hash = `#game/${encodeURIComponent(savedId)}`;
      }
    } catch (err) {
      console.error('Erro ao salvar jogo:', err);
      showToast('Erro ao salvar jogo.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'SALVAR JOGO';
      }
    }
  });

  document.getElementById('btn-connect-firebase')?.addEventListener('click', async () => {
    const textarea = document.getElementById('firebase-config-textarea');
    const parsed = parseFirebaseConfigInput(textarea?.value || '');
    if (!parsed) {
      showToast('Configuração inválida! Cole o firebaseConfig com apiKey e projectId.', 'error');
      return;
    }

    const btn = document.getElementById('btn-connect-firebase');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'CONECTANDO...';
    }

    try {
      await store.connectCloud(parsed, true);
      showToast('Conectado à nuvem! Jogos, horas e prints sincronizados.', 'success');
      if (textarea) textarea.value = '';
    } catch (_) {
      showToast('Não foi possível conectar ao Firebase informado.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '☁️ CONECTAR E SINCRONIZAR AGORA';
      }
    }
  });

  document.getElementById('btn-copy-magic-link')?.addEventListener('click', () => {
    const magicUrl = store.getMagicLink();
    if (!magicUrl) return;
    copyTextToClipboard(
      magicUrl,
      'Link Mágico copiado! Abra no celular ou PC para conectar com 1 clique.'
    );
  });

  document.getElementById('btn-copy-github-snippet')?.addEventListener('click', () => {
    const snippet = store.getGithubPagesSnippet();
    if (!snippet) return;
    copyTextToClipboard(
      snippet,
      'Bloco USER_FIREBASE_CONFIG copiado! Cole em storage.js no GitHub Pages.'
    );
  });

  document.getElementById('btn-disconnect-cloud')?.addEventListener('click', async () => {
    await store.disconnectCloud();
  });

  document.getElementById('btn-export-backup')?.addEventListener('click', () => {
    const { filename, jsonString } = store.exportBackupData();
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Backup (${filename}) baixado com sucesso!`, 'success');
  });

  document.getElementById('input-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const { gamesCount, screenshotsCount } = await store.importBackupJson(rawText);
      showToast(
        `Backup importado: ${gamesCount} jogos e ${screenshotsCount} prints!`,
        'success'
      );
      closeSyncModal();
    } catch (_) {
      showToast('Arquivo de backup inválido.', 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btn-close-viewer')?.addEventListener('click', closeViewer);
  document.getElementById('viewer-prev-btn')?.addEventListener('click', () => stepViewer(-1));
  document.getElementById('viewer-next-btn')?.addEventListener('click', () => stepViewer(1));
  document.getElementById('viewer-slideshow-btn')?.addEventListener('click', toggleSlideshow);
  document.getElementById('viewer-zoom-btn')?.addEventListener('click', () => {
    setViewerZoom(!isViewerZoomed);
  });
  document.getElementById('viewer-send-wb-btn')?.addEventListener('click', () => {
    const shot = currentFilteredScreenshots[currentViewerIndex];
    if (!shot) return;
    closeViewer();
    sendScreenshotToWhiteboard(shot.id, true);
  });

  document.getElementById('viewer-fav-btn')?.addEventListener('click', async () => {
    const shot = currentFilteredScreenshots[currentViewerIndex];
    if (!shot) return;
    try {
      const nextFav = !shot.favorite;
      await store.updateScreenshot(shot.id, { favorite: nextFav });
      showToast(nextFav ? 'Print favoritado! ♥' : 'Print removido dos favoritos.', 'info');
    } catch (_) {
      showToast('Erro ao atualizar favorito do print.', 'error');
    }
  });

  document.getElementById('viewer-edit-toggle-btn')?.addEventListener('click', () => {
    const panel = document.getElementById('viewer-edit-panel');
    if (!panel) return;
    const willOpen = panel.classList.contains('hidden');
    if (willOpen) {
      updateViewerContent(false);
      panel.classList.remove('hidden');
      document.getElementById('viewer-edit-caption')?.focus();
    } else {
      panel.classList.add('hidden');
    }
  });

  document.getElementById('viewer-edit-cancel-btn')?.addEventListener('click', () => {
    document.getElementById('viewer-edit-panel')?.classList.add('hidden');
  });

  document.getElementById('viewer-edit-save-btn')?.addEventListener('click', async () => {
    const shot = currentFilteredScreenshots[currentViewerIndex];
    if (!shot) return;
    const caption = (document.getElementById('viewer-edit-caption')?.value || '').trim();
    const tag = document.getElementById('viewer-edit-tag')?.value || 'GAMEPLAY';
    const rawHours = (document.getElementById('viewer-edit-hours')?.value || '').trim();
    const hoursAtCapture = rawHours !== '' ? normalizeHours(rawHours) : null;

    try {
      await store.updateScreenshot(shot.id, { caption, tag, hoursAtCapture });
      document.getElementById('viewer-edit-panel')?.classList.add('hidden');
      showToast('Legenda e dados do print atualizados!', 'success');
    } catch (_) {
      showToast('Erro ao atualizar print.', 'error');
    }
  });

  document.getElementById('viewer-download-btn')?.addEventListener('click', () => {
    const shot = currentFilteredScreenshots[currentViewerIndex];
    if (!shot) return;
    const a = document.createElement('a');
    a.href = shot.imageUrl;
    a.download = `cloud-print-${String(shot.id).slice(0, 8)}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('Download iniciado!', 'info');
  });

  document.getElementById('viewer-delete-btn')?.addEventListener('click', () => {
    const shot = currentFilteredScreenshots[currentViewerIndex];
    if (!shot) return;
    openConfirmModal('Deseja excluir este print permanentemente?', async () => {
      try {
        await store.deleteScreenshot(shot.id);
        showToast('Print excluído.', 'success');
      } catch (_) {
        showToast('Erro ao excluir print.', 'error');
      }
    });
  });

  document.getElementById('btn-close-confirm-modal')?.addEventListener('click', closeConfirmModal);
  document.getElementById('btn-cancel-confirm-modal')?.addEventListener('click', closeConfirmModal);
  document.getElementById('confirm-yes-btn')?.addEventListener('click', () => {
    const cb = confirmCallback;
    closeConfirmModal();
    if (typeof cb === 'function') cb();
  });

  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      wbSpacePressed = false;
    }
  });

  document.addEventListener('keydown', (e) => {
    const confirmModal = document.getElementById('confirm-modal');
    if (confirmModal && !confirmModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeConfirmModal();
      return;
    }

    const viewerModal = document.getElementById('viewer-modal');
    if (viewerModal && !viewerModal.classList.contains('hidden')) {
      const active = document.activeElement;
      const isTypingInViewer =
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');

      if (e.key === 'Escape') {
        const editPanel = document.getElementById('viewer-edit-panel');
        if (editPanel && !editPanel.classList.contains('hidden')) {
          editPanel.classList.add('hidden');
        } else {
          closeViewer();
        }
        return;
      }

      if (isTypingInViewer) {
        if (e.key === 'Enter' && active.id !== 'viewer-edit-tag') {
          e.preventDefault();
          document.getElementById('viewer-edit-save-btn')?.click();
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepViewer(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepViewer(1);
      } else if (e.key === ' ') {
        e.preventDefault();
        toggleSlideshow();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setViewerZoom(!isViewerZoomed);
      }
      return;
    }

    const gameModal = document.getElementById('game-modal');
    const statsModal = document.getElementById('stats-modal');
    const syncModal = document.getElementById('sync-modal');
    const annModal = document.getElementById('annotate-modal');
    const shareModal = document.getElementById('share-card-modal');

    if (annModal && !annModal.classList.contains('hidden')) {
      if (e.key === 'Escape') {
        closeAnnotateModal();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        annStrokes.pop();
        renderAnnotateCanvas();
      }
      return;
    }

    if (shareModal && !shareModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeShareCardModal();
      return;
    }

    const anyModalOpen =
      (gameModal && !gameModal.classList.contains('hidden')) ||
      (statsModal && !statsModal.classList.contains('hidden')) ||
      (syncModal && !syncModal.classList.contains('hidden'));

    if (anyModalOpen) {
      if (e.key === 'Escape') {
        if (gameModal && !gameModal.classList.contains('hidden')) closeGameModal();
        if (statsModal && !statsModal.classList.contains('hidden')) closeStatsModal();
        if (syncModal && !syncModal.classList.contains('hidden')) closeSyncModal();
      }
      return;
    }

    // Atalhos da Whiteboard Infinita quando ela está visível
    if (currentGameId && gameActiveTab === 'whiteboard') {
      const active = document.activeElement;
      const isTyping =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);

      if (e.key === 'Escape') {
        if (wbConnectingFromPinId) {
          wbConnectingFromPinId = null;
          wbDraftCursorWorld = null;
          updateWhiteboardHud();
          renderWhiteboard();
          return;
        }
        if (WB_DRAW_TOOLS.has(wbTool) || wbTool === 'eraser') {
          setWhiteboardTool('select');
          return;
        }
        if (wbSelection) {
          wbSelection = null;
          renderWhiteboard();
          return;
        }
        if (wbIsFullscreen) {
          setWhiteboardFullscreen(false);
          return;
        }
      }

      if (!isTyping && (e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        undoWhiteboardStroke();
        return;
      }

      if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.code === 'Space') {
          wbSpacePressed = true;
        } else if (e.key === 'v' || e.key === 'V') {
          e.preventDefault();
          setWhiteboardTool('select');
        } else if (e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          setWhiteboardTool('connect');
        } else if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          setWhiteboardTool('note');
        } else if (e.key === 'p' || e.key === 'P') {
          e.preventDefault();
          setWhiteboardTool('pen');
        } else if (e.key === 'h' || e.key === 'H') {
          e.preventDefault();
          setWhiteboardTool('highlighter');
        } else if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          setWhiteboardTool('rect');
        } else if (e.key === 'o' || e.key === 'O') {
          e.preventDefault();
          setWhiteboardTool('circle');
        } else if (e.key === 'e' || e.key === 'E') {
          e.preventDefault();
          setWhiteboardTool('eraser');
        } else if (e.key === '0') {
          e.preventDefault();
          fitWhiteboardToContent();
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && wbSelection) {
          e.preventDefault();
          deleteWhiteboardSelection(wbSelection);
        }
      }
    }
  });

  // --------------------------------------------------------------------------
  // FEATURE 3: EVENTOS DO CRONÔMETRO DE SESSÃO AO VIVO (SESSION_TIMER.EXE)
  // --------------------------------------------------------------------------
  document.getElementById('btn-session-start')?.addEventListener('click', startSessionForCurrentGame);
  document.getElementById('btn-session-pause')?.addEventListener('click', togglePauseActiveSession);
  document.getElementById('btn-session-stop')?.addEventListener('click', stopAndSaveActiveSession);
  document.getElementById('btn-session-discard')?.addEventListener('click', discardActiveSession);
  document.getElementById('fab-session-pause')?.addEventListener('click', togglePauseActiveSession);
  document.getElementById('fab-session-stop')?.addEventListener('click', stopAndSaveActiveSession);

  // --------------------------------------------------------------------------
  // FEATURE 8: EVENTOS DO SHARE_CARD.EXE (CARD DE REVIEW & PLATINA)
  // --------------------------------------------------------------------------
  document.getElementById('btn-open-share-card')?.addEventListener('click', openShareCardModal);
  document.getElementById('btn-close-share-card-modal')?.addEventListener('click', closeShareCardModal);
  document.getElementById('share-card-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'share-card-modal') closeShareCardModal();
  });
  document.getElementById('share-card-theme')?.addEventListener('change', renderShareCardCanvas);
  document.getElementById('share-card-include-notes')?.addEventListener('change', renderShareCardCanvas);
  document.getElementById('share-card-include-mosaic')?.addEventListener('change', renderShareCardCanvas);
  document.getElementById('btn-share-card-refresh')?.addEventListener('click', renderShareCardCanvas);

  document.getElementById('btn-share-card-download')?.addEventListener('click', () => {
    const canvas = document.getElementById('share-card-canvas');
    if (!canvas) return;
    const game = appState.gamesList.find((g) => g.id === currentGameId);
    const slug = (game?.name || 'jogo')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '');
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `card-${slug || 'jogo'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('Card baixado em PNG! Pronto para compartilhar! 🪪', 'success');
  });

  document.getElementById('btn-share-card-copy')?.addEventListener('click', async () => {
    const canvas = document.getElementById('share-card-canvas');
    if (!canvas) return;
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob && navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('Imagem do card copiada! Cole no Discord ou WhatsApp! 📋', 'success');
      } else {
        showToast('Use o botão BAIXAR PNG para salvar a imagem.', 'info');
      }
    } catch (_) {
      showToast('Use o botão BAIXAR PNG neste navegador.', 'info');
    }
  });

  // --------------------------------------------------------------------------
  // FEATURE 1B: EVENTOS DO ANNOTATE.EXE (DESENHO DIRETO NA PRINT)
  // --------------------------------------------------------------------------
  document.getElementById('viewer-annotate-btn')?.addEventListener('click', () => {
    const shot = currentFilteredScreenshots[currentViewerIndex];
    if (!shot) return;
    openAnnotateModal(shot);
  });
  document.getElementById('btn-close-annotate-modal')?.addEventListener('click', closeAnnotateModal);
  document.getElementById('annotate-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'annotate-modal') closeAnnotateModal();
  });

  document.querySelectorAll('[data-ann-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      annTool = btn.getAttribute('data-ann-tool') || 'pen';
      updateAnnotateToolbarUI();
    });
  });

  document.getElementById('ann-color-palette')?.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-ann-color]');
    if (!sw) return;
    annColor = sw.getAttribute('data-ann-color') || '#f37335';
    updateAnnotateToolbarUI();
  });

  document.getElementById('ann-size-select')?.addEventListener('change', (e) => {
    annSize = Math.min(36, Math.max(2, Number(e.target.value) || 6));
  });

  document.getElementById('btn-ann-undo')?.addEventListener('click', () => {
    annStrokes.pop();
    renderAnnotateCanvas();
  });

  document.getElementById('btn-ann-clear')?.addEventListener('click', () => {
    annStrokes = [];
    renderAnnotateCanvas();
  });

  const annCanvas = document.getElementById('annotate-canvas');
  if (annCanvas) {
    const getCanvasPt = (ev) => {
      const rect = annCanvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * annCanvas.width,
        y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * annCanvas.height
      };
    };

    annCanvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !annBaseImage) return;
      e.preventDefault();
      const pt = getCanvasPt(e);
      const sizeVal = annTool === 'highlighter' ? Math.max(14, annSize * 2.4) : annSize;
      annDraftStroke =
        annTool === 'pen' || annTool === 'highlighter'
          ? { tool: annTool, color: annColor, size: sizeVal, points: [pt] }
          : { tool: annTool, color: annColor, size: sizeVal, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      annCanvas.setPointerCapture?.(e.pointerId);
      renderAnnotateCanvas();

      const onMove = (ev) => {
        if (!annDraftStroke) return;
        const nextPt = getCanvasPt(ev);
        if (annDraftStroke.tool === 'pen' || annDraftStroke.tool === 'highlighter') {
          annDraftStroke.points.push(nextPt);
        } else {
          annDraftStroke.x2 = nextPt.x;
          annDraftStroke.y2 = nextPt.y;
        }
        renderAnnotateCanvas();
      };

      const onUp = (ev) => {
        annCanvas.releasePointerCapture?.(ev.pointerId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (annDraftStroke) {
          annStrokes.push(annDraftStroke);
          annDraftStroke = null;
          renderAnnotateCanvas();
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  document.getElementById('btn-ann-download')?.addEventListener('click', () => {
    const url = exportAnnotateDataUrl('image/png');
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `print-anotada-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('Print anotada baixada em PNG! ⬇', 'success');
  });

  document.getElementById('btn-ann-save-copy')?.addEventListener('click', async () => {
    if (!annShot || !currentGameId) return;
    const dataUrl = exportAnnotateDataUrl('image/jpeg');
    try {
      await store.addScreenshot({
        gameId: currentGameId,
        imageUrl: dataUrl,
        caption: `${annShot.caption || 'Print'} (anotada)`,
        tag: annShot.tag || 'GAMEPLAY',
        device: detectDeviceType(),
        hoursAtCapture: annShot.hoursAtCapture ?? null,
        favorite: false
      });
      closeAnnotateModal();
      showToast('Cópia anotada salva na galeria! +', 'success');
    } catch (_) {
      showToast('Erro ao salvar cópia anotada.', 'error');
    }
  });

  document.getElementById('btn-ann-save-replace')?.addEventListener('click', async () => {
    if (!annShot) return;
    const dataUrl = exportAnnotateDataUrl('image/jpeg');
    try {
      await store.updateScreenshot(annShot.id, { imageUrl: dataUrl });
      closeAnnotateModal();
      showToast('Print atualizada com suas anotações! ✓', 'success');
    } catch (_) {
      showToast('Erro ao atualizar print.', 'error');
    }
  });
}

window.openGameModal = openGameModal;
window.closeGameModal = closeGameModal;
window.openSyncModal = openSyncModal;
window.closeSyncModal = closeSyncModal;
window.openStatsModal = openStatsModal;
window.closeStatsModal = closeStatsModal;
window.openShareCardModal = openShareCardModal;
window.closeShareCardModal = closeShareCardModal;
window.closeAnnotateModal = closeAnnotateModal;
window.closeViewer = closeViewer;

// ============================================================================
// 17. BOOTSTRAP DA APLICAÇÃO
// ============================================================================

document.body.classList.remove('crt-enabled');
populateTagSelects();
initProgressSegments();
initInteractiveMascot();
loadActiveSession();
bindEvents();
handleRoute();
renderSessionTimerUI();
store.bootstrap();