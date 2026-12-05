-- Smart help (AI): a monthly allowance per feature, and saved answers so the same question isn't asked twice.

-- How many AI requests each person made this month, per feature. People can read their own counts but
-- only app.ai_take() changes them, so nobody can reset their own allowance.
create table if not exists app.ai_usage (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month date not null,
  feature text not null check (char_length(feature) between 1 and 20),
  count integer not null default 0 check (count >= 0),
  primary key (user_id, month, feature)
);
alter table app.ai_usage enable row level security;
alter table app.ai_usage force row level security;
revoke all on app.ai_usage from anon, authenticated;
grant select on app.ai_usage to authenticated;
grant all on app.ai_usage to service_role;
create policy "own rows: select" on app.ai_usage for select to authenticated using (user_id = (select auth.uid()));

-- Take one from this month's allowance for a feature. False when it's used up (or the feature is unknown).
create or replace function app.ai_take(p_feature text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  cap integer;
  uid uuid := auth.uid();
  m date := date_trunc('month', now())::date;
  n integer;
begin
  if uid is null then return false; end if;
  cap := case p_feature
    when 'ask' then 100
    when 'explain' then 60
    when 'plan' then 80
    when 'names' then 40
    when 'events' then 40
    when 'draft' then 30
    else 0 end;
  if cap = 0 then return false; end if;
  insert into app.ai_usage (user_id, month, feature, count) values (uid, m, p_feature, 1)
  on conflict (user_id, month, feature) do update set count = app.ai_usage.count + 1
  where app.ai_usage.count < cap
  returning count into n;
  return n is not null;
end;
$$;
revoke all on function app.ai_take(text) from public, anon;
grant execute on function app.ai_take(text) to authenticated;

-- Saved AI answers (an explanation of the month, a cleaned-up name), so a page view doesn't cost a request.
create table if not exists app.ai_cache (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (char_length(key) between 1 and 200),
  value jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table app.ai_cache enable row level security;
alter table app.ai_cache force row level security;
revoke all on app.ai_cache from anon;
grant select, insert, update, delete on app.ai_cache to authenticated;
grant all on app.ai_cache to service_role;
create policy "own rows: select" on app.ai_cache for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows: insert" on app.ai_cache for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own rows: update" on app.ai_cache for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows: delete" on app.ai_cache for delete to authenticated using (user_id = (select auth.uid()));
