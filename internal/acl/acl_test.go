package acl

import "testing"

func TestVisibilityAndResolvedRoles(t *testing.T) {
	if role := ResolveRole(Public, true, ""); role != Member {
		t.Fatalf("authenticated public role = %q", role)
	}
	if role := ResolveRole(Public, false, ""); role != Guest {
		t.Fatalf("anonymous public role = %q", role)
	}
	if role := ResolveRole(Private, true, Admin); role != Admin {
		t.Fatalf("stored role = %q", role)
	}
	if !CanView(Public, false, "") || CanView(Private, false, "") || !CanView(Private, true, Member) {
		t.Fatal("visibility rules changed")
	}
}

func TestPermissionMatrix(t *testing.T) {
	for _, action := range []Action{Update, RemoveMember, ReadRoomCode} {
		if !Permit(Owner, action) || !Permit(Admin, action) || Permit(Member, action) || Permit(Guest, action) {
			t.Fatalf("manager permission changed for %q", action)
		}
	}
	for _, action := range []Action{ChangeVisibility, Delete, SetRole, Transfer} {
		if !Permit(Owner, action) || Permit(Admin, action) || Permit(Member, action) {
			t.Fatalf("owner permission changed for %q", action)
		}
	}
	if !PermitMember(Admin, Member, RemoveMember) || PermitMember(Admin, Admin, RemoveMember) || PermitMember(Admin, Owner, RemoveMember) || !PermitMember(Owner, "", SetRole) {
		t.Fatal("member target rules changed")
	}
}

func TestOwnerAndImmutableResources(t *testing.T) {
	if !PermitOwner("account:owner", "account:owner", false, Delete) || PermitOwner("account:other", "account:owner", false, Delete) || PermitOwner("account:owner", "account:owner", true, Delete) {
		t.Fatal("owner or immutable resource rules changed")
	}
}
