-- 013 · Old names an ingredient was merged from or renamed from (B-143).
-- After Tidy up merges "Lemon zest" into Lemons, a new recipe that says "lemon zest" goes straight to Lemons.
alter table ingredients add column if not exists aliases text[] not null default '{}';
