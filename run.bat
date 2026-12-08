@echo off
setlocal enabledelayedexpansion

title HydroFlow - Launcher
cd /d "%~dp0"

set "START_SIM=0"
set "UNIFIED_MODE=0"

for %%A in (%*) do (
    if /I "%%~A"=="--sim" set "START_SIM=1"
    if /I "%%~A"=="--unified" set "UNIFIED_MODE=1"
)

echo ============================================================
echo   HydroFlow - Hydroponics Automation Launcher
echo ============================================================
echo.

REM --- 1. Check prerequisites ---
where dotnet >nul 2>&1
if errorlevel 1 (
    echo [ERROR] .NET SDK not found on PATH. Install .NET 10 SDK first.
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js / npm not found on PATH. Install Node.js 20+ first.
    pause
    exit /b 1
)

REM --- 2. Start SQL Server LocalDB if installed (best-effort) ---
where sqllocaldb >nul 2>&1
if not errorlevel 1 (
    echo [DB] Ensuring SQL Server LocalDB ^(MSSQLLocalDB^) is running...
    sqllocaldb start MSSQLLocalDB >nul 2>&1
)

REM --- 3. Detect local LAN IPv4 for phone & ESP32 access ---
set "LAN_IP=localhost"
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } | Sort-Object InterfaceMetric | Select-Object -First 1 -ExpandProperty IPAddress)" 2^>nul`) do (
    if not "%%I"=="" set "LAN_IP=%%I"
)

REM --- 4. Unified single-process mode (mirrors Azure App Service locally) ---
if "%UNIFIED_MODE%"=="1" (
    echo [MODE] Unified single-server mode ^(UI + API + SignalR on port 5119^)...
    call "%~dp0scripts\build-unified.bat" --no-zip
    if errorlevel 1 (
        echo [ERROR] Unified build failed.
        pause
        exit /b 1
    )
    echo.
    echo ============================================================
    echo   HydroFlow Unified Server Starting:
    echo   Laptop / PC : http://localhost:5119
    echo   Phone / LAN : http://%LAN_IP%:5119
    echo   ESP32 API   : http://%LAN_IP%:5119/api
    echo   Health      : http://localhost:5119/health
    echo ============================================================
    echo.
    start "" "http://localhost:5119"
    cd /d "%~dp0publish"
    dotnet IoTBackend.dll --urls "http://0.0.0.0:5119"
    exit /b %ERRORLEVEL%
)

REM --- 5. Install frontend dependencies if missing ---
if not exist "iot-frontend\node_modules" (
    echo [FRONTEND] Installing npm dependencies...
    pushd iot-frontend
    call npm install
    if errorlevel 1 (
        popd
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
    popd
)

REM --- 6. Launch ASP.NET Core Backend (0.0.0.0:5119 for PC, Phone & ESP32) ---
echo [BACKEND] Starting ASP.NET Core 10 API ^& SignalR Hub on http://0.0.0.0:5119 ...
start "HydroFlow Backend (.NET 10 :5119)" cmd /k "cd /d "%~dp0iot-backend" && dotnet run --urls=http://0.0.0.0:5119"

REM --- 7. Launch Next.js Frontend (0.0.0.0:3000 for PC & Phone) ---
echo [FRONTEND] Starting Next.js 16 Console on http://0.0.0.0:3000 ...
start "HydroFlow Frontend (Next.js :3000)" cmd /k "cd /d "%~dp0iot-frontend" && npx next dev -H 0.0.0.0 -p 3000"

REM --- 8. Optionally launch CLI Simulator (--sim) ---
if "%START_SIM%"=="1" (
    echo [SIMULATOR] Starting .NET CLI ESP32 Simulator...
    start "HydroFlow CLI Simulator" cmd /k "cd /d "%~dp0iot-simulator" && timeout /t 5 /nobreak >nul && dotnet run"
)

echo.
echo ============================================================
echo   HydroFlow Services Launched!
echo ------------------------------------------------------------
echo   Web UI (Laptop) : http://localhost:3000
echo   Web UI (Phone)  : http://%LAN_IP%:3000
echo   API Swagger     : http://localhost:5119/swagger
echo   SignalR Hub     : http://%LAN_IP%:5119/hubs/hydroponics
echo   ESP32 serverURL : http://%LAN_IP%:5119/api
echo ------------------------------------------------------------
echo   Tips:
echo     run.bat --sim      Also launch the CLI ESP32 simulator
echo     run.bat --unified  Test the single-server Azure bundle locally
echo ============================================================
echo.

echo [WAIT] Waiting for backend ^(:5119^) and frontend ^(:3000^) to be ready...
powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(25); while ((Get-Date) -lt $deadline) { try { $b = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5119/health' -TimeoutSec 2; $f = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000' -TimeoutSec 2; if ($b.StatusCode -eq 200 -and $f.StatusCode -eq 200) { break } } catch {} Start-Sleep -Milliseconds 750 }" >nul 2>&1
start "" "http://localhost:3000"

endlocal
