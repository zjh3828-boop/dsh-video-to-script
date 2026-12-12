window.__ModuleLoader__.load({
  id: "dsh-video-to-script",
  factory(require) {
    const React = require('react')
    let ReactDOM = null
    try {
      ReactDOM = require('react-dom')
    } catch (error) {
      ReactDOM = null
    }
    const portalTarget = ReactDOM && typeof ReactDOM.createPortal === 'function'
      ? ReactDOM
      : ReactDOM && ReactDOM.default && typeof ReactDOM.default.createPortal === 'function'
        ? ReactDOM.default
        : null
    const h = React.createElement

// 视频转剧本 · 设置页与侧边栏面板
// 由 build-client.mjs 内联进 client.js；这里只用 React.createElement，不引第三方。

const VTS_API = '/api/video-to-script'

const RECOMMENDED = { sceneThreshold: 0.22, minFrames: 8, maxFrames: 18, frameMaxEdge: 800 }
const DENSE = { sceneThreshold: 0.22, minFrames: 12, maxFrames: 36, frameMaxEdge: 800 }

const vtsPanel = {
  value: false,
  listeners: new Set(),
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  },
  set(value) {
    if (this.value === value) return
    this.value = value
    this.listeners.forEach((listener) => listener())
  },
  toggle() {
    this.set(!this.value)
  },
}

let vtsOpenSettings = () => {}
let vtsPickDirectory = async () => null

const C = {
  text: 'var(--dsw-alias-label-primary)',
  dim: 'var(--dsw-alias-label-secondary)',
  line: 'var(--dsw-alias-border-l1)',
  line2: 'var(--dsw-alias-border-l2)',
  bg: 'var(--dsw-alias-bg-base)',
  layer1: 'var(--dsw-alias-bg-layer-1)',
  layer2: 'var(--dsw-alias-bg-layer-2)',
  brand: 'var(--dsw-alias-brand-primary)',
  inverse: 'var(--dsw-alias-label-primary-inverted, #ffffff)',
  success: 'var(--dsw-alias-state-success-primary)',
  warn: 'var(--dsw-alias-state-warn-primary)',
  error: 'var(--dsw-alias-state-error-primary)',
  idle: 'var(--dsw-alias-state-idle-primary)',
}

const S = {
  page: { padding: '20px 16px 40px', maxWidth: 920, margin: '0 auto', color: C.text, fontSize: 13.5 },
  head: { display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 18 },
  title: { fontSize: 17, fontWeight: 600, lineHeight: '24px' },
  sub: { fontSize: 12.5, color: C.dim, marginTop: 4, lineHeight: '19px' },
  section: { marginTop: 22 },
  sectionTitle: { fontSize: 13, fontWeight: 600, color: C.text, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 },
  card: { background: C.layer1, border: `1px solid ${C.line}`, borderRadius: 12, padding: '14px 16px' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  badge: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '2px 8px', borderRadius: 999, border: `1px solid ${C.line2}` },
  path: { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 11.5, color: C.dim, wordBreak: 'break-all', lineHeight: '17px', marginTop: 6 },
  hint: { fontSize: 11.5, color: C.dim, lineHeight: '18px', marginTop: 6 },
  button: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 8, color: C.text, cursor: 'pointer', fontSize: 12.5, padding: '5px 12px', whiteSpace: 'nowrap' },
  primary: { background: C.brand, border: `1px solid ${C.brand}`, borderRadius: 8, color: C.inverse, cursor: 'pointer', fontSize: 12.5, padding: '6px 14px', fontWeight: 600, whiteSpace: 'nowrap' },
  link: { background: 'transparent', border: 'none', color: C.brand, cursor: 'pointer', fontSize: 12.5, padding: 0 },
  field: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 },
  label: { fontSize: 12.5, color: C.dim },
  input: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 8, padding: '7px 10px', color: C.text, fontSize: 13, width: '100%', boxSizing: 'border-box' },
  textarea: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 8, padding: '8px 10px', color: C.text, fontSize: 13, width: '100%', boxSizing: 'border-box', minHeight: 64, resize: 'vertical' },
  project: { padding: '12px 0', borderTop: `1px solid ${C.line}` },
  notice: { fontSize: 12.5, color: C.warn, marginTop: 10, lineHeight: '19px' },
  dot: (color) => ({ width: 8, height: 8, borderRadius: 999, background: color, flex: '0 0 auto' }),
  bar: { height: 6, borderRadius: 999, background: C.layer2, overflow: 'hidden', marginTop: 8 },
  barFill: (ratio) => ({ width: `${Math.max(0, Math.min(1, ratio)) * 100}%`, height: '100%', background: C.brand }),
}

