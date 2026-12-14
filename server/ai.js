import { uid } from './store.js'

const SCHEMA_DOC = `
你是一个心理测验设计专家。请输出一个严格符合以下 JSON Schema 的测试题库，不要输出任何解释文字、不要用 markdown 代码块包裹。

{
  "code": "英文小写标识，如 historian",
  "title": "测试标题，中文，10字以内",
  "subtitle": "一句话副标题，20字以内",
  "category": "分类，从 [人格类型, 亲密关系, 自我成长, 文化审美, 趣味风格, 身心状态] 中选一个",
  "description": "首页卡片上的一句话介绍，30字以内",
  "intro": "测试首页的介绍段落，60-100字，要有质感",
  "scoring": "dimension 或 type 或 sum",
  "dimensions": [],
  "questions": [],
  "results": []
}

三种计分模式的结构差异：

【dimension 维度模式】适合 MBTI 式人格测试。每个维度两个对立极点，选项分别指向某一极，最终每个维度取票数多的一极，拼接成结果编码。
dimensions 形如：
  [{ "key": "SP", "title": "能量指向", "left": { "code": "S", "label": "学斋向内型" }, "right": { "code": "P", "label": "公众向外型" } }]
必须正好 4 个维度，每个维度 left.code 和 right.code 是单个大写字母，4 个维度拼起来形成 4 位编码（如 SFOY）。
questions[].options[].score 形如 { "SP": "S" } —— 键是维度 key，值是所选极点的 code。
results 的 code 必须是 4 位编码（如 "SFOY"），必须覆盖全部 16 种组合。

【type 类型模式】适合"你是哪种动物/哪种人格"这类。每个选项给若干类型加分，总分最高的类型胜出。
dimensions 为 []。
questions[].options[].score 形如 { "FOX": 2, "OWL": 1 } —— 键是结果 code，值是加分数值。
results 的 code 为英文大写短词，数量 4-8 个。

【sum 总分模式】适合量表类（焦虑、压力、倦怠）。每个选项给总分加分，按总分落区间。
dimensions 为 []。
questions[].options[].score 形如 { "total": 2 }。
results 每项额外带 "min" 和 "max" 数值区间，按总分升序排列，区间要首尾相接覆盖 0 到满分。

通用要求：
- questions[].id 用 "q1" "q2" 递增；每题 2-4 个选项；选项文本 8-24 字，第一人称陈述。
- results 每项必须含：code、title（结果名，8字内）、subtitle（一句人设描述，15字内）、desc（120-180字的深度解析）、traits（4个标签词数组）、strengths（3-4条优势，每条10字内）、match（一个具象化的代表人物或意象，10字内）。
- results 每项还必须含结论页的三块深度文案：
  · base（底色，50-80字）：写这个结果「遵循的运行规则」，不是生理机制。可以用「你靠 X 确认 Y，所以 Z」这类因果句，
    但同一套测试里不要每条都套同一个句式——六条排在一起读会像模板。
    不要复述 desc，也不要重复 desc 里的句子。
    严禁出现这些词：大脑、神经、多巴胺、皮质醇、激素、递质、脑区、奖赏系统。
    反例：「大脑把社交信号当成奖励」→ 正例：「你需要外部的回应来确认自己的状态」。
  · trigger（开关，40-60字）：什么具体情境会把这个类型推到极端或失控。
  · prescription（成长处方，3 条）：数组，每项是 { "title": "建议标题，10字内", "text": "一句可执行的话，40-60字" }。必须是能当天就做的动作，不要写「多爱自己」这类空话。
- 全部中文文案要有文学质感和洞察力，避免空洞套话，避免"你很棒"这类无信息量的评价。
- 不要出现真实在世名人的负面评价。
`.trim()

const MODE_GUIDE = {
  dimension: '使用 dimension 维度模式，4 个维度，每个维度 2 个极点，共 16 种结果，题目 24-32 道，每个维度均衡出题。',
  type: '使用 type 类型模式，5-8 种结果类型，题目 12-18 道。',
  sum: '使用 sum 总分模式，4-5 个分数区间结果，题目 15-20 道，每题选项按严重程度递增给分。',
}

