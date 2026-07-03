import { useEffect, useState } from 'react'
import type {
  CiStatus,
  ModelPolicy,
  Recipe,
  Task,
  TaskRole,
  TaskStatus,
  TaskType
} from '../../../shared/ipc'

/** D2 — görev dalının PR/CI durum rozeti (gh CLI yoksa görünmez). */
function CiBadge({ projectDir, branch }: { projectDir: string; branch: string }): JSX.Element | null {
  const [status, setStatus] = useState<CiStatus | null>(null)

  useEffect(() => {
    let alive = true
    void window.api.ciStatus(projectDir, branch).then((s) => {
      if (alive) setStatus(s)
    })
    return () => {
      alive = false
    }
  }, [projectDir, branch])

  if (!status?.available || !status.pr) return null
  const icon =
    status.checksSummary === 'success'
      ? '✓'
      : status.checksSummary === 'failure'
        ? '✗'
        : status.checksSummary === 'pending'
          ? '●'
          : '—'
  const cls =
    status.checksSummary === 'success'
      ? 'chip-ok'
      : status.checksSummary === 'failure'
        ? 'chip-bad'
        : ''
  return (
    <span
      className={`chip ${cls}`}
      title={`${status.pr.url}\n${status.checks.map((c) => `${c.state === 'success' ? '✓' : c.state === 'failure' ? '✗' : '●'} ${c.name}`).join('\n') || 'CI kontrolü yok'}`}
    >
      PR #{status.pr.number} {icon}
    </span>
  )
}

interface Props {
  tasks: Task[]
  defaultDir: string
  /** Aktif projenin model yönlendirme politikası (C1) — form önerisi için. */
  modelPolicy: ModelPolicy | null
  canStart: boolean
  reviewingId: string | null
  mergingId: string | null
  onAdd: (task: Task) => void
  onDelete: (id: string) => void
  onMove: (id: string, status: TaskStatus) => void
  onStart: (task: Task) => void
  onReview: (task: Task) => void
  onMerge: (task: Task) => void
  onShowDiff: (task: Task) => void
}

const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: 'backlog', label: 'Sırada' },
  { key: 'in_progress', label: 'Devam' },
  { key: 'review', label: 'İnceleme' },
  { key: 'done', label: 'Bitti' }
]

const ROLE_LABEL: Record<TaskRole, string> = {
  free: 'Serbest',
  builder: 'Builder',
  scout: 'Scout'
}

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  feature: 'Özellik',
  bugfix: 'Hata düzeltme',
  refactor: 'Refactor',
  chore: 'Rutin iş'
}

/** Yolun son parçası (klasör adı). */
function basename(dir: string): string {
  return dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir
}