function VtsIcon(props) {
  const size = props && props.size ? props.size : 16
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 128 128', 'aria-hidden': true, style: { flex: '0 0 auto' } },
    h('rect', { x: 4, y: 4, width: 120, height: 120, rx: 26, fill: C.brand }),
    h('rect', { x: 16, y: 26, width: 34, height: 76, rx: 6, fill: 'rgba(0,0,0,0.28)' }),
    h('path', { d: 'M33 52 L33 78 L52 65 Z', fill: C.inverse, opacity: 0.95 }),
    h('rect', { x: 60, y: 20, width: 52, height: 88, rx: 8, fill: '#ffffff', opacity: 0.95 }),
    h('rect', { x: 68, y: 32, width: 36, height: 6, rx: 3, fill: C.brand }),
    h('rect', { x: 68, y: 48, width: 36, height: 5, rx: 2.5, fill: '#9db4d8' }),
    h('rect', { x: 68, y: 59, width: 36, height: 5, rx: 2.5, fill: '#9db4d8' }),
    h('rect', { x: 68, y: 70, width: 26, height: 5, rx: 2.5, fill: '#9db4d8' }),
  )
}

function StatusBadge(props) {
  const color = props.ok ? C.success : props.running ? C.warn : C.error
  const text = props.ok ? '已就绪' : props.running ? '安装中…' : '未安装'
  return h('span', { style: S.badge }, h('span', { style: S.dot(color) }), text)
}

async function vtsFetch(path, body) {
  const options = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET', headers: { accept: 'application/json' } }
  const response = await fetch(VTS_API + path, options)
  if (response.status === 404) {
    throw new Error('面板接口没注册上（HTTP 404）：重启一次 DSH 即可；还不行就看 %DSH_HOME%\\video-to-script\\routes.log。')
  }
  if (response.status === 401) {
    throw new Error('面板接口要求登录态（HTTP 401）：请在这个 DSH 窗口里打开面板，不要用外部浏览器直接访问。')
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.ok === false) throw new Error(data.message || `HTTP ${response.status}`)
  return data
}

function DepCard(props) {
  const { dep, running, busy, onInstall, onReopen, kicker, fallback, hint, allowReinstall } = props
  const ok = dep && dep.ok
  const showReopen = ok && allowReinstall !== false
  return h(
    'div',
    { style: S.card },
    h('div', { style: S.row },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('span', { style: { fontWeight: 600, fontSize: 13 } }, kicker),
        h(StatusBadge, { ok, running }),
      ),
      ok && !showReopen
        ? null
        : h('button', {
          type: 'button',
          style: busy || running ? { ...S.button, opacity: 0.5, cursor: 'default' } : S.link,
          disabled: busy || running,
          onClick: () => (ok ? onReopen && onReopen() : onInstall()),
        }, ok ? '重新安装' : '立即安装'),
    ),
    h('div', { style: { marginTop: 8, fontSize: 12, color: C.dim, lineHeight: '18px' } }, ok ? fallback : (hint || '')),
    dep && dep.path ? h('div', { style: S.path }, dep.path) : null,
    dep && dep.version ? h('div', { style: S.path }, dep.version) : null,
  )
}

function ProjectCard(props) {
  const { project, onReveal, onRun, busy, job } = props
  const ready = project.ready || { episodes: project.episodes, withFrames: 0, withTranscript: 0, withScript: 0 }
  const runningThis = job && job.root === project.root && !job.finishedAt
  return h('div', { style: S.project },
    h('div', { style: S.row },
      h('div', { style: { minWidth: 0 } },
        h('div', { style: { fontWeight: 600, fontSize: 13 } }, project.name),
        h('div', { style: { fontSize: 12, color: C.dim, marginTop: 3 } },
          `${ready.episodes} 集 · 抽帧 ${ready.withFrames}/${ready.episodes} · 转写 ${ready.withTranscript}/${ready.episodes} · 剧本 ${ready.withScript}/${ready.episodes}${project.exported ? ' · 已导出' : ''}`),
        h('div', { style: S.path }, project.root),
      ),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' } },
        h('button', { type: 'button', style: S.button, onClick: () => onReveal(project.root) }, '打开目录'),
        h('button', { type: 'button', style: S.button, disabled: Boolean(runningThis), onClick: () => onRun(project.root, 'media') }, '抽音轨+抽帧'),
        h('button', { type: 'button', style: S.button, disabled: Boolean(runningThis), onClick: () => onRun(project.root, 'transcribe') }, '逐句转写'),
        h('button', { type: 'button', style: S.button, disabled: Boolean(runningThis), onClick: () => onRun(project.root, 'export') }, '导出交付物'),
      ),
    ),
    runningThis && job.total
      ? h('div', null,
        h('div', { style: S.hint }, `${job.kind === 'media' ? '正在抽帧' : job.kind === 'transcribe' ? '正在转写' : '正在导出'}：第 ${job.current || job.done} 集 / 共 ${job.total} 集`),
        h('div', { style: S.bar }, h('div', { style: S.barFill(job.total ? job.done / job.total : 0) })))
      : null,
  )
}

