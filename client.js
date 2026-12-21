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

const NORMAL = { sceneThreshold: 0.22, minFrames: 8, maxFrames: 18, frameMaxEdge: 800 }
const DENSE = { sceneThreshold: 0.22, minFrames: 12, maxFrames: 36, frameMaxEdge: 800 }
const NUMBER_KEYS = ['sceneThreshold', 'minFrames', 'maxFrames', 'frameMaxEdge']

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
  page: { padding: '16px 16px 32px', maxWidth: 880, margin: '0 auto', color: C.text, fontSize: 13.5 },
  head: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 },
  title: { fontSize: 16, fontWeight: 600 },
  section: { marginTop: 18 },
  sectionTitle: { fontSize: 12.5, fontWeight: 600, color: C.dim, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
  card: { background: C.layer1, border: `1px solid ${C.line}`, borderRadius: 10, padding: '12px 14px' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  hint: { fontSize: 11.5, color: C.dim },
  button: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 7, color: C.text, cursor: 'pointer', fontSize: 12.5, padding: '4px 10px', whiteSpace: 'nowrap' },
  primary: { background: C.brand, border: `1px solid ${C.brand}`, borderRadius: 7, color: C.inverse, cursor: 'pointer', fontSize: 12.5, padding: '5px 14px', fontWeight: 600, whiteSpace: 'nowrap' },
  link: { background: 'transparent', border: 'none', color: C.brand, cursor: 'pointer', fontSize: 12, padding: 0 },
  label: { fontSize: 11.5, color: C.dim, marginBottom: 4, display: 'block' },
  input: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 7, padding: '6px 9px', color: C.text, fontSize: 13, width: '100%', boxSizing: 'border-box' },
  project: { padding: '10px 0', borderTop: `1px solid ${C.line}` },
  notice: { fontSize: 12.5, color: C.warn, marginTop: 8, lineHeight: '18px' },
  dot: (color) => ({ width: 7, height: 7, borderRadius: 999, background: color, flex: '0 0 auto' }),
  chip: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, padding: '2px 8px', borderRadius: 999, border: `1px solid ${C.line2}`, color: C.dim },
  bar: { height: 4, borderRadius: 999, background: C.layer2, overflow: 'hidden', marginTop: 6 },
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

async function vtsFetch(path, body) {
  const options = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET', headers: { accept: 'application/json' } }
  const response = await fetch(VTS_API + path, options)
  if (response.status === 404) throw new Error('面板接口没注册上（404）：重启 DSH 再试。')
  if (response.status === 401) throw new Error('面板接口要登录态（401）：在 DSH 窗口里打开面板。')
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.ok === false) throw new Error(data.message || `HTTP ${response.status}`)
  return data
}

function EnvChips(props) {
  const { deps, installing, onInstall } = props
  const items = [
    ['ffmpeg', 'ffmpeg', deps.ffmpeg],
    ['python', 'docx', deps.python],
    ['asr', 'FunASR', deps.asr],
  ]
  return h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
    items.map(([key, label, dep]) => {
      const ok = dep && dep.ok
      const busy = installing.some((item) => item.target === key || (key === 'python' && item.target === 'render'))
      return h('button', {
        key,
        type: 'button',
        title: dep && dep.path ? dep.path : '点击安装',
        disabled: busy,
        onClick: () => { if (!ok && !busy) onInstall(key) },
        style: { ...S.chip, cursor: ok || busy ? 'default' : 'pointer', borderColor: ok ? C.line2 : C.warn },
      },
      h('span', { style: S.dot(ok ? C.success : busy ? C.warn : C.error) }),
      `${label}${ok ? '' : busy ? ' 安装中' : ' 未装'}`)
    }),
  )
}

