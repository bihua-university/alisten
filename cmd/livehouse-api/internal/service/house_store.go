package service

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/bihua-university/alisten/internal/acl"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct {
	pool *pgxpool.Pool
}

var schema = []string{
	`CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL CHECK(visibility IN ('public','private')),
  owner_subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','deleted')),
  allow_guests BOOLEAN NOT NULL DEFAULT TRUE,
  invite_policy TEXT NOT NULL DEFAULT 'owner_admin' CHECK(invite_policy IN ('owner_admin','members','disabled')),
  max_members INTEGER NOT NULL DEFAULT 100 CHECK(max_members > 0),
  ultimate BOOLEAN NOT NULL DEFAULT FALSE,
  acl_version BIGINT NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
)`,
	`CREATE INDEX IF NOT EXISTS rooms_visibility_status ON rooms(visibility,status)`,
	`CREATE INDEX IF NOT EXISTS rooms_owner ON rooms(owner_subject)`,
	`CREATE INDEX IF NOT EXISTS rooms_created ON rooms(created_at)`,
	`CREATE TABLE IF NOT EXISTS room_members (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  subject TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','admin','member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','removed')),
  invited_by TEXT,
  joined_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY(room_id,subject)
)`,
	`CREATE INDEX IF NOT EXISTS room_members_subject ON room_members(subject,status)`,
	`CREATE INDEX IF NOT EXISTS room_members_room_role ON room_members(room_id,role)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS room_one_owner ON room_members(room_id) WHERE role='owner' AND status='active'`,
	`CREATE TABLE IF NOT EXISTS room_code_secrets (
  room_id TEXT PRIMARY KEY REFERENCES rooms(id),
  secret BYTEA NOT NULL UNIQUE
)`,
	`CREATE TABLE IF NOT EXISTS room_daily_codes (
  day BIGINT NOT NULL,
  code TEXT NOT NULL,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  expires_at BIGINT NOT NULL,
  PRIMARY KEY(day,code),
  UNIQUE(day,room_id)
)`,
	`CREATE INDEX IF NOT EXISTS room_daily_codes_expiry ON room_daily_codes(expires_at)`,
	`CREATE TABLE IF NOT EXISTS room_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at BIGINT NOT NULL,
  actor TEXT NOT NULL,
  room_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  result TEXT NOT NULL,
  request_id TEXT
)`,
	`CREATE INDEX IF NOT EXISTS room_audit_room_at ON room_audit(room_id,at)`,
	`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT ''`,
	`ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_allow_guests_check`,
	`ALTER TABLE rooms ALTER COLUMN allow_guests SET DEFAULT TRUE`,
	`CREATE TABLE IF NOT EXISTS guest_profiles (
  subject TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  updated_at BIGINT NOT NULL
)`,
}

func hashRoomPassword(roomID, password string) string {
	sum := sha256.Sum256([]byte(roomID + ":" + password))
	return hex.EncodeToString(sum[:])
}

func validSubjectPrefix(subject Subject) bool {
	value := string(subject)
	if rest, ok := strings.CutPrefix(value, "account:"); ok {
		return rest != ""
	}
	if rest, ok := strings.CutPrefix(value, "guest:"); ok {
		return rest != ""
	}
	return false
}

func validGuestID(id string) bool {
	if len(id) < 8 || len(id) > 64 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func OpenStore(ctx context.Context, databaseURL string) (*Store, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, fmt.Errorf("open house database: %w", err)
	}
	if err := migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, err
	}
	return &Store{pool: pool}, nil
}

