/**
 * bridge.js — 邮件桥接守护进程（安全版）
 *
 * 常驻后台，轮询 IMAP 中的【Claude】邮件。
 * 仅写入 pending-commands.json，不调用 claude.exe。
 *
 * 时间追踪：启动时记录时间，仅拉取该时间后的新邮件。
 * 每处理一封，时间推进到该邮件的时间。
 *
 * 用法：
 *   启动：node bridge.js
 *   停止：Ctrl+C 或 kill 进程
 *
 * 环境变量（在 ~/.claude/settings.json 的 env 中配置）：
 *   EMAIL_USER              — QQ 邮箱
 *   EMAIL_AUTH_CODE         — SMTP/IMAP 授权码
 *   EMAIL_ALLOWED_SENDERS    — 白名单（逗号分隔）
 *   EMAIL_IMAP_MAILBOX       — IMAP 文件夹（默认 其他文件夹/Claude）
 */

const path = require('path');
const fs = require('fs');

const imapClient = require('./lib/imap-client');
const { parseEmail, extractQuestion } = require('./lib/email-parser');
const sessionStore = require('./lib/session-store');

// ── 配置 ──────────────────────────────────
const MAILBOX = process.env.EMAIL_IMAP_MAILBOX || '其他文件夹/Claude';
const ALLOWED = (process.env.EMAIL_ALLOWED_SENDERS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const POLL_INTERVAL = 60000;
const SUBJECT_PREFIX = process.env.EMAIL_SUBJECT_PREFIX || '【Claude】';
const MAX_EMAILS_PER_POLL = 3;
const COMMANDS_FILE = path.join(__dirname, 'pending-commands.json');
const STATE_FILE = path.join(__dirname, 'bridge-state.json');

let pollCount = 0;
let failures = 0;
let lastMailTime = null;

// ── 时间追踪 ──────────────────────────────

function loadLastMailTime() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (data.lastMailTime) {
        lastMailTime = new Date(data.lastMailTime);
        return;
      }
    }
  } catch {}
  // 首次启动：只拉启动后的新邮件
  lastMailTime = new Date();
  saveLastMailTime();
}

function saveLastMailTime() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify({
      lastMailTime: lastMailTime.toISOString(),
      updatedAt: new Date().toISOString(),
    }, null, 2), 'utf8');
  } catch (err) {
    console.error(`  ❌ 保存时间状态失败：${err.message}`);
  }
}

function bumpLastMailTime(emailDate) {
  const d = new Date(emailDate);
  if (d > lastMailTime) {
    lastMailTime = d;
    saveLastMailTime();
  }
}

// ── 工具函数 ──────────────────────────────

function isAllowed(address) {
  if (!address || ALLOWED.length === 0) return true;
  return ALLOWED.includes(address.toLowerCase());
}

function writeCommands(commands) {
  try {
    fs.writeFileSync(COMMANDS_FILE, JSON.stringify(commands, null, 2), 'utf8');
  } catch (err) {
    console.error(`  ❌ 写入命令文件失败：${err.message}`);
  }
}

// ── 处理单封邮件 ──────────────────────────

async function checkEmail(imap, uid) {
  const raw = await imapClient.fetchEmail(imap, uid);
  const email = await parseEmail(raw);

  if (sessionStore.isProcessed(email.messageId)) return null;
  if (!email.subject.includes(SUBJECT_PREFIX)) return null;

  if (!isAllowed(email.from)) {
    sessionStore.markProcessed(email.messageId);
    console.log(`  ⛔ 拒绝的发件人：${email.from}`);
    return null;
  }
  if (email.to.length > 1 || email.cc.length > 0) {
    sessionStore.markProcessed(email.messageId);
    console.log(`  ⛔ 拒绝（群发/抄送）`);
    return null;
  }

  const question = extractQuestion(email.text);
  if (!question || question.length < 2) return null;

  // 先按 inReplyTo 匹配，失败则按主题模糊匹配（支持新建邮件续对话）
  let existing = sessionStore.findByInReplyTo(email.inReplyTo);
  if (!existing) {
    existing = sessionStore.findBySubject(email.from, email.subject);
    if (existing) {
      console.log(`  🔗 主题匹配续接：${existing.sessionId}`);
    }
  }

  return {
    uid: String(uid),
    from: email.from,
    subject: email.subject,
    text: question,
    messageId: email.messageId,
    inReplyTo: email.inReplyTo,
    references: email.references,
    date: email.date,
    sessionId: existing ? existing.sessionId : null,
    attachments: (email.attachments || []).map(a => ({
      filename: a.filename,
      path: a.path,
      sizeKB: a.sizeKB,
    })),
  };
}

// ── 单次轮询 ──────────────────────────────

