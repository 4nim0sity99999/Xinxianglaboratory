import express from 'express'
import path from 'node:path'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { readDb, mutate, uid, makeCode, currentAdminPassword } from './store.js'
import { generateTest, importTest, normalizeTest, parseLoose, validateTest, repairTest, guessQuestionCount } from './ai.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const PORT = process.env.PORT || 8787
const isProd = process.env.NODE_ENV === 'production'

const app = express()
// 默认会回一个 X-Powered-By: Express，没必要对外暴露技术栈
app.disable('x-powered-by')
app.use(express.json({ limit: '4mb' }))

function publicTest(t, { withBody }) {
  const base = {
    id: t.id,
    code: t.code,
    title: t.title,
    subtitle: t.subtitle,
    category: t.category,
    description: t.description,
    intro: t.intro,
    scoring: t.scoring,
    price: t.price,
    unlockMode: t.unlockMode,
    payTiming: t.payTiming,
    resultLockLevel: t.resultLockLevel,
    sessionHours: t.sessionHours,
    questionCount: t.questions?.length || 0,
    resultCount: t.results?.length || 0,
    status: t.status || 'draft',
    views: t.views || 0,
    starts: t.starts || 0,
    unlocks: t.unlocks || 0,
  }
  if (withBody) {
    base.dimensions = t.dimensions || []
    base.questions = t.questions || []
    base.results = t.results || []
  }
  return base
}

function findTest(db, code) {
  return db.tests.find((t) => t.code === code)
}

function validSession(db, token, testCode) {
  if (!token) return null
  db.sessions ||= []
  const s = db.sessions.find((x) => x.token === token)
  if (!s) return null
  if (s.expiresAt < Date.now()) return null
  if (s.testCode !== '*' && s.testCode !== testCode) return null
  return s
}

function createSession(db, testCode, hours) {
  db.sessions ||= []
  const token = uid('s') + uid('k')
  const expiresAt = Date.now() + Math.max(1, hours || 12) * 3600 * 1000
  db.sessions.push({ token, testCode, expiresAt, createdAt: Date.now() })
  const cutoff = Date.now() - 7 * 24 * 3600 * 1000
  db.sessions = db.sessions.filter((s) => s.expiresAt > cutoff)
  return { token, expiresAt }
}

/* ---------------- public ---------------- */

app.get('/api/tests', (req, res) => {
  const db = readDb()
  const list = db.tests
    .filter((t) => t.status === 'published')
    .map((t) => publicTest(t, { withBody: false }))
  res.json({ items: list })
})

app.get('/api/tests/:code', (req, res) => {
  const db = readDb()
  const t = findTest(db, req.params.code)
  if (!t) return res.status(404).json({ error: '测试不存在' })

  const token = req.get('x-unlock-token') || req.query.token
  const session = validSession(db, token, t.code)
  const isFree = t.unlockMode === 'free'
  const unlocked = isFree || Boolean(session)

  mutate((d) => {
    const target = findTest(d, req.params.code)
    if (target) target.views = (target.views || 0) + 1
  })

  if (!unlocked) {
    const body = publicTest(t, { withBody: false })
    // 结果页拦截模式：题目免费开放，仅锁结果
    if (t.payTiming === 'before_result') {
      body.dimensions = t.dimensions || []
      body.questions = t.questions || []
    }
    return res.json({
      test: body,
      unlocked: false,
      lock: {
        unlockMode: t.unlockMode,
        price: t.price,
        payTiming: t.payTiming,
        resultLockLevel: t.resultLockLevel,
        title: t.title,
      },
    })
  }

  const sessionInfo = isFree ? { expiresAt: null } : { expiresAt: session?.expiresAt || null }
  res.json({ test: publicTest(t, { withBody: true }), unlocked: true, session: sessionInfo })
})

