package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// UserProfile is the account subset livehouse-api shows on room members.
type UserProfile struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
}

// ProfileLookup resolves account IDs to profiles. The HTTP handler only needs
// this narrow interface, which keeps tests free of a live user service.
type ProfileLookup interface {
	Lookup(ctx context.Context, ids []string) (map[string]UserProfile, error)
}

// UserDirectory calls livehouse-user's internal profile lookup. The service
// address is resolved on every call so a restarted instance is picked up.
type UserDirectory struct {
	resolve func() (string, error)
	token   string
	http    *http.Client
}

func NewUserDirectory(resolve func() (string, error), token string, client *http.Client) *UserDirectory {
	if client == nil {
		client = &http.Client{Timeout: 3 * time.Second}
	}
	return &UserDirectory{resolve: resolve, token: token, http: client}
}

func (d *UserDirectory) Lookup(ctx context.Context, ids []string) (map[string]UserProfile, error) {
	profiles := make(map[string]UserProfile, len(ids))
	if len(ids) == 0 {
		return profiles, nil
	}
	if len(ids) > 200 {
		ids = ids[:200]
	}
	baseURL, err := d.resolve()
	if err != nil {
		return nil, err
	}
	payload, err := json.Marshal(map[string]any{"ids": ids})
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(baseURL, "/")+"/internal/users/lookup", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+d.token)
	response, err := d.http.Do(request)
	if err != nil {
		return nil, fmt.Errorf("user service lookup: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("user service lookup: HTTP %d", response.StatusCode)
	}
	var reply struct {
		Users []UserProfile `json:"users"`
	}
	if err := json.NewDecoder(response.Body).Decode(&reply); err != nil {
		return nil, fmt.Errorf("decode user service lookup: %w", err)
	}
	for _, profile := range reply.Users {
		profiles[profile.ID] = profile
	}
	return profiles, nil
}
