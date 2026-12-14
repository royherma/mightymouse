#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const DEFAULT_MCP_URL = 'http://127.0.0.1:17781/mcp'

const USAGE = `MightyMouse CLI — drive your signed-in Browser tab, local agents, and phone relay.

Usage:
  mightymouse-code browser open <url>
  mightymouse-code browser read [--brief]
  mightymouse-code browser press <ref> [--user-asked] [--confirm]
  mightymouse-code browser select <ref> <option>
  mightymouse-code browser key <key> [--ref <ref>]
  mightymouse-code browser scroll [down|up] [--ref <ref>]
  mightymouse-code browser type <ref> <text>
  mightymouse-code browser fill <instruction> [--file <path> ...]
  mightymouse-code browser attach <path...> [--ref <ref>]
  mightymouse-code desktop tabs [--browser chrome|safari|arc|brave|edge|firefox]
  mightymouse-code desktop focus <url-or-title> [--browser ...]
  mightymouse-code desktop read|press|type|select|key|scroll ...   (the active tab of real Chrome)
  mightymouse-code screen read [--app "Google Chrome"]
  mightymouse-code screen <goal> [--app "Google Chrome"]
  mightymouse-code ask <question> [--options a,b,c] [--capture]
  mightymouse-code approve <action> [--risk low|medium|high] [--capture]
  mightymouse-code notify <message> [--capture]
  mightymouse-code agents
  mightymouse-code delegate <agent> <task>
  mightymouse-code call <tool-name> [json-args]
`

function parseFlags(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true
    } else if (key === 'file') {
      ;(flags.file ??= []).push(next)
      i++
    } else {
      flags[key] = next
      i++
    }
  }
  return { positional, flags }
}

