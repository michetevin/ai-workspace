import { useEffect, useState } from 'react'
import type { Activity, Project } from '../../../../packages/domain/contracts.ts'
import { workspaceUrl } from './navigation.tsx'
import { taskGroups } from './task-groups.ts'

export function Priorities({ projects, activities }: { projects: Project[], activities: Activity[] }) {
  const [now, setNow] = useState(() => new Date())
  const [selected, select] = useState<number>()
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])
  const titles = new Map(projects.map(p => [p.id, p.title]))
  const groups = taskGroups(activities.filter(a => titles.has(a.projectId)), now)
  if (!projects.length) return null
  const current = selected === undefined ? undefined : groups[selected]
  return <section className="priorities" aria-label="Team priorities">
    <div className="priority-strip">{groups.map(({ label, tasks }, index) =>
      <button key={label} aria-expanded={selected === index} onClick={() => select(selected === index ? undefined : index)}>
        <strong>{tasks.length}</strong><span>{label}</span><span aria-hidden="true">{selected === index ? '−' : '+'}</span>
      </button>)}</div>
    {current && <div className="priority-list">
      {!current.tasks.length && <p>No open tasks in this list.</p>}
      {current.tasks.map(task => {
        const url = workspaceUrl(task.projectId, task.parentActivityId)
        url.searchParams.set('details', task.id)
        return <a key={task.id} href={url.href}>
          <span><b>{task.title}</b><small>{titles.get(task.projectId)}</small></span>
          <span>{task.assignee || 'Unassigned'}</span>
          <time>{task.deadline || 'No due date'}</time><span aria-hidden="true">→</span>
        </a>
      })}
    </div>}
  </section>
}
