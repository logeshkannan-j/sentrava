import { useQuery } from '@tanstack/react-query'
import { ChevronRight, FolderKanban } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { getProjects } from '../lib/api'
import type { ProjectSummary } from '../lib/types'
import { cn, formatDate, statusTone } from '../lib/utils'
import { Badge, PageHeader, Panel, ProgressBar } from '../components/ui/primitives'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'

const DAY = 86_400_000
const plural = (count: number, word: string) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`

/** Reported progress from 0 to 100, or null when the project has not reported any. */
function progressOf(project: ProjectSummary): number | null {
  return typeof project.progress === 'number' ? Math.max(0, Math.min(100, Math.round(project.progress))) : null
}

/** The completion date, with the days left while the project is still running. */
function completion(project: ProjectSummary): string {
  if (!project.endDate) return ''
  const date = formatDate(project.endDate)
  const days = Math.ceil((new Date(`${project.endDate}T23:59:59`).getTime() - Date.now()) / DAY)
  if (days < 1 || /complete|closed|handed over/i.test(project.status)) return date
  return `${date}, in ${plural(days, 'day')}`
}

/** One project when there is only one; a list to pick from when there are several. */
export function ProjectsPage() {
  const { projectId, setProjectId, navigate, projects: contextProjects } = useApp()
  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: ({ signal }) => getProjects(signal) })
  const projects = projectsQuery.data?.projects ?? contextProjects
  const several = projects.length > 1

  const open = (project: ProjectSummary) => {
    setProjectId(project.id)
    navigate('dashboard')
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        note={several && projectId === 'all' ? 'Showing all projects together. Pick one project to add or change records.' : undefined}
      />

      {projectsQuery.isLoading && !projects.length ? (
        <div className="surface space-y-3 p-5" aria-busy="true"><Skeleton className="h-5 w-56" /><Skeleton className="h-4 w-full max-w-lg" /><Skeleton className="h-4 w-full max-w-xs" /></div>
      ) : projectsQuery.isError && !projects.length ? (
        <ErrorState message={(projectsQuery.error as Error).message} onRetry={() => { void projectsQuery.refetch() }} />
      ) : projects.length === 0 ? (
        <Panel><EmptyState icon={<FolderKanban size={22} strokeWidth={1.7} />} title="No projects yet" description="Ask your administrator for access to a project." /></Panel>
      ) : !several ? (
        <ProjectSummaryPanel project={projects[0]} />
      ) : (
        <Panel flush aria-label="Projects">
          <ul className="divide-y divide-line-soft">
            {projects.map((project) => <ProjectRow key={project.id} project={project} current={project.id === projectId} onOpen={() => open(project)} />)}
          </ul>
        </Panel>
      )}
    </div>
  )
}

/** The only project: what it is, where, who runs it and how far along it is. */
function ProjectSummaryPanel({ project }: { project: ProjectSummary }) {
  const progress = progressOf(project)
  const facts = [
    { label: 'Client', value: project.client },
    { label: 'Location', value: project.location },
    { label: 'Project manager', value: project.manager },
    { label: 'Start', value: project.startDate ? formatDate(project.startDate) : '' },
    { label: 'Completion', value: completion(project) },
  ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value))
  return (
    <Panel title={project.name} action={<Badge tone={statusTone(project.status)} dot>{project.status}</Badge>}>
      {project.description && <p className="max-w-[75ch] text-ui leading-relaxed text-ink-2">{project.description}</p>}
      {(facts.length > 0 || progress !== null) && (
        <dl className={cn('grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3', project.description && 'mt-4')}>
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-label text-ink-3">{fact.label}</dt>
              <dd className="mt-0.5 break-words text-ui font-semibold leading-snug text-ink">{fact.value}</dd>
            </div>
          ))}
          {progress !== null && (
            <div className="min-w-0">
              <dt className="text-label text-ink-3">Progress</dt>
              <dd className="mt-0.5">
                <span className="tabular text-ui font-semibold text-ink">{progress}%</span>
                <ProgressBar value={progress} tone="info" className="mt-1.5 max-w-56" label={`${project.name} progress`} />
              </dd>
            </div>
          )}
        </dl>
      )}
    </Panel>
  )
}

/** One project in the list. Pressing it switches to that project and opens its dashboard. */
function ProjectRow({ project, current, onOpen }: { project: ProjectSummary; current: boolean; onOpen: () => void }) {
  const progress = progressOf(project)
  const where = [project.client, project.location].filter(Boolean).join(', ')
  const end = completion(project)
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={current ? 'true' : undefined}
        className="flex w-full items-center gap-4 px-4 py-4 text-left transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2 sm:px-5"
      >
        <span className="grid min-w-0 flex-1 gap-x-8 gap-y-3 md:grid-cols-[minmax(0,1fr)_14rem] md:items-center">
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span className="text-lead font-semibold leading-snug text-ink">{project.name}</span>
              <Badge tone={statusTone(project.status)} dot>{project.status}</Badge>
              {current && <Badge tone="info">Current project</Badge>}
            </span>
            {where && <span className="mt-1 block text-label leading-snug text-ink-2">{where}</span>}
            {end && <span className="mt-0.5 block text-meta text-ink-3">Completion {end}</span>}
          </span>
          {progress !== null && (
            <span className="block min-w-0">
              <span className="mb-1.5 flex items-baseline justify-between gap-3 text-meta text-ink-3">
                Progress <span className="tabular text-label font-semibold text-ink">{progress}%</span>
              </span>
              <span className="block h-1.5 overflow-hidden rounded-full bg-surface-3"><span className="block h-full rounded-full bg-action" style={{ width: `${progress}%` }} /></span>
            </span>
          )}
        </span>
        <ChevronRight size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
      </button>
    </li>
  )
}
