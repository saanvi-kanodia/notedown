-- NoteDown sync. Run this once in your Supabase project: SQL Editor, New query, paste, Run.
-- One table holds every synced record. Each person can read and write only their own rows.

create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  tbl        text        not null,
  id         text        not null,
  data       jsonb,
  deleted    boolean     not null default false,
  -- When the record was last edited, by the editing device's clock (milliseconds).
  client_at  bigint      not null default 0,
  -- When the server last stored it. Devices ask for everything stored since their last visit.
  updated_at timestamptz not null default now(),
  primary key (user_id, tbl, id)
);

-- Only the kinds of record NoteDown syncs, with ids of a sensible length.
alter table public.records drop constraint if exists records_known_table;
alter table public.records add constraint records_known_table check (tbl in ('nodes', 'docs', 'notes', 'inks', 'stickies', 'settings'));
alter table public.records drop constraint if exists records_short_id;
alter table public.records add constraint records_short_id check (char_length(id) between 1 and 100);

create index if not exists records_pull on public.records (user_id, updated_at);

alter table public.records enable row level security;

-- Signed-in people may use the table (the rule below limits them to their own rows); nobody else may.
revoke all on public.records from anon;
grant select, insert, update, delete on public.records to authenticated;

drop policy if exists "people see and change only their own records" on public.records;
create policy "people see and change only their own records" on public.records
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- The latest edit wins: a device that was offline cannot overwrite a newer edit with an older one.
create or replace function public.records_keep_latest() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.client_at < old.client_at then
    return null;
  end if;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists records_keep_latest on public.records;
create trigger records_keep_latest
  before insert or update on public.records
  for each row execute function public.records_keep_latest();
