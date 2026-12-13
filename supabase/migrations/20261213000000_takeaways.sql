-- Stage 15: after a read, Done (with a takeaway), Go deeper or Later. Additive:
-- code already live ignores the new table and columns.
-- A takeaway is kept in a plain shape (item, topics, takeaway, date, kind) so it
-- can move to a shared store later; one per item, editable.
create table if not exists takeaways (
  id bigint generated always as identity primary key,
  item_id bigint not null unique references items (id) on delete cascade,
  takeaway text not null,
  topics text[] not null default '{}',
  kind varchar(8) not null default 'essay',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table takeaways enable row level security;
revoke all on table takeaways from anon, authenticated;
grant all on table takeaways to service_role;

-- The last Later (stage 18 restarts its 3-month clock from it) and the last
-- Go deeper (stage 19 counts it).
alter table items add column if not exists later_at timestamptz;
alter table items add column if not exists deeper_at timestamptz;
