-- 016 · An "or" choice can have its own amount: 6 thyme sprigs or 1 rosemary sprig.
-- Same order as alt_ingredient_ids; null (or a null entry) means the line's own amount.
alter table recipe_ingredients add column if not exists alt_amounts jsonb;
