import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'

interface Props {
  id: string
  cwd: string
  title: string
  /** Kabuk açıldıktan sonra otomatik çalıştırılacak komut (örn. bir görevin claude komutu). */
  autoCmd?: string
  focused: boolean
  onFocus: () => void
  onClose: () => void
}

const TERM_THEME = {
  background: '#181825',
  foreground: '#cdd6f4',
  cursor: '#f5e0dc',
  selectionBackground: '#45475a',
  black: '#45475a',
  red: '#f38ba8',
  green: '#a6e3a1',
  yellow: '#f9e2af',
  blue: '#89b4fa',
  magenta: '#cba6f7',
  cyan: '#94e2d5',
  white: '#bac2de',
  brightBlack: '#585b70',
  brightRed: '#f38ba8',
  brightGreen: '#a6e3a1',
  brightYellow: '#f9e2af',
  brightBlue: '#89b4fa',
  brightMagenta: '#cba6f7',
  brightCyan: '#94e2d5',
  brightWhite: '#a6adc8'
}

export function TerminalPane({
  id,
  cwd,
  title,
  autoCmd,
  focused,
  onFocus,
  onClose
}: Props): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new Terminal({
      fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      theme: TERM_THEME
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(container)
    fit.fit()
    termRef.current = term

    // pty'yi mevcut boyutla başlat, ardından veri akışını bağla.
    let autoCmdTimer: ReturnType<typeof setTimeout> | undefined
    void window.api.ptyCreate({ id, cwd, cols: term.cols, rows: term.rows }).then(() => {
      // Otomatik komut: kabuğun açılması için kısa bir pay bırak.
      if (autoCmd) {
        autoCmdTimer = setTimeout(() => window.api.ptyWrite(id, autoCmd + '\r'), 600)
      }
    })

    const dataDisposable = term.onData((data) => window.api.ptyWrite(id, data))

    const offData = window.api.onPtyData((payload) => {
      if (payload.id === id) term.write(payload.data)
    })

    const offExit = window.api.onPtyExit((payload) => {
      if (payload.id === id) {
        term.write(`\r\n\x1b[90m[oturum sonlandı — kod ${payload.exitCode}]\x1b[0m\r\n`)
      }
    })

    // Panel boyutu değişince terminali ve pty'yi yeniden boyutlandır.
    // Izgara gizliyken (Pano görünümü) boyut 0 olur — o durumda dokunma.
    const observer = new ResizeObserver(() => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        fit.fit()
        window.api.ptyResize(id, term.cols, term.rows)
      }
    })
    observer.observe(container)

    term.focus()

    return () => {
      if (autoCmdTimer) clearTimeout(autoCmdTimer)
      observer.disconnect()
      offData()
      offExit()
      dataDisposable.dispose()
      window.api.ptyKill(id)
      term.dispose()
      termRef.current = null
    }
  }, [id, cwd])

  useEffect(() => {
    if (focused) termRef.current?.focus()
  }, [focused])

  const startClaude = (): void => {
    window.api.ptyWrite(id, 'claude\r')
    termRef.current?.focus()
    onFocus()
  }

  return (
    <section
      className={`pane${focused ? ' pane-focused' : ''}`}
      onMouseDown={onFocus}
    >
      <header className="pane-header">
        <span className="pane-title">{title}</span>
        <span className="pane-cwd" title={cwd}>
          {cwd}
        </span>
        <div className="pane-actions">
          <button className="icon-btn" title="Bu panelde Claude Code başlat" onClick={startClaude}>
            ✦ Claude
          </button>
          <button className="icon-btn icon-btn-danger" title="Paneli kapat" onClick={onClose}>
            ✕
          </button>
        </div>
      </header>
      <div className="pane-term" ref={containerRef} />
    </section>
  )
}
