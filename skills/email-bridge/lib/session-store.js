/**
 * 会话 + 去重 — 持久化到 ~/.claude/skills/email-bridge/sessions.json
 */
const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, '..', 'sessions.json');
let store = { threads: {}, processedIds: [] };

function init() {
  if (fs.existsSync(STORE_PATH)) {
    try {
      store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      if (!store.processedIds) store.processedIds = [];
    } catch {
      store = { threads: {}, processedIds: [] };
    }
  }
}

function save() {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function normalizeId(id) {
  if (!id) return '';
  return id.replace(/^<|>$/g, '').toLowerCase().trim();
}

function isProcessed(messageId) {
  if (!messageId) return false;
  const n = normalizeId(messageId);
  return store.processedIds.some(id => normalizeId(id) === n);
}

function markProcessed(messageId) {
  if (!messageId) return;
  const n = normalizeId(messageId);
  if (!store.processedIds.some(id => normalizeId(id) === n)) {
    store.processedIds.push(messageId);
    if (store.processedIds.length > 500) {
      store.processedIds = store.processedIds.slice(-500);
    }
    save();
  }
}

function findByInReplyTo(inReplyTo) {
  if (!inReplyTo) return null;
  return Object.values(store.threads).find(t => t.ourMessageIds?.includes(inReplyTo)) || null;
}

// 新建邮件没有 inReplyTo 时，按发件人+主题模糊匹配会话
function findBySubject(from, subject) {
  if (!from || !subject) return null;
  const normalized = subject
    .replace(/^【Claude-re】\s*/, '')
    .replace(/^【Claude】\s*/, '')
    .replace(/^(Re:\s*)+/i, '')
    .trim();
  const lowerFrom = from.toLowerCase();
  return Object.values(store.threads).find(t => {
    const tSubject = (t.subject || '')
      .replace(/^【Claude-re】\s*/, '')
      .replace(/^【Claude】\s*/, '')
      .replace(/^(Re:\s*)+/i, '')
      .trim();
    return t.from === lowerFrom && tSubject === normalized;
  }) || null;
}

function createSession(from, subject, sessionId, ourMessageId) {
  store.threads[sessionId] = {
    sessionId, from: from.toLowerCase(), subject,
    createdAt: new Date().toISOString(),
    lastActivity: new Date().toISOString(),
    messageCount: 1,
    ourMessageIds: [ourMessageId],
  };
  save();
}

function updateSession(sessionId, ourMessageId) {
  if (store.threads[sessionId]) {
    store.threads[sessionId].lastActivity = new Date().toISOString();
    store.threads[sessionId].messageCount++;
    if (ourMessageId && !store.threads[sessionId].ourMessageIds.includes(ourMessageId)) {
      store.threads[sessionId].ourMessageIds.push(ourMessageId);
    }
    save();
  }
}

// 初始化
init();

module.exports = { isProcessed, markProcessed, findByInReplyTo, findBySubject, createSession, updateSession };
