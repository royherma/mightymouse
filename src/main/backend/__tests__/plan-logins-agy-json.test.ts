import { describe, expect, it, vi } from 'vitest'

vi.mock('../../store/paths', () => ({ PATHS: { ROOT: '/tmp/mm-agy-json-unused' } }))
vi.mock('../../platform', () => ({ shell: { env: () => ({}) }, resolveBinary: () => null, clearBinaryCache: () => {} }))
vi.mock('../adapters', () => ({ BACKENDS: {} }))

import { parseAgyUsage } from '../plan-logins'

const TEXT =
  'Gemini Models\tWeekly Limit Remaining\t78%\t2026-12-13T03:51:18Z\n' +
  'Gemini Models\tFive Hour Limit Remaining\t100%\t2026-12-10T02:01:29Z\n' +
  'Claude and GPT models\tWeekly Limit Remaining\t100%\t2026-12-11T07:11:12Z\n' +
  'Claude and GPT models\tFive Hour Limit Remaining\t100%\t\n'

// Verbatim `agy usage --json`, 2026-12-10 (descriptions trimmed).
const REAL_JSON = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  response: TEXT,
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.7780330181121826, reset_time: '2026-12-13T03:51:18Z' },
            { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1, reset_time: '2026-12-10T02:01:29Z' }
          ]
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1, reset_time: '2026-12-11T07:11:12Z' },
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 }
          ]
        }
      ]
    }
  }
})

const EXPECTED = [
  { name: 'five_hour', usedPct: 0, resetsAt: Date.parse('2026-12-10T02:01:29Z'), label: 'Gemini' },
  { name: 'week', usedPct: 22, resetsAt: Date.parse('2026-12-13T03:51:18Z'), label: 'Gemini' },
  { name: 'week', usedPct: 0, resetsAt: Date.parse('2026-12-11T07:11:12Z'), label: 'Claude and GPT' }
]

describe('parseAgyUsage on `agy usage --json`', () => {
  it('reads the structured groups: fraction left becomes % used, five-hour before weekly, bucket with no reset dropped', () => {
    expect(parseAgyUsage(REAL_JSON)).toEqual(EXPECTED)
  })

  it('agrees with the text parser on the same account', () => {
    expect(parseAgyUsage(TEXT)).toEqual(EXPECTED)
  })

  it('tells the five-hour bucket by its window field when the name is missing', () => {
    const out = parseAgyUsage(
      JSON.stringify({
        command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.9, reset_time: '2026-12-10T02:00:00Z' }] }] } }
      })
    )
    expect(out).toEqual([{ name: 'five_hour', usedPct: 10, resetsAt: Date.parse('2026-12-10T02:00:00Z'), label: 'Gemini' }])
  })

  it('tells the five-hour bucket by its name when the window field is missing', () => {
    const out = parseAgyUsage(
      JSON.stringify({
        command: {
          data: {
            groups: [
              { name: 'Gemini Models', buckets: [{ name: 'Five Hour Limit Remaining', remaining_fraction: 0.25, reset_time: '2026-12-10T02:00:00Z' }] }
            ]
          }
        }
      })
    )
    expect(out).toEqual([{ name: 'five_hour', usedPct: 75, resetsAt: Date.parse('2026-12-10T02:00:00Z'), label: 'Gemini' }])
  })

  it('skips groups with no name or no buckets and buckets with a non-number fraction or bad date', () => {
    const out = parseAgyUsage(
      JSON.stringify({
        command: {
          data: {
            groups: [
              { buckets: [{ window: '5h', remaining_fraction: 0.5, reset_time: '2026-12-10T02:00:00Z' }] },
              { name: 'Empty Models' },
              {
                name: 'Gemini Models',
                buckets: [
                  { window: '5h', remaining_fraction: '50%', reset_time: '2026-12-10T02:00:00Z' },
                  { window: 'weekly', remaining_fraction: 0.5, reset_time: 'soon' },
                  { window: 'weekly', remaining_fraction: 0.4, reset_time: '2026-12-13T00:00:00Z' }
                ]
              }
            ]
          }
        }
      })
    )
    expect(out).toEqual([{ name: 'week', usedPct: 60, resetsAt: Date.parse('2026-12-13T00:00:00Z'), label: 'Gemini' }])
  })

  it('falls back to the text in `response` when the groups give nothing', () => {
    expect(parseAgyUsage(JSON.stringify({ response: TEXT, command: { data: { groups: [] } } }))).toEqual(EXPECTED)
    expect(parseAgyUsage(JSON.stringify({ response: TEXT }))).toEqual(EXPECTED)
  })

  it('JSON with neither groups nor a response text yields no windows', () => {
    expect(parseAgyUsage(JSON.stringify({ status: 'ERROR' }))).toEqual([])
  })

  it('broken JSON yields no windows instead of throwing', () => {
    expect(parseAgyUsage('{"command": {"data": ')).toEqual([])
  })
})
