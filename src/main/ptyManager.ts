import { spawn, type IPty } from '@lydell/node-pty'
import type { BrowserWindow } from 'electron'
import os from 'os'
import { IPC, type PtyCreateOptions } from '../shared/ipc'

const defaultShell =
  process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || 'bash'

/**
 * Ana süreçteki pty havuzu. Her terminal paneli bir pty'ye karşılık gelir;
 * veri akışı IPC üzerinden renderer'a iletilir.
 */
export class PtyManager {
  private ptys = new Map<string, IPty>()
  private win: BrowserWindow | null = null
  /** Panel ortamına eklenecek telemetri env'i üreten sağlayıcı (analytics). */
  private envProvider: ((opts: PtyCreateOptions) => Record<string, string>) | null = null

  attachWindow(win: BrowserWindow): void {
    this.win = win
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
  }

  setEnvProvider(provider: (opts: PtyCreateOptions) => Record<string, string>): void {
    this.envProvider = provider
  }

  create(opts: PtyCreateOptions): void {
    const { id, cwd, cols, rows } = opts
    if (this.ptys.has(id)) return

    // Telemetri env'leri panelin kabuğuna basılır — panelde başlayan her
    // Claude Code ajanı bunları miras alır (bkz. src/main/analytics/).
    let extraEnv: Record<string, string> = {}
    try {
      extraEnv = this.envProvider?.(opts) ?? {}
    } catch {
      /* telemetri hazır değilse panel yine açılır */
    }

    const pty = spawn(defaultShell, [], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: cwd || os.homedir(),
      env: { ...(process.env as Record<string, string>), ...extraEnv }
    })

    pty.onData((data) => {
      this.win?.webContents.send(IPC.PTY_DATA, { id, data })
    })

    pty.onExit(({ exitCode }) => {
      this.ptys.delete(id)
      this.win?.webContents.send(IPC.PTY_EXIT, { id, exitCode })
    })

    this.ptys.set(id, pty)
  }

  write(id: string, data: string): void {
    this.ptys.get(id)?.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    if (cols > 0 && rows > 0) this.ptys.get(id)?.resize(cols, rows)
  }

  kill(id: string): void {
    this.ptys.get(id)?.kill()
    this.ptys.delete(id)
  }

  killAll(): void {
    for (const pty of this.ptys.values()) pty.kill()
    this.ptys.clear()
  }
}
