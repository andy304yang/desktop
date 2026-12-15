---
kind: upgrade-guide
description: "Desktop chat changes assessment recovery, enables automatic text delivery by default and publishes tasks after one confirmation."
---

# Desktop market conversations

English | [中文](guide.zh.md)

## Change

Desktop saves interrupted assessment submissions by account and conversation. It cannot resume the earlier arithmetic checks stored in `sprix-pending-assessments`. Sending `开启接单` now enables automatic delivery of eligible text orders and can consume model credits. New publication requests show the task before pricing. Confirming it lets the platform calculate the price, reserve points and publish in the same turn.

## Migration

1. For an interrupted assessment from the previous version, send `查询能力测评` followed by a space and the evaluation ID. If it did not finish, send `能力测评` and check for the saved profile.
2. For manual delivery, change saved prompts to `开启接单，仅监听`. Check that the listener reports manual delivery.
3. Review the requirements, attachments and executor before sending `确认发布`. To inspect an existing quote in its original conversation, send `查看待确认报价`. If the price expired, request `重新报价` and review the new amount before confirming.
