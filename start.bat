@echo off
cd /d "%~dp0"
if exist "%~dp0start.vbs" (
  start "" wscript.exe "%~dp0start.vbs"
  exit /b 0
)
start "" pyw.exe "%~dp0launcher.pyw"
exit /b 0
