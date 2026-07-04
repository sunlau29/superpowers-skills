/**
 * IMAP 连接测试 — 验证收件功能
 */
const imapClient = require('./lib/imap-client');

async function main() {
  console.log('🔍 测试 IMAP 连接...\n');

  const mailbox = process.env.EMAIL_IMAP_MAILBOX || '其他文件夹/Claude';
  console.log(`📧 账号：${process.env.EMAIL_USER}`);
  console.log(`📂 邮箱文件夹：${mailbox}\n`);

  let imap;
  try {
    imap = await imapClient.connect(mailbox);
    console.log('✅ IMAP 连接成功！\n');

    // 搜索最近 24 小时的邮件
    const uids = await imapClient.searchRecent(imap, 1440);
    console.log(`📬 最近 24 小时内邮件：${uids.length} 封`);

    if (uids.length > 0) {
      console.log(`📋 最新 ${Math.min(5, uids.length)} 封：\n`);
      for (const uid of uids.slice(-5)) {
        try {
          const raw = await imapClient.fetchEmail(imap, uid);
          const headers = raw.split('\r\n\r\n')[0] || raw.slice(0, 500);
          const subjectMatch = headers.match(/^Subject:\s*(.+)$/im);
          const fromMatch = headers.match(/^From:\s*(.+)$/im);
          console.log(`  📩 #${uid}`);
          console.log(`     发件人：${fromMatch ? fromMatch[1].trim() : '未知'}`);
          console.log(`     主题：${subjectMatch ? subjectMatch[1].trim() : '未知'}`);
          console.log();
        } catch (e) {
          console.log(`  📩 #${uid} — 读取失败：${e.message}\n`);
        }
      }
    }
  } catch (err) {
    console.error(`❌ IMAP 连接失败：${err.message}`);
    console.error('\n💡 可能的原因：');
    console.error('   1. QQ 邮箱未开启 IMAP 服务（设置 → 账户 → POP3/IMAP → 开启 IMAP）');
    console.error('   2. 授权码不正确');
    console.error('   3. 邮箱文件夹路径不存在');
    process.exit(1);
  } finally {
    if (imap) {
      try { await imapClient.disconnect(imap); console.log('\n👋 已断开'); } catch {}
    }
  }
}

main();
