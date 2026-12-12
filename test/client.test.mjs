import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

/**
 * 客户端冒烟：在 vm 里跑真正要发的 client.js，用假 React 和假 ctx
 * 验证 loader 契约、四个槽的注册，以及组件首屏渲染不抛错。
 */

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function loadBundle() {
  let captured = null
  const sandbox = {
    window: { __ModuleLoader__: { load: (spec) => { captured = spec } } },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox)
  assert.ok(captured, 'client.js 没有调用 window.__ModuleLoader__.load')
  return captured
}

function reactShim() {
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useCallback: (fn) => fn,
    Fragment: 'Fragment',
  }
}

function loadModule() {
  const spec = loadBundle()
  assert.equal(spec.id, 'dsh-video-to-script')
  const React = reactShim()
  const module = spec.factory((name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  })
  return { spec, module }
}

test('client.js 的 id 跟包名一致，factory 返回 inject + apply', () => {
  const { module } = loadModule()
  assert.ok(module)
  // vm 里造出来的数组原型跟本进程不同，先摊平再比
  assert.deepEqual([...module.inject], ['slots'])
  assert.equal(typeof module.apply, 'function')
})

test('apply 注册四个槽：设置页、设置页图标、侧边栏、浮层', () => {
  const { module } = loadModule()
  const registered = []
  const injected = []
  const ctx = {
    get: () => undefined,
    layout: { selectPanel: () => {} },
    slots: {
      inject: (name, factory) => {
        injected.push(name)
        return factory()
      },
      register: (options, component) => {
        registered.push({ options, component })
        return () => {}
      },
    },
  }
  module.apply(ctx)
  assert.deepEqual(injected, ['settings.section', 'settings.section.icon', 'sidebar.footer.action', 'shell.overlay'])
  const byName = Object.fromEntries(registered.map((item) => [item.options.name, item]))
  assert.equal(byName['settings.section'].options.id, 'video-to-script')
  assert.equal(byName['settings.section'].options.label, '视频转剧本')
  assert.equal(byName['settings.section.icon'].options.id, 'video-to-script')
  assert.equal(byName['sidebar.footer.action'].options.id, 'video-to-script-entry')
  assert.equal(byName['sidebar.footer.action'].options.label, '视频转剧本')
  assert.equal(byName['shell.overlay'].options.id, 'video-to-script-overlay')
  for (const item of registered) assert.equal(typeof item.component, 'function')
})

test('首屏渲染不抛错：图标、设置页、侧边栏、浮层', () => {
  const { module } = loadModule()
  const registered = []
  module.apply({
    get: () => undefined,
    layout: { selectPanel: () => {} },
    slots: {
      inject: (_name, factory) => factory(),
      register: (options, component) => {
        registered.push({ options, component })
        return () => {}
      },
    },
  })
  const byName = Object.fromEntries(registered.map((item) => [item.options.name, item]))
  assert.doesNotThrow(() => byName['settings.section.icon'].component({ size: 16 }))
  assert.doesNotThrow(() => byName['settings.section'].component({ close: () => {} }))
  assert.doesNotThrow(() => byName['sidebar.footer.action'].component({ wide: true }))
  assert.doesNotThrow(() => byName['sidebar.footer.action'].component({ wide: false }))
  assert.equal(byName['shell.overlay'].component(), null, '浮层默认关闭，应渲染 null')
})
