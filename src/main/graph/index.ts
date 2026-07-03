import { execFile, spawn, type ChildProcess } from 'child_process'
import { promises as fsp, readFileSync } from 'fs'
import os from 'os'
import { join, normalize } from 'path'
import { pathToFileURL } from 'url'
import { promisify } from 'util'
import { net, protocol, type BrowserWindow } from 'electron'
import { IPC, type GraphStatus } from '../../shared/ipc'

/** Graf görselleştirmesini gömmek için özel şema. */
export const GRAPH_SCHEME = 'graphviz'

/**
 * app hazır olmadan ÖNCE çağrılmalı: şemaya standart/secure ayrıcalığı ver
 * (iframe'de yüklenebilsin diye).
 */
export function registerGraphScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: GRAPH_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
  ])
}

/**
 * graphviz://out/<encodeURIComponent(projeDizini)>/<dosya> isteklerini
 * projenin graphify-out klasöründen servis eder. http sayfa file:// iframe
 * yükleyemediği için bu köprü gerekir. Yalnızca graphify-out İÇİ ve
 * beyaz-listeli uzantılar — dizin kaçışı yok.
 */
export function registerGraphProtocol(): void {
  protocol.handle(GRAPH_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const parts = url.pathname.split('/').filter(Boolean)
      // Proje yolu base64url — %2F kanonikleştirme sürprizlerine bağışık.
      const projectDir = Buffer.from(parts[0] ?? '', 'base64url').toString('utf8')
      const rel = parts.slice(1).join('/') || 'graph.html'
      if (!/\.(html|json|js|css|svg|png|woff2?)$/i.test(rel)) {
        return new Response('izin verilmeyen tür', { status: 403 })
      }
      const base = normalize(join(projectDir, 'graphify-out'))
      const target = normalize(join(base, rel))
      if (!target.startsWith(base + '/') && target !== join(base, rel)) {
        return new Response('yol dışı', { status: 403 })
      }
      if (!target.startsWith(base)) return new Response('yol dışı', { status: 403 })
      return await net.fetch(pathToFileURL(target).toString())
    } catch (e) {
      return new Response(`graf servis hatası: ${e instanceof Error ? e.message : e}`, {
        status: 500
      })
    }
  })
}

const run = promisify(execFile)

/** venv içindeki çalıştırılabilirlerin klasörü (Windows: Scripts). */
const VENV_BIN = process.platform === 'win32' ? 'Scripts' : 'bin'
const EXE = process.platform === 'win32' ? '.exe' : ''

// graphify entegrasyonu (graphify.md talimatı): kod tabanını sorgulanabilir
// bilgi grafiğine çeviren MIT araç (github.com/safishamsi/graphify).
// İLKE: yeniden yazma, entegre et — TÜM graphify çağrıları bu wrapper'dan
// geçer, sürüm pin'lidir, araç ileride değiştirilebilir kalır.
//
// Doğrulanmış gerçekler (kurulu CLI v0.9.5'in --help çıktısından; README
// yüzeysel kalıyor, gerçek sözdizimi bu):
//  • PyPI paketi `graphifyy`, CLI komutu `graphify`; Python 3.10+ ister.
//  • KOD grafiği: `graphify update <dizin>` — "re-extract code files and
//    update the graph (no LLM needed)"; graf yoksa da kurar. Yerel AST
//    (tree-sitter), TOKEN SIFIR. Çıktılar: graphify-out/{graph.html,
//    GRAPH_REPORT.md, graph.json, manifest.json}.
//  • `extract` diye bir komut YOK (ilk sürümdeki hata buydu — çıkış 1).
//  • Doküman/PDF çıkarımı CLI'dan değil, ajan içindeki /graphify
//    becerisinden yapılır (`graphify install` beceriyi Claude Code'a
//    kaydeder) → opt-in, kullanıcının aboneliğiyle; API anahtarı yok.
//  • MCP stdio: `python -m graphify.serve graphify-out/graph.json`
//    (modül pip --user kurulumunda da python3'ten import edilebilir).
//  • Hook: `graphify hook install` — post-commit/post-checkout kurar;
//    graph.json union-merge driver'ı da bununla gelir.

/** Pin'li sürüm — bilinçli olarak sabit; config'ten ezilebilir. */
const PINNED_VERSION = '0.9.5'

