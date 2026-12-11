# Telekocsi – JMeter terheléses teszt

Három párhuzamos forgatókönyv egy tesztfájlban (`carpool-load.jmx`). Mindegyik közvetlenül a Supabase API-t hívja, ugyanazokkal a kérésekkel, amelyeket a weboldal is küld:

| Szálcsoport | Mit csinál | Alapból |
|---|---|---|
| 1 – Vendég böngészés | főoldal 1. és 2. oldala (24-es lapozás, pontos találatszám), település-keresés, szűrés Pécsre, egy véletlen út részletei | `THREADS` = 5 szál, 30 s felfutás, 120 s |
| 2 – Belépett felhasználó | belépés, főoldal, Foglalásaim, Hirdetéseim, Utasaim, új utasok száma | `LOGGED_THREADS` = 2 szál |
| 3 – Párhuzamos foglalás és lemondás | minden szál **egyszerre** foglal 1 helyet ugyanarra az útra, 2–4 s múlva lemondja | **kikapcsolva** (`BOOKING_THREADS` = 0) |

A szálak között 1–3 s gondolkodási idő van, mint egy valódi felhasználónál.

## 1. Telepítés (egyszer)

1. **Java 17 vagy újabb:** https://adoptium.net → Temurin 21 (LTS), Windows x64 .msi. Telepítéskor jelöld be: „Set JAVA_HOME”.
2. **JMeter 5.6.3:** https://jmeter.apache.org/download_jmeter.cgi → `apache-jmeter-5.6.3.zip`. Csomagold ki például ide: `C:\apache-jmeter-5.6.3`.
3. Ellenőrzés PowerShellben: `C:\apache-jmeter-5.6.3\bin\jmeter.bat -v`
4. Kényelemből add hozzá a `C:\apache-jmeter-5.6.3\bin` mappát a PATH-hoz, vagy minden futtatás előtt: `set JMETER=C:\apache-jmeter-5.6.3\bin\jmeter.bat`

## 2. Tesztfiókok

A jelszavakat csak a saját gépeden, CSV-fájlban tárold. A `users.csv` és a `booking_users.csv` a `.gitignore` miatt nem kerül a repóba.

- `users.csv` (2. csoport): másold le a `users.example.csv` fájlt `users.csv` néven, és írd be a fiók(ok) jelszavát. Egy fiókot több szál is használhat.
- `booking_users.csv` (3. csoport): másold le a `booking_users.example.csv` fájlt. **Csak olyan fiók szerepeljen benne, amely nem a célhirdetés sofőrje** (saját hirdetésre nem lehet foglalni).
- **Ajánlott: szálanként külön fiók.** Ha két szál ugyanazzal a fiókkal foglal, a rendszer a 2. foglalást a meglévő módosításaként kezeli (spec 4.23), és a lemondáskor „már le van mondva” üzenet jöhet. A teszt ezt elvárt elutasításként kezeli, de így kevesebb a valódi párhuzamosság.
  Új tesztfiókot a `create_qa_users.ps1` scripttel hozz létre: `powershell -ExecutionPolicy Bypass -File .\create_qa_users.ps1`. A script a `users.csv` és a `booking_users.csv` minden sorához megerősített fiókot hoz létre (`QA_` felhasználónévvel, névvel, telefonszámmal), levelet nem küld, a már létezőket kihagyja. A service_role (secret) kulcsot bekéri, nem menti. **A Dashboard „Add user” gombja nem működik**, mert a regisztrációs trigger kötelezően kér felhasználónevet, nevet és telefonszámot.

## 3. Futtatás

Minden parancsot a `qa-load-test\jmeter` mappából futtass.

### A) Grafikus felület (kipróbáláshoz, kis szálszámmal)

```
jmeter -t carpool-load.jmx
```

A felső menüben a **Run → Start** indít. Az eredmény megtekintéséhez adj hozzá egy „View Results Tree” vagy „Summary Report” listenert. **A tényleges méréshez ne a GUI-t használd**, mert az maga is lassít.

### B) Lépcsős terhelés (5 → 10 → 20 → 50 vendég szál, lépcsőnként 2 perc)

```
run_steps.bat
```

Lépcsőnként HTML-riport készül: `results\report_5\index.html`, `report_10`, `report_20`, `report_50`. Az egész kb. 12 perc.

Egyedi futtatás bármilyen paraméterrel:

```
jmeter -n -t carpool-load.jmx -JTHREADS=20 -JRAMP=30 -JDURATION=300 -JLOGGED_THREADS=4 -l results\egyedi.jtl -e -o results\report_egyedi
```

### C) Párhuzamos foglalás/lemondás – ⚠ ír az éles adatbázisba

1. A weboldalon hozz létre a saját fiókoddal (jkovesi) egy tesztutat, például „QA terheléses teszt”, néhány hellyel.
2. A Supabase SQL Editorban kérd le az azonosítóját:
   `select id, from_city, to_city, ride_date, seats_total from listings where driver_id = (select id from profiles where username='jkovesi') order by created_at desc limit 5;`
3. Futtatás (5 szál, 3 ismétlés):
   ```
   run_booking.bat <hirdetes-uuid> 5 3
   ```

**E-mail-keret:** minden sikeres foglalás és lemondás 2–2 értesítőt indít (az utasnak és neked). 5 szál × 3 ismétlés legfeljebb kb. 60 levél. Tartsd 80 alatt futásonként.

