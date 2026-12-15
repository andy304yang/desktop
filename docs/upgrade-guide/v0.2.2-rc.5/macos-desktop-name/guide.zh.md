---
kind: upgrade-guide
description: macOS 测试版使用独立配置目录和新的启动链接。
---

# macOS 桌面端更名

[English](guide.md) | 中文

## 变更

macOS 测试版安装为 `闪电AI.app`。设置和登录状态保存在 `~/Library/Application Support/闪电AI`，桌面配置默认位于该目录的 `home/profiles/desktop`。显式设置的 `DSH_HOME` 仍可覆盖配置根目录。

## 迁移

1. 打开 `闪电AI.app` 并重新登录。原设置保留在 `~/Library/Application Support/@deepseek-ai/dsh-desktop`。
2. 从原目录打开已有项目。新项目默认保存在 `~/Documents/闪电AI/Projects`。
3. 把此客户端快捷方式中的 `dsh://open` 换为 `shandianai://open`。运行 `open shandianai://open`，确认闪电AI 窗口出现在前台。
