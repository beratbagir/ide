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

  attachWindow(win: BrowserWindow): void {
    this.win = win
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
  }

  create({ id, cwd, cols, rows }: PtyCreateOptions): void {
    if (this.ptys.has(id)) return

    const pty = spawn(defaultShell, [], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: cwd || os.homedir(),
      env: process.env as Record<string, string>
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
