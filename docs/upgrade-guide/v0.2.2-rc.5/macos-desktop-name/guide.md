---
kind: upgrade-guide
description: The macOS test app uses a separate profile and a new launch URL.
---

# macOS desktop name

English | [中文](guide.zh.md)

## Change

The macOS test build installs as `闪电AI.app`. Its settings and sign-in state live under `~/Library/Application Support/闪电AI`. The desktop profile defaults to `home/profiles/desktop` there. An explicit `DSH_HOME` still overrides the profile root.

## Migration

1. Open `闪电AI.app` and sign in again. Previous settings remain under `~/Library/Application Support/@deepseek-ai/dsh-desktop`.
2. Open existing projects from their original folders. New projects default to `~/Documents/闪电AI/Projects`.
3. Replace `dsh://open` in shortcuts for this client with `shandianai://open`. Run `open shandianai://open` and confirm that 闪电AI comes to the foreground.
