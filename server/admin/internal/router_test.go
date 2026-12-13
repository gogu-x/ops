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

	for _, path := range []string{"/api/auth/login", "/api/users"} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("POST", path, nil))
		if w.Code != 404 {
			t.Fatal(path, w.Code)
		}
	}
	pingRequest := httptest.NewRequest(http.MethodGet, "/api/admin/ping", nil)
	pingRequest.Header.Set("Authorization", "Bearer admin")
	ping := httptest.NewRecorder()
	router.ServeHTTP(ping, pingRequest)
	if ping.Code != http.StatusOK {
		t.Fatalf("admin ping status = %d, want %d; body=%s", ping.Code, http.StatusOK, ping.Body.String())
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

func TestManagedUserProjectScopeAndPermissions(t *testing.T) {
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
