use std::{cmp::Ordering, collections::VecDeque};

#[cfg(test)]
use crate::model::QueueItem;
use crate::model::{Source, Track};

fn source_order(source: Source) -> u8 {
    match source {
        Source::Netease => 0,
        Source::Qq => 1,
        Source::Kuwo => 2,
    }
}

fn compare(
    left_likes: u64,
    left_queued_at_ms: u64,
    left_source: Source,
    left_id: &str,
    right_likes: u64,
    right_queued_at_ms: u64,
    right_source: Source,
    right_id: &str,
) -> Ordering {
    right_likes
        .cmp(&left_likes)
        .then_with(|| left_queued_at_ms.cmp(&right_queued_at_ms))
        .then_with(|| source_order(left_source).cmp(&source_order(right_source)))
        .then_with(|| left_id.cmp(right_id))
}

pub fn sort_tracks(tracks: &mut VecDeque<Track>) {
    tracks.make_contiguous().sort_by(|left, right| {
        compare(
            left.likes,
            left.queued_at_ms,
            left.song.source,
            &left.song.id,
            right.likes,
            right.queued_at_ms,
            right.song.source,
            &right.song.id,
        )
    });
}

struct Fnv1a32(u32);

impl Fnv1a32 {
    fn new() -> Self {
        Self(0x811c9dc5)
    }

    fn byte(&mut self, byte: u8) {
        self.0 = (self.0 ^ u32::from(byte)).wrapping_mul(0x01000193);
    }

    fn bytes(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.byte(*byte);
        }
    }

    fn u32(&mut self, value: u32) {
        self.bytes(&value.to_be_bytes());
    }

    fn u64(&mut self, value: u64) {
        self.bytes(&value.to_be_bytes());
    }

    fn entry(&mut self, source: Source, id: &str, likes: u64, queued_at_ms: u64) {
        self.byte(source_order(source));
        self.u32(id.len() as u32);
        self.bytes(id.as_bytes());
        self.u64(likes);
        self.u64(queued_at_ms);
    }

    fn finish(self) -> String {
        format!("{:08x}", self.0)
    }
}

#[cfg(test)]
pub fn checksum_items(items: &[QueueItem]) -> String {
    let mut hash = Fnv1a32::new();
    hash.u32(items.len() as u32);
    for item in items {
        hash.entry(
            item.song.source,
            &item.song.id,
            item.likes,
            item.queued_at_ms,
        );
    }
    hash.finish()
}

