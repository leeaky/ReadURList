-- Stage 14: papers get a gist. Additive only.
-- kind: 'paper' or 'essay' (null for items saved before stage 14).
-- gist_status: 'done', 'waiting_pdf', 'failed' or 'held'; gist_note says why.
alter table items add column if not exists kind text;
alter table items add column if not exists pdf_url text;
alter table items add column if not exists gist jsonb;
alter table items add column if not exists gist_status text;
alter table items add column if not exists gist_note text;
