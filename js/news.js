import { resourcePolicy } from './resource_policy.js';
import { state } from './state.js';
import { callGemini, getGeminiKeys } from './ai.js';
import { safeExternalUrl, sanitizeHTML } from './sanitize.js';
import { fetchWithSession } from './authenticated_fetch.js';
import { fillUkrainianHeadlines, isUkrainianHeadline } from '../lib/news_uk.js';

const newsInterval = () => resourcePolicy().news * 60_000;
const NEWS_CACHE_VERSION = 'uk-v8-uk-headlines';
const NEWS_PROXY_FALLBACK = 'https://traderjournal-six.vercel.app/api/news';
let _newsCache = { key: '', ts: 0, payload: null };
let _newsPromise = null;
let _visibleNewsItems = [];

async function callNewsAI(key, payload) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            return await callGemini(key, payload);
        } catch (error) {
            lastError = error;
            // Retrying a rejected credential only keeps the dashboard waiting.
            if (/api key not valid|invalid api key|unauthorized|forbidden|\b401\b|\b403\b/i.test(String(error?.message || error))) break;
            if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1200));
        }
    }
    throw lastError || new Error('AI news translation failed');
}

function setTickerHTML(html, visible = true) {
    const ticker = document.getElementById('news-ticker-text');
    const bar = ticker?.closest('.news-ticker-bar');
    if (bar) bar.hidden = !visible || !html;
    if (!ticker || !html) return;
    ticker.style.animation = 'none';
    ticker.innerHTML = `<span class="news-ticker-segment">${html}</span><span class="news-ticker-segment" aria-hidden="true">${html}</span>`;
    ticker.offsetHeight;
    ticker.style.animation = '';
}

function getTodayKey() {
    return new Date().toISOString().slice(0, 10);
}

function getPersistentCacheKey(context) {
    const userKey = state.myUserId || state.USER_DOC_NAME || 'anon';
    const tickerKey = context?.tickers?.length ? context.tickers.join(',') : 'market';
    const dayKey = context?.date || getTodayKey();
    const windowKey = context?.fromTs && context?.toTs ? `${context.fromTs}-${context.toTs}` : 'latest';
    return `pj:news:${NEWS_CACHE_VERSION}:${userKey}:${dayKey}:${tickerKey}:${windowKey}`;
}

function loadPersistentNewsCache(context) {
    try {
        const raw = localStorage.getItem(getPersistentCacheKey(context));
        if (!raw) return null;
        const payload = JSON.parse(raw);
        if (!payload || !payload.cachedAt || Date.now() - payload.cachedAt >= newsInterval() || !Array.isArray(payload.items)) return null;
        if (payload.degraded || !payload.items.length || payload.items.some((item) => !displayNewsTitle(item))) return null;
        return payload;
    } catch {
        return null;
    }
}

function savePersistentNewsCache(context, payload) {
    try {
        localStorage.setItem(getPersistentCacheKey(context), JSON.stringify({ ...payload, cachedAt: Date.now() }));
    } catch (error) {
        console.warn('[News] local cache skipped:', error);
    }
}

function getNYOffset(dateStr) {
    const nyStr = new Date(`${dateStr}T12:00:00`).toLocaleString('en-US', {
        timeZone: 'America/New_York',
        hour12: false,
        hour: '2-digit',
        timeZoneName: 'short',
    });
    return nyStr.includes('EDT') ? '-04:00' : '-05:00';
}

function parseTradeTs(timeStr, dateStr) {
    if (!timeStr || !dateStr) return 0;
    const full = String(timeStr).includes('-') ? String(timeStr) : `${dateStr} ${timeStr}`;
    const ts = Math.floor(new Date(full.replace(' ', 'T') + getNYOffset(dateStr)).getTime() / 1000);
    return Number.isFinite(ts) ? ts : 0;
}

function getSessionWindow(dateStr) {
    const offset = getNYOffset(dateStr);
    return {
        fromTs: Math.floor(new Date(`${dateStr}T04:00:00${offset}`).getTime() / 1000),
        toTs: Math.floor(new Date(`${dateStr}T20:00:00${offset}`).getTime() / 1000),
    };
}