interface GraphConfig {
  pinnedVersion: string
  /** Doküman/PDF çıkarımı token harcar → OPT-IN, varsayılan kapalı. */
  docExtraction: boolean
  /** MCP sunucu komutu (proje kökünde çalışır). */
  mcpCommand: string[]
  /** Proje açılınca grafı arka planda otomatik kur (kod-only, ücretsiz). */
  autoBuild: boolean
}

const DEFAULT_CONFIG: GraphConfig = {
  pinnedVersion: PINNED_VERSION,
  docExtraction: false,
  mcpCommand: ['python3', '-m', 'graphify.serve', 'graphify-out/graph.json'],
  autoBuild: true
}

interface BuildState {
  proc: ChildProcess
  startedAt: number
}

export class GraphService {
  private win: BrowserWindow | null = null
  private builds = new Map<string, BuildState>()
  private configFilePath: string
  /** Uygulamaya özel, PATH'ten bağımsız graphify venv'i. */
  private venvDir: string
  /** Çözülen graphify binary yolu (mutlak) — PATH'e güvenilmez. */
  private binCache: string | null = null
  /** Tespit sonucu kısa süreli önbellek (her IPC'de süreç açmamak için). */
  private detectCache: { at: number; pythonOk: boolean; pythonVersion: string; graphifyOk: boolean; graphifyVersion: string } | null = null

  constructor(userDataDir: string) {
    this.configFilePath = join(userDataDir, 'graph-config.json')
    this.venvDir = join(userDataDir, 'graphify-venv')
    void this.ensureConfigFile()
  }

  /**
   * graphify binary'sini MUTLAK yoldan çözer. Electron GUI süreci kabuk
   * PATH'ini görmeyebilir; uv/pipx/pip kurulumları da PATH dışına düşer.
   * Sıra: uygulamanın kendi venv'i → PATH → bilinen kurulum yerleri.
   */
  private async resolveBin(force = false): Promise<string | null> {
    if (!force && this.binCache) return this.binCache
    const candidates = [
      join(this.venvDir, VENV_BIN, `graphify${EXE}`),
      join(os.homedir(), '.local', 'bin', `graphify${EXE}`),
      '/opt/homebrew/bin/graphify',
      '/usr/local/bin/graphify'
    ]
    // macOS pip --user: ~/Library/Python/3.x/bin
    try {
      const pyBase = join(os.homedir(), 'Library', 'Python')
      for (const v of await fsp.readdir(pyBase)) {
        candidates.push(join(pyBase, v, 'bin', 'graphify'))
      }
    } catch {
      /* macOS değil ya da klasör yok */
    }
    for (const c of candidates) {
      try {
        await fsp.access(c)
        this.binCache = c
        return c
      } catch {
        /* sıradaki aday */
      }
    }
    // Son çare: PATH (terminalden başlatılan dev ortamında çalışır).
    try {
      await run('graphify', ['--version'], { windowsHide: true, timeout: 15_000 })
      this.binCache = 'graphify'
      return 'graphify'
    } catch {
      return null
    }
  }

  /** venv varsa onun python'ı (MCP sunucusu modülü orada kuruludur). */
  private async venvPython(): Promise<string | null> {
    const p = join(this.venvDir, VENV_BIN, `python${EXE}`)
    try {
      await fsp.access(p)
      return p
    } catch {
      return null
    }
  }

  attachWindow(win: BrowserWindow): void {
    this.win = win
  }

  shutdown(): void {
    for (const b of this.builds.values()) b.proc.kill()
    this.builds.clear()
  }

  // ── Yapılandırma ───────────────────────────────────

  config(): GraphConfig {
    try {
      const raw = JSON.parse(readFileSync(this.configFilePath, 'utf8'))
      return {
        ...DEFAULT_CONFIG,
        ...raw,
        mcpCommand:
          Array.isArray(raw.mcpCommand) && raw.mcpCommand.length > 0
            ? raw.mcpCommand
            : DEFAULT_CONFIG.mcpCommand
      }
    } catch {
      return DEFAULT_CONFIG
    }
  }

