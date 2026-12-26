// === js/gallery.js ===
import { resourcePolicy } from './resource_policy.js';
import { state, SCREEN_CATS } from './state.js';
import { saveJournalData, markJournalDayDirty, saveSettings, flushPendingDataSync, syncDataNow } from './storage.js';
import { showToast } from './utils.js';
import { getDefaultDayEntry } from './data_utils.js';
import { deleteFromSupabaseStorage, ensureSupabaseStorageUser, getSupabaseStorageUrl, uploadToSupabaseStorage } from './supabase_storage.js';
import { buildScreenshotPath } from './storage_paths.js';
import { hideGlobalLoader, showGlobalLoader } from './loading.js';
import { INVALID_IMAGE_FORMAT_MESSAGE, isJpegOrPng } from './image_file_validation.js';
import { loadScreenshotRegistry, mergeScreenshotRegistry } from './screenshot_registry.js';
import { removeScreenshotFromAppData, screenshotStillListed } from './screenshot_registry_core.js';
import { supabase } from './supabase.js';

let zoomSources = [];
let zoomIndex = -1;
let zoomGeneration = 0;
let assignedRenderId = 0;
let assignedObserver = null;
const missingStorageUrls = new Map();
const storageUrlRequests = new Map();
const MISSING_STORAGE_URL_TTL_MS = 24 * 60 * 60 * 1000;
const MISSING_STORAGE_CACHE_PREFIX = 'sc-missing:';
let unassignedRenderId = 0;
let unassignedLoadMoreBusy = false;

function isManagedStoragePath(value = '') {
    const path = String(value || '').replace(/^\/+/, '');
    return path.startsWith('screenshots/') || path.startsWith('backgrounds/') || path.startsWith('avatars/');
}

function isSupabaseObjectUrl(value = '') {
    try {
        const url = new URL(String(value || ''));
        return url.hostname.includes('.supabase.co')
            && /^(?:\/storage\/v1)?\/object\//.test(url.pathname);
    } catch (_) {
        return false;
    }
}

function isBrokenSupabaseObjectUrl(value = '') {
    try {
        const url = new URL(String(value || ''));
        return url.hostname.includes('.supabase.co') && url.pathname.startsWith('/object/');
    } catch (_) {
        return false;
    }
}

export function openZoom(src) {
    zoomGeneration++;
    if (!src) {
        showToast('Скріншот ще не доступний у storage. Запустіть синхронізацію Drive або спробуйте ще раз.');
        return;
    }
    if (!zoomSources.includes(src)) {
        zoomSources = [src];
    }
    zoomIndex = Math.max(0, zoomSources.indexOf(src));
    state.currentZoomedSrc = src;
    const preview = document.getElementById('image-preview');
    preview.querySelector('img').src = src;
    preview.style.display = 'flex';
    syncZoomControls();
}

export function closeZoom(e) {
    if (e.target.id === 'image-preview') {
        closeZoomPreview();
    }
}

function closeZoomPreview() {
    zoomGeneration++;
    zoomSources = [];
    const preview = document.getElementById('image-preview');
    if (preview) preview.style.display = 'none';
}

export function openOriginal(e) {
    if(e) e.stopPropagation();
    closeZoomPreview();
    window.open(state.currentZoomedSrc, '_blank');
}

function syncZoomControls() {
    const preview = document.getElementById('image-preview');
    if (!preview) return;
    const hasMany = zoomSources.length > 1;
    preview.classList.toggle('has-zoom-nav', hasMany);
    preview.querySelectorAll('.zoom-nav-btn').forEach(btn => {
        btn.classList.toggle('initially-hidden', !hasMany);
    });
}

export function openZoomGallery(src, sources = []) {
    zoomSources = sources.length ? sources : [src];
    openZoom(src);
}

export async function zoomStep(direction) {
    if (!zoomSources.length) return;
    zoomIndex = (zoomIndex + direction + zoomSources.length) % zoomSources.length;
    const generation = ++zoomGeneration;
    const source = zoomSources[zoomIndex];
    const src = typeof source === 'function' ? await source() : source;
    if (generation !== zoomGeneration) return;
    if (!src) { showToast('Скріншот недоступний'); return; }
    zoomSources[zoomIndex] = src;
    state.currentZoomedSrc = src;
    const img = document.querySelector('#image-preview img');
    if (img) img.src = src;
    syncZoomControls();
}

document.addEventListener('keydown', (event) => {
    const preview = document.getElementById('image-preview');
    if (!preview || getComputedStyle(preview).display === 'none') return;
    if (event.key === 'ArrowLeft') {
        event.preventDefault();
        zoomStep(-1);
    } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        zoomStep(1);
    } else if (event.key === 'Escape') {
        event.preventDefault();
        closeZoomPreview();
    }
});

export function getImgUrl(path) { 
    return decodeURIComponent(path); 
}

// Кеш свіжих URL з інвалідацією (Firebase URL живуть ~1 год)
const _memUrlCache = {};
const URL_CACHE_TTL = 50 * 60 * 1000; // 50 хвилин

