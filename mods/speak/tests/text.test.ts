import { describe, expect, test } from 'claude-code/testing'

import { spoken } from '../hooks/text'

describe('spoken', () => {
  test('a fenced block is announced, not read', () => {
    expect(spoken('Run this:\n```sh\nrm -rf build\n```\nDone.')).toBe('Run this:\nCode block.\nDone.')
  })

  test('an unclosed fence hides the rest', () => {
    expect(spoken('Before.\n```\nconst a = 1')).toBe('Before.\nCode block.')
  })

  test('inline marks go, their words stay', () => {
    expect(spoken('Use **bold**, _soft_ and `code` here.')).toBe('Use bold, soft and code here.')
  })

  test('an underscore inside a word stays', () => {
    expect(spoken('Call snake_case now.')).toBe('Call snake_case now.')
  })

  test('a link reads as its label, a bare address as link', () => {
    expect(spoken('See [the guide](https://a.example/x) or https://b.example/y now.')).toBe('See the guide or link now.')
  })

  test('headings and list items end as sentences', () => {
    expect(spoken('## Plan\n- first\n2. second\n- [x] third')).toBe('Plan.\nfirst.\nsecond.\nthird.')
  })

  test('a table reads as its cells, without the rule', () => {
    expect(spoken('| Name | Size |\n| --- | --- |\n| core | 4 |')).toBe('Name, Size.\ncore, 4.')
  })

  test('quotes, rules and empty lines drop out', () => {
    expect(spoken('> quoted\n\n---\n\nafter')).toBe('quoted.\nafter.')
  })

  test('each sentence gets its own line', () => {
    expect(spoken('One thing. Another thing! A third? Yes.')).toBe('One thing.\nAnother thing!\nA third?\nYes.')
  })

  test('a version number is not split', () => {
    expect(spoken('Version 1.2.3 is out.')).toBe('Version 1.2.3 is out.')
  })

  test('text with nothing to say is empty', () => {
    expect(spoken('***\n\n---\n\n   ')).toBe('')
  })
})
