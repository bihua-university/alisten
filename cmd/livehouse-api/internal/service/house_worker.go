package service

import (
	"context"
	"net/http"
	"time"

	"github.com/bihua-university/alisten/internal/rpc/livehouse"
)

type WorkerClient struct {
	client *livehouse.Client
}

func NewWorkerClient(url, token string) *WorkerClient {
	return &WorkerClient{client: livehouse.New(url, token, &http.Client{Timeout: 2 * time.Second})}
}

func (w *WorkerClient) InvalidatePolicy(ctx context.Context, roomID string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 500*time.Millisecond)
	defer cancel()
	_ = w.client.Call(ctx, "room.policy.invalidate", roomID, "", struct{}{}, nil)
}

func (w *WorkerClient) DeleteRoom(ctx context.Context, roomID string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 500*time.Millisecond)
	defer cancel()
	_ = w.client.Call(ctx, "room.delete", roomID, "", struct{}{}, nil)
}

func (w *WorkerClient) ListRooms(ctx context.Context) ([]RoomListItem, error) {
	ctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	var rooms []RoomListItem
	err := w.client.Call(ctx, "room.list", "", "", struct{}{}, &rooms)
	return rooms, err
}

func (w *WorkerClient) EnsureRoom(ctx context.Context, room Room) error {
	return w.client.Call(ctx, "room.ensure", room.ID, "", map[string]any{"id": room.ID, "name": room.Name, "desc": room.Description, "ultimate": true}, nil)
}
