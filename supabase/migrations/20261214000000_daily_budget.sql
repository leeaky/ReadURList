-- Stage 17: the daily budget. Additive: code already live ignores the new tables.
-- budget_setting is one row (id 1) that the Today switch writes and stays until changed.
-- day_budgets is the budget each day's list was built with, paused days included,
-- so stage 19 can count days on budget.
create table if not exists budget_setting (
  id smallint primary key default 1 check (id = 1),
  budget varchar(8) not null default '30' check (budget in ('30', '60', 'paused')),
  updated_at timestamptz not null default now()
);

insert into budget_setting (id) values (1) on conflict (id) do nothing;

create table if not exists day_budgets (
  run_on date primary key,
  budget varchar(8) not null check (budget in ('30', '60', 'paused'))
);

alter table budget_setting enable row level security;
revoke all on table budget_setting from anon, authenticated;
grant all on table budget_setting to service_role;

alter table day_budgets enable row level security;
revoke all on table day_budgets from anon, authenticated;
grant all on table day_budgets to service_role;
