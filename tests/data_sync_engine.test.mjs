import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataSyncEngine } from '../js/data_sync_engine.js';
import { withoutUnloadedWipes } from '../js/data_sync_core.js';

test('a settings patch cannot delete a collection that was already filled', () => {
    const cleaned = withoutUnloadedWipes(
        { tickers: { AAPL: { name: 'Apple' } }, theme: 'dark' },
        { tickers: { AAPL: null }, theme: 'light' },
    );
    assert.deepEqual(cleaned, { theme: 'light' });
});

test('later edits of a conflicted entity are not sent before resolution', async () => {
    const queue = [1, 2].map(n => ({ operationId: String(n), userId: 'owner', domain: 'journal', entityId: '2026-09-15', status: 'pending' }));
    const sent = [];
    const engine = createDataSyncEngine({
        store: {
            readSyncMetadata: async () => ({ epoch: 1, cursor: 0 }),
            listDataOperations: async () => queue,
            applyRemoteChanges: async () => ({ changed: [] }),
            acknowledgeOperations: async (_user, results) => {
                for (const result of results) queue.find(op => op.operationId === result.operationId).status = result.status;
                return [];
            },
        },
        transport: {
            pull: async () => ({ epoch: 1, cursor: 0, changes: [] }),
            apply: async (_user, operations) => {
                sent.push(...operations.map(op => op.operationId));
                return { results: operations.map(op => ({ operationId: op.operationId, status: 'conflict' })) };
            },
        },
        lock: async (_user, run) => run(),
        schedule: () => 1, cancel: () => {},
    });
    engine.start('owner');
    await assert.rejects(engine.flush(), { code: 'SYNC_CONFLICT' });
    assert.deepEqual(sent, ['1']);
    assert.equal(queue[1].status, 'pending');
    engine.stop();
});

test('local-first policy automatically rebases a conflicting edit and sends it again', async () => {
    let queue = [{ operationId: 'first', userId: 'owner', domain: 'settings', entityId: 'owner', status: 'pending', epoch: 1 }];
    const sent = [];
    const audit = [];
    const engine = createDataSyncEngine({
        store: {
            readSyncMetadata: async () => ({ epoch: 1, cursor: 0 }),
            listDataOperations: async () => queue,
            applyRemoteChanges: async () => ({ changed: [] }),
            acknowledgeOperations: async (_user, results) => {
                for (const result of results) {
                    const operation = queue.find(item => item.operationId === result.operationId);
                    if (!operation) continue;
                    if (result.status === 'conflict') operation.status = 'conflict';
                    else queue = queue.filter(item => item.operationId !== result.operationId);
                }
                return [];
            },
            resolveDataOperation: async (_user, operationId) => {
                queue = queue.filter(item => item.operationId !== operationId);
                const replacement = { operationId: 'rebased', userId: 'owner', domain: 'settings', entityId: 'owner', status: 'pending', epoch: 1 };
                queue.push(replacement);
                return { conflictId: 'audit-id', change: { domain: 'settings', entityId: 'owner', record: { value: { screenMeta: {} } } } };
            },
        },
        transport: {
            pull: async () => ({ epoch: 1, cursor: 0, changes: [] }),
            apply: async (_user, operations) => {
                sent.push(...operations.map(operation => operation.operationId));
                return { results: operations.map(operation => ({ operationId: operation.operationId,
                    status: operation.operationId === 'first' ? 'conflict' : 'applied', conflictId: 'audit-id' })) };
            },
            resolveConflict: async (_user, conflictId, resolution) => { audit.push([conflictId, resolution]); },
        },
        conflictPolicy: 'local', lock: async (_user, run) => run(), schedule: () => 1, cancel: () => {},
    });
    engine.start('owner');
    await engine.flush();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(sent, ['first', 'rebased']);
    assert.deepEqual(audit, [['audit-id', 'local']]);
    assert.deepEqual(queue, []);
    engine.stop();
});

