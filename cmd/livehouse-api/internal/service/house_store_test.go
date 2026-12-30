package service

import (
	"context"
	"errors"
	"os"
	"regexp"
	"strings"
	"testing"
)

// testStore opens the PostgreSQL test database from TEST_DATABASE_URL and
// clears it. Store tests are integration tests because the production store
// speaks PostgreSQL.
func testStore(t *testing.T) *Store {
	t.Helper()
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("set TEST_DATABASE_URL to a PostgreSQL database to run livehouse-api store tests")
	}
	store, err := OpenStore(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.pool.Exec(context.Background(), "TRUNCATE rooms, room_audit, guest_profiles RESTART IDENTITY CASCADE"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(store.Close)
	return store
}

func account(id string) Subject { return Subject("account:" + id) }

func TestPrivateRoomDailyCodeLifecycle(t *testing.T) {
	ctx := context.Background()
	store := testStore(t)
	owner := account("owner")
	guest := account("guest")
	room, err := store.CreateRoom(ctx, owner, CreateRoomInput{Name: "private", Visibility: Private})
	if err != nil {
		t.Fatal(err)
	}
	visible, total, err := store.SearchVisible(ctx, nil, "", 30, 0)
	if err != nil || total != 0 || len(visible) != 0 {
		t.Fatalf("anonymous search leaked private room: %v %d %#v", err, total, visible)
	}
	daily, err := store.GetRoomCode(ctx, room.ID, owner)
	if err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`^[0-9A-Z]{6}$`).MatchString(daily.Code) || daily.ExpiresAt <= nowMillis() {
		t.Fatalf("invalid room code or expiry: %q %d", daily.Code, daily.ExpiresAt)
	}
	again, err := store.GetRoomCode(ctx, room.ID, owner)
	if err != nil || again.Code != daily.Code {
		t.Fatalf("daily code must be stable: %#v %v", again, err)
	}
	if _, err := store.PreviewRoomCode(ctx, strings.ToLower(daily.Code)); err != nil {
		t.Fatalf("lowercase room code preview: %v", err)
	}
	if _, err := validRoomCode(ctx, store.pool, daily.Code, daily.ExpiresAt); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expired daily code accepted: %v", err)
	}
	roomID, err := store.AcceptRoomCode(ctx, daily.Code, guest)
	if err != nil || roomID != room.ID {
		t.Fatalf("accept room code: %v %s", err, roomID)
	}
	if _, err := store.AcceptRoomCode(ctx, daily.Code, guest); err != nil {
		t.Fatalf("repeat accept must be idempotent: %v", err)
	}
	if _, err := store.AcceptRoomCode(ctx, daily.Code, account("third")); err != nil {
		t.Fatalf("daily code must allow another member: %v", err)
	}
	policy, err := store.Policy(ctx, room.ID)
	if err != nil || len(policy.Members) != 3 || policy.ACLVersion != 3 {
		t.Fatalf("policy: %v %#v", err, policy)
	}
	if err := store.RemoveMember(ctx, room.ID, owner, guest); err != nil {
		t.Fatal(err)
	}
	role, err := store.Role(ctx, room.ID, guest)
	if err != nil || role != "" {
		t.Fatalf("removed member role: %v %q", err, role)
	}
}

func TestDailyRoomCodeCollisionUsesNextAdjustment(t *testing.T) {
	ctx := context.Background()
	store := testStore(t)
	owner := account("owner")
	first, err := store.CreateRoom(ctx, owner, CreateRoomInput{Name: "first", Visibility: Private})
	if err != nil {
		t.Fatal(err)
	}
	second, err := store.CreateRoom(ctx, owner, CreateRoomInput{Name: "second", Visibility: Private})
	if err != nil {
		t.Fatal(err)
	}
	secret := []byte("collision-test-secret")
	if _, err := store.pool.Exec(ctx, `INSERT INTO room_code_secrets(room_id,secret) VALUES($1,$2)`, second.ID, secret); err != nil {
		t.Fatal(err)
	}
	now := nowMillis()
	day := now / 1000 / 86400
	collision := dailyRoomCode(secret, day, 0)
	if _, err := store.pool.Exec(ctx, `INSERT INTO room_daily_codes(day,code,room_id,expires_at) VALUES($1,$2,$3,$4)`, day, collision, first.ID, (day+1)*86400*1000); err != nil {
		t.Fatal(err)
	}
	daily, err := store.GetRoomCode(ctx, second.ID, owner)
	if err != nil {
		t.Fatal(err)
	}
	if daily.Code != dailyRoomCode(secret, day, 1) || daily.Code == collision {
		t.Fatalf("collision was not adjusted: %q %q", collision, daily.Code)
	}
}

