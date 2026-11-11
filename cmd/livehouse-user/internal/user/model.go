package user

import (
	"errors"
	"time"

	"github.com/bihua-university/alisten/internal/auth"
)

var (
	ErrNotFound     = errors.New("not found")
	ErrUnauthorized = auth.ErrUnauthorized
	ErrForbidden    = errors.New("forbidden")
	ErrConflict     = errors.New("conflict")
	ErrInvalid      = errors.New("invalid argument")
)

type Subject string
type Claims = auth.Claims

type User struct {
	ID        string `json:"id"`
	Subject   string `json:"subject"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	Avatar    string `json:"avatar"`
	CreatedAt int64  `json:"createdAt"`
}

func nowMillis() int64 { return time.Now().UnixMilli() }
