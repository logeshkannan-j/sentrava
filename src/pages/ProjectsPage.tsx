import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Building2, CalendarRange, CheckCircle2, FolderKanban, Layers, Map, MapPin, RefreshCw, UserRound, Users } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { getProjects } from '../lib/api'
import type { ProjectSummary } from '../lib/types'
import { cn, formatDate, projectAccent, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader, ProgressBar } from '../components/ui/primitives'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'

export function ProjectsPage() {
  const { projectId, setProjectId, navigate, projects: contextProjects } = useApp()
  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: ({ signal }) => getProjects(signal) })
  const projects = projectsQuery.data?.projects ?? contextProjects
  const activeProject = projects.find((project) => project.id === projectId)
  const portfolio = projectId === 'all'

  const reported = projects.filter((project) => typeof project.progress === 'number')
  const averageProgress = reported.length
    ? Math.round(reported.reduce((sum, project) => sum + (project.progress ?? 0), 0) / reported.length)
    : null
  const singleProject = projects.length === 1
  const activeCount = projects.filter((project) => /active|in progress/i.test(project.status)).length

  const openProject = (project: ProjectSummary, target: 'dashboard' | 'project-overview') => {
    setProjectId(project.id)
    navigate(target)
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Project Operations · Projects"
        title="Projects Portfolio"
        description="Authorised projects in this workspace. Selecting a project scopes dashboards, registers, gate operations and Biggie to that site — portfolio scope keeps all reads and disables mutations."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={projectsQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void projectsQuery.refetch() }} disabled={projectsQuery.isFetching}>Refresh</Button>
            {!singleProject && <Button variant={portfolio ? 'primary' : 'secondary'} size="sm" icon={<Layers size={14} />} onClick={() => setProjectId('all')} aria-pressed={portfolio}>Portfolio scope</Button>}
          </>
        }
      />

      {/* Portfolio summary */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Authorised projects', value: String(projects.length), hint: `${activeCount} active in delivery`, icon: FolderKanban, tone: 'border-gold-bright/25 bg-gold-soft text-gold' },
          { label: 'Active scope', value: portfolio ? 'Portfolio' : activeProject?.code ?? '—', hint: portfolio ? 'All authorised projects · read-only' : activeProject?.name ?? 'Select a project', icon: Layers, tone: portfolio ? 'border-warning/25 bg-warning-soft text-warning' : 'border-info/25 bg-info-soft text-info' },
          { label: singleProject ? 'Delivery progress' : 'Average delivery progress', value: averageProgress === null ? '—' : `${averageProgress}%`, hint: averageProgress === null ? 'Progress not reported yet' : singleProject ? 'Reported progress' : 'Mean reported progress across projects', icon: CheckCircle2, tone: 'border-success/25 bg-success-soft text-success' },
          { label: 'Current role', value: projects.length ? 'Scoped access' : 'No projects', hint: 'Project access is enforced by the API for the configured role', icon: Users, tone: 'border-line bg-surface-2 text-ink-2' },
        ].map((item) => {
          const Icon = item.icon
          return (
            <div key={item.label} className="surface flex items-center gap-3 p-4">
              <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl border', item.tone)}><Icon size={17} /></span>
              <div className="min-w-0">
                <div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">{item.label}</div>
                <div className="truncate font-display text-[20px] font-semibold leading-tight text-ink">{item.value}</div>
                <div className="truncate text-[10.5px] text-ink-2">{item.hint}</div>
              </div>
            </div>
          )
        })}
      </section>

      {portfolio && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[11.5px] font-semibold text-warning">
          <Layers size={14} />
          Portfolio scope is active: dashboards, reports and AI combine all authorised projects. Creating or editing records, gate movements and workflow actions require a specific project.
        </div>
      )}

      {projectsQuery.isLoading && !projects.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="surface p-5">
              <div className="flex items-center gap-3"><Skeleton className="size-11 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-44" /><Skeleton className="h-3 w-28" /></div></div>
              <Skeleton className="mt-4 h-3 w-full" /><Skeleton className="mt-2 h-3 w-3/4" /><Skeleton className="mt-5 h-2 w-full" /><Skeleton className="mt-4 h-9 w-48" />
            </div>
          ))}
        </div>
      ) : projectsQuery.isError && !projects.length ? (
        <ErrorState message={(projectsQuery.error as Error).message} onRetry={() => { void projectsQuery.refetch() }} />
      ) : projects.length === 0 ? (
        <div className="surface"><EmptyState icon={<FolderKanban size={21} />} title="No projects assigned" description="No projects are available to the configured local role. Check SENTRAVA_DEV_PROJECTS on the API server." /></div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {projects.map((project) => {
            const current = project.id === projectId
            const accent = project.accent ?? projectAccent(project.id)
            const progress = typeof project.progress === 'number' ? Math.max(0, Math.min(100, project.progress)) : null
            return (
              <article key={project.id} className={cn('surface relative flex flex-col overflow-hidden p-5 transition-all', current && 'border-gold-bright/45 shadow-[0_0_0_1px_var(--gold-ring)]')}>
                <span className="pointer-events-none absolute inset-x-0 top-0 h-[3px]" style={{ background: `linear-gradient(90deg, ${accent}, transparent 88%)` }} aria-hidden="true" />
                <div className="flex items-start gap-3.5">
                  <span className="grid size-12 shrink-0 place-items-center rounded-2xl border border-gold-bright/35 bg-[linear-gradient(135deg,rgba(141,185,240,.36),rgba(245,182,158,.3))] text-gold"><Building2 size={21} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10.5px] font-bold tracking-[0.06em] text-gold">{project.code}</span>
                      <Badge tone={statusTone(project.status)} dot>{project.status}</Badge>
                      {current && <Badge tone="gold" icon={<CheckCircle2 size={11} />}>Current scope</Badge>}
                    </div>
                    <h2 className="mt-1 font-display text-[18px] font-semibold leading-snug tracking-[-0.02em] text-ink">{project.name}</h2>
                    {project.description && <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">{project.description}</p>}
                  </div>
                </div>

                <dl className="mt-4 grid gap-x-4 gap-y-2.5 text-[11.5px] sm:grid-cols-2">
                  {project.client && (
                    <div className="flex items-start gap-2"><Building2 size={13} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Client</dt><dd className="truncate font-semibold text-ink-2">{project.client}</dd></div></div>
                  )}
                  {project.location && (
                    <div className="flex items-start gap-2"><MapPin size={13} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Location</dt><dd className="truncate font-semibold text-ink-2">{project.location}</dd></div></div>
                  )}
                  {project.manager && (
                    <div className="flex items-start gap-2"><UserRound size={13} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Project manager</dt><dd className="truncate font-semibold text-ink-2">{project.manager}</dd></div></div>
                  )}
                  {(project.startDate || project.endDate) && (
                    <div className="flex items-start gap-2"><CalendarRange size={13} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Delivery window</dt><dd className="truncate font-semibold text-ink-2">{project.startDate ? formatDate(project.startDate) : '—'} → {project.endDate ? formatDate(project.endDate) : '—'}</dd></div></div>
                  )}
                </dl>

                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-[10.5px]">
                    <span className="font-extrabold uppercase tracking-[0.12em] text-ink-3">Reported progress</span>
                    <span className="font-mono font-bold text-ink">{progress === null ? '—' : `${progress}%`}</span>
                  </div>
                  <ProgressBar value={progress ?? 0} tone={progress !== null && progress >= 70 ? 'success' : 'gold'} label={`${project.name} progress`} />
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
                  <Button variant="primary" size="sm" icon={<ArrowRight size={13} />} onClick={() => openProject(project, 'dashboard')}>{current ? 'Open dashboard' : 'Switch to project'}</Button>
                  <Button variant="secondary" size="sm" icon={<Map size={13} />} onClick={() => openProject(project, 'project-overview')}>Site map</Button>
                  <span className="ml-auto hidden font-mono text-[10px] text-ink-3 sm:inline">{project.id}</span>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <p className="px-1 text-[10.5px] leading-relaxed text-ink-3">
        Projects are provisioned in the local SQLite workspace. This workspace does not expose project creation or deletion from the UI; project access for the configured role is enforced by the API server.
      </p>
    </div>
  )
}
