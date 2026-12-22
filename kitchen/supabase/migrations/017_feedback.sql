-- 017 · Feedback from beta testers. Saved here first (so nothing is lost), then copied to the
-- "Feedback" tab of the backlog sheet by the send-feedback function.
create table if not exists feedback (
  id          bigint generated always as identity primary key,
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  name        text,
  type        text,            -- Bug, Idea, Confusing, or empty
  page        text,            -- where they were ("Recipe · Lentil soup")
  device      text,            -- Mobile, Tablet, Desktop + screen size
  message     text not null,
  sent_at     timestamptz      -- when it reached the sheet
);
alter table feedback enable row level security;
-- testers can add and see their own; the function (service key) does the rest
create policy "feedback: add own" on feedback for insert with check (owner_id = auth.uid());
create policy "feedback: read own" on feedback for select using (owner_id = auth.uid());
