@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0AllInOne.ps1" -InstallOnly %*
if errorlevel 1 pause
