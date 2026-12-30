package service

import (
	"errors"
	"time"

	"github.com/bihua-university/alisten/internal/acl"
	"github.com/bihua-university/alisten/internal/auth"
)

var (
	ErrNotFound         = errors.New("not found")
	ErrUnauthorized     = auth.ErrUnauthorized
	ErrForbidden        = acl.ErrForbidden
	ErrConflict         = errors.New("conflict")
	ErrInvalid          = errors.New("invalid argument")
	ErrPasswordRequired = errors.New("room password required")
	ErrPasswordWrong    = errors.New("room password wrong")
)

type Room struct {
	ID           string         `json:"id"`
	Name         string         `json:"name"`
	Description  string         `json:"desc"`
	Visibility   acl.Visibility `json:"visibility"`
	Owner        string         `json:"ownerSubject"`
	Status       string         `json:"status"`
	AllowGuests  bool           `json:"allowGuests"`
	InvitePolicy string         `json:"invitePolicy"`
	MaxMembers   int            `json:"maxMembers"`
	Ultimate     bool           `json:"ultimate"`
	ACLVersion   int64          `json:"aclVersion"`
	CreatedAt    int64          `json:"createTime"`
	UpdatedAt    int64          `json:"updatedAt"`
	PasswordHash string         `json:"-"`
	HasPassword  bool           `json:"hasPassword"`
}

type RoomListItem struct {
	ID          string         `json:"id"`
	Name        string         `json:"name"`
	Description string         `json:"desc"`
	Visibility  acl.Visibility `json:"visibility"`
	Population  int            `json:"population"`
	CreateTime  int64          `json:"createTime"`
	Ultimate    bool           `json:"ultimate"`
	Role        Role           `json:"role"`
	CanEnter    bool           `json:"canEnter"`
	HasPassword bool           `json:"hasPassword"`
}

type Member struct {
	Subject   string   `json:"subject"`
	Role      acl.Role `json:"role"`
	Status    string   `json:"status"`
	InvitedBy string   `json:"invitedBy,omitempty"`
	JoinedAt  int64    `json:"joinedAt"`
	UpdatedAt int64    `json:"updatedAt"`
	Name      string   `json:"name,omitempty"`
	Avatar    string   `json:"avatar,omitempty"`
}

type PolicyMember struct {
	Subject string   `json:"subject"`
	Role    acl.Role `json:"role"`
}

type RoomPolicy struct {
	RoomID       string         `json:"roomId"`
	Status       string         `json:"status"`
	Name         string         `json:"name"`
	Description  string         `json:"description"`
	Visibility   acl.Visibility `json:"visibility"`
	AllowGuests  bool           `json:"allowGuests"`
	PasswordHash string         `json:"passwordHash"`
	MaxMembers   int            `json:"maxMembers"`
	Ultimate     bool           `json:"ultimate"`
	Owner        string         `json:"owner"`
	Admins       []string       `json:"admins"`
	Members      []PolicyMember `json:"members"`
	ACLVersion   int64          `json:"aclVersion"`
	UpdatedAt    int64          `json:"updatedAt"`
}

type RoomCode struct {
	RoomID    string `json:"roomId"`
	Code      string `json:"code"`
	ExpiresAt int64  `json:"expiresAt"`
}

type RoomCodePreview struct {
	HouseID    string         `json:"houseId"`
	Name       string         `json:"name"`
	Desc       string         `json:"desc"`
	Visibility acl.Visibility `json:"visibility"`
	ExpiresAt  int64          `json:"expiresAt"`
}

type CreateRoomInput struct {
	Name        string
	Description string
	Visibility  acl.Visibility
	Password    string
	OwnerName   string
}

type RoomPatch struct {
	Name        *string
	Description *string
	Visibility  *acl.Visibility
	Password    *string
}

func nowMillis() int64 { return time.Now().UnixMilli() }
