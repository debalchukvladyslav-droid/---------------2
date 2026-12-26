import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

let PGlite;
try { ({ PGlite } = await import('../.tools/pglite/node_modules/@electric-sql/pglite/dist/index.js')); } catch {}

test('the scheduled HTTP call only runs for active AI jobs and preserves manual sync', { skip: !PGlite }, async t => {
    const db = new PGlite();
    t.after(() => db.close());
    const migration = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
    const original = (await migration('20260802235500_ai_durable_worker_cron.sql')).split('$cron$')[1];
    const sql = await migration('20261226151439_reduce_idle_worker_calls.sql');
    await db.exec(sql); // no pg_cron on local development databases
    await db.exec(`
        create schema cron;
        create schema net;
        create table cron.job(jobid bigint,jobname text,command text,schedule text);
        create function cron.alter_job(job_id bigint,schedule text default null,command text default null)
        returns void language sql as $$
            update cron.job j set schedule=coalesce($2,j.schedule),command=coalesce($3,j.command) where j.jobid=$1
        $$;
        create table ai_learning_jobs(status text);
        create table ai_worker_wake_tokens(token uuid primary key default gen_random_uuid());
        create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
        returns int language sql as $$ select 1 $$;
        insert into cron.job values (2,'strum-source-integrations','select 1','*/5 * * * *'),
            (3,'other','select 1','*/5 * * * *');
    `);
    await db.query("insert into cron.job values (1,'ai-learning-durable-worker',$1,'*/2 * * * *')", [original]);
    await db.exec(sql);
    await db.exec(sql);
    const { rows } = await db.query('select command,schedule from cron.job order by jobid');
    assert.deepEqual(rows.map(row => row.schedule), ['*/2 * * * *', '*/15 * * * *', '*/5 * * * *']);
    assert.equal(rows[1].command, 'select 1');
    const wake = () => db.query(rows[0].command);
    await db.exec("insert into ai_learning_jobs values ('completed'),('stopped')");
    assert.equal((await wake()).rows.length, 0);
    await db.exec("insert into ai_learning_jobs values ('running'),('running')");
    assert.equal((await wake()).rows.length, 1);
    assert.equal((await db.query('select * from ai_worker_wake_tokens')).rows.length, 1);
});