export function buildMessages(spec) {
  const { topic, mode = 'type', count = 14, category = '', extra = '' } = spec
  const guide = MODE_GUIDE[mode] || MODE_GUIDE.type
  const user = [
    `请设计一个心理测试，主题是：「${topic}」`,
    category ? `归入分类：${category}` : '',
    guide,
    `题目数量约 ${count} 道。`,
    extra ? `额外要求：${extra}` : '',
    '',
    SCHEMA_DOC,
  ]
    .filter(Boolean)
    .join('\n')
  return [
    { role: 'system', content: '你是资深心理测量量表设计者，输出必须是合法 JSON。' },
    { role: 'user', content: user },
  ]
}

export async function callLLM(ai, messages, opts = {}) {
  if (!ai?.apiKey) {
    const err = new Error('还没有配置 AI 接口密钥。请到后台「AI 设置」填写 Base URL、API Key 和模型名。')
    err.code = 'NO_KEY'
    throw err
  }
  const { jsonMode = true, temperature = 0.8, maxTokens = 8000 } = opts
  const base = (ai.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '')
  const body = {
    model: ai.model || 'deepseek-chat',
    messages,
    temperature,
    max_tokens: maxTokens,
  }
  if (jsonMode) body.response_format = { type: 'json_object' }

  const resp = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ai.apiKey}`,
    },
    body: JSON.stringify(body),
  })
  if (!resp.ok) {
    const text = await resp.text().catch(() => '')
    throw new Error(`AI 接口返回 ${resp.status}：${text.slice(0, 300)}`)
  }
  const data = await resp.json()
  const content = data?.choices?.[0]?.message?.content
  if (!content) throw new Error('AI 返回内容为空')
  return content
}

/** 输出被 max_tokens 截断时，尽可能救回前面的完整部分 */
function repairTruncated(s) {
  const cuts = []
  let inStr = false
  let esc = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '}' || c === ']') cuts.push(i)
  }
  const closersFor = (stack) =>
    stack
      .slice()
      .reverse()
      .map((c) => (c === '{' ? '}' : ']'))
      .join('')

  for (let k = cuts.length - 1; k >= Math.max(0, cuts.length - 80); k--) {
    const head = s.slice(0, cuts[k] + 1)
    const stack = []
    let is = false
    let es = false
    let ok = true
    for (let i = 0; i < head.length; i++) {
      const c = head[i]
      if (is) {
        if (es) es = false
        else if (c === '\\') es = true
        else if (c === '"') is = false
        continue
      }
      if (c === '"') is = true
      else if (c === '{' || c === '[') stack.push(c)
      else if (c === '}' || c === ']') stack.pop()
    }
    if (is) continue
    try {
      return { data: JSON.parse(head + closersFor(stack)), partial: true }
    } catch {
      ok = false
    }
    if (!ok) continue
  }
  return null
}

export function extractJson(text) {
  let s = String(text).trim()
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return JSON.parse(s)
  } catch {}
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(s.slice(start, end + 1))
    } catch {}
    const salvaged = repairTruncated(s.slice(start))
    if (salvaged) return salvaged.data
  }
  throw new Error('AI 返回的不是合法 JSON')
}

/** 带截断标记的解析，供导入用 */
export function extractJsonSafe(text) {
  let s = String(text).trim()
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return { data: JSON.parse(s), partial: false }
  } catch {}
  const start = s.indexOf('{')
  if (start >= 0) {
    const body = s.slice(start)
    const end = body.lastIndexOf('}')
    if (end > 0) {
      try {
        return { data: JSON.parse(body.slice(0, end + 1)), partial: false }
      } catch {}
    }
    const salvaged = repairTruncated(body)
    if (salvaged) return salvaged
  }
  throw new Error('AI 返回的不是合法 JSON')
}

const CATEGORIES = ['人格类型', '亲密关系', '自我成长', '文化审美', '趣味风格', '身心状态']

/* ---- 宽容取值：外部 AI 的字段名千奇百怪，能认的都认 ---- */

const pick = (o, keys) => {
  if (!o || typeof o !== 'object') return undefined
  for (const k of keys) {
    const v = o[k]
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

const str = (v) => (v === undefined || v === null ? '' : String(v).trim())

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const arr = (v) => {
  if (Array.isArray(v)) return v.map(str).filter(Boolean).slice(0, 8)
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(/[、,，/|;；\n]/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 8)
  }
  return []
}

/**
 * 成长处方的归一化。外部 AI 会给出各种形状：
 *   [{title,text}] / ["一句话"] / [["标题","正文"]] / { 标题: "正文" } / "标题：正文" 多行文本
 */
function rxOf(v) {
  const one = (item) => {
    if (Array.isArray(item)) return { title: str(item[0]), text: str(item[1]) }
    if (item && typeof item === 'object') {
      const title = str(pick(item, ['title', 'name', 'label', 'head', 'heading']))
      const text = str(pick(item, ['text', 'desc', 'description', 'body', 'content', 'detail', 'advice']))
      if (title || text) return { title, text }
      const [k, val] = Object.entries(item)[0] || []
      return { title: str(k), text: str(val) }
    }
    const s = str(item)
    // 「标题：正文」或「标题 —— 正文」
    const m = s.match(/^(.{2,18}?)\s*[:：—\-]{1,2}\s*(.+)$/)
    if (m) return { title: m[1].trim(), text: m[2].trim() }
    return { title: '', text: s }
  }

  let list = []
  if (Array.isArray(v)) list = v
  else if (v && typeof v === 'object') list = Object.entries(v).map(([k, val]) => [k, val])
  else if (typeof v === 'string' && v.trim()) {
    list = v
      .split(/\n+/)
      .map((x) => x.replace(/^\s*(?:\d+[.、)]|[-*·])\s*/, '').trim())
      .filter(Boolean)
  }

  return list
    .map(one)
    .filter((x) => x.text || x.title)
    .slice(0, 5)
    .map((x) => ({ title: x.title.slice(0, 24), text: x.text }))
}

/** 数组或对象映射都能吃；对象映射时把键记到 __key */
function listOf(v) {  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined)
  if (v && typeof v === 'object') {
    return Object.entries(v).map(([k, item]) => {
      if (item && typeof item === 'object') return { __key: k, ...item }
      return { __key: k, text: str(item), title: str(item) }
    })
  }
  return []
}

export function normalizeTest(raw) {
  raw = raw && typeof raw === 'object' ? raw : {}

  const scoringRaw = str(pick(raw, ['scoring', 'scoringMode', 'mode', 'scoreType'])).toLowerCase()
  const scoring = ['dimension', 'type', 'sum'].includes(scoringRaw) ? scoringRaw : 'type'

  const questions = listOf(raw.questions || raw.items || raw.quiz).map((q, i) => {
    if (typeof q !== 'object') {
      return { id: `q${i + 1}`, text: str(q), options: [] }
    }
    const rawOpts = q.options || q.choices || q.answers || q.opts || q.items
    const options = listOf(rawOpts).map((o) => {
      if (typeof o !== 'object') return { text: str(o), score: {} }
      const rawScore = pick(o, ['score', 'scores', 'points', 'weights', 'add', 'value', 'weight'])
      let score
      if (rawScore && typeof rawScore === 'object' && !Array.isArray(rawScore)) score = rawScore
      else if (scoring === 'sum') score = { total: num(rawScore) }
      else score = {}
      return { text: str(pick(o, ['text', 'label', 'option', 'content', 'value', 'title'])), score }
    })
    return {
      id: str(pick(q, ['id', 'key', 'no', 'index'])) || str(q.__key) || `q${i + 1}`,
      text: str(pick(q, ['text', 'stem', 'question', 'title', 'content', 'body', 'q', 'desc'])),
      options,
    }
  })

  const results = listOf(raw.results || raw.outcomes || raw.types).map((r, i) => {
    if (typeof r !== 'object') return { code: `R${i + 1}`, title: str(r), subtitle: '', desc: '', traits: [], strengths: [], match: '', base: '', trigger: '', prescription: [] }
    const code = str(pick(r, ['code', 'key', 'id', 'type', 'value', 'slug'])) || str(r.__key) || `R${i + 1}`
    return {
      code: code.toUpperCase(),
      title: str(pick(r, ['title', 'name', 'label', 'result'])),
      subtitle: str(pick(r, ['subtitle', 'tagline', 'sub', 'summary'])),
      desc: str(pick(r, ['desc', 'description', 'detail', 'body', 'text', 'content'])),
      traits: arr(pick(r, ['traits', 'tags', 'keywords', 'features'])),
      strengths: arr(pick(r, ['strengths', 'advantages', 'pros', 'plus'])),
      match: str(pick(r, ['match', 'example', 'figure', 'symbol', 'image'])),
      base: str(pick(r, ['base', 'baseColor', 'core', 'mechanism', 'essence', 'bottom'])),
      trigger: str(pick(r, ['trigger', 'switch', 'triggerPoint', 'hotButton', 'provoke'])),
      prescription: rxOf(pick(r, ['prescription', 'prescriptions', 'rx', 'advice', 'tips', 'suggestions', 'growth'])),
      ...(scoring === 'sum'
        ? {
            min: num(pick(r, ['min', 'from', 'start', 'low'])),
            max: num(pick(r, ['max', 'to', 'end', 'high'])),
          }
        : {}),
    }
  })

  const dimensions = listOf(raw.dimensions || raw.dims || raw.axes).map((d, i) => {
    if (typeof d !== 'object') return { key: `D${i + 1}`, title: '', left: { code: '', label: '' }, right: { code: '', label: '' } }
    const leftRaw = d.left || d.a || d.poleA || d.first || d['1']
    const rightRaw = d.right || d.b || d.poleB || d.second || d['2']
    const pole = (p) =>
      p && typeof p === 'object'
        ? { code: str(pick(p, ['code', 'key', 'letter', 'id'])), label: str(pick(p, ['label', 'name', 'title', 'desc'])) }
        : { code: str(p), label: '' }
    return {
      key: str(pick(d, ['key', 'id', 'code', 'name'])) || str(d.__key) || `D${i + 1}`,
      title: str(pick(d, ['title', 'name', 'label'])),
      left: pole(leftRaw),
      right: pole(rightRaw),
    }
  })

  const catRaw = str(pick(raw, ['category', 'cat', 'group']))
  const title = str(pick(raw, ['title', 'name', 'testTitle']))

  return {
    id: uid('t'),
    code: (str(raw.code) || `test${Date.now().toString(36)}`).toLowerCase().replace(/[^a-z0-9_-]/g, ''),
    title: title || '未命名测试',
    subtitle: str(pick(raw, ['subtitle', 'tagline', 'sub'])),
    category: CATEGORIES.includes(catRaw) ? catRaw : '人格类型',
    description: str(pick(raw, ['description', 'desc', 'summary'])),
    intro: str(pick(raw, ['intro', 'introduction', 'description', 'desc'])),
    scoring,
    dimensions,
    questions,
    results,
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
}

export async function generateTest(ai, spec) {
  const content = await callLLM(ai, buildMessages(spec))
  const raw = extractJson(content)
  return normalizeTest(raw)
}

/* =========================================================
   导入：把外部 AI 生成的任意格式内容，转成结构化题库
   ========================================================= */

const IMPORT_GUIDE = `
你现在是一个「题库结构化转换器」。用户会给你一段由别的 AI 生成的心理测试内容，
格式可能是 Markdown、纯文本、半结构化列表，或者残缺的 JSON。

