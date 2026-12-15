# 闪电AI test Desktop model gateway

English | [中文](README.zh.md)

Desktop sends model requests to `POST /api/desktop-model/v1/chat/completions` after 闪电AI sign-in. The gateway verifies the session through `/api/auth/me` and calls Volcengine Ark using its private `ARK_API_KEY`. It defaults to `deepseek-v4-1-flash-261017`. An operator can set `ARK_MODEL_ID` to an `ep-…` inference endpoint for that model.

## Deploy to the test environment

1. Run `go test -race ./...` with Go 1.25 or newer, then build with `go build -o sprix-desktop-model-gateway .` for the test server's CPU architecture.
2. Install the binary at `/opt/sprix-desktop-model/sprix-desktop-model-gateway` and transfer the `SPRIX_DESKTOP_ARK_API_KEY` repository secret to the server's private file `/etc/sprix-desktop-model/ark-api-key` with mode 0600. Install [the systemd service](sprix-desktop-model.service) and start it. Systemd loads the private file and the gateway listens on `127.0.0.1:18436`.
3. Include [the Nginx location](nginx-location.conf) only in the `a2a-test.shandian.work` HTTPS virtual host. Validate the Nginx configuration and reload it.

4. Confirm that a POST without a session returns HTTP 401. Sign in on Desktop and send a short message in a new conversation to verify a reply.

The gateway allows 15 requests per account per calendar minute, 150 requests globally per calendar minute, and 12 concurrent requests. These counters are local to one instance and reset on restart. Each request can contain up to 8 MiB and each response up to 4096 tokens. Desktop installers carry the test host address. The Ark key stays in the gateway’s private credential file.
