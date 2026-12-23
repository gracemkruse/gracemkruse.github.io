-- 019 · Servings (B-239): a planned meal remembers how many times over it's made (½, 2, 7…), so the shopping list matches.
alter table meal_plan add column if not exists scale numeric not null default 1 check (scale > 0);
