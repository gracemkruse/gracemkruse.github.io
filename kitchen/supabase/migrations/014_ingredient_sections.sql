-- 014 · Sections in a recipe's ingredients ("Meat", "Sauce")
-- Each ingredient line can carry the name of the section it sits under. Empty for every existing line.
alter table recipe_ingredients add column if not exists section text;
