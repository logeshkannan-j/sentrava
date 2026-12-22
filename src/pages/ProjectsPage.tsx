import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Building2, CalendarRange, CheckCircle2, FolderKanban, Layers, Map, MapPin, RefreshCw, UserRound, Users } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { getProjects } from '../lib/api'
import type { ProjectSummary } from '../lib/types'
import { cn, formatDate, roleLabel, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader, ProgressBar } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'

export function ProjectsPage() {
  const { projectId, setProjectId, navigate, projects: contextProjects, context } = useApp()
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
        title="Projects"
        description={singleProject
          ? 'Your site. Dashboards, registers, the gate and Biggie all show this project.'
          : 'Your sites. Pick a project to see its dashboards, registers, gate and Biggie. The all-projects view is read-only.'}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={projectsQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void projectsQuery.refetch() }} disabled={projectsQuery.isFetching}>Refresh</Button>
            {!singleProject && <Button variant={portfolio ? 'outline' : 'secondary'} size="sm" icon={<Layers size={14} />} onClick={() => setProjectId('all')} aria-pressed={portfolio}>Portfolio scope</Button>}
          </>
        }
      />

      {/* Portfolio summary */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Authorised projects', value: String(projects.length), hint: `${activeCount} active in delivery`, icon: FolderKanban },
          { label: 'Showing', value: portfolio ? 'All projects' : activeProject?.name ?? '—', hint: portfolio ? 'Read-only view' : activeProject?.location ?? 'Select a project', icon: Layers, tone: portfolio ? 'border-warning/25 bg-warning-soft text-warning' : 'border-info/25 bg-info-soft text-info' },
          { label: singleProject ? 'Delivery progress' : 'Average delivery progress', value: averageProgress === null ? '—' : `${averageProgress}%`, hint: averageProgress === null ? 'Progress not reported yet' : singleProject ? 'Reported progress' : 'Mean reported progress across projects', icon: CheckCircle2 },
          { label: 'Your role', value: context?.roleLabel ?? (context?.role ? roleLabel(context.role) : '—'), hint: projects.length ? `You can open ${projects.length} project${projects.length === 1 ? '' : 's'}` : 'No projects yet', icon: Users },
        ].map((item) => {
          const Icon = item.icon
          return (
            <div key={item.label} className="surface flex items-center gap-3 p-4">
              <Icon size={20} className="shrink-0 text-ink-3" />
              <div className="min-w-0">
                <div className="text-meta font-semibold text-ink-3">{item.label}</div>
                <div className="truncate font-display text-h3 font-bold leading-tight text-ink">{item.value}</div>
                <div className="truncate text-meta text-ink-2">{item.hint}</div>
              </div>
            </div>
          )
        })}
      </section>

      {portfolio && (
        <InlineAlert tone="warning" title="You are viewing all projects together">To add or change records or use the gate, pick one project.</InlineAlert>
      )}

      {projectsQuery.isLoading && !projects.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="surface p-5">
              <div className="flex items-center gap-3"><Skeleton className="size-11 rounded-lg" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-44" /><Skeleton className="h-3 w-28" /></div></div>
              <Skeleton className="mt-4 h-3 w-full" /><Skeleton className="mt-2 h-3 w-3/4" /><Skeleton className="mt-5 h-2 w-full" /><Skeleton className="mt-4 h-9 w-48" />
            </div>
          ))}
        </div>
      ) : projectsQuery.isError && !projects.length ? (
        <ErrorState message={(projectsQuery.error as Error).message} onRetry={() => { void projectsQuery.refetch() }} />
      ) : projects.length === 0 ? (
        <div className="surface"><EmptyState icon={<FolderKanban size={21} />} title="No projects yet" description="Ask your administrator to give you access to a project." /></div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {projects.map((project) => {
            const current = project.id === projectId
            const progress = typeof project.progress === 'number' ? Math.max(0, Math.min(100, project.progress)) : null
            return (
              <article key={project.id} className={cn('surface flex flex-col overflow-hidden p-5', current && 'border-action')}>
                <div className="flex items-start gap-3.5">
                  <Building2 size={22} className="mt-1 shrink-0 text-ink-3" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={statusTone(project.status)} dot>{project.status}</Badge>
                      {current && <Badge tone="gold">Current project</Badge>}
                    </div>
                    <h2 className="mt-1 font-display text-title font-bold leading-snug text-ink">{project.name}</h2>
                    {project.description && <p className="mt-1.5 text-ui leading-relaxed text-ink-2">{project.description}</p>}
                  </div>
                </div>

                <dl className="mt-4 grid gap-x-4 gap-y-2.5 text-label sm:grid-cols-2">
                  {project.client && (
                    <div className="flex items-start gap-2"><Building2 size={14} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-meta font-semibold text-ink-3">Client</dt><dd className="truncate font-semibold text-ink-2">{project.client}</dd></div></div>
                  )}
                  {project.location && (
                    <div className="flex items-start gap-2"><MapPin size={14} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-meta font-semibold text-ink-3">Location</dt><dd className="truncate font-semibold text-ink-2">{project.location}</dd></div></div>
                  )}
                  {project.manager && (
                    <div className="flex items-start gap-2"><UserRound size={14} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-meta font-semibold text-ink-3">Project manager</dt><dd className="truncate font-semibold text-ink-2">{project.manager}</dd></div></div>
                  )}
                  {(project.startDate || project.endDate) && (
                    <div className="flex items-start gap-2"><CalendarRange size={14} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0"><dt className="text-meta font-semibold text-ink-3">Delivery window</dt><dd className="truncate font-semibold text-ink-2">{project.startDate ? formatDate(project.startDate) : '—'} to {project.endDate ? formatDate(project.endDate) : '—'}</dd></div></div>
                  )}
                </dl>

                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-meta">
                    <span className="font-semibold text-ink-3">Reported progress</span>
                    <span className="tabular font-bold text-ink">{progress === null ? '—' : `${progress}%`}</span>
                  </div>
                  <ProgressBar value={progress ?? 0} tone={progress !== null && progress >= 70 ? 'success' : 'gold'} label={`${project.name} progress`} />
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
                  <Button variant={current ? 'primary' : 'secondary'} size="sm" icon={<ArrowRight size={14} />} onClick={() => openProject(project, 'dashboard')}>{current ? 'Open dashboard' : 'Switch to project'}</Button>
                  <Button variant="secondary" size="sm" icon={<Map size={14} />} onClick={() => openProject(project, 'project-overview')}>Site map</Button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <p className="px-1 text-meta leading-relaxed text-ink-3">
        To add a project or change who can open it, ask your administrator.
      </p>
    </div>
  )
}