  private async ensureConfigFile(): Promise<void> {
    try {
      await fsp.access(this.configFilePath)
    } catch {
      await fsp.writeFile(
        this.configFilePath,
        JSON.stringify(
          {
            _aciklama:
              'graphify entegrasyonu — docExtraction: doküman/PDF çıkarımı (token harcar, opt-in); mcpCommand gerekirse kuruluma göre uyarlanır.',
            ...DEFAULT_CONFIG
          },
          null,
          2
        ),
        'utf8'
      )
    }
  }

  async setDocExtraction(on: boolean): Promise<void> {
    let raw: Record<string, unknown> = {}
    try {
      raw = JSON.parse(readFileSync(this.configFilePath, 'utf8'))
    } catch {
      /* varsayılandan başla */
    }
    raw.docExtraction = on
    await fsp.writeFile(this.configFilePath, JSON.stringify(raw, null, 2), 'utf8')
  }

  // ── Tespit / kurulum ───────────────────────────────

  private async detect(force = false): Promise<NonNullable<typeof this.detectCache>> {
    if (!force && this.detectCache && Date.now() - this.detectCache.at < 60_000) {
      return this.detectCache
    }
    let pythonOk = false
    let pythonVersion = ''
    try {
      const { stdout } = await run('python3', ['--version'], { windowsHide: true })
      pythonVersion = stdout.trim().replace(/^Python\s*/, '')
      const [maj, min] = pythonVersion.split('.').map(Number)
      pythonOk = maj > 3 || (maj === 3 && min >= 10)
    } catch {
      /* python yok */
    }
    let graphifyOk = false
    let graphifyVersion = ''
    const bin = await this.resolveBin(force)
    if (bin) {
      try {
        const { stdout } = await run(bin, ['--version'], { windowsHide: true, timeout: 15_000 })
        graphifyVersion = stdout.trim().replace(/^graphify\s*/i, '')
        graphifyOk = true
      } catch {
        this.binCache = null // aday bozuk — bir dahaki tespitte yeniden çöz
      }
    }
    this.detectCache = { at: Date.now(), pythonOk, pythonVersion, graphifyOk, graphifyVersion }
    return this.detectCache
  }

  /**
   * Pin'li sürümü uygulamanın KENDİ venv'ine kurar (userData/graphify-venv).
   * Neden venv: PATH'e güvenmez (Electron kabuk PATH'ini görmeyebilir),
   * Homebrew Python'ın PEP 668 "externally-managed" engeline takılmaz ve
   * "npm install → derleme yok" ilkesini bozmadan ayrı yaşar (graphify.md
   * ön koşullar). Başarısız olursa uv/pipx denenir (yedek).
   */
  async install(): Promise<{ ok: boolean; log: string }> {
    const cfg = this.config()
    const pkg = `graphifyy==${cfg.pinnedVersion}`
    const logs: string[] = []
    const exec = async (cmd: string, args: string[], timeout = 5 * 60_000): Promise<boolean> => {
      try {
        const { stdout, stderr } = await run(cmd, args, {
          windowsHide: true,
          timeout,
          maxBuffer: 8 * 1024 * 1024
        })
        logs.push(`$ ${cmd} ${args.join(' ')}\n${(stdout + '\n' + stderr).trim()}`)
        return true
      } catch (e) {
        const any = e as { stdout?: string; stderr?: string; message?: string }
        logs.push(
          `$ ${cmd} ${args.join(' ')} → BAŞARISIZ\n${(any.stderr || any.stdout || any.message || String(e)).trim().slice(-800)}`
        )
        return false
      }
    }

    // 1) Birincil: özel venv (deterministik, izole, mutlak yol).
    const venvPy = join(this.venvDir, VENV_BIN, `python${EXE}`)
    let venvOk = false
    try {
      await fsp.access(venvPy)
      venvOk = true
      logs.push(`(venv zaten var: ${this.venvDir})`)
    } catch {
      venvOk = await exec('python3', ['-m', 'venv', this.venvDir])
    }
    if (venvOk) {
      venvOk = await exec(venvPy, ['-m', 'pip', 'install', '--upgrade', pkg])
    }
    // 2) Yedekler: uv / pipx (kuruluysa).
    if (!venvOk) {
      logs.push('— venv kurulumu olmadı, uv/pipx deneniyor —')
      venvOk = (await exec('uv', ['tool', 'install', pkg])) || (await exec('pipx', ['install', pkg]))
    }
    if (!venvOk) return { ok: false, log: logs.join('\n\n') }

    // Binary'yi yeniden çöz ve doğrula — kurulum ancak bulunursa başarılıdır.
    this.detectCache = null
    this.binCache = null
    const bin = await this.resolveBin(true)
    if (!bin) {
      logs.push('✗ Paket kuruldu görünüyor ama graphify binary bulunamadı.')
      return { ok: false, log: logs.join('\n\n') }
    }
    logs.push(`✓ graphify: ${bin}`)
    // Kayıt adımı (README: kurulumdan sonra `graphify install`).
    try {
      await run(bin, ['install'], { windowsHide: true, timeout: 60_000 })
      logs.push('✓ graphify install (kayıt) tamam')
    } catch {
      logs.push('(graphify install adımı atlandı — kritik değil)')
    }
    return { ok: true, log: logs.join('\n\n') }
  }

