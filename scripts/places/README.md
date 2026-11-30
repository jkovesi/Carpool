# Helységtár (KAN-58, spec 2.6 / 4.29)

A `public/data/places-v1.json` a település-választó adatforrása. Az adatbázisba a
`public.import_places()` függvény tölti be (lásd `supabase/migrations/20261130100100_kan58_import_and_lockdown.sql`).

## Források
- **Magyarország:** [`hungarian-postal-codes`](https://www.npmjs.com/package/hungarian-postal-codes) (CC0-1.0) — minden település az irányítószámaival.
- **Európa többi része és népesség:** GeoNames (CC BY 4.0) az [`all-the-cities`](https://www.npmjs.com/package/all-the-cities) (MIT) csomagon keresztül.
  A felületen forrásmegjelölés kötelező (a település-választó lenyíló listájának alján szerepel).
- **Magyar névváltozatok:** `exonyms.py` (kézzel összeállított lista, pl. Bécs / Wien, Kolozsvár / Cluj-Napoca).

## Lefedettség
Magyarország minden települése; a szomszédos országok (AT, SK, UA, RO, RS, HR, SI) 1 000 lakos feletti,
a többi európai ország 15 000 lakos feletti települései és fővárosai, valamint az `exonyms.py`-ban szereplő települések.

## Újragenerálás
```bash
cd scripts/places
npm i --no-save hungarian-postal-codes all-the-cities
node -e "const c=require('all-the-cities');require('fs').writeFileSync('cities_eu.json',JSON.stringify(c.filter(x=>'AL AD AT BY BE BA BG HR CY CZ DK EE FI FR DE GR HU IS IE IT XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO SM RS SK SI ES SE CH UA GB VA'.split(' ').includes(x.country)).map(x=>[x.cityId,x.name,x.country,x.featureCode,x.population])))"
python3 build.py ../../public/data/places-v1.json
```
A magyar települések azonosítója (100000000 + sorszám) a névsorrendből adódik — új verziónál a régi
azonosítókat meg kell tartani, ha már hirdetés hivatkozik rájuk.
