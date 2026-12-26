begin;
set local lock_timeout='3s';
create table if not exists data_recovery.storage_upload_reservations (
    bucket text not null,
    object_path text not null,
    user_id uuid not null,
    bytes bigint not null check(bytes>0 and bytes<=26214400),
    expires_at timestamptz not null,
    primary key(bucket,object_path)
);
alter table data_recovery.storage_upload_reservations enable row level security;
revoke all on data_recovery.storage_upload_reservations from public,anon,authenticated;
grant all on data_recovery.storage_upload_reservations to service_role;

create or replace function public.reserve_storage_capacity(p_user_id uuid,p_bucket text,p_path text,p_bytes bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stored bigint; reserved bigint; existing_bytes bigint; growth bigint; capacity bigint:=900000000;
begin
    if p_user_id is null or p_bucket not in ('screenshots','backgrounds','avatars','trade-charts','journal-exports','polygon-cache')
       or (p_bucket<>'polygon-cache' and split_part(p_path,'/',1)<>p_user_id::text) or p_path like '%..%'
       or coalesce(p_path,'')='' or p_path like '/%'
       or p_bytes is null or p_bytes<1 or p_bytes>26214400 then
        raise exception 'Invalid storage reservation' using errcode='22023';
    end if;
    -- Serialize capacity decisions across users and concurrent browser tabs.
    perform pg_advisory_xact_lock(1643228917,1);
    delete from data_recovery.storage_upload_reservations where expires_at<now();
    select coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0) into stored from storage.objects;
    select coalesce(sum(greatest(r.bytes-coalesce((o.metadata->>'size')::bigint,0),0)),0) into reserved
        from data_recovery.storage_upload_reservations r left join storage.objects o on o.bucket_id=r.bucket and o.name=r.object_path
        where (r.bucket,r.object_path) is distinct from (p_bucket,p_path);
    select coalesce((metadata->>'size')::bigint,0) into existing_bytes from storage.objects where bucket_id=p_bucket and name=p_path;
    growth:=greatest(p_bytes-coalesce(existing_bytes,0),0);
    if growth>0 and stored+reserved+growth>capacity then
        return jsonb_build_object('allowed',false,'usedBytes',stored,'reservedBytes',reserved,'capacityBytes',capacity);
    end if;
    insert into data_recovery.storage_upload_reservations(bucket,object_path,user_id,bytes,expires_at)
    values(p_bucket,p_path,p_user_id,p_bytes,now()+interval '2 hours')
    on conflict(bucket,object_path) do update set bytes=excluded.bytes,expires_at=excluded.expires_at;
    return jsonb_build_object('allowed',true,'usedBytes',stored,'reservedBytes',reserved,'capacityBytes',capacity);
