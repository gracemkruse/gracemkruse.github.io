-- 015 · Writing on a recipe, and "or" ingredients (B-33)
-- Adds empty columns only; nothing already saved changes.
-- recipe_ingredients: a note under the line, the line as the recipe first had it (when you change it), and the other choices on an "or" line
alter table recipe_ingredients add column if not exists note text;
alter table recipe_ingredients add column if not exists original text;
alter table recipe_ingredients add column if not exists alt_ingredient_ids uuid[] not null default '{}';
-- recipes: notes and changes on steps ({ "step text": { note, original } }), and Notes for next time
alter table recipes add column if not exists step_notes jsonb not null default '{}'::jsonb;
alter table recipes add column if not exists cook_notes text;
-- meal_plan: which choice this meal uses on an "or" line ({ first choice's ingredient id: chosen ingredient id })
alter table meal_plan add column if not exists choices jsonb not null default '{}'::jsonb;
