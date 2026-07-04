---
name: email-bridge
description: Use when you want to interact with Claude Code remotely via email — send tasks, receive results, or set up automated email-based command execution without staying at the keyboard.
license: MIT
---

# Email Bridge Skill

通过邮件与 Claude Code 远程交互——发送任务指令、接收执行结果，无需守在电脑前。

## 架构

```
你的邮箱（发布者）
      ↓ IMAP
bridge.js（后台常驻，仅查邮件 + 写文件，不调用 claude.exe）
      ↓ 写入
pending-commands.json
      ↓ /loop 定时读取
Claude Code 窗口（当前会话执行指令）
      ↓ 调用
reply-mail.js（发送 Re: 回复） / notify.js（发送 [Claude] 通知）
```

**关键区别：旧版 bridge.js 会 `execFile('claude')` 启动新进程。新版只写文件，Claude Code 窗口自己读取并执行。**

## 邮箱角色分离

| 角色 | 配置项 | 说明 |
|------|--------|------|
| 任务发布 | `EMAIL_ALLOWED_SENDERS` | 只有白名单邮箱可以发任务给 Claude |
| 任务接收 | `EMAIL_USER` / `EMAIL_AUTH_CODE` | Claude 通过 IMAP 读取收件箱 |
| 回复发送 | `EMAIL_SMTP_USER` / `EMAIL_SMTP_PASS` | Claude 通过 SMTP 发送回复（默认同 IMAP 账号） |

典型用法：用一个邮箱（如 163）发任务，另一个邮箱（如 QQ）收任务和回复。也可以全部使用同一个邮箱。

## 四个工具

### bridge.js — 邮件守护进程（后台常驻）

启动后持续轮询 IMAP，发现任务邮件后写入 `pending-commands.json`。**绝不启动 claude.exe。**

```bash
node ~/.claude/skills/email-bridge/bridge.js
# 按 Ctrl+C 停止
```

### check-mail.js — 手动查邮件（一次性）

```bash
node ~/.claude/skills/email-bridge/check-mail.js
# → 输出 JSON: { "pending": [...], "count": N }
```

### reply-mail.js — 回复邮件（一次性）

```bash
node ~/.claude/skills/email-bridge/reply-mail.js <收件人> <主题> <正文> <inReplyTo> <references>
```

### notify.js — 发送通知（一次性）

```bash
node ~/.claude/skills/email-bridge/notify.js "主题" "正文" [附件路径...]
```

---

## Claude Code 窗口自动处理邮件（核心！）

bridge.js 在后台收邮件写文件，**Claude Code 窗口必须用 `/loop` 定期检查并执行**。

### 启动自动处理循环

在加载了 email-bridge skill 的 Claude Code 窗口中运行（间隔由 `EMAIL_POLL_INTERVAL_MINUTES` 控制，默认 5 分钟）：

```
/loop Nm 检查 ~/.claude/skills/email-bridge/pending-commands.json，如果有未处理的命令逐条执行并用 reply-mail.js 发送回复结果，执行完后从 pending 中移除写回文件。如果没有待处理命令就什么都不做等下一轮。
```

### 工作流程

```
1. ScheduleWakeup — 按配置间隔唤醒
2. 读取 pending-commands.json
3. pending 为空 → 等下一轮
4. pending 非空：
   a. 逐条取出命令，在当前窗口执行
   b. 调用 reply-mail.js 发送 Re: 回复
   c. 从 pending 中移除已处理的项
   d. 写回文件
5. 回到步骤 1
```

---

## 配置

在 `~/.claude/settings.json` 的 `env` 中：

```json
{
  "EMAIL_USER": "your-receive@provider.com",
  "EMAIL_AUTH_CODE": "邮箱授权码",
  "EMAIL_ALLOWED_SENDERS": "your-publish@provider.com",
  "EMAIL_SMTP_USER": "SMTP发件用户（默认同 EMAIL_USER）",
  "EMAIL_SMTP_PASS": "SMTP发件密码（默认同 EMAIL_AUTH_CODE）",
  "EMAIL_SMTP_HOST": "SMTP服务器（默认 smtp.qq.com）",
  "EMAIL_IMAP_HOST": "IMAP服务器（默认 imap.qq.com）",
  "EMAIL_IMAP_MAILBOX": "IMAP文件夹名（默认：其他文件夹/Claude）",
  "EMAIL_SUBJECT_PREFIX": "任务触发前缀（默认：【Claude】）",
  "EMAIL_POLL_INTERVAL_MINUTES": "窗口轮询间隔分钟数（默认：5）",
  "EMAIL_TO": "默认通知收件人（可选）"
}
```

所有带默认值的配置项都可省略，系统自动 fallback。

### 命令行管理

```bash
node ~/.claude/skills/email-bridge/config.js              # 查看配置
node ~/.claude/skills/email-bridge/config.js allow list    # 白名单
node ~/.claude/skills/email-bridge/config.js allow add <邮箱>
node ~/.claude/skills/email-bridge/config.js set EMAIL_TO <邮箱>
```

## 邮件格式

| 方向 | 标题格式 | 说明 |
|------|----------|------|
| 你 → Claude | `【Claude】任务描述` | 提问或指令（前缀可自定义） |
| 回复邮件 | `Re: 原主题` | 自动续接上下文，多轮对话 |
| Claude → 你 | `Re: 原主题` | 回复结果（标准邮件格式） |
| 任务通知 | `[Claude] 通知内容` | 状态通知 |

## 安全

- bridge.js 仅做 IMAP 读取 + 文件写入，不调用 claude.exe
- 仅处理白名单发件人
- 拒群发、拒抄送
- messageId 去重

## 常见错误

| 错误 | 原因 | 解决 |
|------|------|------|
| bridge 启动后连不上 | IMAP 授权码未设置或错误 | 检查 `EMAIL_USER` / `EMAIL_AUTH_CODE` |
| 收不到任务 | 发件人不在白名单 | `config.js allow add <邮箱>` |
| 邮件已读但未执行 | 标题缺少触发前缀 | 确保标题含 `【Claude】`（或自定义前缀） |
| loop 不触发 | 未在当前窗口启动 loop | 运行 `/loop` 命令启动自动循环 |
| SMTP 发送失败 | SMTP 服务器不匹配 | 检查 `EMAIL_SMTP_HOST`（非 QQ 邮箱需修改） |
| 回复邮件断开会话 | reply-mail 未传 inReplyTo | 从 pending 命令中取出 messageId 传入 |