func TestRolePermissionsAndVisibility(t *testing.T) {
	ctx := context.Background()
	store := testStore(t)
	owner := account("owner")
	admin := account("admin")
	member := account("member")
	room, err := store.CreateRoom(ctx, owner, CreateRoomInput{Name: "public", Visibility: Public})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetMemberRole(ctx, room.ID, owner, admin, RoleAdmin); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetRoomCode(ctx, room.ID, admin); !errors.Is(err, ErrInvalid) {
		t.Fatalf("public room code should fail: %v", err)
	}
	if err := store.SetMemberRole(ctx, room.ID, admin, member, RoleAdmin); !errors.Is(err, ErrForbidden) {
		t.Fatalf("admin escalated role: %v", err)
	}
	if err := store.RemoveMember(ctx, room.ID, admin, owner); !errors.Is(err, ErrForbidden) {
		t.Fatalf("admin removed owner: %v", err)
	}
	visibility := Private
	updated, err := store.UpdateRoom(ctx, room.ID, owner, RoomPatch{Visibility: &visibility})
	if err != nil || !updated.AllowGuests || updated.ACLVersion != 3 {
		t.Fatalf("private update: %v %#v", err, updated)
	}
	if err := store.Transfer(ctx, room.ID, owner, admin); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteRoom(ctx, room.ID, owner); !errors.Is(err, ErrForbidden) {
		t.Fatalf("former owner deleted room: %v", err)
	}
	if err := store.DeleteRoom(ctx, room.ID, admin); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetRoom(ctx, room.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted room visible: %v", err)
	}
}

func TestGuestRoomPasswordAndProfile(t *testing.T) {
	ctx := context.Background()
	store := testStore(t)
	guestOwner := Subject("guest:owner123456")
	room, err := store.CreateRoom(ctx, guestOwner, CreateRoomInput{Name: "guest private", Visibility: Private, Password: "secret", OwnerName: "  房主  "})
	if err != nil {
		t.Fatal(err)
	}
	if !room.HasPassword || room.PasswordHash != hashRoomPassword(room.ID, "secret") || !room.AllowGuests {
		t.Fatalf("room password fields: %#v", room)
	}
	if _, err := store.VerifyRoomPassword(ctx, room.ID, "", ""); !errors.Is(err, ErrPasswordRequired) {
		t.Fatalf("expected password required, got %v", err)
	}
	if _, err := store.VerifyRoomPassword(ctx, room.ID, Subject("guest:stranger99"), "wrong"); !errors.Is(err, ErrPasswordWrong) {
		t.Fatalf("expected password wrong, got %v", err)
	}
	if _, err := store.VerifyRoomPassword(ctx, room.ID, "", "secret"); err != nil {
		t.Fatalf("correct password rejected: %v", err)
	}
	if _, err := store.VerifyRoomPassword(ctx, room.ID, guestOwner, ""); err != nil {
		t.Fatalf("owner should bypass password: %v", err)
	}
	if _, err := store.VerifyRoomPassword(ctx, room.ID, "", ""); !errors.Is(err, ErrPasswordRequired) {
		t.Fatalf("non-member guest must not bypass password: %v", err)
	}

	otherGuest := Subject("guest:member12345")
	if err := store.SetMemberRole(ctx, room.ID, guestOwner, otherGuest, RoleMember); err != nil {
		t.Fatal(err)
	}
	if _, err := store.VerifyRoomPassword(ctx, room.ID, otherGuest, ""); err != nil {
		t.Fatalf("explicit member should bypass password: %v", err)
	}

	if err := store.UpsertGuestProfile(ctx, otherGuest, "  成员  ", "https://img.test/1.png"); err != nil {
		t.Fatal(err)
	}
	if err := store.UpsertGuestProfile(ctx, otherGuest, "新名字", ""); err != nil {
		t.Fatal(err)
	}
	name, avatar, err := store.GuestProfile(ctx, otherGuest)
	if err != nil || name != "新名字" || avatar != "https://img.test/1.png" {
		t.Fatalf("guest profile upsert: %q %q %v", name, avatar, err)
	}
	if name, _, err := store.GuestProfile(ctx, Subject("guest:missing123")); err != nil || name != "" {
		t.Fatalf("missing guest profile: %q %v", name, err)
	}
	if err := store.UpsertGuestProfile(ctx, otherGuest, "", ""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("empty guest name accepted: %v", err)
	}

	members, err := store.ListMembers(ctx, room.ID)
	if err != nil || len(members) != 2 {
		t.Fatalf("list members: %v %#v", err, members)
	}
	foundMember := false
	for _, member := range members {
		if member.Subject == string(otherGuest) && member.Name == "新名字" && member.Avatar == "https://img.test/1.png" {
			foundMember = true
		}
	}
	if !foundMember {
		t.Fatalf("guest profile missing from members: %#v", members)
	}

	cleared := ""
	room, err = store.UpdateRoom(ctx, room.ID, guestOwner, RoomPatch{Password: &cleared})
	if err != nil || room.HasPassword || room.PasswordHash != "" {
		t.Fatalf("clear password: %v %#v", err, room)
	}
	policy, err := store.Policy(ctx, room.ID)
	if err != nil || policy.PasswordHash != "" || len(policy.Members) != 2 {
		t.Fatalf("policy after clearing password: %v %#v", err, policy)
	}
}