function _getCachedUrl(path) {
    if (_memUrlCache[path] && Date.now() - _memUrlCache[path].ts < URL_CACHE_TTL) {
        const cachedUrl = _memUrlCache[path].url || '';
        if (isManagedStoragePath(path) && (!/^https?:\/\//i.test(cachedUrl) || isBrokenSupabaseObjectUrl(cachedUrl))) {
            delete _memUrlCache[path];
        } else {
            return cachedUrl;
        }
    }
    try {
        const raw = localStorage.getItem('sc:' + path);
        if (raw) {
            const e = JSON.parse(raw);
            if (isManagedStoragePath(path) && (!/^https?:\/\//i.test(e.url || '') || isBrokenSupabaseObjectUrl(e.url || ''))) {
                localStorage.removeItem('sc:' + path);
                return null;
            }
            if (Date.now() - e.ts < URL_CACHE_TTL) { _memUrlCache[path] = e; return e.url; }
            localStorage.removeItem('sc:' + path);
        }
    } catch (_) {}
    return null;
}

function _setCachedUrl(path, url) {
    const e = { url, ts: Date.now() };
    _memUrlCache[path] = e;
    try { localStorage.setItem('sc:' + path, JSON.stringify(e)); } catch (_) {}
}

function _getMissingStorageAt(path) {
    const memoryValue = missingStorageUrls.get(path) || 0;
    if (memoryValue) return memoryValue;
    try {
        const stored = Number(localStorage.getItem(MISSING_STORAGE_CACHE_PREFIX + path)) || 0;
        if (stored) missingStorageUrls.set(path, stored);
        return stored;
    } catch (_) {
        return 0;
    }
}

function _setMissingStorage(path) {
    const timestamp = Date.now();
    missingStorageUrls.set(path, timestamp);
    try { localStorage.setItem(MISSING_STORAGE_CACHE_PREFIX + path, String(timestamp)); } catch (_) {}
}

function _clearMissingStorage(path) {
    missingStorageUrls.delete(path);
    try { localStorage.removeItem(MISSING_STORAGE_CACHE_PREFIX + path); } catch (_) {}
}

async function zoomOriginal(path, files = [path]) {
    const version = ++zoomGeneration;
    const owner = state.myUserId;
    const profile = state.CURRENT_VIEWED_USER;
    const src = await getStorageUrl(path);
    if (version !== zoomGeneration || owner !== state.myUserId || profile !== state.CURRENT_VIEWED_USER) return;
    openZoomGallery(src, files.map(file => file === path ? src : () => getStorageUrl(file)));
}

export async function getStorageUrl(pathOrUrl, preview = false) {
    if (!pathOrUrl) return '';
    let storagePath = pathOrUrl;
    if (pathOrUrl.startsWith('http') && !pathOrUrl.includes('firebasestorage')) {
        try {
            const url = new URL(pathOrUrl);
            const path = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
            if (isSupabaseObjectUrl(pathOrUrl)) storagePath = pathOrUrl;
            else if (isManagedStoragePath(path)) storagePath = path;
            else return pathOrUrl;
        } catch (_) {
            return pathOrUrl;
        }
    }
    if (pathOrUrl.includes('firebasestorage.googleapis.com')) {
        const match = pathOrUrl.match(/\/o\/([^?]+)/);
        if (match) storagePath = decodeURIComponent(match[1]);
    }
    const meta = state.appData?.screenMeta?.[storagePath];
    if (meta?.remoteOnly || (meta?.source === 'drive' && meta?.driveId) || /\/drive\/[A-Za-z0-9_-]+\//.test(storagePath)) {
        // Drive URLs are private blob URLs keyed by source revision. The legacy
        // signed-URL cache must not keep serving an earlier Supabase copy.
        return getSupabaseStorageUrl(storagePath, undefined, preview).catch(() => '');
    }
    const cached = _getCachedUrl(storagePath);
    if (cached) return cached;
    if (navigator.onLine === false) return '';
    const missingAt = _getMissingStorageAt(storagePath);
    if (Date.now() - missingAt < MISSING_STORAGE_URL_TTL_MS) return '';
    if (storageUrlRequests.has(storagePath)) return storageUrlRequests.get(storagePath);

    const request = (async () => {
        try {
            // Drive references were handled above. Retrying the same legacy
            // buckets immediately cannot restore a missing object.
            const url = await getSupabaseStorageUrl(storagePath);
            if (!url) {
                _setMissingStorage(storagePath);
                return '';
            }
            _clearMissingStorage(storagePath);
            _setCachedUrl(storagePath, url);
            return url;
        } catch(e) {
            console.warn('Storage URL error:', e.message);
            return isManagedStoragePath(storagePath) ? '' : pathOrUrl;
        } finally {
            storageUrlRequests.delete(storagePath);
        }
    })();
    storageUrlRequests.set(storagePath, request);
    return request;
}

function applyScreensDistributionCollapsed(collapsed) {
    const panel = document.getElementById('screens-distribution-panel');
    const body = document.getElementById('screens-distribution-body');
    const btn = document.getElementById('screens-distribution-toggle');
    if (!panel || !body) return;

    panel.classList.toggle('screens-distribution-collapsed', collapsed);
    body.classList.toggle('initially-hidden', collapsed);
    if (btn) {
        btn.textContent = collapsed ? '⌄' : '⌃';
        btn.setAttribute('aria-expanded', String(!collapsed));
        btn.setAttribute('aria-label', collapsed ? 'Розгорнути розподіл скріншотів' : 'Згорнути розподіл скріншотів');
        btn.title = collapsed ? 'Розгорнути розподіл' : 'Згорнути розподіл';
    }
}

window.toggleScreensDistribution = function(forceCollapsed = null) {
    const body = document.getElementById('screens-distribution-body');
    const collapsed = forceCollapsed === null ? !body?.classList.contains('initially-hidden') : !!forceCollapsed;
    applyScreensDistributionCollapsed(collapsed);
    localStorage.setItem('screens_distribution_collapsed', collapsed ? '1' : '0');
};

window.restoreScreensDistributionState = function() {
    applyScreensDistributionCollapsed(localStorage.getItem('screens_distribution_collapsed') === '1');
};

// Гарантує, що в об'єкті дня є правильна структура
function normalizeTicker(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z]/g, '');
}

function screenshotsForDate(dateStr) {
    const screens = state.appData?.journal?.[dateStr]?.screenshots || {};
    return SCREEN_CATS.flatMap(cat => (screens[cat.id] || []).map(path => ({ path, category: cat.id })));
}

function unassignedScreenshots() {
    return (state.appData?.unassignedImages || []).map(path => ({ path, category: 'unassigned' }));
}

const SCREEN_TRADE_MAX_AGE_MS = 5 * 24 * 60 * 60 * 1000;

function screenCreatedMs(path) {
    const meta = state.appData?.screenMeta?.[path] || {};
    const value = meta.createdAt || meta.driveCreatedTime || meta.driveModifiedTime || '';
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
}

function localDateKeyFromMs(timestamp) {
    if (!Number.isFinite(timestamp)) return '';
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function screenCreatedDateKey(path, fallbackDate = '') {
    return localDateKeyFromMs(screenCreatedMs(path)) || fallbackDate;
}

function unassignedScreensForCreatedDate(dateStr) {
    return (state.appData?.unassignedImages || [])
        .filter(path => screenCreatedDateKey(path) === dateStr)
        .reverse();
}

function assignedScreensForCreatedDate(dateStr) {
    const result = Object.fromEntries(SCREEN_CATS.map(category => [category.id, []]));
    const seen = new Set();
    Object.entries(state.appData?.journal || {}).forEach(([assignedDate, day]) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(assignedDate)) return;
        const screenshots = day?.screenshots || {};
        SCREEN_CATS.forEach(category => {
            (screenshots[category.id] || []).forEach(path => {
                if (!path || seen.has(path) || screenCreatedDateKey(path, assignedDate) !== dateStr) return;
                seen.add(path);
                result[category.id].push(path);
            });
        });
    });
    return result;
}

function isScreenFreshForTrade(path, dateStr) {
    const createdAt = screenCreatedMs(path);
    if (createdAt === null) return true;
    const tradeDate = Date.parse(`${dateStr}T00:00:00`);
    if (!Number.isFinite(tradeDate)) return true;
    return createdAt >= tradeDate - SCREEN_TRADE_MAX_AGE_MS;
}

function ensureScreenMeta(path, patch = {}) {
    if (!path) return null;
    if (!state.appData.screenMeta || typeof state.appData.screenMeta !== 'object') state.appData.screenMeta = {};
    const prev = state.appData.screenMeta[path] && typeof state.appData.screenMeta[path] === 'object'
        ? state.appData.screenMeta[path]
        : {};
    const createdAt = patch.createdAt || prev.createdAt || new Date().toISOString();
    state.appData.screenMeta[path] = {
        ...prev,
        ...patch,
        createdAt,
    };
    return state.appData.screenMeta[path];
}

export function findScreenshotsForTicker(dateStr, symbol) {
    const wanted = normalizeTicker(symbol);
    if (!dateStr || !wanted) return [];

    const seen = new Set();
    return [...screenshotsForDate(dateStr), ...unassignedScreenshots()].filter(({ path }) => {
        if (!path || seen.has(path) || !isScreenFreshForTrade(path, dateStr)) return false;
        seen.add(path);
        const savedTicker = normalizeTicker(state.appData?.tickers?.[path]);
        if (savedTicker && savedTicker === wanted) return true;

        const tags = state.appData?.screenTags?.[path] || [];
        if (tags.some(tag => normalizeTicker(tag) === wanted)) return true;

        const filename = normalizeTicker(path.split(/[\\/]/).pop());
        return filename.includes(wanted);
    }).sort((a, b) => (screenCreatedMs(b.path) ?? -Infinity) - (screenCreatedMs(a.path) ?? -Infinity));
}