end $$;
revoke all on function public.reserve_storage_capacity(uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.reserve_storage_capacity(uuid,text,text,bigint) to service_role;


-- These tables contain replaceable provider data. Keep existing rows readable;
-- refuse additional cache writes before they crowd out journal/recovery data.
-- A statement trigger checks once per batch, including an ON CONFLICT update.
create or replace function data_recovery.guard_market_cache_budget()
returns trigger language plpgsql set search_path='' as $$
declare cache_bytes bigint;
begin
    perform pg_advisory_xact_lock(1643228917,2);
    select sum(pg_total_relation_size(c)) into cache_bytes
        from unnest(array['public.polygon_bars'::regclass,'public.polygon_range_fetches'::regclass,
            'public.market_time_price_cache'::regclass,'public.market_best_exit_cache'::regclass,
            'public.market_intraday_cache_status'::regclass]) c;
    if pg_database_size(current_database())>=425000000 or cache_bytes>=40000000 then
        raise exception 'MARKET_CACHE_BUDGET_LIMIT: derived cache writes are temporarily suspended'
            using errcode='PT507';
    end if;
    return null;
end $$;
revoke all on function data_recovery.guard_market_cache_budget() from public,anon,authenticated;
create or replace trigger free_market_cache_budget before insert or update on public.polygon_bars for each statement execute function data_recovery.guard_market_cache_budget();
create or replace trigger free_market_cache_budget before insert or update on public.polygon_range_fetches for each statement execute function data_recovery.guard_market_cache_budget();
create or replace trigger free_market_cache_budget before insert or update on public.market_time_price_cache for each statement execute function data_recovery.guard_market_cache_budget();
create or replace trigger free_market_cache_budget before insert or update on public.market_best_exit_cache for each statement execute function data_recovery.guard_market_cache_budget();
create or replace trigger free_market_cache_budget before insert or update on public.market_intraday_cache_status for each statement execute function data_recovery.guard_market_cache_budget();

-- Mode affects optional work only. No hooks on journal writes, receipts or restore points.
create table data_recovery.resource_policy (
    singleton boolean primary key default true check(singleton),
    mode text not null default 'economy' check(mode in ('economy','normal','max'))
);
insert into data_recovery.resource_policy default values;
create table data_recovery.resource_samples (
    day date primary key, db_bytes bigint not null, storage_bytes bigint not null
);
alter table data_recovery.resource_policy enable row level security;
alter table data_recovery.resource_samples enable row level security;
revoke all on data_recovery.resource_policy,data_recovery.resource_samples from public,anon,authenticated;

create function data_recovery.effective_mode(requested text, usage_bytes bigint)
returns text immutable language sql set search_path='' as $$
    select case when usage_bytes>=375000000 then 'economy'
        when usage_bytes>=300000000 and requested='max' then 'normal' else requested end
$$;
revoke all on function data_recovery.effective_mode(text,bigint) from public,anon,authenticated;

create function public.journal_resource_mode()
returns jsonb language sql security definer set search_path='' as $$
    select jsonb_build_object('mode',data_recovery.effective_mode(mode,bytes),
        'pauseBackground',bytes>=425000000,'critical',bytes>=475000000)
    from data_recovery.resource_policy cross join (select pg_database_size(current_database()) bytes) s
$$;
revoke all on function public.journal_resource_mode() from public,anon;
grant execute on function public.journal_resource_mode() to authenticated,service_role;

create function public.journal_resource_report(p_mode text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    current_bytes bigint:=pg_database_size(current_database());
    stored bigint;
    market bigint;
    daily bigint;
begin
    if auth.uid() is null or not coalesce(public.app_is_admin(),false) then
        raise exception 'Administrator required' using errcode='42501';
    end if;
    if p_mode is not null then
        update data_recovery.resource_policy set mode=p_mode;
    end if;
    select coalesce(sum((metadata->>'size')::bigint),0) into stored from storage.objects;
    select sum(pg_total_relation_size(c)) into market
        from unnest(array['public.polygon_bars'::regclass,'public.polygon_range_fetches'::regclass,
            'public.market_time_price_cache'::regclass,'public.market_best_exit_cache'::regclass,
            'public.market_intraday_cache_status'::regclass]) c;
    select (current_bytes-s.db_bytes)/(current_date-s.day) into daily from data_recovery.resource_samples s
        where day between current_date-7 and current_date-2 order by day limit 1;
    return public.journal_resource_mode() || jsonb_build_object(
        'requested',(select mode from data_recovery.resource_policy),
        'database',current_bytes,'storage',stored,'market',market,'dailyGrowth',daily,
        'points',(select count(*) from data_recovery.restore_points),
        'verified',(select max(completed_at) from data_recovery.backup_runs where status='verified'),
        'jobs',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.source_sync_jobs group by status) j),
        'latestSync',(select max(last_sync_at) from public.integration_connections where enabled));
end $$;
revoke all on function public.journal_resource_report(text) from public,anon;
grant execute on function public.journal_resource_report(text) to authenticated;

create or replace function data_recovery.wake_source_integrations()
returns void language plpgsql security definer set search_path='' as $$
declare v_url text; v_key text; policy jsonb; cadence integer;
begin
    if not exists(select 1 from data_recovery.resource_samples where day=current_date) then
        insert into data_recovery.resource_samples
        select current_date,pg_database_size(current_database()),coalesce(sum((metadata->>'size')::bigint),0) from storage.objects
        on conflict do nothing;
        delete from data_recovery.resource_samples where day<current_date-35;
    end if;
    policy:=public.journal_resource_mode();
    cadence:=case policy->>'mode' when 'max' then 5 when 'normal' then 15 else 30 end;
    if not (policy->>'pauseBackground')::boolean then
        insert into public.source_sync_jobs(connection_id,user_id)
          select c.id,c.user_id from public.integration_connections c where c.enabled and c.next_sync_at<=now()
          and (c.last_sync_at is null or c.last_sync_at<=now()-make_interval(mins=>
              case when c.kind='drive' and cadence=30 then 60 else cadence end)+interval '1 minute')
        on conflict(connection_id) do update set status='queued',next_attempt_at=now(),generation=source_sync_jobs.generation+1,updated_at=now()
          where source_sync_jobs.status='idle';
    end if;
    -- Already requested imports, manual requests and expired leases can still complete.
    if not exists(select 1 from public.source_sync_jobs where (status='queued' and next_attempt_at<=now())
        or (status='running' and lease_until<now())) then return; end if;
    select decrypted_secret into v_url from vault.decrypted_secrets where name='integration_worker_url' limit 1;
    select decrypted_secret into v_key from vault.decrypted_secrets where name='integration_worker_secret' limit 1;
    if v_url is null or v_key is null then return; end if;
    perform net.http_post(url:=v_url,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),body:='{}'::jsonb,timeout_milliseconds:=280000);
end $$;
revoke all on function data_recovery.wake_source_integrations() from public,anon,authenticated;
-- Local checks are cheap. HTTP calls happen only when a job is actually due.
do $$ begin
    if to_regclass('cron.job') is not null then
        perform cron.alter_job(jobid,schedule:='*/5 * * * *') from cron.job where jobname='strum-source-integrations';
    end if;
end $$;
notify pgrst,'reload schema';
commit;
