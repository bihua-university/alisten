import type { RoomInfo } from '@/types'
import type { MusicSearchResult, PickRequest, PickResult, PlaylistSearchResult, ResolvedSong, SearchRequest } from '@/types/livehouse-protocol'
import { roomStore } from '@/stores/room-store'
import { authFetch, publicFetch } from './api-client'

export interface CreateRoomRequest {
  name: string
  desc?: string
  visibility: 'public' | 'private'
}

export interface CreateRoomResponse {
  houseId: string
}

export interface RoomCodeDetails {
  code: string
  url: string
  expiresAt: number
}

export interface RoomCodePreview {
  houseId: string
  name: string
  desc: string
  visibility: 'private'
  expiresAt: number
}

async function parseResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}))
  if (!response.ok)
    throw new Error(body?.error || `请求失败 (HTTP ${response.status})`)
  return body as T
}

export async function createRoom(roomData: CreateRoomRequest): Promise<CreateRoomResponse> {
  const response = await authFetch('/api/house/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(roomData),
  })
  return parseResponse<CreateRoomResponse>(response)
}

function normalizeRoom(room: RoomInfo & { desc?: string }): RoomInfo {
  return { ...room, description: room.description || room.desc || '' }
}

export async function searchRooms(keyword?: string, signal?: AbortSignal): Promise<RoomInfo[]> {
  const query = keyword ? `?${new URLSearchParams({ keyword }).toString()}` : ''
  const response = await authFetch(`/api/house/search${query}`, { signal })
  const rooms = await parseResponse<(RoomInfo & { desc?: string })[]>(response)
  return rooms.map(normalizeRoom)
}

export async function getRoom(id: string): Promise<RoomInfo> {
  const room = await parseResponse<RoomInfo & { desc?: string }>(await authFetch(`/api/house/${encodeURIComponent(id)}`))
  return normalizeRoom(room)
}

export async function deleteRoom(id: string): Promise<void> {
  const response = await authFetch(`/api/house/${encodeURIComponent(id)}`, { method: 'DELETE' })
  return parseResponse(response)
}

export async function getRoomCode(roomId: string): Promise<RoomCodeDetails> {
  const response = await authFetch(`/api/house/${encodeURIComponent(roomId)}/code`)
  return parseResponse(response)
}

export async function previewRoomCode(code: string): Promise<RoomCodePreview> {
  const response = await publicFetch(`/api/house/codes/${encodeURIComponent(code)}`, { referrerPolicy: 'no-referrer' })
  return parseResponse<RoomCodePreview>(response)
}

export async function acceptRoomCode(code: string): Promise<CreateRoomResponse> {
  const response = await authFetch(`/api/house/codes/${encodeURIComponent(code)}/accept`, {
    method: 'POST',
    referrerPolicy: 'no-referrer',
  })
  return parseResponse<CreateRoomResponse>(response)
}

function roomCredentials() {
  return { houseId: roomStore.state.id }
}

async function postMusic<T>(path: string, data: object): Promise<T> {
  const response = await authFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...roomCredentials(), ...data }),
  })
  return parseResponse<T>(response)
}

export function searchMusic(request: SearchRequest): Promise<MusicSearchResult> {
  return postMusic<MusicSearchResult>('/api/music/search', request)
}

export function searchPlaylists(request: SearchRequest): Promise<PlaylistSearchResult> {
  return postMusic<PlaylistSearchResult>('/api/music/searchsonglist', request)
}

export function pickMusic(request: PickRequest): Promise<PickResult> {
  return postMusic<PickResult>('/api/music/pick', request)
}

export function recommendMusic(id?: string): Promise<MusicSearchResult> {
  return postMusic<MusicSearchResult>('/api/music/recommend', { id })
}

export function resolveMusic(source: ResolvedSong['source'], id: string): Promise<ResolvedSong> {
  return postMusic<ResolvedSong>('/api/music/resolve', { source, id })
}