export async function openScreenshotForTrade(dateStr, tradeOrSymbol) {
    const symbol = typeof tradeOrSymbol === 'string' ? tradeOrSymbol : tradeOrSymbol?.symbol;
    const wanted = normalizeTicker(symbol);
    if (!dateStr || !wanted) {
        showToast('Не вдалося визначити тікер угоди.');
        return false;
    }

    let matches = findScreenshotsForTicker(dateStr, wanted);
    if (!matches.length) {
        const unknownScreens = [...screenshotsForDate(dateStr), ...unassignedScreenshots()]
            .map(({ path }) => path)
            .filter(path => isScreenFreshForTrade(path, dateStr) && !normalizeTicker(state.appData?.tickers?.[path]) && window.runOCR)
            .sort((a, b) => (screenCreatedMs(b) ?? -Infinity) - (screenCreatedMs(a) ?? -Infinity));

        if (unknownScreens.length) {
            showToast(`Шукаю скрін для ${wanted}: запускаю OCR по скрінах...`);
            for (const path of unknownScreens) {
                await window.runOCR(encodeURIComponent(path), true);
            }
            matches = findScreenshotsForTicker(dateStr, wanted);
        }
    }

    if (!matches.length) {
        showToast(`Скріна для ${wanted} ще немає.`);
        return false;
    }

    const src = await getStorageUrl(matches[0].path);
    openZoom(src);
    return true;
}

export function ensureDayStructure(d) {
    if (!state.appData.journal[d]) {
        state.appData.journal[d] = getDefaultDayEntry();
    }
}

function cleanupDuplicateScreensDetailTitles() {
    const rows = [...document.querySelectorAll('#view-screens .detail-title-row')];
    if (rows.length <= 1) return;
    rows.slice(0, -1).forEach(row => row.remove());
}

export async function renderUnassignedUI() {
    const renderId = ++unassignedRenderId;
    let container = document.getElementById('unassigned-container');
    let titleEl = document.getElementById('unassigned-title');
    if (!container || !titleEl) return;

    let hintHTML = '<span style="font-size: 0.85rem; color: var(--text-muted); font-weight: normal; margin-left: 10px;">(або вставте картинку через Ctrl+V)</span>';

    if (state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) {
        titleEl.style.display = 'none';
        container.style.display = 'none';
        return;
    }
    titleEl.style.display = '';
    container.style.display = '';
    
    titleEl.innerHTML = "Ваші нерозподілені скріншоти: " + hintHTML;

    const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(state.selectedDateStr || '')
        ? state.selectedDateStr
        : localDateKeyFromMs(Date.now());
    const datedUnassignedImages = unassignedScreensForCreatedDate(selectedDate);

    if (datedUnassignedImages.length === 0) {
        const driveConnected = !!state.appData.settings.driveFolderId;
        container.innerHTML = driveConnected
            ? '<div style="color:var(--text-muted); padding: 10px;">Всі скріншоти розсортовані або папка порожня.</div>'
            : '<div class="screens-first-connect">'
              + '☁️ <button type="button" class="link-button" data-action="screens-settings-open">Підключіть <strong>Google Drive</strong></button> '
              + 'для автосинхронізації скріншотів, або вставте зображення через <strong>Ctrl+V</strong>.</div>';
        return;
    }
    const imagesToShow = datedUnassignedImages.slice(0, state.unassignedVisibleCount);
    const leftCount = datedUnassignedImages.length - state.unassignedVisibleCount;
    container.innerHTML = '';
    await Promise.all(imagesToShow.map(async (img) => {
        let encodedPath = encodeURIComponent(img);
        let cleanId = 'ticker-' + img.replace(/[^a-zA-Z0-9]/g, '');
        const item = document.createElement('div');
        item.className = 'unassigned-item';

        const zoomWrapper = document.createElement('div');
        zoomWrapper.className = 'img-zoom-wrapper';
        const badge = document.createElement('div');
        badge.className = 'ticker-badge';
        badge.id = cleanId;
        const imgEl = document.createElement('img');
        imgEl.src = '';
        imgEl.dataset.path = encodedPath;
        imgEl.title = 'Клікніть, щоб збільшити';
        imgEl.loading = 'lazy';
        zoomWrapper.appendChild(badge);
        zoomWrapper.appendChild(imgEl);
        const btns = document.createElement('div');
        btns.className = 'assign-btns';
        [['good', '+ Хороший'], ['normal', '+ Норм'], ['bad', '+ Поганий'], ['error', '+ Помилка']].forEach(([cat, label]) => {
            const btn = document.createElement('button');
            btn.className = `assign-btn ${cat}`;
            btn.textContent = label;
            btn.addEventListener('click', () => assignImage(encodedPath, cat));
            btns.appendChild(btn);
        });
        const delBtn = document.createElement('button');
        delBtn.className = 'assign-btn delete';
        delBtn.textContent = '🗑️ Видалити назавжди';
        delBtn.addEventListener('click', () => deleteFileFromPC(encodedPath));
        btns.appendChild(delBtn);

        item.appendChild(zoomWrapper);
        item.appendChild(btns);
        const src = await getStorageUrl(img, true);
        if (renderId !== unassignedRenderId) return;
        if (src) imgEl.src = src;
        else imgEl.removeAttribute('src');
        imgEl.onclick = () => void zoomOriginal(img);
        container.appendChild(item);
        if (window.updateBadgeUI) window.updateBadgeUI(encodedPath);
        if (src) queueVisibleTicker(img);
    }));
    if (renderId !== unassignedRenderId) return;
    if (leftCount > 0) {
        const moreBtn = document.createElement('div');
        moreBtn.style.cssText = 'width:100%;display:flex;justify-content:center;padding:10px 0;flex-basis:100%;';
        const btn = document.createElement('button');
        btn.className = 'btn-secondary';
        btn.style.cssText = 'width:auto;border:2px dashed var(--accent);color:var(--accent);padding:10px 24px;font-size:1rem;cursor:pointer;';
        btn.textContent = `➕ Показати ще 5`;
        const hint = document.createElement('span');
        hint.style.cssText = 'font-size:0.85rem;color:var(--text-muted);';
        hint.textContent = ` (залишилось: ${leftCount})`;
        btn.appendChild(hint);
        btn.addEventListener('click', () => loadMoreUnassigned());
        moreBtn.appendChild(btn);
        container.appendChild(moreBtn);
    }
}

export async function loadMoreUnassigned() { 
    if (unassignedLoadMoreBusy) return;
    unassignedLoadMoreBusy = true;
    try {
        state.unassignedVisibleCount += 5;
        await renderUnassignedUI();
    } finally {
        unassignedLoadMoreBusy = false;
    }
}

function screenCountForDate(dateStr) {
    const assigned = assignedScreensForCreatedDate(dateStr);
    const assignedCount = SCREEN_CATS.reduce((total, category) => total + assigned[category.id].length, 0);
    return assignedCount + unassignedScreensForCreatedDate(dateStr).length;
}

