#!/usr/bin/env node
/**
 * 坦克 Agent 桥（零依赖 Node 18+ / 24 原生 HTTP 服务）
 * 作用：让豆包工作、WorkBuddy 或其他外部 Agent 通过 HTTP 接入浏览器里的《坦克 Agent 大乱斗》
 * 启动：node bridge/server.js  （默认端口 8787，可用环境变量 PORT 修改）
 */
'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const nodePath = require('path');

const PORT = Number(process.env.PORT) || 8787;
const SLOTS = ['doubao', 'workbuddy', 'custom'];

const state = {
  startedAt: Date.now(),
  agents: new Map(), // id -> { id, token, name, slot, style, action, lastActionAt, lastSeen, joinedAt, llmIntent }
  snapshot: null,
  lastBrowserSync: 0
};

function send(res, status, obj) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': typeof obj === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 4 * 1024 * 1024) {
        req.destroy();
        reject(new Error('body too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function pickSlot(name, preferred) {
  const now = Date.now();
  const occupied = new Set();
  state.agents.forEach((a) => {
    if (now - a.lastSeen < 60000) occupied.add(a.slot);
  });
  if (preferred && SLOTS.includes(preferred) && !occupied.has(preferred)) return preferred;
  const n = String(name || '').toLowerCase();
  if (/豆包|doubao/.test(n) && !occupied.has('doubao')) return 'doubao';
  if (/workbuddy|wb|buddy/.test(n) && !occupied.has('workbuddy')) return 'workbuddy';
  for (const s of SLOTS) if (!occupied.has(s)) return s;
  if (preferred && SLOTS.includes(preferred)) return preferred;
  return 'custom';
}

function publicAgent(a) {
  return {
    id: a.id,
    name: a.name,
    slot: a.slot,
    style: a.style,
    action: a.action,
    ageMs: Date.now() - a.lastActionAt,
    seenMs: Date.now() - a.lastSeen
  };
}

function buildAscii(snap) {
  if (!snap || !snap.walls) return '';
  const walls = snap.walls;
  const rows = walls.length;
  const cols = walls[0].length;
  const ts = snap.tileSize || 52;
  const grid = walls.map((row) => row.map((w) => (w ? '#' : '.')));

  const put = (x, y, ch) => {
    const tx = Math.floor(x / ts);
    const ty = Math.floor(y / ts);
    if (ty >= 0 && ty < rows && tx >= 0 && tx < cols && grid[ty][tx] !== '#') grid[ty][tx] = ch;
  };
  (snap.pickups || []).forEach((p) => put(p.x, p.y, '+'));
  (snap.mines || []).forEach((m) => put(m.x, m.y, 'o'));
  (snap.bullets || []).forEach((b) => put(b.x, b.y, '*'));
  (snap.tanks || []).forEach((t) => {
    if (!t.alive) return;
    let ch = 'A';
    if (t.slot === 'human') ch = 'Y';
    else if (t.slot === 'doubao') ch = 'D';
    else if (t.slot === 'workbuddy') ch = 'W';
    put(t.x, t.y, ch);
  });
  return grid.map((r) => r.join('')).join('\n');
}

function observationFor(agent) {
  const now = Date.now();
  const online = now - state.lastBrowserSync < 3000 && !!state.snapshot;
  if (!online || !state.snapshot) {
    return {
      ok: true,
      id: agent.id,
      name: agent.name,
      slot: agent.slot,
      phase: 'waiting_browser',
      browserConnected: false,
      hint: '请先在网页中点击「连接 Agent 桥」并开始对战'
    };
  }
  const snap = state.snapshot;
  const you = (snap.tanks || []).find((t) => t.slot === agent.slot) || null;
  return {
    ok: true,
    id: agent.id,
    name: agent.name,
    slot: agent.slot,
    phase: snap.phase,
    round: snap.round,
    roundTimeLeft: snap.roundTimeLeft,
    targetWins: snap.targetWins,
    browserConnected: true,
    serverTime: now,
    you,
    tanks: (snap.tanks || []).filter((t) => !you || t.id !== you.id),
    bullets: snap.bullets || [],
    mines: snap.mines || [],
    pickups: snap.pickups || [],
    walls: snap.walls,
    gw: snap.gw,
    gh: snap.gh,
    tileSize: snap.tileSize,
    obstacles: snap.obstacles || null,
    arena: snap.arena || { w: 1320, h: 880, maxBounces: 8 },
    ascii: buildAscii(snap),
    legend: {
      '#': '墙（ascii 为粗网格概览，精确墙见 obstacles {x,y,w,h}）',
      '.': '空地',
      Y: '人类玩家',
      D: '豆包位',
      W: 'WorkBuddy位',
      A: '其他坦克',
      '*': '子弹',
      o: '地雷',
      '+': '道具'
    }
  };
}

function applyAction(agent, body) {
  const src = (body && typeof body.action === 'object' && body.action) ? body.action : body;
  const clamp = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-1, Math.min(1, n));
  };
  const cur = agent.action || {};
  agent.action = {
    move: src.move !== undefined ? clamp(src.move) : (cur.move || 0),
    turn: src.turn !== undefined ? clamp(src.turn) : (cur.turn || 0),
    fire: src.fire !== undefined ? !!src.fire : !!cur.fire,
    mine: src.mine !== undefined ? !!src.mine : false
  };
  agent.lastActionAt = Date.now();
  agent.lastSeen = Date.now();
}

