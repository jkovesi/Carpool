-- KAN-58: a frontend élesítése (git push + Vercel deploy) UTÁN futtatandó.
-- Élesítve 2026-11-30: 16 348 település betöltve, 33 hirdetés illesztve, a régi create_listing visszavonva.
-- 1) A helységtár betöltése a publikus JSON-ból (pg_net), 2) a meglévő
-- hirdetések illesztése, 3) a régi, szabad szöveges create_listing tiltása
-- (4.29: szabad szöveg nem fogadható el).

-- 1. lépés: letöltés (aszinkron) — a visszaadott azonosítót jegyezd fel.
--   select net.http_get('https://carpool-tawny.vercel.app/data/places-v1.json', timeout_milliseconds := 60000);
-- 2. lépés: betöltés a válaszból (<id> = az 1. lépés eredménye):
--   select public.import_places(content::jsonb) from net._http_response where id = <id> and status_code = 200;
-- 2b. lépés (a 20261130100200 migráció után): select public.refresh_place_terms();
-- 3. lépés: meglévő hirdetések illesztése:
--   select public.backfill_listing_places();

-- 4. lépés: a régi (szöveges) hirdetésfeladás tiltása.
revoke execute on function public.create_listing(uuid, text, text, date, time without time zone, integer, integer)
  from public, anon, authenticated;