function VtsPanel() {
  const [snapshot, setSnapshot] = React.useState(null)
  const [error, setError] = React.useState('')
  const [toast, setToast] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [draft, setDraft] = React.useState(null)
  const [form, setForm] = React.useState({ name: '', source: '', only: '', outputRoot: '' })
  const [creating, setCreating] = React.useState(false)
  const polling = React.useRef(null)

  const load = React.useCallback(async () => {
    try {
      const data = await vtsFetch('/status')
      setSnapshot(data)
      setError('')
      setDraft((current) => current || { ...data.settings, hotwordsText: (data.settings.hotwords || []).join(' ') })
      setForm((current) => ({ ...current, outputRoot: current.outputRoot || data.outputRoot || '' }))
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }, [])

  React.useEffect(() => {
    load()
    polling.current = setInterval(load, 4000)
    return () => clearInterval(polling.current)
  }, [load])

  const flash = (message) => {
    setToast(message)
    setTimeout(() => setToast(''), 4000)
  }

  const deps = (snapshot && snapshot.deps) || {}
  const job = snapshot && snapshot.job
  const installing = (snapshot && snapshot.installing) || []
  const running = (target) => installing.some((item) => item.target === target)

  const pick = async (key) => {
    try {
      const dir = await vtsPickDirectory()
      if (!dir) return
      setForm((current) => ({ ...current, [key]: dir }))
      if (key === 'outputRoot') setDraft((current) => ({ ...(current || {}), outputRoot: dir }))
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const install = async (target, force) => {
    setBusy(target)
    try {
      await vtsFetch('/install', { target, force: Boolean(force) })
      flash('已开始安装，装完卡片会变绿')
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const reveal = async (target, create) => {
    try {
      const data = await vtsFetch('/reveal', { path: target, create: Boolean(create) })
      flash(`已打开：${data.path || target}`)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const createProject = async () => {
    setCreating(true)
    try {
      const data = await vtsFetch('/project', {
        name: form.name,
        source: form.source,
        only: form.only,
        outputRoot: form.outputRoot,
      })
      flash(`已创建「${data.name}」，共 ${data.episodes} 集`)
      setForm((current) => ({ ...current, name: '', source: '', only: '' }))
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setCreating(false)
    }
  }

  const run = async (root, step) => {
    try {
      await vtsFetch('/run', { root, step })
      flash(step === 'media' ? '开始抽音轨和关键帧' : step === 'transcribe' ? '开始逐句转写' : '开始导出')
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const save = async () => {
    if (!draft) return
    setBusy('save')
    try {
      const payload = { ...draft, hotwords: String(draft.hotwordsText || '').split(/[\s,，]+/).filter(Boolean) }
      const data = await vtsFetch('/settings', payload)
      setSnapshot(data)
      flash(`设置已保存：新建项目会放到 ${data.outputRoot || draft.outputRoot || '桌面\\视频转剧本'}；已有项目不搬家`)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const setDraftField = (key) => (event) => {
    const value = event && event.target ? (event.target.type === 'checkbox' ? event.target.checked : event.target.value) : event
    setDraft((current) => ({ ...(current || {}), [key]: value }))
  }
  const setFormField = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))

  const failed = snapshot && snapshot.provision
    ? ['ffmpeg', 'render', 'asr'].map((key) => snapshot.provision[key]).filter((item) => item && item.status === 'failed')
    : []

  return h('div', { style: S.page },
    h('div', { style: S.head },
      h(VtsIcon, { size: 34 }),
      h('div', { style: { minWidth: 0 } },
        h('div', { style: S.title }, '视频转剧本'),
        h('div', { style: S.sub }, 'ffmpeg 抽音轨与场景切帧 → FunASR 逐句转写 → 逐帧看画面对齐说话人 → 分集文字稿 / 分集剧本 / 剧本合集 docx / 剧集索引 xlsx'),
        h('div', { style: S.sub }, `插件版本 ${(snapshot && snapshot.version) || '—'}　·　依赖、抽帧、转写、导出都能在这一页点完`),
      ),
    ),

    error ? h('div', { style: { ...S.notice, color: C.error } }, error) : null,
    toast ? h('div', { style: { ...S.notice, color: C.success } }, toast) : null,

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle }, '运行环境'),
      h('div', { style: S.grid },
        h(DepCard, {
          kicker: 'ffmpeg',
          dep: deps.ffmpeg,
          running: running('ffmpeg'),
          busy: busy === 'ffmpeg',
          onInstall: () => install('ffmpeg', true),
          onReopen: () => install('ffmpeg', true),
          fallback: '抽音轨、抽关键帧都靠它',
          hint: '缺它就抽不了音轨和帧，装好约 200MB',
        }),
        h(DepCard, {
          kicker: 'python-docx / openpyxl',
          dep: deps.python,
          running: running('render'),
          busy: busy === 'render',
          onInstall: () => install('render', true),
          onReopen: () => install('render', true),
          fallback: '生成剧本合集.docx 与剧集索引.xlsx',
          hint: '缺它导不出 docx/xlsx，装好约 10MB',
        }),
        h(DepCard, {
          kicker: 'FunASR',
          dep: deps.asr,
          running: running('asr'),
          busy: busy === 'asr',
          onInstall: () => install('asr', false),
          allowReinstall: false,
          fallback: 'Paraformer-Large + FSMN-VAD + CT-Punc，句级时间戳',
          hint: '缺它转不了文字，torch CPU 约 3-5GB，十分钟上下',
        }),
      ),
      failed.length
        ? failed.map((item, index) => h('div', { key: index, style: { ...S.notice, color: C.error } },
          `上次安装失败：${String(item.detail || '').slice(0, 400)}`))
        : null,
    ),

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle }, '新建项目'),
      h('div', { style: S.card },
        h('div', { style: S.field },
          h('span', { style: S.label }, '视频位置（一集一个文件的文件夹，或单个视频文件）'),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('input', { style: S.input, value: form.source, onChange: setFormField('source'), placeholder: 'D:\\剧\\第1-70集' }),
            h('button', { type: 'button', style: S.button, onClick: () => pick('source') }, '选择文件夹'),
          ),
        ),
        h('div', { style: S.grid },
          h('div', { style: S.field },
            h('span', { style: S.label }, '剧名（也是项目目录名，留空用文件夹名）'),
            h('input', { style: S.input, value: form.name, onChange: setFormField('name'), placeholder: '这个反派我不当了' }),
          ),
          h('div', { style: S.field },
            h('span', { style: S.label }, '只做部分集（可选，如 5-10 或 1,3,7；留空全做）'),
            h('input', { style: S.input, value: form.only, onChange: setFormField('only'), placeholder: '5-10' }),
          ),
        ),
        h('div', { style: S.row },
          h('div', { style: S.hint }, `项目会建在：${form.outputRoot || (snapshot && snapshot.outputRoot) || '桌面\\视频转剧本'}`),
          h('button', {
            type: 'button',
            style: creating ? { ...S.primary, opacity: 0.6 } : S.primary,
            disabled: creating,
            onClick: createProject,
          }, creating ? '创建中…' : '创建项目'),
        ),
      ),
      h('div', { style: S.hint }, '建好以后在下面的项目里点「抽音轨+抽帧」「逐句转写」；分集剧本要读画面，得回到对话里让 agent 逐帧看（面板只负责机械活）。'),
    ),

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle }, '项目', h('span', { style: { color: C.dim, fontWeight: 400 } }, snapshot ? `新建项目会放到：${snapshot.outputRoot}` : '')),
      h('div', { style: S.hint }, '下面卡片的路径是项目实际所在位置，改「交付根目录」只影响以后新建的项目，已有的不会搬。'),
      h('div', { style: S.card },
        snapshot && snapshot.projects && snapshot.projects.length
          ? snapshot.projects.map((project) => h(ProjectCard, {
            key: project.root,
            project,
            job,
            onReveal: reveal,
            onRun: run,
            busy,
          }))
          : h('div', { style: { fontSize: 12.5, color: C.dim, lineHeight: '19px' } }, '还没有项目，用上面的「新建项目」建一个。'),
        h('div', { style: { marginTop: 12 } },
          h('button', { type: 'button', style: S.button, onClick: () => reveal(snapshot ? snapshot.outputRoot : '', true) }, '打开新建项目的位置'),
        ),
      ),
    ),

    draft
      ? h('div', { style: S.section },
        h('div', { style: S.sectionTitle }, '设置', h('button', {
          type: 'button',
          style: S.link,
          onClick: () => setDraft((current) => ({ ...(current || {}), ...RECOMMENDED })),
        }, '恢复规范值（8–18）'), h('button', {
          type: 'button',
          style: S.link,
          onClick: () => setDraft((current) => ({ ...(current || {}), ...DENSE })),
        }, '密集模式（12–36）')),
        h('div', { style: S.card },
          h('div', { style: S.field },
            h('span', { style: S.label }, '交付根目录（留空 = 桌面\\视频转剧本）'),
            h('div', { style: { display: 'flex', gap: 8 } },
              h('input', { style: S.input, value: draft.outputRoot || '', onChange: setDraftField('outputRoot'), placeholder: '%USERPROFILE%\\Desktop\\视频转剧本' }),
              h('button', { type: 'button', style: S.button, onClick: () => pick('outputRoot') }, '选择目录'),
            ),
          ),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 } },
            h('div', { style: S.field },
              h('span', { style: S.label }, '场景切换阈值（推荐 0.22）'),
              h('input', { style: S.input, type: 'number', step: '0.01', min: '0.01', max: '1', value: draft.sceneThreshold, onChange: setDraftField('sceneThreshold') }),
              h('span', { style: S.hint }, '越大切点越少；同一场景被切成好几段就调大'),
            ),
            h('div', { style: S.field },
              h('span', { style: S.label }, '每集最少帧数（规范 8）'),
              h('input', { style: S.input, type: 'number', min: '1', value: draft.minFrames, onChange: setDraftField('minFrames') }),
              h('span', { style: S.hint }, '镜头少的集按均匀间隔补到这么多帧'),
            ),
            h('div', { style: S.field },
              h('span', { style: S.label }, '每集最多帧数（规范 18）'),
              h('input', { style: S.input, type: 'number', min: '1', value: draft.maxFrames, onChange: setDraftField('maxFrames') }),
              h('span', { style: S.hint }, '这部剧 100 秒实测 57 个切点：36 帧覆盖约 6 成，想要每个切点都看就填 57'),
            ),
            h('div', { style: S.field },
              h('span', { style: S.label }, '关键帧最长边（推荐 800 像素）'),
              h('input', { style: S.input, type: 'number', min: '64', value: draft.frameMaxEdge, onChange: setDraftField('frameMaxEdge') }),
              h('span', { style: S.hint }, '画面识别的清晰度；太小看不清脸，太大占空间'),
            ),
          ),
          h('div', { style: S.field },
            h('span', { style: S.label }, '热词表（人名、地名、专有名词，空格或逗号分隔）'),
            h('textarea', {
              style: S.textarea,
              value: draft.hotwordsText != null ? draft.hotwordsText : (draft.hotwords || []).join(' '),
              onChange: setDraftField('hotwordsText'),
              placeholder: '周念 陈瑾 小七 江城',
            }),
            h('span', { style: S.hint }, '先在这里填好角色名和地名，转写时优先按这些词认，能明显减少同音错字（比如「陈瑾」被写成「沉瑾」）。'),
          ),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 8 } },
            h('input', { type: 'checkbox', checked: draft.autoInstall !== false, onChange: setDraftField('autoInstall') }),
            '缺 ffmpeg / python-docx 时自动安装',
          ),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 14 } },
            h('input', { type: 'checkbox', checked: draft.autoInstallAsr !== false, onChange: setDraftField('autoInstallAsr') }),
            '缺 FunASR 时第一次转写自动安装（约 3-5GB）',
          ),
          h('div', { style: S.row },
            h('span', { style: { fontSize: 12, color: C.dim } }, toast || ''),
            h('button', { type: 'button', style: busy === 'save' ? { ...S.primary, opacity: 0.6 } : S.primary, onClick: save, disabled: busy === 'save' }, busy === 'save' ? '保存中…' : '保存设置'),
          ),
        ),
        h('div', { style: S.hint }, `这些设置就是写进 ${(snapshot && snapshot.settingsPath) || 'settings.json'} 的内容，不用手工改文件；交付根目录只是其中一项（产物放哪），跟这个设置文件不是一回事。`),
      )
      : null,

    h('div', { style: { marginTop: 22, fontSize: 11.5, color: C.dim, lineHeight: '18px' } },
      '左侧边栏按钮打开同一个面板；建项目、抽帧、转写、导出都在这里点。分集剧本需要读画面，回到对话里说「把第 X 集写成剧本」即可。'),
  )
}

