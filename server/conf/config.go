package conf

import (
	"strings"

	"github.com/urfave/cli/v3"
)

var (
	// host（容器内需设为容器名或IP）
	Addr = "10001"

	// MongoURL MongoDB 连接地址
	MongoURL = "mongodb://127.0.0.1:27017"

	// MongoUsername MongoDB 认证用户名
	MongoUsername = ""

	// MongoPassword MongoDB 认证密码
	MongoPassword = ""

	// NatsURL NATS 连接地址
	NatsURL = "nats://127.0.0.1:4222"
)

// ConnectionFlags returns flags shared by all service entrypoints. Values passed
// explicitly on the command line override values from --config.
func ConnectionFlags() []cli.Flag {
	return []cli.Flag{
		&cli.StringFlag{Name: "addr", Usage: "addr"},
		&cli.StringFlag{Name: "etcd", Usage: "etcd, comma-separated"},
		&cli.StringFlag{Name: "grpc-host", Usage: "game gRPC host"},
		&cli.StringFlag{Name: "mongo-url", Usage: "MongoDB connection URI"},
		&cli.StringFlag{Name: "mongo-username", Usage: "MongoDB authentication username"},
		&cli.StringFlag{Name: "mongo-password", Usage: "MongoDB authentication password"},
		&cli.StringFlag{Name: "nats-url", Usage: "NATS connection URI"},
	}
}

// LoadAndApply loads --config first, then applies only explicitly supplied
// command-line connection settings, giving the command line precedence.
func LoadAndApply(c *cli.Command) error {

	if c.IsSet("addr") {
		Addr = c.String("addr")
	}
	if c.IsSet("mongo-url") {
		MongoURL = c.String("mongo-url")
	}
	if c.IsSet("mongo-username") {
		MongoUsername = c.String("mongo-username")
	}
	if c.IsSet("mongo-password") {
		MongoPassword = c.String("mongo-password")
	}
	if c.IsSet("nats-url") {
		NatsURL = c.String("nats-url")
	}
	return nil
}

func splitEndpoints(value string) []string {
	endpoints := strings.Split(value, ",")
	for i := range endpoints {
		endpoints[i] = strings.TrimSpace(endpoints[i])
	}
	return endpoints
}
