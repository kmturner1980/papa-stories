-- Run in the SQL Editor of the dedicated Papa Stories project.
begin;
create table if not exists public.papa_books (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (id ~ '^(original|[0-9a-f-]{36})$'),
  title text not null check (length(title) between 1 and 90),
  primary key (owner_id, id)
);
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
  using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
drop policy if exists papa_chapter_owner on public.papa_chapters;
create policy papa_chapter_owner on public.papa_chapters for all to authenticated
  using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit)
values ('papa-audio','papa-audio',false,5242880)
on conflict (id) do update set public=false,file_size_limit=5242880;
-- Authenticated downloads only. No public URLs or overwrite access.
drop policy if exists papa_audio_read on storage.objects;
create policy papa_audio_read on storage.objects for select to authenticated
using (bucket_id='papa-audio' and split_part(name,'/',1)=(select auth.uid())::text);
drop policy if exists papa_audio_insert on storage.objects;
create policy papa_audio_insert on storage.objects for insert to authenticated
with check (bucket_id='papa-audio' and split_part(name,'/',1)=(select auth.uid())::text);
commit;
