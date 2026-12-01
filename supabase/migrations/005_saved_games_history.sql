-- ====================================================================
-- MIGRACIÓN 005: Historial de versiones de partidas guardadas (vtt.saved_games_history)
-- AISLAMIENTO TOTAL: Solo esquema vtt; no modifica, renombra ni borra nada en public
-- ====================================================================

-- 1. Crear tabla vtt.saved_games_history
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

-- 2. Función y trigger BEFORE UPDATE en vtt.saved_games:
--    Copia la versión anterior al historial y conserva solo las 20 últimas versiones por game_id
create or replace function vtt.archive_saved_game_version()
returns trigger
language plpgsql
as $$
begin
  insert into vtt.saved_games_history (game_id, name, owner, data, saved_at)
  values (old.id, old.name, old.owner, old.data, now());

  delete from vtt.saved_games_history
  where id in (
    select id
    from vtt.saved_games_history
    where game_id = old.id
    order by saved_at desc, id desc
    offset 20
  );

  return new;
end;
$$;

drop trigger if exists trg_vtt_saved_games_history on vtt.saved_games;
create trigger trg_vtt_saved_games_history
  before update on vtt.saved_games
  for each row
  execute function vtt.archive_saved_game_version();

-- 3. Habilitar Row Level Security (RLS) en vtt.saved_games_history
alter table vtt.saved_games_history enable row level security;

-- 4. Política RLS idéntica a vtt.saved_games para usuarios autenticados
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'vtt'
      and tablename = 'saved_games_history'
      and policyname = 'vtt_saved_games_history_all_policy'
  ) then
    execute 'create policy "vtt_saved_games_history_all_policy" on vtt.saved_games_history for all to authenticated using (true) with check (true)';
  end if;
end $$;

-- 5. Otorgar permisos a authenticated
grant select, insert, update, delete on vtt.saved_games_history to authenticated;
grant usage, select on sequence vtt.saved_games_history_id_seq to authenticated;
grant execute on function vtt.archive_saved_game_version() to authenticated;
