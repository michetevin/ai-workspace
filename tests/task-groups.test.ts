import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taskGroups } from '../apps/desktop/src/renderer/task-groups.ts'

test('local week includes today, rolls across years and ignores completed work and files', () => {
  const task = (deadline: string, assignee = 'Lee') => ({ deadline, assignee, status: 'Planned' as const })
  const items = [task(''), task('2027-01-05'), task('2027-01-04'), task('2026-12-29'),
    task('2026-12-28', ''), task('', ' '), { ...task('2026-12-01'), status: 'Complete' as const },
    { ...task('2026-12-10'), file: { kind: 'document' as const, name: 'Notes.odt' } }]
  const lists = taskGroups(items, new Date(2026, 11, 29, 23, 45))
  assert.deepEqual(lists.map(g => g.tasks.map(a => a.deadline)),
    [['2026-12-28'], ['2026-12-29', '2027-01-04'], ['2026-12-28', '']])
})