async function handleLlmProxy(body) {
  const url = String(body.url || '').trim();
  const apiKey = String(body.apiKey || '').trim();
  if (!/^https?:\/\//.test(url)) throw new Error('invalid api url');
  if (!body.model) throw new Error('missing model');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey
      },
      body: JSON.stringify({
        model: body.model,
        messages: body.messages || [],
        temperature: body.temperature === undefined ? 0.3 : body.temperature,
        max_tokens: body.max_tokens || 300
      }),
      signal: ctrl.signal
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* 保留文本 */ }
    return { ok: r.ok, status: r.status, data: json || text };
  } finally {
    clearTimeout(timer);
  }
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });
  res.end(html);
}

function serveGameFile(res, relPath) {
  const cleanRel = relPath.replace(/^\/+/, '');
  const candidates = [
    nodePath.resolve(__dirname, '..', cleanRel),
    nodePath.resolve(process.cwd(), cleanRel)
  ];
  const full = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!full) return false;
  const ext = nodePath.extname(full).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.md': 'text/plain; charset=utf-8'
  };
  if (!types[ext]) return false;
  res.writeHead(200, {
    'Content-Type': types[ext],
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache'
  });
  res.end(fs.readFileSync(full));
  return true;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  const path = u.pathname;

  try {
    if (req.method === 'OPTIONS') {
      send(res, 204, '');
      return;
    }

    if (req.method === 'GET' && (path === '/play' || path === '/play/' || path === '/index.html')) {
      if (serveGameFile(res, 'index.html')) return;
      sendHtml(res, 200, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2;url=https://yelevenwl.github.io/tank-agent-arena/">
      <body style="background:#050d14;color:#d9f7f5;font-family:system-ui;padding:40px"><h1>本地未找到 index.html，正在跳转线上版…</h1>
      <p>要启用本机同源免权限模式，请下载完整仓库到本地（而不是只下载 server.js）：</p>
      <p><a style="color:#5cf2e2" href="https://github.com/YElevenwl/tank-agent-arena/archive/refs/heads/main.zip">下载完整仓库 ZIP</a> ·
      <a style="color:#5cf2e2" href="https://yelevenwl.github.io/tank-agent-arena/">直接打开线上版</a></p></body>`);
      return;
    }

    if (req.method === 'GET' && (path.startsWith('/assets/') || path === '/favicon.ico')) {
      if (serveGameFile(res, path === '/favicon.ico' ? 'index.html' : path)) return;
      send(res, 404, { ok: false, error: 'asset not found' });
      return;
    }

    if (req.method === 'GET' && path === '/') {
      const now = Date.now();
      const list = Array.from(state.agents.values()).map((a) =>
        `<li><b>${a.name}</b>（槽位 ${a.slot}）— ${now - a.lastSeen < 10000 ? '在线' : '离线'}，最近动作 ${now - a.lastActionAt}ms 前</li>`
      ).join('') || '<li>暂无 Agent 接入</li>';
      sendHtml(res, 200, `<!doctype html><meta charset="utf-8"><title>Tank Agent Bridge</title>
      <body style="background:#050d14;color:#d9f7f5;font-family:system-ui,sans-serif;padding:36px;line-height:1.6;max-width:760px;margin:0 auto">
      <h1>Tank Agent Bridge 运行中</h1>
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin:20px 0">
        <a href="/play?autoconnect=1" style="background:#5cf2e2;color:#041013;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700">进入游戏（同源自动连桥 · 免权限）▶</a>
        <a href="https://yelevenwl.github.io/tank-agent-arena/" style="border:1px solid #245;background:#091c26;color:#d9f7f5;padding:12px 18px;border-radius:8px;text-decoration:none">打开 GitHub Pages 线上版 ↗</a>
      </div>
      <p>端口 ${PORT} ｜ 浏览器画面同步：${now - state.lastBrowserSync < 3000 ? '已连接' : '未连接（打开游戏后自动同步）'}</p>
      <h3>已接入 Agent</h3><ul>${list}</ul>
      <p>接口：<code>POST /api/join</code>、<code>POST /api/step</code>、<code>GET /api/observe</code>、<code>POST /api/action</code></p>
      </body>`);
      return;
    }

    if (req.method === 'GET' && path === '/health') {
      send(res, 200, {
        ok: true,
        service: 'tank-agent-bridge',
        version: '1.1.0',
        browserConnected: Date.now() - state.lastBrowserSync < 3000,
        agents: Array.from(state.agents.values()).map(publicAgent)
      });
      return;
    }

    if (req.method === 'POST' && path === '/api/join') {
      const body = await readBody(req);
      const name = String(body.name || '外部 Agent').slice(0, 32);
      let existing = null;
      state.agents.forEach((a) => {
        if (a.name === name && Date.now() - a.lastSeen < 30000) existing = a;
      });
      if (existing && (!body.slot || body.slot === existing.slot)) {
        existing.lastSeen = Date.now();
        send(res, 200, { ok: true, id: existing.id, token: existing.token, slot: existing.slot, name: existing.name, reused: true });
        return;
      }
      const slot = pickSlot(name, body.slot);
      // 同槽位被旧 Agent 占用则替换其绑定
      state.agents.forEach((old, oid) => {
        if (old.slot === slot) state.agents.delete(oid);
      });
      const id = 'ag_' + crypto.randomBytes(5).toString('hex');
      const token = crypto.randomBytes(12).toString('hex');
      const agent = {
        id, token, name, slot,
        style: body.style || 'balanced',
        action: { move: 0, turn: 0, fire: false, mine: false },
        lastActionAt: Date.now(),
        lastSeen: Date.now(),
        joinedAt: Date.now()
      };
      state.agents.set(id, agent);
      console.log(`[bridge] Agent 接入：${name} -> 槽位 ${slot} (${id})`);
      send(res, 200, {
        ok: true, id, token, slot, name,
        pollIntervalMs: 180,
        usage: '循环 POST /api/step，body: { id, token, action: { move: -1..1, turn: -1..1, fire: bool, mine: bool } }，返回最新战场观察（含 ascii 地图）'
      });
      return;
    }

    if (req.method === 'GET' && path === '/api/observe') {
      const id = u.searchParams.get('id');
      const token = u.searchParams.get('token');
      const agent = state.agents.get(id);
      if (!agent || agent.token !== token) { send(res, 401, { ok: false, error: 'invalid id or token' }); return; }
      agent.lastSeen = Date.now();
      send(res, 200, observationFor(agent));
      return;
    }

    if (req.method === 'POST' && (path === '/api/action' || path === '/api/step')) {
      const body = await readBody(req);
      const agent = state.agents.get(body.id);
      if (!agent || agent.token !== body.token) { send(res, 401, { ok: false, error: 'invalid id or token' }); return; }
      applyAction(agent, body);
      if (path === '/api/step') {
        send(res, 200, observationFor(agent));
      } else {
        send(res, 200, { ok: true, at: Date.now() });
      }
      return;
    }

    if (req.method === 'POST' && path === '/api/browser/sync') {
      const body = await readBody(req);
      if (body.snapshot) {
        state.snapshot = body.snapshot;
        state.lastBrowserSync = Date.now();
      }
      const now = Date.now();
      const active = [];
      state.agents.forEach((a) => {
        a.seenValid = now - a.lastSeen < 15000;
        if (now - a.lastSeen < 15000) active.push(publicAgent(a));
      });
      send(res, 200, { ok: true, agents: active });
      return;
    }

    if (req.method === 'POST' && path === '/api/llm') {
      const body = await readBody(req);
      const result = await handleLlmProxy(body);
      send(res, result.ok ? 200 : 502, result);
      return;
    }

    send(res, 404, { ok: false, error: 'not found', path });
  } catch (e) {
    send(res, 500, { ok: false, error: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('========================================================');
  console.log('  Tank Agent Bridge 已启动');
  console.log(`  地址: http://127.0.0.1:${PORT}`);
  console.log(`  推荐游戏入口（同源免授权）: http://127.0.0.1:${PORT}/play?autoconnect=1`);
  console.log('  也可打开 GitHub Pages 版并点「Agent 桥」连接');
  console.log('  启动豆包工作脚本：  node agents/run-doubao.js');
  console.log('  启动 WorkBuddy 脚本： node agents/run-workbuddy.js');
  console.log('========================================================');
});
