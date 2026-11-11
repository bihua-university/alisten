package acl

import "errors"

var ErrForbidden = errors.New("forbidden")

type Role string

const (
	Guest  Role = "guest"
	Member Role = "member"
	Admin  Role = "admin"
	Owner  Role = "owner"
)

func (r Role) Valid() bool { return r == Member || r == Admin || r == Owner }

type Visibility string

const (
	Public  Visibility = "public"
	Private Visibility = "private"
)

type Subject string

type Action string

const (
	Update           Action = "update"
	ChangeVisibility Action = "change_visibility"
	Delete           Action = "delete"
	RemoveMember     Action = "remove_member"
	SetRole          Action = "set_role"
	Transfer         Action = "transfer"
	ReadRoomCode     Action = "read_room_code"
)

func ResolveRole(visibility Visibility, authenticated bool, stored Role) Role {
	if stored != "" {
		return stored
	}
	if visibility == Public && authenticated {
		return Member
	}
	return Guest
}

func CanView(visibility Visibility, authenticated bool, stored Role) bool {
	if visibility == Public {
		return true
	}
	return authenticated && stored.Valid()
}

func Permit(role Role, action Action) bool {
	switch action {
	case Update, RemoveMember, ReadRoomCode:
		return role == Owner || role == Admin
	case ChangeVisibility, Delete, SetRole, Transfer:
		return role == Owner
	default:
		return false
	}
}

func PermitMember(actor, target Role, action Action) bool {
	if !Permit(actor, action) || target == Owner {
		return false
	}
	if action == RemoveMember {
		return target != "" && (actor == Owner || target == Member)
	}
	if action == SetRole {
		return true
	}
	return false
}

func PermitOwner(actor, owner Subject, immutable bool, action Action) bool {
	return actor == owner && !immutable && Permit(Owner, action)
}