function getScreensSelectedDates(fallbackDate) {
    const selectedDates = Array.isArray(state.screensSelectedDates)
        ? state.screensSelectedDates.filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date))
        : [];
    return selectedDates.length ? selectedDates : [fallbackDate];
}

function renderScreensDateStrip() {
    const strip = document.getElementById('screens-date-strip');
    const title = document.getElementById('screens-selected-date');
    if (!strip) return;
    const selected = /^\d{4}-\d{2}-\d{2}$/.test(state.selectedDateStr || '')
        ? state.selectedDateStr
        : new Date().toISOString().slice(0, 10);
    const selectedDates = getScreensSelectedDates(selected);
    const center = new Date(`${selected}T12:00:00`);
    const shiftSelectedDay = (offset) => {
        const next = new Date(center);
        next.setDate(center.getDate() + offset);
        const nextDate = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
        void window.selectDate?.(nextDate);
    };
    const previousButton = document.getElementById('screens-date-prev');
    const nextButton = document.getElementById('screens-date-next');
    if (previousButton) previousButton.onclick = () => shiftSelectedDay(-1);
    if (nextButton) nextButton.onclick = () => shiftSelectedDay(1);
    if (title) {
        title.textContent = selectedDates.length > 1
            ? `Вибрано днів: ${selectedDates.length}`
            : new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }).format(center);
    }
    strip.innerHTML = '';
    for (let offset = -3; offset <= 3; offset++) {
        const date = new Date(center);
        date.setDate(center.getDate() + offset);
        const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'screens-date-chip';
        button.classList.toggle('active', selectedDates.includes(dateStr));
        button.innerHTML = `<span>${new Intl.DateTimeFormat('uk-UA', { weekday: 'short' }).format(date)}</span><strong>${date.getDate()}</strong><small>${screenCountForDate(dateStr)} скр.</small>`;
        button.addEventListener('click', () => {
            state.screensSelectedDates = [dateStr];
            void window.selectDate?.(dateStr);
        });
        button.addEventListener('contextmenu', event => {
            event.preventDefault();
            const nextDates = new Set(getScreensSelectedDates(selected));
            if (nextDates.has(dateStr) && nextDates.size > 1) nextDates.delete(dateStr);
            else nextDates.add(dateStr);
            state.screensSelectedDates = [...nextDates];
            void window.selectDate?.(dateStr);
        });
        strip.appendChild(button);
    }
}

function queueVisibleTicker(path) {
    if (resourcePolicy().ocr === 'manual') return;
    if (document.hidden || state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME || state.appData.tickers?.[path]) return;
    void window.enqueueOCR?.(encodeURIComponent(path), { background: true }).catch(error => console.warn('[OCR]', error));
}

