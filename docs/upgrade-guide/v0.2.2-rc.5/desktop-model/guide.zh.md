---
kind: upgrade-guide
description: "桌面内置对话模型改为通过火山方舟调用，使用前需要登录 Sprix 并连通模型网关。"
---

# 桌面模型访问

[English](guide.md) | 中文

## 变更

桌面端默认对话模型改为火山方舟的 DeepSeek V4.1 Flash。客户端使用已登录的 Sprix 账号授权测试站模型请求。已选用原内置 Codex 模型的历史对话会使用新模型继续。

## 迁移

1. 在桌面端登录 Sprix，使用 **DeepSeek V4.1 Flash** 发起一段新对话。
2. 如果你负责测试站运维，在分发客户端前部署[桌面模型网关](../../../../apps/desktop/model-gateway/README.zh.md)，并在其私有环境设置 `ARK_API_KEY`。
3. 发送一条简短消息，确认客户端收到回复。历史对话保留原有记录。
