-- 021 · Who shared a recipe (shown next to Source). Empty column only.
alter table recipes add column if not exists shared_by text;
