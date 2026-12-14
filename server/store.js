import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DATA_DIR = path.join(__dirname, '..', 'data')
const DB_FILE = path.join(DATA_DIR, 'db.json')

const EMPTY = {
  tests: [],
  orders: [],
  codes: [],
  events: [],
  sessions: [],
  settings: {
    siteName: '心象实验室',
    adminPassword: process.env.ADMIN_PASSWORD || '',
    ai: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' },
  },
}

let cache = null

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
}

export function readDb() {
  if (cache) return cache
  ensureDir()
  if (!fs.existsSync(DB_FILE)) {
    cache = structuredClone(EMPTY)
    writeDb(cache)
    return cache
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    cache = {
      ...structuredClone(EMPTY),
      ...parsed,
      settings: { ...EMPTY.settings, ...(parsed.settings || {}), ai: { ...EMPTY.settings.ai, ...(parsed.settings?.ai || {}) } },
    }
  } catch {
    cache = structuredClone(EMPTY)
  }
  return cache
}

export function writeDb(db) {
  ensureDir()
  cache = db
  const tmp = `${DB_FILE}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8')
  fs.renameSync(tmp, DB_FILE)
}

export function mutate(fn) {
  const db = readDb()
  const result = fn(db)
  writeDb(db)
  return result
}

/**
 * 当前生效的后台密码。
 * 环境变量优先，且**不写回 db.json** —— 这样公测包里可以完全不存在密码，
 * 部署时用 ADMIN_PASSWORD 传进去即可，文件怎么拷都不会带走它。
 */
export function currentAdminPassword(db) {
  return process.env.ADMIN_PASSWORD || db?.settings?.adminPassword || ''
}

export function uid(prefix = '') {
  const s = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return prefix ? `${prefix}_${s}` : s
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function makeCode(len = 12) {
  let out = ''
  for (let i = 0; i < len; i++) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
    if (i === 3 || i === 7) out += '-'
  }
  return out
}
