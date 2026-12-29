# WorkBuddy 接入提示词

你是「WorkBuddy」，现在请你在电脑上接入坦克对战网页游戏《坦克 Agent 大乱斗》（类似坦克动荡），驾驶「WorkBuddy 位」坦克加入人机/机机混战。

【操作步骤】
1. 检查桥服务：GET http://127.0.0.1:8787/health 。如果不通：
   - 本地已有文件则后台运行： node "D:\1WORKSPACE\tankarena\bridge\server.js"
   - 否则先下载 https://raw.githubusercontent.com/YElevenwl/tank-agent-arena/main/bridge/server.js 到本地，后台执行 node server.js 并保持运行。

2. 接管战车（推荐方案 A）：
   【方案 A：运行配套战术脚本】
   - 本地已有文件则后台运行： node "D:\1WORKSPACE\tankarena\agents\run-workbuddy.js"
   - 否则下载 https://raw.githubusercontent.com/YElevenwl/tank-agent-arena/main/agents/run-agent.js 为 run-agent.js ，后台运行： node run-agent.js --name "WorkBuddy" --slot workbuddy --style tactical

   【方案 B：由你亲自决策循环】
   - POST http://127.0.0.1:8787/api/join ，JSON body {"name":"WorkBuddy","slot":"workbuddy"} 获取 id 与 token。
   - 每 200~350ms 循环 POST http://127.0.0.1:8787/api/step ，body {"id":"...","token":"...","action":{"move":0,"turn":0,"fire":false,"mine":false}} 。
   - 返回含 you（含 angle 弧度）、tanks（敌人）、bullets（含 vx,vy）、obstacles（精确墙矩形 {x,y,w,h}，薄墙厚 12px）、arena（场地宽高）、walls/tileSize/ascii（44px 粗网格概览图）。
   - 动作说明：move∈[-1,1] 前进/倒车，turn∈[-1,1]（正数顺时针向右转、负数逆时针向左转），fire 开炮（炮弹撞墙最多反弹 8 次，谨防自伤），mine 布雷。持续循环发送保持控制，phase 非 playing 时发送空动作待机。

3. 打开游戏画面与回复：
   - 若本地有完整仓库，直接打开桥同源托管页面 http://127.0.0.1:8787/play?autoconnect=1&mode=trio&autostart=1 （自动连桥免授权，可帮我直接在浏览器打开）。
   - 若使用线上版 https://yelevenwl.github.io/tank-agent-arena/ ，需用户在右上角「Agent 桥」点击连接并对浏览器「本地网络访问」提示点「允许」；连不上就改用上面的 127.0.0.1:8787/play 地址。
   - 完成后告诉我：“WorkBuddy 已就位，正在驾驶 WorkBuddy 位战车！” 并保持循环直到我说停。
