package internal

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gogu-x/ops/admin/internal/application"
	"github.com/gogu-x/ops/admin/internal/environment"
	"github.com/gogu-x/ops/admin/internal/project"
	"github.com/gogu-x/ops/admin/internal/servicetype"
	"github.com/gogu-x/ops/instance"
	"github.com/gogu-x/ops/model"
)

func newTestActor(t *testing.T) *AdminService {
	t.Helper()
	center := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/sso/verify" {
			w.WriteHeader(404)
			return
		}
		token := r.Header.Get("Authorization")
		u := model.User{ID: "admin", Username: "admin", Role: "admin"}
		if token != "Bearer admin" {
			if !strings.HasPrefix(token, "Bearer viewer-") {
				w.WriteHeader(401)
				return
			}
			u = model.User{ID: "viewer", Username: "viewer", Role: "user", ProjectIDs: []string{strings.TrimPrefix(token, "Bearer viewer-")}, Permissions: []string{"projects.view"}}
		}
		json.NewEncoder(w).Encode(centerReply{User: u})
	}))
	t.Cleanup(center.Close)
	app := application.New(
		application.NewTreeGateway(20*time.Second),
		project.NewMemoryRepository(),
		environment.NewMemoryRepository(),
		servicetype.NewMemoryRepository(),
		instance.NewMemoryRepository(),
	)
	a := &AdminService{auth: &centerClient{center.URL}, app: app}
	return a
}

func TestRouterHealthAndAuthentication(t *testing.T) {
	a := newTestActor(t)
	router := a.newRouter()

	health := httptest.NewRecorder()
	router.ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/health", nil))
	if health.Code != http.StatusOK {
		t.Fatalf("health status = %d, want %d", health.Code, http.StatusOK)
	}

	unauthorized := httptest.NewRecorder()
	router.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/api/me", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated /api/me status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	pingRequest := httptest.NewRequest(http.MethodGet, "/api/admin/ping", nil)
	pingRequest.Header.Set("Authorization", "Bearer admin")
	ping := httptest.NewRecorder()
	router.ServeHTTP(ping, pingRequest)
	if ping.Code != http.StatusOK {
		t.Fatalf("admin ping status = %d, want %d; body=%s", ping.Code, http.StatusOK, ping.Body.String())
	}
}

func TestLocalAccountRoutesRemoved(t *testing.T) {
	router := newTestActor(t).newRouter()
	for _, route := range []struct{ method, path string }{
		{http.MethodPost, "/api/auth/login"},
		{http.MethodPost, "/api/auth/refresh"},
		{http.MethodPost, "/api/auth/logout"},
		{http.MethodGet, "/api/users"},
		{http.MethodPost, "/api/users"},
		{http.MethodPut, "/api/users/operator"},
		{http.MethodPut, "/api/users/operator/password"},
	} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(route.method, route.path, nil))
		if w.Code != http.StatusNotFound {
			t.Errorf("%s %s returned %d, want 404", route.method, route.path, w.Code)
		}
	}
}

