// ============================================================================
// CLOUD PRINTS — CAMADA DE DADOS E SINCRONIZAÇÃO (INDEXEDDB + FIREBASE V11)
// ============================================================================

export const USER_FIREBASE_CONFIG = {};

import { initializeApp, deleteApp, getApps } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInAnonymously, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  setDoc,
  addDoc,
  deleteDoc,
  writeBatch,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

export const GAME_STATUSES = {
  PLAYING: { label: 'JOGANDO', icon: '🎮' },
  COMPLETED: { label: 'ZERADO', icon: '🏆' },
  MASTERED: { label: '100% / PLATINA', icon: '💎' },
  PAUSED: { label: 'PAUSADO', icon: '⏸' },
  BACKLOG: { label: 'BACKLOG', icon: '📌' }
};

export const PRINT_TAGS = [
  'GAMEPLAY',
  'BOSS',
  'PAISAGEM',
  'CONQUISTA',
  'HISTÓRIA',
  'ENGRAÇADO',
  'BUG/GLITCH'
];

const LS_CONFIG_KEY = 'cloud_prints_fb_config';
const IDB_NAME = 'CloudPrintsDB';
const IDB_VERSION = 1;
const _SEED_ZELDA_ID = 'zelda-ocarina-of-time';
const CLOUD_TIMEOUT_MS = 25000;

let _cpIdbInstance = null;

// ============================================================================
// NORMALIZAÇÃO DE MÉTRICAS E REGISTROS
// ============================================================================

export function normalizeHours(val) {
  const raw = typeof val === 'string' ? val.trim().replace(',', '.') : val;
  const num = Number(raw) || 0;
  if (!Number.isFinite(num) || num <= 0) return 0;
  const rounded = Math.max(0, Math.round(num * 10) / 10);
  return Math.min(99999, rounded);
}

function _normalizeHoursAtCapture(val) {
  if (val === null || val === undefined || val === '') return null;
  const raw = typeof val === 'string' ? val.trim().replace(',', '.') : val;
  if (raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return normalizeHours(num);
}

function _normalizeRating(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(5, Math.max(0, Math.round(num)));
}

function _normalizeStatus(status) {
  return status && Object.prototype.hasOwnProperty.call(GAME_STATUSES, status)
    ? status
    : 'PLAYING';
}

export function normalizeWhiteboardRecord(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawNodes = Array.isArray(src.nodes) ? src.nodes : [];
  const rawPins = Array.isArray(src.pins) ? src.pins : [];
  const rawEdges = Array.isArray(src.edges) ? src.edges : [];

  const nodes = [];
  const validNodeIds = new Set();

  rawNodes.forEach((n, idx) => {
    if (!n || typeof n !== 'object') return;
    const id = typeof n.id === 'string' && n.id.trim() ? n.id.trim() : _generateRecordId('wbnode');
    if (validNodeIds.has(id)) return;
    const type = n.type === 'note' ? 'note' : 'print';
    const x = Number.isFinite(Number(n.x)) ? Math.round(Number(n.x) * 10) / 10 : idx * 40;
    const y = Number.isFinite(Number(n.y)) ? Math.round(Number(n.y) * 10) / 10 : idx * 40;
    const zIndex = Number.isFinite(Number(n.zIndex)) ? Math.max(1, Math.round(Number(n.zIndex))) : idx + 1;

    if (type === 'print') {
      const screenshotId = typeof n.screenshotId === 'string' ? n.screenshotId.trim() : '';
      if (!screenshotId) return;
      const width = Number.isFinite(Number(n.width))
        ? Math.min(960, Math.max(180, Math.round(Number(n.width))))
        : 340;
      validNodeIds.add(id);
      nodes.push({ id, type: 'print', screenshotId, x, y, width, zIndex });
    } else {
      const width = Number.isFinite(Number(n.width))
        ? Math.min(640, Math.max(170, Math.round(Number(n.width))))
        : 240;
      const title = typeof n.title === 'string' ? n.title.slice(0, 80) : '';
      const text = typeof n.text === 'string' ? n.text.slice(0, 1200) : '';
      const color = typeof n.color === 'string' && n.color.trim() ? n.color.trim() : 'yellow';
      validNodeIds.add(id);
      nodes.push({ id, type: 'note', x, y, width, title, text, color, zIndex });
    }
  });

  const pins = [];
  const validPinIds = new Set();

  rawPins.forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const nodeId = typeof p.nodeId === 'string' ? p.nodeId.trim() : '';
    if (!nodeId || !validNodeIds.has(nodeId)) return;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : _generateRecordId('wbpin');
    if (validPinIds.has(id)) return;
    const rawU = Number(p.u);
    const rawV = Number(p.v);
    const u = Number.isFinite(rawU) ? Math.min(1, Math.max(0, Math.round(rawU * 10000) / 10000)) : 0.5;
    const v = Number.isFinite(rawV) ? Math.min(1, Math.max(0, Math.round(rawV * 10000) / 10000)) : 0.5;
    const label = typeof p.label === 'string' ? p.label.slice(0, 60) : '';
    const color = typeof p.color === 'string' && p.color.trim() ? p.color.trim() : '#f37335';
    validPinIds.add(id);
    pins.push({ id, nodeId, u, v, label, color });
  });

  const edges = [];
  const validEdgeIds = new Set();

  rawEdges.forEach((e) => {
    if (!e || typeof e !== 'object') return;
    const fromPinId = typeof e.fromPinId === 'string' ? e.fromPinId.trim() : '';
    const toPinId = typeof e.toPinId === 'string' ? e.toPinId.trim() : '';
    if (!fromPinId || !toPinId || fromPinId === toPinId) return;
    if (!validPinIds.has(fromPinId) || !validPinIds.has(toPinId)) return;
    const id = typeof e.id === 'string' && e.id.trim() ? e.id.trim() : _generateRecordId('wbedge');
    if (validEdgeIds.has(id)) return;
    const label = typeof e.label === 'string' ? e.label.slice(0, 80) : '';
    const color = typeof e.color === 'string' && e.color.trim() ? e.color.trim() : '#f37335';
    const style = e.style === 'straight' ? 'straight' : 'curve';
    const dashed = Boolean(e.dashed);
    const directed = e.directed !== undefined ? Boolean(e.directed) : true;
    validEdgeIds.add(id);
    edges.push({ id, fromPinId, toPinId, label, color, style, dashed, directed });
  });

  const rawStrokes = Array.isArray(src.strokes) ? src.strokes : [];
  const strokes = [];
  const validStrokeIds = new Set();
  const allowedTools = new Set(['pen', 'highlighter', 'rect', 'circle']);

  rawStrokes.forEach((st) => {
    if (!st || typeof st !== 'object') return;
    const tool = allowedTools.has(st.tool) ? st.tool : 'pen';
    const id = typeof st.id === 'string' && st.id.trim() ? st.id.trim() : _generateRecordId('wbstroke');
    if (validStrokeIds.has(id)) return;
    const color = typeof st.color === 'string' && st.color.trim() ? st.color.trim() : '#f37335';
    const size = Number.isFinite(Number(st.size)) ? Math.min(36, Math.max(2, Math.round(Number(st.size)))) : 4;
    const opacity = Number.isFinite(Number(st.opacity))
      ? Math.min(1, Math.max(0.1, Math.round(Number(st.opacity) * 100) / 100))
      : (tool === 'highlighter' ? 0.38 : 1);

    if (tool === 'pen' || tool === 'highlighter') {
      const pts = Array.isArray(st.points)
        ? st.points
            .filter((pt) => pt && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.y)))
            .map((pt) => ({
              x: Math.round(Number(pt.x) * 10) / 10,
              y: Math.round(Number(pt.y) * 10) / 10
            }))
        : [];
      if (pts.length < 2) return;
      validStrokeIds.add(id);
      strokes.push({ id, tool, color, size, opacity, points: pts });
    } else {
      const x1 = Number(st.x1);
      const y1 = Number(st.y1);
      const x2 = Number(st.x2);
      const y2 = Number(st.y2);
      if (![x1, y1, x2, y2].every(Number.isFinite)) return;
      validStrokeIds.add(id);
      strokes.push({
        id,
        tool,
        color,
        size,
        opacity,
        x1: Math.round(x1 * 10) / 10,
        y1: Math.round(y1 * 10) / 10,
        x2: Math.round(x2 * 10) / 10,
        y2: Math.round(y2 * 10) / 10
      });
    }
  });

  const vp = src.viewport && typeof src.viewport === 'object' ? src.viewport : {};
  const viewport = {
    panX: Number.isFinite(Number(vp.panX)) ? Math.round(Number(vp.panX) * 10) / 10 : 60,
    panY: Number.isFinite(Number(vp.panY)) ? Math.round(Number(vp.panY) * 10) / 10 : 60,
    zoom: Number.isFinite(Number(vp.zoom))
      ? Math.min(3, Math.max(0.2, Math.round(Number(vp.zoom) * 1000) / 1000))
      : 1
  };

  return {
    nodes,
    pins,
    edges,
    strokes,
    viewport,
    updatedAt: Number(src.updatedAt) || 0
  };
}