export async function renderAssignedScreens() {
    if (!document.getElementById('view-screens')?.classList.contains('active')) return;
    const renderId = ++assignedRenderId;
    assignedObserver?.disconnect();
    assignedObserver = null;
    renderScreensDateStrip();
    cleanupDuplicateScreensDetailTitles();
    void renderUnassignedUI();
    const selectedDates = getScreensSelectedDates(state.selectedDateStr);
    const multiDay = selectedDates.length > 1;
    const screenCategoryByFilename = {};
    let screens;
    if (multiDay) {
        const combinedScreens = [];
        selectedDates.forEach(dateStr => {
            const dayScreens = assignedScreensForCreatedDate(dateStr);
            SCREEN_CATS.forEach(category => {
                (dayScreens[category.id] || []).forEach(filename => {
                    combinedScreens.push(filename);
                    screenCategoryByFilename[filename] = category.id;
                });
            });
        });
        screens = { multi: combinedScreens };
    } else {
        screens = assignedScreensForCreatedDate(state.selectedDateStr);
    }
    const assignedContainer = document.getElementById('assigned-container');
    if (!assignedContainer) return;
    assignedContainer.innerHTML = '';
    let count = 0; let currentDayImages = [];

    const allFilenames = Object.values(screens).flat();
    const screenCategories = multiDay
        ? [{ id: 'multi', name: 'Скріншоти за вибрані дні', color: 'var(--accent)' }]
        : SCREEN_CATS;
    const catCounts = Object.fromEntries(screenCategories.map(cat => [cat.id, (screens[cat.id] || []).length]));
    const activeFilter = state.screensCategoryFilter || 'all';
    const visibleCats = activeFilter === 'all' || multiDay
        ? screenCategories
        : screenCategories.filter(cat => cat.id === activeFilter);
    // Render controls immediately. Resolve only nearby cards, at most four
    // at a time, and discard completions after navigation or a filter change.
    const visibleFiles = visibleCats.flatMap(cat => screens[cat.id] || []);
    const waiting = [];
    let active = 0;
    const pump = () => {
        while (renderId === assignedRenderId && active < 4 && waiting.length) {
            const img = waiting.shift();
            const path = img.dataset.storagePath;
            active++;
            void getStorageUrl(path, true).then(src => {
                if (renderId !== assignedRenderId || !img.isConnected) return;
                if (!src) { img.alt = 'Скріншот недоступний'; return; }
                img.src = src;
                queueVisibleTicker(path);
            }).catch(error => console.warn('[Screens]', error)).finally(() => { active--; pump(); });
        }
    };
    if (typeof IntersectionObserver !== 'undefined') {
        assignedObserver = new IntersectionObserver((entries, observer) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                observer.unobserve(entry.target);
                waiting.push(entry.target);
            }
            pump();
        }, { rootMargin: resourcePolicy().ocr === 'extended' ? '900px' : '300px' });
    }

    const filterBar = document.createElement('div');
    filterBar.className = 'screen-category-filter';
    const filterOptions = [
        { id: 'all', name: 'Всі', count: allFilenames.length, color: 'var(--accent)' },
        ...screenCategories.map(cat => ({ ...cat, count: catCounts[cat.id] || 0 })),
    ];
    filterOptions.forEach(option => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'screen-filter-chip';
        btn.classList.toggle('active', activeFilter === option.id);
        btn.style.setProperty('--chip-color', option.color);
        btn.innerHTML = `<span>${option.name}</span><strong>${option.count}</strong>`;
        btn.addEventListener('click', () => {
            state.screensCategoryFilter = option.id;
            void renderAssignedScreens();
        });
        filterBar.appendChild(btn);
    });
    assignedContainer.appendChild(filterBar);
    
    visibleCats.forEach(cat => {
        const list = screens[cat.id] || []; count += list.length;
        if (list.length === 0) return;

        const catDiv = document.createElement('div');
        catDiv.className = multiDay ? 'big-screen-cat screens-multi-day-list' : 'big-screen-cat';
        const catTitle = document.createElement('h4');
        catTitle.style.color = cat.color;
        if (multiDay) catTitle.textContent = `${cat.name} (${selectedDates.length})`;
        else catTitle.textContent = cat.name;
        catDiv.appendChild(catTitle);

        list.forEach(filename => {
            const encodedPath = encodeURIComponent(filename);
            const cleanId = 'ticker-' + filename.replace(/[^a-zA-Z0-9]/g, '');
            currentDayImages.push(encodedPath);
            const tags = (state.appData.screenTags && state.appData.screenTags[filename]) || [];
            const discipline = (state.appData.screenDiscipline && state.appData.screenDiscipline[filename]) ?? 5;
            const discColor = discipline <= 3 ? 'var(--profit)' : discipline >= 8 ? 'var(--loss)' : 'var(--gold)';

            const item = document.createElement('div');
            item.className = 'big-screen-item';

            // Image
            const zoomWrap = document.createElement('div');
            zoomWrap.className = 'img-zoom-wrapper';
            const badge = document.createElement('div');
            badge.className = 'ticker-badge'; badge.id = cleanId;
            const imgEl = document.createElement('img');
            imgEl.title = 'Клікніть, щоб збільшити';
            imgEl.alt = 'Скріншот угоди';
            imgEl.dataset.storagePath = filename;
            imgEl.loading = 'lazy';
            imgEl.addEventListener('click', () => void zoomOriginal(filename, visibleFiles));
            if (assignedObserver) assignedObserver.observe(imgEl);
            else waiting.push(imgEl);
            zoomWrap.appendChild(badge); zoomWrap.appendChild(imgEl);

            // Action buttons
            const actRow = document.createElement('div');
            actRow.className = 'screen-card-actions';
            const aiBtn = document.createElement('button');
            aiBtn.className = 'btn-ai screen-card-main-action';
            aiBtn.textContent = '👁️ AI Аналіз графіку';
            aiBtn.addEventListener('click', () => window.analyzeChart?.(encodedPath, cleanId));
            const rrBtn = document.createElement('button');
            rrBtn.type = 'button';
            rrBtn.className = 'btn-secondary screen-card-action rr-screen-btn rr-toggle-btn rr-exempt-access';
            rrBtn.setAttribute('data-screen-path', encodedPath);
            rrBtn.textContent = '📩 Запит розбору';
            rrBtn.addEventListener('click', () => window.submitReviewRequest?.('screen_item', encodedPath));
            const retBtn = document.createElement('button');
            retBtn.className = 'btn-secondary screen-card-action rr-exempt-access';
            retBtn.textContent = '↩️ Повернути наверх';
            retBtn.addEventListener('click', () => removeAssignedImage(encodedPath, multiDay ? screenCategoryByFilename[filename] : cat.id));
            actRow.appendChild(aiBtn); actRow.appendChild(rrBtn); actRow.appendChild(retBtn);

            // Discipline slider
            const discWrap = document.createElement('div');
            discWrap.className = 'screen-discipline';
            const discLabels = document.createElement('div');
            discLabels.className = 'screen-discipline-labels';
            const lLeft = document.createElement('span'); lLeft.style.color = 'var(--profit)'; lLeft.textContent = '✅ Системний';
            const lMid = document.createElement('span'); lMid.style.cssText = `color:${discColor};font-weight:bold;`; lMid.textContent = `${discipline}/10`;
            const lRight = document.createElement('span'); lRight.style.color = 'var(--loss)'; lRight.textContent = '🔥 Емоційний';
            discLabels.appendChild(lLeft); discLabels.appendChild(lMid); discLabels.appendChild(lRight);
            const sliderEl = document.createElement('input');
            sliderEl.type = 'range'; sliderEl.min = '1'; sliderEl.max = '10'; sliderEl.value = String(discipline);
            sliderEl.className = 'discipline-slider'; sliderEl.style.cssText = `width:100%;accent-color:${discColor};`;
            sliderEl.addEventListener('input', () => window.updateDisciplineUI?.(encodedPath, sliderEl.value, sliderEl));
            sliderEl.addEventListener('change', () => window.saveDiscipline?.(encodedPath, sliderEl.value, sliderEl));
            discWrap.appendChild(discLabels); discWrap.appendChild(sliderEl);

            // Tags
            const tagsWrap = document.createElement('div'); tagsWrap.className = 'screen-tags-wrap';
            const tagsList = document.createElement('div'); tagsList.className = 'screen-tags-list';
            tags.forEach(tag => {
                const span = document.createElement('span'); span.className = 'screen-tag';
                span.textContent = `${tag} ✕`;
                span.addEventListener('click', () => window.removeScreenTag?.(encodedPath, tag));
                tagsList.appendChild(span);
            });
            const tagInputRow = document.createElement('div');
            tagInputRow.style.cssText = 'display:flex;gap:6px;margin-top:6px;position:relative;';
            const tagInput = document.createElement('input');
            tagInput.type = 'text'; tagInput.className = 'screen-tag-input';
            tagInput.dataset.path = encodedPath; tagInput.placeholder = '+ тег';
            tagInput.addEventListener('input', () => window.showTagSuggestions?.(tagInput, encodedPath));
            tagInput.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    window.addScreenTag?.(encodedPath, tagInput);
                    tagInput.parentElement.querySelector('.tag-suggestions')?.style.setProperty('display', 'none');
                }
            });
            tagInput.addEventListener('blur', () => setTimeout(() => {
                tagInput.parentElement.querySelector('.tag-suggestions')?.style.setProperty('display', 'none');
            }, 150));
            const tagAddBtn = document.createElement('button');
            tagAddBtn.className = 'btn-secondary screen-tag-add-btn';
            tagAddBtn.textContent = '+';
            tagAddBtn.addEventListener('click', () => window.addScreenTag?.(encodedPath, tagInput));
            tagInputRow.appendChild(tagInput); tagInputRow.appendChild(tagAddBtn);
            tagsWrap.appendChild(tagsList); tagsWrap.appendChild(tagInputRow);

            // AI vision box
            const aiBox = document.createElement('div');
            aiBox.id = `ai-vision-${cleanId}`; aiBox.className = 'ai-response-box';
            aiBox.style.cssText = 'margin-top:15px;display:none;';

            item.appendChild(zoomWrap); item.appendChild(actRow); item.appendChild(discWrap);
            item.appendChild(tagsWrap); item.appendChild(aiBox);
            catDiv.appendChild(item);
        });
        assignedContainer.appendChild(catDiv);
    });
    pump();
    if (allFilenames.length === 0 || (activeFilter !== 'all' && count === 0)) {
        const empty = document.createElement('div');
        empty.className = 'screen-empty-state';
        empty.textContent = allFilenames.length === 0
            ? 'Немає скріншотів для цього дня.'
            : 'У цій категорії поки немає скріншотів.';
        assignedContainer.appendChild(empty);
    }
    
    document.getElementById('big-screen-date').innerText = multiDay ? `${selectedDates.length} вибраних днів` : state.selectedDateStr;
    const infoEl = document.getElementById('sidebar-screen-info'); if (infoEl) infoEl.innerText = `Скріншотів додано: ${allFilenames.length}`;
    
    currentDayImages.forEach(encodedPath => { if(window.updateBadgeUI) window.updateBadgeUI(encodedPath) });

    if (window.refreshReviewRequestButtons) window.refreshReviewRequestButtons();
}

export async function loadImages() {
    showGlobalLoader('screens-load', 'Завантаження скріншотів...');
    if (!state.appData.unassignedImages) state.appData.unassignedImages = [];
    state.currentUnassignedImages = [...state.appData.unassignedImages].reverse();
    state.unassignedVisibleCount = 5; 
    try {
        await renderAssignedScreens();
    } finally {
        hideGlobalLoader('screens-load');
    }
}

