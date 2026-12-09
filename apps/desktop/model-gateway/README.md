# Sprix test Desktop model gateway

English | [中文](README.zh.md)

Desktop sends model requests to `POST /api/desktop-model/v1/chat/completions` after Sprix sign-in. The gateway verifies the session through `/api/auth/me` and calls Volcengine Ark using its private `ARK_API_KEY`. It defaults to `deepseek-v4-1-flash-261017`. An operator can set `ARK_MODEL_ID` to an `ep-…` inference endpoint for that model.

## Deploy to the test environment

1. Run `go test -race ./...` with Go 1.25 or newer, then build with `go build -o sprix-desktop-model-gateway .` for the test server's CPU architecture.
2. Set `ARK_API_KEY` in the private service environment and start the gateway as an unprivileged service user. It listens on `127.0.0.1:18436`.
3. Add the location below to the `a2a-test.shandian.work` HTTPS virtual host. Validate the Nginx configuration and reload it.

```nginx
location = /api/desktop-model/v1/chat/completions {
    client_max_body_size 8m;
    proxy_read_timeout 115s;
    proxy_pass http://127.0.0.1:18436;
}
```

4. Confirm that a POST without a session returns HTTP 401. Sign in on Desktop and send a short message in a new conversation to verify a reply.

The gateway allows 12 requests per account per minute, 120 requests globally per minute, and 12 concurrent requests. These counters are local to one instance and reset on restart. Each request can contain up to 8 MiB and each response up to 4096 tokens. Desktop installers carry the test host address. The Ark key stays in the service environment.
