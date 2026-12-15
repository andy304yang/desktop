package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestMinuteLimits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		g := &gateway{}
		for account := range 10 {
			id := fmt.Sprintf("%010d", account)
			for request := 1; request <= 15; request++ {
				if !g.admit(id) {
					t.Fatalf("account %s blocked at request %d", id, request)
				}
			}
			if g.admit(id) {
				t.Fatalf("account %s exceeded 15 requests", id)
			}
		}
		if g.admit("1000000000") {
			t.Fatal("a new account exceeded the global limit of 150 requests")
		}
		time.Sleep(time.Minute)
		if !g.admit("0000000000") {
			t.Fatal("account and global counters did not reset in the next minute")
		}
	})
}

func TestGateway(t *testing.T) {
	var calls atomic.Int32
	var upstreamStatus atomic.Int32
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Auth-Token") != "sprix-user-session" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		io.WriteString(w, `{"id":"1000000001"}`)
	}))
	defer auth.Close()
	ark := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer ark-secret" || r.Header.Get("X-Auth-Token") != "" {
			t.Error("upstream received the wrong credentials")
		}
		var body struct {
			Model    string `json:"model"`
			Limit    int    `json:"max_completion_tokens"`
			Thinking struct {
				Type string `json:"type"`
			} `json:"thinking"`
			Messages []message `json:"messages"`
			Stream   bool      `json:"stream"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.Model != "ep-test-deepseek" ||
			body.Limit != 4096 || body.Thinking.Type != "disabled" || body.Stream || len(body.Messages) != 1 {
			t.Errorf("unexpected upstream request: %+v", body)
		}
		if status := int(upstreamStatus.Load()); status != 0 {
			w.WriteHeader(status)
			io.WriteString(w, "private upstream details")
			return
		}
		io.WriteString(w, `{"choices":[{"message":{"content":"模型已接通","reasoning_content":"upstream-only"}}]}`)
	}))
	defer ark.Close()
	g := &gateway{accountURL: auth.URL, arkURL: ark.URL, key: "ark-secret", model: "ep-test-deepseek",
		client: ark.Client(), slots: make(chan struct{}, 1)}
	request := func(token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, chatPath, strings.NewReader(body))
		req.Header.Set("X-Auth-Token", token)
		res := httptest.NewRecorder()
		g.ServeHTTP(res, req)
		return res
	}

	input := `{"model":"` + modelID + `","messages":[{"role":"user","content":"你好"}],"stream":true,"max_completion_tokens":999999}`
	for _, test := range []struct {
		name, token, body string
		status            int
	}{
		{"missing session", "", input, http.StatusUnauthorized},
		{"wrong session", "invalid", input, http.StatusUnauthorized},
		{"forged account", "1000000001", input, http.StatusUnauthorized},
		{"model override", "sprix-user-session", strings.Replace(input, modelID, "other-model", 1), http.StatusBadRequest},
		{"external image", "sprix-user-session", strings.Replace(input, `"你好"`, `[{"type":"image_url","image_url":{"url":"https://example.com/image.png"}}]`, 1), http.StatusBadRequest},
		{"oversized body", "sprix-user-session", strings.Repeat(" ", maxBody+1), http.StatusRequestEntityTooLarge},
	} {
		t.Run(test.name, func(t *testing.T) {
			if res := request(test.token, test.body); res.Code != test.status || calls.Load() != 0 {
				t.Fatalf("status=%d, upstream calls=%d", res.Code, calls.Load())
			}
		})
	}
	res := request("sprix-user-session", input)
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), "模型已接通") || strings.Contains(res.Body.String(), "upstream-only") {
		t.Fatalf("unexpected completion, status=%d body=%s", res.Code, res.Body.String())
	}
	image := strings.Replace(input, `"你好"`, `[{"type":"image_url","image_url":{"url":"data:image/png;base64,Zml4dHVyZQ=="}}]`, 1)
	if res := request("sprix-user-session", image); res.Code != http.StatusOK {
		t.Fatalf("inline image status=%d", res.Code)
	}
	upstreamStatus.Store(http.StatusUnauthorized)
	res = request("sprix-user-session", input)
	if res.Code != http.StatusBadGateway || strings.Contains(res.Body.String(), "private upstream") {
		t.Fatalf("upstream failure was not contained: status=%d body=%s", res.Code, res.Body.String())
	}
	upstreamStatus.Store(0)
	for calls.Load() < 15 {
		if res := request("sprix-user-session", input); res.Code != http.StatusOK {
			t.Fatalf("unexpected limit at request %d, status=%d", calls.Load(), res.Code)
		}
	}
	if res := request("sprix-user-session", input); res.Code != http.StatusTooManyRequests || calls.Load() != 15 {
		t.Fatalf("per-account cap: status=%d, upstream calls=%d", res.Code, calls.Load())
	}
}
