#!/usr/bin/env node
/**
 * 通用外部 Agent 客户端（零依赖，Node 18+/24）
 * 连接本地 Agent 桥，自主观察战场并实时驾驶坦克
 * 用法：node agents/run-agent.js --name "豆包工作" --style aggressive [--url http://127.0.0.1:8787] [--interval 170]
 */
'use strict';

function loadTactics() {
  try { return require('../assets/js/tactics.js'); } catch (e) { /* 独立下载单文件时走远程加载 */ }
  try {
    const code = execSync('curl -sL --max-time 15 https://raw.githubusercontent.com/YElevenwl/tank-agent-arena/main/assets/js/tactics.js', { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
    const m = { exports: {} };
    new Function('module', 'exports', code)(m, m.exports);
    return m.exports;
  } catch (e) {
    throw new Error('无法加载 tactics.js（请保持 assets/js/tactics.js 相对目录结构）：' + e.message);
  }
}
const { execSync } = require('child_process');
const T = loadTactics();

function arg(name, def) {
  const idx = process.argv.indexOf('--' + name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : def;
}

const config = {
  name: arg('name', process.env.AGENT_NAME || '外部 Agent'),
  style: arg('style', process.env.AGENT_STYLE || 'balanced'),
  slot: arg('slot', process.env.AGENT_SLOT || undefined),
  url: arg('url', process.env.BRIDGE_URL || 'http://127.0.0.1:8787').replace(/\/$/, ''),
  interval: Number(arg('interval', 170))
};

async function post(path, body) {
  const r = await fetch(config.url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000)
  });
  return r.json();
}

async function main() {
  console.log(`[${config.name}] 正在连接 Agent 桥 ${config.url} ...`);
  const join = await post('/api/join', { name: config.name, style: config.style, slot: config.slot });
  if (!join.ok) throw new Error('join failed: ' + JSON.stringify(join));
  console.log(`[${config.name}] 接入成功！分配槽位：${join.slot}（id=${join.id}）`);
  console.log(`[${config.name}] 请在网页「Agent 桥」点击「连接本地 Agent 桥」并开始对战。`);

  const id = join.id;
  const token = join.token;
  let lastLog = 0;
  let kills = 0;
  let lastAlive = true;

  async function tick() {
    const started = Date.now();
    const now = Date.now();
    try {
      // 先用轻量观察拿最新局面（obs 在 POST step 时同步返回，故这里直接 step）
      let action = { move: 0, turn: 0.25, fire: false, mine: false };
      const obs = await post('/api/step', { id, token, action });

      if (obs.ok && obs.phase === 'playing' && obs.you && (obs.obstacles || obs.walls)) {
        const decision = T.computeBotAction({
          obstacles: obs.obstacles || undefined,
          width: obs.arena ? obs.arena.w : undefined,
          height: obs.arena ? obs.arena.h : undefined,
          walls: obs.walls,
          gw: obs.gw,
          gh: obs.gh,
          tileSize: obs.tileSize,
          self: obs.you,
          enemies: obs.tanks || [],
          bullets: obs.bullets || [],
          mines: obs.mines || [],
          pickups: obs.pickups || [],
          personality: config.style
        });
        action = {
          move: decision.move,
          turn: decision.turn,
          fire: decision.fire,
          mine: decision.mine
        };
        await post('/api/action', { id, token, action });

        const nowTick = Date.now();
        if (nowTick - lastLog > 2500) {
          lastLog = nowTick;
          console.log(`[${config.name}] 战术:${decision.tag} | 位置(${Math.round(obs.you.x)},${Math.round(obs.you.y)}) | ${obs.you.alive ? '存活' : '阵亡'} | 回合剩余 ${Math.round(obs.roundTimeLeft || 0)}s`);
        }
      } else if (now - lastLog > 6000) {
        lastLog = Date.now();
        console.log(`[${config.name}] 等待网页开局/回合准备中... (phase=${obs.phase})`);
      }
      void kills;
    } catch (e) {
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        console.log(`[${config.name}] 桥连接异常（稍后自动重试）：${e.message}`);
      }
    }
    const cost = Date.now() - started;
    setTimeout(tick, Math.max(30, config.interval - cost));
  }

  tick();
}

main().catch((e) => {
  console.error(`[${config.name}] 启动失败：${e.message}`);
  console.error('请先运行：node bridge/server.js');
  process.exit(1);
});
