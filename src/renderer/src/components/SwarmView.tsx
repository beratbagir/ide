import { useEffect, useMemo, useRef, useState } from 'react'
import type { Swarm, Task } from '../../../shared/ipc'

interface PaneRef {
  id: string
  title: string
}

interface Props {
  swarm: Swarm | null
  /** Aktif swarm'a ait görevler. */
  tasks: Task[]
  planning: boolean
  defaultDir: string
  canStart: boolean
  reviewingId: string | null
  mergingId: string | null
  /** Açık terminal panelleri — komut hedefleri ve "panele git" için. */
  panes: PaneRef[]
  onPlan: (mission: string, dir: string) => Promise<string | null>
  onStartTask: (task: Task) => void
  onStartAll: () => void
  onReview: (task: Task) => void
  onMerge: (task: Task) => void
  onDeleteTask: (id: string) => void
  onDeleteSwarm: () => void
  onGoToPane: (task: Task) => void
  onDirect: (paneIds: string[], text: string) => void
  /** Görevin worktree diff'ini editörde açar. */
  onShowDiff: (task: Task) => void
}

type NodeStatus = 'queued' | 'running' | 'review' | 'done'

const STATUS_LABEL: Record<NodeStatus, string> = {
  queued: 'sırada',
  running: 'çalışıyor',
  review: 'incelemede',
  done: 'bitti'
}

function taskStatus(task: Task): NodeStatus {
  if (task.status === 'in_progress') return 'running'
  if (task.status === 'review') return 'review'
  if (task.status === 'done') return 'done'
  return 'queued'
}

function roleIcon(task: Task): string {
  return task.role === 'scout' ? '🧭' : '🔨'
}

/** Üst bölgede zikzak yerleşim (yüzde koordinatlar). */
function builderPos(i: number, n: number): { x: number; y: number } {
  const t = n === 1 ? 0.5 : i / (n - 1)
  return { x: 16 + t * 68, y: i % 2 === 0 ? 20 : 34 }
}

function scoutPos(i: number): { x: number; y: number } {
  return { x: 16 + i * 17, y: 80 }
}

const COORD = { x: 50, y: 60 }
const REVIEWER = { x: 78, y: 80 }