export function Board({
  tasks,
  defaultDir,
  modelPolicy,
  canStart,
  reviewingId,
  mergingId,
  onAdd,
  onDelete,
  onMove,
  onStart,
  onReview,
  onMerge,
  onShowDiff
}: Props): JSX.Element {
  // Tekil görev formu
  const [showForm, setShowForm] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectDir, setProjectDir] = useState('')
  const [role, setRole] = useState<TaskRole>('free')
  const [taskType, setTaskType] = useState<TaskType>('feature')
  const [model, setModel] = useState('')
  const [useWorktree, setUseWorktree] = useState(true)

  // B3 — görev tarifleri (tek-tık workflow).
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [showRecipes, setShowRecipes] = useState(false)
  const [selRecipe, setSelRecipe] = useState<Recipe | null>(null)
  const [target, setTarget] = useState('')

  useEffect(() => {
    if (defaultDir) void window.api.recipesList(defaultDir).then(setRecipes)
  }, [defaultDir])

  /** Tariften görev üretir; istenirse hemen başlatır. */
  const runRecipe = (recipe: Recipe, start: boolean): void => {
    const hedef = target.trim()
    if (recipe.needsTarget && !hedef) return
    const now = Date.now()
    const task: Task = {
      id: crypto.randomUUID(),
      title: recipe.needsTarget ? `${recipe.title}: ${hedef}` : recipe.title,
      description: recipe.prompt.replace(/\{hedef\}/g, hedef),
      projectDir: defaultDir,
      status: 'backlog',
      role: recipe.role ?? 'free',
      taskType: recipe.taskType ?? 'feature',
      model: recipe.model,
      useWorktree: recipe.useWorktree ?? true,
      createdAt: now,
      updatedAt: now
    }
    onAdd(task)
    if (start) onStart(task)
    setSelRecipe(null)
    setTarget('')
    setShowRecipes(false)
  }

  /** Politikanın bu görev tipi için önerdiği/zorladığı model. */
  const policyModel = modelPolicy
    ? (modelPolicy.byTaskType?.[taskType] ?? modelPolicy.default ?? null)
    : null
  const enforced = modelPolicy?.mode === 'enforce' && !!policyModel
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null)

  const submit = (): void => {
    const trimmed = title.trim()
    if (!trimmed) return
    const now = Date.now()
    onAdd({
      id: crypto.randomUUID(),
      title: trimmed,
      description: description.trim(),
      projectDir: projectDir || defaultDir,
      role,
      taskType,
      model: model || undefined,
      useWorktree,
      status: 'backlog',
      createdAt: now,
      updatedAt: now
    })
    setTitle('')
    setDescription('')
    setProjectDir('')
    setRole('free')
    setTaskType('feature')
    setModel('')
    setShowForm(false)
  }

  const pickDir = async (set: (d: string) => void): Promise<void> => {
    const dir = await window.api.pickFolder()
    if (dir) set(dir)
  }

  return (
    <div className="board">
      {tasks.length === 0 && (
        <div className="hero board-hero">
          <div className="hero-emoji">📋</div>
          <h2>Akış: görev → ajan → inceleme → birleştirme</h2>
          <p>
            Yapılacak işi bir görev olarak tanımla; <b>▶ Başlat</b> onu bir terminal
            panelinde doğru talimat ve modelle Claude Code&apos;a verir. Biten iş{' '}
            <b>İnceleme</b> sütununa düşer ve kalite kapısından geçmeden birleşmez.
          </p>
          <div className="hero-actions">
            <button
              className="btn btn-primary"
              onClick={() => {
                setShowRecipes(false)
                setShowForm(true)
              }}
            >
              ＋ İlk görevini ekle
            </button>
            <button
              className="btn"
              title="Hazır tarif: doğru prompt + model + izolasyon hazır gelir"
              onClick={() => {
                setShowForm(false)
                setShowRecipes(true)
              }}
            >
              ⚡ Hazır tarifle başla
            </button>
          </div>
        </div>
      )}
      {COLUMNS.map((col) => {
        const items = tasks.filter((t) => t.status === col.key)
        return (
          <div
            key={col.key}
            className={`column${dragOver === col.key ? ' column-dragover' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(col.key)
            }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(null)
              const id = e.dataTransfer.getData('text/task-id')
              if (id) onMove(id, col.key)
            }}
          >
            <header className="column-header">
              <span>{col.label}</span>
              <span className="column-count">{items.length}</span>
            </header>

            {col.key === 'backlog' && (
              <div className="column-add">
                {showForm && (
                  <div className="task-form">
                    <input
                      autoFocus
                      placeholder="Görev başlığı"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && submit()}
                    />
                    <textarea
                      placeholder="Açıklama (ajana verilecek talimat)"
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                    <div className="task-form-dir">
                      <button className="btn" onClick={() => void pickDir(setProjectDir)}>
                        📁
                      </button>
                      <span className="project-path" title={projectDir || defaultDir}>
                        {projectDir || defaultDir}
                      </span>
                    </div>
                    <select
                      className="task-form-select"
                      value={role}
                      onChange={(e) => setRole(e.target.value as TaskRole)}
                      title="Ajan rolü — verilecek talimatın çerçevesi"
                    >
                      <option value="free">Rol: Serbest</option>
                      <option value="builder">Rol: Builder (kod yazar)</option>
                      <option value="scout">Rol: Scout (salt-okunur keşif)</option>
                    </select>
                    <select
                      className="task-form-select"
                      value={taskType}
                      onChange={(e) => setTaskType(e.target.value as TaskType)}
                      title="Görev tipi — verimlilik metrikleri bu tipe göre normalize edilir"
                    >
                      {(Object.keys(TASK_TYPE_LABEL) as TaskType[]).map((t) => (
                        <option key={t} value={t}>
                          Tip: {TASK_TYPE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                    <select
                      className="task-form-select"
                      value={enforced ? '' : model}
                      disabled={enforced}
                      onChange={(e) => setModel(e.target.value)}
                      title={
                        enforced
                          ? `Model politika tarafından zorlanıyor: ${policyModel}`
                          : 'Ajan modeli — boş bırakılırsa varsayılan (ya da politika önerisi)'
                      }
                    >
                      <option value="">
                        Model:{' '}
                        {enforced
                          ? `${policyModel} (politika)`
                          : policyModel
                            ? `otomatik — öneri: ${policyModel}`
                            : 'otomatik'}
                      </option>
                      <option value="haiku">Haiku (hızlı/ucuz)</option>
                      <option value="sonnet">Sonnet (dengeli)</option>
                      <option value="opus">Opus (zor muhakeme)</option>
                    </select>
                    <label
                      className="task-form-check"
                      title="Görev, izole bir git worktree'de (task/<dal>) çalışır — ajanlar birbirinin dosyasına dokunamaz"
                    >
                      <input
                        type="checkbox"
                        checked={useWorktree}
                        onChange={(e) => setUseWorktree(e.target.checked)}
                      />
                      Worktree'de izole çalıştır
                    </label>
                    <div className="task-form-actions">
                      <button className="btn btn-primary" onClick={submit} disabled={!title.trim()}>
                        Ekle
                      </button>
                      <button className="btn" onClick={() => setShowForm(false)}>
                        Vazgeç
                      </button>
                    </div>
                  </div>
                )}

                {!showForm && (
                  <div className="column-add-row">
                    <button className="btn column-add-btn" onClick={() => setShowForm(true)}>
                      ＋ Görev ekle
                    </button>
                    <button
                      className={`btn column-add-btn${showRecipes ? ' btn-toggled' : ''}`}
                      title="Hazır tarifler: doğru prompt + model + izolasyon, tek tıkla"
                      onClick={() => {
                        setShowRecipes((v) => !v)
                        setSelRecipe(null)
                      }}
                    >
                      ⚡ Tarifler
                    </button>
                  </div>
                )}

                {!showForm && showRecipes && (
                  <div className="recipe-list">
                    {recipes.map((r) =>
                      selRecipe?.id === r.id ? (
                        <div key={r.id} className="recipe-form">
                          <div className="recipe-title">
                            {r.emoji} {r.title}
                          </div>
                          {r.needsTarget && (
                            <input
                              autoFocus
                              placeholder="Hedef (modül / dosya / konu)"
                              value={target}
                              onChange={(e) => setTarget(e.target.value)}
                              onKeyDown={(e) =>
                                e.key === 'Enter' && canStart && runRecipe(r, true)
                              }
                            />
                          )}
                          <div className="task-form-actions">
                            <button
                              className="btn btn-primary"
                              disabled={(r.needsTarget && !target.trim()) || !canStart}
                              title={canStart ? 'Görevi ekle ve panelde başlat' : 'Panel ızgarası dolu'}
                              onClick={() => runRecipe(r, true)}
                            >
                              ▶ Ekle ve başlat
                            </button>
                            <button
                              className="btn"
                              disabled={r.needsTarget && !target.trim()}
                              onClick={() => runRecipe(r, false)}
                            >
                              Sadece ekle
                            </button>
                            <button className="btn" onClick={() => setSelRecipe(null)}>
                              ↩
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          key={r.id}
                          className="btn recipe-btn"
                          title={`${r.prompt.slice(0, 140)}…\n\nmodel: ${r.model ?? 'otomatik'} · tip: ${r.taskType ?? 'feature'}${r.useWorktree ? ' · worktree' : ''}`}
                          onClick={() => {
                            setSelRecipe(r)
                            setTarget('')
                            if (!r.needsTarget) return
                          }}
                        >
                          {r.emoji} {r.title}
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="column-cards">
              {items.map((task) => {
                const reviewing = reviewingId === task.id
                const merging = mergingId === task.id
                return (
                  <article
                    key={task.id}
                    className="card"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/task-id', task.id)}
                  >
                    <div className="card-top">
                      <span className="card-title">{task.title}</span>
                      <button
                        className="icon-btn icon-btn-danger"
                        title="Görevi sil"
                        onClick={() => onDelete(task.id)}
                      >
                        ✕
                      </button>
                    </div>
                    {task.description && <p className="card-desc">{task.description}</p>}

                    <div className="card-chips">
                      {task.role && task.role !== 'free' && (
                        <span className={`chip chip-role-${task.role}`}>{ROLE_LABEL[task.role]}</span>
                      )}
                      {task.taskType && (
                        <span className="chip" title="Görev tipi">
                          {TASK_TYPE_LABEL[task.taskType]}
                        </span>
                      )}
                      {task.model && (
                        <span className="chip" title="Seçilen model">
                          ⚙ {task.model}
                        </span>
                      )}
                      {task.ownedFiles && task.ownedFiles.length > 0 && (
                        <span className="chip" title={task.ownedFiles.join('\n')}>
                          📄 {task.ownedFiles.length} dosya
                        </span>
                      )}
                      {task.branch && (task.status === 'review' || task.status === 'done') && (
                        <CiBadge projectDir={task.projectDir} branch={task.branch} />
                      )}
                      {task.review?.gate?.ran && (
                        <span
                          className={`chip ${task.review.gate.ok ? 'chip-ok' : 'chip-bad'}`}
                          title={task.review.gate.checks
                            .map((c) => `${c.ok ? '✓' : '✗'} ${c.name} (${Math.round(c.ms / 1000)} sn)`)
                            .join('\n')}
                        >
                          {task.review.gate.ok ? '🛡 Kapı ✓' : '🛡 Kapı ✗'}
                        </span>
                      )}
                      {task.review && (
                        <span
                          className={`chip ${task.review.approve ? 'chip-ok' : 'chip-bad'}`}
                          title={`${task.review.notes}${
                            task.review.violations.length > 0
                              ? `\n\nSahiplik ihlali:\n${task.review.violations.join('\n')}`
                              : ''
                          }`}
                        >
                          {task.review.approve ? '✓ Onaylandı' : '✗ Reddedildi'}
                        </span>
                      )}
                    </div>

                    <div className="card-bottom">
                      <span
                        className="card-dir"
                        title={
                          task.branch
                            ? `${task.projectDir}\n${task.worktreePath ?? ''}`
                            : task.projectDir
                        }
                      >
                        {task.branch ? `🌿 ${task.branch}` : `📁 ${basename(task.projectDir)}`}
                        {!task.branch && task.useWorktree ? ' · ⧉' : ''}
                      </span>
                      <span className="card-actions">
                        {task.status === 'backlog' && (
                          <button
                            className="btn btn-start"
                            disabled={!canStart}
                            title={
                              canStart
                                ? 'Bir panelde Claude Code ile başlat'
                                : 'Panel ızgarası dolu — önce bir panel kapat'
                            }
                            onClick={() => onStart(task)}
                          >
                            ▶ Başlat
                          </button>
                        )}
                        {task.status === 'review' && task.worktreePath && (
                          <button
                            className="btn"
                            title="Değişiklikleri yan yana karşılaştır"
                            onClick={() => onShowDiff(task)}
                          >
                            ±
                          </button>
                        )}
                        {task.status === 'review' && task.branch && (
                          <button
                            className="btn"
                            title="Bu dal için GitHub'da PR aç (gh CLI gerekir)"
                            onClick={() =>
                              void window.api
                                .prCreate(
                                  task.projectDir,
                                  task.branch!,
                                  task.title,
                                  `${task.description || task.title}\n\nAI-Assisted: ${task.branch}\nTask-ID: ${task.id}`
                                )
                                .then((r) =>
                                  window.alert(r.ok ? `PR açıldı:\n${r.url}` : `PR açılamadı:\n${r.error}`)
                                )
                            }
                          >
                            ⇱ PR
                          </button>
                        )}
                        {task.status === 'review' && task.worktreePath && (
                          <button
                            className="btn btn-review"
                            disabled={reviewingId !== null}
                            title="Reviewer ajanı worktree'deki değişiklikleri inceler"
                            onClick={() => onReview(task)}
                          >
                            {reviewing ? '🔍 İnceleniyor…' : '🔍 İncele'}
                          </button>
                        )}
                        {task.status === 'review' && task.review?.approve && task.branch && (
                          <button
                            className="btn btn-start"
                            disabled={merging}
                            title="Onaylı dalı ana kopyaya birleştir"
                            onClick={() => onMerge(task)}
                          >
                            {merging ? '⇤ Birleştiriliyor…' : '⇤ Birleştir'}
                          </button>
                        )}
                      </span>
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
