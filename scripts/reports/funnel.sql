-- Read-only, rolling seven-day operational baseline. Change table names to
-- *_shadow for test environments. Never combine USD and RMB gross receipts.
begin read only;

select count(*) as games_started, count(distinct anon_id) as unique_players
from public.game_sessions
where started_at >= now() - interval '7 days';

-- Engagement events can be blocked or forged; use them directionally.
-- Before this rollout, first_question_shown meant the intro narrative.
select type, count(*) as events, count(distinct (anon_id, kid_id)) as games
from public.game_events
where occurred_at >= now() - interval '7 days'
  and type in ('intro_shown', 'first_question_shown', 'question_shown',
    'choice', 'story_completed', 'paywall_viewed', 'checkout_attempted',
    'checkout_initiated', 'checkout_failed', 'checkout_completed', 'image_generated')
group by type order by type;

-- Purchases are server-confirmed. Legacy duplicate webhook deliveries are
-- deduplicated by Stripe session, including records predating the new ledger.
with paid as (
  select distinct on (stripe_session) stripe_session, anon_id, currency, amount
  from public.purchases
  where created_at >= now() - interval '7 days' and amount > 0
    and currency in ('USD','RMB') and stripe_session is not null
  order by stripe_session, created_at desc nulls last
)
select currency, count(*) as paid_checkouts, count(distinct anon_id) as payers,
  sum(amount)::numeric / 100 as gross_receipts,
  round(avg(amount)::numeric / 100, 2) as average_checkout
from paid group by currency order by currency;

-- Successful images are identified by a stored image result, so legacy preview
-- unlocks do not get counted as generated portraits. Failed jobs are refunded by
-- the transactional function; inspect stale reservations separately.
select wallet_table,
  count(*) filter (where status='succeeded' and result->>'imageUrl' is not null) as portraits,
  count(*) filter (where status='succeeded' and result->'choices' is not null) as premium_responses,
  count(*) filter (where status='failed') as refunded_jobs,
  coalesce(sum(cost) filter (where status='failed'),0) as refunded_credits,
  count(*) filter (where status='reserved' and created_at < now() - interval '15 minutes') as stale_reservations
from public.generation_jobs
where created_at >= now() - interval '7 days'
group by wallet_table order by wallet_table;

rollback;