function getLastSheetDayNewsContext(limit = 8) {
    const stores = [state.appData?.sheetRows, state.appData?.cumulativeSheetRows]
        .filter(store => store && typeof store === 'object');
    let latestDate = '';
    const latestRows = [];

    stores.forEach(store => {
        Object.values(store).forEach(byDay => {
            if (!byDay || typeof byDay !== 'object') return;
            Object.entries(byDay).forEach(([dateStr, rows]) => {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !Array.isArray(rows) || !rows.length) return;
                if (dateStr > latestDate) {
                    latestDate = dateStr;
                    latestRows.length = 0;
                }
                if (dateStr === latestDate) latestRows.push(...rows);
            });
        });
    });

    if (!latestDate || !latestRows.length) return null;

    const tickers = [];
    const seen = new Set();
    // Bottom rows are the latest additions in the connected spreadsheet.
    [...latestRows].reverse().forEach(row => {
        if (tickers.length >= limit) return;
        const raw = row?.symbol ?? row?.ticker ?? row?.sheet?.symbol ?? row?.sheet?.ticker;
        const ticker = String(raw || '').trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(ticker) || seen.has(ticker)) return;
        seen.add(ticker);
        tickers.push(ticker);
    });

    if (!tickers.length) return null;

    const timestamps = latestRows
        .map(row => parseTradeTs(row?.opened || row?.sheet?.opened || '', latestDate))
        .filter(ts => ts > 0);
    const session = getSessionWindow(latestDate);
    return {
        date: latestDate,
        tickers,
        fromTs: timestamps.length ? Math.max(session.fromTs, Math.min(...timestamps) - 120 * 60) : session.fromTs,
        toTs: timestamps.length ? Math.min(session.toTs, Math.max(...timestamps) + 120 * 60) : session.toTs,
        source: 'sheet',
    };
}

function getLastTradeDayNewsContext(limit = 8) {
    const sheetContext = getLastSheetDayNewsContext(limit);
    if (sheetContext) return sheetContext;

    const tickers = [];
    const seen = new Set();
    const rows = Object.entries(state.appData?.journal || {})
        .filter(([date, day]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Array.isArray(day?.trades) && day.trades.length > 0)
        .sort((a, b) => b[0].localeCompare(a[0]));

    const [latestDate, latestDay] = rows[0] || [];
    if (!latestDay || !latestDate) {
        return { date: getTodayKey(), tickers, fromTs: null, toTs: null };
    }

    const fromTrades = latestDay.trades.map((trade) => trade.symbol);
    const fromDay = Array.isArray(latestDay.traded_tickers) ? latestDay.traded_tickers : [];
    for (const raw of [...fromTrades, ...fromDay]) {
        const ticker = String(raw || '').trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(ticker) || seen.has(ticker)) continue;
        seen.add(ticker);
        tickers.push(ticker);
        if (tickers.length >= limit) break;
    }

    const timestamps = latestDay.trades
        .flatMap((trade) => [
            parseTradeTs(trade.opened, latestDate),
            parseTradeTs(trade.closed, latestDate),
        ])
        .filter((ts) => ts > 0);

    const session = getSessionWindow(latestDate);
    const fromTs = timestamps.length
        ? Math.max(session.fromTs, Math.min(...timestamps) - 120 * 60)
        : session.fromTs;
    const toTs = timestamps.length
        ? Math.min(session.toTs, Math.max(...timestamps) + 120 * 60)
        : session.toTs;

    return { date: latestDate, tickers, fromTs, toTs };
}

async function fetchDashboardNews(force = false) {
    const newsContext = getLastTradeDayNewsContext();
    const tickers = newsContext.tickers;
    const cacheKey = getPersistentCacheKey(newsContext);
    if (!force && _newsCache.payload && _newsCache.key === cacheKey && Date.now() - _newsCache.ts < newsInterval()) {
        return _newsCache.payload;
    }

    if (!force) {
        const cached = loadPersistentNewsCache(newsContext);
        if (cached) {
            _newsCache = { key: cacheKey, ts: cached.cachedAt, payload: cached };
            return cached;
        }
    }

    const qs = new URLSearchParams();
    if (tickers.length) qs.set('tickers', tickers.join(','));
    if (newsContext.fromTs && newsContext.toTs) {
        qs.set('fromTs', String(newsContext.fromTs));
        qs.set('toTs', String(newsContext.toTs));
    }
    if (force || resourcePolicy().autoAI) qs.set('ai', '1');
    const requestPath = `/api/news?${qs.toString()}`;
    const isLocalHost = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    if (isLocalHost) {
        throw new Error('News API недоступний на localhost (CORS). Відкрийте застосунок на production-домені.');
    }

    let response = await fetchWithSession(requestPath);
    if (response.status === 404) {
        response = await fetchWithSession(`${NEWS_PROXY_FALLBACK}?${qs.toString()}`);
    }

    // Backend degraded mode: avoid repeated failing requests on server 5xx.
    if (!response.ok && response.status >= 500) {
        const degraded = {
            items: [],
            tickers,
            newsWindow: { matched: 0 },
            degraded: true,
        };
        return degraded;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.message || `News API error ${response.status}`);

    const translated = await translateNewsPayload(data, force || resourcePolicy().autoAI);
    _newsCache = { key: cacheKey, ts: Date.now(), payload: translated };
    // A temporary AI credential/provider failure must be retried on a later
    // visit, not stored as an empty feed across page reloads.
    if (!translated?.translationPending && !translated?.degraded && translated?.items?.length) savePersistentNewsCache(newsContext, translated);
    return translated;
}