function buildToolCall(argv) {
  const [cmd, ...rest] = argv
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') return { help: true }

  if (cmd === 'browser') {
    const [sub, ...subRest] = rest
    const { positional, flags } = parseFlags(subRest)
    if (sub === 'open' && positional[0]) return { name: 'browser_open', arguments: { url: positional[0] } }
    if (sub === 'read') return { name: 'browser_read', arguments: flags.brief ? { brief: true } : {} }
    if (sub === 'select' && positional[1])
      return { name: 'browser_select', arguments: { ref: positional[0], option: positional.slice(1).join(' ') } }
    if (sub === 'key' && positional[0])
      return { name: 'browser_key', arguments: { key: positional[0], ...(flags.ref ? { ref: String(flags.ref) } : {}) } }
    if (sub === 'scroll')
      return { name: 'browser_scroll', arguments: { direction: positional[0] === 'up' ? 'up' : 'down', ...(flags.ref ? { ref: String(flags.ref) } : {}) } }
    if (sub === 'press' && positional[0]) {
      return {
        name: 'browser_press',
        arguments: { ref: positional[0], ...(flags['user-asked'] ? { user_asked: true } : {}), ...(flags.confirm ? { confirm: true } : {}) }
      }
    }
    if (sub === 'type' && positional[0] && positional.length >= 2) {
      return { name: 'browser_type', arguments: { ref: positional[0], text: positional.slice(1).join(' ') } }
    }
    if (sub === 'fill' && positional.length >= 1) {
      return {
        name: 'browser_fill',
        arguments: { instruction: positional.join(' '), ...(flags.file ? { files: flags.file } : {}) }
      }
    }
    if (sub === 'attach' && positional.length >= 1) {
      return {
        name: 'browser_attach',
        arguments: { files: positional, ...(typeof flags.ref === 'string' ? { ref: flags.ref } : {}) }
      }
    }
    return { error: `Unknown or incomplete browser command: ${sub ?? '(none)'}` }
  }

  if (cmd === 'desktop' || cmd === 'chrome') {
    const [sub, ...subRest] = rest
    const { positional, flags } = parseFlags(subRest)
    const browser = typeof flags.browser === 'string' ? flags.browser : cmd === 'chrome' ? 'chrome' : undefined
    if (sub === 'tabs') {
      return { name: 'desktop_browser_tabs', arguments: { ...(browser ? { browser } : {}) } }
    }
    if (sub === 'focus' && positional.length >= 1) {
      return {
        name: 'desktop_browser_focus',
        arguments: { target: positional.join(' '), ...(browser ? { browser } : {}) }
      }
    }
    const b = browser ? { browser } : {}
    if (sub === 'read') return { name: 'desktop_browser_read', arguments: { ...b, ...(flags.brief ? { brief: true } : {}) } }
    if (sub === 'press' && positional[0])
      return {
        name: 'desktop_browser_press',
        arguments: { ref: positional[0], ...b, ...(flags['user-asked'] ? { user_asked: true } : {}), ...(flags.confirm ? { confirm: true } : {}) }
      }
    if (sub === 'type' && positional[1])
      return { name: 'desktop_browser_type', arguments: { ref: positional[0], text: positional.slice(1).join(' '), ...b } }
    if (sub === 'select' && positional[1])
      return { name: 'desktop_browser_select', arguments: { ref: positional[0], option: positional.slice(1).join(' '), ...b } }
    if (sub === 'key' && positional[1]) return { name: 'desktop_browser_key', arguments: { key: positional[0], ref: positional[1], ...b } }
    if (sub === 'scroll')
      return { name: 'desktop_browser_scroll', arguments: { direction: positional[0] === 'up' ? 'up' : 'down', ...(flags.ref ? { ref: String(flags.ref) } : {}), ...b } }
    return { error: `Unknown or incomplete desktop browser command: ${sub ?? '(none)'}` }
  }

  const { positional, flags } = parseFlags(rest)
  if (cmd === 'screen' && positional[0] === 'read') {
    return {
      name: 'screen_read',
      arguments: { ...(typeof flags.app === 'string' ? { app: flags.app } : {}) }
    }
  }
  if (cmd === 'screen' && positional.length >= 1) {
    return {
      name: 'screen_do',
      arguments: {
        goal: positional.join(' '),
        ...(typeof flags.app === 'string' ? { app: flags.app } : {})
      }
    }
  }
  if (cmd === 'ask' && positional.length >= 1) {
    const options = typeof flags.options === 'string' ? flags.options.split(',').map((s) => s.trim()).filter(Boolean) : undefined
    return {
      name: 'ask',
      arguments: {
        question: positional.join(' '),
        ...(options?.length ? { options } : {}),
        ...(flags.capture ? { capture: true } : {})
      }
    }
  }
  if (cmd === 'approve' && positional.length >= 1) {
    return {
      name: 'approve',
      arguments: {
        action: positional.join(' '),
        ...(typeof flags.risk === 'string' ? { risk: flags.risk } : {}),
        ...(flags.capture ? { capture: true } : {})
      }
    }
  }
  if (cmd === 'notify' && positional.length >= 1) {
    return {
      name: 'notify',
      arguments: {
        message: positional.join(' '),
        ...(flags.capture ? { capture: true } : {})
      }
    }
  }
  if (cmd === 'agents') return { name: 'agents', arguments: {} }
  if (cmd === 'delegate' && positional[0] && positional.length >= 2) {
    return { name: 'delegate', arguments: { agent: positional[0], task: positional.slice(1).join(' ') } }
  }
  if (cmd === 'call' && positional[0]) {
    try {
      const parsed = positional[1] ? JSON.parse(positional.slice(1).join(' ')) : {}
      return { name: positional[0], arguments: parsed }
    } catch (err) {
      return { error: `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}` }
    }
  }
  return { error: `Unknown command: ${cmd}` }
}

export async function runCli(argv, mcpUrl = DEFAULT_MCP_URL) {
  const parsed = buildToolCall(argv)
  if (parsed.help) {
    process.stdout.write(USAGE)
    return 0
  }
  if (parsed.error) {
    process.stderr.write(`${parsed.error}\n\n${USAGE}`)
    return 2
  }
  const client = new Client({ name: 'mightymouse-cli', version: '0.3.0' })
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        'x-mightymouse-from': process.env.MM_CLI_FROM || 'Grok Bot CLI',
        'x-mightymouse-cwd': process.cwd()
      }
    }
  })
  try {
    await client.connect(transport)
    const result = await client.callTool({ name: parsed.name, arguments: parsed.arguments })
    const text = (result.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n')
    if (text) process.stdout.write(`${text}\n`)
    return result.isError ? 1 : 0
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/ECONNREFUSED|fetch failed/i.test(msg)) {
      process.stderr.write('MightyMouse is not running on this computer. Open MightyMouse and try again.\n')
    } else {
      process.stderr.write(`MightyMouse call failed: ${msg}\n`)
    }
    return 1
  } finally {
    await client.close().catch(() => {})
  }
}

// npm starts this through a symlink, so compare real paths.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code))
}
