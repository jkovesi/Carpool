-- KAN-58 (spec v13, 2.6 + 4.29): helységtár és település-választó.
-- A helységtár adatait (public/data/places-v1.json) a frontend élesítése után
-- a public.import_places() tölti be; ez a migráció csak a sémát hozza létre,
-- és visszafelé kompatibilis a régi (szabad szöveges) frontenddel.

create extension if not exists unaccent with schema extensions;

-- Kis/nagybetű- és ékezetfüggetlen alak (pl. „Gyömrő” → „gyomro”).
create or replace function public.place_normalize(p text)
returns text
language sql
stable
set search_path = public, extensions
as $$
  select lower(extensions.unaccent(coalesce(btrim(p), '')));
$$;

create table if not exists public.places (
  id            integer primary key,
  name          text not null check (btrim(name) <> ''),
  local_name    text,
  alt_name      text,
  country_code  char(2) not null,
  country_name  text not null,
  postal_codes  text[] not null default '{}',
  population    integer not null default 0,
  search_names  text[] not null default '{}',
  search_tokens text[] not null default '{}',
  source        text not null,
  created_at    timestamptz not null default now()
);

comment on table public.places is
  'Helységtár (spec 2.6): Magyarország összes települése irányítószámokkal + európai települések (GeoNames, CC BY 4.0).';

alter table public.places enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'places'
                 and policyname = 'places: publikusan olvasható') then
    create policy "places: publikusan olvasható" on public.places
      for select to anon, authenticated using (true);
  end if;
end $$;

-- Írási policy nincs: az RLS miatt anon/authenticated nem írhatja a táblát.

-- Betöltés/frissítés JSON-ból (csak postgres/service_role futtathatja).
create or replace function public.import_places(p_data jsonb)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_count integer;
begin
  with src as (
    select (r->>0)::int as id,
           r->>1 as name,
           nullif(r->>2, '') as local_name,
           r->>3 as cc,
           coalesce(array(select jsonb_array_elements_text(r->4)), '{}') as codes,
           coalesce((r->>5)::int, 0) as pop,
           nullif(r->>6, '') as alt_name
      from jsonb_array_elements(p_data->'rows') r
  ), prepared as (
    select s.*,
           coalesce(p_data->'countries'->>s.cc, s.cc) as country_name,
           array(select distinct public.place_normalize(n)
                   from unnest(array[s.name, s.local_name, s.alt_name]) n
                  where n is not null) as names
      from src s
  )
  insert into public.places (id, name, local_name, alt_name, country_code, country_name,
                             postal_codes, population, search_names, search_tokens, source)
  select id, name, local_name, alt_name, cc, country_name, codes, pop, names,
         array(select distinct t
                 from unnest(names) n, regexp_split_to_table(n, '[^a-z0-9]+') t
                where t <> ''),
         case when cc = 'HU' then 'hungarian-postal-codes' else 'geonames' end
    from prepared
  on conflict (id) do update
     set name = excluded.name, local_name = excluded.local_name, alt_name = excluded.alt_name,
         country_code = excluded.country_code, country_name = excluded.country_name,
         postal_codes = excluded.postal_codes, population = excluded.population,
         search_names = excluded.search_names, search_tokens = excluded.search_tokens,
         source = excluded.source;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.import_places(jsonb) from public, anon, authenticated;

