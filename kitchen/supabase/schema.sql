-- Kitchen app — database schema (Supabase / Postgres)
-- Run once in Supabase → SQL Editor → New query → paste → Run.
-- Every row belongs to an owner (the signed-in household account), and
-- Row Level Security makes sure an account can only ever see its own rows.

create extension if not exists "pgcrypto";

-- ---------- Lookup tables (editable data, not hard-coded) ----------

create table if not exists categories (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  name_norm   text generated always as (lower(trim(name))) stored,
  icon        text,
  sort        int  not null default 0,
  unique (owner_id, name_norm)
);

create table if not exists tags (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  name_norm   text generated always as (lower(trim(name))) stored,
  sort        int  not null default 0,
  unique (owner_id, name_norm)
);

create table if not exists units (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  name_norm   text generated always as (lower(trim(name))) stored,
  unique (owner_id, name_norm)
);

-- ---------- Ingredients (de-duplicated by normalized name) ----------

create table if not exists ingredients (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users on delete cascade,
  name          text not null,
  name_norm     text generated always as (lower(trim(name))) stored,
  category_id   uuid references categories on delete set null,
  icon          text,
  stock_status  text not null default 'not_tracked'
                check (stock_status in ('in_stock','low','out','not_tracked')),
  in_cart       boolean not null default false,   -- checked off on the shopping list
  notes         text,                              -- the ingredient page: brand, where to find it, substitutes
  aliases       text[] not null default '{}',      -- old names from Tidy up merges and renames (B-143)
  created_at    timestamptz not null default now(),
  unique (owner_id, name_norm)
);

-- ---------- Recipes ----------

create table if not exists recipes (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references auth.users on delete cascade,
  title          text not null,
  image_url      text,
  servings       int  check (servings is null or servings > 0),   -- optional
  total_minutes  int  check (total_minutes is null or total_minutes > 0),
  steps          text[] not null default '{}',
  notes          text,
  step_notes     jsonb not null default '{}'::jsonb,   -- notes and changes on steps: { step text: { note, original } } (015)
  cook_notes     text,             -- Notes for next time, one per line (015)
  source_url     text,
  source_notes   text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  archived_at    timestamptz            -- soft delete: archived recipes are hidden, never destroyed
);

create table if not exists recipe_tags (
  recipe_id   uuid not null references recipes on delete cascade,
  tag_id      uuid not null references tags on delete cascade,
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  primary key (recipe_id, tag_id)
);

create table if not exists recipe_ingredients (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references auth.users on delete cascade,
  recipe_id      uuid not null references recipes on delete cascade,
  ingredient_id  uuid not null references ingredients on delete restrict,
  amount         numeric,
  unit           text,
  prep           text,
  label          text,             -- the recipe's own wording when it differs from the pantry name (B-144)
  section        text,             -- the section it sits under ("Meat", "Sauce"), when the recipe has sections (014)
  note           text,             -- a note written under this line on the recipe page (015)
  original       text,             -- the line as the recipe had it, when it's been changed (015)
  alt_ingredient_ids uuid[] not null default '{}',   -- the other choices on an "or" line: Pecorino or Parmesan (015)
  alt_amounts    jsonb,            -- each choice's own amount, same order: [{"amount":1,"unit":"sprig"}] (016)
  position       int not null default 0
);

-- ---------- This Week (slice 2) ----------

create table if not exists meal_plan (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  plan_date   date not null,
  recipe_id   uuid not null references recipes on delete restrict,
  status      text not null default 'planned' check (status in ('planned','made','skipped')),
  choices     jsonb not null default '{}'::jsonb,   -- "or" lines: { first choice id: the choice this meal uses } (015)
  scale       numeric not null default 1,           -- made ½×, 2×, 7×… so the shopping list matches (019)
  created_at  timestamptz not null default now()
);

-- ---------- Shopping List extras: hand-added items (slice 3) ----------

create table if not exists shopping_extras (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name         text not null,
  category_id  uuid references categories on delete set null,
  in_cart      boolean not null default false,
  created_at   timestamptz not null default now()
);

-- ---------- Helpful indexes ----------

create index if not exists recipes_owner_active on recipes (owner_id) where archived_at is null;
create index if not exists recipe_ingredients_recipe on recipe_ingredients (recipe_id, position);
create index if not exists meal_plan_owner_date on meal_plan (owner_id, plan_date);

-- ---------- Keep updated_at fresh ----------

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists recipes_touch on recipes;
create trigger recipes_touch before update on recipes for each row execute function touch_updated_at();

-- ---------- Row Level Security: owner-only access on every table ----------

do $$
declare t text;
begin
  foreach t in array array['categories','tags','units','ingredients','recipes','recipe_tags','recipe_ingredients','meal_plan','shopping_extras']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "owner access" on %I', t);
    execute format('create policy "owner access" on %I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t);
  end loop;
end $$;

-- ---------- Recipe photos (slice 4) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-photos', 'recipe-photos', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "recipe photos: add own" on storage.objects;
drop policy if exists "recipe photos: change own" on storage.objects;
drop policy if exists "recipe photos: delete own" on storage.objects;
create policy "recipe photos: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'recipe-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "recipe photos: change own" on storage.objects for update to authenticated
  using (bucket_id = 'recipe-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "recipe photos: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'recipe-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Feedback from beta testers (017): saved here, then copied to the backlog sheet's Feedback tab by send-feedback.
create table feedback (
  id bigint generated always as identity primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  name text, type text, page text, device text,
  message text not null,
  sent_at timestamptz
);

-- ---------- Sharing (020) ----------
create table if not exists shares (
  token text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('recipe', 'list')),
  recipe_id uuid references recipes on delete cascade,
  items jsonb not null default '[]'::jsonb,   -- list: what's left to buy, kept fresh by the sharer's app
  dates text,                                   -- list: "Dec 16 – 27"
  created_at timestamptz not null default now(),
  expires_at timestamptz,                       -- list only
  stopped_at timestamptz,
  check ((kind = 'recipe') = (recipe_id is not null))
);
create index if not exists shares_owner on shares (owner_id, kind);
alter table shares enable row level security;
drop policy if exists "own shares" on shares;
create policy "own shares" on shares for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Who joined a shared list. Written only by the share function.
create table if not exists share_members (
  token text not null references shares on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  name text,
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (token, user_id)
);
alter table share_members enable row level security;
drop policy if exists "see own lists' members" on share_members;
create policy "see own lists' members" on share_members for select
  using (user_id = auth.uid() or exists (select 1 from shares s where s.token = share_members.token and s.owner_id = auth.uid()));

-- A recipe added from a link remembers where it came from, so the same recipe shows "In your recipes" even after edits.
alter table recipes add column if not exists from_recipe_id uuid;
create index if not exists recipes_from on recipes (owner_id, from_recipe_id);

-- 021
alter table recipes add column if not exists shared_by text;
