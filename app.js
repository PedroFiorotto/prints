// ============================================================================
// CLOUD PRINTS — INTERFACE, ANIMAÇÕES, HORAS JOGADAS & GALERIA AVANÇADA
// ============================================================================

import {
  USER_FIREBASE_CONFIG,
  GAME_STATUSES,
  PRINT_TAGS,
  normalizeHours,
  generateZeldaCover,
  generateCloudCover,
  compressImageFile,
  parseFirebaseConfigInput,
  createStore
} from './storage.js';

// ============================================================================
// 1. CONSTANTES DE UI & ESTADO LOCAL DE VISUALIZAÇÃO
// ============================================================================

const CRT_STORAGE_KEY = 'cloud_prints_crt';
const SLIDESHOW_INTERVAL_MS = 3500;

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
  'WOOF! Cole prints direto com CTRL+V na página do jogo!',
  'Quantas horas você jogou hoje? Use +0.5h ou +1h! ⏱',
  'DICA: Aperte ESPAÇO no Viewer para modo Slideshow! ▶',
  'Abra 📊 ESTATÍSTICAS para ver seu Top 5 mais jogados!',
  'Seus dados ficam salvos em cache no navegador para abrir na hora!',
  'Use o Link Mágico em CLOUD_SYNC.EXE p/ conectar o celular! ☁️',
  'Marque seus jogos e prints preferidos com ♥ Favorito!',
  'Tecla F no visualizador amplia o print em modo Zoom! 🔍'
];

let appState = {
  gamesList: [],
  screenshotsList: [],
  storageMode: 'local',
  activeCloudConfig: null,
  isSyncingPrints: false
};

let currentGameId = null;
let libraryFilter = 'ALL';
let librarySort = 'recent';
let librarySearchQuery = '';

let galleryOnlyFavorites = false;
let galleryTagFilter = 'ALL';
let gallerySearchQuery = '';

