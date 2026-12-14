import { createHash } from 'crypto'
import { isOwnBundleId } from '../../../shared/app-context'
import { CONFIG } from '../../../shared/config'
import { normalizeLabel } from '../../../shared/rank-options'
import { context } from '../../platform'
import { dumpElements } from '../capabilities/ui-dump'
import {
  isPressable,
  isTextTarget,
  rankElements,
  type AxElement,
  type AxFrame
} from '../capabilities/ui-rank'

export interface ScreenItem {
  key: string
  label: string
  role: string
  frame?: AxFrame
  value?: string
}

export interface Observation {
  bundleId: string
  appName: string
  windowTitle: string
  urlHost: string
  pressables: ScreenItem[]
  fields: ScreenItem[]
  offscreen: ScreenItem[]
  popupOpen: boolean
  modalOpen: boolean
  fingerprint: string
  frontIsTarget: boolean
  frontMs: number
  axMs: number
}

const SECURE_ROLE = 'AXSecureTextField'
const PASSWORD_LABEL_RE = /pass(word|code|phrase)|\bpin\b|security code|cvv|cvc/i

const ROLE_WORDS: Record<string, string> = {
  AXButton: 'button',
  AXLink: 'link',
  AXMenuItem: 'menu item',
  AXMenuButton: 'menu',
  AXPopUpButton: 'dropdown',
  AXCheckBox: 'checkbox',
  AXRadioButton: 'option',
  AXTab: 'tab',
  AXTextField: 'text field',
  AXTextArea: 'text area',
  AXSearchField: 'search field',
  AXComboBox: 'dropdown or search field',
  AXStaticText: 'option',
  [SECURE_ROLE]: 'password field'
}

export function isSecretField(item: ScreenItem): boolean {
  return item.role === SECURE_ROLE || PASSWORD_LABEL_RE.test(item.label)
}

export function describeItem(item: ScreenItem): string {
  const label = item.label.slice(0, CONFIG.COMPUTER_USE.MAX_LABEL_CHARS)
  const value = (item.value ?? '').replace(/\s+/g, ' ').slice(0, CONFIG.COMPUTER_USE.MAX_LABEL_CHARS)
  const now = value !== '' && value !== label ? ` (now: ${value})` : ''
  return `${ROLE_WORDS[item.role] ?? 'control'}: ${label}${now}`
}

const READ_ONLY_RE =
  /\b(do(es)? ?n[o']?t|never|without|no need to|don'?t) (click|press|type|change|touch|fill|submit)|\bread[- ]only\b|^\s*(report|read|list|describe|summari[sz]e|inspect|tell me|what|which)\b/i

export function isReadOnlyGoal(goal: string): boolean {
  return READ_ONLY_RE.test(goal)
}

export function summarizeObservation(screen: Observation): string {
  const parts = [`App: ${screen.appName}`]
  if (screen.windowTitle) parts.push(`Window: ${screen.windowTitle}`)
  if (screen.urlHost) parts.push(`Site: ${screen.urlHost}`)
  if (screen.popupOpen) parts.push('A popup list is open')
  else if (screen.modalOpen) parts.push('A dialog is open')
  if (screen.fields.length > 0) parts.push(`Fields: ${screen.fields.map(describeItem).join(' | ')}`)
  if (screen.pressables.length > 0)
    parts.push(`${screen.popupOpen ? 'Options' : 'Controls'}: ${screen.pressables.map(describeItem).join(' | ')}`)
  return parts.join('. ')
}

const OPENS_LIST_ROLES = new Set(['AXComboBox', 'AXPopUpButton'])

function isPressableHere(el: AxElement): boolean {
  if (normalizeLabel(el.label) === '') return false
  return isPressable(el) || el.popup === true || OPENS_LIST_ROLES.has(el.role)
}

function isField(el: AxElement): boolean {
  return (isTextTarget(el) || el.role === SECURE_ROLE) && normalizeLabel(el.label) !== ''
}

function urlHostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function toItems(
  elements: readonly AxElement[],
  goal: string,
  prefix: string,
  keep: (el: AxElement) => boolean,
  limit: number
): ScreenItem[] {
  const firstOf = new Map<string, AxElement>()
  for (const el of elements) {
    if (!keep(el)) continue
    const label = normalizeLabel(el.label)
    if (!firstOf.has(label)) firstOf.set(label, el)
  }
  return rankElements(elements, { transcript: goal, limit, keep }).map((option, i) => ({
    key: `${prefix}${i + 1}`,
    label: option.value,
    role: firstOf.get(option.value)?.role ?? '',
    frame: firstOf.get(option.value)?.frame,
    value: firstOf.get(option.value)?.value
  }))
}

function scopeToOverlay(
  elements: readonly AxElement[],
  popupOpen: boolean,
  modalOpen: boolean
): readonly AxElement[] {
  if (popupOpen) return elements.filter((el) => el.popup === true)
  if (modalOpen) return elements.filter((el) => el.inDialog === true)
  return elements
}

export async function observeScreen(
  goal: string,
  fallbackBundleIds: readonly string[]
): Promise<Observation> {
  const frontStarted = Date.now()
  const front = await context.readFrontmostScreen().catch(() => null)
  const frontMs = Date.now() - frontStarted

  const frontIsUs = isOwnBundleId(front?.bundleId ?? '')
  const bundleId =
    front && !frontIsUs
      ? front.bundleId
      : (fallbackBundleIds.find((id) => id !== '' && !isOwnBundleId(id)) ?? '')

  const axStarted = Date.now()
  const elements = bundleId === '' ? [] : await dumpElements(bundleId)
  const axMs = Date.now() - axStarted

  const popupOpen = elements.some((el) => el.popup === true)
  const modalOpen = elements.some((el) => el.inDialog === true)
  const reachable = scopeToOverlay(elements, popupOpen, modalOpen)
  const visible = reachable.filter((el) => el.offscreen !== true)
  const fieldLimit = Math.floor(CONFIG.COMPUTER_USE.MAX_ITEMS / 4)
  const fields = toItems(visible, goal, 'f', isField, fieldLimit)
  const pressables = toItems(
    visible,
    goal,
    'c',
    isPressableHere,
    CONFIG.COMPUTER_USE.MAX_ITEMS - fields.length
  )

  const shown = new Set(visible.filter(isPressableHere).map((el) => normalizeLabel(el.label)))
  const offscreen = toItems(
    reachable.filter((el) => el.offscreen === true && !shown.has(normalizeLabel(el.label))),
    goal,
    'o',
    isPressableHere,
    CONFIG.COMPUTER_USE.MAX_OFFSCREEN_ITEMS
  )

  const windowTitle = frontIsUs ? '' : (front?.title ?? '')
  const fingerprint = createHash('sha1')
    .update(bundleId)
    .update(windowTitle)
    .update(popupOpen ? 'popup' : '')
    .update(elements.map((el) => `${el.role}:${el.label}=${el.value ?? ''}`).join('\n'))
    .digest('hex')

  return {
    bundleId,
    appName: frontIsUs ? bundleId : (front?.appName ?? bundleId),
    windowTitle,
    urlHost: frontIsUs ? '' : urlHostOf(front?.url ?? ''),
    pressables,
    fields,
    offscreen,
    popupOpen,
    modalOpen,
    fingerprint,
    frontIsTarget: front !== null && !frontIsUs,
    frontMs,
    axMs
  }
}