app.post('/api/track', (req, res) => {
  const { testCode, name, meta } = req.body || {}
  if (!testCode || !name) return res.json({ ok: false })
  mutate((db) => {
    db.events.push({ id: uid('e'), testCode, name, meta: meta || null, at: Date.now() })
    if (db.events.length > 5000) db.events = db.events.slice(-4000)
    const t = findTest(db, testCode)
    if (t) {
      if (name === 'start_click') t.starts = (t.starts || 0) + 1
      if (name === 'unlock_success') t.unlocks = (t.unlocks || 0) + 1
    }
  })
  res.json({ ok: true })
})

/* ---------------- unlock: mock payment ---------------- */

app.post('/api/unlock/pay/create', (req, res) => {
  const { testCode } = req.body || {}
  const db = readDb()
  const t = findTest(db, testCode)
  if (!t) return res.status(404).json({ error: '测试不存在' })
  if (t.unlockMode === 'auth_code') return res.status(400).json({ error: '该测试仅支持授权码解锁' })

  const order = mutate((d) => {
    const o = {
      orderNo: 'O' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase(),
      testCode: t.code,
      testTitle: t.title,
      amount: t.price,
      status: 'pending',
      channel: 'wechat',
      mock: true,
      createdAt: Date.now(),
      paidAt: null,
      sessionHours: t.sessionHours,
    }
    d.orders.unshift(o)
    return o
  })
  res.json({ order })
})

app.get('/api/unlock/pay/status', (req, res) => {
  const db = readDb()
  const o = db.orders.find((x) => x.orderNo === req.query.orderNo)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  res.json({ order: { orderNo: o.orderNo, status: o.status, amount: o.amount } })
})

app.post('/api/unlock/pay/confirm', (req, res) => {
  const { orderNo } = req.body || {}
  const db = readDb()
  const o = db.orders.find((x) => x.orderNo === orderNo)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  if (o.status === 'paid') {
    const s = createSession(db, o.testCode, o.sessionHours)
    mutate((d) => {
      d.sessions = db.sessions
    })
    return res.json({ ok: true, session: s, already: true })
  }
  const session = mutate((d) => {
    const target = d.orders.find((x) => x.orderNo === orderNo)
    target.status = 'paid'
    target.paidAt = Date.now()
    const s = createSession(d, target.testCode, target.sessionHours)
    return s
  })
  res.json({ ok: true, session })
})

/* ---------------- unlock: auth code ---------------- */

app.post('/api/unlock/code', (req, res) => {
  const raw = String(req.body?.code || '').trim().toUpperCase()
  const testCode = String(req.body?.testCode || '').trim()
  if (!raw) return res.status(400).json({ error: '请输入授权码' })

  const db = readDb()
  const normalized = raw.replace(/\s+/g, '')
  const hit = (db.codes || []).find((c) => c.code === normalized)

  if (!hit) return res.status(400).json({ error: '授权码无效' })
  if (hit.used) return res.status(400).json({ error: '该授权码已被使用' })
  if (hit.testCode && hit.testCode !== '*' && hit.testCode !== testCode) {
    return res.status(400).json({ error: '该授权码不适用于当前测试' })
  }

  const t = findTest(db, testCode)
  const hours = t?.sessionHours || 12

  const session = mutate((d) => {
    const target = d.codes.find((c) => c.code === normalized)
    target.used = true
    target.usedAt = Date.now()
    target.usedOn = testCode
    const s = createSession(d, testCode, hours)
    if (t) t.unlocks = (t.unlocks || 0) + 1
    return s
  })
  res.json({ ok: true, session })
})

/* ---------------- admin ---------------- */

function adminGuard(req, res, next) {
  const db = readDb()
  const expect = currentAdminPassword(db)
  const token = req.get('x-admin-token') || req.query.adminToken
  // expect 为空 = 后台锁定，任何 token 都不放行
  if (!expect || !token || token !== expect) {
    return res.status(401).json({ error: '未登录或登录已过期' })
  }
  next()
}

