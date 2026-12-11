@echo off
rem Telekocsi – PÁRHUZAMOS FOGLALÁS/LEMONDÁS teszt. Ír az éles adatbázisba és értesítő e-maileket indít!
rem Használat:  run_booking.bat <hirdetes-azonosito> [szalak=5] [ismetles=3]
setlocal
if "%~1"=="" (echo Hasznalat: run_booking.bat ^<TARGET_LISTING uuid^> [szalak] [ismetles] & exit /b 1)
set THREADS=%~2
if "%THREADS%"=="" set THREADS=5
set LOOPS=%~3
if "%LOOPS%"=="" set LOOPS=3
if "%JMETER%"=="" set JMETER=jmeter
if not exist results mkdir results
if exist results\report_booking rmdir /s /q results\report_booking
if exist results\booking.jtl del /q results\booking.jtl
call %JMETER% -n -t carpool-load-v2.jmx -JTHREADS=0 -JLOGGED_THREADS=0 -JBOOKING_THREADS=%THREADS% -JBOOKING_LOOPS=%LOOPS% -JTARGET_LISTING=%~1 -l results\booking.jtl -e -o results\report_booking
echo Riport: results\report_booking\index.html
endlocal