let currentFilteredScreenshots = [];
let currentViewerIndex = 0;
let currentViewerShotId = null;
let isViewerZoomed = false;
let slideshowTimer = null;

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
    const nextGameId = decodeURIComponent(hash.replace('#game/', '').trim());
    const changed = currentGameId !== nextGameId;
    currentGameId = nextGameId;
    if (changed) {
      prevMetrics.detailHours = null;
      clearUploadQueue();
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

function renderGameDetail() {
  const game = appState.gamesList.find((g) => g.id === currentGameId);
  if (!game) return;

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

  if (winTitle) winTitle.textContent = `${game.name.toUpperCase()} • GALERIA`;
  if (nameEl) nameEl.textContent = game.name;
  if (platEl) platEl.textContent = game.platform || 'CLOUD PRINTS';
  if (coverEl) coverEl.src = game.coverUrl || getFallbackCover(game);
  if (countEl) countEl.textContent = String(gamePrints.length);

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
  renderScreenshotsGrid(gamePrints);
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
// 9. GALERIA DE PRINTS DO JOGO (BUSCA + FAVORITOS + TAGS)
// ============================================================================

function renderScreenshotsGrid(gamePrints) {
  const grid = document.getElementById('screenshots-grid');
  if (!grid) return;

  const query = gallerySearchQuery.toLowerCase().trim();

  const filtered = gamePrints.filter((shot) => {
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
      <div class="col-span-full py-10 text-center bg-[#fffdf7] border-2 border-dashed border-[#11111e]/40 p-5">
        <p class="font-pixel text-[10px] sm:text-xs text-[#593e99] mb-2">NENHUM PRINT ENCONTRADO</p>
        <p class="text-xs font-medium text-[#11111e]">
          ${
            gamePrints.length === 0
              ? 'Arraste imagens acima ou pressione CTRL+V para enviar seu primeiro print deste jogo!'
              : 'Nenhum print corresponde aos filtros selecionados na galeria.'
          }
        </p>
      </div>
    `;
    return;
  }

  filtered.forEach((shot, index) => {
    const hasHours = shot.hoursAtCapture !== null && shot.hoursAtCapture !== undefined;
    const card = document.createElement('div');
    card.className =
      'bg-white border-[3px] border-[#11111e] pixel-shadow-sm flex flex-col overflow-hidden cursor-pointer group hover:-translate-y-1 transition-transform';
    card.addEventListener('click', () => openViewer(index));

    card.innerHTML = `
      <div class="relative bg-[#141236] aspect-video overflow-hidden border-b-2 border-[#11111e]">
        <img
          src="${escapeHtml(shot.imageUrl)}"
          alt="${escapeHtml(shot.caption || 'Print')}"
          class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          loading="lazy"
        />
        <div class="absolute top-2 left-2 flex flex-wrap items-center gap-1">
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
          <span class="px-2 py-0.5 bg-[#11111e]/85 text-[#9ed8d7] border border-[#20b2aa] text-[10px] font-bold">
            ${shot.device === 'MOBILE' ? '📱 MOBILE' : '🖥️ DESKTOP'}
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
          <span class="text-[#f37335] font-bold">AMPLIAR ⤢</span>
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

    grid.appendChild(card);
  });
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
  const hoursAtCapture = rawHours !== '' ? normalizeHours(rawHours) : null;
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

function handleGlobalPasteUpload(e) {
  const gameView = document.getElementById('game-view');
  if (!gameView || gameView.classList.contains('hidden') || !currentGameId) return;

  const openModalIds = ['game-modal', 'stats-modal', 'sync-modal', 'viewer-modal', 'confirm-modal'];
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
// 15. MASCOTE INTERATIVO & FILTRO CRT OPCIONAL
// ============================================================================

function applyCrtState(enabled) {
  document.body.classList.toggle('crt-enabled', enabled);
  const navBtn = document.getElementById('btn-toggle-crt');
  const footerBtn = document.getElementById('btn-toggle-crt-footer');

  if (navBtn) {
    navBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    navBtn.classList.toggle('bg-[#20b2aa]', enabled);
    navBtn.classList.toggle('text-[#11111e]', enabled);
    navBtn.classList.toggle('bg-[#232052]', !enabled);
    navBtn.classList.toggle('text-[#f7ebd5]', !enabled);
  }
  if (footerBtn) {
    footerBtn.textContent = enabled ? '📺 CRT: ON' : '📺 CRT: OFF';
  }
}

function initCrtToggle() {
  let saved = false;
  try {
    saved = localStorage.getItem(CRT_STORAGE_KEY) === '1';
  } catch (_) {}
  applyCrtState(saved);

  const toggle = () => {
    const next = !document.body.classList.contains('crt-enabled');
    applyCrtState(next);
    try {
      localStorage.setItem(CRT_STORAGE_KEY, next ? '1' : '0');
    } catch (_) {}
    showToast(next ? 'Filtro CRT ativado! 📺' : 'Filtro CRT desativado.', 'info');
  };

  document.getElementById('btn-toggle-crt')?.addEventListener('click', toggle);
  document.getElementById('btn-toggle-crt-footer')?.addEventListener('click', toggle);
}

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
    document.getElementById('upload-section')?.scrollIntoView({ behavior: 'smooth' });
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

  document.getElementById('search-prints-input')?.addEventListener('input', (e) => {
    gallerySearchQuery = e.target.value || '';
    if (currentGameId) {
      renderScreenshotsGrid(appState.screenshotsList.filter((s) => s.gameId === currentGameId));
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

  document.getElementById('btn-gallery-slideshow')?.addEventListener('click', () => {
    if (!currentFilteredScreenshots.length) {
      showToast('Envie prints primeiro para iniciar o Slideshow.', 'info');
      return;
    }
    openViewer(0, true);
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

    if (e.key === 'Escape') {
      const gameModal = document.getElementById('game-modal');
      const statsModal = document.getElementById('stats-modal');
      const syncModal = document.getElementById('sync-modal');
      if (gameModal && !gameModal.classList.contains('hidden')) closeGameModal();
      if (statsModal && !statsModal.classList.contains('hidden')) closeStatsModal();
      if (syncModal && !syncModal.classList.contains('hidden')) closeSyncModal();
    }
  });
}

window.openGameModal = openGameModal;
window.closeGameModal = closeGameModal;
window.openSyncModal = openSyncModal;
window.closeSyncModal = closeSyncModal;
window.openStatsModal = openStatsModal;
window.closeStatsModal = closeStatsModal;
window.closeViewer = closeViewer;

// ============================================================================
// 17. BOOTSTRAP DA APLICAÇÃO
// ============================================================================

populateTagSelects();
initProgressSegments();
initCrtToggle();
initInteractiveMascot();
bindEvents();
handleRoute();
store.bootstrap();