-- Smart help, part 4: allowances for guardrails in plain words, the weekly check-in, smart plan matching,
-- trends in words and reading a statement.
-- (Includes every earlier allowance, so running this alone is enough.)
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
    when 'trips' then 20
    when 'insights' then 40
    when 'today' then 40
    when 'budget' then 20
    when 'categories' then 10
    when 'guard' then 60
    when 'week' then 10
    when 'match' then 30
    when 'trends' then 20
    when 'statement' then 10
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
