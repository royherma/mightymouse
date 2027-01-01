import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, expect, it, vi } from 'vitest'
import type { AgentSession } from '../../agent-relay/mcp/http-listener'

const h = vi.hoisted(() => ({ home: '', sessions: [] as unknown[] }))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => h.home }))
vi.mock('../../agent-relay/mcp/http-listener', () => ({ liveAgentSessions: () => h.sessions }))
vi.mock('../../ipc/agent-relay', () => ({ rowName: (s: AgentSession) => s.stated }))

h.home = mkdtempSync(join(tmpdir(), 'mm-sinks-'))
afterAll(() => rmSync(h.home, { recursive: true, force: true }))

it("describes an agent on a second Claude login by its latest reply, in a folder with a space", async () => {
  const dir = join(h.home, '.claude-work', 'projects', '-work-my-app')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'second.jsonl'),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'The checkout button is green now' }] } })
  )
  h.sessions = [{ label: 'app', sessionId: 'second', cwd: '/work/my app', since: Date.now(), facts: { pid: process.pid, repo: 'app' } }]
  const { collectAgentSinks, groupAgentSinksByProject } = await import('../agent-sinks')
  expect(JSON.stringify(groupAgentSinksByProject(collectAgentSinks()))).toContain('The checkout button is green now')
})
