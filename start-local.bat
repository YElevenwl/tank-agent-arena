@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 坦克 Agent 大乱斗（本地 Agent 桥 + 网页同源模式）...
start "Tank Agent Bridge :8787" cmd /k "node bridge/server.js"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8787/play?autoconnect=1"
echo.
echo 已打开游戏：http://127.0.0.1:8787/play?autoconnect=1 （自动连接本地 Agent 桥，免浏览器权限弹窗）
echo 如需纯静态预览也可访问 http://127.0.0.1:5180/ （运行 node serve.js）
echo.
echo 现在可以让豆包工作 / WorkBuddy 接入（任选一种）：
echo   1. 在网页右上角「Agent 桥」点击「复制豆包工作接入提示词」，粘贴给豆包工作或 WorkBuddy
echo   2. 直接命令行运行：
echo      node agents/run-doubao.js
echo      node agents/run-workbuddy.js
echo.
pause
