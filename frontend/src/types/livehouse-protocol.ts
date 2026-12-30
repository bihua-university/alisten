import type { RoomInfo } from './index'

export const LIVEHOUSE_PROTOCOL_VERSION = 2

export interface ChatData {
  content: string
  sentAtMs: number
  user: User
}

export interface ChatRequest {
  content: string
}

export type Empty = Record<string, never>

export interface Error {
  code: ErrorCode
  message: string
}

export type ErrorCode = 'INVALID_MESSAGE' | 'UNSUPPORTED_VERSION' | 'UNKNOWN_TYPE' | 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'UNAUTHORIZED' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'RATE_LIMITED' | 'CONFLICT' | 'PROVIDER_ERROR' | 'UNAVAILABLE' | 'LEASE_LOST' | 'INTERNAL_ERROR'

export interface HeartbeatRequest {
  clientTimeMs: number
}

export interface HeartbeatResult {
  clientTimeMs: number
  serverTimeMs: number
  queueChecksum: string
}

export interface LikeResult {
  id: string
  name: string
  likes: number
  source: Source
}

export interface MembersData {
  onlineCount: number
  users: User[]
}

export interface MusicSearchResult {
  items: Song[]
  totalSize: number
}

export interface PickRequestFields {
  id?: string
  name?: string
  source: Source
  password?: string
  userName?: string
}
export type PickRequest = PickRequestFields & ({ id: string } | { name: string })

export interface PickResult {
  artist: string
  id: string
  name: string
  source: Source
}

export type PlayMode = 'sequential' | 'random'
export type PlaybackStatus = 'stopped' | 'playing'

export interface ResolvedSong {
  /** 播放地址对应的 ReplayGain，单位 dB；缺失时读取音频标签。 */
  gain?: number
  album: string
  artist: string
  durationMs: number
  id: string
  lyric: string
  name: string
  pictureUrl: string
  source: Source
  url: string
  webUrl: string
}

export interface PlaybackData {
  song: Song | null
  status: PlaybackStatus
  startedAtMs: number
  positionMs: number
  serverTimeMs: number
  user: User | null
}

export interface Playlist {
  creator: string
  creatorId: string
  description: string
  id: string
  name: string
  pictureUrl: string
  playCount: number
  songCount: number
  source: Source
}

export interface PlaylistSearchResult {
  items: Playlist[]
  totalSize: number
}

export interface QueueData {
  checksum: string
  items: QueueItem[]
}

export interface QueueItem {
  likes: number
  queuedAtMs: number
  song: Song
  user: User
}

export interface QueueSnapshot {
  revision: number
  queue: QueueData
}

export type QueueOperation
  = | { type: 'add', item: QueueItem }
    | { type: 'remove', key: SongRef }
    | { type: 'like', key: SongRef, likes: number }

export interface QueueChange {
  revision: number
  operation: QueueOperation
  checksum: string
}

export interface SearchRequest {
  keyword: string
  pageIndex: number
  pageSize: number
  source: Source
}

export interface SettingsData {
  playMode: PlayMode
}

export interface SettingsPatch {
  playMode?: PlayMode
}

export interface Song {
  album: string
  artist: string
  durationMs: number
  id: string
  name: string
  pictureUrl: string
  source: Source
  webUrl?: string
}

export interface SongRef {
  id: string
  source: Source
}

export type Source = 'netease' | 'qq' | 'kuwo'

export interface User {
  name: string
  avatar: string
  kind: 'account' | 'guest' | 'system' | 'api-key'
  memberId?: number
}

export interface SessionAuthentication {
  accessToken?: string
  displayName?: string
  guestId?: string
  password?: string
  clientTimeMs: number
}

export interface AuthenticatedSession {
  memberId: number
  principal: { kind: User['kind'], name: string, avatar: string }
  role: 'owner' | 'admin' | 'member' | 'guest'
  roomSessionExpiresAt: number
  serverTimeMs: number
}

export interface UserUpdateRequest {
  clientTimeMs: number
  name: string
}

export interface UserUpdateResult {
  clientTimeMs: number
  serverTimeMs: number
  user: User
}

export interface VoteResult {
  currentVotes: number
  requiredVotes: number
  skipped: boolean
}

export interface RoomSnapshot {
  revision: number
  room: RoomInfo
  queue: QueueData
  playback: PlaybackData
  members: MembersData
  settings: SettingsData
  chat: ChatData[]
  serverTimeMs: number
}

export interface RequestDataMap {
  'clock.ping': HeartbeatRequest
  'session.authenticate': SessionAuthentication
  'session.reauthenticate': SessionAuthentication
  'room.sync': Empty
  'chat.send': ChatRequest
  'member.update': UserUpdateRequest
  'queue.remove': SongRef
  'queue.like': SongRef
  'queue.get': Empty
  'playback.skipVote': Empty
  'playback.get': Empty
  'settings.get': Empty
  'settings.set': SettingsPatch
  'members.get': Empty
}

export interface ResponseDataMap {
  'clock.ping': HeartbeatResult
  'session.authenticate': AuthenticatedSession
  'session.reauthenticate': AuthenticatedSession
  'room.sync': RoomSnapshot
  'chat.send': Empty
  'member.update': UserUpdateResult
  'queue.remove': SongRef & { name: string }
  'queue.like': LikeResult
  'queue.get': QueueSnapshot
  'playback.skipVote': VoteResult
  'playback.get': PlaybackData
  'settings.get': SettingsData
  'settings.set': SettingsData
  'members.get': MembersData
}

export interface StoreEventDataMap {
  'chat.message': ChatData
  'members.updated': MembersData
  'queue.updated': QueueSnapshot
  'queue.patched': QueueChange
  'queue.verify': string
  'playback.updated': PlaybackData
  'settings.updated': SettingsData
}

export type RequestType = keyof RequestDataMap
export type StoreEventType = keyof StoreEventDataMap
export type RequestMessage<T extends RequestType = RequestType> = {
  [K in T]: { version: 2, kind: 'request', type: K, requestId: string, data: RequestDataMap[K] }
}[T]
export type ResponseMessage<T extends RequestType = RequestType> = {
  [K in T]: { version: 2, kind: 'response', type: K, requestId: string } & (
    { data: ResponseDataMap[K], error?: never } | { data: Empty, error: Error }
  )
}[T]