export function disposeScreensView() {
    assignedRenderId++;
    unassignedRenderId++;
    assignedObserver?.disconnect();
    assignedObserver = null;
    const assignedContainer = document.getElementById('assigned-container');
    if (assignedContainer) assignedContainer.innerHTML = '';

    const unassignedContainer = document.getElementById('unassigned-container');
    if (unassignedContainer) unassignedContainer.innerHTML = '';

    const searchResults = document.getElementById('tag-search-results');
    if (searchResults) searchResults.innerHTML = '';

    const suggestions = document.getElementById('tag-search-suggestions');
    if (suggestions) suggestions.innerHTML = '';

    const ocrImg = document.getElementById('ocr-setup-img');
    if (ocrImg) ocrImg.removeAttribute('src');

    closeZoomPreview();
}

function showConfirmModal(message, onConfirm) {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:99999;';
    const box = document.createElement('div');
    box.style.cssText = 'background:var(--bg-panel,#1e293b);border:1px solid var(--border,#334155);border-radius:12px;padding:24px 28px;max-width:320px;width:90%;text-align:center;';
    const msg = document.createElement('p');
    msg.style.cssText = 'margin:0 0 20px;color:var(--text-main,#f8fafc);font-size:1rem;';
    msg.textContent = message;
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:12px;justify-content:center;';
    const btnYes = document.createElement('button');
    btnYes.textContent = 'Так';
    btnYes.style.cssText = 'padding:8px 22px;border-radius:8px;border:none;background:var(--loss,#ef4444);color:#fff;cursor:pointer;font-size:0.95rem;';
    btnYes.onclick = () => { overlay.remove(); onConfirm(); };
    const btnNo = document.createElement('button');
    btnNo.textContent = 'Скасувати';
    btnNo.style.cssText = 'padding:8px 22px;border-radius:8px;border:1px solid var(--border,#334155);background:transparent;color:var(--text-main,#f8fafc);cursor:pointer;font-size:0.95rem;';
    btnNo.onclick = () => overlay.remove();
    btnRow.appendChild(btnYes); btnRow.appendChild(btnNo);
    box.appendChild(msg); box.appendChild(btnRow);
    overlay.appendChild(box);
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
}

async function moveScreenshotToTrash(path) {
    const owner = state.myUserId;
    if (state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) throw new Error('Read-only profile');
    // The visible list lives in user_settings. Drop it locally before sync,
    // otherwise the next pull puts the same path back on screen.
    removeScreenshotFromAppData(state.appData, path).forEach(markJournalDayDirty);
    await renderAssignedScreens();
    await flushPendingDataSync();
    const { error } = await supabase.rpc('soft_delete_screenshot', { p_storage_path: path, p_user_id: owner });
    if (error) throw error;
    if (state.myUserId !== owner) return;
    await syncDataNow();
    if (screenshotStillListed(state.appData, path)) {
        removeScreenshotFromAppData(state.appData, path).forEach(markJournalDayDirty);
        await flushPendingDataSync();
    }
    await loadImages();
    window.renderView?.();
    showToast('Переміщено в кошик. Відновлення доступне протягом 30 днів.');
}

export function deleteFileFromPC(encodedPath) {
    showConfirmModal('Перемістити зображення в кошик на 30 днів?', async () => {
        try { await moveScreenshotToTrash(decodeURIComponent(encodedPath)); }
        catch (error) { showToast('Не вдалося перемістити в кошик: ' + error.message); }
    });
}

export function deleteAssignedImage(encodedPath) {
    deleteFileFromPC(encodedPath);
}

export function assignImage(encodedPath, category) { 
    let url = decodeURIComponent(encodedPath); 
    ensureDayStructure(state.selectedDateStr); 
    if (!state.appData.journal[state.selectedDateStr].screenshots) {
        state.appData.journal[state.selectedDateStr].screenshots = { good:[], normal:[], bad:[], error:[] }; 
    }
    
    state.appData.journal[state.selectedDateStr].screenshots[category].push(url); 
    ensureScreenMeta(url, { assignedDate: state.selectedDateStr });
    
    let unassignedIdx = state.appData.unassignedImages.indexOf(url);
    if(unassignedIdx > -1) state.appData.unassignedImages.splice(unassignedIdx, 1);
    
    markJournalDayDirty(state.selectedDateStr);
    saveJournalData()
        .then(() => saveSettings())
        .then(() => { 
        loadImages(); 
        if(window.renderView) window.renderView(); 
        let viewStats = document.getElementById('view-stats');
        if(viewStats && viewStats.classList.contains('active') && window.refreshStatsView) window.refreshStatsView(); 
    }); 
}

export function removeAssignedImage(encodedPath, category) { 
    let url = decodeURIComponent(encodedPath);
    const dayData = state.appData.journal[state.selectedDateStr];
    if (!dayData?.screenshots?.[category]) return;
    let arr = dayData.screenshots[category]; 
    let idx = arr.indexOf(url); 
    if(idx > -1) { 
        arr.splice(idx, 1); 
        if (!state.appData.unassignedImages) state.appData.unassignedImages = [];
        if (!state.appData.unassignedImages.includes(url)) state.appData.unassignedImages.push(url);
        
        markJournalDayDirty(state.selectedDateStr);
        saveJournalData()
            .then(() => saveSettings())
            .then(() => { 
            loadImages(); 
            if(window.renderView) window.renderView(); 
            let viewStats = document.getElementById('view-stats');
            if(viewStats && viewStats.classList.contains('active') && window.refreshStatsView) window.refreshStatsView(); 
        }); 
    } 
}

window.updateDisciplineUI = function(encodedPath, value, slider) {
    const v = parseInt(value);
    const color = v <= 3 ? '#10b981' : v >= 8 ? '#ef4444' : '#f59e0b';
    slider.style.accentColor = color;
    const wrap = slider.closest('.screen-discipline');
    if (wrap) {
        const valLabel = wrap.querySelector('span:nth-child(2)');
        if (valLabel) { valLabel.textContent = `${v}/10`; valLabel.style.color = color; }
    }
};

let _disciplineSaveTimer = null;
window.saveDiscipline = function(encodedPath, value, slider) {
    const filename = decodeURIComponent(encodedPath);
    if (!state.appData.screenDiscipline) state.appData.screenDiscipline = {};
    state.appData.screenDiscipline[filename] = parseInt(value) || 5;
    window.updateDisciplineUI(encodedPath, value, slider);
    clearTimeout(_disciplineSaveTimer);
    _disciplineSaveTimer = setTimeout(() => void saveSettings(), 500);
};

window.addScreenTag = function(encodedPath, input) {
    const tag = input.value.trim();
    if (!tag) return;
    const filename = decodeURIComponent(encodedPath);
    if (!state.appData.screenTags) state.appData.screenTags = {};
    if (!state.appData.screenTags[filename]) state.appData.screenTags[filename] = [];
    if (!state.appData.screenTags[filename].includes(tag)) {
        state.appData.screenTags[filename].push(tag);
        saveSettings().then(() => renderAssignedScreens());
    }
    input.value = '';
    const dl = input.nextElementSibling?.id === input.id + '-dl' ? input.nextElementSibling : document.getElementById(input.id + '-dl');
    if (dl) dl.style.display = 'none';
};