你的任务是把它转换成下面这个严格的 JSON 结构，并且**补齐原文缺失的结构性字段**。

【最重要的一条：补计分映射】
外部内容通常只写了题干和选项文字，不会写 score。
你必须自己推断并补上——这是本次转换的核心价值：
- dimension 模式：判断每个选项指向哪个维度的哪一极，写成 { "维度key": "极点字母" }
- type 模式：判断每个选项支持哪些结果类型，写成 { "结果code": 分值 }，
  最贴合的给 2 分，次要的给 1 分，不相关的不要写
- sum 模式：按选项的严重程度 / 正向程度递增给分，写成 { "total": 分值 }

【其余规则】
1. 原文已有的文案（题干、选项、结果标题、描述）必须原样保留，不要改写、不要润色、不要增删。
2. 只有原文缺的字段才补写：subtitle、description、intro、traits、strengths、match、base、trigger、prescription。
   补写要贴着原文的语气和内容走，不要编造与原文矛盾的信息。
3. 选项数量不统一时保持原样，不要强行补成一样多。
4. 原文没有明确结果类型时，按内容归纳出 4-8 个结果，并确保每个结果都能被某些选项命中。
5. 原文题目超过 30 道时全部保留，但把 results 的 desc 压到 100 字以内，保证输出完整不截断。
6. 只输出 JSON，不要 markdown 代码块，不要任何解释文字。

