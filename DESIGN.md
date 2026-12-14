# Ops 运维平台（Go + Vue3）

## 当前落地架构

- `server/main.go` 使用 `tree.Spawn` 启动管理、主机和服务实例三个 Actor。
- `server/admin/external.go` 的 `admin.NewAdminService` 创建 HTTP 服务。Gin 路由通过项目中心认证会话，按项目范围和操作权限授权。
- `server/host/internal/actor.go` 处理主机配置和连通性测试，`docker.go` 管理 Docker TCP 2376 + TLS 连接。
- 持久化：管理员由项目中心管理，业务数据使用 MongoDB `ops_platform` 数据库。
- 前端：Vue3 + TypeScript + Vite + Pinia + Vue Router + Element Plus，独立由 nginx 部署。

## 运行后端

```powershell
$env:CENTER_URL = "http://127.0.0.1:7000"
cd server
go run .
```

管理员在项目中心编辑跳转入口，填写可信的 OPS 前端网址，勾选「使用 OPS 单点登录」并保存。旧的普通外链需勾选一次。成员从项目中心打开 OPS 后，前端用一次性票据换取会话，并在当前标签页保留签票页面的来源作为返回地址。

OPS 使用 `POST /api/sso/exchange` 兑换票据。受保护的请求通过 `CENTER_URL` 向签发票据的 platform-server 实例核验会话及权限。定时开服使用两端相同的 `CENTER_OPS_SERVICE_KEY`（至少 32 字节）重新查询执行人权限。

## 当前目录约定

```text
server/
├── main.go
├── conf/                    运行配置
├── admin/internal/
│   ├── admin.go             HTTP Actor
│   ├── center.go            项目中心客户端
│   ├── handler_auth.go      换票、会话验证与权限检查
│   └── permissions.go       项目及资源访问范围
├── host/                    主机管理
├── instance/                服务实例
└── model/                   共享数据类型
```

HTTP Actor 通过 `tree.Request(...).AwaitTimeout(...)` 请求 Host Actor，避免把主机业务逻辑写入 Gin Handler。部署、拉镜像等长耗时操作后续应独立为 Operation/Deploy Actor。

## 主机 API

```text
GET    /api/hosts
POST   /api/hosts
DELETE /api/hosts/:id
POST   /api/hosts/:id/test
```

所有主机统一使用 Docker Engine TCP 2376 + TLS。证书路径指向运行 Go 后端的服务器文件，不能指向浏览器客户端路径。

配置示例：

```json
{
  "name": "game-1",
  "docker_host": "tcp://192.168.1.100:2376",
  "tls_ca": "/etc/ops/tls/ca.pem",
  "tls_cert": "/etc/ops/tls/client-cert.pem",
  "tls_key": "/etc/ops/tls/client-key.pem",
  "note": "游戏服 Docker 主机"
}
```

DockerManager 只使用：

```go
client.NewClientWithOpts(
    client.WithHost(host.DockerHost),
    client.WithTLSClientConfig(host.TLSCA, host.TLSCert, host.TLSKey),
    client.WithAPIVersionNegotiation(),
)
```

不再支持 SSH、SSH 私钥、SSH 密码、本地 Unix Socket 或 Docker 2375 非 TLS 连接。

## 服务类型管理

服务类型由 `server/admin/internal/servicetype` 管理，支持结构化参数。

```json
{
  "host_id": "<host-id>",
  "name": "game",
  "image": "gogs-game:v1",
  "params": [
    {"flag": "--server-id", "value": "{{id}}"},
    {"flag": "--etcd", "value": "{{etcd}}"}
  ]
}
```

API：

```text
GET    /api/service-types
POST   /api/service-types
PUT    /api/service-types/:id
DELETE /api/service-types/:id
```

前端页面 `frontend/src/views/ServiceTypes.vue` 按项目中心分配的服务类型权限提供新建、编辑和删除操作。