function _normalizeGameRecord(raw = {}) {
  const now = Date.now();
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : _generateRecordId('game');
  const createdAt = Number(raw.createdAt) || now;
  const updatedAt = Number(raw.updatedAt) || createdAt;
  const defaultRating = id === _SEED_ZELDA_ID ? 5 : 0;

  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Novo Jogo',
    platform: typeof raw.platform === 'string' ? raw.platform.trim() : '',
    coverUrl: typeof raw.coverUrl === 'string' ? raw.coverUrl : '',
    hoursPlayed: normalizeHours(raw.hoursPlayed),
    status: _normalizeStatus(raw.status),
    rating: _normalizeRating(raw.rating, defaultRating),
    favorite: Boolean(raw.favorite),
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    whiteboard: normalizeWhiteboardRecord(raw.whiteboard),
    createdAt,
    updatedAt
  };
}

function _normalizeScreenshotRecord(raw = {}) {
  const now = Date.now();
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : _generateRecordId('print');
  const createdAt = Number(raw.createdAt) || now;
  const updatedAt = Number(raw.updatedAt) || createdAt;
  const tagText = typeof raw.tag === 'string' && raw.tag.trim() ? raw.tag.trim().toUpperCase() : 'GAMEPLAY';
  const deviceText = typeof raw.device === 'string' && raw.device.trim() ? raw.device.trim().toUpperCase() : 'DESKTOP';

  return {
    id,
    gameId: typeof raw.gameId === 'string' ? raw.gameId : '',
    imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : '',
    caption: typeof raw.caption === 'string' ? raw.caption : '',
    tag: tagText,
    device: deviceText,
    favorite: Boolean(raw.favorite),
    hoursAtCapture: _normalizeHoursAtCapture(raw.hoursAtCapture),
    createdAt,
    updatedAt
  };
}

function _buildSeedZeldaGame() {
  const now = Date.now();
  return {
    id: _SEED_ZELDA_ID,
    name: 'The Legend of Zelda: Ocarina of Time',
    platform: 'Nintendo 64 • 1998',
    coverUrl: generateZeldaCover(),
    hoursPlayed: 0,
    status: 'PLAYING',
    rating: 5,
    favorite: false,
    notes: '',
    whiteboard: normalizeWhiteboardRecord(null),
    createdAt: now,
    updatedAt: now
  };
}

// ============================================================================
// CAMADA LOCAL: INDEXEDDB
// ============================================================================

function _openIndexedDB() {
  if (_cpIdbInstance) return Promise.resolve(_cpIdbInstance);
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB indisponível neste ambiente.'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains('games')) {
        idb.createObjectStore('games', { keyPath: 'id' });
      }
      if (!idb.objectStoreNames.contains('screenshots')) {
        idb.createObjectStore('screenshots', { keyPath: 'id' });
      }
    };
    req.onsuccess = (e) => {
      _cpIdbInstance = e.target.result;
      resolve(_cpIdbInstance);
    };
    req.onerror = () => reject(req.error);
  });
}

