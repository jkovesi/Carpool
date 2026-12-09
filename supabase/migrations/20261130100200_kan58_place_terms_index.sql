-- KAN-58: gyors előtag-keresés külön, indexelt kifejezéstáblával
-- (a tömb-unnest alapú teljes átvizsgálás ~375 ms volt, így ~6 ms).
-- Élesítve 2026-11-30. A helységtár újratöltése után:  select public.refresh_place_terms();
create table if not exists public.place_terms (
  place_id integer not null references public.places(id) on delete cascade,
  term     text collate "C" not null,
  kind     smallint not null,  -- 0 = teljes név, 1 = szókezdet, 2 = irányítószám
  primary key (term, kind, place_id)
);

alter table public.place_terms enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'place_terms'
                 and policyname = 'place_terms: publikusan olvasható') then
    create policy "place_terms: publikusan olvasható" on public.place_terms
      for select to anon, authenticated using (true);
  end if;
end $$;

create or replace function public.refresh_place_terms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v integer;
begin
  insert into public.place_terms (place_id, term, kind)
  select p.id, s, 0 from public.places p, unnest(p.search_names) s
  union
  select p.id, t, 1 from public.places p, unnest(p.search_tokens) t
  union
  select p.id, c, 2 from public.places p, unnest(p.postal_codes) c
  on conflict do nothing;
  get diagnostics v = row_count;
  return v;
end;
$$;

revoke execute on function public.refresh_place_terms() from public, anon, authenticated;

select public.refresh_place_terms();

create or replace function public.search_places(p_q text, p_limit integer default 10)
returns table (
  id integer,
  name text,
  local_name text,
  country_code text,
  country_name text,
  postal_codes text[],
  population integer
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with qq as (
    select x.raw, x.raw ~ '^[0-9]+$' as is_code
      from (select public.place_normalize(p_q) collate "C" as raw) x
  ), cand as (
    select t.place_id,
           bool_or(t.kind = 0 and t.term = qq.raw) as exact,
           bool_or(t.kind = 0) as name_prefix
      from public.place_terms t, qq
     where length(qq.raw) >= 2
       and t.term >= qq.raw
       and t.term < qq.raw || chr(1114111)
       and ((qq.is_code and t.kind = 2) or (not qq.is_code and t.kind < 2))
     group by t.place_id
  )
  select p.id, p.name, p.local_name, p.country_code::text, p.country_name, p.postal_codes, p.population
    from cand c
    join public.places p on p.id = c.place_id
   order by c.exact desc, (p.country_code = 'HU') desc, c.name_prefix desc, p.population desc, p.name
   limit least(greatest(coalesce(p_limit, 10), 1), 20);
$$;

grant execute on function public.search_places(text, integer) to anon, authenticated;
