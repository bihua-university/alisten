package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/bihua-university/alisten/cmd/livehouse-user/internal/config"
	"github.com/bihua-university/alisten/cmd/livehouse-user/internal/user"
	"github.com/bihua-university/alisten/internal/logx"
	"github.com/bihua-university/alisten/internal/nacos"
)

// port is fixed so the deployment manifest, the Nacos registration and the
// gateway discovery always agree.
const port = "8083"

func main() {
	if err := nacos.Init("livehouse-user"); err != nil {
		logx.Fatal("initialize Nacos:", err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	settings := config.Load(ctx)
	if settings.User.Database == "" {
		logx.Fatal("livehouse config: user.database is required")
	}
	keyring, err := user.LoadKeyring(keyringFile(), settings.User.ActiveKid)
	if err != nil {
		logx.Fatal("load auth keyring:", err)
	}
	store, err := user.OpenStore(ctx, settings.User.Database)
	if err != nil {
		logx.Fatal("open user database:", err)
	}
	defer store.Close()
	auth := user.NewAuth(store, keyring, settings.Auth.Issuer, settings.Auth.Audience, settings.Auth.AccessTTL())
	handler := user.NewHandler(store, auth, user.Options{
		CookieName:    settings.User.RefreshCookieName,
		CORSOrigins:   settings.CORSOrigins,
		InternalToken: internalToken(),
	})
	listener, err := net.Listen("tcp", ":"+port)
	if err != nil {
		logx.Fatal("listen livehouse-user:", err)
	}
	if err := nacos.Register(ctx, "", listener.Addr().String()); err != nil {
		logx.Fatal("register livehouse-user:", err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := nacos.Deregister(ctx, "", listener.Addr().String()); err != nil {
			logx.Error("deregister livehouse-user:", err)
		}
	}()
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	serveErrors := make(chan error, 1)
	go func() { serveErrors <- server.Serve(listener) }()
	logx.Info("livehouse-user HTTP ", listener.Addr())
	select {
	case <-ctx.Done():
	case err := <-serveErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logx.Error("livehouse-user serve:", err)
		}
		stop()
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		logx.Error("livehouse-user shutdown:", err)
	}
}

// keyringFile is the only deployment specific path that stays in the
// environment: the Ed25519 private keys are a mounted secret, not configuration.
func keyringFile() string {
	path := strings.TrimSpace(os.Getenv("AUTH_KEYRING_FILE"))
	if path == "" {
		logx.Fatal("AUTH_KEYRING_FILE is required")
	}
	return path
}

// internalToken authenticates livehouse-api's member profile lookups.
func internalToken() string {
	token := strings.TrimSpace(os.Getenv("INTERNAL_API_TOKEN"))
	if token == "" {
		logx.Fatal("INTERNAL_API_TOKEN is required")
	}
	return token
}
