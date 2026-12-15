package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	chatPath  = "/api/desktop-model/v1/chat/completions"
	modelID   = "deepseek-v4-1-flash-261017"
	maxBody   = 8 << 20
	maxAnswer = 256 << 10

	accountRPM = 15
	globalRPM  = 150
)

var accountID = regexp.MustCompile(`^[0-9]{10}$`)
var endpointID = regexp.MustCompile(`^ep-[a-z0-9-]+$`)

type gateway struct {
	accountURL, arkURL, key, model string
	client                         *http.Client
	slots                          chan struct{}
	mu                             sync.Mutex
	minute                         time.Time
	total                          int
	requests                       map[string]int
}

func (g *gateway) admit(id string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	minute := time.Now().Truncate(time.Minute)
	if g.minute != minute {
		g.minute, g.total, g.requests = minute, 0, make(map[string]int)
	}
	if g.total >= globalRPM || g.requests[id] >= accountRPM {
		return false
	}
	g.total++
	g.requests[id]++
	return true
}

func problem(w http.ResponseWriter, status int) {
	http.Error(w, http.StatusText(status), status)
}

func (g *gateway) identify(ctx context.Context, token string) (string, int) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.accountURL, nil)
	if err != nil {
		return "", http.StatusServiceUnavailable
	}
	req.Header.Set("X-Auth-Token", token)
	res, err := g.client.Do(req)
	if err != nil {
		return "", http.StatusServiceUnavailable
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		return "", http.StatusUnauthorized
	}
	var account struct {
		ID string `json:"id"`
	}
	if res.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&account) != nil ||
		!accountID.MatchString(account.ID) {
		return "", http.StatusServiceUnavailable
	}
	return account.ID, http.StatusOK
}

type message struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

type image struct {
	URL string `json:"url"`
}

type part struct {
	Type  string `json:"type"`
	Text  string `json:"text,omitempty"`
	Image *image `json:"image_url,omitempty"`
}

func normalizeContent(m *message) bool {
	var text string
	if json.Unmarshal(m.Content, &text) == nil && text != "" {
		m.Content, _ = json.Marshal(text)
		return true
	}
	if m.Role != "user" {
		return false
	}
	var parts []part
	if json.Unmarshal(m.Content, &parts) != nil || len(parts) == 0 || len(parts) > 21 {
		return false
	}
	for i := range parts {
		part := &parts[i]
		switch part.Type {
		case "text":
			if part.Text == "" || part.Image != nil {
				return false
			}
		case "image_url":
			if part.Image == nil || part.Text != "" || !validImageURL(part.Image.URL) {
				return false
			}
		default:
			return false
		}
	}
	m.Content, _ = json.Marshal(parts)
	return true
}

func validImageURL(url string) bool {
	for _, format := range []string{"png", "jpeg", "webp", "gif"} {
		if strings.HasPrefix(url, "data:image/"+format+";base64,") {
			return true
		}
	}
	return false
}

type chat struct {
	Model    string    `json:"model"`
	Messages []message `json:"messages"`
}

type completion struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
}

func (g *gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.Path != chatPath {
		problem(w, http.StatusNotFound)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		problem(w, http.StatusMethodNotAllowed)
		return
	}
	token := r.Header.Get("X-Auth-Token")
	if token == "" || len(token) > 4096 {
		problem(w, http.StatusUnauthorized)
		return
	}
	if r.ContentLength > maxBody {
		problem(w, http.StatusRequestEntityTooLarge)
		return
	}
	select {
	case g.slots <- struct{}{}:
		defer func() { <-g.slots }()
	default:
		w.Header().Set("Retry-After", "5")
		problem(w, http.StatusTooManyRequests)
		return
	}
	id, status := g.identify(r.Context(), token)
	if status != http.StatusOK {
		problem(w, status)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var oversized *http.MaxBytesError
	if errors.As(err, &oversized) {
		problem(w, http.StatusRequestEntityTooLarge)
		return
	}
	var input chat
	if err != nil || json.Unmarshal(body, &input) != nil || input.Model != modelID ||
		len(input.Messages) == 0 || len(input.Messages) > 1024 {
		problem(w, http.StatusBadRequest)
		return
	}
	for i := range input.Messages {
		m := &input.Messages[i]
		if (m.Role != "system" && m.Role != "user" && m.Role != "assistant") || !normalizeContent(m) {
			problem(w, http.StatusBadRequest)
			return
		}
	}
	if !g.admit(id) {
		w.Header().Set("Retry-After", "60")
		problem(w, http.StatusTooManyRequests)
		return
	}
	g.complete(w, r, input.Messages)
}

func (g *gateway) complete(w http.ResponseWriter, r *http.Request, messages []message) {
	body, err := json.Marshal(map[string]any{
		"model": g.model, "messages": messages, "max_completion_tokens": 4096,
		"thinking": map[string]string{"type": "disabled"},
	})
	if err != nil {
		problem(w, http.StatusBadRequest)
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, g.arkURL, bytes.NewReader(body))
	if err != nil {
		problem(w, http.StatusServiceUnavailable)
		return
	}
	req.Header.Set("Authorization", "Bearer "+g.key)
	req.Header.Set("Content-Type", "application/json")
	res, err := g.client.Do(req)
	if err != nil {
		problem(w, http.StatusBadGateway)
		return
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
		var response completion
		data, err := io.ReadAll(io.LimitReader(res.Body, maxAnswer+1))
		if err != nil || len(data) > maxAnswer || json.Unmarshal(data, &response) != nil ||
			len(response.Choices) != 1 || strings.TrimSpace(response.Choices[0].Message.Content) == "" {
			problem(w, http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(response)
	case http.StatusBadRequest, http.StatusRequestEntityTooLarge, http.StatusTooManyRequests:
		problem(w, res.StatusCode)
	default:
		// Upstream bodies can contain private request or account data.
		log.Printf("Ark returned HTTP %d", res.StatusCode)
		problem(w, http.StatusBadGateway)
	}
}

func main() {
	keyFile := flag.String("key-file", "", "private file containing the Ark API key")
	flag.Parse()
	key := strings.TrimSpace(os.Getenv("ARK_API_KEY"))
	if *keyFile != "" {
		data, err := os.ReadFile(*keyFile)
		if err != nil {
			log.Fatal("unable to read the Ark credential file")
		}
		key = strings.TrimSpace(string(data))
	}
	model := strings.TrimSpace(os.Getenv("ARK_MODEL_ID"))
	if model == "" {
		model = modelID
	}
	if key == "" || strings.ContainsAny(key, "\r\n") {
		log.Fatal("configure an Ark API key using -key-file or ARK_API_KEY")
	}
	if model != modelID && !endpointID.MatchString(model) {
		log.Fatal("use the default model or a DeepSeek ARK_MODEL_ID endpoint")
	}
	g := &gateway{
		accountURL: "https://a2a-test.shandian.work/api/auth/me",
		arkURL:     "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
		key:        key, model: model, slots: make(chan struct{}, 12),
		client: &http.Client{Timeout: 100 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}
	server := &http.Server{Addr: "127.0.0.1:18436", Handler: g, ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 25 * time.Second, WriteTimeout: 112 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			log.Print(err)
			server.Close()
		}
	}()
	log.Printf("listening on %s, requests per minute: account=%d global=%d, concurrency=%d",
		server.Addr, accountRPM, globalRPM, cap(g.slots))
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	<-stopped
}
