@echo off
cd /d "%~dp0.."
if not defined MOON_DATABASE_URL (
  node scripts\pg-dev.cjs start
  if errorlevel 1 goto done
)
node scripts\pg-migrate.cjs
if errorlevel 1 goto done
node scripts\operations.cjs
:done
pause
