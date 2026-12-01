create table if not exists vtt.saved_games_history (
  id bigserial primary key,
  game_id text not null,
  name text not null,
  owner text not null,
  data jsonb not null,
  saved_at timestamptz default now()
);
create index if not exists idx_vtt_saved_games_history_game_saved
  on vtt.saved_games_history (game_id, saved_at desc, id desc);

create or replace function vtt.archive_saved_game_version()
returns trigger
language plpgsql
as $$
declare
  last_at timestamptz;
  old_n int;
  new_n int;
begin
  begin
    select max(saved_at) into last_at
      from vtt.saved_games_history where game_id = old.id;
    old_n := case when jsonb_typeof(old.data->'entities') = 'array'
                  then jsonb_array_length(old.data->'entities') else 0 end;
    new_n := case when jsonb_typeof(new.data->'entities') = 'array'
                  then jsonb_array_length(new.data->'entities') else 0 end;

    if last_at is null
       or last_at < now() - interval '10 minutes'
       or (old_n > 0 and new_n < old_n / 2) then
      insert into vtt.saved_games_history (game_id, name, owner, data)
      values (old.id, old.name, old.owner, old.data);

      delete from vtt.saved_games_history
      where id in (
        select id from vtt.saved_games_history
        where game_id = old.id
        order by saved_at desc, id desc
        offset 30
      );
    end if;
  exception when others then
    raise warning 'saved_games_history: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists trg_vtt_saved_games_history on vtt.saved_games;
create trigger trg_vtt_saved_games_history
  before update on vtt.saved_games
  for each row execute function vtt.archive_saved_game_version();

alter table vtt.saved_games_history enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies
    where schemaname = 'vtt' and tablename = 'saved_games_history'
      and policyname = 'vtt_saved_games_history_all_policy') then
    execute 'create policy "vtt_saved_games_history_all_policy" on vtt.saved_games_history for all to authenticated using (true) with check (true)';
  end if;
end $$;

grant select, insert, update, delete on vtt.saved_games_history to authenticated;
grant usage, select on sequence vtt.saved_games_history_id_seq to authenticated;
