-- Apply once in the Supabase SQL editor BEFORE deploying the associated API.
-- All mutations below run inside a database transaction. No client role can call
-- these functions or read the ledger. Both prod and shadow wallets are supported.
begin;
-- Wallet IDs are private bearer credentials. No browser role should be able to
-- enumerate balances, identities or purchase records directly through PostgREST.
do $$ declare table_name text; sequence_name text; begin
  foreach table_name in array array['credits', 'credits_shadow', 'purchases', 'purchases_shadow', 'email_verifications', 'subscribers', 'game_sessions', 'game_sessions_shadow', 'game_events', 'game_events_shadow'] loop
    if to_regclass('public.' || table_name) is not null then
      execute format('revoke all on public.%I from public, anon, authenticated', table_name);
      execute format('grant all on public.%I to service_role', table_name);
      if exists(select 1 from pg_attribute where attrelid = to_regclass('public.' || table_name) and attname = 'id' and not attisdropped) then
        sequence_name := pg_get_serial_sequence('public.' || table_name, 'id');
        if sequence_name is not null then execute format('grant usage, select on sequence %s to service_role', sequence_name); end if;
      end if;
    end if;
  end loop;
end $$;
create table if not exists public.generation_jobs (
  wallet_table text not null check (wallet_table in ('credits', 'credits_shadow')),
  request_id uuid not null,
  owner_type text not null check (owner_type in ('anon_id', 'email')),
  owner_value text not null,
  fingerprint text not null,
  cost numeric not null check (cost > 0),
  status text not null check (status in ('reserved', 'succeeded', 'failed')),
  allocations jsonb not null default '[]',
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (wallet_table, request_id)
);
alter table public.generation_jobs enable row level security;
revoke all on public.generation_jobs from public, anon, authenticated;
create index if not exists generation_jobs_reserved_owner on public.generation_jobs(wallet_table, owner_type, owner_value, created_at) where status = 'reserved';
grant select on public.generation_jobs to service_role;