pub fn checksum_tracks(tracks: &VecDeque<Track>) -> String {
    let mut hash = Fnv1a32::new();
    hash.u32(tracks.len() as u32);
    for track in tracks {
        hash.entry(
            track.song.source,
            &track.song.id,
            track.likes,
            track.queued_at_ms,
        );
    }
    hash.finish()
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use rand::{rngs::StdRng, Rng, SeedableRng};

    use super::*;
    use crate::model::{QueueOperation, Song, User};

    fn item(id: String, source: Source, likes: u64, queued_at_ms: u64) -> QueueItem {
        QueueItem {
            song: Song {
                id,
                source,
                duration_ms: 1,
                ..Song::default()
            },
            user: User::default(),
            likes,
            queued_at_ms,
        }
    }

    fn track(item: &QueueItem) -> Track {
        Track {
            song: item.song.clone(),
            user: item.user.clone(),
            pick_subject: String::new(),
            likes: item.likes,
            queued_at_ms: item.queued_at_ms,
            voters: HashSet::new(),
        }
    }

    fn next_operation(rng: &mut StdRng, worker: &mut VecDeque<Track>, step: u64) -> QueueOperation {
        if worker.is_empty() || rng.random_range(0..100) < 35 {
            let source = match rng.random_range(0..3) {
                0 => Source::Netease,
                1 => Source::Qq,
                _ => Source::Kuwo,
            };
            let added = item(
                format!("歌曲-{step}-🎵"),
                source,
                rng.random_range(0..3),
                step / 3,
            );
            worker.push_back(track(&added));
            QueueOperation::Add { item: added }
        } else if rng.random_range(0..100) < 75 {
            let index = rng.random_range(0..worker.len());
            worker[index].likes += rng.random_range(1..=3);
            QueueOperation::Like {
                key: worker[index].song_ref(),
                likes: worker[index].likes,
            }
        } else {
            let index = rng.random_range(0..worker.len());
            QueueOperation::Remove {
                key: worker.remove(index).unwrap().song_ref(),
            }
        }
    }

    fn apply_client(items: &mut Vec<QueueItem>, operation: &QueueOperation) {
        match operation {
            QueueOperation::Add { item } => items.push(item.clone()),
            QueueOperation::Remove { key } => {
                if let Some(index) = items
                    .iter()
                    .position(|item| item.song.id == key.id && item.song.source == key.source)
                {
                    items.remove(index);
                }
            }
            QueueOperation::Like { key, likes } => {
                if let Some(item) = items
                    .iter_mut()
                    .find(|item| item.song.id == key.id && item.song.source == key.source)
                {
                    item.likes = *likes;
                }
            }
        }
        items.sort_by(|left, right| {
            right
                .likes
                .cmp(&left.likes)
                .then(left.queued_at_ms.cmp(&right.queued_at_ms))
                .then(source_order(left.song.source).cmp(&source_order(right.song.source)))
                .then(left.song.id.cmp(&right.song.id))
        });
    }

    fn client_checksum(items: &[QueueItem]) -> String {
        fn mix(mut hash: u32, bytes: &[u8]) -> u32 {
            for byte in bytes {
                hash ^= u32::from(*byte);
                hash = hash.wrapping_mul(16_777_619);
            }
            hash
        }

        let mut hash = 2_166_136_261;
        hash = mix(hash, &(items.len() as u32).to_be_bytes());
        for item in items {
            hash = mix(hash, &[source_order(item.song.source)]);
            hash = mix(hash, &(item.song.id.len() as u32).to_be_bytes());
            hash = mix(hash, item.song.id.as_bytes());
            hash = mix(hash, &item.likes.to_be_bytes());
            hash = mix(hash, &item.queued_at_ms.to_be_bytes());
        }
        format!("{hash:08x}")
    }

    fn signature(items: &[QueueItem]) -> Vec<(Source, String, u64, u64)> {
        items
            .iter()
            .map(|item| {
                (
                    item.song.source,
                    item.song.id.clone(),
                    item.likes,
                    item.queued_at_ms,
                )
            })
            .collect()
    }

    #[test]
    fn queue_operations_and_recovery_fuzz() {
        assert_eq!(checksum_items(&[]), "4b95f515");
        assert_eq!(
            checksum_items(&[item("歌曲-0-🎵".into(), Source::Netease, 2, 0)]),
            "06e05083"
        );

        let mut rng = StdRng::seed_from_u64(0x51a7_2026);
        let mut transitions = 0;
        let mut divergent_samples = 0;
        let mut missed_divergences = 0;
        let mut dropped = 0;
        let mut resyncs = 0;
        let mut false_resyncs = 0;

        for _scenario in 0..256 {
            let mut worker = VecDeque::new();
            let mut client = Vec::new();
            let mut recovery = Vec::new();
            for step in 0..200_u64 {
                let operation = next_operation(&mut rng, &mut worker, step);
                sort_tracks(&mut worker);
                let worker_items: Vec<QueueItem> = worker.iter().map(Track::queue_item).collect();
                let worker_checksum = checksum_tracks(&worker);

                apply_client(&mut client, &operation);
                assert_eq!(signature(&worker_items), signature(&client));
                assert_eq!(worker_checksum, client_checksum(&client));
                assert_eq!(worker_checksum, checksum_items(&worker_items));

                if rng.random_range(0..100) < 5 {
                    dropped += 1;
                } else {
                    apply_client(&mut recovery, &operation);
                    if client_checksum(&recovery) != worker_checksum {
                        if signature(&recovery) == signature(&worker_items) {
                            false_resyncs += 1;
                        }
                        resyncs += 1;
                        recovery = worker_items.clone();
                    }
                }

                if !client.is_empty() {
                    let mut divergent = client.clone();
                    divergent[0].likes += 1;
                    divergent.sort_by(|left, right| right.likes.cmp(&left.likes));
                    divergent_samples += 1;
                    if worker_checksum == client_checksum(&divergent) {
                        missed_divergences += 1;
                    }
                }
                transitions += 1;
            }
        }

        println!(
            "queue fuzz: {transitions} transitions, {dropped} dropped, {resyncs} resyncs, \
             {false_resyncs} false resyncs, {divergent_samples} divergent samples, \
             {missed_divergences} missed"
        );
        assert_eq!(false_resyncs, 0);
        assert_eq!(missed_divergences, 0);
        assert!(resyncs <= dropped);
    }
}