  // ── Durum ──────────────────────────────────────────

  outDir(projectDir: string): string {
    return join(projectDir, 'graphify-out')
  }

  async status(projectDir: string): Promise<GraphStatus> {
    const det = await this.detect()
    const cfg = this.config()
    // Grafın varlık ölçütü graph.json'dur; graph.html >5000 düğümde
    // graphify tarafından bilerek atlanır ("too large for HTML viz").
    const htmlPath = join(this.outDir(projectDir), 'graph.html')
    let built = false
    let hasHtml = false
    let lastBuildAt: number | null = null
    try {
      const st = await fsp.stat(join(this.outDir(projectDir), 'graph.json'))
      built = true
      lastBuildAt = st.mtimeMs
    } catch {
      /* henüz kurulmadı */
    }
    try {
      await fsp.access(htmlPath)
      hasHtml = true
    } catch {
      /* görselleştirme yok (büyük graf ya da eski kurulum) */
    }
    let mcpConfigured = false
    try {
      const mcp = JSON.parse(await fsp.readFile(join(projectDir, '.mcp.json'), 'utf8'))
      mcpConfigured = !!mcp?.mcpServers?.graphify
    } catch {
      /* .mcp.json yok */
    }
    return {
      pythonOk: det.pythonOk,
      pythonVersion: det.pythonVersion,
      graphifyOk: det.graphifyOk,
      graphifyVersion: det.graphifyVersion,
      pinnedVersion: cfg.pinnedVersion,
      building: this.builds.has(projectDir),
      built,
      hasHtml,
      lastBuildAt,
      htmlPath: hasHtml ? htmlPath : null,
      frameUrl: hasHtml
        ? `${GRAPH_SCHEME}://out/${Buffer.from(projectDir, 'utf8').toString('base64url')}/graph.html`
        : null,
      mcpConfigured,
      docExtraction: cfg.docExtraction,
      autoBuild: cfg.autoBuild,
      reason: !det.pythonOk
        ? `Python 3.10+ bulunamadı${det.pythonVersion ? ` (mevcut: ${det.pythonVersion})` : ''} — graphify Python ister. Kur: https://python.org ya da 'brew install python3'.`
        : !det.graphifyOk
          ? `graphify kurulu değil — "Kur" düğmesi pin'li sürümü (${cfg.pinnedVersion}) uv/pipx/pip ile kurar.`
          : undefined
    }
  }

  // ── Graf kurulumu (arka planda, ilerlemeli) ────────

  private progress(projectDir: string, line: string, done = false, ok = true): void {
    this.win?.webContents.send(IPC.GRAPH_PROGRESS, { projectDir, line, done, ok })
  }

  /**
   * Grafı arka planda kurar/günceller. `update <dizin>` hem ilk kurulumu
   * hem artımlı güncellemeyi yapar — yalnızca kod, yerel AST, token SIFIR.
   * (Doküman/PDF çıkarımı ajan içindeki /graphify becerisiyle, opt-in.)
   */
  async build(
    projectDir: string,
    _update: boolean,
    forceViz = false
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.builds.has(projectDir)) return { ok: false, error: 'Bu projede kurulum zaten sürüyor.' }
    const det = await this.detect()
    const bin = await this.resolveBin()
    if (!det.graphifyOk || !bin) return { ok: false, error: 'graphify kurulu değil.' }

