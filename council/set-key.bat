@echo off
chcp 65001 >nul
rem APIキーを暗号化して保存します（Windows DPAPI・このPCのこのユーザーだけが復号できる）
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js が見つかりません。https://nodejs.org から LTS 版を入れてください。
  pause
  exit /b 1
)

echo 保存するAIを選んでください:
echo   openai / gemini / anthropic / manus / muse / xai
echo   予備（無料枠）: groq / azure / elevenlabs
set /p NAME=接続名: 
if "%NAME%"=="" exit /b 0
node src\vault.js set %NAME%
echo.
node src\vault.js list
pause