window.showTagSuggestions = function(input, encodedPath) {
    const val = input.value.toLowerCase();
    const allTags = new Set();
    if (state.appData.screenTags) {
        Object.values(state.appData.screenTags).forEach(tags => tags.forEach(t => allTags.add(t)));
    }
    const filtered = [...allTags].filter(t => t.toLowerCase().includes(val) && val.length > 0);
    let dl = input.parentElement.querySelector('.tag-suggestions');
    if (!dl) {
        dl = document.createElement('div');
        dl.className = 'tag-suggestions';
        input.parentElement.style.position = 'relative';
        input.parentElement.appendChild(dl);
    }
    if (filtered.length === 0) { dl.style.display = 'none'; return; }
    dl.textContent = '';
    filtered.forEach(t => {
        const item = document.createElement('div');
        item.className = 'tag-suggestion-item';
        item.textContent = t;
        item.addEventListener('mousedown', e => {
            e.preventDefault();
            const tagInput = document.querySelector(`.screen-tag-input[data-path="${encodedPath}"]`);
            if (tagInput) { tagInput.value = t; window.addScreenTag(encodedPath, tagInput); }
        });
        dl.appendChild(item);
    });
    dl.style.display = 'block';
};


window.removeScreenTag = function(encodedPath, tag) {
    const filename = decodeURIComponent(encodedPath);
    if (!state.appData.screenTags?.[filename]) return;
    state.appData.screenTags[filename] = state.appData.screenTags[filename].filter(t => t !== tag);
    saveSettings().then(() => renderAssignedScreens());
};

window.toggleTagSearch = function() {
    const panel = document.getElementById('tag-search-panel');
    if (!panel) return;
    const shouldOpen = getComputedStyle(panel).display === 'none';
    if (shouldOpen) window.toggleScreensDistribution?.(false);
    panel.style.display = shouldOpen ? 'block' : 'none';
};

window.toggleScreensSettings = function(forceOpen) {
    const panel = document.getElementById('screens-settings-panel');
    const btn = document.querySelector('[data-action="screens-settings-toggle"]');
    if (!panel) return;

    const shouldOpen = forceOpen === true || (forceOpen !== false && panel.classList.contains('initially-hidden'));
    if (shouldOpen) window.toggleScreensDistribution?.(false);
    panel.classList.toggle('initially-hidden', !shouldOpen);
    if (btn) btn.setAttribute('aria-expanded', String(shouldOpen));

    if (shouldOpen) {
        if (window.updateDriveUI) window.updateDriveUI();
        if (window.loadLatestImageForOCR) window.loadLatestImageForOCR();
    }
};

window.showTagSearchSuggestions = function(input) {
    const val = input.value.toLowerCase();
    const allTags = new Set();
    if (state.appData.screenTags) {
        Object.values(state.appData.screenTags).forEach(tags => tags.forEach(t => allTags.add(t)));
    }
    const dl = document.getElementById('tag-search-suggestions');
    if (!dl) return;
    const filtered = val.length > 0 ? [...allTags].filter(t => t.toLowerCase().includes(val)) : [...allTags];
    if (filtered.length === 0) { dl.style.display = 'none'; return; }
    dl.textContent = '';
    filtered.forEach(t => {
        const item = document.createElement('div');
        item.className = 'tag-suggestion-item';
        item.textContent = t;
        item.addEventListener('mousedown', e => {
            e.preventDefault();
            document.getElementById('tag-search-input').value = t;
            dl.style.display = 'none';
        });
        dl.appendChild(item);
    });
    dl.style.display = 'block';
};

window.runTagSearch = function() {
    const tag = document.getElementById('tag-search-input').value.trim().toLowerCase();
    const from = document.getElementById('tag-search-from').value;
    const to   = document.getElementById('tag-search-to').value;
    const limitEl = document.getElementById('tag-search-limit');
    const limit = limitEl ? (parseInt(limitEl.value) || 50) : 50;
    const resultsEl = document.getElementById('tag-search-results');
    resultsEl.innerHTML = '';

    const screenTags = state.appData.screenTags || {};
    const journal    = state.appData.journal    || {};
    const results    = [];
    // Track filenames already added to avoid duplicates when iterating journal
    const seen = new Set();

    const sortedDates = Object.keys(journal).sort((a, b) => b.localeCompare(a));
    const tickers = state.appData.tickers || {};
    for (const date of sortedDates) {
        if (from && date < from) continue;
        if (to && date > to) continue;
        const dayData = journal[date];
        const screens = dayData.screenshots || {};
        const catMap = [
            [screens.good || [], '✅ Хороший'],
            [screens.normal || [], '🟡 Норм'],
            [screens.bad || [], '🟠 Поганий'],
            [screens.error || [], '🔴 Помилка'],
        ];
        for (const [list, cat] of catMap) {
            for (const filename of list) {
                if (seen.has(filename)) continue;
                const tags = screenTags[filename] || [];
                const ticker = String(tickers[filename] || '').trim();
                const matchesQuery = !tag
                    || ticker.toLowerCase().includes(tag)
                    || tags.some(item => item.toLowerCase().includes(tag));
                if (!matchesQuery) continue;
                seen.add(filename);
                results.push({ date, pnl: parseFloat(dayData.pnl) || 0, filename, cat, tags, ticker });
            }
        }
    }

    if (results.length === 0) {
        const empty = document.createElement('span');
        empty.style.color = 'var(--text-muted)';
        empty.textContent = 'Нічого не знайдено';
        resultsEl.appendChild(empty);
        return;
    }

    results.sort((a, b) => b.date.localeCompare(a.date) || String(a.ticker || '').localeCompare(String(b.ticker || '')));
    const limited = results.slice(0, limit);

    const totalPnl  = limited.reduce((s, r) => s + r.pnl, 0);
    const minusDays = new Set(limited.filter(r => r.pnl < 0).map(r => r.date)).size;
    const totalDays = new Set(limited.map(r => r.date)).size;

    const summaryDiv = document.createElement('div');
    summaryDiv.style.cssText = 'margin-bottom:12px;padding:10px;background:var(--bg-panel);border-radius:8px;display:flex;gap:20px;flex-wrap:wrap;';
    const mkStat = (text, value, color) => {
        const s = document.createElement('span'); s.style.color = color || '';
        s.textContent = text;
        const b = document.createElement('strong'); b.textContent = value;
        s.appendChild(b); return s;
    };
    summaryDiv.appendChild(mkStat('📅 Днів: ',   String(totalDays)));
    summaryDiv.appendChild(mkStat('📸 Скрінів: ', String(limited.length) + (results.length > limit ? ' / ' + results.length + ' (ліміт)' : '')));
    summaryDiv.appendChild(mkStat('💰 PnL: ', `${totalPnl.toFixed(2)}$`, totalPnl >= 0 ? 'var(--profit)' : 'var(--loss)'));
    summaryDiv.appendChild(mkStat('❌ Мінусових днів: ', String(minusDays), 'var(--loss)'));
    resultsEl.appendChild(summaryDiv);

    limited.forEach(r => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; gap:12px; align-items:flex-start; padding:10px; background:var(--bg-panel); border-radius:8px; margin-bottom:8px; border:1px solid var(--border);';

        const img = document.createElement('img');
        img.style.cssText = 'width:120px; height:80px; object-fit:cover; border-radius:6px; cursor:pointer; flex-shrink:0;';
        getStorageUrl(r.filename, true).then(src => {
            if (src) img.src = src;
            else img.removeAttribute('src');
            img.onclick = () => void zoomOriginal(r.filename);
        });

        const info    = document.createElement('div');
        const dateDiv = document.createElement('div');
        dateDiv.style.cssText = 'font-weight:bold; margin-bottom:4px;';
        dateDiv.textContent = `${r.ticker ? `${r.ticker} · ` : ''}${r.date} · ${r.cat}`;

        const pnlDiv = document.createElement('div');
        pnlDiv.style.cssText = `color:${r.pnl >= 0 ? 'var(--profit)' : 'var(--loss)'}; margin-bottom:6px;`;
        pnlDiv.textContent = `PnL: ${r.pnl.toFixed(2)}$`;

        const tagsDiv = document.createElement('div');
        tagsDiv.style.cssText = 'display:flex; flex-wrap:wrap; gap:4px;';
        r.tags.forEach(t => {
            const span = document.createElement('span');
            span.className = 'screen-tag';
            span.style.cursor = 'default';
            span.textContent = t;
            tagsDiv.appendChild(span);
        });

        info.appendChild(dateDiv);
        info.appendChild(pnlDiv);
        info.appendChild(tagsDiv);
        row.appendChild(img);
        row.appendChild(info);
        resultsEl.appendChild(row);
    });
};

