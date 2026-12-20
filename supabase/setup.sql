-- Run in the SQL Editor of the dedicated Papa Stories project.
begin;
create table if not exists public.papa_books (
  owner_id uuid not null,
  id text not null check (id ~ '^(original|[0-9a-f-]{36})$'),
  title text not null check (length(title) between 1 and 90),
  primary key (owner_id, id)
);
-- A family owns the library even if the first device is lost.
alter table public.papa_books drop constraint if exists papa_books_owner_id_fkey;
create schema if not exists papa_private;
revoke all on schema papa_private from public, anon, authenticated;
create table if not exists papa_private.family (
  singleton boolean primary key default true check(singleton),
  owner_id uuid unique not null default gen_random_uuid(),
  invite uuid not null default gen_random_uuid()
);
insert into papa_private.family default values on conflict do nothing;
create table if not exists papa_private.devices (
  device uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null
);
revoke all on papa_private.devices,papa_private.family from public, anon, authenticated;
-- Preserve existing owners on upgrade.
insert into papa_private.devices
select distinct b.owner_id,b.owner_id from public.papa_books b
join auth.users u on u.id=b.owner_id on conflict do nothing;

create or replace function public.papa_owner() returns uuid
language sql stable security definer set search_path='' as $$
  select owner_id from papa_private.devices where device=auth.uid()
$$;
create or replace function public.papa_pair(code uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare family_id uuid;
begin
  select owner_id into family_id from papa_private.family where invite=code;
  if family_id is null or auth.uid() is null then
    raise exception 'Invalid family link';
  end if;
  insert into papa_private.devices values(auth.uid(),family_id)
    on conflict do nothing;
  if public.papa_owner() is distinct from family_id then
    raise exception 'This browser already belongs to a different library';
  end if;
  return family_id;
end $$;
revoke all on function public.papa_pair(uuid),public.papa_owner() from public,anon;
grant execute on function public.papa_pair(uuid),public.papa_owner() to authenticated;

create table if not exists public.papa_chapters (
  owner_id uuid not null,
  book_id text not null,
  id uuid not null,
  version uuid not null,
  created_at timestamptz not null,
  title text not null,
  transcript text not null,
  question text not null,
  session_id text not null,
  cover smallint not null check (cover between 0 and 3),
  duration integer not null check (duration >= 0),
  mime text not null check (mime ~ '^(audio|video)/[a-zA-Z0-9.+_-]+$'),
  audio_bytes integer not null check (audio_bytes between 1 and 262144000),
  primary key(owner_id,book_id,id),
  foreign key(owner_id,book_id) references public.papa_books(owner_id,id) on delete cascade
);
alter table public.papa_books enable row level security;
alter table public.papa_chapters enable row level security;
revoke all on public.papa_books,public.papa_chapters from public,anon,authenticated;
grant select,insert on public.papa_books to authenticated;
grant select,insert,update on public.papa_chapters to authenticated;
drop policy if exists papa_book_owner on public.papa_books;
create policy papa_book_owner on public.papa_books for all to authenticated
  using (owner_id=(select public.papa_owner())) with check (owner_id=(select public.papa_owner()));
drop policy if exists papa_chapter_owner on public.papa_chapters;
create policy papa_chapter_owner on public.papa_chapters for all to authenticated
  using (owner_id=(select public.papa_owner())) with check (owner_id=(select public.papa_owner()));

insert into storage.buckets (id,name,public,file_size_limit)
values ('papa-audio','papa-audio',false,5242880)
on conflict (id) do update set public=false,file_size_limit=5242880;
-- Authenticated downloads only. No public URLs or overwrite access.
drop policy if exists papa_audio_read on storage.objects;
create policy papa_audio_read on storage.objects for select to authenticated
using (bucket_id='papa-audio' and split_part(name,'/',1)=(select public.papa_owner())::text);
drop policy if exists papa_audio_insert on storage.objects;
create policy papa_audio_insert on storage.objects for insert to authenticated
with check (bucket_id='papa-audio' and split_part(name,'/',1)=(select public.papa_owner())::text);
commit;

-- Keep this result private. Only share it with trusted family devices.
select 'https://stories.kmturner.com/docs/#family=' || invite as private_family_link
from papa_private.family;