A betelt útra érkező foglalás („Nincs elég szabad hely”) és a „már le van mondva” válasz **elvárt üzleti elutasítás**. A riportban „– elvárt elutasítás” utótaggal szerepel, és nem számít hibának.

**Ellenőrzés a futás után** (SQL Editor). A túlfoglalás és a duplikált aktív foglalás értéke is 0 legyen:

```sql
select l.id, l.seats_total,
       coalesce(sum(b.seats_booked) filter (where b.status='active'),0) as aktiv_helyek,
       count(*) filter (where b.status='active') as aktiv_foglalasok
from listings l left join bookings b on b.listing_id = l.id
where l.id = '<hirdetes-uuid>'
group by l.id, l.seats_total;

select listing_id, passenger_id, count(*) from bookings
where status='active' group by 1,2 having count(*) > 1;
```

A teszt végén töröld a tesztutat a weboldalon („Hirdetéseim” → Törlés).

## 4. Paraméterek (`-J`)

| Név | Alapérték | Jelentés |
|---|---|---|
| `THREADS` | 5 | vendég szálak |
| `LOGGED_THREADS` | 2 | belépett szálak |
| `BOOKING_THREADS` | 0 | foglaló szálak (0 = kikapcsolva) |
| `BOOKING_LOOPS` | 3 | foglalás–lemondás körök szálanként |
| `RAMP` | 30 | felfutási idő (s) |
| `DURATION` | 120 | futási idő (s) az 1. és 2. csoportban |
| `TARGET_LISTING` | – | a foglalás célhirdetése (uuid) |
| `USERS_CSV`, `BOOKING_CSV` | users.csv, booking_users.csv | a fiókfájlok helye |
| `HOST`, `APIKEY` | az éles Supabase projekt és a nyilvános kulcsa | másik környezethez |

## 5. Mit figyelj a riportban

- **Statistics tábla:**
  - mintánként a 90/95/99. percentilis válaszidő;
  - Error % (elvárt: 0);
  - Throughput (kérés/s).
- **Response Times Over Time / Active Threads Over Time:** együtt mutatják, hogy a szálszám növelésével hol kezd nőni a válaszidő (telítődési pont).
- **Viszonyítás** (a PERF-20261209 és a SEC-20261210 riportból):
  - főoldal p50 kb. 120–130 ms, p95 kb. 200–230 ms alacsony terhelésnél;
  - az ingyenes Supabase-csomag 50 párhuzamos írásnál a p95-öt 300–430 ms-ra emelte.
- **429 vagy 503 válasz:** a Supabase ingyenes csomagjának korlátja. Ilyenkor ne emeld tovább a terhelést.

## Biztonság

- Csak a nyilvános (publishable) kulcsot használja. A `service_role` kulcsot soha ne írd a tesztbe.
- A jelszavas CSV-k nem kerülnek a repóba.
- A vendég- és a belépett forgatókönyv csak olvas. A foglalási forgatókönyv ír, ezért csak saját tesztúton, saját tesztfiókokkal futtasd.

## Elosztott futtatás: helyi konténerek + GitHub-runnerek

Ugyanaz a tesztterv egyszerre fut 3 helyi Docker-konténerből és 1–5 GitHub Actions runnerből (más IP, Azure-adatközpont, jellemzően USA), közös indulási időponttal. A konténer Java 21-et használ, így ott a JMeter Groovy-ja is működik.

**Egyszeri előkészítés**

1. Docker Desktop telepítve és fut.
2. A `qa-load-test/jmeter` mappa (a CSV-k nélkül, azokat a `.gitignore` kizárja) és a `.github/workflows/load-distributed.yml` fel van pusholva.
3. A belépett szálakhoz: GitHub → repó → Settings → Secrets and variables → Actions → New repository secret, név: `LOAD_USERS_CSV`, érték: a `users.csv` teljes tartalma. Enélkül a runnerek csak vendég szálakat futtatnak.
4. Ajánlott: GitHub CLI (`winget install GitHub.cli`, majd `gh auth login`). Ezzel a script maga indítja a workflow-t és letölti az eredményeket.

**Futtatás**

```
powershell -ExecutionPolicy Bypass -File .\run_distributed.ps1
powershell -ExecutionPolicy Bypass -File .\run_distributed.ps1 -Runners 3 -Threads 10 -LoggedThreads 2 -Duration 180 -LeadMinutes 4
```

A script kiszámolja a közös indulást (most + 4 perc, UTC), elindítja a GitHub workflow-t, majd a 3 helyi konténert. Mindegyik vár a közös időpontig, a végén letölti a GitHub-eredményeket, és lefuttatja az összesítést. Alapbeállítással (3 helyi + 3 GitHub, 10+2 szál) kb. 72 virtuális felhasználó. Az ingyenes Supabase-csomag miatt összesen 100 fölé ne menj.

Csak helyi konténerekkel: `run_distributed.ps1 -NoGitHub`. Csak GitHubról: Actions → load-distributed → Run workflow.

**Eredmények**

- `results\dist\<hely>.jtl`: helyenként (`local-1…3`, `gha-<n>-<ország>-<régió>`).
- `results\dist\osszesites.md`: helyszínenkénti és műveletenkénti táblázat, p95 helyszín × művelet mátrix, hibák.
- `results\dist\merged.jtl`: összefésülve, HTML-riport: `jmeter -g results\dist\merged.jtl -o results\dist\report`.

Kézi összesítés: `python merge_results.py results\dist`.

A foglalási forgatókönyv elosztott futásban ki van kapcsolva (Mailgun-keret, és egy hirdetésre egy helyről is mérhető).