【结论页三块深度文案，每个结果都要有】
- base（底色，50-80字）：写这个结果「遵循的运行规则」，不是生理机制。可以用「你靠 X 确认 Y，所以 Z」这类因果句，
  但同一套测试里不要每条都套同一个句式——六条排在一起读会像模板。
  原文已经有类似描述时不要复制原句，要换角度写因果——描述讲「你是什么样」，底色讲「你为什么这样」。
  严禁出现：大脑、神经、多巴胺、皮质醇、激素、递质、脑区、奖赏系统。
  反例：「大脑把社交信号当成奖励」→ 正例：「你需要外部的回应来确认自己的状态」。
- trigger（开关，40-60字）：什么具体情境会把这个类型推到极端。要写具体场景，不要写抽象概括。
- prescription（成长处方，3 条）：数组，每项 { "title": "10字内", "text": "40-60字" }。
  必须是能当天就做的动作，不要写「多爱自己」「学会放下」这类空话。

【硬性要求，违反了这次转换就作废】
- 原文有几道题，questions 数组就必须有几项，一道都不许少、不许合并。
- 题干字段名必须叫 text，不许写成 stem / question / title / content。
- 选项字段名必须叫 text，分值字段名必须叫 score。
- 结果编码字段名必须叫 code，值用英文大写短词，不要用中文。
`.trim()

export function buildImportMessages(raw, hint = {}) {
  const { mode = '', category = '' } = hint
  const head = [
    '请把下面这段内容转换成结构化题库 JSON。',
    mode ? `计分结构必须使用：${mode}` : '计分结构由你根据内容判断，选最合适的一种。',
    category ? `分类固定为：${category}` : '',
    '',
    SCHEMA_DOC,
    '',
    IMPORT_GUIDE,
    '',
    '===== 待转换的原始内容 =====',
    raw,
  ]
    .filter(Boolean)
    .join('\n')

  return [
    { role: 'system', content: '你是题库结构化转换器，只输出合法 JSON，不输出任何解释。' },
    { role: 'user', content: head },
  ]
}

/** 尝试直接把文本当成 JSON 解析，成功且像题库就返回对象，否则 null */
export function parseLoose(raw) {
  const text = String(raw || '').trim()
  if (!text) return null
  if (!/^[[{]/.test(text) && !text.includes('```')) return null
  try {
    const obj = extractJson(text)
    if (obj && (Array.isArray(obj.questions) || Array.isArray(obj.results))) return obj
  } catch {}
  return null
}