func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("migrate house database: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, statement := range schema {
		if _, err := tx.Exec(ctx, statement); err != nil {
			return fmt.Errorf("migrate house database: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("migrate house database: %w", err)
	}
	return nil
}

func (s *Store) Close()                         { s.pool.Close() }
func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

func newID() (string, error) {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(value[:]), nil
}

func dailyRoomCode(secret []byte, day int64, adjustment uint64) string {
	mac := hmac.New(sha256.New, secret)
	var message [16]byte
	binary.BigEndian.PutUint64(message[:8], uint64(day))
	binary.BigEndian.PutUint64(message[8:], adjustment)
	_, _ = mac.Write(message[:])
	encoded := new(big.Int).SetBytes(mac.Sum(nil)).Text(36)
	if len(encoded) > 6 {
		encoded = encoded[len(encoded)-6:]
	}
	if len(encoded) < 6 {
		encoded = strings.Repeat("0", 6-len(encoded)) + encoded
	}
	return strings.ToUpper(encoded)
}

type dbQuery interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

func scanRoom(row pgx.Row) (Room, error) {
	var room Room
	var visibility, status, invitePolicy string
	var maxMembers int64
	err := row.Scan(&room.ID, &room.Name, &room.Description, &visibility, &room.Owner, &status, &room.AllowGuests, &invitePolicy, &maxMembers, &room.Ultimate, &room.ACLVersion, &room.CreatedAt, &room.UpdatedAt, &room.PasswordHash)
	room.Visibility = acl.Visibility(visibility)
	room.Status = status
	room.InvitePolicy = invitePolicy
	room.MaxMembers = int(maxMembers)
	room.HasPassword = room.PasswordHash != ""
	return room, err
}

const roomColumns = "id,name,description,visibility,owner_subject,status,allow_guests,invite_policy,max_members,ultimate,acl_version,created_at,updated_at,password_hash"

func getRoom(ctx context.Context, q dbQuery, id string, includeDeleted bool) (Room, error) {
	query := "SELECT " + roomColumns + " FROM rooms WHERE id=$1"
	if !includeDeleted {
		query += " AND status='active'"
	}
	room, err := scanRoom(q.QueryRow(ctx, query, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Room{}, ErrNotFound
	}
	return room, err
}

func (s *Store) GetRoom(ctx context.Context, id string) (Room, error) {
	return getRoom(ctx, s.pool, id, false)
}

func getRole(ctx context.Context, q dbQuery, roomID string, subject Subject) (Role, error) {
	var role string
	err := q.QueryRow(ctx, "SELECT role FROM room_members WHERE room_id=$1 AND subject=$2 AND status='active'", roomID, string(subject)).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return Role(role), err
}

func (s *Store) Role(ctx context.Context, roomID string, subject Subject) (Role, error) {
	return getRole(ctx, s.pool, roomID, subject)
}

func audit(ctx context.Context, q dbQuery, actor Subject, roomID, action, target string) error {
	_, err := q.Exec(ctx, "INSERT INTO room_audit(at,actor,room_id,action,target,result) VALUES($1,$2,$3,$4,$5,'ok')", nowMillis(), string(actor), roomID, action, target)
	return err
}

func bumpACL(ctx context.Context, q dbQuery, roomID string, now int64) error {
	_, err := q.Exec(ctx, "UPDATE rooms SET acl_version=acl_version+1,updated_at=$1 WHERE id=$2", now, roomID)
	return err
}

func (s *Store) CreateRoom(ctx context.Context, owner Subject, input CreateRoomInput) (Room, error) {
	if !validSubjectPrefix(owner) {
		return Room{}, ErrInvalid
	}
	if input.Visibility == "" {
		input.Visibility = Public
	}
	if input.Visibility != Public && input.Visibility != Private {
		return Room{}, ErrInvalid
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Description = strings.TrimSpace(input.Description)
	ownerName := strings.TrimSpace(input.OwnerName)
	if input.Name == "" || len([]rune(input.Name)) > 80 || len([]rune(input.Description)) > 500 || len([]rune(input.Password)) > 64 || len([]rune(ownerName)) > 80 {
		return Room{}, ErrInvalid
	}
	id, err := newID()
	if err != nil {
		return Room{}, err
	}
	passwordHash := ""
	if input.Password != "" {
		passwordHash = hashRoomPassword(id, input.Password)
	}
	now := nowMillis()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Room{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var count int64
	if err := tx.QueryRow(ctx, "SELECT COUNT(*) FROM rooms WHERE owner_subject=$1 AND status='active'", string(owner)).Scan(&count); err != nil {
		return Room{}, err
	}
	if count >= 20 {
		return Room{}, ErrConflict
	}
	_, err = tx.Exec(ctx, `INSERT INTO rooms(id,name,description,visibility,owner_subject,allow_guests,created_at,updated_at,password_hash) VALUES($1,$2,$3,$4,$5,TRUE,$6,$7,$8)`, id, input.Name, input.Description, string(input.Visibility), string(owner), now, now, passwordHash)
	if err != nil {
		return Room{}, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO room_members(room_id,subject,role,joined_at,updated_at) VALUES($1,$2,'owner',$3,$4)`, id, string(owner), now, now); err != nil {
		return Room{}, err
	}
	if strings.HasPrefix(string(owner), "guest:") && ownerName != "" {
		if _, err := tx.Exec(ctx, `INSERT INTO guest_profiles(subject,name,avatar,updated_at) VALUES($1,$2,'',$3)
ON CONFLICT(subject) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at`, string(owner), ownerName, now); err != nil {
			return Room{}, err
		}
	}
	if err = audit(ctx, tx, owner, id, "room.create", ""); err != nil {
		return Room{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return Room{}, err
	}
	return s.GetRoom(ctx, id)
}

func (s *Store) SearchVisible(ctx context.Context, viewer *Subject, keyword string, limit, offset int) ([]RoomListItem, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	if offset < 0 {
		offset = 0
	}
	subject := ""
	if viewer != nil {
		subject = string(*viewer)
	}
	keyword = strings.TrimSpace(keyword)
	like := "%" + keyword + "%"
	where := `FROM rooms r LEFT JOIN room_members m ON m.room_id=r.id AND m.subject=$1 AND m.status='active'
WHERE r.status='active' AND (r.visibility='public' OR m.subject IS NOT NULL) AND ($2='' OR r.name ILIKE $3 OR r.description ILIKE $3)`
	args := []any{subject, keyword, like}
	var total int64
	if err := s.pool.QueryRow(ctx, "SELECT COUNT(*) "+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.pool.Query(ctx, `SELECT r.id,r.name,r.description,r.visibility,r.created_at,r.ultimate,COALESCE(m.role,''),(r.password_hash <> '') `+where+` ORDER BY r.created_at DESC LIMIT $4 OFFSET $5`, append(args, limit, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := make([]RoomListItem, 0)
	for rows.Next() {
		var item RoomListItem
		var storedRole, visibility string
		if err := rows.Scan(&item.ID, &item.Name, &item.Description, &visibility, &item.CreateTime, &item.Ultimate, &storedRole, &item.HasPassword); err != nil {
			return nil, 0, err
		}
		item.Visibility = acl.Visibility(visibility)
		stored := Role(storedRole)
		item.Role = acl.ResolveRole(item.Visibility, viewer != nil, stored)
		item.CanEnter = true
		items = append(items, item)
	}
	return items, int(total), rows.Err()
}

func (s *Store) UpdateRoom(ctx context.Context, id string, actor Subject, patch RoomPatch) (Room, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Room{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	room, err := getRoom(ctx, tx, id, false)
	if err != nil {
		return Room{}, err
	}
	role, err := getRole(ctx, tx, id, actor)
	if err != nil {
		return Room{}, err
	}
	if patch.Visibility != nil && !acl.Permit(role, acl.ChangeVisibility) || (patch.Name != nil || patch.Description != nil || patch.Password != nil) && !acl.Permit(role, acl.Update) {
		return Room{}, ErrForbidden
	}
	if patch.Password != nil && len([]rune(*patch.Password)) > 64 {
		return Room{}, ErrInvalid
	}
	now := nowMillis()
	aclChanged := false
	if patch.Name != nil {
		name := strings.TrimSpace(*patch.Name)
		if name == "" || len([]rune(name)) > 80 {
			return Room{}, ErrInvalid
		}
		if _, err := tx.Exec(ctx, "UPDATE rooms SET name=$1,updated_at=$2 WHERE id=$3", name, now, id); err != nil {
			return Room{}, err
		}
	}
	if patch.Description != nil {
		if len([]rune(*patch.Description)) > 500 {
			return Room{}, ErrInvalid
		}
		if _, err := tx.Exec(ctx, "UPDATE rooms SET description=$1,updated_at=$2 WHERE id=$3", *patch.Description, now, id); err != nil {
			return Room{}, err
		}
	}
	if patch.Visibility != nil {
		if *patch.Visibility != Public && *patch.Visibility != Private {
			return Room{}, ErrInvalid
		}
		if room.Ultimate {
			return Room{}, ErrForbidden
		}
		if _, err := tx.Exec(ctx, "UPDATE rooms SET visibility=$1,allow_guests=TRUE,updated_at=$2 WHERE id=$3", string(*patch.Visibility), now, id); err != nil {
			return Room{}, err
		}
		aclChanged = room.Visibility != *patch.Visibility
	}
	if patch.Password != nil {
		passwordHash := ""
		if *patch.Password != "" {
			passwordHash = hashRoomPassword(id, *patch.Password)
		}
		if _, err := tx.Exec(ctx, "UPDATE rooms SET password_hash=$1,updated_at=$2 WHERE id=$3", passwordHash, now, id); err != nil {
			return Room{}, err
		}
		aclChanged = aclChanged || passwordHash != room.PasswordHash
	}
	if aclChanged {
		if err := bumpACL(ctx, tx, id, now); err != nil {
			return Room{}, err
		}
	}
	if err := audit(ctx, tx, actor, id, "room.update", ""); err != nil {
		return Room{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Room{}, err
	}
	return s.GetRoom(ctx, id)
}

func (s *Store) DeleteRoom(ctx context.Context, id string, actor Subject) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	room, err := getRoom(ctx, tx, id, false)
	if err != nil {
		return err
	}
	if !acl.PermitOwner(actor, Subject(room.Owner), room.Ultimate, acl.Delete) {
		return ErrForbidden
	}
	if _, err := tx.Exec(ctx, "UPDATE rooms SET status='deleted',acl_version=acl_version+1,updated_at=$1 WHERE id=$2", nowMillis(), id); err != nil {
		return err
	}
	if err := audit(ctx, tx, actor, id, "room.delete", ""); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ListMembers returns active membership rows. Guest display data comes from
// guest_profiles; account display data is attached by the HTTP layer.
func (s *Store) ListMembers(ctx context.Context, id string) ([]Member, error) {
	rows, err := s.pool.Query(ctx, `SELECT m.subject,m.role,m.status,COALESCE(m.invited_by,''),m.joined_at,m.updated_at,COALESCE(g.name,''),COALESCE(g.avatar,'') FROM room_members m LEFT JOIN guest_profiles g ON g.subject=m.subject WHERE m.room_id=$1 AND m.status='active' ORDER BY m.joined_at`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	members := make([]Member, 0)
	for rows.Next() {
		var member Member
		var role string
		if err := rows.Scan(&member.Subject, &role, &member.Status, &member.InvitedBy, &member.JoinedAt, &member.UpdatedAt, &member.Name, &member.Avatar); err != nil {
			return nil, err
		}
		member.Role = Role(role)
		members = append(members, member)
	}
	return members, rows.Err()
}

func (s *Store) RemoveMember(ctx context.Context, id string, actor, target Subject) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := getRoom(ctx, tx, id, false); err != nil {
		return err
	}
	actorRole, err := getRole(ctx, tx, id, actor)
	if err != nil {
		return err
	}
	targetRole, err := getRole(ctx, tx, id, target)
	if err != nil {
		return err
	}
	if targetRole == "" {
		return ErrNotFound
	}
	if !acl.PermitMember(actorRole, targetRole, acl.RemoveMember) {
		return ErrForbidden
	}
	now := nowMillis()
	if _, err := tx.Exec(ctx, "UPDATE room_members SET status='removed',updated_at=$1 WHERE room_id=$2 AND subject=$3", now, id, string(target)); err != nil {
		return err
	}
	if err := bumpACL(ctx, tx, id, now); err != nil {
		return err
	}
	if err := audit(ctx, tx, actor, id, "member.remove", string(target)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// SetMemberRole upserts a member role. The caller is responsible for verifying
// that a target account exists; account data lives in livehouse-user.
func (s *Store) SetMemberRole(ctx context.Context, id string, actor, target Subject, role Role) error {
	if role != RoleAdmin && role != RoleMember || !validSubjectPrefix(target) {
		return ErrInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := getRoom(ctx, tx, id, false); err != nil {
		return err
	}
	actorRole, err := getRole(ctx, tx, id, actor)
	if err != nil {
		return err
	}
	targetRole, err := getRole(ctx, tx, id, target)
	if err != nil {
		return err
	}
	if !acl.PermitMember(actorRole, targetRole, acl.SetRole) {
		return ErrForbidden
	}
	now := nowMillis()
	_, err = tx.Exec(ctx, `INSERT INTO room_members(room_id,subject,role,joined_at,updated_at) VALUES($1,$2,$3,$4,$5)
ON CONFLICT(room_id,subject) DO UPDATE SET role=excluded.role,status='active',updated_at=excluded.updated_at`, id, string(target), string(role), now, now)
	if err != nil {
		return err
	}
	if err := bumpACL(ctx, tx, id, now); err != nil {
		return err
	}
	if err := audit(ctx, tx, actor, id, "member.role", string(target)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) Transfer(ctx context.Context, id string, actor, target Subject) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	room, err := getRoom(ctx, tx, id, false)
	if err != nil {
		return err
	}
	if actor == target || !acl.PermitOwner(actor, Subject(room.Owner), room.Ultimate, acl.Transfer) {
		return ErrForbidden
	}
	targetRole, err := getRole(ctx, tx, id, target)
	if err != nil {
		return err
	}
	if targetRole == "" {
		return ErrNotFound
	}
	now := nowMillis()
	if _, err := tx.Exec(ctx, "UPDATE room_members SET role='member',updated_at=$1 WHERE room_id=$2 AND subject=$3", now, id, string(actor)); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "UPDATE room_members SET role='owner',updated_at=$1 WHERE room_id=$2 AND subject=$3", now, id, string(target)); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "UPDATE rooms SET owner_subject=$1,acl_version=acl_version+1,updated_at=$2 WHERE id=$3", string(target), now, id); err != nil {
		return err
	}
	if err := audit(ctx, tx, actor, id, "room.transfer", string(target)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) Leave(ctx context.Context, id string, actor Subject) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := getRoom(ctx, tx, id, false); err != nil {
		return err
	}
	role, err := getRole(ctx, tx, id, actor)
	if err != nil {
		return err
	}
	if role == RoleOwner {
		return ErrConflict
	}
	if role == "" {
		return ErrNotFound
	}
	now := nowMillis()
	if _, err := tx.Exec(ctx, "UPDATE room_members SET status='removed',updated_at=$1 WHERE room_id=$2 AND subject=$3", now, id, string(actor)); err != nil {
		return err
	}
	if err := bumpACL(ctx, tx, id, now); err != nil {
		return err
	}
	if err := audit(ctx, tx, actor, id, "member.leave", string(actor)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) GetRoomCode(ctx context.Context, id string, actor Subject) (RoomCode, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return RoomCode{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	room, err := getRoom(ctx, tx, id, false)
	if err != nil {
		return RoomCode{}, err
	}
	if room.Visibility != Private || room.InvitePolicy == "disabled" {
		return RoomCode{}, ErrInvalid
	}
	role, err := getRole(ctx, tx, id, actor)
	if err != nil {
		return RoomCode{}, err
	}
	if !acl.Permit(role, acl.ReadRoomCode) {
		return RoomCode{}, ErrForbidden
	}
	var secret []byte
	err = tx.QueryRow(ctx, `SELECT secret FROM room_code_secrets WHERE room_id=$1`, id).Scan(&secret)
	if errors.Is(err, pgx.ErrNoRows) {
		secret = make([]byte, 32)
		if _, err := rand.Read(secret); err != nil {
			return RoomCode{}, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO room_code_secrets(room_id,secret) VALUES($1,$2)`, id, secret); err != nil {
			return RoomCode{}, err
		}
	} else if err != nil {
		return RoomCode{}, err
	}
	now := nowMillis()
	day := now / 1000 / 86400
	expires := (day + 1) * 86400 * 1000
	var code string
	err = tx.QueryRow(ctx, `SELECT code FROM room_daily_codes WHERE day=$1 AND room_id=$2`, day, id).Scan(&code)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return RoomCode{}, err
	}
	created := false
	if errors.Is(err, pgx.ErrNoRows) {
		for adjustment := uint64(0); adjustment < 128; adjustment++ {
			candidate := dailyRoomCode(secret, day, adjustment)
			var exists bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM room_daily_codes WHERE day=$1 AND code=$2)`, day, candidate).Scan(&exists); err != nil {
				return RoomCode{}, err
			}
			if exists {
				continue
			}
			if _, err := tx.Exec(ctx, `INSERT INTO room_daily_codes(day,code,room_id,expires_at) VALUES($1,$2,$3,$4)`, day, candidate, id, expires); err != nil {
				return RoomCode{}, err
			}
			code = candidate
			created = true
			break
		}
	}
	if code == "" {
		return RoomCode{}, ErrConflict
	}
	if _, err := tx.Exec(ctx, `DELETE FROM room_daily_codes WHERE day<$1`, day); err != nil {
		return RoomCode{}, err
	}
	if created {
		if err := audit(ctx, tx, actor, id, "room_code.issue", code); err != nil {
			return RoomCode{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return RoomCode{}, err
	}
	return RoomCode{RoomID: id, Code: code, ExpiresAt: expires}, nil
}

func validRoomCode(ctx context.Context, q dbQuery, code string, now int64) (RoomCode, error) {
	code = strings.ToUpper(strings.TrimSpace(code))
	day := now / 1000 / 86400
	var roomCode RoomCode
	err := q.QueryRow(ctx, `SELECT room_id,code,expires_at FROM room_daily_codes WHERE day=$1 AND code=$2 AND expires_at>$3`, day, code, now).Scan(&roomCode.RoomID, &roomCode.Code, &roomCode.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return RoomCode{}, ErrNotFound
	}
	return roomCode, err
}

func (s *Store) PreviewRoomCode(ctx context.Context, code string) (RoomCodePreview, error) {
	daily, err := validRoomCode(ctx, s.pool, code, nowMillis())
	if err != nil {
		return RoomCodePreview{}, err
	}
	room, err := getRoom(ctx, s.pool, daily.RoomID, false)
	if err != nil || room.Visibility != Private {
		return RoomCodePreview{}, ErrNotFound
	}
	return RoomCodePreview{HouseID: room.ID, Name: room.Name, Desc: room.Description, Visibility: room.Visibility, ExpiresAt: daily.ExpiresAt}, nil
}

func (s *Store) AcceptRoomCode(ctx context.Context, code string, actor Subject) (string, error) {
	if !validSubjectPrefix(actor) {
		return "", ErrUnauthorized
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	now := nowMillis()
	daily, err := validRoomCode(ctx, tx, code, now)
	if err != nil {
		return "", err
	}
	room, err := getRoom(ctx, tx, daily.RoomID, false)
	if err != nil || room.Visibility != Private {
		return "", ErrNotFound
	}
	role, err := getRole(ctx, tx, daily.RoomID, actor)
	if err != nil {
		return "", err
	}
	if role != "" {
		if err := tx.Commit(ctx); err != nil {
			return "", err
		}
		return daily.RoomID, nil
	}
	var count int64
	if err := tx.QueryRow(ctx, "SELECT COUNT(*) FROM room_members WHERE room_id=$1 AND status='active'", daily.RoomID).Scan(&count); err != nil {
		return "", err
	}
	if count >= 500 {
		return "", ErrConflict
	}
	if _, err := tx.Exec(ctx, `INSERT INTO room_members(room_id,subject,role,invited_by,joined_at,updated_at) VALUES($1,$2,'member',$3,$4,$5)
ON CONFLICT(room_id,subject) DO UPDATE SET status='active',role='member',invited_by=excluded.invited_by,joined_at=excluded.joined_at,updated_at=excluded.updated_at`, daily.RoomID, string(actor), "daily-code", now, now); err != nil {
		return "", err
	}
	if err := bumpACL(ctx, tx, daily.RoomID, now); err != nil {
		return "", err
	}
	if err := audit(ctx, tx, actor, daily.RoomID, "room_code.accept", daily.Code); err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return daily.RoomID, nil
}

func (s *Store) Policy(ctx context.Context, id string) (RoomPolicy, error) {
	room, err := getRoom(ctx, s.pool, id, true)
	if err != nil {
		return RoomPolicy{}, err
	}
	policy := RoomPolicy{RoomID: room.ID, Status: room.Status, Name: room.Name, Description: room.Description, Visibility: room.Visibility, AllowGuests: true, PasswordHash: room.PasswordHash, MaxMembers: room.MaxMembers, Ultimate: room.Ultimate, Owner: room.Owner, Admins: make([]string, 0), Members: make([]PolicyMember, 0), ACLVersion: room.ACLVersion, UpdatedAt: room.UpdatedAt}
	rows, err := s.pool.Query(ctx, "SELECT subject,role FROM room_members WHERE room_id=$1 AND status='active' ORDER BY joined_at", id)
	if err != nil {
		return RoomPolicy{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var member PolicyMember
		var role string
		if err := rows.Scan(&member.Subject, &role); err != nil {
			return RoomPolicy{}, err
		}
		member.Role = Role(role)
		policy.Members = append(policy.Members, member)
		if member.Role == RoleAdmin {
			policy.Admins = append(policy.Admins, member.Subject)
		}
	}
	return policy, rows.Err()
}

func (s *Store) EnsureConfigRoom(ctx context.Context, room Room) error {
	if !validID(room.ID) || room.Name == "" || len([]rune(room.Name)) > 80 || !strings.HasPrefix(room.Owner, "system:") {
		return ErrInvalid
	}
	now := nowMillis()
	if room.CreatedAt > 0 {
		now = room.CreatedAt
	}
	if room.Visibility == "" {
		room.Visibility = Public
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = tx.Exec(ctx, `INSERT INTO rooms(id,name,description,visibility,owner_subject,allow_guests,ultimate,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
ON CONFLICT(id) DO NOTHING`, room.ID, room.Name, room.Description, string(room.Visibility), room.Owner, room.Visibility == Public, room.Ultimate, now, now)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO room_members(room_id,subject,role,joined_at,updated_at) VALUES($1,$2,'owner',$3,$4) ON CONFLICT(room_id,subject) DO NOTHING`, room.ID, room.Owner, now, now)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) UpsertGuestProfile(ctx context.Context, subject Subject, name, avatar string) error {
	if !strings.HasPrefix(string(subject), "guest:") || len(string(subject)) <= len("guest:") {
		return ErrInvalid
	}
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 80 || len([]rune(avatar)) > 512 {
		return ErrInvalid
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO guest_profiles(subject,name,avatar,updated_at) VALUES($1,$2,$3,$4)
ON CONFLICT(subject) DO UPDATE SET name=excluded.name,avatar=CASE WHEN excluded.avatar<>'' THEN excluded.avatar ELSE guest_profiles.avatar END,updated_at=excluded.updated_at`, string(subject), name, avatar, nowMillis())
	return err
}

func (s *Store) GuestProfile(ctx context.Context, subject Subject) (name, avatar string, err error) {
	err = s.pool.QueryRow(ctx, `SELECT name,avatar FROM guest_profiles WHERE subject=$1`, string(subject)).Scan(&name, &avatar)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil
	}
	return name, avatar, err
}

func (s *Store) VerifyRoomPassword(ctx context.Context, roomID string, subject Subject, password string) (Room, error) {
	room, err := s.GetRoom(ctx, roomID)
	if err != nil {
		return Room{}, err
	}
	if room.PasswordHash == "" {
		return room, nil
	}
	if subject != "" {
		role, err := s.Role(ctx, roomID, subject)
		if err != nil {
			return Room{}, err
		}
		if role.Valid() {
			return room, nil
		}
	}
	if password == "" {
		return Room{}, ErrPasswordRequired
	}
	if subtle.ConstantTimeCompare([]byte(hashRoomPassword(roomID, password)), []byte(room.PasswordHash)) != 1 {
		return Room{}, ErrPasswordWrong
	}
	return room, nil
}
