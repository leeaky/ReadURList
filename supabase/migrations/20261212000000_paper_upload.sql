-- Stage 14 (e): an uploaded paper PDF's text, kept only until its gist is written
-- (the worker then clears it). Additive only.
alter table items add column if not exists paper_text text;
