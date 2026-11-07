package service

import (
	"fmt"
	"reflect"
	"testing"
)

func TestRecommenderWindowsAndFiltering(t *testing.T) {
	room := newRecommender()
	for index := 0; index < 32; index++ {
		room.recordNeteasePick(fmt.Sprintf("picked-%d", index))
	}
	if len(room.history.values) != recommenderHistorySize {
		t.Fatalf("history size = %d", len(room.history.values))
	}
	seeds := room.seedCandidates("", true)
	if !reflect.DeepEqual(seeds, []string{"picked-31", "picked-30", "picked-29", "picked-28"}) {
		t.Fatalf("unexpected seeds: %v", seeds)
	}

	for index := 0; index < 160; index++ {
		room.markSeen(fmt.Sprintf("seen-%d", index))
	}
	if len(room.seenOrder.values) != recommenderDedupSize {
		t.Fatalf("dedup size = %d", len(room.seenOrder.values))
	}
	if room.seenOrder.contains("seen-0") {
		t.Fatal("oldest dedup entry was not evicted")
	}
	if !room.seenOrder.contains("seen-159") {
		t.Fatal("newest dedup entry is missing")
	}

	room.recordNeteasePick("seed")
	room.markSeen("already-recommended")
	got := room.filterNew([]string{"seed", "already-recommended", "fresh", "fresh", "", "another"})
	want := []string{"fresh", "another"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("filterNew = %v, want %v", got, want)
	}
}
