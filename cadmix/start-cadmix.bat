@echo off
rem Start CAD MIX (first run installs packages and takes a little longer)
cd /d %~dp0app
if not exist node_modules call npm install
call npm run dev -- --open /design.html
