-- 020 · Sharing (B-242). Share = PDF + a link. New, empty tables; nothing existing changes.
-- A recipe link never expires; it ends only when the recipe is deleted (cascade).
-- A list link is live for 24 hours from when it was sent, unless stopped sooner.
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