export function SwarmView({
  swarm,
  tasks,
  planning,
  defaultDir,
  canStart,
  reviewingId,
  mergingId,
  panes,
  onPlan,
  onStartTask,
  onStartAll,
  onReview,
  onMerge,
  onDeleteTask,
  onDeleteSwarm,
  onGoToPane,
  onDirect,
  onShowDiff
}: Props): JSX.Element {
  const [mission, setMission] = useState('')
  const [composer, setComposer] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [target, setTarget] = useState<string>('@all')
  const [command, setCommand] = useState('')
  const [boardOpen, setBoardOpen] = useState(false)
  const [boardContent, setBoardContent] = useState('')
  const [note, setNote] = useState('')
  const boardPreRef = useRef<HTMLPreElement>(null)

  // Pano açıkken içeriği canlı tut (3 sn'de bir oku).
  const boardPath = swarm?.boardPath
  useEffect(() => {
    if (!boardOpen || !boardPath) return
    let alive = true
    const load = async (): Promise<void> => {
      const res = await window.api.fsRead(boardPath)
      if (alive) setBoardContent(res.ok ? (res.content ?? '') : `[pano okunamadı: ${res.error}]`)
    }
    void load()
    const timer = setInterval(() => void load(), 3000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [boardOpen, boardPath])

  // Yeni içerik gelince en alta kaydır.
  useEffect(() => {
    const pre = boardPreRef.current
    if (pre) pre.scrollTop = pre.scrollHeight
  }, [boardContent])

  const appendNote = async (): Promise<void> => {
    const n = note.trim()
    if (!n || !boardPath) return
    const res = await window.api.fsRead(boardPath)
    const current = res.ok ? (res.content ?? '') : ''
    const stamp = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
    await window.api.fsWrite(boardPath, `${current}\n- **İnsan** (${stamp}): ${n}`)
    setNote('')
    const fresh = await window.api.fsRead(boardPath)
    if (fresh.ok) setBoardContent(fresh.content ?? '')
  }

  const paneIds = useMemo(() => new Set(panes.map((p) => p.id)), [panes])

  // Çalışan (paneli açık) swarm görevleri — komut çubuğunun hedefleri.
  const runningTasks = useMemo(
    () => tasks.filter((t) => t.status === 'in_progress' && t.paneId && paneIds.has(t.paneId)),
    [tasks, paneIds]
  )

  const selected = tasks.find((t) => t.id === selectedId) ?? null
  const doneCount = tasks.filter((t) => t.status === 'done').length
  const backlogCount = tasks.filter((t) => t.status === 'backlog').length

  const submitPlan = async (): Promise<void> => {
    const m = mission.trim()
    if (!m || planning) return
    const error = await onPlan(m, defaultDir)
    if (error) {
      window.alert(`Swarm planlaması başarısız:\n\n${error}`)
    } else {
      setMission('')
      setComposer(false)
      setSelectedId(null)
    }
  }

  const sendCommand = (text: string): void => {
    const t = text.trim()
    if (!t || runningTasks.length === 0) return
    const ids =
      target === '@all'
        ? runningTasks.map((rt) => rt.paneId!)
        : runningTasks.filter((rt) => rt.id === target).map((rt) => rt.paneId!)
    if (ids.length === 0) return
    onDirect(ids, t)
    setCommand('')
  }

  // ── Misyon bestecisi (swarm yokken ya da yeni swarm) ──
  if (!swarm || composer) {
    return (
      <div className="swarm-view">
        <div className="swarm-composer">
          <div className="swarm-composer-title">🐝 Yeni Swarm</div>
          <p className="swarm-composer-hint">
            Misyonu yaz — Coordinator depoyu inceleyip işi paralel alt görevlere böler, her
            birine dosya sahipliği atar. Builder'lar izole worktree'lerde çalışır; hiçbir şey
            Reviewer onayı olmadan birleşmez.
          </p>
          <textarea
            autoFocus
            rows={5}
            placeholder={'Örn: "Kullanıcı ayarları sayfası ekle: tema seçimi, bildirim tercihleri ve profil formu"'}
            value={mission}
            onChange={(e) => setMission(e.target.value)}
            disabled={planning}
          />
          <div className="task-form-dir">
            <span className="git-wt-title">Proje</span>
            <span className="project-path" title={defaultDir}>
              {defaultDir}
            </span>
          </div>
          <div className="task-form-actions">
            <button
              className="btn btn-primary"
              disabled={!mission.trim() || planning}
              onClick={() => void submitPlan()}
            >
              {planning ? '🐝 Coordinator planlıyor…' : '🐝 Planla'}
            </button>
            {swarm && (
              <button className="btn" onClick={() => setComposer(false)} disabled={planning}>
                Vazgeç
              </button>
            )}
          </div>
          {planning && (
            <div className="swarm-hint">Depo inceleniyor — bu birkaç dakika sürebilir.</div>
          )}
        </div>
      </div>
    )
  }

  // ── Düğüm haritası ────────────────────────────────
  const builders = tasks.filter((t) => t.role !== 'scout')
  const scouts = tasks.filter((t) => t.role === 'scout')
  const reviewerBusy = reviewingId !== null && tasks.some((t) => t.id === reviewingId)

  const nodes: { task: Task; x: number; y: number }[] = [
    ...builders.map((task, i) => ({ task, ...builderPos(i, builders.length) })),
    ...scouts.map((task, i) => ({ task, ...scoutPos(i) }))
  ]

  return (
    <div className="swarm-view">
      <header className="swarm-header">
        <div className="swarm-mission" title={swarm.mission}>
          <span className="swarm-mission-label">Misyon</span>
          <span className="swarm-mission-text">{swarm.mission}</span>
        </div>
        <div className="swarm-header-meta">
          <span className="swarm-progress">
            {doneCount}/{tasks.length} tamam
          </span>
          {backlogCount > 0 && (
            <button
              className="btn btn-start"
              disabled={!canStart}
              title={canStart ? 'Sıradaki görevleri panellerde başlat' : 'Panel ızgarası dolu'}
              onClick={onStartAll}
            >
              ▶ Sıradakileri başlat ({backlogCount})
            </button>
          )}
          {swarm.boardPath && (
            <button
              className={`btn${boardOpen ? ' btn-toggled' : ''}`}
              title="Ajanlar arası ortak bülten panosu"
              onClick={() => setBoardOpen((v) => !v)}
            >
              📋 Pano
            </button>
          )}
          <button className="btn" onClick={() => setComposer(true)}>
            ＋ Yeni Swarm
          </button>
          <button
            className="icon-btn icon-btn-danger"
            title="Swarm'ı ve görevlerini sil"
            onClick={onDeleteSwarm}
          >
            ✕
          </button>
        </div>
      </header>

      <div className="swarm-canvas" onClick={() => setSelectedId(null)}>
        <svg className="swarm-lines" viewBox="0 0 100 100" preserveAspectRatio="none">
          {nodes.map(({ task, x, y }) => (
            <line
              key={task.id}
              x1={COORD.x}
              y1={COORD.y}
              x2={x}
              y2={y}
              className={`swarm-line swarm-line-${taskStatus(task)}`}
            />
          ))}
          <line
            x1={COORD.x}
            y1={COORD.y}
            x2={REVIEWER.x}
            y2={REVIEWER.y}
            className={`swarm-line${reviewerBusy ? ' swarm-line-running' : ''}`}
          />
        </svg>

        {/* Coordinator */}
        <div
          className="swarm-node swarm-node-coordinator"
          style={{ left: `${COORD.x}%`, top: `${COORD.y}%` }}
          title={swarm.mission}
        >
          <span className={`swarm-dot${planning ? ' swarm-dot-running' : ' swarm-dot-done'}`} />
          👑 Coordinator
        </div>

        {/* Reviewer */}
        <div
          className="swarm-node"
          style={{ left: `${REVIEWER.x}%`, top: `${REVIEWER.y}%` }}
          title="İnceleme kapısı — görevler onaysız birleşmez"
        >
          <span className={`swarm-dot${reviewerBusy ? ' swarm-dot-running' : ''}`} />
          🔍 Reviewer
        </div>

        {/* Görev düğümleri */}
        {nodes.map(({ task, x, y }) => {
          const status = taskStatus(task)
          return (
            <button
              key={task.id}
              className={`swarm-node swarm-node-task${selectedId === task.id ? ' swarm-node-selected' : ''}`}
              style={{ left: `${x}%`, top: `${y}%` }}
              title={`${task.title} — ${STATUS_LABEL[status]}`}
              onClick={(e) => {
                e.stopPropagation()
                setSelectedId(task.id)
              }}
            >
              <span className={`swarm-dot swarm-dot-${status}`} />
              {roleIcon(task)} <span className="swarm-node-title">{task.title}</span>
            </button>
          )
        })}

        {/* Denetçi paneli */}
        {selected && (
          <aside className="swarm-inspector" onClick={(e) => e.stopPropagation()}>
            <header className="swarm-inspector-head">
              <span className="card-title">{selected.title}</span>
              <button className="icon-btn" onClick={() => setSelectedId(null)}>
                ✕
              </button>
            </header>
            <div className="swarm-inspector-body">
              <div className="swarm-inspector-row">
                Durum: <b>{STATUS_LABEL[taskStatus(selected)]}</b>
                {selected.branch && <> · 🌿 {selected.branch}</>}
              </div>
              {selected.description && <p className="card-desc">{selected.description}</p>}
              {selected.ownedFiles && selected.ownedFiles.length > 0 && (
                <div className="swarm-inspector-files">
                  <div className="git-wt-title">Sahip olduğu dosyalar</div>
                  {selected.ownedFiles.map((f) => (
                    <div key={f} className="swarm-file">
                      {f}
                    </div>
                  ))}
                </div>
              )}
              {selected.review && (
                <div className={`swarm-review ${selected.review.approve ? 'chip-ok' : 'chip-bad'}`}>
                  <b>{selected.review.approve ? '✓ Onaylandı' : '✗ Reddedildi'}</b>
                  <p>{selected.review.notes}</p>
                  {selected.review.violations.length > 0 && (
                    <p>⚠ Sahiplik ihlali: {selected.review.violations.join(', ')}</p>
                  )}
                </div>
              )}
            </div>
            <div className="swarm-inspector-actions">
              {selected.status === 'backlog' && (
                <button
                  className="btn btn-start"
                  disabled={!canStart}
                  onClick={() => onStartTask(selected)}
                >
                  ▶ Başlat
                </button>
              )}
              {selected.paneId && paneIds.has(selected.paneId) && (
                <button className="btn" onClick={() => onGoToPane(selected)}>
                  ▣ Panele git
                </button>
              )}
              {selected.worktreePath && (
                <button
                  className="btn"
                  title="HEAD ↔ worktree değişikliklerini yan yana karşılaştır"
                  onClick={() => onShowDiff(selected)}
                >
                  ± Diff
                </button>
              )}
              {selected.status === 'review' && selected.worktreePath && (
                <button
                  className="btn btn-review"
                  disabled={reviewingId !== null}
                  onClick={() => onReview(selected)}
                >
                  {reviewingId === selected.id ? '🔍 İnceleniyor…' : '🔍 İncele'}
                </button>
              )}
              {selected.status === 'review' && selected.review?.approve && selected.branch && (
                <button
                  className="btn btn-start"
                  disabled={mergingId === selected.id}
                  onClick={() => onMerge(selected)}
                >
                  {mergingId === selected.id ? '⇤ Birleştiriliyor…' : '⇤ Birleştir'}
                </button>
              )}
              <button
                className="btn"
                onClick={() => {
                  onDeleteTask(selected.id)
                  setSelectedId(null)
                }}
              >
                Sil
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Ortak bülten panosu — ajanlar arası iletişim kanalı */}
      {boardOpen && swarm.boardPath && (
        <div className="swarm-boardpanel">
          <header className="swarm-boardpanel-head">
            <span>📋 Swarm Panosu</span>
            <span className="project-path" title={swarm.boardPath}>
              {swarm.boardPath}
            </span>
            <button className="icon-btn" onClick={() => setBoardOpen(false)}>
              ✕
            </button>
          </header>
          <pre className="swarm-boardpanel-body" ref={boardPreRef}>
            {boardContent || '(pano boş)'}
          </pre>
          <div className="swarm-boardpanel-input">
            <input
              className="swarm-cmd-input"
              placeholder="Panoya not ekle (ajanlar da okur)…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void appendNote()}
            />
            <button className="btn btn-primary" disabled={!note.trim()} onClick={() => void appendNote()}>
              Ekle
            </button>
          </div>
        </div>
      )}

      {/* Komut çubuğu — çalışan ajanlara talimat gönder */}
      <footer className="swarm-cmdbar">
        <select
          className="task-form-select"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          disabled={runningTasks.length === 0}
        >
          <option value="@all">@all ({runningTasks.length})</option>
          {runningTasks.map((t) => (
            <option key={t.id} value={t.id}>
              @{t.title.slice(0, 30)}
            </option>
          ))}
        </select>
        <input
          className="swarm-cmd-input"
          placeholder={
            runningTasks.length === 0
              ? 'Çalışan ajan yok — önce görevleri başlat'
              : 'Swarm’ı yönlendir… (Enter ile gönder)'
          }
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendCommand(command)}
          disabled={runningTasks.length === 0}
        />
        <button
          className="btn btn-primary"
          disabled={!command.trim() || runningTasks.length === 0}
          onClick={() => sendCommand(command)}
        >
          Gönder
        </button>
        <button
          className="btn"
          disabled={runningTasks.length === 0}
          title="Hedef ajan(lar)dan kısa durum raporu iste"
          onClick={() => sendCommand('Şu ana kadar ne yaptığını ve kalan işleri kısaca raporla.')}
        >
          📊 Durum
        </button>
        <button
          className="btn"
          disabled={runningTasks.length === 0}
          title="Hedef ajan(lar)a işi toparlamasını söyle"
          onClick={() =>
            sendCommand("İşini toparla: yaptığın değişiklikleri commit'le ve kısa bir özet ver.")
          }
        >
          🏁 Toparla
        </button>
      </footer>
    </div>
  )
}
