Telekocsi terheléses teszt — futtatási útmutató
================================================

FONTOS: ezt a két fájlt a SAJÁT Windows terminálodban (PowerShell vagy cmd)
futtasd, NE a Claude-on keresztüli géphozzáférésből — csak onnan éri el a
Supabase projetet, mert ott nincs a szervezeti proxy-korlátozás.

Előfeltétel: Python 3 (amit már telepítve van a gépeden, nincs szükség
semmilyen extra csomag telepítésére — csak a beépített könyvtárakat
használja).

Indítás:
  cd <ahova ezt a mappát tetted>
  python run_load_test.py 5 10

A két szám (5 10) az akciók közti szünet alsó/felső határa másodpercben —
elhagyva az alapértelmezett is 5-10. Egy harmadik, opcionális szám a
foglalások számát korlátozza (pl. `python run_load_test.py 5 10 20` csak
20 akciót futtat le — jó egy gyors próbához, mielőtt a teljes, kb. 2330
akciós, ~5 órás kört elindítod).

A script:
  1. bejelentkezteti mind a 250 QA-utas fiókot (valódi Supabase Auth
     jelszavas bejelentkezéssel),
  2. majd sorban, 5-10 mp szünettel, valódi HTTP POST-tal meghívja a
     book_ride() RPC-t a megfelelő hirdetésre és utasra.

Közben két fájlba naplóz, amiket bármikor megnézhetsz (akár futás közben
is, másik ablakból):
  - qa_load_test_status.json  — rövid, gyakran frissülő összegzés
    (hány kész, hány sikeres/sikertelen, becsült hátralévő idő)
  - qa_load_test.log.jsonl    — soronként egy JSON rekord minden
    akcióról (válaszidő is benne van, ezt érdemes elemezni utólag)

A futás biztonságosan megszakítható (Ctrl+C) és újraindítható — a már
bejelentkezett utasok újra bejelentkeznek, a már megtörtént foglalások
pedig csak "már van aktív foglalása" jellegű, ártalmatlan hibát adnak
vissza, ha véletlenül kétszer próbálnál lefuttatni ugyanazt a jobot.

Ha végzett (vagy amikor szeretnéd értékeltetni a köztes állapotot),
szólj nekem — megnézem a qa_load_test.log.jsonl / status fájlt, és
összegzem az eredményt. A foglalási e-mail-értesítések a teszt idejére
ki vannak kapcsolva az adatbázisban (az én kérésemre, ideiglenesen) —
a teszt végén vissza fogom kapcsolni őket.
