// Package config defines the Nacos document consumed by livehouse-api.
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

// DataID is the Nacos configuration document shared with livehouse-user.
const DataID = "livehouse.json"

// Document is the livehouse-api view of the shared document. Fields owned by
// livehouse-user are ignored by encoding/json.
type Document struct {
	CORSOrigins []string      `json:"corsOrigins"`
	Auth        auth.Settings `json:"auth"`
	API         API           `json:"api"`
}

// API holds the livehouse-api only settings.
type API struct {
	DatabaseURL       string `json:"databaseUrl"`
	WorkerURL         string `json:"workerUrl"`
	PublicBaseURL     string `json:"publicBaseUrl"`
	MusichubNamespace string `json:"musichubNamespace"`
	Debug             bool   `json:"debug"`
	Rooms             []Room `json:"rooms"`
}

// Room is a system owned room seeded at startup.
type Room struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Desc string `json:"desc"`
}

// Defaults returns the built-in configuration used when the document does not
// set a field. DatabaseURL has no default: PostgreSQL must be configured.
func Defaults() Document {
	return Document{
		Auth: auth.Settings{
			Issuer:           "urn:alisten:prod",
			Audience:         "alisten-api",
			AccessTTLSeconds: 3600,
		},
		API: API{WorkerURL: "http://127.0.0.1:8082"},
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
