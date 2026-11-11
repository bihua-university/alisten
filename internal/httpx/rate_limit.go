package httpx

import (
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// RateLimiter 为每个 key 维护独立令牌桶，用于按 IP 或账号限流。
// 桶按需创建，条目数超过 sweepThreshold 时清理闲置超过 idleTimeout 的桶。
type RateLimiter struct {
	mu      sync.Mutex
	entries map[string]*limiterEntry
}

type limiterEntry struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

const (
	sweepThreshold = 10_000
	idleTimeout    = time.Hour
)

// NewRateLimiter 创建空限流器。
func NewRateLimiter() *RateLimiter {
	return &RateLimiter{entries: make(map[string]*limiterEntry)}
}

// Allow 判断 key 是否还有配额：每个 period 最多放行 limit 次。
// limit 或 period 非正时恒为 false。
func (l *RateLimiter) Allow(key string, limit int, period time.Duration) bool {
	if limit <= 0 || period <= 0 {
		return false
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.entries) >= sweepThreshold {
		for stale, entry := range l.entries {
			if now.Sub(entry.lastSeen) > idleTimeout {
				delete(l.entries, stale)
			}
		}
	}
	entry := l.entries[key]
	if entry == nil {
		entry = &limiterEntry{
			limiter: rate.NewLimiter(rate.Limit(float64(limit)/period.Seconds()), limit),
		}
		l.entries[key] = entry
	}
	entry.lastSeen = now
	return entry.limiter.Allow()
}
