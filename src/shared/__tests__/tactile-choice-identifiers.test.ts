import { expect, it } from 'vitest'
import { extractExplicitChoices } from '../tactile-suggest'

it('sends the option with its file and variable names intact', () => {
  const [first] = extractExplicitChoices('1. Rename user_id in ~/app/db_schema.sql\n2. Leave it')
  expect(first.sendText).toBe('Go with option 1: Rename user_id in ~/app/db_schema.sql')
})
