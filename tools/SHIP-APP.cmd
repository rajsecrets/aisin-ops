@echo off
rem SHIP-APP: the app release gate (tools/ship-app.mjs). Run it in its own PowerShell or cmd window.
cd /d "%~dp0.."
node tools\ship-app.mjs %*