function ProjectCard(props) {
  const { project, onReveal, onRun, onDelete, job } = props
  const [confirming, setConfirming] = React.useState(false)
  const ready = project.ready || { episodes: project.episodes, withFrames: 0, withTranscript: 0, withScript: 0 }
  const runningThis = job && job.root === project.root && !job.finishedAt
  return h('div', { style: S.project },
    h('div', { style: S.row },
      h('div', { style: { minWidth: 0 } },
        h('div', { style: { fontWeight: 600 } }, project.name),
        h('div', { style: { fontSize: 12, color: C.dim, marginTop: 2 } },
          `${ready.episodes} 集　抽帧 ${ready.withFrames}　转写 ${ready.withTranscript}　剧本 ${ready.withScript}${project.exported ? '　已导出' : ''}`),
        h('div', { style: { fontSize: 11, color: C.dim, marginTop: 2, fontFamily: 'ui-monospace, Consolas, monospace', wordBreak: 'break-all' } }, project.root),
      ),
      confirming
        ? h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end' } },
          h('span', { style: { fontSize: 12, color: C.error } }, '删掉整个项目？'),
          h('button', {
            type: 'button',
            style: { ...S.button, borderColor: C.error, color: C.error },
            onClick: () => { setConfirming(false); onDelete(project) },
          }, '确认删除'),
          h('button', { type: 'button', style: S.button, onClick: () => setConfirming(false) }, '取消'),
        )
        : h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' } },
          h('button', { type: 'button', style: S.button, onClick: () => onReveal(project.root) }, '目录'),
          h('button', { type: 'button', style: { ...S.primary, padding: '4px 12px' }, disabled: Boolean(runningThis), onClick: () => onRun(project.root, 'all') }, runningThis ? '处理中…' : '开始'),
          h('button', { type: 'button', style: S.button, disabled: Boolean(runningThis), onClick: () => onRun(project.root, 'export') }, '导出'),
          h('button', { type: 'button', style: { ...S.button, color: C.error }, disabled: Boolean(runningThis), onClick: () => setConfirming(true) }, '删除'),
        ),
    ),
    runningThis && job.total
      ? h('div', null,
        h('div', { style: { ...S.hint, marginTop: 6 } }, `${job.phase || ({ media: '抽帧', transcribe: '转写', write: '写剧本', all: '处理', export: '导出' })[job.kind] || job.kind} ${job.done || 0}/${job.total} · 后台运行中，收起面板不影响`),
        h('div', { style: S.bar }, h('div', { style: S.barFill(job.total ? job.done / job.total : 0) })))
      : null,
    !runningThis && job && job.root === project.root && job.error
      ? h('div', { style: { fontSize: 12, color: C.error, marginTop: 6, lineHeight: '18px' } }, job.error)
      : null,
  )
}