    const args = ['update', '.']

    const proc = spawn(bin, args, {
      cwd: projectDir,
      windowsHide: true,
      // forceViz: graphify >5000 düğümde graph.html'i atlar; kullanıcı
      // isterse sınır yükseltilir (büyük graf tarayıcıda yavaş olabilir).
      env: forceViz ? { ...process.env, GRAPHIFY_VIZ_NODE_LIMIT: '50000' } : process.env
    })
    this.builds.set(projectDir, { proc, startedAt: Date.now() })
    this.progress(projectDir, `$ graphify ${args.join(' ')}`)

    const onData = (d: Buffer): void => {
      for (const line of d.toString('utf8').split('\n')) {
        if (line.trim()) this.progress(projectDir, line.trimEnd())
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)

    proc.on('close', (code) => {
      this.builds.delete(projectDir)
      const ok = code === 0
      if (ok) {
        // Paylaşım + otomasyon: hook, union-merge ve MCP kaydı (en-iyi-çaba).
        void this.afterBuild(projectDir)
      }
      this.progress(
        projectDir,
        ok ? '✓ Graf hazır (graphify-out/).' : `✗ Kurulum ${code} koduyla bitti.`,
        true,
        ok
      )
    })
    proc.on('error', (e) => {
      this.builds.delete(projectDir)
      this.progress(projectDir, `✗ graphify çalıştırılamadı: ${e.message}`, true, false)
    })
    return { ok: true }
  }

  /** İlk başarılı kurulumdan sonra: commit hook + union-merge + MCP kaydı. */
  private async afterBuild(projectDir: string): Promise<void> {
    // 1) Commit'te AST-only yeniden kurulum (graphify'ın kendi hook'u).
    try {
      const bin = await this.resolveBin()
      if (bin) {
        await run(bin, ['hook', 'install'], { cwd: projectDir, windowsHide: true, timeout: 60_000 })
      }
    } catch {
      /* git deposu değilse ya da hook kurulamazsa geç */
    }
    // 2) graph.json ekipçe çakışmasın: union-merge (README önerisi).
    try {
      const gaPath = join(projectDir, '.gitattributes')
      const line = 'graphify-out/graph.json merge=union'
      let cur = ''
      try {
        cur = await fsp.readFile(gaPath, 'utf8')
      } catch {
        /* dosya yok */
      }
      if (!cur.includes(line)) {
        await fsp.writeFile(gaPath, cur ? `${cur.replace(/\n$/, '')}\n${line}\n` : `${line}\n`, 'utf8')
      }
    } catch {
      /* yazılamazsa paylaşim yine çalışır, yalnızca merge riski kalır */
    }
    // 3) Ajanlar grafı MCP'den sorgulasın: proje .mcp.json'ına sunucuyu ekle.
    //    graphify.serve modülü venv'de kuruludur → venv python'ı tercih edilir
    //    (sistem python3'ünde modül bulunmaz).
    try {
      const cfg = this.config()
      const venvPy = await this.venvPython()
      const command = venvPy ?? cfg.mcpCommand[0]
      const args = venvPy
        ? ['-m', 'graphify.serve', 'graphify-out/graph.json']
        : cfg.mcpCommand.slice(1)
      const mcpPath = join(projectDir, '.mcp.json')
      let mcp: { mcpServers?: Record<string, unknown> } = {}
      try {
        mcp = JSON.parse(await fsp.readFile(mcpPath, 'utf8'))
      } catch {
        /* yeni dosya */
      }
      mcp.mcpServers = { ...mcp.mcpServers, graphify: { command, args } }
      await fsp.writeFile(mcpPath, JSON.stringify(mcp, null, 2), 'utf8')
    } catch {
      /* MCP kaydı yazılamadı — graf yine sorgulanabilir (CLI) */
    }
  }

  /** Kenar çubuğu kartı için GRAPH_REPORT.md özeti (ilk bölümler). */
  async reportSnippet(projectDir: string): Promise<string | null> {
    try {
      const raw = await fsp.readFile(join(this.outDir(projectDir), 'GRAPH_REPORT.md'), 'utf8')
      const lines = raw.split('\n').slice(0, 200)
      return lines.join('\n').trim()
    } catch {
      return null
    }
  }
}