-- Javaslatok (4.29): min. 2 karakter, max. 10 találat; név/szókezdet vagy
-- irányítószám-előtag; sorrend: pontos egyezés, magyar, név eleje, népesség.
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
  with q as (
    select public.place_normalize(p_q) as raw
  ), qq as (
    select raw,
           replace(replace(replace(raw, '\', '\\'), '%', '\%'), '_', '\_') as esc,
           raw ~ '^[0-9]+$' as is_code
      from q
  )
  select p.id, p.name, p.local_name, p.country_code::text, p.country_name, p.postal_codes, p.population
    from public.places p, qq
   where length(qq.raw) >= 2
     and (
       (qq.is_code and exists (select 1 from unnest(p.postal_codes) c where c like qq.esc || '%'))
       or (not qq.is_code and (
             exists (select 1 from unnest(p.search_names) s where s like qq.esc || '%')
          or exists (select 1 from unnest(p.search_tokens) t where t like qq.esc || '%')))
     )
   order by
     (qq.raw = any (p.search_names)) desc,
     (p.country_code = 'HU') desc,
     (exists (select 1 from unnest(p.search_names) s where s like qq.esc || '%')) desc,
     p.population desc,
     p.name
   limit least(greatest(coalesce(p_limit, 10), 1), 20);
$$;

grant execute on function public.search_places(text, integer) to anon, authenticated;

-- Hirdetés ↔ település kapcsolat. A régi, szabad szöveges hirdetéseknél NULL
-- marad, ha nem illeszthetők (4.29 „Meglévő adatok”).
alter table public.listings add column if not exists from_place_id integer references public.places(id);
alter table public.listings add column if not exists to_place_id integer references public.places(id);
create index if not exists listings_from_place_idx on public.listings (from_place_id);
create index if not exists listings_to_place_idx on public.listings (to_place_id);

-- Új hirdetésfeladás: csak a helységtárból választott településsel (4.29).
create or replace function public.create_listing(
  p_vehicle_id uuid,
  p_from_place_id integer,
  p_to_place_id integer,
  p_ride_date date,
  p_ride_time time without time zone,
  p_price_huf integer,
  p_seats_total integer
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_type text;
  v_color text;
  v_plate text;
  v_seats int;
  v_from text;
  v_to text;
  v_id uuid;
begin
  select type, color, plate, seats into v_type, v_color, v_plate, v_seats
  from public.vehicles
  where id = p_vehicle_id and owner_id = auth.uid();

  if not found then
    raise exception 'A jármű nem található, vagy nem a tiéd.';
  end if;

  select name into v_from from public.places where id = p_from_place_id;
  if v_from is null then
    raise exception 'Az induló állomást a településlistából kell kiválasztani.';
  end if;

  select name into v_to from public.places where id = p_to_place_id;
  if v_to is null then
    raise exception 'A célállomást a településlistából kell kiválasztani.';
  end if;

  if p_from_place_id = p_to_place_id then
    raise exception 'Az induló és a célállomás nem lehet ugyanaz a település.';
  end if;

  if p_seats_total > v_seats then
    raise exception 'A hirdetett helyek száma (%) nem lehet több, mint a jármű férőhelye (%).', p_seats_total, v_seats;
  end if;

  if p_seats_total < 1 then
    raise exception 'Legalább 1 szabad helyet meg kell hirdetni.';
  end if;

  if (p_ride_date + p_ride_time) at time zone 'Europe/Budapest' < now() then
    raise exception 'A dátum és időpont nem lehet múltbeli.';
  end if;

  if p_ride_date > (current_date + 365) then
    raise exception 'A dátum legfeljebb 365 nappal lehet a mai naptól későbbre.';
  end if;

  insert into public.listings (
    driver_id, vehicle_id, from_city, to_city, from_place_id, to_place_id,
    ride_date, ride_time, price_huf, seats_total, car_type, car_color, car_plate, status
  ) values (
    auth.uid(), p_vehicle_id, v_from, v_to, p_from_place_id, p_to_place_id,
    p_ride_date, p_ride_time, p_price_huf, p_seats_total, v_type, v_color, v_plate, 'active'
  )
  returning id into v_id;

  return v_id;
end;
$function$;

revoke execute on function public.create_listing(uuid, integer, integer, date, time without time zone, integer, integer) from public, anon;
grant execute on function public.create_listing(uuid, integer, integer, date, time without time zone, integer, integer) to authenticated;

-- ride_details: a település-azonosítók a lista végére kerülnek (a régi oszlopok változatlanok).
create or replace view public.ride_details as
 SELECT l.id,
    l.driver_id,
    dp.username AS driver_username,
        CASE
            WHEN ((auth.uid() = l.driver_id) OR (EXISTS ( SELECT 1
               FROM bookings b
              WHERE ((b.listing_id = l.id) AND (b.passenger_id = auth.uid()) AND (b.status = 'active'::text))))) THEN dp.full_name
            ELSE NULL::text
        END AS driver_full_name,
    l.from_city,
    l.to_city,
    l.ride_date,
    l.ride_time,
    l.price_huf,
    l.seats_total,
    l.car_type,
    l.car_color,
        CASE
            WHEN ((auth.uid() = l.driver_id) OR (EXISTS ( SELECT 1
               FROM bookings b
              WHERE ((b.listing_id = l.id) AND (b.passenger_id = auth.uid()) AND (b.status = 'active'::text))))) THEN l.car_plate
            ELSE NULL::text
        END AS car_plate,
    l.status,
    COALESCE(( SELECT sum(b2.seats_booked) AS sum
           FROM bookings b2
          WHERE ((b2.listing_id = l.id) AND (b2.status = 'active'::text))), (0)::bigint) AS seats_booked,
    (l.seats_total - COALESCE(( SELECT sum(b2.seats_booked) AS sum
           FROM bookings b2
          WHERE ((b2.listing_id = l.id) AND (b2.status = 'active'::text))), (0)::bigint)) AS seats_available,
    l.created_at,
    ((l.ride_date + l.ride_time) AT TIME ZONE 'Europe/Budapest'::text) AS departs_at,
    l.cancelled_seats_snapshot,
    dpc.image_url AS destination_photo_url,
    dpc.status AS destination_photo_status,
    l.from_place_id,
    l.to_place_id
   FROM ((listings l
     JOIN profiles dp ON ((dp.id = l.driver_id)))
     LEFT JOIN destination_photo_cache dpc ON ((dpc.destination = normalize_destination(l.to_city))));

-- A meglévő (v13 előtti) hirdetések egyszeri illesztése a helységtárhoz
-- (4.29): ékezet- és kisbetű-független pontos névegyezés, magyar elsőbbséggel,
-- majd népesség szerint. A szöveges név nem változik. Az import után futtatandó.
create or replace function public.backfill_listing_places()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_count integer;
begin
  update public.listings l
     set from_place_id = coalesce(l.from_place_id, (
           select p.id from public.places p
            where public.place_normalize(l.from_city) = any (p.search_names)
            order by (p.country_code = 'HU') desc, p.population desc limit 1)),
         to_place_id = coalesce(l.to_place_id, (
           select p.id from public.places p
            where public.place_normalize(l.to_city) = any (p.search_names)
            order by (p.country_code = 'HU') desc, p.population desc limit 1))
   where l.from_place_id is null or l.to_place_id is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.backfill_listing_places() from public, anon, authenticated;