async function attachMachineUkrainianTitles(items) {
    if (items.every((item) => cleanNewsDisplayTitle(item?.titleUk))) return items;
    try {
        const filled = await fillUkrainianHeadlines(items);
        return filled.map((item) => {
            const titleUk = cleanNewsDisplayTitle(item.titleUk);
            return titleUk ? { ...item, titleUk } : { ...item, titleUk: '' };
        });
    } catch (error) {
        console.warn('[News] machine translation failed:', error);
        return items;
    }
}

async function translateNewsPayload(payload, allowAI = true) {
    const items = Array.isArray(payload?.items) ? payload.items.slice(0, 24) : [];
    if (!items.length) return payload;
    const prepared = await attachMachineUkrainianTitles(items);
    if (prepared.every((item) => cleanNewsDisplayTitle(item?.titleUk))) return { ...payload, items: prepared };
    if (!allowAI) return { ...payload, items: prepared };
    if (payload?.translation?.ok === false) {
        const reason = String(payload.translation.reason || 'unknown reason');
        console.info('[News] server translation unavailable; feed continues in background mode:', reason);
        // The browser uses the same configured AI credentials. If the server has
        // already rejected that credential, do not repeat the slow doomed call.
        if (/api key not valid|invalid api key|unauthorized|forbidden|\b401\b|\b403\b/i.test(reason)) {
            return {
                ...payload,
                items: prepared,
                translationPending: true,
            };
        }
    }

    try {
        const key = getGeminiKeys()[0];
        if (!key) throw new Error('AI translation unavailable');

        const source = prepared.map((item, index) => ({
            index,
            section: item.section || 'general',
            tickers: Array.isArray(item.related) ? item.related.slice(0, 4) : [],
            datetime: item.datetime || null,
            title: String(item.title || '').slice(0, 240),
            summary: String(item.summary || '').slice(0, 420),
        }));
        const text = await callNewsAI(key, {
            systemInstruction: {
                parts: [{
                    text: [
                        'Ти редактор трейдингової live-стрічки.',
                        'Для кожної новини зроби короткий український рядок до 125 символів.',
                        'Мова відповіді: тільки українська. Англійською можна залишати лише тикери, назви компаній, FDA/SEC та сталі абревіатури.',
                        'Для general: передай суть новини без зайвих деталей.',
                        'Для tickers: це catalyst tape навколо пампу/угоди. Пиши причину руху, а не факт що акція росте.',
                        'Шукай конкретику: фаза дослідження, FDA, trial data, offering, earnings, guidance, downgrade, merger, contract, lawsuit.',
                        'Збережи тикери, час, назви компаній, цифри і фази. Не вигадуй фактів, яких немає у title/summary.',
                        'Ніколи не пиши "новина без каталізатора", "без каталізатора", "без точного catalyst" або схожі службові фрази. Якщо каталізатор неясний, стисло перекажи реальний заголовок.',
                        'Не починай рядки словами «Ринок:», «Подія:», «Технології:» або іншими службовими категоріями.',
                        'Кожен рядок має бути природною завершеною українською новиною, а не англійським заголовком з українським префіксом.',
                        'Відповідай тільки JSON масивом рядків у тому самому порядку.',
                    ].join(' '),
                }],
            },
            contents: [{ parts: [{ text: JSON.stringify(source) }] }],
        });

        const match = text.match(/\[[\s\S]*\]/);
        const translated = match ? JSON.parse(match[0]) : [];
        if (!Array.isArray(translated) || translated.length !== prepared.length) throw new Error('AI returned an incomplete news translation');

        const invalidIndexes = translated
            .map((value, index) => cleanNewsDisplayTitle(value) ? -1 : index)
            .filter((index) => index >= 0);
        if (invalidIndexes.length) {
            const repairSource = invalidIndexes.map((index) => source[index]);
            const repairText = await callNewsAI(key, {
                systemInstruction: { parts: [{ text: 'Переклади кожну новину природною українською. Не залишай англійських речень і не додавай префікс «Ринок:». Збережи назви компаній, тікери та цифри. Поверни лише JSON масив рядків у тому самому порядку.' }] },
                contents: [{ parts: [{ text: JSON.stringify(repairSource) }] }],
            });
            const repairMatch = repairText.match(/\[[\s\S]*\]/);
            const repaired = repairMatch ? JSON.parse(repairMatch[0]) : [];
            if (Array.isArray(repaired) && repaired.length === invalidIndexes.length) {
                invalidIndexes.forEach((sourceIndex, repairIndex) => { translated[sourceIndex] = repaired[repairIndex]; });
            }
        }

        if (translated.some((value) => !cleanNewsDisplayTitle(value))) throw new Error('AI translation quality check failed');

        return {
            ...payload,
            items: prepared.map((item, index) => ({
                ...item,
                titleUk: cleanNewsDisplayTitle(translated[index]) || cleanNewsDisplayTitle(item.titleUk),
            })),
        };
    } catch (error) {
        console.warn('[News] quality translation failed:', error);
        return {
            ...payload,
            items: prepared,
            translationPending: prepared.some((item) => !cleanNewsDisplayTitle(item?.titleUk)),
        };
    }
}

