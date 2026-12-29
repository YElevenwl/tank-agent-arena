/* =========================================================
 * 坦克战术核心（浏览器 window.TankTactics / Node module.exports 通用）
 * 迷宫网格寻路 BFS、弹道弹射预测、避弹/排雷、战术决策
 * ========================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TankTactics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TANK_R = 17;

  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function wallAt(walls, gw, gh, tx, ty) {
    if (tx < 0 || ty < 0 || tx >= gw || ty >= gh) return true;
    return walls[ty][tx] === 1;
  }

  // 圆与迷宫墙碰撞检测
  function blockedCircle(walls, gw, gh, ts, x, y, r) {
    const x0 = Math.floor((x - r) / ts);
    const x1 = Math.floor((x + r) / ts);
    const y0 = Math.floor((y - r) / ts);
    const y1 = Math.floor((y + r) / ts);
    for (let ty = y0; ty <= y1; ty += 1) {
      for (let tx = x0; tx <= x1; tx += 1) {
        if (!wallAt(walls, gw, gh, tx, ty)) continue;
        const rx0 = tx * ts;
        const ry0 = ty * ts;
        const cx = Math.max(rx0, Math.min(rx0 + ts, x));
        const cy = Math.max(ry0, Math.min(ry0 + ts, y));
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) < r * r) return true;
      }
    }
    return false;
  }

  // BFS 最短路（相邻格步长 1，通道宽一格）
  function bfsNextStep(walls, gw, gh, ts, sx, sy, gx, gy) {
    const startX = Math.floor(sx / ts);
    const startY = Math.floor(sy / ts);
    let goalX = Math.floor(gx / ts);
    let goalY = Math.floor(gy / ts);
    if (wallAt(walls, gw, gh, goalX, goalY)) return null;
    if (startX === goalX && startY === goalY) return { x: gx, y: gy, dist: 0 };

    // 若起点在墙里（罕见），就近找开放格
    let sx0 = startX;
    let sy0 = startY;
    if (wallAt(walls, gw, gh, sx0, sy0)) {
      let found = false;
      for (let r = 1; r <= 2 && !found; r += 1) {
        for (let dy = -r; dy <= r && !found; dy += 1) {
          for (let dx = -r; dx <= r && !found; dx += 1) {
            if (!wallAt(walls, gw, gh, sx0 + dx, sy0 + dy)) {
              sx0 += dx; sy0 += dy; found = true;
            }
          }
        }
      }
      if (!found) return null;
    }

    const total = gw * gh;
    const prev = new Int32Array(total).fill(-1);
    const seen = new Uint8Array(total);
    const qx = new Int32Array(total);
    const qy = new Int32Array(total);
    let head = 0;
    let tail = 0;
    qx[tail] = sx0; qy[tail] = sy0; tail += 1;
    seen[sy0 * gw + sx0] = 1;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let foundIdx = -1;

    while (head < tail) {
      const cx = qx[head];
      const cy = qy[head];
      head += 1;
      if (cx === goalX && cy === goalY) { foundIdx = cy * gw + cx; break; }
      for (let i = 0; i < 4; i += 1) {
        const nx = cx + dirs[i][0];
        const ny = cy + dirs[i][1];
        if (wallAt(walls, gw, gh, nx, ny)) continue;
        const idx = ny * gw + nx;
        if (seen[idx]) continue;
        seen[idx] = 1;
        prev[idx] = cy * gw + cx;
        qx[tail] = nx; qy[tail] = ny; tail += 1;
      }
    }
    if (foundIdx === -1) return null;

    // 回溯到起点后的第 2 格作为中间点，走起来更顺
    const chain = [];
    let cur = foundIdx;
    while (cur !== -1 && cur !== sy0 * gw + sx0) {
      chain.push(cur);
      cur = prev[cur];
    }
    chain.reverse();
    const stepNode = chain[Math.min(1, chain.length - 1)] || chain[0];
    const tx = (stepNode % gw);
    const ty = Math.floor(stepNode / gw);
    const wx = (tx + 0.5) * ts;
    const wy = (ty + 0.5) * ts;
    return { x: chain.length === 1 ? gx : wx, y: chain.length === 1 ? gy : wy, dist: chain.length };
  }

  // 直线视线
  function hasLOS(walls, gw, gh, ts, x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.ceil(d / 6);
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      if (wallAt(walls, gw, gh, Math.floor(px / ts), Math.floor(py / ts))) return false;
    }
    return true;
  }

  // 模拟一条弹射弹道，返回第一个命中的敌人（含自伤风险排除）
  function traceBullet(walls, gw, gh, ts, ox, oy, angle, enemies, maxLen, maxBounce, selfX, selfY) {
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);
    let x = ox;
    let y = oy;
    const step = 5;
    let total = 0;
    let bounces = 0;

    while (total < maxLen && bounces <= maxBounce) {
      const nx = x + dx * step;
      const ny = y + dy * step;
      if (wallAt(walls, gw, gh, Math.floor((nx + dx * 5) / ts), Math.floor((y + dy * 2) / ts)) ||
          wallAt(walls, gw, gh, Math.floor((nx + dx * 5) / ts), Math.floor((y - dy * 2) / ts))) {
        dx = -dx;
        bounces += 1;
      } else {
        x = nx;
      }
      if (wallAt(walls, gw, gh, Math.floor((x + dx * 2) / ts), Math.floor((ny + dy * 5) / ts)) ||
          wallAt(walls, gw, gh, Math.floor((x - dx * 2) / ts), Math.floor((ny + dy * 5) / ts))) {
        dy = -dy;
        bounces += 1;
      } else {
        y = ny;
      }
      total += step;
      if (bounces > maxBounce) break;

      // 弹道中途击中自己（弹射后飞回）：标记危险，不选此弹道
      if (selfX !== undefined && total > 180 && Math.hypot(x - selfX, y - selfY) < 20) {
        return { suicide: true, bounces };
      }

      for (let i = 0; i < enemies.length; i += 1) {
        const e = enemies[i];
        if (e.alive === false) continue;
        if ((x - e.x) * (x - e.x) + (y - e.y) * (y - e.y) < (TANK_R + 3) * (TANK_R + 3)) {
          return { hit: i, enemy: e, dist: total, bounces, suicide: false };
        }
      }
    }
    return { hit: -1, bounces, suicide: false };
  }

  function findBestShot(walls, gw, gh, ts, me, enemies, maxBounce) {
    const offsets = [0, 0.05, -0.05, 0.12, -0.12, 0.2, -0.2, 0.32, -0.32, 0.48, -0.48];
    let best = null;
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i];
      if (e.alive === false) continue;
      const base = Math.atan2(e.y - me.y, e.x - me.x);
      for (let j = 0; j < offsets.length; j += 1) {
        const a = base + offsets[j];
        const res = traceBullet(walls, gw, gh, ts, me.x, me.y, a, enemies, 1150, maxBounce, me.x, me.y);
        if (res.suicide || res.hit < 0) continue;
        const score = res.bounces * 1.6 + (res.dist / 650) + Math.abs(offsets[j]) * 0.5;
        if (!best || score < best.score) best = { angle: a, score, target: res.enemy, bounces: res.bounces };
      }
    }
    if (best) return best;
    // 没有可命中弹道时对准最近的可见敌人预瞄
    return null;
  }

  /**
   * 主战术决策：供浏览器内置 AI、外部 Agent 脚本与 LLM 指令执行器共同使用
   * input: { walls, gw, gh, tileSize, self, enemies, bullets, mines, pickups, personality, directive }
   * 返回: { move, turn, fire, mine, debug }
   */
  function computeBotAction(input) {
    const walls = input.walls;
    const ts = input.tileSize || 52;
    const gw = input.gw || input.walls[0].length;
    const gh = input.gh || input.walls.length;
    const me = input.self;
    const enemies = (input.enemies || []).filter((e) => e.alive !== false && e.id !== me.id);
    if (!me || me.alive === false) return { move: 0, turn: 0, fire: false, mine: false, tag: 'out' };

    const p = input.personality || 'balanced';
    const directive = input.directive || null;
    const ammo = me.ammo === undefined ? 5 : me.ammo;

    // 1) 选目标敌人
    let target = null;
    let targetIdx = -1;
    if (directive && directive.targetId !== undefined && directive.targetId !== null) {
      const idx = enemies.findIndex((e) => String(e.id) === String(directive.targetId));
      if (idx !== -1) { target = enemies[idx]; targetIdx = idx; }
    }
    if (!target && enemies.length) {
      // 优先找能被弹道直接命中的敌人，其次最近
      let bestScore = Infinity;
      enemies.forEach((e, idx) => {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        const los = hasLOS(walls, gw, gh, ts, me.x, me.y, e.x, e.y);
        const s = d - (los ? 180 : 0);
        if (s < bestScore) { bestScore = s; target = e; targetIdx = idx; }
      });
    }

    // 2) 弹道计算（2 次弹射）
    let shot = ammo > 0 ? findBestShot(walls, gw, gh, ts, me, enemies, 2) : null;

    // 3) 移动目标点（寻路 / 指令）
    let goal = target ? { x: target.x, y: target.y } : { x: me.x, y: me.y };
    let tacticTag = p === 'aggressive' ? '强攻推进' : p === 'tactical' ? '侧翼预判' : '机动游走';
    let preferRange = p === 'aggressive' ? 170 : 270;
    if (p === 'tactical') tacticTag = '迂回伏击';
    if (p === 'balanced') tacticTag = '均衡索敌';

    if (directive) {
      if (directive.tactic === 'flank' && target) {
        tacticTag = '侧翼包抄';
        const dx = me.x - target.x;
        const dy = me.y - target.y;
        const baseA = Math.atan2(dy, dx) + (Math.sin(me.x * 0.01) > 0 ? 1.2 : -1.2);
        goal = { x: target.x + Math.cos(baseA) * 220, y: target.y + Math.sin(baseA) * 220 };
        preferRange = 200;
      } else if (directive.tactic === 'collect' || (directive.tactic === 'farm')) {
        tacticTag = '抢装备';
        if (input.pickups && input.pickups.length) {
          let bestP = input.pickups[0];
          let bd = Infinity;
          input.pickups.forEach((pk) => {
            const d = Math.hypot(pk.x - me.x, pk.y - me.y);
            if (d < bd) { bd = d; bestP = pk; }
          });
          goal = { x: bestP.x, y: bestP.y };
        }
      } else if (directive.tactic === 'defend') {
        tacticTag = '守点伏击';
        goal = { x: me.x + Math.cos(me.angle) * 10, y: me.y + Math.sin(me.angle) * 10 };
        preferRange = 0;
      } else if (directive.tactic === 'retreat') {
        tacticTag = '战术撤退';
        if (target) {
          const a = Math.atan2(me.y - target.y, me.x - target.x);
          goal = { x: Math.max(60, Math.min(gw * ts - 60, me.x + Math.cos(a) * 260)), y: Math.max(60, Math.min(gh * ts - 60, me.y + Math.sin(a) * 260)) };
        }
      } else if (directive.tactic === 'attack' || directive.tactic === 'hunt') {
        tacticTag = directive.reason || '集火目标';
        preferRange = 150;
      }
    }

    // 捡附近道具
    if (!directive || directive.tactic !== 'defend') {
      const pk = (input.pickups || []).find((pk) => Math.hypot(pk.x - me.x, pk.y - me.y) < 320);
      if (pk && !me.shield && (pk.type === 'shield' || !directive)) {
        goal = { x: pk.x, y: pk.y };
      }
    }

    // 4) 避弹与避雷优先
    let dangerVecX = 0;
    let dangerVecY = 0;
    let danger = false;
    (input.bullets || []).forEach((b) => {
      const dx = me.x - b.x;
      const dy = me.y - b.y;
      const d = Math.hypot(dx, dy);
      if (d > 230 || d < 1) return;
      const sp = Math.hypot(b.vx, b.vy) || 1;
      const closing = -(b.vx * dx + b.vy * dy) / (sp * d); // 是否朝我飞来（b->me 与 v 同向：dot > 0）
      const towardMe = (b.vx * dx + b.vy * dy) / (sp * d);
      if (towardMe > 0.72 || d < 55) {
        const w = (1 - d / 230) * 2.4;
        dangerVecX += (dx / d) * w + (-b.vy / sp) * w * 0.9;
        dangerVecY += (dy / d) * w + (b.vx / sp) * w * 0.9;
        danger = true;
      }
      void closing;
    });

    let mineDanger = false;
    (input.mines || []).forEach((m) => {
      const dx = me.x - m.x;
      const dy = me.y - m.y;
      const d = Math.hypot(dx, dy);
      if (d < 105 && d > 1) {
        const w = (1 - d / 105) * 3;
        dangerVecX += (dx / d) * w;
        dangerVecY += (dy / d) * w;
        mineDanger = true;
        danger = true;
      }
    });

    let move = 0;
    let turn = 0;
    let fire = false;

    if (danger && (mineDanger || Math.hypot(dangerVecX, dangerVecY) > 0.6)) {
      const desired = Math.atan2(dangerVecY, dangerVecX);
      const diff = normAngle(desired - me.angle);
      turn = Math.max(-1, Math.min(1, diff * 3.4));
      move = Math.abs(diff) < 1.15 ? 1 : -0.8;
      tacticTag = mineDanger ? '撤离雷区' : '闪避弹道';
    } else if (target) {
      const distT = Math.hypot(target.x - me.x, target.y - me.y);
      // 当已经瞄准一条高价值弹道时，优先转向瞄准
      const aimAngle = shot ? shot.angle : Math.atan2(target.y - me.y, target.x - me.x);
      const aimDiff = normAngle(aimAngle - me.angle);

      if (preferRange === 0 || distT < preferRange * 0.75) {
        // 保持距离游走（围绕目标转圈）
        const strafeA = aimAngle + (p === 'tactical' ? 1.5 : -1.4);
        const diff = normAngle(strafeA - me.angle);
        turn = Math.max(-1, Math.min(1, diff * 2.6));
        move = 0.55;
        if (shot && Math.abs(aimDiff) < 0.7) turn = Math.max(-1, Math.min(1, aimDiff * 4));
      } else {
        const step = bfsNextStep(walls, gw, gh, ts, me.x, me.y, goal.x, goal.y);
        const gx = step ? step.x : goal.x;
        const gy = step ? step.y : goal.y;
        const navA = Math.atan2(gy - me.y, gx - me.x);
        // 若视线直通目标且距离近，直接朝目标走
        const navAngle = hasLOS(walls, gw, gh, ts, me.x, me.y, target.x, target.y) && distT < 420 ? aimAngle : navA;
        const navDiff = normAngle(navAngle - me.angle);

        if (shot && (shot.bounces >= 1 || distT < 380)) {
          turn = Math.max(-1, Math.min(1, aimDiff * 4.2));
          move = Math.abs(aimDiff) < 0.35 ? (distT > 240 ? 0.35 : 0) : 0.15;
        } else {
          turn = Math.max(-1, Math.min(1, navDiff * 3.2));
          move = Math.abs(navDiff) < 0.9 ? 1 : (Math.abs(navDiff) > 2.3 ? -0.7 : 0.2);
        }
      }

      if (shot && Math.abs(aimDiff) < (p === 'aggressive' ? 0.11 : 0.085) && ammo > 0) {
        fire = true;
      }
    }

    // 前向防卡墙：往前开却撞墙时倒退调整
    const aheadX = me.x + Math.cos(me.angle) * 32;
    const aheadY = me.y + Math.sin(me.angle) * 32;
    if (move > 0 && blockedCircle(walls, gw, gh, ts, aheadX, aheadY, TANK_R)) {
      move = -0.85;
      turn = turn >= 0 ? 1 : -1;
    }

    // 地雷使用：近身追击或在走廊被贴近时布雷
    let dropMine = false;
    if (target && me.mineReady !== false) {
      const d = Math.hypot(target.x - me.x, target.y - me.y);
      const chasing = Math.hypot((target.x - me.x) / (d || 1) - Math.cos(me.angle), (target.y - me.y) / (d || 1) - Math.sin(me.angle)) > 0.8;
      if (d < 210 && d > 85 && chasing && (p === 'tactical' || Math.random() < 0.05)) dropMine = true;
      if (mineDanger && Math.random() < 0.04) dropMine = false;
    }

    void (targetIdx);
    return { move, turn, fire, mine: dropMine, tag: tacticTag };
  }

  return {
    TANK_R,
    normAngle,
    wallAt,
    blockedCircle,
    bfsNextStep,
    hasLOS,
    traceBullet,
    findBestShot,
    computeBotAction
  };
});
