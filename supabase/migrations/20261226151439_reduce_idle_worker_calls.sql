-- Preserve each installation's endpoint, authentication, job ID and active flag.
-- On installations with the October guard this is already a no-op.
do $migration$
declare
    worker record;
    guarded text;
begin
    if to_regclass('cron.job') is null then return; end if;
    select jobid, command into worker from cron.job where jobname = 'ai-learning-durable-worker';
    if found and worker.command not ilike '%ai_learning_jobs%' then
        guarded := regexp_replace(worker.command,
            'insert\s+into\s+public\.ai_worker_wake_tokens\s+default\s+values',
            $guard$insert into public.ai_worker_wake_tokens(token)
                select gen_random_uuid()
                where exists (select 1 from public.ai_learning_jobs where status = 'running')$guard$, 'i');
        if guarded = worker.command then raise exception 'Unexpected AI wake command'; end if;
        perform cron.alter_job(worker.jobid, command := guarded);
    end if;

    -- Interactive sync stays immediate. Reduce the fallback poll for Drive and Sheets.
    perform cron.alter_job(jobid, schedule := '*/15 * * * *')
    from cron.job where jobname = 'strum-source-integrations' and schedule = '*/5 * * * *';
end
$migration$;
