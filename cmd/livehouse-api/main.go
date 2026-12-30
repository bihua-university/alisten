package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/bihua-university/alisten/cmd/livehouse-api/internal/config"
	"github.com/bihua-university/alisten/cmd/livehouse-api/internal/rpc/musichub"
	"github.com/bihua-university/alisten/cmd/livehouse-api/internal/service"
	"github.com/bihua-university/alisten/internal/auth"
	"github.com/bihua-university/alisten/internal/logx"
	"github.com/bihua-university/alisten/internal/nacos"
	livehouseRPC "github.com/bihua-university/alisten/internal/rpc/livehouse"
)

// port is fixed so the deployment manifest, the Nacos registration and the
// gateway discovery always agree.
const port = "8081"

// userResolver discovers livehouse-user and keeps the last known address so a
// transient Nacos outage does not break token verification.
type userResolver struct {
	mu      sync.Mutex
	address string
}

func (r *userResolver) Resolve() (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	address, err := nacos.Discover(ctx, "livehouse-user")
	if err != nil {
		if r.address != "" {
			logx.Warnf("discover livehouse-user: %v; keeping %s", err, r.address)
			return r.address, nil
		}
		return "", err
	}
	r.address = "http://" + address
	return r.address, nil
}

func discoverMusichub(ctx context.Context, discover musichub.DiscoverFunc) (string, error) {
	for {
		address, err := discover(ctx)
		if err == nil {
			return address, nil
		}
		timer := time.NewTimer(500 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return "", ctx.Err()
		case <-timer.C:
		}
	}
}

func main() {
	if err := nacos.Init("livehouse-api"); err != nil {
		logx.Fatal("initialize Nacos:", err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	settings := config.Load(ctx)
	logx.SetDebug(settings.API.Debug)
	if settings.API.DatabaseURL == "" {
		logx.Fatal("livehouse config: api.databaseUrl is required")
	}
	if settings.API.WorkerURL == "" {
		logx.Fatal("livehouse config: api.workerUrl is required")
	}
	if settings.API.PublicBaseURL == "" {
		logx.Warn("livehouse config: api.publicBaseUrl is empty; invitation links will be relative")
	}

	discoverMusic := func(ctx context.Context) (string, error) {
		if namespace := strings.TrimSpace(settings.API.MusichubNamespace); namespace != "" {
			return nacos.DiscoverInNamespace(ctx, "musichub", namespace)
		}
		return nacos.Discover(ctx, "musichub")
	}
	discoveryCtx, cancelDiscovery := context.WithTimeout(ctx, 30*time.Second)
	address, err := discoverMusichub(discoveryCtx, discoverMusic)
	cancelDiscovery()
	if err != nil {
		logx.Fatal("discover musichub:", err)
	}
	musicClient := musichub.NewDiscoveryClient(address, discoverMusic, 0)
	defer musicClient.Close()

	token := internalToken()
	livehouse := livehouseRPC.New(settings.API.WorkerURL, token, &http.Client{Timeout: 3*time.Minute + 5*time.Second})
	worker := service.NewWorkerClient(settings.API.WorkerURL, token)
	store, err := service.OpenStore(ctx, settings.API.DatabaseURL)
	if err != nil {
		logx.Fatal("open house database:", err)
	}
	defer store.Close()
	users := &userResolver{}
	authenticator := auth.NewDiscoveringUserAuthenticator(users.Resolve, settings.Auth.Issuer, settings.Auth.Audience, settings.Auth.AccessTTL(), &http.Client{Timeout: 5 * time.Second})
	directory := service.NewUserDirectory(users.Resolve, token, &http.Client{Timeout: 3 * time.Second})
	houseHandler := service.NewHouseHandler(store, authenticator, worker, directory, service.Options{
		InternalToken: token,
		PublicBaseURL: settings.API.PublicBaseURL,
		CORSOrigins:   settings.CORSOrigins,
	})
	musicHandler := service.NewHandler(musicClient, livehouse, authenticator, store, settings.API.Debug, settings.CORSOrigins)
	handler := http.NewServeMux()
	handler.Handle("/api/house/", houseHandler)
	handler.Handle("/internal/rooms/", houseHandler)
	handler.Handle("/readyz", houseHandler)
	handler.Handle("/", musicHandler)

	listener, err := net.Listen("tcp", ":"+port)
	if err != nil {
		logx.Fatal("listen livehouse-api:", err)
	}
	if err := nacos.Register(ctx, "", listener.Addr().String()); err != nil {
		logx.Fatal("register livehouse-api:", err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := nacos.Deregister(ctx, "", listener.Addr().String()); err != nil {
			logx.Error("deregister livehouse-api:", err)
		}
	}()

	server := &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	serveErrors := make(chan error, 1)
	go func() { serveErrors <- server.Serve(listener) }()
	logx.Info("livehouse-api HTTP ", listener.Addr())
	seedConfigRooms(ctx, store, worker, settings.API.Rooms)
	select {
	case <-ctx.Done():
	case err := <-serveErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logx.Error("livehouse-api serve:", err)
		}
		stop()
	}
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelShutdown()
	if err := server.Shutdown(shutdownCtx); err != nil {
		logx.Error("livehouse-api shutdown:", err)
	}
}

// seedConfigRooms runs after the listener starts: the worker fetches the room
// policy from this service while handling room.ensure.
func seedConfigRooms(ctx context.Context, store *service.Store, worker *service.WorkerClient, rooms []config.Room) {
	for _, configured := range rooms {
		room := service.Room{ID: configured.ID, Name: configured.Name, Description: configured.Desc, Visibility: service.Public, Owner: "system:config", Ultimate: true}
		if err := store.EnsureConfigRoom(ctx, room); err != nil {
			logx.Fatalf("seed config room %s: %v", configured.ID, err)
		}
		if err := worker.EnsureRoom(ctx, room); err != nil {
			logx.Errorf("ensure config room %s runtime: %v", configured.ID, err)
		}
	}
}

// internalToken is the secret shared with livehouse-worker and livehouse-user,
// so it stays in the environment; every other setting lives in livehouse.json.
func internalToken() string {
	token := strings.TrimSpace(os.Getenv("INTERNAL_API_TOKEN"))
	if token == "" {
		logx.Fatal("INTERNAL_API_TOKEN is required")
	}
	return token
}
