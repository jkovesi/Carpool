@echo off
rem Telekocsi – lépcsős terheléses teszt (5 -> 10 -> 20 -> 50 vendég szál, lépcsőnként 2 perc)
rem Futtatás: a qa-load-test\jmeter mappából:  run_steps.bat
rem Ha a jmeter nincs a PATH-on, állítsd be:   set JMETER=C:\apache-jmeter-5.6.3\bin\jmeter.bat
setlocal
if "%JMETER%"=="" set JMETER=jmeter
if not exist results mkdir results
for %%T in (5 10 20 50) do (
  echo.
  echo === Lepcso: %%T vendeg szal ===
  if exist results\report_%%T rmdir /s /q results\report_%%T
  if exist results\step_%%T.jtl del /q results\step_%%T.jtl
  call %JMETER% -n -t carpool-load-v2.jmx -JTHREADS=%%T -JRAMP=30 -JDURATION=120 -JLOGGED_THREADS=2 -l results\step_%%T.jtl -e -o results\report_%%T
  echo Piheno 30 s a lepcsok kozott...
  timeout /t 30 /nobreak >nul
)
echo.
echo Kesz. Riportok: results\report_5\index.html ... results\report_50\index.html
endlocal