/** 结构体检：返回人能看懂的问题清单 */
export function validateTest(test) {
  const issues = []
  const qs = test.questions || []
  const rs = test.results || []

  if (!test.title || test.title === '未命名测试') issues.push('没有解析出测试标题')
  if (!qs.length) issues.push('没有解析出任何题目')
  if (!rs.length) issues.push('没有解析出任何结果')

  const noText = qs.filter((q) => !q.text).length
  if (noText) issues.push(`有 ${noText} 道题题干为空`)

  const thin = qs.filter((q) => (q.options || []).length < 2).length
  if (thin) issues.push(`有 ${thin} 道题的选项少于 2 个，无法作答`)

  if (test.scoring === 'dimension') {
    const dims = test.dimensions || []
    if (dims.length !== 4) issues.push(`维度模式需要 4 个维度，当前解析出 ${dims.length} 个`)
    if (dims.length === 4 && dims.every((d) => d.left?.code && d.right?.code)) {
      let combos = ['']
      for (const d of dims) combos = combos.flatMap((c) => [c + d.left.code, c + d.right.code])
      const have = new Set(rs.map((r) => r.code))
      const missing = combos.filter((c) => !have.has(c))
      if (missing.length) issues.push(`结果未覆盖全部 16 种组合，缺少 ${missing.length} 个：${missing.slice(0, 8).join('、')}`)
    }
    let bad = 0
    for (const q of qs) {
      for (const o of q.options || []) {
        for (const d of dims) {
          if (!o.score || o.score[d.key] === undefined) bad++
        }
      }
    }
    if (bad) issues.push(`有 ${bad} 处选项缺少维度指向，这些选项不会计分`)
  }

  if (test.scoring === 'type') {
    const codes = new Set(rs.map((r) => r.code))
    const unknown = new Set()
    let empty = 0
    for (const q of qs) {
      for (const o of q.options || []) {
        const keys = Object.keys(o.score || {}).filter((k) => Number(o.score[k]) > 0)
        if (!keys.length) empty++
        keys.forEach((k) => {
          if (!codes.has(k)) unknown.add(k)
        })
      }
    }
    if (empty) issues.push(`有 ${empty} 个选项没有任何加分，选中它等于弃权`)
    if (unknown.size) issues.push(`选项里出现了不存在的结果编码：${[...unknown].join('、')}`)
  }

  if (test.scoring === 'sum') {
    const sorted = rs.map((r) => ({ code: r.code, min: r.min, max: r.max })).sort((a, b) => a.min - b.min)
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].min > sorted[i - 1].max + 1) {
        issues.push(`分数区间有缺口：${sorted[i - 1].max} → ${sorted[i].min}`)
      }
      if (sorted[i].min <= sorted[i - 1].max) {
        issues.push(`分数区间重叠：${sorted[i - 1].code} 与 ${sorted[i].code}`)
      }
    }
    const full = qs.reduce((s, q) => s + Math.max(0, ...(q.options || []).map((o) => Number(o.score?.total) || 0)), 0)
    const top = sorted.length ? sorted[sorted.length - 1].max : 0
    if (full && top && top !== full) issues.push(`最高区间上限 ${top} 与实际满分 ${full} 不一致`)
  }

  return issues
}

