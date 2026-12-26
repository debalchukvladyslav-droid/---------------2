import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJournalSnapshot } from '../js/data_sync_snapshot.js';
import { createDataSyncEngine } from '../js/data_sync_engine.js';

const uuid = (index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

function mockClient({ days, trades, cap = 37, tradeErrorAt = 0, repeatTradePage = false } = {}) {
    const calls = [];
    let tradePages = 0;
    const client = { from(table) {
        const filters = [], orders = [];
        let limit = 0, cursor = '';
        const query = {
            select() { return this; },
            eq(field, value) { filters.push((row) => row[field] === value); return this; },
            is(field, value) { filters.push((row) => (row[field] ?? null) === value); return this; },
            gt(field, value) { filters.push((row) => row[field] > value); return this; },
            order(field) { orders.push(field); return this; },
            limit(value) { limit = value; return this; },
            or(value) { cursor = value; return this; },
            abortSignal(signal) { this.signal = signal; return this; },
            then(resolve, reject) {
                calls.push({ table, orders, cursor, limit });
                if (table === 'trades' && ++tradePages === tradeErrorAt) {
                    return Promise.resolve({ data: null, error: Object.assign(new Error('trade inventory unavailable'), { status: 503 }) }).then(resolve, reject);
                }
                let rows = (table === 'journal_days' ? days : trades).filter((row) => filters.every((filter) => filter(row)));
                rows = [...rows].sort((a, b) => {
                    for (const field of orders) { if (a[field] !== b[field]) return a[field] < b[field] ? -1 : 1; }
                    return 0;
                });
                if (cursor && !repeatTradePage) {
                    const match = /^trade_date\.gt\.([^,]+),and\(trade_date\.eq\.([^,]+),id\.gt\.([^\)]+)\)$/.exec(cursor);
                    assert.ok(match, 'A complete, sanitized compound cursor is required');
                    assert.equal(match[1], match[2]);
                    rows = rows.filter((row) => row.trade_date > match[1] || (row.trade_date === match[1] && row.id > match[3]));
                }
                return Promise.resolve({ data: rows.slice(0, Math.min(limit, cap)), error: null }).then(resolve, reject);
            },
        };
        return query;
    } };
    return { client, calls };
}

function fixture(count = 5205) {
    const days = ['2099-11-11', '2099-11-13', '2099-11-14'].map((trade_date) => ({ user_id: 'owner', trade_date, daily_metrics: { trades: [] } }));
    const trades = Array.from({ length: count }, (_, index) => ({
        user_id: 'owner', id: uuid(index + 1), trade_date: index === count - 1 ? '2099-11-12' : '2099-11-11',
        version: 1, payload: { symbol: `QA${index}`, net: 1 }, deleted_at: null,
    }));
    // A foreign and a deleted row must remain outside the owner's inventory.
    trades.push({ ...trades[0], id: uuid(count + 1), user_id: 'foreign' }, { ...trades[0], id: uuid(count + 2), deleted_at: '2099-11-12' });
    return { days, trades };
}

test('snapshot reads over 5000 trades even when the server returns short pages', async () => {
    const data = fixture();
    const { client, calls } = mockClient({ ...data, cap: 37 });
    const rows = await loadJournalSnapshot(client, 'owner');
    const allTrades = rows.flatMap((row) => row.daily_metrics?.trades || []);
    assert.equal(allTrades.length, 5205);
    assert.equal(new Set(allTrades.map((trade) => trade.id)).size, 5205);
    assert.equal(rows.find((row) => row.trade_date === '2099-11-12').daily_metrics.trades.length, 1);
    assert.ok(calls.filter((call) => call.table === 'trades').length > 100);
    assert.ok(calls.filter((call) => call.table === 'trades').every((call) => call.orders.join(',') === 'trade_date,id'));
});

test('a server day-page cap does not discard the rest of the journal', async () => {
    const { client } = mockClient({ ...fixture(1), cap: 2 });
    const rows = await loadJournalSnapshot(client, 'owner');
    assert.deepEqual(rows.map((row) => row.trade_date).sort(), ['2099-11-11', '2099-11-12', '2099-11-13', '2099-11-14']);
});

test('an interrupted trade inventory cannot replace the previous cached snapshot', async () => {
    const { client } = mockClient({ ...fixture(10), cap: 3, tradeErrorAt: 2 });
    let replacements = 0;
    const engine = createDataSyncEngine({
        transport: { metadata: async () => ({ epoch: 1, cursor: 10 }), snapshot: () => loadJournalSnapshot(client, 'owner') },
        store: { replaceServerSnapshot: async () => { replacements++; } }, schedule: () => 1, cancel() {},
    });
    engine.start('owner');
    try {
        await assert.rejects(engine.refreshSnapshot(), /trade inventory unavailable/);
        assert.equal(replacements, 0);
    } finally { engine.stop(); }
});

test('a non-advancing trade cursor fails instead of looping or returning partial data', async () => {
    const { client, calls } = mockClient({ ...fixture(5), cap: 2, repeatTradePage: true });
    await assert.rejects(loadJournalSnapshot(client, 'owner'), { code: 'INVALID_SYNC_RESPONSE' });
    assert.equal(calls.filter((call) => call.table === 'trades').length, 2);
});

test('snapshot request timeout aborts the fetch and remains retryable', async () => {
    let signal;
    const query = {
        select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
        abortSignal(value) { signal = value; return this; },
        then(resolve, reject) {
            return new Promise((done) => signal.addEventListener('abort', () => done({
                data: null, error: Object.assign(new Error('Request aborted'), { name: 'AbortError' }),
            }), { once: true })).then(resolve, reject);
        },
    };
    await assert.rejects(loadJournalSnapshot({ from: () => query }, 'owner', { timeoutMs: 1 }), { code: 'ABORT' });
    assert.equal(signal.aborted, true);
});
