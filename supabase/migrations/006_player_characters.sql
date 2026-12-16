-- ====================================================================
-- MIGRACIÓN 006: Plantillas de Personajes del grupo (vtt.player_characters)
-- AISLAMIENTO TOTAL: Solo afecta al esquema vtt (no toca public ni storage)
-- Compartida por todos los másteres autenticados (mismas políticas RLS que vtt.library_assets)
-- ====================================================================

create table if not exists vtt.player_characters (
  id text primary key,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  asset_id text default null,
  pv_current integer not null default 30,
  pv_max integer not null default 30,
  pp_current integer not null default 0,
  pp_max integer not null default 0,
  arrows integer not null default 0,
  coins integer not null default 0,
  vision jsonb default null,
  dtp_extra jsonb default null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Trigger para mantener updated_at automáticamente
drop trigger if exists trg_vtt_player_characters_updated_at on vtt.player_characters;
create trigger trg_vtt_player_characters_updated_at
  before update on vtt.player_characters
  for each row
  execute function vtt.set_updated_at();

-- Habilitar Row Level Security (RLS)
alter table vtt.player_characters enable row level security;

-- Política RLS compartida idéntica a vtt.library_assets (todos los másteres autenticados)
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'vtt'
      and tablename = 'player_characters'
      and policyname = 'vtt_player_characters_shared_policy'
  ) then
    execute 'create policy "vtt_player_characters_shared_policy" on vtt.player_characters for all to authenticated using (true) with check (true)';
  end if;
end $$;

grant select, insert, update, delete on vtt.player_characters to authenticated;
