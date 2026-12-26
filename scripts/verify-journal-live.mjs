// Explicit live check for a user-approved, isolated QA trader. Ordinary tests
// never invoke this script. No service key, restore, delete or foreign writes.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';
import * as store from '../js/local_data_store.js';
import { createDataSyncEngine } from '../js/data_sync_engine.js';
import { loadJournalSnapshot } from '../js/data_sync_snapshot.js';
import { publicSupabaseConfig } from './verify-deployment-schema.mjs';

const fixtureArg = process.argv.find((arg) => arg.startsWith('--fixture='))?.slice(10);
if (!fixtureArg) throw new Error('Provide --fixture=.recovery/<approved-QA-account>.json');
const fixturePath = resolve(fixtureArg);
if (!fixturePath.startsWith(resolve('.recovery') + sep)) throw new Error('QA credentials must stay in the ignored .recovery directory');
const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
assert.match(fixture.nick, /^qa_journal_\d{8}$/);
assert.match(fixture.email, /^qa-journal-\d{8}@example\.invalid$/);
assert.match(fixture.owner, /^[0-9a-f-]{36}$/i);
const config = publicSupabaseConfig(await readFile('config.js', 'utf8'));
assert.equal(new URL(fixture.url).origin, new URL(config.url).origin, 'Fixture belongs to another project');
const writeEnabled = process.argv.includes('--write-test-day');
const date = '2099-11-11';
const prefix = 'QA journal verification: ';
const runId = randomUUID();
const reportPath = '.recovery/journal-live-result.json';
const report = {
    startedAt: new Date().toISOString(),
    account: fixture.nick, date, writesEnabled: writeEnabled,
    layers: { server: 'live Supabase', clientStore: 'fake-indexeddb in Node', browser: 'not exercised' },
    checks: [], requests: [],
};
let token = config.key;
let engine;
let online = true;
let session;
const check = (name) => report.checks.push(name);
const scrub = (value) => String(value || '').replaceAll(fixture.password, '[redacted]').replaceAll(fixture.email, '[QA account]');

