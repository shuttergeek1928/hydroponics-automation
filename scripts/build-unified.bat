@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0.."

set "SKIP_ZIP=0"
for %%A in (%*) do (
    if /I "%%~A"=="--no-zip" set "SKIP_ZIP=1"
)

echo ============================================================
echo   HydroFlow - Unified Build (Next.js UI + .NET 10 Backend)
echo ============================================================
echo.

REM --- 1. Build Next.js static export ---
echo [1/4] Building Next.js static frontend...
pushd iot-frontend
if not exist "node_modules" (
    call npm ci
    if errorlevel 1 (
        popd
        echo [ERROR] npm ci failed.
        exit /b 1
    )
)
call npm run build
if errorlevel 1 (
    popd
    echo [ERROR] Next.js build failed.
    exit /b 1
)
popd

REM --- 2. Copy static export into iot-backend\wwwroot ---
echo [2/4] Copying static UI into iot-backend\wwwroot...
if exist "iot-backend\wwwroot" rmdir /s /q "iot-backend\wwwroot"
mkdir "iot-backend\wwwroot"
xcopy /E /I /Y /Q "iot-frontend\out\*" "iot-backend\wwwroot\" >nul
if errorlevel 1 (
    echo [ERROR] Failed to copy frontend build output to wwwroot.
    exit /b 1
)

REM --- 3. Publish ASP.NET Core backend + embedded UI ---
echo [3/4] Publishing ASP.NET Core 10 unified app to publish\...
if exist "publish" rmdir /s /q "publish"
dotnet publish "iot-backend\IoTBackend.csproj" -c Release -o "publish"
if errorlevel 1 (
    echo [ERROR] dotnet publish failed.
    exit /b 1
)

REM --- 4. Create Azure App Service deployment zip ---
if "%SKIP_ZIP%"=="0" (
    echo [4/4] Packaging deploy-package.zip for Azure App Service...
    if exist "deploy-package.zip" del /f /q "deploy-package.zip"
    powershell -NoProfile -Command "Compress-Archive -Path 'publish\*' -DestinationPath 'deploy-package.zip' -Force"
    if errorlevel 1 (
        echo [ERROR] Failed to create deploy-package.zip.
        exit /b 1
    )
    echo.
    echo [OK] Unified package ready: %CD%\deploy-package.zip
) else (
    echo [4/4] Skipping zip creation ^(--no-zip^).
    echo.
    echo [OK] Unified publish directory ready: %CD%\publish
)

endlocal
exit /b 0
