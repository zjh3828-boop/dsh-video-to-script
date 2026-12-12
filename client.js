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
  button: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 8, color: C.text, cursor: 'pointer', fontSize: 12.5, padding: '5px 12px' },
  primary: { background: C.brand, border: `1px solid ${C.brand}`, borderRadius: 8, color: C.inverse, cursor: 'pointer', fontSize: 12.5, padding: '6px 14px', fontWeight: 600 },
  link: { background: 'transparent', border: 'none', color: C.brand, cursor: 'pointer', fontSize: 12.5, padding: 0 },
  field: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 },
  label: { fontSize: 12.5, color: C.dim },
  input: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 8, padding: '7px 10px', color: C.text, fontSize: 13, width: '100%', boxSizing: 'border-box' },
  textarea: { background: C.bg, border: `1px solid ${C.line2}`, borderRadius: 8, padding: '8px 10px', color: C.text, fontSize: 13, width: '100%', boxSizing: 'border-box', minHeight: 64, resize: 'vertical' },
  project: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderTop: `1px solid ${C.line}` },
  notice: { fontSize: 12.5, color: C.warn, marginTop: 10, lineHeight: '19px' },
  dot: (color) => ({ width: 8, height: 8, borderRadius: 999, background: color, flex: '0 0 auto' }),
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
    throw new Error('面板接口没注册上（HTTP 404）：重启一次 DSH 即可；还不行就看 %DSH_HOME%\\video-to-script\\routes.log，或让我查 video_script_doctor 的「面板接口」一行。')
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
    h('div', { style: { marginTop: 8, fontSize: 12, color: C.dim, lineHeight: '18px' } }, ok ? fallback : (props.hint || '')),
    dep && dep.path ? h('div', { style: S.path }, dep.path) : null,
    dep && dep.version ? h('div', { style: S.path }, dep.version) : null,
  )
}

function ProjectRow(props) {
  const { project, onReveal } = props
  return h('div', { style: S.project },
    h('div', { style: { minWidth: 0 } },
      h('div', { style: { fontWeight: 600, fontSize: 13 } }, project.name),
      h('div', { style: { fontSize: 12, color: C.dim, marginTop: 3 } },
        `${project.episodes} 集 · 文字稿 ${project.transcripts} 集 · 剧本 ${project.scripts} 集${project.exported ? ' · 已导出' : ''}`),
      h('div', { style: S.path }, project.root),
    ),
    h('button', { type: 'button', style: S.button, onClick: () => onReveal(project.root) }, '打开目录'),
  )
}