async function request(path, { method = 'GET', body, bearer = token, signal } = {}) {
    const started = performance.now();
    const response = await fetch(`${config.url}${path}`, {
        method, headers: { apikey: config.key, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: signal || AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => null);
    report.requests.push({ path: path.split('?')[0], method, status: response.status, ms: Math.round(performance.now() - started) });
    if (!response.ok) throw new Error(`${path.split('?')[0]} HTTP ${response.status}: ${scrub(data?.code || data?.error_code || data?.message || data?.msg || 'request failed')}`);
    return data;
}
const rpc = (name, body) => request(`/rest/v1/rpc/${name}`, { method: 'POST', body });
const signIn = (email) => request('/auth/v1/token?grant_type=password', {
    method: 'POST', bearer: config.key, body: { email, password: fixture.password },
});
const wire = (operation) => Object.fromEntries(['operationId', 'userId', 'domain', 'entityId', 'baseVersion', 'epoch', 'patch', 'base'].map((key) => [key, operation[key]]));
// Minimal read-only PostgREST adapter lets the production snapshot loader run
// against live data in Node without importing the browser's CDN SDK.
const liveClient = { from(table) {
    assert.ok(['journal_days', 'trades'].includes(table));
    const parameters = new URLSearchParams();
    const orders = [];
    let signal;
    let ownerFiltered = false;
    return {
        select(fields) { parameters.set('select', fields); return this; },
        eq(field, value) {
            if (field === 'user_id') { assert.equal(value, fixture.owner); ownerFiltered = true; }
            parameters.set(field, `eq.${value}`); return this;
        },
        gt(field, value) { parameters.set(field, `gt.${value}`); return this; },
        is(field, value) { parameters.set(field, `is.${value}`); return this; },
        order(field, options) { orders.push(`${field}.${options?.ascending === false ? 'desc' : 'asc'}`); return this; },
        limit(value) { parameters.set('limit', String(value)); return this; },
        or(filters) { parameters.set('or', `(${filters})`); return this; },
        abortSignal(value) { signal = value; return this; },
        then(resolve, reject) {
            assert.ok(ownerFiltered, 'Snapshot reads must be owner-scoped');
            parameters.set('order', orders.join(','));
            return request(`/rest/v1/${table}?${parameters}`, { signal }).then((data) => ({ data, error: null })).then(resolve, reject);
        },
    };
} };
const transport = {
    metadata: (user) => rpc('get_data_sync_state', { p_user_id: user }),
    snapshot: (user) => {
        assert.equal(user, fixture.owner);
        return loadJournalSnapshot(liveClient, user);
    },
    pull: (user, cursor) => rpc('pull_data_changes', { p_user_id: user, p_cursor: cursor, p_limit: 2 }),
    apply: (user, operations, atomic) => {
        assert.equal(user, fixture.owner);
        assert.ok(operations.every((operation) => operation.userId === fixture.owner && operation.domain === 'journal' && operation.entityId === date));
        return rpc('apply_data_operations', { p_operations: operations, p_atomic: atomic });
    },
    resolveConflict: (_user, id, resolution) => rpc('resolve_data_conflict', { p_conflict_id: id, p_resolution: resolution }),
};
const newEngine = () => createDataSyncEngine({ store, transport, online: () => online, conflictPolicy: 'local',
    schedule: () => 1, cancel() {}, lock: async (_user, run) => run() });
const readTestDay = async () => (await transport.snapshot(fixture.owner)).find((row) => row.trade_date === date);

try {
    const email = await rpc('login_email_for_nick', { target_nick: fixture.nick });
    assert.equal(email, fixture.email);
    session = await signIn(email);
    assert.equal(session.user.id, fixture.owner);
    token = session.access_token;
    check('Nickname login resolves to the isolated QA account');
    const profiles = await request(`/rest/v1/profiles?id=eq.${fixture.owner}&select=id,nick,role,settings`);
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].nick, fixture.nick);
    assert.equal(profiles[0].role, 'trader');
    assert.equal(profiles[0].settings?.account_approved, true);
    check('Approved trader profile is accessible through its own session');
    const metadata = await transport.metadata(fixture.owner);
    assert.ok(metadata.epoch != null);
    check('Real synchronization state is available');
    await transport.snapshot(fixture.owner);
    check('Production snapshot paginator reads the real journal and trades endpoints');
    await liveClient.from('trades').select('id').eq('user_id', fixture.owner)
        .order('trade_date', { ascending: true }).order('id', { ascending: true }).limit(1)
        .or(`trade_date.gt.${date},and(trade_date.eq.${date},id.gt.00000000-0000-0000-0000-000000000000)`);
    check('Real PostgREST accepts the stable compound trade cursor');

    if (writeEnabled) {
        const initialRows = await transport.snapshot(fixture.owner);
        assert.ok(initialRows.every((row) => row.trade_date === date && String(row.notes || '').startsWith(prefix)), 'Unexpected journal data: refusing to write this account');
        const before = initialRows.find((row) => row.trade_date === date);
        Object.assign(globalThis, { indexedDB, IDBKeyRange });
        await store.saveSyncMetadata(fixture.owner, { ...metadata, initialized: true });
        await store.cacheJournalRows(fixture.owner, initialRows);
        const firstNote = `${prefix}${runId} local/offline`;
        await store.commitLocalChanges(fixture.owner, [{ domain: 'journal', entityId: date, value: {
            ...(before || {}), notes: firstNote, pnl: 123.45, kf: 1.25,
            daily_metrics: { ...(before?.daily_metrics || {}), demoTrading: true, trades: [] },
        } }]);
        assert.equal((await store.readCachedDay(fixture.owner, date)).row.notes, firstNote);
        await store.closeLocalDataStore();
        assert.equal((await store.readCachedDay(fixture.owner, date)).row.notes, firstNote);
        assert.ok((await store.listDataOperations(fixture.owner)).length > 0);
        check('Local draft and pending queue survive closing and reopening the client store');
        online = false;
        engine = newEngine(); engine.start(fixture.owner);
        const requestsBeforeOffline = report.requests.length;
        await engine.sync();
        await assert.rejects(engine.flush(), { code: 'OFFLINE' });
        assert.equal(report.requests.length, requestsBeforeOffline);
        assert.equal((await readTestDay())?.notes, before?.notes);
        check('Offline synchronization keeps the draft queued without sending requests');
        online = true;
        await engine.flush();
        let remote = await readTestDay();
        assert.equal(remote.notes, firstNote);
        assert.equal(Number(remote.pnl), 123.45);
        assert.equal(Number(remote.kf), 1.25);
        assert.equal((await store.listDataOperations(fixture.owner)).length, 0);
        check('Reconnect sends notes, PnL and KF to the real server and empties the queue');

        const independentSession = await signIn(fixture.email);
        assert.equal(independentSession.user.id, fixture.owner);
        const readAgain = await request(`/rest/v1/journal_days?user_id=eq.${fixture.owner}&trade_date=eq.${date}&select=notes,pnl,kf`, { bearer: independentSession.access_token });
        assert.equal(readAgain[0].notes, firstNote);
        check('A separate authenticated session reads the persisted values');

        const duplicateNote = `${prefix}${runId} duplicate delivery`;
        const cached = await store.readCachedDay(fixture.owner, date);
        await store.commitLocalChanges(fixture.owner, [{ domain: 'journal', entityId: date, value: { ...cached.row, notes: duplicateNote } }]);
        const operations = await store.listDataOperations(fixture.owner);
        assert.equal(operations.length, 1);
        const firstDelivery = await transport.apply(fixture.owner, operations.map(wire), false);
        assert.equal(firstDelivery.results[0].status, 'applied');
        const duplicate = await transport.apply(fixture.owner, operations.map(wire), false);
        assert.equal(duplicate.results[0].status, 'duplicate');
        await engine.flush();
        assert.equal((await store.listDataOperations(fixture.owner)).length, 0);
        check('Retry after a lost response is idempotent and the client acknowledges the duplicate');

        const base = await store.readCachedDay(fixture.owner, date);
        const conflictNote = `${prefix}${runId} local note with remote PnL`;
        await store.commitLocalChanges(fixture.owner, [{ domain: 'journal', entityId: date, value: { ...base.row, notes: conflictNote } }]);
        const changedRemotely = await transport.apply(fixture.owner, [{ operationId: randomUUID(), userId: fixture.owner,
            domain: 'journal', entityId: date, baseVersion: base.version, epoch: metadata.epoch,
            base: base.row, patch: { pnl: 345.67 },
        }], false);
        assert.equal(changedRemotely.results[0].status, 'applied');
        await engine.flush();
        remote = await readTestDay();
        assert.equal(remote.notes, conflictNote);
        assert.equal(Number(remote.pnl), 345.67);
        assert.equal((await store.listDataOperations(fixture.owner)).length, 0);
        check('Local note and a concurrent remote PnL edit are both preserved');
        report.testDataRetained = true;
    }
    report.passed = true;
} catch (error) {
    report.passed = false;
    report.error = scrub(error.message);
    process.exitCode = 1;
} finally {
    engine?.stop();
    await store.closeLocalDataStore();
    await mkdir('.recovery', { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed: report.passed, checks: report.checks, error: report.error, reportPath }, null, 2));
}
