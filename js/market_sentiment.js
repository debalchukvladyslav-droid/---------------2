import { resourcePolicy } from './resource_policy.js';
import { fetchWithSession } from './authenticated_fetch.js';
import { applyStoredGaugeFace } from './market_aggressiveness.js';

const sentimentInterval = () => resourcePolicy().market * 60_000;
const CACHE_KEY = 'pj:market-sentiment:fear-greed:v1';
const PROXY_FALLBACK = 'https://traderjournal-six.vercel.app/api/fear-greed';
const CNN_FEAR_GREED_PAGE = 'https://www.cnn.com/markets/fear-and-greed';

let memoryCache = { ts: 0, payload: null };
let pendingRequest = null;

function loadPersistentCache() {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const payload = JSON.parse(raw);
        if (!payload || typeof payload !== 'object') return null;
        if (Date.now() - Number(payload.cachedAt || 0) > sentimentInterval()) return null;
        return payload.data ? { ...payload.data, cachedAt: payload.cachedAt } : null;
    } catch {
        return null;
    }
}

function savePersistentCache(payload) {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
            cachedAt: Date.now(),
            data: payload,
        }));
    } catch (error) {
        console.warn('[MarketSentiment] local cache skipped:', error);
    }
}

async function fetchMarketSentiment(force = false) {
    if (!force && memoryCache.payload && Date.now() - memoryCache.ts < sentimentInterval()) {
        return memoryCache.payload;
    }

    if (!force) {
        const cached = loadPersistentCache();
        if (cached) {
            memoryCache = { ts: cached.cachedAt, payload: cached };
            return cached;
        }
    }

    let response = await fetchWithSession('/api/fear-greed');
    if (response.status === 404 && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') {
        response = await fetchWithSession(PROXY_FALLBACK);
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.message || `Fear & Greed API error ${response.status}`);

    memoryCache = { ts: Date.now(), payload: data };
    savePersistentCache(data);
    return data;
}

function getTone(score, rating) {
    const n = Number(score);
    if (String(rating || '').includes('extreme_fear') || n <= 25) return 'extreme-fear';
    if (String(rating || '') === 'fear' || n < 45) return 'fear';
    if (String(rating || '').includes('extreme_greed') || n >= 75) return 'extreme-greed';
    if (String(rating || '') === 'greed' || n > 55) return 'greed';
    return 'neutral';
}

function formatTimestamp(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('uk-UA', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function formatDelta(current, previous) {
    const now = Number(current);
    const prev = Number(previous);
    if (!Number.isFinite(now) || !Number.isFinite(prev)) return '';
    const delta = Math.round((now - prev) * 10) / 10;
    if (Math.abs(delta) < 0.1) return 'без змін за тиждень';
    return `${delta > 0 ? '+' : ''}${delta.toFixed(1)} за тиждень`;
}

const FACE_TONES = ['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed'];

function shellClass(stateClass = '') {
    const root = document.getElementById('market-sentiment-card');
    if (!root) return;
    applyStoredGaugeFace();
    const keep = ['is-flipped', 'is-details-open'].filter((name) => root.classList.contains(name));
    root.className = ['stat-card-pro', 'market-sentiment-card', 'market-gauge-shell', stateClass, ...keep].filter(Boolean).join(' ');
}

function renderLoading() {
    const root = document.getElementById('market-sentiment-card');
    if (!root) return;
    shellClass('is-loading');
    setText('market-sentiment-score', '—');
    setText('market-sentiment-label', '');
    setText('market-sentiment-delta', '');
    setText('market-sentiment-updated', '');
    setNeedle(0);
}

function renderError(message) {
    const root = document.getElementById('market-sentiment-card');
    if (!root) return;
    shellClass('is-muted');
    setText('market-sentiment-score', '—');
    setText('market-sentiment-label', 'Немає даних');
    setText('market-sentiment-delta', '');
    setText('market-sentiment-updated', message || 'Спробуйте пізніше');
    setNeedle(0);
}

function renderSentiment(payload) {
    const root = document.getElementById('market-sentiment-card');
    if (!root) return;

    const score = Math.round(Number(payload?.score));
    if (payload?.degraded || !Number.isFinite(score)) {
        renderError(payload?.reason || 'Дані тимчасово недоступні');
        return;
    }

    const tone = getTone(score, payload.rating);
    shellClass('');
    const face = document.getElementById('market-sentiment-face');
    if (face) {
        FACE_TONES.forEach((name) => face.classList.remove(`market-gauge-face--${name}`));
        face.classList.add(`market-gauge-face--${tone}`);
    }

    setText('market-sentiment-score', String(score));
    setText('market-sentiment-label', translateRating(payload.rating));
    setText('market-sentiment-delta', formatDelta(score, payload.previous?.week) || 'індекс CNN');
    setText('market-sentiment-updated', formatTimestamp(payload.timestamp));
    setNeedle(score);
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value || '';
}

function setNeedle(score) {
    const value = Math.max(0, Math.min(100, Number(score) || 0));
    const face = document.getElementById('market-sentiment-face') || document.getElementById('market-sentiment-card');
    if (face) face.style.setProperty('--market-score', String(value));

    const indicator = document.getElementById('market-sentiment-indicator');
    if (!indicator) return;
    const angle = Math.PI * (1 - value / 100);
    const cx = 120 + 92 * Math.cos(angle);
    const cy = 110 - 92 * Math.sin(angle);
    indicator.setAttribute('cx', cx.toFixed(1));
    indicator.setAttribute('cy', cy.toFixed(1));
}

function translateRating(rating) {
    return {
        extreme_fear: 'Сильний страх',
        fear: 'Страх',
        neutral: 'Нейтрально',
        greed: 'Жадібність',
        extreme_greed: 'Сильна жадібність',
    }[String(rating || '').trim().toLowerCase()] || 'Нейтрально';
}

export async function renderMarketSentiment(options = {}) {
    const root = document.getElementById('market-sentiment-card');
    if (!root) return;

    const force = !!options.force;
    if (!pendingRequest || force) {
        renderLoading();
        pendingRequest = fetchMarketSentiment(force);
    }
    const request = pendingRequest;

    try {
        renderSentiment(await request);
    } catch (error) {
        renderError(error?.message || 'Data temporarily unavailable');
    } finally {
        if (pendingRequest === request) pendingRequest = null;
    }
}

export function refreshMarketSentiment() {
    pendingRequest = null;
    memoryCache = { ts: 0, payload: null };
    return renderMarketSentiment({ force: true });
}

export function openMarketSentimentSource() {
    window.open(CNN_FEAR_GREED_PAGE, '_blank', 'noopener,noreferrer');
}