function displayNewsTitle(item) {
    return cleanNewsDisplayTitle(item?.titleUk);
}

function cleanNewsDisplayTitle(value) {
    const title = String(value || '')
        .replace(/\s+/g, ' ')
        .replace(/^[\s"'“”'`-]+|[\s"'“”'`-]+$/g, '')
        .replace(/^новин[а-яіїєґ\s-]*без\s+(точного\s+)?(каталізатора|каталiзатора|catalyst)\s*:?\s*/i, '')
        .replace(/^без\s+(точного\s+)?(каталізатора|каталiзатора|catalyst)\s*:?\s*/i, '')
        .replace(/^no\s+(clear\s+)?catalyst\s*:?\s*/i, '')
        .replace(/^news\s+without\s+(a\s+)?catalyst\s*:?\s*/i, '')
        .replace(/^ринок\s*:\s*(?:[^:]{1,40}:\s*)?/i, '')
        .trim();

    if (!title || isLowValueCatalystTitle(title) || isLikelyUntranslatedEnglish(title) || !isUkrainianHeadline(title)) return '';
    return title.slice(0, 140);
}

function hasCyrillic(text) {
    return /[А-Яа-яІіЇїЄєҐґ]/.test(String(text || ''));
}

function isLikelyUntranslatedEnglish(title) {
    const text = String(title || '').trim();
    if (!text || hasCyrillic(text)) return false;
    const latinLetters = (text.match(/[A-Za-z]/g) || []).length;
    if (latinLetters < 12) return false;
    const words = text.toLowerCase().match(/[a-z]{3,}/g) || [];
    const englishHits = words.filter((word) => (
        /^(the|and|for|with|from|after|before|shares|stock|stocks|market|company|announces|reports|launches|prices|offering|earnings|revenue|guidance|approval|trial|study|data|contract|agreement|acquisition|merger|investigation|lawsuit|downgrade|upgrade|target|why|what|today)$/.test(word)
    )).length;
    return englishHits >= 2 || words.length >= 5;
}

function isLowValueCatalystTitle(title) {
    const text = String(title || '').toLowerCase();
    return /новин[а-яіїєґ\s-]*(без|нема).{0,32}(катал|catalyst)/i.test(text) ||
        /без\s+(точного\s+)?(каталізатора|каталiзатора|catalyst)/i.test(text) ||
        /no\s+(clear\s+)?catalyst/i.test(text) ||
        /news\s+without\s+(a\s+)?catalyst/i.test(text);
}

function formatNewsTime(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('uk-UA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function renderLiveNewsModalList(items = _visibleNewsItems) {
    const list = document.getElementById('live-news-list');
    if (!list) return;

    if (!items.length) {
        list.innerHTML = '<div class="live-news-empty">Поки немає новин у live-стрічці.</div>';
        return;
    }

    list.innerHTML = items.map((item) => {
        const related = Array.isArray(item.related) && item.related.length
            ? `<span class="live-news-related">${sanitizeHTML(item.related.slice(0, 4).join(', '))}</span>`
            : '';
        const time = formatNewsTime(item.datetime);
        const source = item.source ? sanitizeHTML(item.source) : '';
        const meta = [source, time].filter(Boolean).join(' • ');
        const title = sanitizeHTML(displayNewsTitle(item));
        if (!title) return '';
        const summaryText = hasCyrillic(item.summary) ? String(item.summary).slice(0, 260) : '';
        const summary = summaryText ? `<p>${sanitizeHTML(summaryText)}</p>` : '';
        const url = safeExternalUrl(item.url);

        return `
            <a class="live-news-item" href="${sanitizeHTML(url)}" target="_blank" rel="noopener noreferrer">
                <div class="live-news-item-top">
                    ${related}
                    ${meta ? `<span class="live-news-meta">${sanitizeHTML(meta)}</span>` : ''}
                </div>
                <strong>${title}</strong>
                ${summary}
            </a>
        `;
    }).filter(Boolean).join('');
}

export function openLiveNewsModal() {
    const modal = document.getElementById('live-news-modal');
    if (!modal) return;
    renderLiveNewsModalList();
    modal.style.display = 'flex';
}

export function closeLiveNewsModal() {
    const modal = document.getElementById('live-news-modal');
    if (modal) modal.style.display = 'none';
}

function renderTickerNews(payload) {
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const tickers = Array.isArray(payload?.tickers) ? payload.tickers : [];

    if (!items.length) {
        _visibleNewsItems = [];
        setTickerHTML('', false);
        return;
    }

    const generalItems = items.filter((item) => item.section === 'general' && displayNewsTitle(item)).slice(0, 6);
    const tickerItems = items.filter((item) => item.section !== 'general' && displayNewsTitle(item)).slice(0, 8);
    const orderedItems = [...generalItems, ...tickerItems];
    _visibleNewsItems = orderedItems;
    if (document.getElementById('live-news-modal')?.style.display === 'flex') {
        renderLiveNewsModalList(orderedItems);
    }
    const windowMatched = Number(payload?.newsWindow?.matched) || 0;
    const tickerLabel = tickers.length
        ? `${windowMatched ? 'Памп-вікно' : 'Останні тікери'}: ${sanitizeHTML(tickers.join(', '))}`
        : 'Останні тікери';

    const html = orderedItems.map((item, index) => {
        const beforeTickerLabel = index === generalItems.length && tickerItems.length;
        const label = index === 0
            ? '<strong>Загальні</strong><span class="news-ticker-sep">•</span>'
            : beforeTickerLabel
                ? `<strong>${tickerLabel}</strong><span class="news-ticker-sep">•</span>`
                : '';
        const related = Array.isArray(item.related) && item.related.length
            ? `[${sanitizeHTML(item.related.slice(0, 3).join(','))}] `
            : '';
        const time = formatNewsTime(item.datetime);
        const title = sanitizeHTML(displayNewsTitle(item));
        const suffix = time ? ` (${sanitizeHTML(time)})` : '';
        return `${label}<a href="${sanitizeHTML(safeExternalUrl(item.url))}" target="_blank" rel="noopener noreferrer">${related}${title}${suffix}</a>`;
    }).join('<span class="news-ticker-sep">•</span>');

    setTickerHTML(html);
}

export async function renderDashboardNews(options = {}) {
    const ticker = document.getElementById('news-ticker-text');
    if (!ticker) return;
    const force = !!options.force;

    if (!_newsPromise || force) {
        setTickerHTML('', false);
        _newsPromise = fetchDashboardNews(force);
    }

    const request = _newsPromise;

    try {
        const payload = await request;
        renderTickerNews(payload);
    } catch (error) {
        console.warn('[News]', error?.message || error);
        setTickerHTML('', false);
    } finally {
        if (_newsPromise === request) _newsPromise = null;
    }
}

export function refreshDashboardNews() {
    _newsPromise = null;
    _newsCache = { key: '', ts: 0, payload: null };
    return renderDashboardNews({ force: true });
}

export async function refreshLiveNewsModal() {
    const button = document.getElementById('live-news-refresh');
    const list = document.getElementById('live-news-list');
    if (button) {
        button.disabled = true;
        button.classList.add('is-loading');
    }
    if (list) {
        list.innerHTML = '<div class="live-news-empty">Оновлюємо live-стрічку...</div>';
    }
    try {
        await refreshDashboardNews();
    } finally {
        if (button) {
            button.disabled = false;
            button.classList.remove('is-loading');
        }
    }
}
