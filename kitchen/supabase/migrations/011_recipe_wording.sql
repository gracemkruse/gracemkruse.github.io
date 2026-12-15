-- 011 · A recipe line keeps the recipe's own wording (B-144)
-- "2 tbsp extra-virgin olive oil" shows as written on the recipe, and goes on the list and pantry as "Olive oil".
-- label is null when the wording and the pantry name are the same. Nothing existing changes.
alter table recipe_ingredients add column if not exists label text;
