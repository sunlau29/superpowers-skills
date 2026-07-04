/**
 * IMAP 客户端 — bridge 用于轮询收邮件
 */
const Imap = require('imap');

const IMAP_HOST = process.env.EMAIL_IMAP_HOST || 'imap.qq.com';
const IMAP_PORT = 993;

function getConfig() {
  return {
    user: process.env.EMAIL_USER || '',
    password: process.env.EMAIL_AUTH_CODE || '',
    host: IMAP_HOST,
    port: IMAP_PORT,
    tls: true,
    tlsOptions: { rejectUnauthorized: false },
    connTimeout: 30000,
    authTimeout: 10000,
  };
}

function connect(mailbox) {
  return new Promise((resolve, reject) => {
    const imap = new Imap(getConfig());
    imap.once('ready', () => {
      imap.openBox(mailbox, false, (err) => {
        if (err) {
          // 回退到 INBOX
          imap.openBox('INBOX', false, (err2) => {
            if (err2) return reject(err2);
            resolve(imap);
          });
          return;
        }
        resolve(imap);
      });
    });
    imap.once('error', reject);
    imap.connect();
  });
}

function searchRecent(imap, minutes = 60) {
  return new Promise((resolve, reject) => {
    const since = new Date(Date.now() - minutes * 60 * 1000);
    const dateStr = since.toISOString().split('T')[0];
    imap.search([['SINCE', dateStr]], (err, results) => {
      if (err) return reject(err);
      resolve((results || []).slice(-20));
    });
  });
}

function fetchEmail(imap, uid) {
  return new Promise((resolve, reject) => {
    const fetch = imap.fetch([uid], { bodies: '', markSeen: false });
    let raw = '';
    fetch.on('message', (msg) => {
      msg.on('body', (stream) => {
        stream.on('data', (chunk) => { raw += chunk.toString('utf8'); });
      });
      msg.once('end', () => resolve(raw));
      msg.once('error', reject);
    });
    fetch.once('error', reject);
    fetch.once('end', () => {});
  });
}

function disconnect(imap) {
  return new Promise((resolve) => {
    imap.once('end', resolve);
    imap.end();
  });
}

module.exports = { connect, searchRecent, fetchEmail, disconnect };
