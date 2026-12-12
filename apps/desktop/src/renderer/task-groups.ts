import type { Activity } from '../../../../packages/domain/contracts.ts'

export function taskGroups<T extends Pick<Activity, 'status' | 'deadline' | 'assignee' | 'file'>>(items: T[], now: Date) {
  // Deadlines are local calendar dates. Use calendar arithmetic across clock changes.
  const day = (offset: number) => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset)).toISOString().slice(0, 10)
  const today = day(0), end = day(7)
  const open = items.filter(a => !a.file && a.status !== 'Complete')
    .sort((a, b) => (a.deadline || 'z').localeCompare(b.deadline || 'z'))
  return [
    { label: 'Overdue', tasks: open.filter(a => a.deadline && a.deadline < today) },
    { label: 'Next 7 days', tasks: open.filter(a => a.deadline >= today && a.deadline < end) },
    { label: 'Unassigned', tasks: open.filter(a => !a.assignee.trim()) },
  ]
}
