# 闪电AI 测试站桌面模型网关

[English](README.md) | 中文

桌面端登录 闪电AI 测试站后，通过 `POST /api/desktop-model/v1/chat/completions` 发送对话请求。网关通过测试站 `/api/auth/me` 校验登录会话，再使用服务端的 `ARK_API_KEY` 调用火山方舟。默认模型为 `deepseek-v4-1-flash-261017`。使用方舟推理接入点时，设 `ARK_MODEL_ID` 为已绑定该模型的 `ep-…`。

## 部署到测试站

1. 使用 Go 1.25 或更新版本运行 `go test -race ./...`，然后在测试机编译 `go build -o sprix-desktop-model-gateway .`。也可以按测试机的 CPU 架构交叉编译。
2. 将二进制安装到 `/opt/sprix-desktop-model/sprix-desktop-model-gateway`。将仓库密钥 `SPRIX_DESKTOP_ARK_API_KEY` 安全传入服务器的私有文件 `/etc/sprix-desktop-model/ark-api-key`，文件权限设为 0600。安装并启动 [systemd 服务](sprix-desktop-model.service)。systemd 读取私有文件，网关监听 `127.0.0.1:18436`。
3. 仅在 `a2a-test.shandian.work` 的 HTTPS 虚拟主机中引入 [Nginx 路由](nginx-location.conf)，校验配置后重载。

4. 不带登录会话的 POST 应返回 HTTP 401。然后登录测试版客户端，用新对话发送一句简短文字并确认回复。

网关按自然分钟计数，每个闪电AI 账号最多请求 15 次，所有账号合计最多请求 150 次。网关最多同时处理 12 个请求。限额在单实例内计数，重启归零。单次请求最多 8 MiB，回复最多 4096 token。网关发送正常回复文本，屏蔽上游错误正文。方舟 Key 存在网关的私有凭据文件，客户端安装包只需要测试站地址。
