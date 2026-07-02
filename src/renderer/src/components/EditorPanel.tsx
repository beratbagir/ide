import { useEffect, useRef, useState } from 'react'
import { EditorView as CMEditor, basicSetup } from 'codemirror'
import { EditorState, type Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { oneDark } from '@codemirror/theme-one-dark'
import { MergeView } from '@codemirror/merge'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'

/** App'ten gelen açma isteği — seq her istekte artar. */
export interface EditorRequest {
  seq: number
  kind: 'file' | 'diff'
  /** kind=file: açılacak dosyanın mutlak yolu. */
  path?: string
  /** kind=diff: worktree kökü + görev başlığı. */
  worktreePath?: string
  title?: string
}

interface Props {
  request: EditorRequest | null
  visible: boolean
}

const DIFF_TAB = '::diff'

function basename(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p
}

function langFor(path: string): Extension[] {
  const name = path.toLowerCase()
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) {
    return [javascript({ typescript: /\.tsx?$/.test(name), jsx: /\.(tsx|jsx)$/.test(name) })]
  }
  if (name.endsWith('.json')) return [json()]
  if (name.endsWith('.css')) return [css()]
  if (/\.(html?|xml|svg)$/.test(name)) return [html()]
  if (/\.(md|markdown)$/.test(name)) return [markdown()]
  if (name.endsWith('.py')) return [python()]
  return []
}

const fullHeight = CMEditor.theme({
  '&': { height: '100%' },
  '.cm-scroller': { overflow: 'auto' }
})

