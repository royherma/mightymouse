import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildAgentRelayMcpServer, type BuildMcpOptions } from '../build-server'

async function toolNames(options?: BuildMcpOptions): Promise<string[]> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await buildAgentRelayMcpServer('Grok Bot', undefined, undefined, undefined, undefined, options).connect(serverTransport)
  const client = new Client({ name: 'cloud-mode-test', version: '0' })
  await client.connect(clientTransport)
  return (await client.listTools()).tools.map((t) => t.name)
}

describe('tools an agent outside this computer gets', () => {
  it('can ask and use the Browser tab, but cannot answer its own approval, publish, or search photos', async () => {
    const cloud = await toolNames({ cloudMode: true })
    expect(cloud).toEqual(expect.arrayContaining(['ask', 'approve', 'notify', 'browser_open', 'browser_read']))
    const localOnly = ['relay_resolve', 'relay_dismiss', 'relay_pending', 'relay_deck', 'photos_search', 'photos_fetch', 'publish_site', 'set_project_icon', 'recap', 'wrap_up']
    expect(cloud.filter((name) => localOnly.includes(name))).toEqual([])
  })

  it('can start or steer other agents only when allowed', async () => {
    const starts = (names: string[]): string[] =>
      names.filter((n) => ['delegate', 'agents', 'task', 'sessions_list', 'session_read', 'session_send'].includes(n))
    expect(starts(await toolNames({ cloudMode: true }))).toEqual([])
    expect(starts(await toolNames({ cloudMode: true, allowDelegate: false }))).toEqual([])
    expect(starts(await toolNames({ cloudMode: true, allowDelegate: true }))).toEqual(
      expect.arrayContaining(['delegate', 'sessions_list', 'session_read', 'session_send'])
    )
  })
})
