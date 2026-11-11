package service

import (
	"github.com/bihua-university/alisten/internal/acl"
	"github.com/bihua-university/alisten/internal/auth"
)

// Identity and access-control vocabulary is shared with the gateway and the
// livehouse worker. It is defined in internal/acl and internal/auth; the
// aliases below keep the service package API stable for handlers and tests.
//
// acl.Member is exposed as RoleMember because Member is the room-membership
// model type in house_model.go.
type (
	Role       = acl.Role
	Visibility = acl.Visibility
	Subject    = acl.Subject
)

type (
	Claims             = auth.Claims
	TokenAuthenticator = auth.TokenAuthenticator
)

const (
	RoleGuest  = acl.Guest
	RoleMember = acl.Member
	RoleAdmin  = acl.Admin
	RoleOwner  = acl.Owner

	Public  = acl.Public
	Private = acl.Private
)
