@echo off
chcp 65001 >nul
rem 各AI専用の声を「声のデザイン」（Google Gemini・無料枠）で作ります。実在の人の声は複製しません
rem 作り直すときは AI の名前を付けて実行：design-voices.bat grok
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js が見つかりません。https://nodejs.org から LTS 版を入れてください。
  pause
  exit /b 1
)
node src\voiceDesign.js %*
pause
