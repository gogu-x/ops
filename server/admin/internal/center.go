package internal

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/gogu-x/ops/model"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// centerRequest 仅向配置的项目中心传递本系统票据，禁止重定向转发凭证。
func centerRequest(ctx context.Context, base, path, auth, project string) (centerReply, error) {
	var reply centerReply
	denied := errors.New("center authorization failed")
	if !strings.HasPrefix(auth, "Bearer ") || len(auth) <= 7 {
		return reply, denied
	}
	payload, _ := json.Marshal(map[string]string{"app": "ops", "project": project})
	method := "POST"
	if strings.HasPrefix(path, "ops-user/") {
		method = "GET"
		payload = nil
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(base, "/")+"/api/v1/sso/"+path, bytes.NewReader(payload))
	if err != nil {
		return reply, err
	}
	req.Header.Set("Authorization", auth)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return reply, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&reply) != nil || reply.User.Username == "" || path == "exchange" && reply.Token == "" {
		return centerReply{}, denied
	}
	return reply, nil
}

type centerReply struct {
	Token     string     `json:"token"`
	User      model.User `json:"user"`
	CenterURL string     `json:"center_url,omitempty"`
}
type centerClient struct{ base string }

func newCenter() *centerClient {
	base := os.Getenv("CENTER_URL")
	if base == "" {
		base = "http://127.0.0.1:7000"
	}
	return &centerClient{base}
}
func (c *centerClient) FindUserByID(ctx context.Context, id string) (model.User, error) {
	if id == "" || id == "." || id == ".." {
		return model.User{}, errors.New("invalid operator")
	}
	r, err := centerRequest(ctx, c.base, "ops-user/"+url.PathEscape(id), "Bearer "+os.Getenv("CENTER_OPS_SERVICE_KEY"), "")
	if err == nil && r.User.ID != id {
		return model.User{}, errors.New("operator mismatch")
	}
	return r.User, err
}