async function poll() {
  pollCount++;
  const time = new Date().toLocaleTimeString('zh-CN');

  let imap;
  try {
    const sinceMinutes = Math.max(60, Math.ceil((Date.now() - lastMailTime.getTime()) / 60000) + 10);
    imap = await imapClient.connect(MAILBOX);
    const uids = await imapClient.searchRecent(imap, sinceMinutes);

    if (uids.length === 0) {
      failures = 0;
      if (pollCount <= 2) {
        console.log(`🔍 [${time}] #${pollCount}  📭 无新邮件（since ${lastMailTime.toLocaleTimeString('zh-CN')}）`);
      }
      return;
    }

    console.log(`\n🔍 [${time}] #${pollCount}  📨 ${uids.length} 封近期邮件`);
    await imapClient.disconnect(imap);
    imap = null;

    const commands = [];
    const seenThisRound = new Set();  // 同轮去重：同一发件人+主题
    // 从最新邮件开始检查（UID 越大越新），避免旧邮件挡在前面
    const recentFirst = uids.slice().reverse();
    const limit = Math.min(recentFirst.length, MAX_EMAILS_PER_POLL);

    for (let i = 0; i < limit; i++) {
      try {
        imap = await imapClient.connect(MAILBOX);
        const cmd = await checkEmail(imap, recentFirst[i]);
        await imapClient.disconnect(imap);
        imap = null;

        if (cmd) {
          const cmdDate = new Date(cmd.date);
          if (cmdDate < lastMailTime) {
            console.log(`  ⏭️ 跳过旧邮件：${cmd.subject} (${cmdDate.toLocaleTimeString('zh-CN')})`);
            continue;
          }
          // 同轮去重：同一发件人+主题只取最新一封
          const dedupKey = `${cmd.from}|${cmd.subject.replace(/^(Re:|【Claude】|【Claude-re】)\s*/gi, '').trim()}`;
          if (seenThisRound.has(dedupKey)) {
            console.log(`  ⏭️ 同轮重复，跳过：${cmd.subject}`);
            continue;
          }
          seenThisRound.add(dedupKey);
          console.log(`  📩 ${cmd.from}`);
          console.log(`  💬 ${cmd.text.slice(0, 80)}${cmd.text.length > 80 ? '...' : ''}`);
          commands.push(cmd);
        }
      } catch (err) {
        console.error(`  ⚠️ 邮件 #${recentFirst[i]} 解析失败：${err.message}`);
        if (imap) { try { await imapClient.disconnect(imap); } catch {}; imap = null; }
      }
    }

    if (commands.length > 0) {
      let existing = [];
      try {
        if (fs.existsSync(COMMANDS_FILE)) {
          const data = JSON.parse(fs.readFileSync(COMMANDS_FILE, 'utf8'));
          existing = data.pending || [];
        }
      } catch {}

      const pending = [...existing, ...commands];
      // 多维度去重：messageId + 发件人|主题
      const seenMsgId = new Set();
      const seenKey = new Set();
      // 先处理已有（保留旧的），新命令放后面可以覆盖
      const unique = [];
      for (const c of [...existing, ...commands]) {
        const msgKey = c.messageId;
        const dupKey = `${c.from}|${(c.subject || '').replace(/^(Re:|【Claude】|【Claude-re】)\s*/gi, '').trim()}`;
        if (seenMsgId.has(msgKey) || seenKey.has(dupKey)) continue;
        seenMsgId.add(msgKey);
        seenKey.add(dupKey);
        unique.push(c);
      }

      writeCommands({ pending: unique, lastCheck: new Date().toISOString(), count: unique.length });
      console.log(`  📋 ${commands.length} 条新指令已写入（共 ${unique.length} 条待处理）`);
      // 标记已写入，防止重启重复拉取
      for (const cmd of commands) {
        sessionStore.markProcessed(cmd.messageId);
      }

      // 时间推进到最新一封邮件
      for (const cmd of commands) {
        bumpLastMailTime(cmd.date);
      }
    }

    failures = 0;
  } catch (err) {
    failures++;
    console.error(`  ❌ 轮询失败 (#${failures})：${err.message}`);
    if (imap) { try { await imapClient.disconnect(imap); } catch {} }
    if (failures >= 5) console.error('  🚨 连续 5 次失败，请检查网络和配置');
  }
}

// ── 启动 ──────────────────────────────────

console.log('╔══════════════════════════════════════╗');
console.log('║  Email Bridge — 安全版             ║');
console.log('║  仅查邮件 + 写文件，不调 claude.exe  ║');
console.log('╚══════════════════════════════════════╝');
console.log(`📧 IMAP: ${process.env.EMAIL_USER}`);
console.log(`📂 ${MAILBOX}`);
console.log(`🏷️  触发前缀: ${SUBJECT_PREFIX}`);
console.log(`📋 ${COMMANDS_FILE}`);

// 初始化时间追踪
loadLastMailTime();

console.log(`⏱  轮询间隔 ${POLL_INTERVAL / 1000}s`);
console.log(`🕐 起始时间 ${lastMailTime.toLocaleTimeString('zh-CN')}（仅拉此时间后的邮件）`);
console.log(`🛡️  ${ALLOWED.length > 0 ? ALLOWED.join(', ') : '所有人'}`);
console.log(`\n💡 Claude Code 窗口读取 pending-commands.json 执行指令`);
console.log('   按 Ctrl+C 停止');
console.log('──────────────────────────────────────\n');

poll();
setInterval(poll, POLL_INTERVAL);

process.on('SIGINT', () => {
  console.log('\n👋 邮件桥接已停止');
  process.exit(0);
});