export function EditorPanel({ request, visible }: Props): JSX.Element {
  const [tabs, setTabs] = useState<{ path: string; name: string }[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const [diffCtx, setDiffCtx] = useState<{ wt: string; title: string } | null>(null)
  const [diffFiles, setDiffFiles] = useState<string[]>([])
  const [diffFile, setDiffFile] = useState<string | null>(null)

  const docsRef = useRef(new Map<string, string>())
  const cmHost = useRef<HTMLDivElement>(null)
  const mergeHost = useRef<HTMLDivElement>(null)
  const lastSeq = useRef(0)

  const saveFile = async (path: string): Promise<void> => {
    const content = docsRef.current.get(path)
    if (content == null) return
    const res = await window.api.fsWrite(path, content)
    if (!res.ok) window.alert(`Kaydedilemedi:\n${res.error}`)
    else setDirty((m) => ({ ...m, [path]: false }))
  }

  const openFile = async (path: string): Promise<void> => {
    if (!docsRef.current.has(path)) {
      const res = await window.api.fsRead(path)
      if (!res.ok) {
        window.alert(res.error)
        return
      }
      docsRef.current.set(path, res.content ?? '')
      setTabs((prev) =>
        prev.some((t) => t.path === path) ? prev : [...prev, { path, name: basename(path) }]
      )
    }
    setActive(path)
  }

  const openDiff = async (wt: string, title: string): Promise<void> => {
    const files = await window.api.wtStatus(wt)
    setDiffCtx({ wt, title })
    setDiffFiles(files)
    setDiffFile(files[0] ?? null)
    setActive(DIFF_TAB)
  }

  const closeTab = (path: string): void => {
    if (dirty[path] && !window.confirm(`${basename(path)} kaydedilmemiş — yine de kapat?`)) return
    docsRef.current.delete(path)
    setDirty((m) => {
      const { [path]: _drop, ...rest } = m
      return rest
    })
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== path)
      setActive((a) => (a === path ? (next[next.length - 1]?.path ?? (diffCtx ? DIFF_TAB : null)) : a))
      return next
    })
  }

  const closeDiff = (): void => {
    setDiffCtx(null)
    setDiffFiles([])
    setDiffFile(null)
    setActive((a) => (a === DIFF_TAB ? (tabs[tabs.length - 1]?.path ?? null) : a))
  }

  // App'ten gelen istekleri işle.
  useEffect(() => {
    if (!request || request.seq === lastSeq.current) return
    lastSeq.current = request.seq
    if (request.kind === 'file' && request.path) void openFile(request.path)
    else if (request.kind === 'diff' && request.worktreePath) {
      void openDiff(request.worktreePath, request.title ?? '')
    }
  }, [request]) // eslint-disable-line react-hooks/exhaustive-deps

  // Aktif dosya için CodeMirror örneği.
  useEffect(() => {
    const host = cmHost.current
    if (!active || active === DIFF_TAB || !host) return
    const path = active
    const view = new CMEditor({
      parent: host,
      state: EditorState.create({
        doc: docsRef.current.get(path) ?? '',
        extensions: [
          basicSetup,
          oneDark,
          fullHeight,
          ...langFor(path),
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                void saveFile(path)
                return true
              }
            }
          ]),
          CMEditor.updateListener.of((u) => {
            if (u.docChanged) {
              docsRef.current.set(path, u.state.doc.toString())
              setDirty((m) => (m[path] ? m : { ...m, [path]: true }))
            }
          })
        ]
      })
    })
    view.focus()
    return () => view.destroy()
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  // Diff için MergeView (HEAD ↔ worktree, salt-okunur).
  useEffect(() => {
    const host = mergeHost.current
    if (active !== DIFF_TAB || !diffCtx || !diffFile || !host) return
    let disposed = false
    let mv: MergeView | null = null
    void (async () => {
      const [oldContent, newRes] = await Promise.all([
        window.api.gitShow(diffCtx.wt, diffFile),
        window.api.fsRead(`${diffCtx.wt}/${diffFile}`)
      ])
      if (disposed) return
      const shared = [basicSetup, oneDark, fullHeight, CMEditor.editable.of(false), ...langFor(diffFile)]
      mv = new MergeView({
        parent: host,
        a: { doc: oldContent, extensions: shared },
        b: { doc: newRes.ok ? (newRes.content ?? '') : `[okunamadı: ${newRes.error}]`, extensions: shared }
      })
    })()
    return () => {
      disposed = true
      mv?.destroy()
    }
  }, [active, diffCtx, diffFile])

  return (
    <div className="editor-view" style={{ display: visible ? 'flex' : 'none' }}>
      <div className="editor-tabs">
        {tabs.map((tab) => (
          <div
            key={tab.path}
            className={`editor-tab${active === tab.path ? ' editor-tab-active' : ''}`}
            title={tab.path}
            onClick={() => setActive(tab.path)}
          >
            <span>
              {tab.name}
              {dirty[tab.path] ? ' ●' : ''}
            </span>
            <button
              className="icon-btn"
              onClick={(e) => {
                e.stopPropagation()
                closeTab(tab.path)
              }}
            >
              ✕
            </button>
          </div>
        ))}
        {diffCtx && (
          <div
            className={`editor-tab editor-tab-diff${active === DIFF_TAB ? ' editor-tab-active' : ''}`}
            title={diffCtx.wt}
            onClick={() => setActive(DIFF_TAB)}
          >
            <span>± {diffCtx.title || 'Diff'}</span>
            <button
              className="icon-btn"
              onClick={(e) => {
                e.stopPropagation()
                closeDiff()
              }}
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {active && active !== DIFF_TAB && (
        <div className="editor-toolbar">
          <span className="project-path" title={active}>
            {active}
          </span>
          <button
            className="btn btn-primary"
            disabled={!dirty[active]}
            onClick={() => void saveFile(active)}
            title="Ctrl+S"
          >
            Kaydet
          </button>
        </div>
      )}

      <div className="editor-body">
        {active === DIFF_TAB ? (
          <div className="diff-layout">
            <div className="diff-files">
              <div className="git-wt-title">Değişen dosyalar ({diffFiles.length})</div>
              {diffFiles.length === 0 && <div className="git-empty">Değişiklik yok.</div>}
              {diffFiles.map((f) => (
                <div
                  key={f}
                  className={`diff-file-row${diffFile === f ? ' diff-file-active' : ''}`}
                  title={f}
                  onClick={() => setDiffFile(f)}
                >
                  {f}
                </div>
              ))}
            </div>
            <div className="diff-host" ref={mergeHost} key={`${diffCtx?.wt}:${diffFile}`} />
          </div>
        ) : active ? (
          <div className="cm-host" ref={cmHost} key={active} />
        ) : (
          <div className="editor-empty">
            Soldaki dosya ağacından bir dosya seç — ya da bir görevin ± Diff düğmesiyle
            değişiklikleri karşılaştır.
          </div>
        )}
      </div>
    </div>
  )
}
