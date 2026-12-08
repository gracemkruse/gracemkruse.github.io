-- 010 · Shopping list: add a pantry ingredient by hand, with a quantity (B-103)
-- Additive only. A hand-added item can point at a pantry ingredient (so it has a stock status)
-- and carry a free-text quantity like "2" or "1 bag".
alter table shopping_extras add column if not exists ingredient_id uuid references ingredients on delete set null;
alter table shopping_extras add column if not exists amount text;