function VtsPanel() {
  const [snapshot, setSnapshot] = React.useState(null)
  const [error, setError] = React.useState('')
  const [toast, setToast] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [draft, setDraft] = React.useState(null)
  const [form, setForm] = React.useState({ name: '', source: '', only: '', outputRoot: '', hotwords: '' })
  const [creating, setCreating] = React.useState(false)
  const [update, setUpdate] = React.useState(null)
  const [updating, setUpdating] = React.useState(false)
  const [engine, setEngine] = React.useState(null)
  const polling = React.useRef(null)
  const initialized = React.useRef(false)

  const load = React.useCallback(async () => {
    try {
      const data = await vtsFetch('/status')
      setSnapshot(data)
      setError('')
      setDraft((current) => current || {
        sceneThreshold: data.settings.sceneThreshold,
        minFrames: data.settings.minFrames,
        maxFrames: data.settings.maxFrames,
        frameMaxEdge: data.settings.frameMaxEdge,
      })
      if (!initialized.current) {
        initialized.current = true
        // 只在第一次打开时给交付路径一个默认值；之后用户删了什么就是什么，轮询不再回填。
        // 热词按项目单独填，绝不从上一个项目/全局设置里带过来。
        setForm((current) => ({ ...current, outputRoot: current.outputRoot || data.outputRoot || '' }))
      }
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
  const dirty = Boolean(draft && snapshot && NUMBER_KEYS.some((key) => Number(draft[key]) !== Number(snapshot.settings[key])))

  const pick = async (key) => {
    try {
      const dir = await vtsPickDirectory()
      if (!dir) return
      setForm((current) => ({ ...current, [key]: dir }))
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const install = async (target) => {
    setBusy(target)
    try {
      await vtsFetch('/install', { target, force: target !== 'asr' })
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const reveal = async (target) => {
    try {
      const data = await vtsFetch('/reveal', { path: target, create: false })
      flash(`已打开：${data.path || target}`)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const createProject = async () => {
    setCreating(true)
    try {
      const hotwords = String(form.hotwords || '').split(/[\s,，]+/).filter(Boolean)
      await vtsFetch('/settings', { ...draft, outputRoot: form.outputRoot })
      const data = await vtsFetch('/project', {
        name: form.name,
        source: form.source,
        only: form.only,
        outputRoot: form.outputRoot,
        hotwords,
      })
      flash(`已创建「${data.name}」，${data.episodes} 集`)
      setForm((current) => ({ ...current, name: '', source: '', only: '', hotwords: '' }))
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
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const remove = async (project) => {
    try {
      await vtsFetch('/delete', { root: project.root })
      flash(`已删除「${project.name}」`)
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const save = async () => {
    if (!draft) return
    setBusy('save')
    try {
      const data = await vtsFetch('/settings', { ...draft })
      setSnapshot(data)
      flash('设置已保存')
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  // 写剧本方式：点一下立刻变色并保存（跟下面的「保存设置」无关）
  const pickEngine = async (next) => {
    setEngine(next)
    setBusy('engine')
    try {
      const data = await vtsFetch('/settings', { writeEngine: next })
      setSnapshot(data)
      const saved = data && data.settings ? data.settings.writeEngine : next
      if (saved !== undefined && saved !== null) setEngine(saved)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const checkUpdates = async () => {
    setBusy('update')
    try {
      const data = await vtsFetch('/update-check', {})
      setUpdate(data)
      flash(data.message)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const runUpdate = async () => {
    setUpdating(true)
    try {
      const data = await vtsFetch('/update-apply', {})
      flash(data.message || '已更新')
      setUpdate(null)
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setUpdating(false)
    }
  }

  const setDraftField = (key) => (event) => {
    const value = event && event.target ? event.target.value : event
    setDraft((current) => ({ ...(current || {}), [key]: value }))
  }
  const setFormField = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))

  return h('div', { style: S.page },
    h('div', { style: S.head },
      h(VtsIcon, { size: 28 }),
      h('div', { style: S.title }, '视频转剧本'),
      snapshot ? h('span', { style: { fontSize: 11, color: C.dim } }, `v${snapshot.version || ''}`) : null,
      h('div', { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 } },
        update && update.behind && update.git
          ? h('button', { type: 'button', style: { ...S.primary, padding: '4px 10px' }, disabled: updating, onClick: runUpdate },
            updating ? '更新中…' : `更新到 v${update.remote}`)
          : null,
        h('button', { type: 'button', style: S.button, disabled: busy === 'update', onClick: checkUpdates },
          busy === 'update' ? '检查中…' : '检查更新'),
        h(EnvChips, { deps, installing, onInstall: install })),
    ),
    error ? h('div', {
      style: {
        ...S.notice, color: C.error, position: 'sticky', top: 0, zIndex: 2, background: C.bg,
        border: `1px solid ${C.error}`, borderRadius: 8, padding: '6px 10px', marginTop: 0, marginBottom: 10,
      },
    }, error) : null,

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle }, '新建项目'),
      h('div', { style: S.card },
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'end', marginBottom: 10 } },
          h('div', null,
            h('label', { style: S.label }, '视频文件夹'),
            h('input', { style: S.input, value: form.source, onChange: setFormField('source'), placeholder: '一集一个文件的文件夹，或单个视频' })),
          h('button', { type: 'button', style: S.button, onClick: () => pick('source') }, '选择'),
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 10, marginBottom: 10 } },
          h('div', null,
            h('label', { style: S.label }, '剧名'),
            h('input', { style: S.input, value: form.name, onChange: setFormField('name'), placeholder: '留空用文件夹名' })),
          h('div', null,
            h('label', { style: S.label }, '集数（留空 = 全部）'),
            h('input', { style: S.input, value: form.only, onChange: setFormField('only'), placeholder: '5-10' })),
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'end', marginBottom: 10 } },
          h('div', null,
            h('label', { style: S.label }, '交付路径'),
            h('input', { style: S.input, value: form.outputRoot, onChange: setFormField('outputRoot'), placeholder: '桌面\\视频转剧本' })),
          h('button', { type: 'button', style: S.button, onClick: () => pick('outputRoot') }, '选择'),
        ),
        h('div', { style: { marginBottom: 12 } },
          h('label', { style: S.label }, '热词（人名、地名，转写时优先认）'),
        h('input', { style: S.input, value: form.hotwords, onChange: setFormField('hotwords'), placeholder: '只填这部剧的人名、地名（可留空）' })),
        h('div', { style: S.row },
          h('span', { style: S.hint }, ''),
          h('button', {
            type: 'button',
            style: creating ? { ...S.primary, opacity: 0.6 } : S.primary,
            disabled: creating,
            onClick: createProject,
          }, creating ? '创建中…' : '创建项目'),
        ),
      ),
    ),

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle },
        h('span', null, '项目'),
        h('span', { style: { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 } },
          h('span', { style: { fontSize: 11.5, color: C.dim } }, '写剧本'),
          ['direct', 'agent'].map((value) => {
            const current = engine !== null ? engine : ((snapshot && snapshot.settings && snapshot.settings.writeEngine) || 'direct')
            const active = current === value
            return h('button', {
              key: value,
              type: 'button',
              'aria-pressed': active,
              style: active
                ? { ...S.button, background: C.brand, borderColor: C.brand, color: C.inverse, fontWeight: 600 }
                : busy === 'engine' ? { ...S.button, color: C.dim, opacity: 0.6 } : { ...S.button, color: C.dim },
              disabled: busy === 'engine',
              onClick: () => pickEngine(active ? '' : value),
            }, value === 'agent' ? 'Agent' : '直调')
          }),
          h('span', { style: { fontSize: 11.5, color: C.dim, marginLeft: 4 } },
            `当前：${(engine !== null ? engine : ((snapshot && snapshot.settings && snapshot.settings.writeEngine) || 'direct')) === 'agent' ? 'Agent' : '直调'}`)),
      ),
      h('div', { style: S.card },
        snapshot && snapshot.projects && snapshot.projects.length
          ? snapshot.projects.map((project) => h(ProjectCard, {
            key: project.root, project, job, onReveal: reveal, onRun: run, onDelete: remove,
          }))
          : h('div', { style: { fontSize: 12.5, color: C.dim } }, '还没有项目。'),
      ),
    ),

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle },
        h('span', null, '设置', dirty ? h('span', { style: { color: C.warn, marginLeft: 8, fontWeight: 400 } }, '● 未保存') : null),
        h('span', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
          h('button', { type: 'button', style: S.link, onClick: () => setDraft((c) => ({ ...(c || {}), ...NORMAL })) }, '规范 8-18'),
          h('button', { type: 'button', style: S.link, onClick: () => setDraft((c) => ({ ...(c || {}), ...DENSE })) }, '密集 12-36'),
          h('button', {
            type: 'button',
            style: busy === 'save' || !dirty ? { ...S.primary, opacity: 0.55 } : S.primary,
            disabled: busy === 'save' || !dirty,
            onClick: save,
          }, busy === 'save' ? '保存中…' : dirty ? '保存设置' : '已保存'),
        ),
      ),
    draft
      ? h('div', { style: S.card },
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 } },
            h('div', null,
              h('label', { style: S.label }, '切换阈值'),
              h('input', { style: S.input, type: 'number', step: '0.01', min: '0.01', max: '1', value: draft.sceneThreshold, onChange: setDraftField('sceneThreshold') })),
            h('div', null,
              h('label', { style: S.label }, '每集最少帧'),
              h('input', { style: S.input, type: 'number', min: '1', value: draft.minFrames, onChange: setDraftField('minFrames') })),
            h('div', null,
              h('label', { style: S.label }, '每集最多帧'),
              h('input', { style: S.input, type: 'number', min: '1', value: draft.maxFrames, onChange: setDraftField('maxFrames') })),
            h('div', null,
              h('label', { style: S.label }, '帧最长边'),
  h('input', { style: S.input, type: 'number', min: '64', value: draft.frameMaxEdge, onChange: setDraftField('frameMaxEdge') })),
  ),
  h('div', { style: { marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.line}`, color: C.dim, fontSize: 12, lineHeight: 1.75, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '4px 24px' } },
    h('div', null, h('b', { style: { color: C.text } }, '切换阈值（默认 0.22）'), '：画面换镜头的灵敏度。调大 → 切出的镜头少 → 关键帧少，写剧本能看的画面少；调小 → 镜头多、帧更多，能看清更多细节，但更慢、token 更多。'),
    h('div', null, h('b', { style: { color: C.text } }, '每集最少帧（默认 12）'), '：每集至少抽多少张关键帧，不够时均匀补帧。调大 → 画面覆盖更全、剧本细节更多，但更慢更费；调小 → 省钱但可能漏画面。'),
    h('div', null, h('b', { style: { color: C.text } }, '每集最多帧（默认 36）'), '：每集最多抽多少张，超过就删到上限。调大 → 保留更多镜头细节，但模型一次看图更多，更慢、更挤图片额度；调小 → 快，但可能漏关键镜头。'),
    h('div', null, h('b', { style: { color: C.text } }, '帧最长边（默认 800px）'), '：关键帧图片的最大边长。调大 → 人脸、文字、道具更清楚，但图更大、视觉 token 更多、更慢；调小 → 更快更省，但太低（如 300 以下）会看不清人物和表情。'),
    h('div', { style: { gridColumn: '1 / -1', marginTop: 4, color: C.warn } }, '这四项只影响「抽关键帧（画面）→ 写剧本」：画面看得准不准、快慢和 token 用量。台词转写（FunASR 语音识别）不受这四项影响；已抽过的帧不会自动重抽，改了要重新抽帧才生效。'),
  ),
  )
        : null,
    ),

    toast ? h('div', {
      style: {
        position: 'fixed', right: 20, bottom: 20, zIndex: 10, background: C.layer1, color: C.text,
        border: `1px solid ${C.line2}`, borderRadius: 8, padding: '8px 14px', fontSize: 12.5,
        boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
      },
    }, toast) : null,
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

/** 量聊天输入框（或主聊天栏）的中心 X，让进度胶囊对准聊天区域而不是整个窗口。 */
function vtsChatAnchorX() {
  try {
    if (typeof document === 'undefined' || typeof window === 'undefined' || typeof document.querySelectorAll !== 'function') return null
    const vw = window.innerWidth || 0
    const editables = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], input[placeholder]'))
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter(({ el, rect }) => rect && rect.width >= 220 && rect.height >= 18 && rect.left >= 0 && rect.right <= vw + 1
        && (el.tagName === 'TEXTAREA' || el.isContentEditable === true || /发消息|创建任务|输入消息|消息/.test(el.getAttribute('placeholder') || '')))
    if (editables.length) {
      editables.sort((a, b) => (b.rect.width * b.rect.height) - (a.rect.width * a.rect.height))
      const rect = editables[0].rect
      return rect.left + rect.width / 2
    }
    const main = document.querySelector('main')
    if (main) {
      const rect = main.getBoundingClientRect()
      if (rect && rect.width > 0 && rect.left >= 0) return rect.left + rect.width / 2
    }
  } catch {
    /* 量不到就退回窗口居中 */
  }
  return null
}

function VtsOverlay() {
  const [open, setOpen] = React.useState(vtsPanel.value)
  const [job, setJob] = React.useState(null)
  React.useEffect(() => vtsPanel.subscribe(() => setOpen(vtsPanel.value)), [])
  React.useEffect(() => {
    if (open) return undefined
    let alive = true
    const tick = async () => {
      try {
        const data = await vtsFetch('/status')
        if (alive) setJob(data.job || null)
      } catch {
        /* 面板收起时接口偶尔失败就等下一次轮询 */
      }
    }
    tick()
    const timer = setInterval(tick, 3000)
    const onResize = () => { tick() }
    window.addEventListener('resize', onResize)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('resize', onResize)
    }
  }, [open])
  React.useEffect(() => {
    if (!open || typeof window.addEventListener !== 'function') return undefined
    const onKey = (event) => {
      if (event && event.key === 'Escape') vtsPanel.set(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const portal = (node) => {
    if (typeof document !== 'undefined' && document.body && portalTarget && typeof portalTarget.createPortal === 'function') {
      return portalTarget.createPortal(node, document.body)
    }
    return node
  }

  if (!open) {
    if (!job) return null
    const finished = Boolean(job.finishedAt)
    if (finished) {
      const age = Date.now() - new Date(job.finishedAt).getTime()
      if (!Number.isFinite(age) || age > 20000) return null
    }
    const label = job.phase || ({ media: '抽帧', transcribe: '转写', write: '写剧本', all: '处理', export: '导出' })[job.kind] || job.kind
    const failed = Boolean(job.error)
    const ratio = job.total ? Math.min(1, (job.done || 0) / job.total) : 0
    const statusText = finished
      ? (failed ? '有集没写成' : (job.message || '已完成'))
      : `${label} ${job.done || 0}/${job.total}`
    const anchorX = vtsChatAnchorX()
    const pill = h('div', {
      role: 'button',
      tabIndex: 0,
      title: job.error || job.message || '',
      onClick: () => vtsPanel.set(true),
      onKeyDown: (event) => { if (event && (event.key === 'Enter' || event.key === ' ')) vtsPanel.set(true) },
      style: {
        position: 'fixed', top: 5, left: anchorX == null ? '50%' : anchorX, transform: 'translateX(-50%)', zIndex: 2147482999,
        height: 26, maxWidth: 'min(470px, 38vw)', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', gap: 7, padding: '0 12px',
        background: C.layer1, color: C.text,
        border: `1px solid ${failed ? C.error : finished ? C.success : C.line2}`, borderRadius: 999,
        boxShadow: '0 2px 8px rgba(0,0,0,0.12)', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap',
        WebkitAppRegion: 'no-drag', pointerEvents: 'auto', overflow: 'hidden',
      },
    },
    h('span', { style: S.dot(failed ? C.error : finished ? C.success : C.brand) }),
    h('span', { style: { fontWeight: 700, fontSize: 12, flexShrink: 0 } }, '视频转剧本'),
    job.name
      ? h('span', { style: { color: C.dim, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flexShrink: 1 } }, job.name)
      : null,
    h('span', { style: { fontWeight: 600, color: failed ? C.error : C.text, fontSize: 12, flexShrink: 0 } }, failed && finished ? '有集没写成' : finished ? '已完成' : `${label} ${job.done || 0}/${job.total}`),
    finished
      ? null
      : h('span', { style: { width: 52, height: 4, background: C.layer2, borderRadius: 999, overflow: 'hidden', display: 'inline-block', flexShrink: 0 } },
        h('span', { style: { display: 'block', width: `${ratio * 100}%`, height: '100%', background: C.brand } })),
    h('span', { style: { color: C.brand, fontSize: 11.5, flexShrink: 0 } }, '点开查看'))
    return portal(pill)
  }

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
    }, '← 收起（后台继续）'),
    h('button', {
      type: 'button',
      onClick: () => {
        vtsPanel.set(false)
        vtsOpenSettings()
      },
      style: { background: 'transparent', border: 'none', color: C.brand, cursor: 'pointer', fontSize: 12.5 },
    }, '设置')),
    h(VtsPanel)),
  )
  return portal(node)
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
