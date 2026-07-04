/**
 * reply-mail.js — 回复邮件（一发即走）
 *
 * 被 Claude Code 调用，发送带线程头的回复邮件。
 * 自动维护会话上下文，支持多轮对话。
 *
 * 用法：
 *   node reply-mail.js <收件人> <主题> <正文> <messageId> <inReplyTo> <references>
 *
 * 示例：
 *   node reply-mail.js "user@example.com" "bug分析" "原因是..." \
 *     "<abc@example.com>" "<xyz@example.com>" "<xyz@example.com>"
 *
 * 环境变量（在 ~/.claude/settings.json 的 env 中配置）：
 *   EMAIL_USER       — 发件邮箱
 *   EMAIL_AUTH_CODE  — SMTP 授权码
 */

const { sendMail } = require('./lib/smtp-sender');
const sessionStore = require('./lib/session-store');

// ── 配置 ──────────────────────────────────
const SELF_DESTRUCT_MS = 60000;

let done = false;
const selfDestruct = setTimeout(() => {
  if (!done) {
    console.error('⏰ 60 秒自毁触发，强制退出');
    process.exit(1);
  }
}, SELF_DESTRUCT_MS);

function exit(code) {
  done = true;
  clearTimeout(selfDestruct);
  process.exit(code);
}

// ── 主逻辑 ─────────────────────────────────
async function main() {
  const args = process.argv.slice(2);

  if (args.length < 3) {
    console.error('用法: node reply-mail.js <收件人> <主题> <正文> [inReplyTo] [references]');
    console.error('示例: node reply-mail.js user@example.com "结果" "已完成" "<msgid>"');
    exit(1);
  }

  const to = args[0];
  const subjectInput = args[1];
  const body = args[2];
  const inReplyTo = args[3] || '';
  const references = args[4] || '';
  const attachments = args.slice(5);

  if (!process.env.EMAIL_USER || !process.env.EMAIL_AUTH_CODE) {
    console.error('❌ 未配置 EMAIL_USER / EMAIL_AUTH_CODE');
    exit(1);
  }

  // 构建回复标题：Re: 原主题（标准邮件回复格式）
  const cleanSubject = subjectInput
    .replace(/^【Claude】\s*/, '')
    .replace(/^(Re:\s*)+/i, '')
    .trim();
  const subject = `Re: ${cleanSubject}`;

  // 线程头
  const inReplyToHeader = inReplyTo ? `<${inReplyTo.replace(/^<|>$/g, '')}>` : '';
  const refs = references
    ? references.split(',').map(r => `<${r.trim().replace(/^<|>$/g, '')}>`).join(' ')
    : '';
  const refsWithParent = [refs, inReplyToHeader].filter(Boolean).join(' ');

  console.log(`📧 发件：${process.env.EMAIL_USER}`);
  console.log(`📬 收件：${to}`);
  console.log(`📝 标题：${subject}`);
  if (inReplyToHeader) console.log(`🔗 回复：${inReplyToHeader}`);

  try {
    const info = await sendMail(to, subject, body, {
      attachments: attachments.filter(f => {
        try { return require('fs').existsSync(f); } catch { return false; }
      }),
      inReplyTo: inReplyToHeader,
      references: refsWithParent || undefined,
    });

    // 更新会话记录
    if (inReplyTo) {
      const existing = sessionStore.findByInReplyTo(inReplyTo);
      if (existing) {
        sessionStore.updateSession(existing.sessionId, info.messageId);
      } else {
        const sid = `email-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        sessionStore.createSession(to, subjectInput, sid, info.messageId);
      }
    }

    console.log('✅ 已回复，桥接关闭');
  } catch (err) {
    console.error(`❌ 发送失败：${err.message}`);
    exit(1);
  }

  exit(0);
}

main();
