-- =====================================================================
-- AMIGO SECRETO DE NATAL — banco de dados (Supabase / PostgreSQL)
-- Cole este arquivo inteiro no SQL Editor do Supabase e clique em RUN.
-- ANTES DE RODAR: troque a senha administrativa na linha marcada abaixo.
-- NUNCA publique este arquivo com a senha real preenchida.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;            -- funções internas (não expostas na API)

-- ---------- Tabelas (todas bloqueadas para a API pública via RLS) ----------
create table if not exists public.app_config (
  id int primary key default 1 check (id = 1),
  admin_hash text,                               -- senha admin (hash bcrypt)
  registration_open boolean not null default true,
  draw_done boolean not null default false,
  drawn_at timestamptz
);
insert into public.app_config (id) values (1) on conflict do nothing;

create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,                 -- nome normalizado (único, sem acento)
  password text not null,                        -- código de acesso simples (visível só à admin)
  pin_hash text not null,                        -- PIN privado (hash; nem a admin vê)
  created_at timestamptz not null default now()
);

create table if not exists public.draw_results (  -- quem tirou quem (nunca exposta)
  giver_id uuid primary key references public.participants(id) on delete cascade,
  receiver_id uuid not null unique references public.participants(id) on delete cascade
);

create table if not exists public.sessions (
  token text primary key,
  participant_id uuid not null references public.participants(id) on delete cascade,
  is_admin boolean not null default false,
  expires_at timestamptz not null default now() + interval '30 days'
);

create table if not exists public.attempts (      -- limite de tentativas de login/PIN
  key text not null,
  at timestamptz not null default now()
);
create index if not exists attempts_key_at on public.attempts (key, at);

-- ---------- Senha administrativa (TROQUE antes de rodar!) ----------
update public.app_config
   set admin_hash = extensions.crypt('TROQUE-ESTA-SENHA-ADMIN', extensions.gen_salt('bf'))
 where id = 1;

-- ---------- Funções internas ----------
create or replace function private.norm(t text) returns text language sql immutable as $$
  select regexp_replace(lower(translate(trim(coalesce(t,'')),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç',
    'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')), '\s+', ' ', 'g') $$;

create or replace function private.locked(p_key text, p_max int) returns boolean
language sql security definer set search_path = public as $$
  select count(*) >= p_max from public.attempts where key = p_key and at > now() - interval '10 minutes' $$;