async function _idbGetAll(storeName) {
  const idb = await _openIndexedDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function _idbGet(storeName, id) {
  if (!id) return null;
  const idb = await _openIndexedDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function _idbPut(storeName, item) {
  const idb = await _openIndexedDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

async function _idbDelete(storeName, id) {
  const idb = await _openIndexedDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function _generateRecordId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================================
// GERADORES DE CAPA VERTICAL (2:3 — 400x600) VIA CANVAS
// ============================================================================

export function generateZeldaCover() {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const grad = ctx.createLinearGradient(0, 0, 0, 600);
  grad.addColorStop(0, '#090e24');
  grad.addColorStop(0.5, '#103445');
  grad.addColorStop(1, '#091f24');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 400, 600);

  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let x = 0; x < 400; x += 12) ctx.fillRect(x, 0, 1, 600);
  for (let y = 0; y < 600; y += 12) ctx.fillRect(0, y, 400, 1);

  const stars = [
    [45, 45], [95, 70], [330, 52], [355, 110], [60, 170],
    [340, 190], [140, 38], [275, 36], [80, 260], [320, 250]
  ];
  ctx.fillStyle = '#f7c548';
  stars.forEach(([sx, sy]) => {
    ctx.fillRect(sx, sy, 4, 4);
    ctx.fillRect(sx - 4, sy, 4, 4);
    ctx.fillRect(sx + 4, sy, 4, 4);
    ctx.fillRect(sx, sy - 4, 4, 4);
    ctx.fillRect(sx, sy + 4, 4, 4);
  });

  ctx.fillStyle = '#f37335';
  ctx.fillRect(20, 20, 92, 28);
  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, 92, 28);
  ctx.fillStyle = '#11111e';
  ctx.font = 'bold 13px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('N64 • 1998', 66, 39);

  const glow = ctx.createRadialGradient(200, 165, 12, 200, 165, 130);
  glow.addColorStop(0, 'rgba(247, 197, 72, 0.55)');
  glow.addColorStop(1, 'rgba(247, 197, 72, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(50, 35, 300, 260);

  function drawTriangle(cx, topY, size) {
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx - size / 2, topY + size * 0.86);
    ctx.lineTo(cx + size / 2, topY + size * 0.86);
    ctx.closePath();
    ctx.fillStyle = '#f7c548';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#11111e';
    ctx.stroke();
  }
  drawTriangle(200, 82, 56);
  drawTriangle(172, 130, 56);
  drawTriangle(228, 130, 56);

  ctx.fillStyle = '#c8d6e5';
  ctx.fillRect(193, 205, 14, 140);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(198, 205, 4, 140);
  ctx.fillStyle = '#593e99';
  ctx.fillRect(156, 224, 88, 14);
  ctx.fillRect(166, 218, 68, 8);
  ctx.fillStyle = '#f7c548';
  ctx.fillRect(193, 224, 14, 14);
  ctx.fillStyle = '#20b2aa';
  ctx.fillRect(194, 190, 12, 28);

  ctx.fillStyle = '#7f8c8d';
  ctx.fillRect(130, 345, 140, 26);
  ctx.fillStyle = '#576574';
  ctx.fillRect(110, 371, 180, 30);
  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = 3;
  ctx.strokeRect(130, 345, 140, 26);
  ctx.strokeRect(110, 371, 180, 30);

  ctx.fillStyle = '#2e86de';
  ctx.fillRect(262, 316, 46, 20);
  ctx.fillRect(272, 308, 26, 8);
  ctx.fillStyle = '#f7c548';
  ctx.fillRect(274, 322, 6, 6);
  ctx.fillRect(284, 322, 6, 6);
  ctx.fillRect(294, 322, 6, 6);

  ctx.fillStyle = 'rgba(17, 17, 30, 0.92)';
  ctx.fillRect(20, 424, 360, 152);
  ctx.strokeStyle = '#f7c548';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 424, 360, 152);

  ctx.fillStyle = '#f7ebd5';
  ctx.font = 'bold 14px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('THE LEGEND OF', 200, 460);

  ctx.fillStyle = '#f37335';
  ctx.font = 'bold 34px "Press Start 2P", monospace';
  ctx.fillText('ZELDA', 200, 508);

  ctx.fillStyle = '#20b2aa';
  ctx.font = 'bold 16px "IBM Plex Mono", monospace';
  ctx.fillText('OCARINA OF TIME', 200, 548);

  return canvas.toDataURL('image/jpeg', 0.86);
}

export function generateCloudCover(title, platform, theme = 'indigo') {
  if (typeof document === 'undefined') return '';
  const themes = {
    indigo: {
      bg1: '#141236',
      bg2: '#593e99',
      accent: '#f7c548',
      accent2: '#20b2aa',
      cloud: '#f7ebd5',
      cloudShade: '#c8d0e8'
    },
    emerald: {
      bg1: '#0b2922',
      bg2: '#1b6b56',
      accent: '#f7c548',
      accent2: '#f37335',
      cloud: '#f7ebd5',
      cloudShade: '#bfe3d7'
    },
    orange: {
      bg1: '#2b1212',
      bg2: '#b34b19',
      accent: '#f7c548',
      accent2: '#20b2aa',
      cloud: '#f7ebd5',
      cloudShade: '#edd0be'
    },
    teal: {
      bg1: '#0e2433',
      bg2: '#20b2aa',
      accent: '#f7c548',
      accent2: '#f37335',
      cloud: '#f7ebd5',
      cloudShade: '#bfe4e8'
    },
    crimson: {
      bg1: '#260b1a',
      bg2: '#941f4b',
      accent: '#f7c548',
      accent2: '#20b2aa',
      cloud: '#f7ebd5',
      cloudShade: '#e8c7d5'
    },
    gold: {
      bg1: '#241907',
      bg2: '#8f6514',
      accent: '#f7ebd5',
      accent2: '#f37335',
      cloud: '#ffffff',
      cloudShade: '#f7c548'
    }
  };
  const t = themes[theme] || themes.indigo;

  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const grad = ctx.createLinearGradient(0, 0, 400, 600);
  grad.addColorStop(0, t.bg1);
  grad.addColorStop(1, t.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 400, 600);

  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let x = 0; x < 400; x += 16) ctx.fillRect(x, 0, 1, 600);
  for (let y = 0; y < 600; y += 16) ctx.fillRect(0, y, 400, 1);

  ctx.strokeStyle = '#11111e';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 372, 572);
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 5;
  ctx.strokeRect(18, 18, 364, 564);

  ctx.fillStyle = t.accent;
  [[26, 26], [366, 26], [26, 566], [366, 566]].forEach(([cx, cy]) => {
    ctx.fillRect(cx, cy, 8, 8);
  });

  const glow = ctx.createRadialGradient(200, 128, 10, 200, 128, 115);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(70, 35, 260, 190);

  ctx.fillStyle = '#11111e';
  ctx.fillRect(164, 60, 64, 12);
  ctx.fillRect(140, 72, 112, 16);
  ctx.fillRect(120, 88, 160, 20);
  ctx.fillRect(108, 104, 184, 36);

  ctx.fillStyle = t.cloud;
  ctx.fillRect(168, 64, 56, 12);
  ctx.fillRect(144, 76, 104, 16);
  ctx.fillRect(124, 92, 152, 20);
  ctx.fillRect(112, 108, 176, 22);

  ctx.fillStyle = t.cloudShade;
  ctx.fillRect(112, 126, 176, 10);

  ctx.fillStyle = '#11111e';
  ctx.fillRect(142, 116, 116, 64);
  ctx.fillStyle = t.accent2;
  ctx.fillRect(146, 120, 108, 56);

  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(146, 120, 108, 6);

  ctx.fillStyle = '#11111e';
  ctx.fillRect(165, 136, 10, 26);
  ctx.fillRect(157, 144, 26, 10);

  ctx.fillStyle = '#11111e';
  ctx.fillRect(192, 152, 8, 5);
  ctx.fillRect(203, 152, 8, 5);

  ctx.fillStyle = '#11111e';
  ctx.fillRect(219, 144, 12, 12);
  ctx.fillRect(233, 134, 12, 12);
  ctx.fillStyle = t.accent;
  ctx.fillRect(221, 146, 8, 8);
  ctx.fillStyle = '#f37335';
  ctx.fillRect(235, 136, 8, 8);

  ctx.font = 'bold 25px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  const cleanTitle = (title && String(title).trim() ? String(title).trim() : 'NOVO JOGO').toUpperCase();
  const words = cleanTitle.split(/\s+/);
  let lines = [];
  let current = '';

  words.forEach((word) => {
    const wordChunk = word.length > 14 ? word.slice(0, 14) : word;
    if ((current + ' ' + wordChunk).trim().length > 14) {
      if (current) lines.push(current.trim());
      current = wordChunk;
    } else {
      current = (current + ' ' + wordChunk).trim();
    }
  });
  if (current) lines.push(current);
  lines = lines.slice(0, 4);

  const startY = 256 + Math.max(0, (4 - lines.length) * 16);
  lines.forEach((line, idx) => {
    const y = startY + idx * 38;
    ctx.fillStyle = '#11111e';
    ctx.fillText(line, 203, y + 3);
    ctx.fillStyle = '#f7ebd5';
    ctx.fillText(line, 200, y);
  });

  ctx.fillStyle = '#11111e';
  ctx.fillRect(42, 480, 316, 46);
  ctx.fillStyle = t.accent;
  ctx.fillRect(45, 483, 310, 40);

  const platformLabel = (platform && String(platform).trim() ? String(platform).trim() : 'CLOUD PRINTS')
    .toUpperCase()
    .slice(0, 24);
  ctx.fillStyle = '#11111e';
  ctx.font = 'bold 15px "IBM Plex Mono", monospace';
  ctx.fillText(platformLabel, 200, 509);

  ctx.fillStyle = 'rgba(247, 235, 213, 0.72)';
  ctx.font = 'bold 10px "IBM Plex Mono", monospace';
  ctx.fillText('CLOUD PRINTS COLLECTION', 200, 550);

  return canvas.toDataURL('image/jpeg', 0.85);
}

