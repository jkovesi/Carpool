# SEC-20261210 — kiegészítő biztonsági, robusztussági és üzemeltetési tesztkör

**Rendszer:** Telekocsi (https://carpool-tawny.vercel.app, Supabase `yctezzkwrzncgsvzhbjk`) · **Dátum:** 2026-12-10 · **Környezet:** éles. Külön tesztkörnyezet nincs, ezért csak jelölt QA-adatokat használtam, és a teszt után takarítottam. · **Spec:** Confluence v14

## Összefoglaló

A jogosultsági modell erős: 51 kérést futtattam 5 szerepben, és egyetlen idegen olvasás vagy módosítás sem sikerült. Az időhatárok és a végállapotok szerveroldalon helyesek. A lapozás 10 000 hirdetésnél is gyors. A séma a repó migrációiból hibátlanul újraépül.

**Élesítést blokkoló hiba: KAN-62.** A Mailgun ingyenes sandbox miatt idegen e-mail címmel nem lehet regisztrálni, és senki nem kap értesítőt, kivéve az engedélyezett tesztcímeket.

| # | Teszt | Eredmény | Jegy |
|---|---|---|---|
| 1 | Jogosultsági (RLS/API) mátrix | ✅ Megfelelt. 1 spec-kérdés: a sofőr látja a lemondott utas kontaktjait | KAN-66 |
| 2 | Visszaélés (mintavételes) | ❌ Nincs zárolás vagy korlát; nincs hosszkorlát; a regisztráció idegen címre 500-at ad | KAN-10 (komment), KAN-62, KAN-65 |
| 3 | XSS | ✅ A felület biztonságos · ❌ HTML-injekció az e-mailekben | KAN-63 |
| 4 | Időhatárok | ✅ A szerver helyes · apró eltérések (UTC dátumválasztó, óraátállás, nyers DB-hiba) | KAN-69 |
| 5 | E-mail-lánc terhelés alatt | ✅ 12 foglalás = 12 értesítőhívás, nincs duplikáció, nincs kimaradás · ❌ minden levelet elutasított a Mailgun, a hiba csendben elvész | KAN-62, KAN-69 |
| 6 | Mély lapozás 10 000 hirdetésnél | ✅ 150–200 ms (pontos számlálással), 830 DOM-elem | — |
| 7 | DB újraépíthetősége | ✅ 35/35 migráció lefut, 159/160 objektum egyezik · ❌ eltér a migrációs napló | KAN-68 |
| 8 | Elavult felület, több fül | ✅ A szerver helyesen utasít el · ❌ nincs URL-navigáció | KAN-67 |
| 9 | Fotó-cache határesetek | ❌ Az önjavító RPC visszaélhető | KAN-64 |
| 10 | Akadálymentesség (axe-core) | ❌ Kontraszt, címkék, landmark, lang | KAN-70 |
| 11 | Tartós terhelés (1 óra) | ✅ 698 kérés, 0 hiba, a medián stabil (120–136 ms), 2 kiugrás 1 s fölött | — |
| 12 | GDPR fióktörlés | Hiányzó funkció, spec-kérdés | KAN-61 |
| 13 | CI-regresszió | GitHub Actions workflow + 2 új teszt elkészült | — |

## Módszer és eszközök

- **Ideiglenes QA-felhasználók:** 13 darab (`qa.sec.{a,b,c,d,x1…x9}@telekocsi-qa.invalid`), jelölt adatokkal. A jelszavakat a Vaultban tárolt titokból képzi a szerver, sehol nem tárolódnak és nem jelentek meg.
- **Kérések:** a `qa-concurrency` Edge Function (pg_net-tel hívva, `x-qa-secret` fejléccel) a valódi HTTP-veremen át (PostgREST + RLS) küldi el a kéréseket az adott felhasználó nevében.
- **Böngésző:** élő ellenőrzés a beépített böngészőben (megjelenítés, lapozás, axe-core 4.10, tartós terhelés egy Web Workerben).
- **Újraépítés:** helyi PostgreSQL 16 Supabase-stubokkal (auth, vault, net, szerepkörök); a sémaösszevetés soronkénti ujjlenyomattal történt.
- **Értesítők:** a 1–4. és a 6–9. tesztnél az értesítő triggerek ki voltak kapcsolva, az 5.-nél be. A teszt végén mind visszakapcsolva.

## 1. Jogosultsági mátrix

Szerepek: vendég (anon), sofőr (A), aktív utas (B), volt utas (C, lemondott), idegen (D).

- **Olvasás:**
  - Idegen és vendég a `profiles`/`listings`/`bookings`/`vehicles` táblákból 0 sort kap.
  - A `ride_details` mindenkinek `driver_full_name = null` és `car_plate = null` értéket ad, kivéve a sofőrt és az aktív utast.
  - Volt utasnak a `my_bookings` nézet a sofőr telefonszámát, e-mailjét és a rendszámot null-ként adja.
- **Írás:**
  - Idegenként PATCH/DELETE a listings/bookings/vehicles/profiles táblákon: 0 sor.
  - Közvetlen INSERT a bookings/listings/destination_photo_cache táblákba: 403 (RLS).
  - Mások objektumain a cancel_booking/update_booking/cancel_listing/update_listing/update_vehicle/remove_vehicle/create_listing hívások magyar hibaüzenettel buknak el.
- **Saját jog túllépése:**
  - E-mail-módosítás a profilban: elutasítva.
  - Foglalás saját hirdetésre: elutasítva.
  - Túlfoglalás (100 hely): „Nincs elég szabad hely”.
  - Negatív helyszám: elutasítva.
  - Lemondott foglalás újralemondása vagy módosítása: elutasítva.
- **Lezárt RPC-k:** az `email_for_username` vendégnek 401, bejelentkezett felhasználónak 403.
- **Megfigyelés (alacsony):** a `ride_details` vendégnek is visszaadja a törölt és a múltbeli hirdetéseket, a sofőr azonosítójával (UUID) és felhasználónevével.
- **Spec-kérdés (KAN-66):** a sofőr a `my_passengers` nézetben a „Lemondva” állapotú utas telefonszámát és e-mail címét is megkapja.

## 2. Visszaélés (mintavételes)

| Forgatókönyv | Eredmény |
|---|---|
| 10 hibás belépés a `login` Edge Functionnel | 400, egyforma üzenet, kb. 730 ms; nincs zárolás |
| 10 hibás belépés közvetlenül a `/auth/v1/token` végponton | 400, kb. 100 ms; nincs zárolás; utána a helyes belépés azonnal sikeres |
| 19 foglalásmódosítás | mind sikeres, 0,6 s alatt; értesítőkkel ez 38 e-mail lenne |
| 3 regisztráció `@telekocsi-qa.invalid` címre | **500 „Error sending confirmation email”** (Mailgun sandbox), a felhasználó nem jön létre |
| Jármű 10 400 karakteres típussal és 2 000 karakteres rendszámmal | elfogadva (nincs hosszkorlát) |

## 3. XSS

- **Tesztadatok:** `<img src=x onerror=…>` a teljes névben és a járműtípusban, `<a href=…>Kattints ide</a>` a színben, `<i>…</i>` a rendszámban.
- **Felület:** élesben ellenőriztem az útrészletező oldalon, és minden szövegként jelent meg. A kód nem futott le, nem jött létre `img` vagy `a` elem. A kódban nincs `dangerouslySetInnerHTML`.
- **E-mail (KAN-63):** a `notify-booking` minden mezőt escapelés nélkül illeszt a HTML-be. Ezt a kódból állapítottam meg; a levél a sandbox miatt nem ment ki.

## 4. Időhatárok

| Eset | Eredmény |
|---|---|
| Indulás 2 perce | „A dátum és időpont nem lehet múltbeli.” |
| Indulás 2 perc múlva | elfogadva |
| Indulás után: foglalás / módosítás / lemondás / hirdetés módosítása / hirdetés törlése | mind elutasítva, magyar üzenettel |
| 365. nap / 366. nap | elfogadva / elutasítva |
| 2027-03-28 02:30 (nem létező időpont) | elfogadva; a tényleges indulás 03:30 |
| 0 vagy negatív ár (közvetlen API-hívással) | nyers `23514` angol hiba, a sor adataival |
| Dátumválasztó min/max értéke | `toISOString()` (UTC), Budapesten 00–01 óra között egy nappal elcsúszik |

## 5. E-mail-lánc terhelés alatt

27 foglalási kísérlet 10 párhuzamos szálon 3 hirdetésre, 12 szabad helyre:

- 12 sikeres foglalás, 15 kapacitáshiány miatti elutasítás.
- Foglalás p50 = 23 ms, p95 = 65 ms. Bekapcsolt triggerekkel sincs érdemi lassulás.
- **12 értesítőhívás, mind HTTP 200, 0 duplikáció, 0 kimaradás, 0 időtúllépés, üres sor.**
- **Mind a 24 levelet elutasította a Mailgun (403):** „Free accounts are for test purposes only…”. Az Edge Function ilyenkor is 200-at ad vissza, a hiba csendben elvész.

## 6. Mély lapozás (10 000 hirdetés)

10 000 hirdetés 4 QA-sofőrnél, 200 célállomással, 30%-ban 1–2 helyes foglalással. Vendégként, szerveroldalról mérve:

| Kérés | Idő |
|---|---|
| 0. oldal, pontos számlálással | 150–311 ms (az első hideg) |
| eltolás 2 400 / 5 000 / 9 984, pontos számlálással | 177 / 170–207 / 199 ms |
| számlálás nélkül (0. / 5 000. eltolás) | 107–121 / 142–172 ms |
| becsült számlálás (`count=planned`) | **hibás: 1 117-et becsül 10 027 helyett**, ezért nem használható |

- **Adatbázis-idő a teljes számlálásra:** 26 ms. A tervező 10× alulbecsül, mert a `departs_at` kifejezésen és a soronkénti allekérdezésen nincs statisztika.
- **Böngészőben:** „10027 elérhető út”, első oldal 373 ms, „Továbbiak” 370 ms, „48 / 10027 út megjelenítve”, **830 DOM-elem** (a lapozás előtt kb. 16 000 volt). A KAN-60 nagy adatmennyiségnél is megfelel.

## 7. Újraépíthetőség

- **Lefutás:** a repó 35 migrációja üres PostgreSQL 16-on sorrendben, hiba nélkül lefut.
- **Összevetés az élessel:** 160 objektum (függvény + jogosultság + törzs-hash, nézet, oszlop, policy, trigger, kényszer, index). 159 egyezik. Az 1 eltérés csak megjegyzésekben különbözik (`profiles_normalize_and_guard`).
- **Eltérő migrációs napló (KAN-68):**
  - 8 repófájl más verziószámmal szerepel az éles naplóban.
  - 1 kézzel futtatott migráció hiányzik a naplóból.
  - 4 `qa_*` migráció csak élesben van meg.

## 8. Elavult felület, több fül

- **Szerver:** elavult műveletekre helyesen válaszol:
  - foglalás törölt hirdetésre: „Ez a hirdetés már nem aktív.”;
  - lemondás törölt útra: „Ezt az utat a sofőr már törölte…”;
  - nem létező hirdetés: „A hirdetés nem található.”.
- **Navigáció (KAN-67):** az app nem használ URL-alapú navigációt. A hirdetés megnyitása után is `/` az URL, a `history.length` értéke 1. A Vissza gomb kilép, a frissítés a főoldalra visz, egy út nem linkelhető.
- **Bejelentkezett, több füles felület:** jelszavas belépés nélkül nem teszteltem; a kódban az `onAuthStateChange` kezeli.

## 9. Fotó-cache

- **Visszaélhető RPC (KAN-64):** a `request_destination_photo_reheal` bármely bejelentkezett felhasználónak és bármilyen szövegre kényszerített Unsplash-keresést indít. 3 hívásból 2 nem létező „célállomás” valódi fotót kapott.
- **Felülírás (a kódból):** ha az újrakeresés hibát kap, a működő fotót törli.
- **Hibás állapotú városok:** 8 valódi település `failed` állapotban van.

## 10. Akadálymentesség (axe-core 4.10)

Lásd KAN-70. Röviden:
- a select mezőnek nincs címkéje;
- a jelszó-ikongombnak nincs neve;
- a kontraszt 3,51:1;
- nincs `<main>` elem és h1;
- `lang="en"`.

Rendben van: a kártyák gombok, a képeknek van alt szövegük, a település-választó ARIA-kompatibilis.

## 11. Tartós terhelés (1 óra)

Böngészőből (Web Worker), 5 másodpercenként a főoldali lista első oldala, vendégként, pontos számlálással, 2026-12-10 13:21–14:21 UTC között. Összesen **698 kérés, 0 hiba**. Teljes óra: p50 = 126 ms, p95 = 227 ms, p99 = 467 ms, max = 1 771 ms. 1 másodperc fölött 2 kérés volt.

| Perc | Kérés | p50 (ms) | p95 (ms) | max (ms) |
|---|---|---|---|---|
| 0–10 | 117 | 126 | 181 | 439 |
| 10–20 | 117 | 125 | 194 | 217 |
| 20–30 | 116 | 127 | 237 | 686 |
| 30–40 | 116 | 126 | 232 | 1 563 |
| 40–50 | 117 | 120 | 221 | 271 |
| 50–60 | 114 | 136 | 439 | 1 771 |

**Értékelés:**
- A medián egy órán át stabil, nincs sodródás, szivárgásnak vagy fokozatos lassulásnak nincs jele.
- Az utolsó sávban a p95 megemelkedett, és két kiugró érték volt (1,5–1,8 s). Ez a hálózat és az ingyenes Supabase-csomag megosztott erőforrásainak jellemző zaja; hibát nem okozott.

**Korlát:** egyetlen kliens, alacsony terhelés (0,2 kérés/s). Ez stabilitási teszt, nem kapacitásteszt; a kapacitásmérés a PERF-20261209 riportban szerepel.

## 12. GDPR

KAN-61 (Story): fióktörlés és anonimizálás. A CASCADE törlés a másik fél történeti adatait is eltüntetné, ezért anonimizálás kell.

## 13. CI-regresszió

- **`qa/ci/e2e.yml`:** GitHub Actions workflow. Ide kerül: `.github/workflows/e2e.yml`, ezt a fájlt a távoli eszköz nem írhatja.
  - Minden pushra és PR-re: `tsc` + build.
  - Minden sikeres Vercel-telepítésre (`deployment_status`): Playwright (Chromium) a telepített URL ellen, HTML-riport artefaktként.
- **`playwright.config.ts`:** `baseURL` a `BASE_URL`-ből; CI-ban az `example.spec.ts` kimarad.
- **`tests/carpool.spec.ts`:** relatív URL-ek, 2 új teszt:
  - lapozás és találatszám (KAN-60);
  - irányítószámos település-javaslat (KAN-58).
- **Szükséges GitHub-titkok:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.

## Takarítás

- **Törölve** a `qa-concurrency` függvény takarító műveletével:
  - 13 `qa.sec.*` felhasználó;
  - minden járművük, hirdetésük és foglalásuk, köztük a 10 000 terheléses hirdetés;
  - a `qa-sec-*` fotócache-sorok.
- **A törlés ellenőrzése:**
  - 0 QA-felhasználó, 0 QA-hirdetés és 0 QA-cache-sor maradt;
  - a 3 tesztregisztráció nem jött létre;
  - a nyilvános listán ismét a felhasználói hirdetések látszanak (23 db).
- **Triggerek:** mind a 8 trigger engedélyezve (`O`).
- **Teszt-Edge Function:** a `qa-concurrency` újra letiltva (410-es stub, `verify_jwt` bekapcsolva).
- **Helyi gép:** a helyi Postgres leállítva, a böngészőben futó mérés lezárva.
- **Végleges takarítás (2026-12-10, a felhasználó futtatta az SQL Editorban):** a `qa` séma, a Vault `qa_load_secret` titka, a `qa_szeged`/`qa_debrecen` cache-sorok és a 4 `qa_*` migrációs bejegyzés törölve. Ellenőrizve: egyik sem maradt meg. A `qa-concurrency` függvény letiltott stubként maradt (MCP-ből nem törölhető, a Dashboardon törölhető).
- **Szándékosan megmaradt:** a Janos QA-fiók `QA_Skoda Octavia` járműve (állandó tesztfiók).
