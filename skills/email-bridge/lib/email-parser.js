/**
 * 邮件解析 — 提取发件人、收件人、正文、附件等
 */
const { simpleParser } = require('mailparser');
const fs = require('fs');
const pathLib = require('path');

async function parseEmail(raw) {
  const parsed = await simpleParser(raw);
  const toAddresses = (parsed.to?.value || []).map(a => a.address?.toLowerCase()).filter(Boolean);
  const ccAddresses = (parsed.cc?.value || []).map(a => a.address?.toLowerCase()).filter(Boolean);

  // ── 提取附件 ──────────────────────────────
  const attachments = parsed.attachments || [];
  const savedAttachments = [];
  const attachDir = pathLib.resolve('./workspace/attachments');

  function ensureDir() {
    if (!fs.existsSync(attachDir)) {
      fs.mkdirSync(attachDir, { recursive: true });
    }
  }

  // 1) 标准 MIME 附件（Content-Disposition: attachment）
  if (attachments.length > 0) {
    ensureDir();
    for (const att of attachments) {
      try {
        const safeName = att.filename || `attachment-${Date.now()}`;
        const filePath = pathLib.join(attachDir, safeName);
        fs.writeFileSync(filePath, att.content);
        const sizeKB = (att.size / 1024).toFixed(1);
        savedAttachments.push({ filename: safeName, path: filePath, sizeKB });
      } catch (err) {
        console.error(`  ⚠️ 保存附件失败：${att.filename} - ${err.message}`);
      }
    }
  }

  // 2) QQ邮箱常见行为：图片作为 base64 data URI 嵌入 HTML 正文
  if (parsed.html) {
    const dataUriRe = /data:image\/([a-zA-Z0-9]+);base64,([A-Za-z0-9+/=]+)/gi;
    let match;
    let inlineIdx = 0;

    while ((match = dataUriRe.exec(parsed.html)) !== null) {
      const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
      const base64Data = match[2];

      try {
        const buffer = Buffer.from(base64Data, 'base64');
        const realExt = detectImageExt(buffer) || ext;
        const filename = `inline-${Date.now()}-${++inlineIdx}.${realExt}`;
        ensureDir();
        const filePath = pathLib.join(attachDir, filename);
        fs.writeFileSync(filePath, buffer);
        const sizeKB = (buffer.length / 1024).toFixed(1);
        savedAttachments.push({ filename, path: filePath, sizeKB });
      } catch (err) {
        console.error(`  ⚠️ 提取内嵌图片失败：${err.message}`);
      }
    }

    if (inlineIdx > 0) {
      console.log(`  🖼️ 从 HTML 正文提取了 ${inlineIdx} 张内嵌图片`);
    }
  }

  return {
    from: parsed.from?.value?.[0]?.address || '',
    to: toAddresses,
    cc: ccAddresses,
    subject: parsed.subject || '(无主题)',
    messageId: parsed.messageId || '',
    inReplyTo: parsed.inReplyTo || '',
    references: Array.isArray(parsed.references) ? parsed.references : [],
    text: parsed.text || '',
    date: parsed.date || new Date(),
    attachments: savedAttachments,
  };
}

// 通过文件头 magic bytes 检测图片真实格式
function detectImageExt(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return 'gif';
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
      buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return 'webp';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'bmp';
  return null;
}

function extractQuestion(text) {
  let cleaned = text
    .split('\n')
    .filter(line => !line.startsWith('>'))
    .join('\n')
    .trim();
  const sigIdx = cleaned.search(/\n--\s*\n/);
  if (sigIdx > 0) {
    cleaned = cleaned.substring(0, sigIdx).trim();
  }
  return cleaned;
}

module.exports = { parseEmail, extractQuestion };
