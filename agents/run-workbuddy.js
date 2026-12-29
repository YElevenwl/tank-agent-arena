#!/usr/bin/env node
/** WorkBuddy 专用启动入口（默认槽位 workbuddy，侧翼战术风格） */
process.argv.push('--name', process.env.AGENT_NAME || 'WorkBuddy', '--slot', 'workbuddy', '--style', 'tactical');
require('./run-agent.js');
