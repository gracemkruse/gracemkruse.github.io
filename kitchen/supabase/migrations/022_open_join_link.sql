-- 022 · An open join link anyone can use: #/join/welcome (no limit, no end date; Stop in Settings closes it).
alter table invites drop constraint if exists invites_group_ok;
alter table invites add constraint invites_group_ok check (max_uses between 1 and 100000 and (max_uses = 1 or not with_library));
-- the row itself is added for the app owner: code 'welcome', name 'Open link', max_uses 100000, expires 2100-01-01