// ============================================================================
// COMPRESSÃO DE IMAGEM (PRINTS OTIMIZADOS E CAPAS 2:3)
// ============================================================================

export function compressImageFile(file, maxDimension = 1280, maxBytes = 340000, forceAspect2x3 = false) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('Nenhum arquivo de imagem informado.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Erro ao ler arquivo de imagem.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Arquivo não é uma imagem válida.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Contexto Canvas 2D indisponível.'));
          return;
        }

        if (forceAspect2x3) {
          canvas.width = 400;
          canvas.height = 600;
          const targetRatio = 2 / 3;
          const srcRatio = img.width / img.height;
          let sx = 0;
          let sy = 0;
          let sw = img.width;
          let sh = img.height;
          if (srcRatio > targetRatio) {
            sw = img.height * targetRatio;
            sx = (img.width - sw) / 2;
          } else {
            sh = img.width / targetRatio;
            sy = (img.height - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 400, 600);
        } else {
          let width = img.width;
          let height = img.height;
          if (width > maxDimension || height > maxDimension) {
            if (width > height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }
          canvas.width = width;
          canvas.height = height;
          ctx.drawImage(img, 0, 0, width, height);
        }

        let quality = 0.8;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > maxBytes * 1.37 && quality > 0.35) {
          quality -= 0.08;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// PARSER E CODIFICAÇÃO DE CONFIGURAÇÃO DO FIREBASE
// ============================================================================

function _isValidFirebaseConfig(cfg) {
  return Boolean(
    cfg &&
    typeof cfg === 'object' &&
    typeof cfg.apiKey === 'string' &&
    cfg.apiKey.trim() &&
    typeof cfg.projectId === 'string' &&
    cfg.projectId.trim()
  );
}

function _encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function _decodeBase64Utf8(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function parseFirebaseConfigInput(rawText) {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return null;

  try {
    const parsed = JSON.parse(text);
    if (_isValidFirebaseConfig(parsed)) return parsed;
  } catch (_) {}

  try {
    if (text.includes('sync=')) {
      const queryPart = text.includes('?') ? text.slice(text.indexOf('?')) : `?${text}`;
      const params = new URLSearchParams(queryPart);
      const syncParam = params.get('sync');
      if (syncParam) {
        const decoded = JSON.parse(_decodeBase64Utf8(syncParam));
        if (_isValidFirebaseConfig(decoded)) return decoded;
      }
    }
  } catch (_) {}

  const keys = [
    'apiKey',
    'authDomain',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
    'measurementId'
  ];
  const extracted = {};
  keys.forEach((k) => {
    const regex = new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`);
    const match = text.match(regex);
    if (match && match[1]) {
      extracted[k] = match[1].trim();
    }
  });

  return _isValidFirebaseConfig(extracted) ? extracted : null;
}

// ============================================================================
// INICIALIZAÇÃO DO FIRESTORE COM CACHE LOCAL PERSISTENTE
// ============================================================================

function _initFirestoreWithCache(app) {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
  } catch (_) {
    try {
      return initializeFirestore(app, {
        localCache: persistentLocalCache()
      });
    } catch (_) {
      return getFirestore(app);
    }
  }
}

// ============================================================================
// STORE UNIFICADA (INDEXEDDB LOCAL + FIREBASE FIRESTORE EM TEMPO REAL)
// ============================================================================

export function createStore({ onStateChange, onPermissionDenied, onToast } = {}) {
  let storageMode = 'local'; // 'local' | 'cloud-canvas' | 'cloud-custom'
  let activeCloudConfig = null;
  let firebaseApp = null;
  let db = null;
  let auth = null;
  let unsubGames = null;
  let unsubPrints = null;
  let isSyncingPrints = false;

  let gamesList = [];
  let screenshotsList = [];

  function emitToast(message, type = 'info') {
    if (message && typeof onToast === 'function') {
      onToast(message, type);
    }
  }

  function getState() {
    return {
      gamesList: [...gamesList],
      screenshotsList: [...screenshotsList],
      storageMode,
      activeCloudConfig,
      isSyncingPrints
    };
  }

  function notifyStateChange() {
    if (typeof onStateChange === 'function') {
      onStateChange(getState());
    }
  }

  function sortGames(list) {
    return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function sortScreenshots(list) {
    return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function cleanupCloudListeners() {
    if (typeof unsubGames === 'function') {
      unsubGames();
      unsubGames = null;
    }
    if (typeof unsubPrints === 'function') {
      unsubPrints();
      unsubPrints = null;
    }
    isSyncingPrints = false;
  }

  function getCloudCollections() {
    if (storageMode === 'cloud-canvas') {
      const appId = typeof window !== 'undefined' && typeof window.__app_id !== 'undefined'
        ? window.__app_id
        : 'default-app-id';
      return {
        gamesCol: collection(db, 'artifacts', appId, 'public', 'data', 'games'),
        printsCol: collection(db, 'artifacts', appId, 'public', 'data', 'screenshots'),
        gameDoc: (id) => doc(db, 'artifacts', appId, 'public', 'data', 'games', id),
        printDoc: (id) => doc(db, 'artifacts', appId, 'public', 'data', 'screenshots', id)
      };
    }
    return {
      gamesCol: collection(db, 'cloud_prints_games'),
      printsCol: collection(db, 'cloud_prints_screenshots'),
      gameDoc: (id) => doc(db, 'cloud_prints_games', id),
      printDoc: (id) => doc(db, 'cloud_prints_screenshots', id)
    };
  }

  function detectConfigSource() {
    // 1º: Parâmetro na URL (?sync=BASE64_JSON)
    try {
      if (typeof window !== 'undefined' && window.location) {
        const params = new URLSearchParams(window.location.search);
        const syncParam = params.get('sync');
        if (syncParam) {
          const decoded = _decodeBase64Utf8(syncParam);
          const parsed = JSON.parse(decoded);
          if (_isValidFirebaseConfig(parsed)) {
            try {
              localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(parsed));
            } catch (_) {}
            const cleanUrl = window.location.pathname + window.location.hash;
            window.history.replaceState({}, typeof document !== 'undefined' ? document.title : '', cleanUrl);
            emitToast('Link Mágico detectado! Conectando na nuvem...', 'success');
            return { type: 'cloud-custom', config: parsed };
          }
        }
      }
    } catch (err) {
      console.warn('Parâmetro ?sync inválido:', err);
    }

    // 2º: USER_FIREBASE_CONFIG preenchido para GitHub Pages
    if (_isValidFirebaseConfig(USER_FIREBASE_CONFIG)) {
      return { type: 'cloud-custom', config: USER_FIREBASE_CONFIG };
    }

    // 3º: Configuração salva no localStorage
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem(LS_CONFIG_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (_isValidFirebaseConfig(parsed)) {
            return { type: 'cloud-custom', config: parsed };
          }
        }
      }
    } catch (_) {}

    // 4º: window.__firebase_config (Ambiente Preview / Canvas)
    try {
      if (typeof window !== 'undefined' && typeof window.__firebase_config !== 'undefined' && window.__firebase_config) {
        const parsed = typeof window.__firebase_config === 'string'
          ? JSON.parse(window.__firebase_config)
          : window.__firebase_config;
        if (_isValidFirebaseConfig(parsed)) {
          return { type: 'cloud-canvas', config: parsed };
        }
      }
    } catch (_) {}

    // 5º: Modo Local (IndexedDB)
    return { type: 'local', config: null };
  }

  async function startLocalMode(reasonToast = null) {
    cleanupCloudListeners();
    storageMode = 'local';
    activeCloudConfig = null;
    isSyncingPrints = false;

    try {
      await _openIndexedDB();
      let rawGames = await _idbGetAll('games');
      const rawPrints = await _idbGetAll('screenshots');

      if (rawGames.length === 0) {
        const zeldaGame = _buildSeedZeldaGame();
        await _idbPut('games', zeldaGame);
        rawGames = [zeldaGame];
      }

      gamesList = sortGames(rawGames.map((g) => _normalizeGameRecord(g)));
      screenshotsList = sortScreenshots(rawPrints.map((s) => _normalizeScreenshotRecord(s)));
      notifyStateChange();

      if (reasonToast) emitToast(reasonToast, 'info');
    } catch (err) {
      console.error('Erro no IndexedDB:', err);
      gamesList = [_buildSeedZeldaGame()];
      screenshotsList = [];
      notifyStateChange();
      if (reasonToast) emitToast(reasonToast, 'info');
    }
  }

  async function startCloudMode(type, config, migrateLocalData = false) {
    cleanupCloudListeners();

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (!settled) {
          settled = true;
          clearTimeout(fallbackTimer);
          resolve(ok);
        }
      };

      const fallbackTimer = setTimeout(async () => {
        if (!settled) {
          console.warn(`Timeout de ${CLOUD_TIMEOUT_MS / 1000}s ao conectar no Firebase. Ativando Modo Local.`);
          await startLocalMode('Nuvem demorou para responder. Iniciado em Modo Local.');
          finish(false);
        }
      }, CLOUD_TIMEOUT_MS);

      (async () => {
        try {
          for (const existingApp of getApps()) {
            await deleteApp(existingApp);
          }

          firebaseApp = initializeApp(config);
          db = _initFirestoreWithCache(firebaseApp);
          auth = getAuth(firebaseApp);

          if (type === 'cloud-canvas') {
            if (typeof window !== 'undefined' && typeof window.__initial_auth_token !== 'undefined' && window.__initial_auth_token) {
              await signInWithCustomToken(auth, window.__initial_auth_token);
            } else {
              await signInAnonymously(auth);
            }
          } else {
            try {
              await signInAnonymously(auth);
            } catch (_) {
              console.info('Auth anônima desativada no projeto Firebase; conectando direto ao Firestore.');
            }
          }

          storageMode = type;
          activeCloudConfig = config;
          const { gamesCol, printsCol, gameDoc, printDoc } = getCloudCollections();

          if (migrateLocalData) {
            try {
              const localGames = await _idbGetAll('games');
              const localPrints = await _idbGetAll('screenshots');

              for (const rawGame of localGames) {
                const g = _normalizeGameRecord(rawGame);
                const { id: docId, ...gamePayload } = g;
                await setDoc(gameDoc(docId), gamePayload, { merge: true });
              }

              for (const rawShot of localPrints) {
                const s = _normalizeScreenshotRecord(rawShot);
                const { id: docId, ...shotPayload } = s;
                await setDoc(printDoc(docId), shotPayload, { merge: true });
              }
            } catch (migErr) {
              console.warn('Aviso ao migrar dados locais para a nuvem:', migErr);
              if (migErr?.code === 'permission-denied' && typeof onPermissionDenied === 'function') {
                onPermissionDenied(migErr);
              }
            }
          }

          let seedChecked = false;
          let printsStarted = false;

          const startPrintsListener = () => {
            if (printsStarted) return;
            printsStarted = true;
            isSyncingPrints = true;
            notifyStateChange();

            unsubPrints = onSnapshot(
              printsCol,
              (snapshot) => {
                const loaded = [];
                snapshot.forEach((docSnap) => {
                  loaded.push(_normalizeScreenshotRecord({ id: docSnap.id, ...docSnap.data() }));
                });
                screenshotsList = sortScreenshots(loaded);
                if (!snapshot.metadata.fromCache || loaded.length > 0) {
                  isSyncingPrints = false;
                }
                notifyStateChange();
              },
              (error) => {
                console.error('Erro no Firestore (screenshots):', error);
                isSyncingPrints = false;
                notifyStateChange();
                if (error?.code === 'permission-denied' && typeof onPermissionDenied === 'function') {
                  onPermissionDenied(error);
                }
              }
            );
          };

          unsubGames = onSnapshot(
            gamesCol,
            async (snapshot) => {
              const loaded = [];
              snapshot.forEach((docSnap) => {
                loaded.push(_normalizeGameRecord({ id: docSnap.id, ...docSnap.data() }));
              });

              if (!seedChecked && !snapshot.metadata.fromCache) {
                seedChecked = true;
                if (loaded.length === 0) {
                  try {
                    const zelda = _buildSeedZeldaGame();
                    const { id: docId, ...zeldaPayload } = zelda;
                    await setDoc(gameDoc(docId), zeldaPayload);
                  } catch (seedErr) {
                    console.error('Erro ao criar jogo inicial na nuvem:', seedErr);
                    if (seedErr?.code === 'permission-denied' && typeof onPermissionDenied === 'function') {
                      onPermissionDenied(seedErr);
                    }
                  }
                }
              }

              if (snapshot.metadata.fromCache && loaded.length === 0 && !seedChecked) {
                return;
              }

              gamesList = sortGames(loaded);
              notifyStateChange();
              finish(true);
              startPrintsListener();
            },
            async (error) => {
              console.error('Erro no Firestore (games):', error);
              if (error?.code === 'permission-denied' && typeof onPermissionDenied === 'function') {
                onPermissionDenied(error);
              }
              await startLocalMode('Erro de permissão ou rede na nuvem. Modo Local ativado.');
              finish(false);
            }
          );
        } catch (err) {
          console.error('Falha ao iniciar conexão com a nuvem:', err);
          if (err?.code === 'permission-denied' && typeof onPermissionDenied === 'function') {
            onPermissionDenied(err);
          }
          await startLocalMode('Não foi possível conectar na nuvem. Modo Local ativado.');
          finish(false);
        }
      })();
    });
  }

  async function bootstrap() {
    const detected = detectConfigSource();
    if (detected.type === 'local') {
      await startLocalMode();
    } else {
      await startCloudMode(detected.type, detected.config, false);
    }
    return getState();
  }

  async function connectCloud(config, migrateLocalData = true) {
    const resolvedConfig = typeof config === 'string'
      ? parseFirebaseConfigInput(config)
      : config;

    if (!_isValidFirebaseConfig(resolvedConfig)) {
      throw new Error('Configuração inválida! Informe um firebaseConfig com apiKey e projectId.');
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(resolvedConfig));
      }
    } catch (_) {}

    const connected = await startCloudMode('cloud-custom', resolvedConfig, migrateLocalData);
    if (!connected) {
      throw new Error('Falha ao sincronizar com o Firestore. Verifique suas credenciais e regras.');
    }
    return getState();
  }

  async function disconnectCloud() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(LS_CONFIG_KEY);
      }
    } catch (_) {}
    await startLocalMode('Desconectado da nuvem. Voltando ao Modo Local.');
  }

  function getMagicLink() {
    if (!activeCloudConfig) return '';
    const encoded = _encodeBase64Utf8(JSON.stringify(activeCloudConfig));
    const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' && window.location ? window.location.pathname : '/';
    return `${origin}${pathname}?sync=${encodeURIComponent(encoded)}`;
  }

  function getGithubPagesSnippet() {
    if (!activeCloudConfig) return '';
    return `const USER_FIREBASE_CONFIG = ${JSON.stringify(activeCloudConfig, null, 2)};`;
  }

  async function saveGame(existingId, data = {}) {
    const now = Date.now();
    let existing = existingId ? gamesList.find((g) => g.id === existingId) : null;
    if (!existing && existingId && storageMode === 'local') {
      try {
        existing = await _idbGet('games', existingId);
      } catch (_) {}
    }

    const cleanPatch = {};
    if (data && typeof data === 'object') {
      Object.keys(data).forEach((key) => {
        if (data[key] !== undefined) {
          cleanPatch[key] = data[key];
        }
      });
    }

    const mergedRaw = {
      ...(existing || {}),
      ...cleanPatch,
      id: existingId || cleanPatch.id || _generateRecordId('game'),
      coverUrl:
        (typeof cleanPatch.coverUrl === 'string' && cleanPatch.coverUrl.trim()
          ? cleanPatch.coverUrl
          : existing?.coverUrl) ||
        cleanPatch.coverUrl ||
        '',
      hoursPlayed:
        cleanPatch.hoursPlayed !== undefined
          ? normalizeHours(cleanPatch.hoursPlayed)
          : normalizeHours(existing?.hoursPlayed ?? 0),
      status:
        cleanPatch.status !== undefined
          ? _normalizeStatus(cleanPatch.status)
          : _normalizeStatus(existing?.status),
      rating:
        cleanPatch.rating !== undefined
          ? _normalizeRating(cleanPatch.rating, existing?.rating ?? 0)
          : _normalizeRating(existing?.rating, existingId === _SEED_ZELDA_ID ? 5 : 0),
      favorite:
        cleanPatch.favorite !== undefined
          ? Boolean(cleanPatch.favorite)
          : Boolean(existing?.favorite),
      notes:
        cleanPatch.notes !== undefined
          ? String(cleanPatch.notes)
          : (existing?.notes || ''),
      createdAt: Number(existing?.createdAt || cleanPatch.createdAt) || now,
      updatedAt: now
    };

    const normalized = _normalizeGameRecord(mergedRaw);

    if (storageMode === 'local') {
      await _idbPut('games', normalized);
      const idx = gamesList.findIndex((g) => g.id === normalized.id);
      if (idx >= 0) {
        gamesList[idx] = normalized;
      } else {
        gamesList.unshift(normalized);
      }
      gamesList = sortGames(gamesList);
      notifyStateChange();
      return normalized.id;
    }

    const { gamesCol, gameDoc } = getCloudCollections();
    const { id: recordId, ...firestorePayload } = normalized;

    if (existingId) {
      const idx = gamesList.findIndex((g) => g.id === existingId);
      if (idx >= 0) {
        gamesList[idx] = normalized;
        notifyStateChange();
      }
      await setDoc(gameDoc(existingId), firestorePayload, { merge: true });
      return existingId;
    }

    const ref = await addDoc(gamesCol, firestorePayload);
    return ref.id;
  }

  async function updateGameHours(gameId, newHours) {
    if (!gameId) return 0;
    const normalizedHours = normalizeHours(newHours);
    const now = Date.now();

    const idx = gamesList.findIndex((g) => g.id === gameId);

    if (storageMode === 'local') {
      const existing = idx >= 0 ? gamesList[idx] : await _idbGet('games', gameId);
      if (!existing) return normalizedHours;
      const updated = _normalizeGameRecord({
        ...existing,
        id: gameId,
        hoursPlayed: normalizedHours,
        updatedAt: now
      });
      if (idx >= 0) {
        gamesList[idx] = updated;
      } else {
        gamesList.unshift(updated);
      }
      await _idbPut('games', updated);
      notifyStateChange();
      return normalizedHours;
    }

    if (idx >= 0) {
      gamesList[idx] = {
        ...gamesList[idx],
        hoursPlayed: normalizedHours,
        updatedAt: now
      };
      notifyStateChange();
    }

    const { gameDoc } = getCloudCollections();
    await setDoc(
      gameDoc(gameId),
      { hoursPlayed: normalizedHours, updatedAt: now },
      { merge: true }
    );
    return normalizedHours;
  }

  async function toggleGameFavorite(gameId) {
    if (!gameId) return false;
    const now = Date.now();
    const idx = gamesList.findIndex((g) => g.id === gameId);
    const existing = idx >= 0
      ? gamesList[idx]
      : (storageMode === 'local' ? await _idbGet('games', gameId) : null);

    const nextFavorite = !Boolean(existing?.favorite);

    if (storageMode === 'local') {
      if (existing) {
        const updated = _normalizeGameRecord({
          ...existing,
          id: gameId,
          favorite: nextFavorite,
          updatedAt: now
        });
        if (idx >= 0) {
          gamesList[idx] = updated;
        } else {
          gamesList.unshift(updated);
        }
        await _idbPut('games', updated);
        notifyStateChange();
      }
      return nextFavorite;
    }

    if (idx >= 0) {
      gamesList[idx] = {
        ...gamesList[idx],
        favorite: nextFavorite,
        updatedAt: now
      };
      notifyStateChange();
    }

    const { gameDoc } = getCloudCollections();
    await setDoc(
      gameDoc(gameId),
      { favorite: nextFavorite, updatedAt: now },
      { merge: true }
    );
    return nextFavorite;
  }

  async function deleteGame(gameId) {
    if (!gameId) return;
    const relatedPrints = screenshotsList.filter((s) => s.gameId === gameId);

    if (storageMode === 'local') {
      for (const shot of relatedPrints) {
        await _idbDelete('screenshots', shot.id);
      }
      await _idbDelete('games', gameId);
      screenshotsList = screenshotsList.filter((s) => s.gameId !== gameId);
      gamesList = gamesList.filter((g) => g.id !== gameId);
      notifyStateChange();
      return;
    }

    const { gameDoc, printDoc } = getCloudCollections();
    screenshotsList = screenshotsList.filter((s) => s.gameId !== gameId);
    gamesList = gamesList.filter((g) => g.id !== gameId);
    notifyStateChange();

    for (const shot of relatedPrints) {
      await deleteDoc(printDoc(shot.id));
    }
    await deleteDoc(gameDoc(gameId));
  }

  async function addScreenshot(data = {}) {
    const now = Date.now();
    const normalized = _normalizeScreenshotRecord({
      ...data,
      id: data?.id || _generateRecordId('print'),
      createdAt: Number(data?.createdAt) || now,
      updatedAt: Number(data?.updatedAt) || now
    });

    if (storageMode === 'local') {
      await _idbPut('screenshots', normalized);
      const idx = screenshotsList.findIndex((s) => s.id === normalized.id);
      if (idx >= 0) {
        screenshotsList[idx] = normalized;
      } else {
        screenshotsList.unshift(normalized);
      }
      screenshotsList = sortScreenshots(screenshotsList);
      notifyStateChange();
      return normalized.id;
    }

    const { printsCol, printDoc } = getCloudCollections();
    const { id: customId, ...firestorePayload } = normalized;

    if (data?.id) {
      await setDoc(printDoc(customId), firestorePayload, { merge: true });
      return customId;
    }

    const ref = await addDoc(printsCol, firestorePayload);
    return ref.id;
  }

  async function updateScreenshot(shotId, partialData = {}) {
    if (!shotId || !partialData || typeof partialData !== 'object') return;
    const now = Date.now();
    const idx = screenshotsList.findIndex((s) => s.id === shotId);
    const existing = idx >= 0
      ? screenshotsList[idx]
      : (storageMode === 'local' ? await _idbGet('screenshots', shotId) : null);

    const updates = { updatedAt: now };
    if (Object.prototype.hasOwnProperty.call(partialData, 'caption') && partialData.caption !== undefined) {
      updates.caption = String(partialData.caption);
    }
    if (Object.prototype.hasOwnProperty.call(partialData, 'tag') && partialData.tag !== undefined) {
      const cleanTag = String(partialData.tag).trim().toUpperCase();
      updates.tag = cleanTag || 'GAMEPLAY';
    }
    if (Object.prototype.hasOwnProperty.call(partialData, 'favorite') && partialData.favorite !== undefined) {
      updates.favorite = Boolean(partialData.favorite);
    }
    if (Object.prototype.hasOwnProperty.call(partialData, 'hoursAtCapture')) {
      updates.hoursAtCapture = _normalizeHoursAtCapture(partialData.hoursAtCapture);
    }
    if (Object.prototype.hasOwnProperty.call(partialData, 'device') && partialData.device !== undefined) {
      updates.device = String(partialData.device).trim().toUpperCase() || 'DESKTOP';
    }
    if (Object.prototype.hasOwnProperty.call(partialData, 'imageUrl') && typeof partialData.imageUrl === 'string' && partialData.imageUrl.trim()) {
      updates.imageUrl = partialData.imageUrl;
    }

    if (storageMode === 'local') {
      if (!existing) return;
      const updated = _normalizeScreenshotRecord({
        ...existing,
        ...updates,
        id: shotId
      });
      if (idx >= 0) {
        screenshotsList[idx] = updated;
      } else {
        screenshotsList.unshift(updated);
      }
      await _idbPut('screenshots', updated);
      notifyStateChange();
      return;
    }

    if (idx >= 0) {
      screenshotsList[idx] = _normalizeScreenshotRecord({
        ...screenshotsList[idx],
        ...updates,
        id: shotId
      });
      notifyStateChange();
    }

    const { printDoc } = getCloudCollections();
    await setDoc(printDoc(shotId), updates, { merge: true });
  }

  async function bulkUpdateScreenshots(entries = []) {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    const now = Date.now();
    const byId = new Map();
    screenshotsList.forEach((s, idx) => byId.set(s.id, { shot: s, idx }));

    const prepared = [];
    for (const entry of entries) {
      const shotId = typeof entry?.id === 'string' ? entry.id.trim() : '';
      const partialData = entry?.patch;
      if (!shotId || !partialData || typeof partialData !== 'object') continue;

      const updates = { updatedAt: now };
      let hasField = false;
      if (Object.prototype.hasOwnProperty.call(partialData, 'caption') && partialData.caption !== undefined) {
        updates.caption = String(partialData.caption);
        hasField = true;
      }
      if (Object.prototype.hasOwnProperty.call(partialData, 'tag') && partialData.tag !== undefined) {
        const cleanTag = String(partialData.tag).trim().toUpperCase();
        updates.tag = cleanTag || 'GAMEPLAY';
        hasField = true;
      }
      if (Object.prototype.hasOwnProperty.call(partialData, 'favorite') && partialData.favorite !== undefined) {
        updates.favorite = Boolean(partialData.favorite);
        hasField = true;
      }
      if (hasField) {
        prepared.push({ shotId, updates });
      }
    }

    if (prepared.length === 0) return 0;

    if (storageMode === 'local') {
      const idb = await _openIndexedDB();
      await new Promise((resolve, reject) => {
        const tx = idb.transaction('screenshots', 'readwrite');
        const storeObj = tx.objectStore('screenshots');
        prepared.forEach(({ shotId, updates }) => {
          const hit = byId.get(shotId);
          if (!hit) return;
          const updated = _normalizeScreenshotRecord({
            ...hit.shot,
            ...updates,
            id: shotId
          });
          screenshotsList[hit.idx] = updated;
          storeObj.put(updated);
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      notifyStateChange();
      return prepared.length;
    }

    prepared.forEach(({ shotId, updates }) => {
      const hit = byId.get(shotId);
      if (hit) {
        screenshotsList[hit.idx] = _normalizeScreenshotRecord({
          ...hit.shot,
          ...updates,
          id: shotId
        });
      }
    });
    notifyStateChange();

    const { printDoc } = getCloudCollections();
    const CHUNK_SIZE = 400;
    for (let i = 0; i < prepared.length; i += CHUNK_SIZE) {
      const slice = prepared.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      slice.forEach(({ shotId, updates }) => {
        batch.set(printDoc(shotId), updates, { merge: true });
      });
      await batch.commit();
    }
    return prepared.length;
  }

  async function saveGameWhiteboard(gameId, whiteboardData, { silent = false } = {}) {
    if (!gameId) return null;
    const now = Number(whiteboardData?.updatedAt) || Date.now();
    const normalizedWb = normalizeWhiteboardRecord({
      ...(whiteboardData || {}),
      updatedAt: now
    });

    const idx = gamesList.findIndex((g) => g.id === gameId);

    if (storageMode === 'local') {
      const existing = idx >= 0 ? gamesList[idx] : await _idbGet('games', gameId);
      if (!existing) return normalizedWb;
      const updated = _normalizeGameRecord({
        ...existing,
        id: gameId,
        whiteboard: normalizedWb
      });
      if (idx >= 0) {
        gamesList[idx] = updated;
      } else {
        gamesList.unshift(updated);
      }
      await _idbPut('games', updated);
      if (!silent) notifyStateChange();
      return normalizedWb;
    }

    if (idx >= 0) {
      gamesList[idx] = {
        ...gamesList[idx],
        whiteboard: normalizedWb
      };
      if (!silent) notifyStateChange();
    }

    const { gameDoc } = getCloudCollections();
    await setDoc(
      gameDoc(gameId),
      { whiteboard: normalizedWb },
      { merge: true }
    );
    return normalizedWb;
  }

  async function deleteScreenshot(shotId) {
    if (!shotId) return;
    const targetShot = screenshotsList.find((s) => s.id === shotId);
    const parentGameId = targetShot?.gameId || null;

    if (storageMode === 'local') {
      await _idbDelete('screenshots', shotId);
      screenshotsList = screenshotsList.filter((s) => s.id !== shotId);
    } else {
      const { printDoc } = getCloudCollections();
      screenshotsList = screenshotsList.filter((s) => s.id !== shotId);
      await deleteDoc(printDoc(shotId));
    }

    if (parentGameId) {
      const parentGame = gamesList.find((g) => g.id === parentGameId);
      const wb = parentGame?.whiteboard;
      if (wb && Array.isArray(wb.nodes) && wb.nodes.some((n) => n.type === 'print' && n.screenshotId === shotId)) {
        const remainingNodes = wb.nodes.filter((n) => !(n.type === 'print' && n.screenshotId === shotId));
        await saveGameWhiteboard(parentGameId, {
          ...wb,
          nodes: remainingNodes
        }, { silent: true });
      }
    }

    notifyStateChange();
  }

  function exportBackupData() {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `cloud-prints-backup-${dateStamp}.json`;
    const payload = {
      app: 'CLOUD_PRINTS',
      version: 3,
      exportedAt: new Date().toISOString(),
      games: gamesList.map((g) => _normalizeGameRecord(g)),
      screenshots: screenshotsList.map((s) => _normalizeScreenshotRecord(s))
    };
    return {
      filename,
      jsonString: JSON.stringify(payload, null, 2)
    };
  }

  async function importBackupJson(rawJsonText) {
    const data = typeof rawJsonText === 'string' ? JSON.parse(rawJsonText) : rawJsonText;
    if (!data || typeof data !== 'object' || !Array.isArray(data.games) || !Array.isArray(data.screenshots)) {
      throw new Error('Formato de backup inválido: listas de jogos e prints não encontradas.');
    }

    if (storageMode === 'local') {
      for (const rawGame of data.games) {
        const id = typeof rawGame?.id === 'string' && rawGame.id.trim()
          ? rawGame.id.trim()
          : _generateRecordId('game');
        const existing = await _idbGet('games', id);
        const normalized = _normalizeGameRecord({
          ...(existing || {}),
          ...rawGame,
          id
        });
        await _idbPut('games', normalized);
      }

      for (const rawShot of data.screenshots) {
        const id = typeof rawShot?.id === 'string' && rawShot.id.trim()
          ? rawShot.id.trim()
          : _generateRecordId('print');
        const existing = await _idbGet('screenshots', id);
        const normalized = _normalizeScreenshotRecord({
          ...(existing || {}),
          ...rawShot,
          id
        });
        await _idbPut('screenshots', normalized);
      }

      const allGames = await _idbGetAll('games');
      const allShots = await _idbGetAll('screenshots');
      gamesList = sortGames(allGames.map((g) => _normalizeGameRecord(g)));
      screenshotsList = sortScreenshots(allShots.map((s) => _normalizeScreenshotRecord(s)));
      notifyStateChange();
    } else {
      const { gameDoc, printDoc } = getCloudCollections();

      for (const rawGame of data.games) {
        const id = typeof rawGame?.id === 'string' && rawGame.id.trim()
          ? rawGame.id.trim()
          : _generateRecordId('game');
        const existing = gamesList.find((g) => g.id === id);
        const normalized = _normalizeGameRecord({
          ...(existing || {}),
          ...rawGame,
          id
        });
        const { id: docId, ...firestorePayload } = normalized;
        await setDoc(gameDoc(docId), firestorePayload, { merge: true });
      }

      for (const rawShot of data.screenshots) {
        const id = typeof rawShot?.id === 'string' && rawShot.id.trim()
          ? rawShot.id.trim()
          : _generateRecordId('print');
        const existing = screenshotsList.find((s) => s.id === id);
        const normalized = _normalizeScreenshotRecord({
          ...(existing || {}),
          ...rawShot,
          id
        });
        const { id: docId, ...firestorePayload } = normalized;
        await setDoc(printDoc(docId), firestorePayload, { merge: true });
      }
    }

    return {
      gamesCount: data.games.length,
      screenshotsCount: data.screenshots.length
    };
  }

  return {
    bootstrap,
    getState,
    connectCloud,
    disconnectCloud,
    getMagicLink,
    getGithubPagesSnippet,
    saveGame,
    saveGameWhiteboard,
    updateGameHours,
    toggleGameFavorite,
    deleteGame,
    addScreenshot,
    updateScreenshot,
    bulkUpdateScreenshots,
    deleteScreenshot,
    exportBackupData,
    importBackupJson
  };
}