app.post('/api/admin/login', (req, res) => {
  const db = readDb()
  const expect = currentAdminPassword(db)
  const { password } = req.body || {}
  if (!expect || !password || password !== expect) {
    return res.status(401).json({ error: '密码错误' })
  }
  res.json({ token: password })
})

app.get('/api/admin/tests', adminGuard, (req, res) => {
  const db = readDb()
  res.json({ items: db.tests.map((t) => publicTest(t, { withBody: false })) })
})

app.get('/api/admin/tests/:id', adminGuard, (req, res) => {
  const db = readDb()
  const t = db.tests.find((x) => x.id === req.params.id)
  if (!t) return res.status(404).json({ error: '不存在' })
  res.json({ test: t })
})

app.post('/api/admin/tests', adminGuard, (req, res) => {
  const t = mutate((db) => {
    const created = {
      id: uid('t'),
      code: 'new' + Date.now().toString(36),
      title: '未命名测试',
      subtitle: '',
      category: '人格类型',
      description: '',
      intro: '',
      scoring: 'type',
      dimensions: [],
      questions: [],
      results: [],
      price: 199,
      unlockMode: 'hybrid',
      payTiming: 'before_test',
      resultLockLevel: 100,
      sessionHours: 12,
      status: 'draft',
      views: 0,
      starts: 0,
      unlocks: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    db.tests.unshift(created)
    return created
  })
  res.json({ test: t })
})

app.put('/api/admin/tests/:id', adminGuard, (req, res) => {
  const patch = req.body || {}
  const updated = mutate((db) => {
    const t = db.tests.find((x) => x.id === req.params.id)
    if (!t) return null
    const editable = [
      'code', 'title', 'subtitle', 'category', 'description', 'intro', 'scoring',
      'dimensions', 'questions', 'results', 'price', 'unlockMode', 'payTiming',
      'resultLockLevel', 'sessionHours', 'status',
    ]
    for (const k of editable) {
      if (patch[k] !== undefined) t[k] = patch[k]
    }
    t.updatedAt = new Date().toISOString()
    return t
  })
  if (!updated) return res.status(404).json({ error: '不存在' })
  res.json({ test: updated })
})

app.delete('/api/admin/tests/:id', adminGuard, (req, res) => {
  mutate((db) => {
    db.tests = db.tests.filter((t) => t.id !== req.params.id)
  })
  res.json({ ok: true })
})

app.post('/api/admin/ai/generate', adminGuard, async (req, res) => {
  const db = readDb()
  try {
    const test = await generateTest(db.settings.ai, req.body || {})
    mutate((d) => {
      d.tests.unshift(test)
    })
    res.json({ test })
  } catch (err) {
    res.status(400).json({ error: err.message || '生成失败' })
  }
})

/* ---- 智能导入：外部 AI 生成的内容 → 结构化题库 ---- */

app.post('/api/admin/ai/import', adminGuard, async (req, res) => {
  const db = readDb()
  const { raw = '', mode = '', category = '', targetId = '', commit = false } = req.body || {}

  if (!String(raw).trim()) {
    return res.status(400).json({ error: '请先把内容粘进来' })
  }

  try {
    let test
    let fixes = []
    let truncated = false
    let source = 'ai'

    // 1) 如果本来就是合法 JSON，直接结构化，省一次 AI 调用
    const direct = parseLoose(raw)
    if (direct) {
      test = normalizeTest(direct)
      fixes = repairTest(test)
      source = 'json'
    } else {
      // 2) 否则交给 AI 拆解 + 补计分映射
      const r = await importTest(db.settings.ai, raw, { mode, category })
      test = r.test
      fixes = r.fixes
      truncated = r.truncated
      source = 'ai'
    }

    // 用户手动指定的结构 / 分类优先
    if (mode && ['dimension', 'type', 'sum'].includes(mode)) test.scoring = mode
    if (category) test.category = category

    const issues = validateTest(test)

    // 核对题目数量：AI 偶尔会漏题，必须让用户看见
    if (source === 'ai') {
      const guess = guessQuestionCount(raw)
      const got = test.questions.length
      if (guess >= 2 && got < guess - 1) {
        issues.unshift(`原文里识别到约 ${guess} 道题，只解析出 ${got} 道。可以点「解析预览」再试一次，或把原文拆小后分段导入。`)
      }
    }

    if (!commit) {
      return res.json({ test, issues, fixes, truncated, source, saved: false })
    }

    // 保存：覆盖已有测试的题库，或新建一个草稿
    const saved = mutate((d) => {
      if (targetId) {
        const t = d.tests.find((x) => x.id === targetId)
        if (!t) return null
        t.title = test.title || t.title
        t.subtitle = test.subtitle || t.subtitle
        t.description = test.description || t.description
        t.intro = test.intro || t.intro
        t.category = test.category || t.category
        t.scoring = test.scoring
        t.dimensions = test.dimensions
        t.questions = test.questions
        t.results = test.results
        t.updatedAt = new Date().toISOString()
        return t
      }
      d.tests.unshift(test)
      return test
    })

    if (!saved) return res.status(404).json({ error: '目标测试不存在' })
    res.json({ test: saved, issues, fixes, truncated, source, saved: true })
  } catch (err) {
    res.status(400).json({ error: err.message || '导入失败' })
  }
})

app.get('/api/admin/codes', adminGuard, (req, res) => {
  const db = readDb()
  const { testCode } = req.query
  let items = db.codes || []
  if (testCode) items = items.filter((c) => c.testCode === testCode || c.testCode === '*')
  res.json({ items: items.slice(0, 500) })
})

app.post('/api/admin/codes/generate', adminGuard, (req, res) => {
  const { count = 10, testCode = '*', note = '' } = req.body || {}
  const n = Math.min(200, Math.max(1, Number(count) || 1))
  const items = mutate((db) => {
    db.codes ||= []
    const out = []
    for (let i = 0; i < n; i++) {
      const c = {
        code: makeCode(12),
        testCode,
        used: false,
        usedAt: null,
        usedOn: null,
        note,
        createdAt: Date.now(),
      }
      db.codes.unshift(c)
      out.push(c)
    }
    return out
  })
  res.json({ items })
})

app.delete('/api/admin/codes/:code', adminGuard, (req, res) => {
  mutate((db) => {
    db.codes = (db.codes || []).filter((c) => c.code !== req.params.code)
  })
  res.json({ ok: true })
})

app.get('/api/admin/orders', adminGuard, (req, res) => {
  const db = readDb()
  res.json({ items: (db.orders || []).slice(0, 200) })
})

app.get('/api/admin/stats', adminGuard, (req, res) => {
  const db = readDb()
  const orders = db.orders || []
  const paid = orders.filter((o) => o.status === 'paid')
  const codes = db.codes || []
  const events = db.events || []
  const funnel = {}
  for (const e of events) funnel[e.name] = (funnel[e.name] || 0) + 1
  res.json({
    tests: db.tests.length,
    published: db.tests.filter((t) => t.status === 'published').length,
    views: db.tests.reduce((s, t) => s + (t.views || 0), 0),
    starts: db.tests.reduce((s, t) => s + (t.starts || 0), 0),
    unlocks: db.tests.reduce((s, t) => s + (t.unlocks || 0), 0),
    revenue: paid.reduce((s, o) => s + (o.amount || 0), 0),
    paidOrders: paid.length,
    totalOrders: orders.length,
    codesTotal: codes.length,
    codesUsed: codes.filter((c) => c.used).length,
    funnel,
  })
})

app.get('/api/admin/settings', adminGuard, (req, res) => {
  const db = readDb()
  // 密码同样打码：前端从不读这个字段，没必要把明文回传
  const mask = (s) => ({
    ...s,
    adminPassword: s.adminPassword ? '***' : '',
    ai: { ...s.ai, apiKey: s.ai.apiKey ? '***' : '' },
  })
  res.json({ settings: mask(db.settings), hasKey: Boolean(db.settings.ai.apiKey) })
})

app.put('/api/admin/settings', adminGuard, (req, res) => {
  const { siteName, adminPassword, ai } = req.body || {}
  const out = mutate((db) => {
    if (siteName) db.settings.siteName = siteName
    if (adminPassword && adminPassword !== '***') db.settings.adminPassword = adminPassword
    if (ai) {
      if (ai.baseUrl) db.settings.ai.baseUrl = ai.baseUrl
      if (ai.model) db.settings.ai.model = ai.model
      if (ai.apiKey && ai.apiKey !== '***') db.settings.ai.apiKey = ai.apiKey
    }
    return {
      ...db.settings,
      adminPassword: db.settings.adminPassword ? '***' : '',
      ai: { ...db.settings.ai, apiKey: db.settings.ai.apiKey ? '***' : '' },
    }
  })
  res.json({ settings: out })
})

/* ---------------- 诊断：确认网关是否透传 gzip ---------------- */

app.get('/api/_diag/gzip', (req, res) => {
  const body = zlib.gzipSync(Buffer.from('GZIP_OK'))
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Content-Encoding', 'gzip')
  res.setHeader('Cache-Control', 'no-store')
  res.end(body)
})

/* ---------------- static ---------------- */

// 线上网关在新加坡：单次往返约 1.9 秒，实测下行只有 30–50KB/s。
// 内联后的 index.html 约 273KB，裸传要 5–10 秒；gzip 后约 85KB，2 秒内可传完。
// 已用 /api/_diag/gzip 验证网关会正确透传 Content-Encoding，因此默认开启。
const ENABLE_GZIP = process.env.ENABLE_GZIP !== '0'

const dist = path.join(ROOT, 'dist')
if (fs.existsSync(dist)) {
  const indexPath = path.join(dist, 'index.html')
  let indexRaw = fs.readFileSync(indexPath)
  let indexGz = zlib.gzipSync(indexRaw, { level: 9 })

  // 带 hash 的产物可以长缓存
  app.use(
    express.static(dist, {
      index: false,
      setHeaders(res, filePath) {
        const base = path.basename(filePath)
        if (/[-.][A-Za-z0-9_]{8,}\.(js|css|woff2?|png|svg)$/.test(base)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        }
      },
    })
  )

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next()
    // 短缓存：1 分钟内重复打开直接读本地副本，省掉跨境的 1.9s 往返；
    // 时间压得比较短，是为了更新后用户能较快看到新版本。
    res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Vary', 'Accept-Encoding')
    if (ENABLE_GZIP && /\bgzip\b/i.test(req.headers['accept-encoding'] || '')) {
      res.setHeader('Content-Encoding', 'gzip')
      return res.end(indexGz)
    }
    res.end(indexRaw)
  })
}

app.use((err, req, res, next) => {
  console.error(err)
  res.status(500).json({ error: err.message || 'server error' })
})

app.listen(PORT, () => {
  console.log(`[psyche-lab] api listening on http://127.0.0.1:${PORT}`)
  console.log(`[psyche-lab] mode: ${isProd ? 'production' : 'development'}`)
  // 启动自检：确认 dist 是内联版本（单文件），否则说明构建没生效
  try {
    const html = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8')
    const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(0)
    const inlineOk = html.includes('<style>') && !/src="\/assets\//.test(html)
    console.log(
      `[psyche-lab] dist/index.html ${kb}KB | 内联:${inlineOk ? 'YES' : 'NO(构建未生效!)'} | gzip:${ENABLE_GZIP ? 'on' : 'off'}`
    )
  } catch {
    console.log('[psyche-lab] dist/index.html 缺失')
  }
})
