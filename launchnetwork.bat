@echo off
rem Starts ORGANUM for the computers and phones of your own Wi-Fi / local network.
rem The web page listens on 0.0.0.0; the API stays on 127.0.0.1 and is reached through it.
rem Only use it on a network you trust: there is no HTTPS. See README.md, "Access from your Wi-Fi".
setlocal EnableExtensions DisableDelayedExpansion

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
rem The API applies its network rules: no program launching or server folder browsing,
rem and no start while an account still uses its initial password.
set "ORGANUM_BIND_HOST=0.0.0.0"
set "ORGANUM_INITIAL_ADMIN_PASSWORD="
if not defined WEB_PORT set "WEB_PORT=5173"

where uv >nul 2>nul
if errorlevel 1 set "ERR='uv' was not found on PATH." & goto :fail
where npm >nul 2>nul
if errorlevel 1 for /f "tokens=*" %%i in ('fnm env --shell cmd 2^>nul') do call %%i
where npm >nul 2>nul
if errorlevel 1 set "ERR='npm' was not found on PATH." & goto :fail

cd /d "%ROOT%\backend"
if not exist ".venv" (
  call uv sync --all-extras
  if errorlevel 1 set "ERR=Backend dependency sync failed." & goto :fail
)
if not exist "%ROOT%\frontend\node_modules" (
  pushd "%ROOT%\frontend"
  call npm ci
  if errorlevel 1 popd & set "ERR=Frontend dependency install failed." & goto :fail
  popd
)

rem The API refuses to open to the network while an account still has its initial password
rem (anyone who knows it could sign in from the Wi-Fi). Offer to set new ones here.
:check
call uv run --no-sync python scripts/network_check.py
if not errorlevel 1 goto :checked
echo.
for /f "delims=" %%u in ('uv run --no-sync python scripts/network_check.py --names') do (
  choice /c YN /m "Set a new password for %%u now"
  if errorlevel 2 (
    set "ERR=%%u still has its initial password, so the API cannot open to the network."
    goto :fail
  )
  call uv run --no-sync python scripts/set_password.py %%u
)
goto :check
:checked

rem Free ports (another copy may be running) and the IPv4 addresses of this computer.
set "API_PORT="
for /f "tokens=1,2" %%a in ('call "%PS%" -NoProfile -Command "$u=@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port); $a=8000; while($u -contains $a){$a++}; $w=[int]$env:WEB_PORT; while($u -contains $w){$w++}; '' + $a + ' ' + $w"') do (
  set "API_PORT=%%a"
  set "WEB_PORT=%%b"
)
if not defined API_PORT set "ERR=Could not choose ports." & goto :fail
set "IPS="
for /f "delims=" %%i in ('call "%PS%" -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Sort-Object InterfaceMetric).IPAddress -join ' '"') do set "IPS=%%i"
if not defined IPS set "ERR=This computer has no network address. Connect to the Wi-Fi first." & goto :fail
for /f "tokens=1" %%i in ("%IPS%") do set "MAIN_IP=%%i"

rem Pages may only change data from these addresses (Origin check of the API).
set "ORIGINS=\"http://localhost:%WEB_PORT%\",\"http://127.0.0.1:%WEB_PORT%\""
for %%i in (%IPS%) do call set "ORIGINS=%%ORIGINS%%,\"http://%%i:%WEB_PORT%\""
set "ORGANUM_CORS_ORIGINS=[%ORIGINS:\"="%]"
set "ORGANUM_PUBLIC_URL=http://%MAIN_IP%:%WEB_PORT%"
set "ORGANUM_API_TARGET=http://127.0.0.1:%API_PORT%"

echo [ORGANUM] Starting for the network...
start "ORGANUM Network API (127.0.0.1:%API_PORT%)" cmd /k "cd /d ""%ROOT%\backend"" && uv run --no-sync uvicorn app.main:app --host 127.0.0.1 --port %API_PORT%"
start "ORGANUM Network web (0.0.0.0:%WEB_PORT%)" cmd /k "cd /d ""%ROOT%\frontend"" && npm run dev -- --host 0.0.0.0 --port %WEB_PORT% --strictPort"

"%PS%" -NoProfile -Command "$ProgressPreference='SilentlyContinue'; foreach($u in ($env:ORGANUM_API_TARGET+'/healthz'),('http://127.0.0.1:'+$env:WEB_PORT)){ $ok=$false; for($i=0;$i -lt 90 -and -not $ok;$i++){ try{ $null=Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 $u; $ok=$true }catch{ Start-Sleep 1 } }; if(-not $ok){ exit 1 } }"
if errorlevel 1 set "ERR=Servers did not start. See the two server windows." & goto :fail

echo.
echo   Open ORGANUM from any device on this Wi-Fi:
for %%i in (%IPS%) do echo     http://%%i:%WEB_PORT%
echo   On this computer: http://localhost:%WEB_PORT%
echo.
echo   If other devices cannot connect, allow port %WEB_PORT% in Windows Firewall
echo   and set this Wi-Fi to "Private" network (see README.md).
echo   Close the two server windows to stop.
echo.
endlocal
exit /b 0

:fail
echo [ORGANUM] Error: %ERR%
pause
exit /b 1