create or replace function private.fail(p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.attempts where at < now() - interval '1 day';
  insert into public.attempts (key) values (p_key);
end $$;

create or replace function private.new_session(pid uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare t text := encode(gen_random_bytes(24), 'hex'); n text;
begin
  insert into public.sessions (token, participant_id) values (t, pid);
  select name into n from public.participants where id = pid;
  return json_build_object('token', t, 'name', n);
end $$;

create or replace function private.sess(p_token text) returns public.sessions
language plpgsql security definer set search_path = public as $$
declare s public.sessions;
begin
  select * into s from public.sessions where token = p_token and expires_at > now();
  if not found then raise exception 'Sessão expirada. Entre novamente.'; end if;
  return s;
end $$;

create or replace function private.need_admin(p_token text) returns public.sessions
language plpgsql security definer set search_path = public as $$
declare s public.sessions;
begin
  s := private.sess(p_token);
  if not s.is_admin then raise exception 'Acesso restrito à administradora.'; end if;
  return s;
end $$;

-- ---------- API pública (chamada pelo site via RPC) ----------
-- Cadastro: gera a senha (primeironome + 22/12) e cria a sessão.
create or replace function public.register(p_name text, p_pin text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_name text := regexp_replace(trim(coalesce(p_name,'')), '\s+', ' ', 'g');
  v_pw text; v_id uuid; v_sess json; cfg public.app_config;
begin
  select * into cfg from public.app_config where id = 1 for share;
  if cfg.draw_done or not cfg.registration_open then
    raise exception 'Os cadastros estão encerrados.'; end if;
  if length(v_name) < 3 or position(' ' in v_name) = 0 then
    raise exception 'Informe seu nome completo (nome e sobrenome).'; end if;
  if coalesce(p_pin,'') !~ '^\d{4,6}$' then
    raise exception 'O PIN deve ter de 4 a 6 números.'; end if;
  v_pw := regexp_replace(private.norm(split_part(v_name, ' ', 1)), '[^a-z0-9]', '', 'g') || '22/12';
  begin
    insert into public.participants (name, name_key, password, pin_hash)
    values (v_name, private.norm(v_name), v_pw, crypt(p_pin, gen_salt('bf')))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Este nome já está cadastrado. Use "Já estou cadastrado".';
  end;
  v_sess := private.new_session(v_id);
  return json_build_object('token', v_sess->>'token', 'name', v_name, 'password', v_pw);
end $$;

-- Login por nome completo + senha. Falhas retornam {error} (para contar tentativas).
create or replace function public.login(p_name text, p_password text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare k text := 'login:' || private.norm(p_name); p public.participants;
begin
  if private.locked(k, 5) then
    return json_build_object('error', 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'); end if;
  select * into p from public.participants where name_key = private.norm(p_name);
  if not found then
    perform private.fail(k); return json_build_object('error', 'Nome ou senha incorretos.'); end if;
  if p.password <> private.norm(p_password) then
    perform private.fail(k); return json_build_object('error', 'Nome ou senha incorretos.'); end if;
  delete from public.attempts where key = k;
  return private.new_session(p.id);
end $$;

create or replace function public.logout(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from public.sessions where token = p_token $$;

-- Estado da tela: o participante vê só nomes e status. Nunca resultados.
create or replace function public.get_state(p_token text) returns json
language plpgsql security definer set search_path = public as $$
declare s public.sessions; me public.participants; cfg public.app_config;
begin
  s := private.sess(p_token);
  select * into me from public.participants where id = s.participant_id;
  select * into cfg from public.app_config where id = 1;
  return json_build_object(
    'me', json_build_object('id', me.id, 'name', me.name),
    'is_admin', s.is_admin,
    'registration_open', cfg.registration_open,
    'drawn', cfg.draw_done,
    'count', (select count(*) from public.participants),
    'participants', (select coalesce(json_agg(json_build_object('id', id, 'name', name) order by name), '[]'::json)
                       from public.participants));
end $$;

-- Revelação: só devolve o amigo de QUEM está autenticado e digitou o PIN certo.
create or replace function public.reveal(p_token text, p_pin text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; me public.participants; k text; r text;
begin
  s := private.sess(p_token); k := 'pin:' || s.participant_id;
  if not (select draw_done from public.app_config where id = 1) then
    return json_build_object('error', 'O sorteio ainda não foi realizado.'); end if;
  if private.locked(k, 5) then
    return json_build_object('error', 'Muitas tentativas. Aguarde alguns minutos.'); end if;
  select * into me from public.participants where id = s.participant_id;
  if me.pin_hash <> crypt(coalesce(p_pin, ''), me.pin_hash) then
    perform private.fail(k); return json_build_object('error', 'PIN incorreto.'); end if;
  delete from public.attempts where key = k;
  select p.name into r from public.draw_results d
    join public.participants p on p.id = d.receiver_id where d.giver_id = me.id;
  return json_build_object('name', r);
end $$;

-- ---------- Administração (verificada no servidor) ----------
create or replace function public.admin_login(p_token text, p_password text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; k text; h text;
begin
  s := private.sess(p_token); k := 'admin:' || s.participant_id;
  if private.locked(k, 5) then
    return json_build_object('error', 'Muitas tentativas. Aguarde alguns minutos.'); end if;
  select admin_hash into h from public.app_config where id = 1;
  if h is null or h <> crypt(coalesce(p_password, ''), h) then
    perform private.fail(k); return json_build_object('error', 'Senha administrativa incorreta.'); end if;
  delete from public.attempts where key = k;
  update public.sessions set is_admin = true where token = p_token;
  return json_build_object('ok', true);
end $$;

create or replace function public.admin_list(p_token text) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin(p_token);
  return (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'password', password)
                                   order by name), '[]'::json) from public.participants);
end $$;

create or replace function public.admin_rename(p_token text, p_id uuid, p_name text) returns json
language plpgsql security definer set search_path = public as $$
declare v_name text := regexp_replace(trim(coalesce(p_name,'')), '\s+', ' ', 'g');
begin
  perform private.need_admin(p_token);
  if (select draw_done from public.app_config where id = 1) then
    raise exception 'O sorteio já foi realizado.'; end if;
  if length(v_name) < 3 or position(' ' in v_name) = 0 then
    raise exception 'Informe o nome completo (nome e sobrenome).'; end if;
  begin
    update public.participants
       set name = v_name, name_key = private.norm(v_name),
           password = regexp_replace(private.norm(split_part(v_name, ' ', 1)), '[^a-z0-9]', '', 'g') || '22/12'
     where id = p_id;
  exception when unique_violation then
    raise exception 'Já existe um participante com esse nome.';
  end;
  return json_build_object('ok', true);
end $$;

create or replace function public.admin_delete(p_token text, p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare s public.sessions;
begin
  s := private.need_admin(p_token);
  if (select draw_done from public.app_config where id = 1) then
    raise exception 'O sorteio já foi realizado.'; end if;
  if p_id = s.participant_id then raise exception 'Você não pode excluir a si mesma.'; end if;
  delete from public.participants where id = p_id;
  return json_build_object('ok', true);
end $$;

create or replace function public.admin_set_registration(p_token text, p_open boolean) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_admin(p_token);
  update public.app_config set registration_open = p_open where id = 1 and not draw_done;
  return json_build_object('ok', true);
end $$;

-- SORTEIO: permutação cíclica aleatória (nenhum ponto fixo), tudo em UMA transação.
-- Não devolve resultado algum; só confirma que foi feito.
create or replace function public.admin_draw(p_token text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare cfg public.app_config; ids uuid[]; n int; i int;
begin
  perform private.need_admin(p_token);
  select * into cfg from public.app_config where id = 1 for update;   -- trava contra clique duplo
  if cfg.draw_done then raise exception 'O sorteio já foi realizado.'; end if;
  select array_agg(id order by gen_random_uuid()) into ids from public.participants;
  n := coalesce(array_length(ids, 1), 0);
  if n < 2 then raise exception 'São necessários pelo menos 2 participantes.'; end if;
  for i in 1..n loop
    insert into public.draw_results (giver_id, receiver_id)
    values (ids[i], ids[case when i = n then 1 else i + 1 end]);
  end loop;
  update public.app_config set draw_done = true, registration_open = false, drawn_at = now() where id = 1;
  return json_build_object('ok', true);
end $$;

-- ---------- Permissões: a API pública só enxerga as funções abaixo ----------
alter table public.app_config   enable row level security;
alter table public.participants enable row level security;
alter table public.draw_results enable row level security;
alter table public.sessions     enable row level security;
alter table public.attempts     enable row level security;   -- sem policies = ninguém lê direto

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on schema private from public, anon, authenticated;

grant execute on function
  public.register(text, text), public.login(text, text), public.logout(text),
  public.get_state(text), public.reveal(text, text), public.admin_login(text, text),
  public.admin_list(text), public.admin_rename(text, uuid, text), public.admin_delete(text, uuid),
  public.admin_set_registration(text, boolean), public.admin_draw(text)
to anon;
