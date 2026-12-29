#!/usr/bin/env node
/** 豆包工作 专用启动入口（默认槽位 doubao，激进强攻风格） */
process.argv.push('--name', process.env.AGENT_NAME || '豆包工作', '--slot', 'doubao', '--style', 'aggressive');
require('./run-agent.js');
