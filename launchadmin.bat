@echo off
rem TEMPORARY, development only. Never use on a shared or public machine.
rem Stops this checkout's servers, clears code caches, restarts, and opens the
rem browser signed in as admin without a password. Project data is not cleared.
rem Set ORGANUM_NO_BROWSER=1 to skip opening the browser.
setlocal EnableExtensions DisableDelayedExpansion

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "ORGANUM_BIND_HOST=127.0.0.1"
set "ORGANUM_ENVIRONMENT=development"

where uv >nul 2>nul
if errorlevel 1 set "ERR='uv' was not found on PATH." & goto :fail

rem Node may be managed by fnm, which is only active in some shells.
where npm >nul 2>nul
if errorlevel 1 for /f "tokens=*" %%i in ('fnm env --shell cmd 2^>nul') do call %%i
where npm >nul 2>nul
if errorlevel 1 set "ERR='npm' was not found on PATH." & goto :fail

echo [ORGANUM DEV] Stopping servers of this checkout...
rem Matched by path, so servers of other checkouts or worktrees keep running.
"%PS%" -NoProfile -Command "$b=$env:ROOT+'\backend'; $f=$env:ROOT+'\frontend'; Get-CimInstance Win32_Process | Where-Object { $c=$_.CommandLine; $c -and $_.Name -in 'cmd.exe','python.exe','uv.exe','uvicorn.exe','node.exe' -and (($c.Contains($b) -and $c -match 'uvicorn|spawn_main') -or ($c.Contains($f) -and $c -match 'npm run dev|\\vite\\bin\\vite\.js')) } | ForEach-Object { try { & $env:SystemRoot\System32\taskkill.exe /F /T /PID $_.ProcessId 2>&1 | Out-Null } catch {} }; Start-Sleep -Milliseconds 800"

echo [ORGANUM DEV] Clearing caches...
for %%S in (app alembic alembic_app scripts tests) do (
  if exist "%ROOT%\backend\%%S\" for /f "delims=" %%D in ('dir /s /b /ad "%ROOT%\backend\%%S" 2^>nul ^| findstr /e /l /c:"__pycache__"') do rd /s /q "%%D" 2>nul
)
for %%D in ("%ROOT%\backend\.pytest_cache" "%ROOT%\backend\.mypy_cache" "%ROOT%\backend\.ruff_cache" "%ROOT%\frontend\.vite" "%ROOT%\frontend\node_modules\.vite" "%ROOT%\frontend\node_modules\.vite-temp") do if exist "%%~D" rd /s /q "%%~D"

echo [ORGANUM DEV] Syncing dependencies...
cd /d "%ROOT%\backend"
call uv sync --all-extras --frozen
if errorlevel 1 set "ERR=Backend dependency sync failed." & goto :fail
if exist "%ROOT%\frontend\node_modules" goto :deps_ok
cd /d "%ROOT%\frontend"
call npm ci
if errorlevel 1 set "ERR=Frontend dependency install failed." & goto :fail
:deps_ok

cd /d "%ROOT%\backend"
if exist "%ROOT%\data\demo_project\00_Pipeline\project.json" goto :demo_ok
echo [ORGANUM DEV] Generating demo project...
call uv run --no-sync python scripts/make_demo_data.py
if errorlevel 1 set "ERR=Demo project generation failed." & goto :fail
:demo_ok

rem First free ports, and a new random sign-in token on every launch.
set "API_PORT="
for /f "tokens=1-3" %%a in ('call "%PS%" -NoProfile -Command "$u=@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port); $a=8000; while($u -contains $a){$a++}; $w=5173; while($u -contains $w){$w++}; '' + $a + ' ' + $w + ' ' + [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')"') do (
  set "API_PORT=%%a"
  set "WEB_PORT=%%b"
  set "ORGANUM_DEV_ADMIN_TOKEN=%%c"
)
if not defined API_PORT set "ERR=Could not choose ports." & goto :fail
set "ORGANUM_API_TARGET=http://127.0.0.1:%API_PORT%"
set "WEB=http://127.0.0.1:%WEB_PORT%"
set "ORGANUM_PUBLIC_URL=%WEB%"

echo [ORGANUM DEV] Starting servers...
start "ORGANUM DEV ADMIN Backend (127.0.0.1:%API_PORT%)" cmd /k "cd /d ""%ROOT%\backend"" && uv run --no-sync uvicorn dev_admin_app:app --app-dir scripts --reload --reload-dir app --reload-dir scripts --no-access-log --host 127.0.0.1 --port %API_PORT%"
rem The frontend and its dependencies do not need the token.
setlocal
set "ORGANUM_DEV_ADMIN_TOKEN="
start "ORGANUM DEV ADMIN Frontend (127.0.0.1:%WEB_PORT%)" cmd /k "cd /d ""%ROOT%\frontend"" && npm run dev -- --force --host 127.0.0.1 --port %WEB_PORT% --strictPort"
endlocal

echo [ORGANUM DEV] Waiting for the servers...
"%PS%" -NoProfile -Command "$ProgressPreference='SilentlyContinue'; foreach($u in ($env:ORGANUM_API_TARGET+'/healthz'),$env:WEB){ $ok=$false; for($i=0;$i -lt 90 -and -not $ok;$i++){ try{ $null=Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 $u; $ok=$true }catch{ Start-Sleep 1 } }; if(-not $ok){ exit 1 } }"
if errorlevel 1 set "ERR=Servers did not start. See the backend and frontend windows." & goto :fail

if not defined ORGANUM_NO_BROWSER start "" "%WEB%/api/v1/dev/admin-login?token=%ORGANUM_DEV_ADMIN_TOKEN%"

echo.
echo   App (admin) : %WEB%
echo   Backend     : %ORGANUM_API_TARGET%/docs
echo.
endlocal
exit /b 0

:fail
echo [ORGANUM DEV] Error: %ERR%
if not defined ORGANUM_NO_BROWSER pause
exit /b 1
