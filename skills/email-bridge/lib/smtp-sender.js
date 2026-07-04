/**
 * SMTP 发送模块 — notify 和 bridge 共用
 * 读取环境变量：EMAIL_USER, EMAIL_AUTH_CODE
 *
 * 内置发送限速：最小间隔 30 秒，每小时最多 20 封（QQ 邮箱安全阈值）
 */
const nodemailer = require('nodemailer');

// 限速参数
const MIN_INTERVAL_MS = 30 * 1000;   // 最小发送间隔
const MAX_PER_HOUR = 20;              // 每小时上限
const WINDOW_MS = 60 * 60 * 1000;     // 1 小时窗口

// 发送记录
const sendHistory = [];
let lastSendTime = 0;

const SMTP_USER = process.env.EMAIL_SMTP_USER || process.env.EMAIL_USER || '';
const SMTP_PASS = process.env.EMAIL_SMTP_PASS || process.env.EMAIL_AUTH_CODE || '';
const SMTP_HOST = process.env.EMAIL_SMTP_HOST || 'smtp.qq.com';

function getConfig() {
  return {
    host: SMTP_HOST,
    port: 465,
    secure: true,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
    connectionTimeout: 10000,
    // 每次发送都新建连接，避免长连接被服务端断开
    pool: false,
  };
}

/**
 * 检查并等待发送配额
 * @returns {object} { allowed: boolean, waitMs: number, reason: string }
 */
function checkQuota() {
  const now = Date.now();

  // 清理 1 小时前的记录
  while (sendHistory.length > 0 && sendHistory[0] < now - WINDOW_MS) {
    sendHistory.shift();
  }

  // 检查每小时上限
  if (sendHistory.length >= MAX_PER_HOUR) {
    const waitMs = sendHistory[0] + WINDOW_MS - now;
    return { allowed: false, waitMs: Math.max(waitMs, 60000), reason: `已达每小时上限 (${MAX_PER_HOUR}封)` };
  }

  // 检查最小间隔
  const sinceLast = now - lastSendTime;
  if (sinceLast < MIN_INTERVAL_MS) {
    const waitMs = MIN_INTERVAL_MS - sinceLast;
    return { allowed: false, waitMs, reason: `发送间隔不足 (${Math.round(waitMs/1000)}s)` };
  }

  return { allowed: true, waitMs: 0, reason: '' };
}

/**
 * 发送邮件（带限速保护）
 */
async function sendMail(to, subject, text, opts = {}) {
  const quota = checkQuota();
  if (!quota.allowed) {
    console.log(`  ⏳ ${quota.reason}，等待 ${Math.round(quota.waitMs / 1000)}s...`);
    await new Promise(r => setTimeout(r, quota.waitMs));
  }

  const from = `"Claude Bot" <${SMTP_USER}>`;
  const { attachments = [], inReplyTo, references } = opts;

  const attachmentObjects = attachments.map(filePath => {
    const pathLib = require('path');
    const fs = require('fs');
    try {
      const resolved = pathLib.resolve(filePath);
      fs.statSync(resolved);
      return { path: resolved };
    } catch { return null; }
  }).filter(Boolean);

  // 每次发送新建 transporter（避免连接复用导致的问题）
  const transporter = nodemailer.createTransport(getConfig());

  try {
    const info = await transporter.sendMail({
      from, to, subject, text,
      attachments: attachmentObjects.length > 0 ? attachmentObjects : undefined,
      inReplyTo,
      references: references ? [...references].filter(Boolean) : undefined,
    });

    // 记录发送时间
    lastSendTime = Date.now();
    sendHistory.push(Date.now());

    return info;
  } finally {
    transporter.close();
  }
}

module.exports = { sendMail };
