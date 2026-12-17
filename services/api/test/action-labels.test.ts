// Every action the server records has words on the page that shows it: the
// staff audit log (apps/web AuditLog.tsx) and an organization's activity
// (apps/web OrgActivity.tsx). A new action without a label fails here, so no
// raw id like "invite.company" or "recovery.set" reaches a reader.

import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = join(process.cwd(), '../..')
const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : []
})
const code = sources(join(root, 'services/api/src')).map((p) => readFileSync(p, 'utf8')).join('\n')
const labels = (file: string) => new Set([...readFileSync(join(root, file), 'utf8').matchAll(/^\s*'([a-z0-9-]+\.[a-z0-9-]+)': '/gm)].map((m) => m[1]!))
const written = (fn: string) => new Set([...code.matchAll(new RegExp(`\\b${fn}\\(app,[^;]*?'([a-z0-9-]+\\.[a-z0-9-]+)'`, 'g'))].map((m) => m[1]!))

test('every staff audit action has a label in the audit log', () => {
  const actions = written('audit')
  assert.ok(actions.size > 30, `found only ${actions.size} audit actions; is the pattern still right?`)
  const have = labels('apps/web/src/features/admin/AuditLog.tsx')
  assert.deepEqual([...actions].filter((a) => !have.has(a)), [])
})

test('every organization event has a label on the activity page', () => {
  // Written by name, plus the two made at run time: items reported by a
  // member's app (item.view, reveal, copy, fill) and member.remove / leave.
  const actions = new Set([...written('orgEvent'), 'item.view', 'item.reveal', 'item.copy', 'item.fill', 'member.remove', 'member.leave'])
  assert.ok(actions.size > 20, `found only ${actions.size} organization events; is the pattern still right?`)
  const have = labels('apps/web/src/features/console/OrgActivity.tsx')
  assert.deepEqual([...actions].filter((a) => !have.has(a)), [])
})

test('every notification has words in the bell', () => {
  const kinds = [...readFileSync(join(root, 'services/api/src/inbox.ts'), 'utf8').matchAll(/^  \| '([a-z-]+)'/gm)].map((m) => m[1]!)
  assert.ok(kinds.length > 15, `found only ${kinds.length} kinds; is the pattern still right?`)
  const bell = readFileSync(join(root, 'apps/web/src/ui/Notifications.tsx'), 'utf8')
  assert.deepEqual(kinds.filter((k) => !bell.includes(`case '${k}':`)), [])
})

test('every security event has words in the person\'s activity list', () => {
  const src = (f: string) => readFileSync(join(root, f), 'utf8')
  const kinds = [...src('services/api/src/routes/activity.ts').matchAll(/^  \| '([a-z0-9-]+)'/gm), ...src('services/api/src/staff-notice.ts').matchAll(/^  '(staff-[a-z0-9-]+)': /gm)].map((m) => m[1]!)
  assert.ok(kinds.length > 30, `found only ${kinds.length} kinds; is the pattern still right?`)
  const page = src('apps/web/src/features/settings/Devices.tsx')
  // A deleted account has no list to read.
  assert.deepEqual(kinds.filter((k) => k !== 'staff-deleted' && !page.includes(`'${k}': '`)), [])
})