test('an idle sync waits five minutes instead of polling continuously', async () => {
    let scheduled;
    const engine = createDataSyncEngine({
        store: {
            readSyncMetadata: async () => ({ epoch: 1, cursor: 0, initialized: true }),
            listDataOperations: async () => [],
            applyRemoteChanges: async () => ({ changed: [] }),
        },
        transport: { pull: async () => ({ epoch: 1, cursor: 0, changes: [], hasMore: false }) },
        lock: async (_user, run) => run(),
        schedule: (_callback, delay) => { scheduled = delay; return 1; },
        cancel: () => {},
    });
    engine.start('owner');
    await engine.sync();
    assert.equal(scheduled, 300000);
    engine.stop();
});

test('hidden tabs skip idle reads but still process explicit activity, offline drafts do not spin', async () => {
    let next, delay, pulls = 0;
    let online = true;
    const engine = createDataSyncEngine({
        visible: () => false, online: () => online,
        store: {
            readSyncMetadata: async () => ({ epoch: 1, cursor: 0, initialized: true }),
            listDataOperations: async () => online ? [] : [{ status: 'pending' }],
            applyRemoteChanges: async () => ({ changed: [] }),
        },
        transport: { pull: async () => { pulls++; return { epoch: 1, cursor: 0, changes: [] }; } },
        lock: async (_user, run) => run(),
        schedule: (cb, ms) => { next = cb; delay = ms; return 1; },
        cancel() {},
    });
    engine.start('owner');
    await engine.sync();
    next();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pulls, 1);
    assert.equal(delay, 300000);
    engine.notify();
    assert.equal(delay, 100);
    next();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pulls, 2);
    online = false;
    await engine.sync();
    assert.equal(delay, 300000);
    assert.equal(pulls, 2);
    engine.stop();
});

test('quota limits preserve edits and pause automatic retries while allowing a manual retry', async () => {
    for (const error of [
        { message:'Service for this project is restricted: exceed_db_size_quota' },
        { code:'PT507',message:'База майже заповнена' },
    ]) {
        let scheduled, calls=0, paused=true;
        const failures=[];
        const queue=[{operationId:'edit',userId:'owner',domain:'journal',entityId:'2026-10-29',status:'pending'}];
        const engine=createDataSyncEngine({
            store:{readSyncMetadata:async()=>({epoch:1,cursor:0,initialized:true}),listDataOperations:async()=>queue,
                applyRemoteChanges:async()=>({changed:[]}),
                recordOperationFailure:async(_user,_ids,_error,_next,blocked)=>failures.push(blocked),
                acknowledgeOperations:async()=>{queue.pop();return[];}},
            transport:{pull:async()=>({epoch:1,cursor:0,changes:[],hasMore:false}),apply:async()=>{
                calls++;if(paused)throw error;return{results:[{operationId:'edit',status:'applied'}]};}},
            now:()=>1000,lock:async(_user,run)=>run(),schedule:(_callback,delay)=>{scheduled=delay;return 1;},cancel() {},
        });
        engine.start('owner');
        await assert.rejects(engine.sync());
        assert.equal(scheduled,1800000);
        await engine.sync();
        assert.equal(calls,1);
        assert.deepEqual(failures,[false]);
        assert.equal(queue.length,1);
        paused=false;
        await engine.flush();
        assert.equal(calls,2);
        assert.equal(queue.length,0);
        engine.stop();
    }
});

test('account switch during a network request schedules synchronization for the new account', async () => {
    let release;
    const suspended = new Promise(resolve => { release = resolve; });
    const seen = [];
    let scheduled;
    const engine = createDataSyncEngine({
        store: {
            readSyncMetadata: async () => ({ epoch: 1, cursor: 0 }),
            listDataOperations: async () => [],
            applyRemoteChanges: async () => ({ changed: [] }),
        },
        transport: { pull: async user => {
            seen.push(user);
            if (user === 'old') await suspended;
            return { epoch: 1, cursor: 0, changes: [] };
        } },
        lock: async (_user, run) => run(),
        schedule: (callback, delay) => { scheduled = { callback, delay }; return 1; },
        cancel: () => { scheduled = null; },
    });
    engine.start('old');
    const oldRequest = engine.sync();
    await new Promise(resolve => setImmediate(resolve));
    engine.start('new');
    const waiting = engine.sync();
    release();
    await Promise.all([oldRequest, waiting]);
    assert.equal(scheduled.delay, 0);
    await engine.sync();
    assert.ok(seen.includes('new'));
    engine.stop();
});