window.viewLeaderScreens = async function() {
    const date = state.selectedDateStr;
    if (!date) return;

    const allNicks = [];
    for (let group in state.TEAM_GROUPS) {
        state.TEAM_GROUPS[group].forEach(t => {
            const nick = (t.includes('(') && t.includes(')')) ? t.split('(')[1].replace(')', '').trim() : t;
            if (!allNicks.includes(nick)) allNicks.push(nick);
        });
    }
    // Додаємо себе
    const myNick = state.USER_DOC_NAME.replace('_stats', '');
    if (myNick && !allNicks.includes(myNick)) allNicks.push(myNick);

    if (!allNicks.length) { showToast('Немає трейдерів у команді'); return; }

    showToast('⏳ Шукаємо лідера...');

    // Для кожного беремо з кешу або завантажуємо
    const entries = await Promise.all(allNicks.map(async nick => {
        const docKey = `${nick}_stats`;
        // Свої дані завжди актуальні
        if (docKey === state.USER_DOC_NAME) return { nick, data: state.appData };
        let data = state.statsDocCache[docKey];
        if (!data) {
            try {
                const { getStatsDocData } = await import('./stats.js');
                data = await getStatsDocData(docKey, [
                    {
                        type: 'month',
                        val: `${state.todayObj.getFullYear()}-${state.todayObj.getMonth()}`,
                        label: state.selectedDateStr.slice(0, 7)
                    }
                ]);
                state.statsDocCache[docKey] = data;
            } catch(e) { data = null; }
        }
        return { nick, data };
    }));

    let leader = null;
    let bestScore = -Infinity;

    // Перевіряємо чи є КФ хоч у когось
    const anyHasKf = entries.some(({ data }) => {
        const dayData = (data?.journal || {})[date];
        if (!dayData) return false;
        const kf = parseFloat(dayData.kf);
        return !isNaN(kf) && dayData.kf !== null && dayData.kf !== '';
    });

    entries.forEach(({ nick, data }) => {
        if (!data) return;
        const dayData = (data.journal || {})[date];
        if (!dayData) return;
        const kf = parseFloat(dayData.kf);
        const pnl = parseFloat(dayData.pnl);
        const hasKf = !isNaN(kf) && dayData.kf !== null && dayData.kf !== '';
        // Якщо хоч у когось є КФ — всі по КФ (хто не заповнив — ігнорується)
        // Якщо ні у кого немає КФ — всі по PnL
        let score;
        if (anyHasKf) {
            if (!hasKf) return;
            score = kf;
        } else {
            if (isNaN(pnl)) return;
            score = pnl;
        }
        console.log(`[Leader] ${nick}: kf=${kf}, pnl=${pnl}, score=${score}`);
        if (score > bestScore) { bestScore = score; leader = nick; }
    });

    if (!leader) { showToast(`Немає даних за ${date}`); return; }

    showToast(`🏆 Лідер дня: ${leader} (${bestScore.toFixed(2)})`);
    if (window.switchUser) window.switchUser(leader);
    if (window.switchMainTab) window.switchMainTab('screens');
};

window.clearTagSearch = function() {
    document.getElementById('tag-search-input').value = '';
    document.getElementById('tag-search-from').value = '';
    document.getElementById('tag-search-to').value = '';
    document.getElementById('tag-search-results').innerHTML = '';
    document.getElementById('tag-search-panel').style.display = 'none';
};

// Завантаження через Ctrl+V
window.addEventListener('paste', async function(e) {
    let items = (e.clipboardData || e.originalEvent.clipboardData).items;
    let file = null;
    for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) { file = items[i].getAsFile(); break; }
    }
    if (!file) return;

    if (!isJpegOrPng(file)) {
        showToast(INVALID_IMAGE_FORMAT_MESSAGE);
        return;
    }

    if (state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) {
        showToast('Ви не можете завантажувати скріншоти в чужий профіль!');
        return;
    }

    const titleEl = document.getElementById('unassigned-title');
    if (!titleEl) return;
    const originalText = titleEl.innerHTML;
    titleEl.innerHTML = '⏳ Завантаження картинки в хмару...';

    try {
        showGlobalLoader('upload-screen', 'Завантаження картинки в хмару...');
        const storageUser = await ensureSupabaseStorageUser();
        if (state.myUserId !== storageUser.id) throw new Error('Account changed');
        const ext = file.type.includes('png') ? 'png' : 'jpg';
        const filename = `screenshots/${storageUser.id}/${crypto.randomUUID()}.${ext}`;
        await uploadToSupabaseStorage(filename, file, { bucket: 'screenshots', metadata: { source: 'paste' } });
        if (state.myUserId !== storageUser.id || state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) return;
        // Зберігаємо шлях файлу (не URL) — URL генеруємо динамічно через SDK

        if (!state.appData.unassignedImages) state.appData.unassignedImages = [];
        state.appData.unassignedImages.push(filename);
        ensureScreenMeta(filename, {
            source: 'paste',
            createdAt: new Date().toISOString(),
        });
        await syncDataNow();
        await loadImages();
        showGlobalLoader('upload-screen', 'Скріншот завантажено', { type: 'success' });
        hideGlobalLoader('upload-screen', 1200);
    } catch(err) {
        console.error('Помилка завантаження:', err);
        showGlobalLoader('upload-screen', 'Помилка завантаження', { type: 'error' });
        hideGlobalLoader('upload-screen', 2600);
        showToast('❌ Помилка завантаження: ' + err.message);
    } finally {
        titleEl.innerHTML = originalText;
    }
});

// A completed background upload is discoverable even when its original tab closed.
document.addEventListener('strum:upload-state', async ({ detail }) => {
    if (detail.status !== 'complete' || detail.userId !== state.myUserId || state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) return;
    try {
        const owner = state.myUserId;
        const rows = await loadScreenshotRegistry(owner);
        if (state.myUserId !== owner || state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) return;
        mergeScreenshotRegistry(state.appData, rows);
        if (document.getElementById('view-screens')?.classList.contains('active')) await loadImages();
    } catch (error) { console.warn('[Uploads] registry refresh deferred:', error.message); }
});