func TestExchangeReturnsOnlyCenterOriginFromSuccessfulTicket(t *testing.T) {
	for _, tc := range []struct {
		name   string
		origin string
		status int
	}{
		{"verified origin", "https://center.example.org:8443", http.StatusOK},
		{"legacy response", "", http.StatusOK},
		{"rejected ticket", "https://center.example.org", http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			center := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/api/v1/sso/exchange" || r.Header.Get("Authorization") != "Bearer ticket" {
					t.Error("unexpected ticket exchange request")
				}
				var target struct{ App, Project string }
				if json.NewDecoder(r.Body).Decode(&target) != nil || target.App != "ops" || target.Project != "" {
					t.Errorf("invalid exchange target: %+v", target)
				}
				w.WriteHeader(tc.status)
				body := map[string]any{"token": "session", "user": map[string]string{"username": "admin", "id": "admin"}}
				if tc.origin != "" {
					body["center_url"] = tc.origin
				}
				json.NewEncoder(w).Encode(body)
			}))
			defer center.Close()
			t.Setenv("CENTER_URL", center.URL)
			a := &AdminService{auth: newCenter()}
			req := httptest.NewRequest("POST", "/api/sso/exchange?center_url=https://untrusted.example", nil)
			req.Header.Set("Authorization", "Bearer ticket")
			req.Header.Set("Referer", "https://untrusted.example/")
			w := httptest.NewRecorder()
			a.newRouter().ServeHTTP(w, req)
			if w.Code != tc.status || strings.Contains(w.Body.String(), center.URL) || strings.Contains(w.Body.String(), "untrusted.example") {
				t.Fatalf("unexpected exchange response: %d %s", w.Code, w.Body)
			}
			if tc.status != http.StatusOK {
				if w.Body.Len() != 0 {
					t.Fatal("failed exchange exposed response data")
				}
				return
			}
			var result struct {
				Token     string  `json:"token"`
				CenterURL *string `json:"center_url"`
			}
			if json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Token != "session" {
				t.Fatal("missing session")
			}
			if tc.origin == "" && result.CenterURL != nil || tc.origin != "" && (result.CenterURL == nil || *result.CenterURL != tc.origin) {
				t.Fatalf("unexpected center_url in %s", w.Body)
			}
		})
	}
}

func TestRouterCORSPreflight(t *testing.T) {
	router := newTestActor(t).newRouter()
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodOptions, "/api/projects", nil))
	if recorder.Code != http.StatusNoContent {
		t.Fatalf("preflight status = %d, want %d", recorder.Code, http.StatusNoContent)
	}
	if got := recorder.Header().Get("Access-Control-Allow-Methods"); got == "" {
		t.Fatal("preflight response has no Access-Control-Allow-Methods header")
	}
}

func TestCenterUserProjectScopeAndPermissions(t *testing.T) {
	a := newTestActor(t)
	router := a.newRouter()
	ctx := context.Background()
	allowedProject, err := a.app.CreateProject(ctx, model.Project{Name: "allowed"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = a.app.CreateProject(ctx, model.Project{Name: "private"})
	if err != nil {
		t.Fatal(err)
	}

	userToken := "viewer-" + allowedProject.ID
	projectsRequest := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	projectsRequest.Header.Set("Authorization", "Bearer "+userToken)
	projectsResponse := httptest.NewRecorder()
	router.ServeHTTP(projectsResponse, projectsRequest)
	if projectsResponse.Code != http.StatusOK {
		t.Fatalf("projects status = %d, want %d; body=%s", projectsResponse.Code, http.StatusOK, projectsResponse.Body.String())
	}
	var projectsResult struct {
		Data []model.Project `json:"data"`
	}
	if err := json.Unmarshal(projectsResponse.Body.Bytes(), &projectsResult); err != nil {
		t.Fatal(err)
	}
	if len(projectsResult.Data) != 1 || projectsResult.Data[0].ID != allowedProject.ID {
		t.Fatalf("visible projects = %#v, want only %q", projectsResult.Data, allowedProject.ID)
	}

	manageRequest := httptest.NewRequest(http.MethodPost, "/api/environments", bytes.NewBufferString(`{"project_id":"`+allowedProject.ID+`","name":"prod"}`))
	manageRequest.Header.Set("Content-Type", "application/json")
	manageRequest.Header.Set("Authorization", "Bearer "+userToken)
	manageResponse := httptest.NewRecorder()
	router.ServeHTTP(manageResponse, manageRequest)
	if manageResponse.Code != http.StatusForbidden {
		t.Fatalf("ungranted service management status = %d, want %d", manageResponse.Code, http.StatusForbidden)
	}

	projectsRequest.Header.Set("Authorization", "Bearer revoked")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, projectsRequest)
	if w.Code != 401 {
		t.Fatal(w.Code)
	}
}