/** 能自动修的毛病就地修掉，返回修复说明 */
export function repairTest(test) {
  const fixes = []
  const rs = test.results || []
  const codes = new Set(rs.map((r) => r.code))

  if (test.scoring === 'type') {
    // 先看整体匹配率：如果一条都对不上，说明是结果编码错了，此时不该清空选项
    let hits = 0
    let total = 0
    for (const q of test.questions || []) {
      for (const o of q.options || []) {
        for (const k of Object.keys(o.score || {})) {
          total++
          if (codes.has(String(k).trim().toUpperCase())) hits++
        }
      }
    }

    if (total > 0 && hits === 0) {
      fixes.push('选项里的编码和结果编码完全对不上，已保留原样，请在编辑器里核对结果编码')
    } else {
      const dropped = new Set()
      for (const q of test.questions || []) {
        for (const o of q.options || []) {
          const next = {}
          for (const [k, v] of Object.entries(o.score || {})) {
            const key = String(k).trim().toUpperCase()
            if (codes.has(key)) next[key] = num(v)
            else dropped.add(String(k))
          }
          o.score = next
        }
      }
      if (dropped.size) fixes.push(`已丢弃 ${dropped.size} 个不存在的结果编码：${[...dropped].join('、')}`)
    }
  }

  if (test.scoring === 'dimension') {
    const dims = test.dimensions || []
    let cased = 0
    let dropped = 0
    for (const q of test.questions || []) {
      for (const o of q.options || []) {
        for (const d of dims) {
          const v = o.score?.[d.key]
          if (v === undefined) continue
          const s = String(v).trim().toUpperCase()
          if (s === d.left.code || s === d.right.code) {
            if (o.score[d.key] !== s) cased++
            o.score[d.key] = s
          } else {
            // 认不出来就删掉，交给结构体检报错，不替用户瞎猜
            delete o.score[d.key]
            dropped++
          }
        }
      }
    }
    if (cased) fixes.push(`已统一 ${cased} 处维度指向的大小写`)
    if (dropped) fixes.push(`已清理 ${dropped} 处无法识别的维度指向`)
  }

  // 结果编码统一大写、去空
  test.results = rs.filter((r) => r.code).map((r) => ({ ...r, code: String(r.code).toUpperCase() }))

  return fixes
}

/** 粗略数一下原文里有几道题，用来核对 AI 有没有漏 */
export function guessQuestionCount(raw) {
  const lines = String(raw || '').split(/\r?\n/)
  let n = 0
  for (const line of lines) {
    if (/^\s*(?:\d{1,2}[.、)）]|[（(]\d{1,2}[）)])\s*\S/.test(line)) n++
  }
  return n
}

export async function importTest(ai, raw, hint = {}) {
  const text = String(raw || '')
  const MAX = 26000
  const clipped = text.length > MAX ? text.slice(0, MAX) : text
  const messages = buildImportMessages(clipped, hint)

  // 关键：导入场景必须关掉 response_format。
  // 开了 json_object 之后模型会显著偷工减料（实测 3 道题只输出 1 道），
  // 关掉后能完整输出，代价是偶发非法 JSON，所以留一次带 json 模式的重试。
  let parsed
  let partial = false
  try {
    const content = await callLLM(ai, messages, { jsonMode: false, temperature: 0.4 })
    const r = extractJsonSafe(content)
    parsed = r.data
    partial = r.partial
  } catch {
    const content = await callLLM(ai, messages, { jsonMode: true, temperature: 0.4 })
    parsed = extractJson(content)
  }

  const test = normalizeTest(parsed)
  const fixes = repairTest(test)
  if (partial) fixes.push('输出长度触顶被截断，只导入了前面完整的一部分，建议把原文拆成两次导入')
  return { test, fixes, truncated: text.length > MAX }
}