create or replace function public.babysim_reserve_generation(
  p_table text, p_owner_type text, p_owner text, p_id uuid, p_hash text, p_cost numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  job public.generation_jobs%rowtype;
  row_data record;
  total numeric := 0;
  left_to_debit numeric := p_cost;
  debit numeric;
  allocation jsonb := '[]';
  inserted boolean;
  owner_condition text;
begin
  if p_table not in ('credits', 'credits_shadow') or p_owner_type not in ('anon_id', 'email')
    or p_cost not in (0.05, 0.15, 1) or p_owner is null or length(p_owner) = 0 then
    raise exception 'invalid_reservation';
  end if;
  owner_condition := case when p_owner_type = 'email' then 'lower(btrim(email))' else 'anon_id' end;
  -- Recover abandoned reservations before taking a new payment.
  perform public.babysim_wallet_balance(p_table, p_owner_type, p_owner);
  insert into public.generation_jobs(wallet_table, request_id, owner_type, owner_value, fingerprint, cost, status)
    values(p_table, p_id, p_owner_type, p_owner, p_hash, p_cost, 'reserved') on conflict do nothing;
  inserted := found;
  select * into job from public.generation_jobs where wallet_table = p_table and request_id = p_id for update;
  if not inserted then
    if job.owner_type <> p_owner_type or job.owner_value <> p_owner or job.fingerprint <> p_hash or job.cost <> p_cost then
      return jsonb_build_object('status', 'conflict');
    end if;
    return jsonb_build_object('status', case when job.status = 'reserved' then 'pending' else job.status end, 'result', job.result);
  end if;
  -- Lock all matching wallet rows in a stable order. This also handles historical
  -- duplicate rows without multiplying a balance or permitting overspending.
  for row_data in execute format('select id, credits from public.%I where %s = $1 order by id for update', p_table, owner_condition) using p_owner loop
    -- Older browser arithmetic may have saved 0.14999999999999994 instead
    -- of 0.15. Correct only floating-point dust, never a meaningful shortfall.
    if row_data.credits <> round(row_data.credits, 2) and abs(row_data.credits - round(row_data.credits, 2)) < 0.00000001 then
      row_data.credits := round(row_data.credits, 2);
      execute format('update public.%I set credits = $1 where id = $2', p_table) using row_data.credits, row_data.id;
    end if;
    total := total + coalesce(row_data.credits, 0);
  end loop;
  if total < p_cost then
    delete from public.generation_jobs where wallet_table = p_table and request_id = p_id;
    return jsonb_build_object('status', 'no_credits');
  end if;
  for row_data in execute format('select id, credits from public.%I where %s = $1 order by id', p_table, owner_condition) using p_owner loop
    debit := least(greatest(row_data.credits, 0), left_to_debit);
    if debit > 0 then
      execute format('update public.%I set credits = credits - $1 where id = $2', p_table) using debit, row_data.id;
      allocation := allocation || jsonb_build_array(jsonb_build_object('id', row_data.id::text, 'amount', debit));
      left_to_debit := left_to_debit - debit;
    end if;
    exit when left_to_debit = 0;
  end loop;
  update public.generation_jobs set allocations = allocation where wallet_table = p_table and request_id = p_id;
  return jsonb_build_object('status', 'reserved');
end;
$$;

create or replace function public.babysim_finish_generation(p_table text, p_id uuid, p_success boolean, p_result jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare job public.generation_jobs%rowtype; entry jsonb;
begin
  select * into job from public.generation_jobs where wallet_table = p_table and request_id = p_id for update;
  if not found then raise exception 'unknown_generation'; end if;
  if job.status <> 'reserved' then return; end if;
  if not p_success then
    for entry in select value from jsonb_array_elements(job.allocations) loop
      execute format('update public.%I set credits = credits + $1 where id::text = $2', job.wallet_table)
        using (entry->>'amount')::numeric, entry->>'id';
    end loop;
  end if;
  update public.generation_jobs set status = case when p_success then 'succeeded' else 'failed' end,
    result = case when p_success then p_result else null end, updated_at = now()
    where wallet_table = p_table and request_id = p_id;
end;
$$;

-- Fulfil a Stripe session once, even if Stripe retries its webhook. Updating
-- the wallet and inserting the purchase either both commit or both roll back.
create or replace function public.babysim_apply_purchase(
  p_credits_table text, p_purchases_table text, p_session text, p_anon text,
  p_email text, p_credits numeric, p_currency text, p_amount integer
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare existing_id text; already_applied boolean; legacy_credited boolean;
begin
  if (p_credits_table, p_purchases_table) not in (('credits', 'purchases'), ('credits_shadow', 'purchases_shadow'))
    or p_credits <= 0 or p_amount <= 0 or p_session is null or p_anon is null then raise exception 'invalid_purchase'; end if;
  perform pg_advisory_xact_lock(hashtextextended('babysim-purchase:' || p_session, 0));
  execute format('select exists(select 1 from public.%I where stripe_session = $1)', p_purchases_table) into already_applied using p_session;
  if already_applied then return false; end if;
  -- Older webhooks inserted the credit row before its purchase audit. A retry
  -- after that partial write must repair the audit without crediting it again.
  execute format('select exists(select 1 from public.%I where stripe_session = $1)', p_credits_table) into legacy_credited using p_session;
  if legacy_credited then
    execute format('insert into public.%I(anon_id,email,credits,currency,amount,stripe_session) values($1,$2,$3,$4,$5,$6)', p_purchases_table)
      using p_anon, p_email, p_credits, p_currency, p_amount, p_session;
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('babysim-wallet:' || p_credits_table || ':' || p_anon, 0));
  execute format('select id::text from public.%I where anon_id = $1 and (lower(btrim(email)) = $2 or email is null) order by id limit 1 for update', p_credits_table) into existing_id using p_anon, p_email;
  if existing_id is null then
    execute format('insert into public.%I(anon_id, email, credits, currency, amount, stripe_session) values($1,$2,$3,$4,$5,$6)', p_credits_table)
      using p_anon, p_email, p_credits, p_currency, p_amount, p_session;
  else
    execute format('update public.%I set credits = credits + $1, email = coalesce(email, $3) where id::text = $2', p_credits_table) using p_credits, existing_id, p_email;
  end if;
  execute format('insert into public.%I(anon_id,email,credits,currency,amount,stripe_session) values($1,$2,$3,$4,$5,$6)', p_purchases_table)
    using p_anon, p_email, p_credits, p_currency, p_amount, p_session;
  return true;
end;
$$;
create or replace function public.babysim_wallet_balance(p_table text, p_owner_type text, p_owner text)
returns numeric language plpgsql security definer set search_path = public, pg_temp as $$
declare balance numeric; owner_condition text; stale_job record;
begin
  if p_table not in ('credits', 'credits_shadow') or p_owner_type not in ('anon_id', 'email') then raise exception 'invalid_wallet'; end if;
  owner_condition := case when p_owner_type = 'email' then 'lower(btrim(email))' else 'anon_id' end;
  -- Function runtimes are capped at 120 seconds. Ten minutes safely exceeds the
  -- active generation window and returns funds after a terminated server process.
  -- Row locks and exactly-once settlement prevent a second refund.
  for stale_job in select request_id from public.generation_jobs
    where wallet_table = p_table and owner_type = p_owner_type and owner_value = p_owner
      and status = 'reserved' and created_at < now() - interval '10 minutes'
    order by request_id for update skip locked loop
    perform public.babysim_finish_generation(p_table, stale_job.request_id, false, null);
  end loop;
  execute format('select coalesce(sum(credits), 0) from public.%I where %s = $1', p_table, owner_condition) into balance using p_owner;
  return balance;
end;
$$;
revoke all on function public.babysim_wallet_balance(text,text,text) from public, anon, authenticated;
grant execute on function public.babysim_wallet_balance(text,text,text) to service_role;
revoke all on function public.babysim_reserve_generation(text,text,text,uuid,text,numeric) from public, anon, authenticated;
revoke all on function public.babysim_finish_generation(text,uuid,boolean,jsonb) from public, anon, authenticated;
revoke all on function public.babysim_apply_purchase(text,text,text,text,text,numeric,text,integer) from public, anon, authenticated;
grant execute on function public.babysim_reserve_generation(text,text,text,uuid,text,numeric) to service_role;
grant execute on function public.babysim_finish_generation(text,uuid,boolean,jsonb) to service_role;
grant execute on function public.babysim_apply_purchase(text,text,text,text,text,numeric,text,integer) to service_role;
commit;