function VtsPanel(props) {
  const [snapshot, setSnapshot] = React.useState(null)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [draft, setDraft] = React.useState(null)
  const [saved, setSaved] = React.useState('')
  const polling = React.useRef(null)

  const load = React.useCallback(async () => {
    try {
      const data = await vtsFetch('/status')
      setSnapshot(data)
      setError('')
      setDraft((current) => current || data.settings)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }, [])

  React.useEffect(() => {
    load()
    polling.current = setInterval(load, 4000)
    return () => clearInterval(polling.current)
  }, [load])

  const installing = (snapshot && snapshot.installing) || []
  const running = (target) => installing.some((item) => item.target === target)

  const install = async (target) => {
    setBusy(target)
    try {
      await vtsFetch('/install', { target, force: !(snapshot && snapshot.deps && snapshot.deps[target === 'render' ? 'python' : target] && snapshot.deps[target === 'render' ? 'python' : target].ok) })
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const reopen = async (target) => {
    setBusy(target)
    try {
      await vtsFetch('/install', { target, force: true })
      await load()
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const reveal = async (target, create) => {
    try {
      await vtsFetch('/reveal', { path: target, create: Boolean(create) })
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    }
  }

  const save = async () => {
    if (!draft) return
    setBusy('save')
    try {
      const payload = { ...draft, hotwords: String(draft.hotwordsText != null ? draft.hotwordsText : (draft.hotwords || []).join(' ')).split(/[\s,，]+/).filter(Boolean) }
      const data = await vtsFetch('/settings', payload)
      setSnapshot(data)
      setDraft(data.settings)
      setSaved('已保存')
      setTimeout(() => setSaved(''), 2000)
    } catch (err) {
      setError(String(err && err.message ? err.message : err))
    } finally {
      setBusy('')
    }
  }

  const set = (key) => (event) => {
    const value = event && event.target ? (event.target.type === 'checkbox' ? event.target.checked : event.target.value) : event
    setDraft((current) => ({ ...(current || {}), [key]: value }))
  }

  const deps = (snapshot && snapshot.deps) || {}
  const failed = snapshot && snapshot.provision
    ? ['ffmpeg', 'render', 'asr'].map((key) => snapshot.provision[key]).filter((item) => item && item.status === 'failed')
    : []

  return h('div', { style: S.page },
    h('div', { style: S.head },
      h(VtsIcon, { size: 34 }),
      h('div', { style: { minWidth: 0 } },
        h('div', { style: S.title }, '视频转剧本'),
        h('div', { style: S.sub },
          'ffmpeg 抽音轨与场景切帧 → FunASR 逐句转写 → 逐帧看画面对齐说话人 → 分集文字稿 / 分集剧本 / 剧本合集 docx / 剧集索引 xlsx。'),
        h('div', { style: S.sub }, `插件版本 ${(snapshot && snapshot.version) || '—'}　·　依赖不用手动装，缺什么这里点一下就装`),
      ),
    ),

    error ? h('div', { style: { ...S.notice, color: C.error } }, error) : null,

    h('div', { style: S.section },
      h('div', { style: S.sectionTitle }, '运行环境'),
      h('div', { style: S.grid },
        h(DepCard, {
          kicker: 'ffmpeg',
          dep: deps.ffmpeg,
          running: running('ffmpeg'),
          busy: busy === 'ffmpeg',
          onInstall: () => install('ffmpeg'),
          onReopen: () => reopen('ffmpeg'),
          fallback: '抽音轨、抽关键帧都靠它',
          hint: '缺它就抽不了音轨和帧，装好约 200MB',
        }),
        h(DepCard, {
          kicker: 'python-docx / openpyxl',
          dep: deps.python,
          running: running('render'),
          busy: busy === 'render',
          onInstall: () => install('render'),
          onReopen: () => reopen('render'),
          fallback: '生成剧本合集.docx 与剧集索引.xlsx',
          hint: '缺它导不出 docx/xlsx，装好约 10MB',
        }),
        h(DepCard, {
          kicker: 'FunASR',
          dep: deps.asr,
          running: running('asr'),
          busy: busy === 'asr',
          onInstall: () => install('asr'),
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
      h('div', { style: S.sectionTitle }, '项目', h('span', { style: { color: C.dim, fontWeight: 400 } }, snapshot ? snapshot.outputRoot : '')),
      h('div', { style: S.card },
        snapshot && snapshot.projects && snapshot.projects.length
          ? snapshot.projects.map((project) => h(ProjectRow, { key: project.root, project, onReveal: reveal }))
          : h('div', { style: { fontSize: 12.5, color: C.dim, lineHeight: '19px' } },
            '还没有项目。在对话里说「把 D:\\剧\\第1-70集 转成剧本，剧名《…》」，或直接调 video_script_init。'),
        h('div', { style: { marginTop: 12, display: 'flex', gap: 12, flexWrap: 'wrap' } },
          h('button', { type: 'button', style: S.button, onClick: () => reveal(snapshot ? snapshot.outputRoot : '', true) }, '打开交付目录'),
          h('button', { type: 'button', style: S.button, onClick: () => reveal(snapshot ? snapshot.settingsPath : '', true) }, '打开设置文件'),
        ),
      ),
    ),

    draft
      ? h('div', { style: S.section },
        h('div', { style: S.sectionTitle }, '设置'),
        h('div', { style: S.card },
          h('div', { style: S.field },
            h('span', { style: S.label }, '交付根目录（留空 = 桌面\\视频转剧本）'),
            h('input', { style: S.input, value: draft.outputRoot || '', onChange: set('outputRoot'), placeholder: '%USERPROFILE%\\Desktop\\视频转剧本' }),
          ),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 } },
            h('div', { style: S.field },
              h('span', { style: S.label }, '场景切换阈值（越大切点越少）'),
              h('input', { style: S.input, type: 'number', step: '0.01', min: '0.01', max: '1', value: draft.sceneThreshold, onChange: set('sceneThreshold') }),
            ),
            h('div', { style: S.field },
              h('span', { style: S.label }, '每集最少帧数'),
              h('input', { style: S.input, type: 'number', min: '1', value: draft.minFrames, onChange: set('minFrames') }),
            ),
            h('div', { style: S.field },
              h('span', { style: S.label }, '每集最多帧数'),
              h('input', { style: S.input, type: 'number', min: '1', value: draft.maxFrames, onChange: set('maxFrames') }),
            ),
            h('div', { style: S.field },
              h('span', { style: S.label }, '关键帧最长边（像素）'),
              h('input', { style: S.input, type: 'number', min: '64', value: draft.frameMaxEdge, onChange: set('frameMaxEdge') }),
            ),
          ),
          h('div', { style: S.field },
            h('span', { style: S.label }, '热词表（人名、地名、专有名词，空格或逗号分隔）'),
            h('textarea', {
              style: S.textarea,
              value: draft.hotwordsText != null ? draft.hotwordsText : (draft.hotwords || []).join(' '),
              onChange: set('hotwordsText'),
              placeholder: '百里夜 欧阳婉 叶梦星 系统任务',
            }),
          ),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 8 } },
            h('input', { type: 'checkbox', checked: draft.autoInstall !== false, onChange: set('autoInstall') }),
            '缺 ffmpeg / python-docx 时自动安装',
          ),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 14 } },
            h('input', { type: 'checkbox', checked: draft.autoInstallAsr !== false, onChange: set('autoInstallAsr') }),
            '缺 FunASR 时第一次转写自动安装（约 3-5GB）',
          ),
          h('div', { style: S.row },
            h('span', { style: { fontSize: 12, color: C.dim } }, saved),
            h('button', { type: 'button', style: busy === 'save' ? { ...S.primary, opacity: 0.6 } : S.primary, onClick: save, disabled: busy === 'save' }, busy === 'save' ? '保存中…' : '保存设置'),
          ),
        ),
      )
      : null,

    h('div', { style: { marginTop: 22, fontSize: 11.5, color: C.dim, lineHeight: '18px' } },
      `设置文件：${(snapshot && snapshot.settingsPath) || '—'}　·　左侧边栏按钮打开同一个面板；对话里说「转成剧本」即可开跑。`),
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
