package service

import (
	"sync"
	"time"
)

const (
	recommenderHistorySize = 16
	recommenderDedupSize   = 128
	maxRecommendationSeeds = 4
	recommenderRoomIdle    = 24 * time.Hour
)

type ring struct {
	values []string
	next   int
}

func newStringRing(capacity int) *ring {
	return &ring{values: make([]string, 0, capacity)}
}

func (r *ring) add(value string) {
	capacity := cap(r.values)
	if len(r.values) < capacity {
		r.values = append(r.values, value)
		r.next = len(r.values) % capacity
		return
	}
	r.values[r.next] = value
	r.next = (r.next + 1) % capacity
}

func (r *ring) contains(value string) bool {
	for _, candidate := range r.values {
		if candidate == value {
			return true
		}
	}
	return false
}

func (r *ring) newestFirst() []string {
	values := make([]string, 0, len(r.values))
	for index := 1; index <= len(r.values); index++ {
		values = append(values, r.values[(r.next-index+len(r.values))%len(r.values)])
	}
	return values
}

type recommender struct {
	mu        sync.Mutex
	history   *ring
	seenOrder *ring
}

func newRecommender() *recommender {
	return &recommender{
		history:   newStringRing(recommenderHistorySize),
		seenOrder: newStringRing(recommenderDedupSize),
	}
}

func (r *recommender) remember(id string) {
	if id != "" && !r.seenOrder.contains(id) {
		r.seenOrder.add(id)
	}
}

func (r *recommender) recordNeteasePick(id string) {
	if id == "" {
		return
	}
	r.mu.Lock()
	r.history.add(id)
	r.remember(id)
	r.mu.Unlock()
}

func (r *recommender) markSeen(id string) {
	r.remember(id)
}

func (r *recommender) filterNew(ids []string) []string {
	filtered := make([]string, 0, len(ids))
	unique := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, duplicate := unique[id]; duplicate {
			continue
		}
		if r.seenOrder.contains(id) {
			continue
		}
		unique[id] = struct{}{}
		filtered = append(filtered, id)
	}
	return filtered
}

func (r *recommender) seedCandidates(primary string, includeHistory bool) []string {
	seeds := make([]string, 0, maxRecommendationSeeds)
	unique := make(map[string]struct{}, maxRecommendationSeeds)
	if primary != "" {
		seeds = append(seeds, primary)
		unique[primary] = struct{}{}
	}
	if includeHistory {
		for _, id := range r.history.newestFirst() {
			if _, duplicate := unique[id]; duplicate {
				continue
			}
			unique[id] = struct{}{}
			seeds = append(seeds, id)
			if len(seeds) == maxRecommendationSeeds {
				break
			}
		}
	}
	return seeds
}

type recommenderStore struct {
	mu         sync.Mutex
	rooms      map[string]*recommender
	lastUsed   map[string]time.Time
	operations uint64
}

func newRecommenderStore() *recommenderStore {
	return &recommenderStore{
		rooms:    make(map[string]*recommender),
		lastUsed: make(map[string]time.Time),
	}
}

func (s *recommenderStore) room(roomID string) *recommender {
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.operations++
	if s.operations%64 == 0 {
		cutoff := now.Add(-recommenderRoomIdle)
		for id, usedAt := range s.lastUsed {
			if usedAt.Before(cutoff) {
				delete(s.rooms, id)
				delete(s.lastUsed, id)
			}
		}
	}
	room := s.rooms[roomID]
	if room == nil {
		room = newRecommender()
		s.rooms[roomID] = room
	}
	s.lastUsed[roomID] = now
	return room
}
