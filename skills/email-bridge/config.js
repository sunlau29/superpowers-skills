#!/usr/bin/env node
/**
 * email-bridge 配置管理
 *
 * 用法：
 *   node config.js                          # 查看当前配置
 *   node config.js allow add <邮箱>          # 添加白名单
 *   node config.js allow remove <邮箱>       # 移除白名单
 *   node config.js allow list               # 列出白名单
 *   node config.js set <key> <value>        # 设置任意配置项
 */

const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = path.join(process.env.HOME || process.env.USERPROFILE, '.claude', 'settings.json');

function readSettings() {
  if (!fs.existsSync(SETTINGS_PATH)) {
    console.error('❌ 找不到 ~/.claude/settings.json');
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
}

function writeSettings(settings) {
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n', 'utf8');
}

function getEnv(settings, key) {
  return settings.env?.[key] || '';
}

function setEnv(settings, key, value) {
  if (!settings.env) settings.env = {};
  settings.env[key] = value;
  writeSettings(settings);
}

// ── 查看配置 ──────────────────────────────

function cmdShow() {
  const s = readSettings();
  console.log('📋 Email Bridge 当前配置\n');
  const keys = [
    'EMAIL_USER', 'EMAIL_AUTH_CODE',
    'EMAIL_SMTP_USER', 'EMAIL_SMTP_PASS', 'EMAIL_SMTP_HOST',
    'EMAIL_IMAP_HOST', 'EMAIL_IMAP_MAILBOX',
    'EMAIL_ALLOWED_SENDERS', 'EMAIL_TO',
    'EMAIL_SUBJECT_PREFIX', 'EMAIL_POLL_INTERVAL_MINUTES',
  ];
  for (const k of keys) {
    let v = getEnv(s, k);
    if ((k === 'EMAIL_AUTH_CODE' || k === 'EMAIL_SMTP_PASS') && v) v = v.slice(0, 4) + '****';
    console.log(`  ${k}=${v || '(未设置/使用默认)'}`);
  }
}

// ── 白名单管理 ────────────────────────────

function getAllowList(s) {
  const raw = getEnv(s, 'EMAIL_ALLOWED_SENDERS');
  return raw ? raw.split(',').map(e => e.trim()).filter(Boolean) : [];
}

function saveAllowList(s, list) {
  setEnv(s, 'EMAIL_ALLOWED_SENDERS', [...new Set(list)].join(','));
}

function cmdAllowList() {
  const s = readSettings();
  const list = getAllowList(s);
  console.log('🛡️  白名单邮箱：');
  if (list.length === 0) {
    console.log('  (空 — 接受所有人)');
  } else {
    list.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
  }
}

function cmdAllowAdd(email) {
  if (!email.includes('@')) {
    console.error('❌ 请输入有效的邮箱地址');
    process.exit(1);
  }
  const s = readSettings();
  const list = getAllowList(s);
  if (list.includes(email.toLowerCase())) {
    console.log(`⚠️  ${email} 已在白名单中`);
    return;
  }
  list.push(email.toLowerCase());
  saveAllowList(s, list);
  console.log(`✅ 已添加：${email}`);
  cmdAllowList();
}

function cmdAllowRemove(email) {
  const s = readSettings();
  let list = getAllowList(s);
  const idx = list.findIndex(e => e.toLowerCase() === email.toLowerCase());
  if (idx === -1) {
    console.log(`⚠️  ${email} 不在白名单中`);
    return;
  }
  list.splice(idx, 1);
  saveAllowList(s, list);
  console.log(`✅ 已移除：${email}`);
  cmdAllowList();
}

// ── 设置配置项 ────────────────────────────

function cmdSet(key, value) {
  const validKeys = [
    'EMAIL_USER', 'EMAIL_AUTH_CODE',
    'EMAIL_SMTP_USER', 'EMAIL_SMTP_PASS', 'EMAIL_SMTP_HOST',
    'EMAIL_IMAP_HOST', 'EMAIL_IMAP_MAILBOX',
    'EMAIL_ALLOWED_SENDERS', 'EMAIL_TO',
    'EMAIL_SUBJECT_PREFIX', 'EMAIL_POLL_INTERVAL_MINUTES',
  ];
  if (!validKeys.includes(key)) {
    console.error(`❌ 无效的配置项：${key}`);
    console.error(`   有效项：${validKeys.join(', ')}`);
    process.exit(1);
  }
  const s = readSettings();
  setEnv(s, key, value);
  const display = key === 'EMAIL_AUTH_CODE' ? value.slice(0, 4) + '****' : value;
  console.log(`✅ ${key}=${display}`);
}

// ── 主入口 ────────────────────────────────

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === 'show') {
  cmdShow();
} else if (cmd === 'allow') {
  const sub = args[1];
  if (sub === 'list') cmdAllowList();
  else if (sub === 'add' && args[2]) cmdAllowAdd(args[2]);
  else if (sub === 'remove' && args[2]) cmdAllowRemove(args[2]);
  else {
    console.log('用法: node config.js allow <list|add|remove> [邮箱]');
    process.exit(1);
  }
} else if (cmd === 'set' && args[1] && args[2]) {
  cmdSet(args[1], args[2]);
} else {
  console.log(`
📧 Email Bridge 配置管理

用法：
  node config.js                      查看当前配置
  node config.js allow list           列出白名单
  node config.js allow add <邮箱>      添加白名单
  node config.js allow remove <邮箱>   移除白名单
  node config.js set <key> <value>    设置配置项

可设置的 key：
  EMAIL_USER, EMAIL_AUTH_CODE, EMAIL_SMTP_USER, EMAIL_SMTP_PASS, EMAIL_SMTP_HOST,
  EMAIL_IMAP_HOST, EMAIL_IMAP_MAILBOX, EMAIL_ALLOWED_SENDERS, EMAIL_TO, EMAIL_SUBJECT_PREFIX, EMAIL_POLL_INTERVAL_MINUTES
`);
}
