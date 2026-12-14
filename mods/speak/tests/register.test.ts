import type { CommandRunInput, On } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import { settingsOf, valueOf } from '../hooks/register'
import { textOf } from './text-of'

const SPEAK: CommandRunInput = {
  command: 'speak',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 160 },
}

function world(on: On) {
  on('session.messages', () => ({ value: [] }))
  on('config.list', () => ({ value: [] }))
  on('config.set', ($, e) => ({ value: e.value }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine'] }))
}

function reply(text: string) {
  return { component: 'AssistantMessage', surface: 'terminal', requestId: 'r1', props: { text, isFirstOfReply: true } } as const
}

describe('register', () => {
  test('a reply keeps its text and gains a play pill', async ($, on) => {
    world(on)
    const drawn = textOf(await $.ui.render(reply('Hello there.')))
    expect(drawn).toContain('engine')
    expect(drawn).toContain('Play')
  })

  test('a reply with nothing to say gets no pill', async ($, on) => {
    world(on)
    expect(textOf(await $.ui.render(reply('---')))).toBe('engine')
  })

  test('reading the whole reply marks its blocks as playing', async ($, on) => {
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine'] }))
    on('config.list', () => ({ value: [] }))
    on('env.get', () => ({ value: '/home/u' }))
    on('process.spawn', async function* () {
      await new Promise(() => undefined)
      yield { stream: 'stdout', text: '' } as const
      return { value: { code: 0, signal: null } }
    })
    on('session.messages', () => ({
      value: [
        { role: 'user', text: 'hi' },
        { role: 'assistant', text: 'Hello there.' },
      ] as never,
    }))
    expect(await $.command.run(SPEAK)).toEqual({ text: 'Reading the latest reply.' })
    expect(textOf(await $.ui.render(reply('Hello there.')))).toContain('Stop')
    expect(textOf(await $.ui.render(reply('Something else.')))).toContain('Play')
  })

  test('speak with no reply yet says so', async ($, on) => {
    world(on)
    expect(await $.command.run(SPEAK)).toEqual({ text: 'Nothing to read yet.' })
  })

  test('speak stop answers when nothing plays', async ($, on) => {
    world(on)
    expect(await $.command.run({ ...SPEAK, args: 'stop' })).toEqual({ text: 'Stopped.' })
  })
})

describe('speak command', () => {
  test('a setting word changes its row', async ($, on) => {
    world(on)
    expect(await $.command.run({ ...SPEAK, args: 'auto on' })).toEqual({ text: 'Speak automatically: on.' })
    expect(await $.command.run({ ...SPEAK, args: 'speed  1.5' })).toEqual({ text: 'Speed: 1.5.' })
    expect(await $.command.run({ ...SPEAK, args: 'voice en_GB-alan-medium' })).toEqual({ text: 'Voice: en_GB-alan-medium.' })
  })

  test('a refused value says so', async ($, on) => {
    on('session.messages', () => ({ value: [] }))
    on('config.list', () => ({ value: [] }))
    on('config.set', () => ({ deny: 'out of range' }))
    expect(await $.command.run({ ...SPEAK, args: 'volume 9' })).toEqual({ text: 'Volume cannot be 9.' })
  })

  test('help and unknown words list the commands', async ($, on) => {
    world(on)
    const help = await $.command.run({ ...SPEAK, args: 'help' })
    expect(textOf(help.text)).toContain('/speak voice <name>')
    expect(await $.command.run({ ...SPEAK, args: 'louder' })).toEqual(help)
  })
})

describe('valueOf', () => {
  test('words become the value their row takes', () => {
    expect(valueOf('toggle', 'on')).toBe(true)
    expect(valueOf('toggle', 'off')).toBe(false)
    expect(valueOf('number', '0.8')).toBe(0.8)
    expect(valueOf('choice', 'en_US-ryan-medium')).toBe('en_US-ryan-medium')
  })

  test('a missing or unfit word is no value', () => {
    expect(valueOf('toggle', 'maybe')).toBeUndefined()
    expect(valueOf('number', 'fast')).toBeUndefined()
    expect(valueOf('number', '')).toBeUndefined()
    expect(valueOf('choice', '')).toBeUndefined()
  })
})

describe('settingsOf', () => {
  test('stored values are taken', () => {
    expect(settingsOf({ voice: 'en_GB-alan-medium', speed: 1.5, volume: 0.5, keepLoaded: true, auto: true })).toEqual({
      voice: 'en_GB-alan-medium',
      speed: 1.5,
      volume: 0.5,
      keepLoaded: true,
      auto: true,
    })
  })

  test('a malformed value falls back to its default', () => {
    expect(settingsOf({ voice: 'x; rm', speed: 0, volume: 'loud' })).toEqual({
      voice: 'en_US-amy-medium',
      speed: 1,
      volume: 1,
      keepLoaded: false,
      auto: false,
    })
  })
})
