import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { EditableLabel } from './EditableLabel'
import type { PtyTelemetry } from '../../../shared/ipc'

interface Props {
  id: string
  cwd: string
  title: string
  /** Kabuk açıldıktan sonra otomatik çalıştırılacak komut (örn. bir görevin claude komutu). */
  autoCmd?: string
  /** Panelde koşacak ajanın telemetri etiketleri (görev/proje). */
  telemetry?: PtyTelemetry
  /** Uygulama teması — terminal renkleri buna uyar. */
  theme: string
  /** Panel başka çalışma alanındayken gizlenir ama pty yaşamaya devam eder. */
  hidden?: boolean
  /** 3 panelli düzende sonuncusu tam genişliğe yayılır (simetri). */
  spanFull?: boolean
  focused: boolean
  onFocus: () => void
  onClose: () => void
  /** Panel başlığı yeniden adlandırıldığında çağrılır. */
  onRename: (title: string) => void
}

const XTERM_THEMES: Record<string, Record<string, string>> = {
  mocha: {
    background: '#13131a',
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
  },
  latte: {
    background: '#eff1f5',
    foreground: '#4c4f69',
    cursor: '#dc8a78',
    selectionBackground: '#acb0be',
    black: '#5c5f77',
    red: '#d20f39',
    green: '#40a02b',
    yellow: '#df8e1d',
    blue: '#1e66f5',
    magenta: '#8839ef',
    cyan: '#179299',
    white: '#acb0be',
    brightBlack: '#6c6f85',
    brightRed: '#d20f39',
    brightGreen: '#40a02b',
    brightYellow: '#df8e1d',
    brightBlue: '#1e66f5',
    brightMagenta: '#8839ef',
    brightCyan: '#179299',
    brightWhite: '#bcc0cc'
  },
  nord: {
    background: '#2e3440',
    foreground: '#d8dee9',
    cursor: '#d8dee9',
    selectionBackground: '#434c5e',
    black: '#3b4252',
    red: '#bf616a',
    green: '#a3be8c',
    yellow: '#ebcb8b',
    blue: '#81a1c1',
    magenta: '#b48ead',
    cyan: '#88c0d0',
    white: '#e5e9f0',
    brightBlack: '#4c566a',
    brightRed: '#bf616a',
    brightGreen: '#a3be8c',
    brightYellow: '#ebcb8b',
    brightBlue: '#81a1c1',
    brightMagenta: '#b48ead',
    brightCyan: '#8fbcbb',
    brightWhite: '#eceff4'
  }
}

export function TerminalPane({
  id,
  cwd,
  title,
  autoCmd,
  telemetry,
  theme,
  hidden,
  spanFull,
  focused,
  onFocus,
  onClose,
  onRename
}: Props): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const themeRef = useRef(theme)
  // Telemetri yalnızca pty oluşturulurken kullanılır — sonraki render'larda
  // referans değişse de effect yeniden koşmasın.
  const telemetryRef = useRef(telemetry)

  // Tema değişince açık terminale canlı uygula.
  useEffect(() => {
    themeRef.current = theme
    const term = termRef.current
    if (term) term.options.theme = XTERM_THEMES[theme] ?? XTERM_THEMES.mocha
  }, [theme])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new Terminal({
      fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
      fontSize: 14,
      lineHeight: 1.15,
      cursorBlink: true,
      allowProposedApi: true,
      theme: XTERM_THEMES[themeRef.current] ?? XTERM_THEMES.mocha
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(container)
    fit.fit()
    termRef.current = term

    // pty'yi mevcut boyutla başlat, ardından veri akışını bağla.
    let autoCmdTimer: ReturnType<typeof setTimeout> | undefined
    void window.api
      .ptyCreate({
        id,
        cwd,
        cols: term.cols,
        rows: term.rows,
        telemetry: telemetryRef.current
      })
      .then(() => {
        // Otomatik komut: kabuk açılışı (nvm yüklemesi dahil) bu makinede
        // ~4 sn sürebiliyor; erken yazılan metni açılış script'leri yutuyor.
        // Komut zaten kısa (prompt dosyada) — bekleme payı cömert tutuldu.
        if (autoCmd) {
          autoCmdTimer = setTimeout(() => window.api.ptyWrite(id, autoCmd + '\r'), 5000)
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

  // Yol tekrarını azalt: yalnızca son klasör görünür, tamamı tooltip'te.
  const cwdShort = `…/${cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd}`

  return (
    <section
      className={`pane${focused ? ' pane-focused' : ''}`}
      style={hidden ? { display: 'none' } : spanFull ? { gridColumn: '1 / -1' } : undefined}
      onMouseDown={onFocus}
    >
      <header className="pane-header">
        <span className="pane-dot" aria-hidden="true" />
        <EditableLabel className="pane-title" value={title} onChange={onRename} />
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
      {/* Alt şerit: panelin bağlamı (klasör, model, graf) — başlığı meşgul etmez. */}
      <footer className="pane-foot">
        <span className="pane-cwd" title={cwd}>
          {cwdShort}
        </span>
        {telemetry?.model && (
          <span className="pane-tag" title="Ajanın modeli">
            ⚙ {telemetry.model}
          </span>
        )}
        {telemetry?.graph && (
          <span className="pane-tag" title="Bu projede kod bilgi grafiği hazır">
            🕸
          </span>
        )}
      </footer>
    </section>
  )
}
