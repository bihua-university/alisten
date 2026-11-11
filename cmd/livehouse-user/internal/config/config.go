// Package config defines the Nacos document consumed by livehouse-user.
// The document is optional: absent fields keep the built-in defaults, so the
// service starts before anything is published.
package config

import (
	"context"
	"errors"

	"github.com/bihua-university/alisten/internal/auth"
	"github.com/bihua-university/alisten/internal/logx"
	"github.com/bihua-university/alisten/internal/naconfig"
)

// DataID is the Nacos configuration document shared with livehouse-api.
const DataID = "livehouse.json"

// Document is the livehouse-user view of the shared document. Fields owned by
// livehouse-api are ignored by encoding/json.
type Document struct {
	CORSOrigins []string      `json:"corsOrigins"`
	Auth        auth.Settings `json:"auth"`
	User        User          `json:"user"`
}

// User holds the livehouse-user only settings.
type User struct {
	Database          string `json:"database"`
	RefreshCookieName string `json:"refreshCookieName"`
	ActiveKid         string `json:"activeKid"`
}

// Defaults returns the built-in configuration used when the document does not
// set a field.
func Defaults() Document {
	return Document{
		Auth: auth.Settings{
			Issuer:           "urn:alisten:prod",
			Audience:         "alisten-api",
			AccessTTLSeconds: 3600,
		},
		User: User{
			Database:          "/data/alisten.db",
			RefreshCookieName: "__Secure-alisten_refresh",
		},
	}
}

var document = naconfig.JsonWithDefaults(DataID, Defaults())

// Load refreshes the document from Nacos and returns it once at startup. A
// missing data ID or an unreachable Nacos falls back to the built-in defaults;
// a malformed document is fatal so production cannot silently run on defaults.
func Load(ctx context.Context) Document {
	err := document.Refresh(ctx)
	switch {
	case err == nil:
	case errors.Is(err, naconfig.ErrDecode):
		logx.Fatal("invalid Nacos config ", DataID, ": ", err)
	default:
		logx.Warnf("load Nacos config %s: %v; using defaults", DataID, err)
	}
	return document.Get()
}
