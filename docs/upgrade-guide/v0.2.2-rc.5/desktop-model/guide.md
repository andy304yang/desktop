---
kind: upgrade-guide
description: "Desktop's bundled chat model now requires Sprix sign-in and a reachable Volcengine Ark gateway."
---

# Desktop model access

English | [中文](guide.zh.md)

## Change

The default Desktop conversation model is DeepSeek V4.1 Flash through Volcengine Ark. It uses the signed-in Sprix account to authorize requests to the test environment's model gateway. Existing conversations with the previous bundled Codex selections resolve to the new model.

## Migration

1. Sign into Sprix in Desktop and start a conversation with **DeepSeek V4.1 Flash**.
2. If you maintain the test environment, deploy the [Desktop model gateway](../../../../apps/desktop/model-gateway/README.md) and set its private `ARK_API_KEY` before distributing the client.
3. Send a short message and confirm that Desktop receives a reply. Existing conversations keep their history.
