# Telekocsi — JMeter terheléses teszt (PERF-20261211)

**Dátum:** 2026-12-10 22:51 – 2026-12-11 08:25 (CET) · **Rendszer:** éles (https://carpool-tawny.vercel.app, Supabase `yctezzkwrzncgsvzhbjk`, ingyenes csomag) · **Eszköz:** Apache JMeter 5.6.3 (Java 25), a felhasználó Windows gépéről, nem-GUI módban · **Tesztterv:** `qa-load-test/jmeter/carpool-load-v2.jmx`

## Összefoglaló

| Terület | Eredmény | Értékelés |
|---|---|---|
| Lépcsős terhelés 5 → 10 → 20 → 50 vendég + 2 belépett felhasználó | 4 773 kérés, **0 hiba**; átlag 59–64 ms, p95 76–82 ms, p99 109–145 ms | ✅ Nincs telítődés, a válaszidő a terheléssel nem romlik |
| Áteresztés | 3,2 → 5,3 → 9,6 → 22,4 kérés/s (lineáris) | ✅ |
| Párhuzamos foglalás (3 utas egyszerre, 2 szabad hely, 3 kör) | körönként pontosan 2 sikeres + 1 „nincs elég szabad hely”; 0 túlfoglalás | ✅ A szerveroldali zárolás helyes |

**Döntés:** a rendszer 50 párhuzamos (valósághű, 1–3 s gondolkodási idős) felhasználóig hibátlan, a válaszidő stabilan ~60 ms. Blokkoló probléma nincs.

## 1. Forgatókönyvek

| # | Szálcsoport | Tartalom |
|---|---|---|
| 1 | Vendég böngészés | főoldal 1. és 2. oldal (24/oldal, pontos szám), település-keresés (`search_places`), szűrés célállomásra (Pécs), út részletei; 1–3 s gondolkodási idő |
| 2 | Belépett felhasználó (olvasás) | szálanként egyszeri belépés (`auth/v1/token`), majd főoldal, Foglalásaim, Hirdetéseim, Utasaim, új utasok száma |
| 3 | Párhuzamos foglalás | szinkronizáló időzítővel egyszerre induló `book_ride` ugyanarra a hirdetésre, majd 2–4 s múlva `cancel_booking` |

Tesztfiókok: `jfkovesi+qa2…qa5` (Admin API-val létrehozva, megerősített e-maillel, `QA_` felhasználónévvel; a jelszavak csak a felhasználó helyi CSV-jében). Csak a publikus API-kulcs került a teszttervbe.

## 2. Lépcsős terhelés — eredmények (lépcsőnként 120 s, 30 s felfutás)

| Vendég szál | Kérés | Hiba | Átlag | p90 | p95 | p99 | Max | Áteresztés |
|---|---|---|---|---|---|---|---|---|
| 5 (+2) | 376 | 0% | 64 ms | 75 ms | 82 ms | 145 ms | 455 ms | 3,2/s |
| 10 (+2) | 620 | 0% | 63 ms | 75 ms | 81 ms | 115 ms | 417 ms | 5,3/s |
| 20 (+2) | 1 140 | 0% | 62 ms | 74 ms | 79 ms | 109 ms | 394 ms | 9,6/s |
| 50 (+2) | 2 637 | 0% | 59 ms | 69 ms | 76 ms | 128 ms | 600 ms | 22,4/s |

**Műveletenként, 50 szálnál:**

| Művelet | n | Átlag | p95 | p99 |
|---|---|---|---|---|
| Főoldal 1. oldal (pontos számmal) | 527 | 64 ms | 91 ms | 162 ms |
| Főoldal 2. oldal | 515 | 58 ms | 73 ms | 90 ms |
| Település-keresés | 505 | 56 ms | 71 ms | 124 ms |
| Szűrés célállomásra | 496 | 59 ms | 75 ms | 141 ms |
| Út részletei | 488 | 56 ms | 70 ms | 88 ms |
| Belépett: főoldal / Foglalásaim / Hirdetéseim / Utasaim / új utasok | 20–22 | 57–64 ms | 69–99 ms | — |
| Belépés (`auth/v1/token`) | 2 | 377 ms | 600 ms | — |

A belépés lassabb volta várt (bcrypt jelszó-ellenőrzés), szálanként egyszer fut. A ritka 400–600 ms-os maximumok egyediek (új TLS-kapcsolat), p99 alatt maradnak.

Összevetés a PERF-20261209 böngészős méréssel (20 VU, ~9,6 kérés/s): akkor p50 84 ms / p95 119 ms, most 20 szálnál átlag 62 ms / p95 79 ms — azonos nagyságrend, a különbség a kliens (natív JMeter vs. böngésző-JS) és a KAN-60 lapozás (kisebb válaszok) hatása.

## 3. Párhuzamos foglalás — eredmények

Hirdetés: `843a80c2-493e-4c03-86d4-f93c0db408f0` (qa2, Budapest → Debrecen, 2026-12-12 10:00, 2 hely). Foglalók: qa3, qa4, qa5; 3 szál × 3 kör.

| Kör | Sikeres foglalás | Elutasítva (400, „nincs elég szabad hely”) | Lemondva (204) |
|---|---|---|---|
| 1 | 2 (357 / 366 ms, hideg) | 1 | 2 |
| 2 | 2 (82 / 84 ms) | 1 | 2 |
| 3 | 2 (72 / 79 ms) | 1 | 2 |

**Adatbázis-ellenőrzés a futás után:** 6 foglalás, mind `cancelled`; körönként pontosan 2 jött létre (azonos ezredmásodpercben indított kérésekből); egyszer sem volt 2-nél több aktív foglalás; a hirdetésen újra 2 szabad hely.

A JMeter 6 „hibát” jelzett (33%): mind a 6 a sikeres lemondás volt — a `cancel_booking` üres törzsű `204 No Content`-et ad, és a válasz-szöveget vizsgáló asszerció ezt „Response was null”-ként buktatta. **Tesztterv-hiba, nem alkalmazáshiba;** az asszerció HTTP 204-re javítva (újrafuttatás opcionális).

## 4. Mellékmegállapítások

- **Regisztráció meglévő e-maillel:** semleges „Nézd meg a postafiókodat” üzenet, fiók nem jön létre, levél nem megy (Supabase `user_repeated_signup`). Szándékos felderítés-védelem (KAN-44). UX-javaslat: a fiók tulajdonosa kapjon „valaki ezzel a címmel próbált regisztrálni” levelet.
- **Dashboard „Add user” nem működik:** a `handle_new_user` trigger kötelezően kér `username`, `full_name`, `phone` metaadatot → „Database error creating new user”. Tesztfiók csak Admin API-val, metaadattal hozható létre (`create_qa_users.ps1`).
- **Supabase secret kulcs PowerShell 5.1-ből:** az alapértelmezett „Mozilla/5.0…” User-Agent miatt a Supabase böngészőnek nézi és tiltja; az `sb_secret_` kulcs csak `apikey` fejlécben mehet, Bearerként nem.
- **Az út adatlapjának nincs saját URL-je** (már nyilvántartva: KAN-67).
- **Mailgun sandbox:** a `+qa` címek nem jóváhagyott címzettek, a foglalási/lemondási levelek „Rejected” állapotba kerülnek (KAN-62); a foglalást ez nem befolyásolja.

## 5. Korlátok

- Egy kliens (otthoni gép, egy internetkapcsolat); a gondolkodási idő miatt 50 szál ≈ 22 kérés/s — valósághű forgalom, nem a szerver felső határa. A töréspont ismeretlen; stresszteszt (100–200 szál, gondolkodási idő nélkül) csak az ingyenes csomag korlátainak tudatában javasolt.
- Kis adatmennyiség (~22 aktív hirdetés); nagy adatmennyiségre lásd PERF-VOL (2026-12-09).
- A JMeter 5.6.3 beépített Groovy-ja Java 25-tel nem fut — a tesztterv ezért Groovy-mentes (`__jexl3`, `__urlencode`, Response Assertion).

## 6. Futtatás

```
cd qa-load-test\jmeter
run_steps.bat                                   (lépcsős, ~10 perc)
run_booking.bat <hirdetés-uuid> 3 3             (párhuzamos foglalás)
powershell -ExecutionPolicy Bypass -File .\create_qa_users.ps1   (tesztfiókok)
```
Részletek: `qa-load-test/jmeter/README.md`.
