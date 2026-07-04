/**
 * notify.js — 发送邮件通知
 *
 * 用法：
 *   node notify.js "主题" "正文"
 *   node notify.js "主题" "正文" /path/to/attachment1 /path/to/attachment2
 *
 * Claude 在任务中随时调用，向用户报告进展、询问下一步。
 *
 * 环境变量（在 ~/.claude/settings.json 的 env 中配置）：
 *   EMAIL_USER       — 发件邮箱
 *   EMAIL_AUTH_CODE  — SMTP 授权码
 *   EMAIL_TO          — 默认收件人（可选，不设则发给自己）
 */

const { sendMail } = require('./lib/smtp-sender');

async function main() {
  const args = process.argv.slice(2);

  if (args.length < 2) {
    console.error('用法: node notify.js "主题" "正文" [附件路径...]');
    console.error('示例: node notify.js "构建完成" "所有测试通过 ✓"');
    process.exit(1);
  }

  const subject = args[0];
  const text = args[1];
  const attachments = args.slice(2);

  const to = process.env.EMAIL_TO || process.env.EMAIL_USER;

  if (!process.env.EMAIL_USER || !process.env.EMAIL_AUTH_CODE) {
    console.error('❌ 未配置 EMAIL_USER / EMAIL_AUTH_CODE');
    console.error('   请在 ~/.claude/settings.json 的 env 中添加');
    process.exit(1);
  }

  try {
    const info = await sendMail(to, `[Claude] ${subject}`, text, { attachments });
    console.log(`✅ 邮件已发送 → ${to}`);
    if (attachments.length > 0) {
      console.log(`   📎 ${attachments.length} 个附件`);
    }
  } catch (err) {
    console.error(`❌ 发送失败：${err.message}`);
    process.exit(1);
  }
}

main();
