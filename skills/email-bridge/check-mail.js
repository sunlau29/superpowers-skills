/**
 * check-mail.js — 检查待处理邮件（一发即走）
 *
 * 被 Claude Code 通过 bash 调用，获取未处理的【Claude】邮件。
 * 不调用 Claude、不发送邮件、不长期驻留。
 *
 * 用法：
 *   node check-mail.js
 *
 * 输出：JSON 到 stdout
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
const SUBJECT_PREFIX = process.env.EMAIL_SUBJECT_PREFIX || '【Claude】';

function finish(data) {
  console.log(JSON.stringify(data, null, 2));
  process.exit(0);
}

function isAllowed(address) {
  if (!address || ALLOWED.length === 0) return true;
  return ALLOWED.includes(address.toLowerCase());
}

// ── 主逻辑 ─────────────────────────────────
async function main() {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_AUTH_CODE) {
    finish({ error: '未配置 EMAIL_USER / EMAIL_AUTH_CODE', pending: [] });
    return;
  }

  let imap;
  try {
    imap = await imapClient.connect(MAILBOX);
    const uids = await imapClient.searchRecent(imap, 60);
    await imapClient.disconnect(imap);
    imap = null;

    if (uids.length === 0) {
      finish({ pending: [], message: '无近期邮件' });
      return;
    }

    // 逐封拉取、筛选（最多检查 10 封，避免连接超时）
    const pending = [];
    const limit = Math.min(uids.length, 10);

    for (let i = 0; i < limit; i++) {
      try {
        imap = await imapClient.connect(MAILBOX);
        const raw = await imapClient.fetchEmail(imap, uids[i]);
        await imapClient.disconnect(imap);
        imap = null;

        const email = await parseEmail(raw);

        // 去重
        if (sessionStore.isProcessed(email.messageId)) continue;

        // 标题过滤
        if (!email.subject.includes(SUBJECT_PREFIX)) continue;

        // 发件人白名单
        if (!isAllowed(email.from)) {
          // 记录为已处理，避免反复拉取
          sessionStore.markProcessed(email.messageId);
          continue;
        }

        // 安全：拒群发、拒抄送
        if (email.to.length > 1 || email.cc.length > 0) {
          sessionStore.markProcessed(email.messageId);
          pending.push({
            from: email.from,
            subject: email.subject,
            text: `⚠️ 此邮件被拒绝（群发/抄送）。请仅发送给 Claude 一人。`,
            messageId: email.messageId,
            skipped: true,
          });
          continue;
        }

        const question = extractQuestion(email.text);
        if (!question || question.length < 2) continue;

        // 检查是否有历史会话
        const existing = sessionStore.findByInReplyTo(email.inReplyTo);
        const sessionId = existing ? existing.sessionId : null;

        pending.push({
          uid: String(uids[i]),
          from: email.from,
          subject: email.subject,
          text: question,
          messageId: email.messageId,
          inReplyTo: email.inReplyTo,
          references: email.references,
          date: email.date,
          sessionId,
          attachments: (email.attachments || []).map(a => ({
            filename: a.filename,
            path: a.path,
            sizeKB: a.sizeKB,
          })),
        });
      } catch (err) {
        // 单封失败不阻塞其他
        if (imap) {
          try { await imapClient.disconnect(imap); } catch {}
          imap = null;
        }
      }
    }

    // 按日期排序（最早的在前面）
    pending.sort((a, b) => new Date(a.date) - new Date(b.date));

    finish({ pending, count: pending.length });
  } catch (err) {
    if (imap) {
      try { await imapClient.disconnect(imap); } catch {}
    }
    finish({ error: err.message, pending: [] });
  }
}

main();
