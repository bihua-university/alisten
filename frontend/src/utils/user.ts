import type { User } from '@/types'
import MD5 from 'crypto-js/md5'

export function generateGravatarUrl(
  emailOrHash: string,
  size: number = 200,
  defaultImage: string = 'mp',
): string {
  const md5Regex = /^[a-f0-9]{32}$/i
  const hash = md5Regex.test(emailOrHash)
    ? emailOrHash
    : MD5(emailOrHash.toLowerCase().trim()).toString()
  return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=${defaultImage}`
}

export function processUser(user: User): User {
  const avatar = user.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(user.name || '匿名用户')}`
  return { ...user, avatar }
}

export function processUsers(users: User[]): User[] {
  return users.map(processUser)
}

export function adaptProtocolUser(user: { name: string, avatar?: string, kind?: User['kind'], memberId?: number }): User {
  return processUser({ name: user.name || '未知用户', avatar: user.avatar || '', kind: user.kind, memberId: user.memberId })
}

export function getDefaultAvatar(seed?: string | number): string {
  const randomSeed = seed || Date.now()
  return `https://picsum.photos/200/200?random=${randomSeed}`
}
