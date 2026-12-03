@echo off
chcp 65001 >nul
rem KEMY AI井戸端会議を起動します（このPCだけで待ち受け）
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js が見つかりません。https://nodejs.org から LTS 版を入れてから、もう一度実行してください。
  pause
  exit /b 1
)

if not exist .env (
  copy .env.example .env >nul
  echo .env を作成しました。メモ帳が開くので、APIキーと COUNCIL_TOKEN（合言葉）を書いて保存してください。
  echo 保存したら、もう一度このファイルを実行してください。
  notepad .env
  exit /b 0
)

rem サーバーの起動を待ってからブラウザを開く
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:8787"
echo 会議室を起動します。終了するときはこの画面で Ctrl+C を押してください。
node src\server.js
pause
