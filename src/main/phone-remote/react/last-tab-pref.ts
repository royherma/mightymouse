const LAST_TAB_KEY = 'mm-remote-last-tab'

export type LastTab = 'pad' | 'chat' | 'code'

export function readLastTab(): LastTab {
  try {
    const v = localStorage.getItem(LAST_TAB_KEY)
    return v === 'chat' || v === 'code' ? v : 'pad'
  } catch {
    return 'pad'
  }
}

export function writeLastTab(tab: LastTab): void {
  try {
    localStorage.setItem(LAST_TAB_KEY, tab)
  } catch {
    /* private mode */
  }
}
