# Telekocsi — teljesítményteszt (PERF-20261209 + PERF-CONC)

**Dátum:** 2026-12-09, 07:34–07:42 (UTC) · **Rendszer:** éles (https://carpool-tawny.vercel.app, Supabase `yctezzkwrzncgsvzhbjk`, ingyenes csomag) · **Verzió:** KAN-58 (település-választó) utáni build · **Végrehajtó:** Claude (Cowork)

## Összefoglaló

| Terület | Eredmény | Értékelés |
|---|---|---|
| Backend-terhelés 1 → 20 párhuzamos felhasználóig (~10 kérés/s) | p50 84–102 ms, p95 119–134 ms, **0 hiba** (2 080 kérés) | ✅ Nincs romlás a terheléssel; a töréspont 20 felhasználó fölött van |
| Adatbázis-idő (szerveroldal) | hirdetéslista < 1 ms, település-keresés ~6–7 ms, foglalás/módosítás/lemondás p95 < 2 ms | ✅ Az adatbázis nem szűk keresztmetszet |
| Oldalbetöltés, első (hideg) | FCP 0,73 s, LCP 1,42 s (célállomás-fotó), CLS 0 | ✅ „Jó” Web Vitals-sávban (LCP < 2,5 s) |
| Oldalbetöltés, ismételt (meleg) | asztali FCP ~0,11 s, LCP ~0,25–0,30 s; mobil nézet FCP 0,10–0,14 s | ✅ |

**Döntés:** a jelenlegi adatmennyiségnél és felhasználószámnál a rendszer teljesítménye megfelelő, blokkoló probléma nincs. Két javítási javaslat (kép-optimalizálás, betűtípus) és egy nyitott kockázat (nagy adatmennyiség) lent.

## 1. Mérési környezet és módszer

- **Kliens:** a Claude asztali app beépített böngészője (Chromium, Windows) a felhasználó gépén és internetkapcsolatán — a felhőből és a helyi VM-ből a Supabase/Vercel nem érhető el (proxy-tiltás).
- **Terhelés:** JavaScriptből indított virtuális felhasználók (VU) valódi HTTP-kérésekkel, a publikus API-kulccsal; csak olvasó műveletek, adatot nem írt.
- **Profil:** lépcsős, 1 → 5 → 10 → 20 VU, lépcsőnként 120 s; VU-nként 1–3 s gondolkodási idő; műveletmix: település-javaslat 40%, hirdetéslista 25%, szűrt hirdetéslista (célállomás = Pécs, place id VAGY régi szöveg) 20%, adatlap 15%.
- **Írási műveletek:** szerveroldalon, visszagörgetett tranzakcióban (30× foglalás → módosítás → lemondás), hogy ne keletkezzen adat és ne menjen ki e-mail.
- **Frontend:** böngésző Performance API (Navigation/Resource Timing, Paint, LCP, Layout Shift), asztali (1067 px) és mobil (375 px) nézetben, 3–3 betöltés. CPU- és hálózat-lassítás nélkül.
- **Adatmennyiség a mérés idején:** 34 hirdetés (ebből 1 aktív, jövőbeli), 16 348 település a helységtárban.

## 2. Backend-terhelés — eredmények

| VU | Kérés | Átereszt. (kérés/s) | Hiba | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|---|
| 1 | 57 | 0,48 | 0 | 102 ms | 130 ms | 202 ms | 202 ms |
| 5 | 283 | 2,37 | 0 | 87 ms | 134 ms | 200 ms | 274 ms |
| 10 | 589 | 4,92 | 0 | 86 ms | 121 ms | 153 ms | 197 ms |
| 20 | 1 151 | 9,61 | 0 | 84 ms | 119 ms | 178 ms | 258 ms |

**Műveletenként, 20 VU-nál:**

| Művelet | n | p50 | p95 | p99 |
|---|---|---|---|---|
| Település-javaslat (`search_places`) | 485 | 75 ms | 98 ms | 188 ms |
| Hirdetéslista | 258 | 96 ms | 121 ms | 168 ms |
| Szűrt hirdetéslista | 233 | 97 ms | 129 ms | 145 ms |
| Adatlap | 175 | 76 ms | 132 ms | 211 ms |

**Megállapítás:** az átereszthetőség lineárisan nőtt (0,5 → 9,6 kérés/s), a válaszidő nem romlott, hibát nem kaptunk — a válaszidő szinte teljes egészében hálózati körülfordulás és a PostgREST-réteg, nem adatbázis-munka (lásd 3.).

**Alapmérés egy felhasználóval, gyorsítótár nélkül (20 ismétlés):** HTML p50 39 ms, JS-csomag p50 68 ms, CSS p50 48 ms, település-javaslat p50 82 ms / p95 249 ms, hirdetéslista p50 86 ms.

## 3. Szerveroldali mérések

| Lekérdezés / művelet | Átlag / medián | p95 / max |
|---|---|---|
| `search_places` (pg_stat_statements, 915 hívás) | 7,2 ms átlag | max 512 ms* |
| `ride_details` lekérdezések (3 változat, ~1 300 hívás) | 0,2–0,6 ms átlag | max 31 ms |
| `book_ride` (30×, rollback) | 0,25 ms medián | p95 1,5 ms (első hívás 68 ms) |
| `update_booking` | 0,25 ms | p95 0,9 ms |
| `cancel_booking` | 0,22 ms | p95 0,45 ms |

\* A maximum a KAN-58 indexelés előtti állapotból származik (akkor ~375 ms volt egy keresés); az indexelt változat ~6 ms.

Supabase performance advisor: csak INFO szintű jelzések (egy index nélküli idegen kulcs a `place_terms`-en, néhány még nem használt index a kis táblák miatt).

## 4. Frontend — oldalbetöltés

| Futás | Nézet | TTFB | DOMContentLoaded | FCP | LCP | CLS | Hirdetésadat megérkezett |
|---|---|---|---|---|---|---|---|
| 1. (hideg) | asztali | 95 ms | 706 ms | 732 ms | 1 424 ms (kép) | 0 | 1 350 ms |
| 2. | asztali | 32 ms | 92 ms | 112 ms | 300 ms (kép) | 0 | 231 ms |
| 3. | asztali | 29 ms | 97 ms | 104 ms | 252 ms (kép) | 0 | 210 ms |
| 1. | mobil | 33 ms | 133 ms | 144 ms | 164 ms (H1) | 0 | 256 ms |
| 2. | mobil | 32 ms | 107 ms | 128 ms | 148 ms (H1) | 0 | 216 ms |
| 3. | mobil | 31 ms | 88 ms | 100 ms | 112 ms (H1) | 0 | 189 ms |

Letöltött méret (első betöltés): kb. 480 KB, 6 kérés; ebből a **célállomás-fotó 326 KB** (Unsplash), a JS-csomag ~144 KB, a CSS 6 KB. Render-blokkoló: a saját CSS és a Google Fonts CSS.

## 5. Javaslatok

1. **Célállomás-fotó méretezése** (legnagyobb nyereség): az Unsplash-URL-be méret- és formátum-paraméter (pl. `w=800&q=70&fm=webp`), kártyán kisebb (`w=600`); várhatóan ~326 KB → 40–80 KB, az asztali LCP hideg betöltésnél kb. 1,4 s → 1 s alá. A kártyaképekre `loading="lazy"`.
2. **Betűtípus:** `<link rel="preconnect">` a fonts.googleapis.com / fonts.gstatic.com felé, vagy a Plus Jakarta Sans saját kiszolgálása — egy render-blokkoló külső kérés kevesebb.
3. **Index** a `place_terms(place_id)`-re (advisor-javaslat; csak újratöltésnél/törlésnél számít).

## 6. Korlátok és nyitott kockázatok

- **Adatmennyiség:** a teszt idején csak 34 hirdetés volt. A `ride_details` nézet soronként allekérdezéssel számolja a foglalt helyeket, és a főoldal az összes aktív hirdetést lekéri lapozás nélkül — több ezer hirdetésnél ez lassulhat. **Javasolt következő teszt:** 5–10 ezer QA-hirdetéssel adatmennyiségi mérés, és szükség esetén lapozás a főoldalon.
- **Egy kliens:** 20 VU fölött egyetlen böngészőből nem megbízható a terhelés; a valódi töréspont ismeretlen (a Supabase ingyenes csomag korlátai miatt nagyobb terhelést éles projekten nem javaslunk).
- **Lassítás nélküli mérés:** CPU- és hálózat-lassítás nem volt; hivatalos Lighthouse-pontszámhoz a Chrome DevTools Lighthouse-futtatása ajánlott (mobil profil, 4× CPU-lassítás).
- **Írás terhelés alatt:** a 7. fejezetben (PERF-CONC) mérve.

## 7. Párhuzamos foglalási teszt (PERF-CONC, 2026-12-09)

**Cél:** 1000 felhasználó, 100 hirdetés, 300 jelentkező — 10, 25 és 50 párhuzamos tranzakcióval; ellenőrizni, hogy párhuzamos íráskor sincs túlfoglalás, dupla foglalás vagy holtpont.

**Felállás**
- 1000 szintetikus QA-felhasználó (`qa.load.NNNN@telekocsi-qa.invalid`, jelszó nélkül, nem tud bejelentkezni); 100 sofőr 100 QA-járművel és 100 QA-hirdetéssel (Budapest → 20 magyar célállomás, hirdetésenként 3 hely = 300 hely).
- 300 jelentkező, **túljelentkezéssel**: 120 jelentkezés (144 hely) 10 „népszerű” hirdetésre (30 hely), 180 jelentkezés (216 hely) a többi 90-re; minden ötödik jelentkező 2 helyet kért.
- +20 „dupla kattintás”: ugyanaz az utas ugyanarra a hirdetésre még egyszer, véletlen sorrendben, párhuzamosan az eredetivel — összesen 320 tranzakció körönként.
- Végrehajtás: ideiglenes Edge Function, közvetlen adatbázis-kapcsolatokkal; minden tranzakció az appal azonos `book_ride()` függvényt hívja a jelentkező nevében (`authenticated` szerep, JWT-claim). A körök között a QA-foglalások lemondva (alaphelyzet).
- A teszt alatt a 4 e-mail-értesítő trigger ki volt kapcsolva (utána visszakapcsolva). Takarítás: az összes QA-felhasználó, -jármű, -hirdetés és -foglalás törölve; az Edge Function letiltva (410).

**Eredmények**

| Párhuzamosság | Tranzakció | Teljes idő | Átbocsátás | Sikeres | Elutasítva („Nincs elég szabad hely”) | Egyéb hiba |
|---|---|---|---|---|---|---|
| 10 | 320 | 0,46 s | ~700 tranz./s | 198 | 122 | 0 |
| 25 | 320 | 0,36 s | ~890 tranz./s | 198 | 122 | 0 |
| 50 | 320 | 0,66 s | ~490 tranz./s | 198 | 122 | 0 |

**Válaszidő tranzakciónként** (begin → szerep + claim → `book_ride` → commit; Edge Function ↔ adatbázis):

| Párhuzamosság | Típus | p50 | p95 | p99 | max |
|---|---|---|---|---|---|
| 10 | normál | 12,8 ms | 16,7 ms | 61,8 ms | 62,4 ms |
| 10 | népszerű (zárverseny) | 11,8 ms | 16,6 ms | 62,3 ms | 62,3 ms |
| 25 | normál | 23,1 ms | 74,4 ms | 78,4 ms | 106 ms |
| 25 | népszerű | 22,0 ms | 78,0 ms | 103 ms | 110 ms |
| 50 | normál | 41,3 ms | 305 ms | 419 ms | 480 ms |
| 50 | népszerű | 67,2 ms | 431 ms | 578 ms | 604 ms |

**Konzisztencia minden körben (azonos végeredmény mindhárom párhuzamosságnál):**
- Túlfoglalt hirdetés: **0** (egyetlen hirdetésen sem lett több foglalt hely, mint 3).
- Ugyanazon utas két aktív foglalása ugyanarra a hirdetésre: **0** — a 20 „dupla kattintásból” 12 a meglévő foglalás helyszámát növelte (spec 4.23), 8-at a kapacitás miatt helyesen elutasított.
- 189 aktív foglalás, 218 lefoglalt hely; 18 hirdetés telt meg; a 10 népszerű hirdetésen 28/30 hely kelt el (a maradék 1-1 hely egy 2 helyes kérésnek már nem volt elég).
- Holtpont, sorosítási hiba, kapcsolati hiba, időtúllépés: **0**.

**Értékelés**
- ✅ A `book_ride()` hirdetésszintű sorzárolása (`select … for update`) helyesen sorosítja az azonos hirdetésre érkező párhuzamos foglalásokat: nincs túlfoglalás és nincs duplikált foglalás, és az eredmény a párhuzamosságtól független.
- ✅ 25 párhuzamos tranzakcióig a p95 < 80 ms.
- ⚠️ 50 párhuzamos tranzakciónál az átbocsátás visszaesik (~890 → ~490 tranz./s), a p95 300–430 ms-ra nő: az ingyenes csomag adatbázis-erőforrásai (CPU, max. 60 kapcsolat) itt telítődnek. A valós alkalmazásban a kérések a PostgREST kapcsolatkészletén mennek át, ami a párhuzamos adatbázis-kapcsolatok számát eleve korlátozza; a jelenlegi forgalomhoz ez bőven elég, de több száz egyidejű foglalóhoz nagyobb csomag vagy kapcsolatkészlet-hangolás kell.
- Megjegyzés: ez a teszt adatbázis-szinten mér (a HTTP-/PostgREST-réteget az 2. fejezet mérte, ~80–100 ms hálózati körülfordulással).

**Visszamaradt, nem kritikus elemek:** a `qa` séma (load_jobs, load_results, round_state — a nyers mérési adatok, nem publikus), a `qa_load_secret` Vault-titok és a letiltott `qa-concurrency` Edge Function. Törlésük a Supabase Dashboardon vagy SQL Editorban lehetséges.
