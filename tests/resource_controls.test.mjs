import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
let PGlite;
try { ({ PGlite } = await import('../.tools/pglite/node_modules/@electric-sql/pglite/dist/index.js')); } catch {}

test('quota controls preserve manual jobs, isolate admin and protect capacity', { skip: !PGlite }, async t => {
    const db = new PGlite();
    t.after(() => db.close());
    const dir = new URL('../supabase/migrations/', import.meta.url);
    const migration = (await readdir(dir)).find(file => file.endsWith('_journal_resource_controls.sql'));
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema storage; create schema data_recovery; create schema auth;
        create schema vault; create schema net; create schema cron;
        create table cron.job(jobid int,jobname text);
        create function cron.alter_job(jobid int,schedule text) returns void language sql as 'select';
        create table storage.objects(bucket_id text,name text,metadata jsonb);
        create table data_recovery.backup_runs(status text,completed_at timestamptz);
        create table data_recovery.restore_points(id int);
        create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
        create function public.app_is_admin() returns boolean language sql as $$ select current_setting('test.admin',true)='yes' $$;
        create table public.integration_connections(id int, user_id int, enabled boolean,kind text,next_sync_at timestamptz,last_sync_at timestamptz);
        create table public.source_sync_jobs(connection_id int primary key,user_id int,status text default 'queued',next_attempt_at timestamptz default now(),generation int default 1,updated_at timestamptz,lease_until timestamptz);
        create table vault.decrypted_secrets(name text,decrypted_secret text);
        insert into vault.decrypted_secrets values ('integration_worker_url','fixture'),('integration_worker_secret','fixture');
        create table net.calls(timeout int);
        create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns void language sql as $$ insert into net.calls values(timeout_milliseconds) $$;
        create table polygon_bars(id int); create table polygon_range_fetches(id int); create table market_time_price_cache(id int);
        create table market_best_exit_cache(id int); create table market_intraday_cache_status(id int);
    `);
    await db.exec(await readFile(new URL(migration,dir),'utf8'));
    const value = async sql => (await db.query('select '+sql+' as val')).rows[0].val;
    assert.equal(await value("has_function_privilege('anon','public.journal_resource_report(text)','execute')"),false);
    assert.equal(await value("has_function_privilege('authenticated','public.reserve_storage_capacity(uuid,text,text,bigint)','execute')"),false);
    await assert.rejects(value("journal_resource_report('max')"),/Administrator/);
    assert.equal(await value("journal_resource_mode()->>'mode'"),'economy');
    await db.exec("set test.admin='yes'");
    assert.equal((await value("journal_resource_report('normal')")).requested,'normal');
    await assert.rejects(value("journal_resource_report('bad')"));
    assert.equal(await value("data_recovery.effective_mode('max',300000000)"),'normal');
    assert.equal(await value("data_recovery.effective_mode('max',375000000)"),'economy');
    await value("journal_resource_report('economy')");
    await db.exec(`insert into integration_connections values (1,1,true,'drive',now(),now()-interval '35min'),(2,2,true,'sheets',now(),now()-interval '29 seconds');
        select data_recovery.wake_source_integrations();`);
    assert.equal(await value('(select count(*)::int from net.calls)'),0);
    await db.exec("update integration_connections set last_sync_at=now()-interval '35min' where id=2;select data_recovery.wake_source_integrations()");
    assert.equal(await value('(select connection_id from source_sync_jobs)'),2);
    assert.equal(await value('(select timeout from net.calls)'),280000);
    await db.exec("update source_sync_jobs set status='error';select data_recovery.wake_source_integrations()");
    assert.equal(await value('(select status from source_sync_jobs)'),'error');
    const reserve = path => value("reserve_storage_capacity(auth.uid(),'screenshots',auth.uid()::text||'/"+path+"',15000000)");
    await db.exec("insert into storage.objects values('screenshots','existing','{\"size\":880000000}')");
    assert.equal((await reserve('a')).allowed,true);
    assert.equal((await reserve('a')).allowed,true);
    assert.equal((await reserve('b')).allowed,false);
    await db.exec('insert into polygon_bars values(1)');
});

import { resolvePolicy, resourcePolicy, monitorPolicy, acceptPolicy } from '../js/resource_policy.js';
test('unknown mode and high usage default to safe settings and slow responses cannot override an admin change', async () => {
    assert.equal(resolvePolicy({mode:'constructor'}).mode,'economy');
    assert.equal(resolvePolicy({mode:'max',pauseBackground:true}).ocr,'manual');
    assert.equal(resolvePolicy({mode:'max'}).drive,5);
    let finish;
    monitorPolicy({rpc:()=>new Promise(resolve=>{finish=resolve;})},'owner');
    acceptPolicy({mode:'normal'});
    finish({data:{mode:'max'}});
    await Promise.resolve();
    assert.equal(resourcePolicy().mode,'normal');
    monitorPolicy(null,null);
    assert.equal(resourcePolicy().mode,'economy');
});

import { buildStyles } from '../scripts/journal-styles.mjs';
test('production CSS matches the complete ordered local cascade', async () => {
    const html = await readFile('index.html','utf8');
    const links = [...html.matchAll(/href="\/(css\/[^"]+\.css)"/g)].map(match => match[1]);
    const result = await buildStyles(html);
    assert.equal(result.css, (await Promise.all(links.map(path=>readFile(path,'utf8')))).join('\n'));
    assert.ok(result.html.includes('/'+result.filename));
    assert.match(result.filename,/^css\/journal-[a-f0-9]{20}\.css$/);
    assert.equal((result.html.match(/href="\/css\//g)||[]).length,1);
});
