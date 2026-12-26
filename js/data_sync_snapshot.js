import { journalDaysWithTradeRows, syncError } from './data_sync_core.js';

async function readPage(buildQuery, timeoutMs) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const { data, error } = await buildQuery().abortSignal(controller.signal);
        if (error) throw error;
        if (!Array.isArray(data)) throw syncError('Неповна відповідь бази під час завантаження журналу.', 'INVALID_SYNC_RESPONSE');
        return data;
    } catch (error) {
        if (error?.name === 'AbortError' || /abort/i.test(String(error?.message || error?.details || ''))) {
            throw syncError('Запит до бази перервано. Його буде повторено.', 'ABORT');
        }
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}

// A short page is not proof of completion: PostgREST can impose a lower limit
// than the client requested. Continue by a unique cursor until an empty page.
export async function loadJournalSnapshot(client, userId, { timeoutMs = 25000, dayPageSize = 40, tradePageSize = 200 } = {}) {
    const days = [];
    let afterDate = '';
    for (;;) {
        const page = await readPage(() => {
            let query = client.from('journal_days').select('*').eq('user_id', userId)
                .order('trade_date', { ascending: true }).limit(dayPageSize);
            if (afterDate) query = query.gt('trade_date', afterDate);
            return query;
        }, timeoutMs);
        if (!page.length) break;
        const next = String(page.at(-1)?.trade_date || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(next) || next <= afterDate) {
            throw syncError('Не вдалося завантажити повний журнал.', 'INVALID_SYNC_RESPONSE');
        }
        days.push(...page);
        afterDate = next;
    }

    const trades = [];
    let after = null;
    for (;;) {
        const page = await readPage(() => {
            let query = client.from('trades').select('id, trade_date, version, payload, deleted_at')
                .eq('user_id', userId).is('deleted_at', null)
                .order('trade_date', { ascending: true }).order('id', { ascending: true }).limit(tradePageSize);
            if (after) query = query.or(`trade_date.gt.${after.date},and(trade_date.eq.${after.date},id.gt.${after.id})`);
            return query;
        }, timeoutMs);
        if (!page.length) break;
        const last = page.at(-1);
        const next = { date: String(last?.trade_date || ''), id: String(last?.id || '') };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(next.date) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(next.id)
            || (after && (next.date < after.date || (next.date === after.date && next.id <= after.id)))) {
            throw syncError('Не вдалося завантажити повний список угод.', 'INVALID_SYNC_RESPONSE');
        }
        trades.push(...page);
        after = next;
    }
    // Only return after both inventories are complete. The sync engine can then
    // replace its cache atomically; a late error leaves the existing cache intact.
    return journalDaysWithTradeRows(days, trades);
}