function VtsSettingsSection(props) {
  return h(VtsPanel, { close: props && props.close })
}

function VtsSettingsIcon(props) {
  return h(VtsIcon, { size: (props && props.size) || 16 })
}

function VtsSidebarAction(props) {
  const [open, setOpen] = React.useState(vtsPanel.value)
  React.useEffect(() => vtsPanel.subscribe(() => setOpen(vtsPanel.value)), [])
  const wide = Boolean(props && props.wide)
  return h('button', {
    type: 'button',
    title: '视频转剧本',
    'aria-label': '视频转剧本',
    'aria-pressed': open,
    onClick: () => {
      const canPortal = typeof document !== 'undefined' && document.body
      if (canPortal) vtsPanel.toggle()
      else vtsOpenSettings()
    },
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: wide ? 'flex-start' : 'center',
      gap: 8,
      width: '100%',
      background: open ? C.layer2 : 'transparent',
      border: 'none',
      borderRadius: 8,
      padding: wide ? '6px 8px' : '6px',
      cursor: 'pointer',
      color: open ? C.text : C.dim,
      fontSize: 13,
    },
  },
  h(VtsIcon, { size: 16 }),
  wide ? h('span', { style: { whiteSpace: 'nowrap' } }, '视频转剧本') : null)
}

function VtsOverlay() {
  const [open, setOpen] = React.useState(vtsPanel.value)
  React.useEffect(() => vtsPanel.subscribe(() => setOpen(vtsPanel.value)), [])
  React.useEffect(() => {
    if (!open || typeof window.addEventListener !== 'function') return undefined
    const onKey = (event) => {
      if (event && event.key === 'Escape') vtsPanel.set(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  const node = h('div', {
    onClick: (event) => {
      if (event.target === event.currentTarget) vtsPanel.set(false)
    },
    style: {
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh',
      boxSizing: 'border-box', background: C.bg, zIndex: 2147483000, pointerEvents: 'auto', overflow: 'auto', padding: 0,
    },
  },
  h('div', { style: { width: '100%', minHeight: '100%', background: C.bg, color: C.text } },
    h('div', {
      style: {
        position: 'sticky', top: 0, zIndex: 1, display: 'flex', justifyContent: 'space-between',
        alignItems: 'center', padding: '10px 16px', background: C.bg, borderBottom: `1px solid ${C.line}`,
      },
    },
    h('button', {
      type: 'button',
      onClick: () => vtsPanel.set(false),
      style: { background: 'transparent', border: `1px solid ${C.line2}`, borderRadius: 8, color: C.dim, cursor: 'pointer', fontSize: 12.5, padding: '5px 12px' },
    }, '← 关闭面板'),
    h('button', {
      type: 'button',
      onClick: () => {
        vtsPanel.set(false)
        vtsOpenSettings()
      },
      style: { background: 'transparent', border: 'none', color: C.brand, cursor: 'pointer', fontSize: 12.5 },
    }, '去设置里看')),
    h(VtsPanel)),
  )
  if (typeof document !== 'undefined' && document.body && portalTarget && typeof portalTarget.createPortal === 'function') {
    return portalTarget.createPortal(node, document.body)
  }
  return node
}


    return {
      inject: ['slots'],
      apply(ctx) {
        vtsOpenSettings = () => {
          try {
            if (ctx.layout && typeof ctx.layout.selectPanel === 'function') ctx.layout.selectPanel('settings')
          } catch (error) {
            /* 面板打不开就算了 */
          }
        }

        vtsPickDirectory = async () => {
          try {
            const service = (ctx.get && ctx.get('uiWorkspace')) || ctx.uiWorkspace
            if (service && typeof service.pickDirectory === 'function') return await service.pickDirectory()
          } catch (error) {
            /* 选不了就手动填 */
          }
          return null
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'video-to-script',
          order: 41,
          label: '视频转剧本',
        }, VtsSettingsSection))

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'video-to-script',
          order: 41,
        }, VtsSettingsIcon))

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'video-to-script-entry',
          order: 41,
          label: '视频转剧本',
        }, VtsSidebarAction))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'video-to-script-overlay',
          order: 41,
        }, VtsOverlay))
      },
    }
  },
})
