import { describe, it, expect } from 'vitest'
import { isAppThemeId } from '../config/theme-tokens'

describe('isAppThemeId', () => {
  it('rejects Object.prototype keys a settingsSave patch could carry', () => {
    for (const id of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) expect(isAppThemeId(id), id).toBe(false)
  })
})
