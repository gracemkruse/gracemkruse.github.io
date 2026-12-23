-- 018 · Private settings only server functions can read (RLS on, no policies: the app can't see them).
-- Holds the feedback sheet's web app URL and token (send-feedback).
create table if not exists private_settings (name text primary key, value text not null);
alter table private_settings enable row level security;
revoke all on private_settings from anon, authenticated;
