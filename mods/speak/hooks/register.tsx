import { atom, read, update } from 'claude-code'
import type { EngineInterface, HookStream, PluginOptions, ProcessSpawnChunk, ProcessSpawnResult, Register } from 'claude-code'

import { spoken } from './text'

const playing = atom({ plugin: 'speak', key: 'playing' } as const, null)
const reading = atom({ plugin: 'speak', key: 'reading' } as const, '')

const CAP_LEFT = ''
const CAP_RIGHT = ''
const PILL_BG = '#313244'

const NOT_INSTALLED = 3
const NO_PLAYER = 4
const IDLE_SECONDS = 600
const WHOLE_REPLY = 'reply'
const HINT = '(optional) stop | auto on | auto off | help'
const HELP = [
  'Commands',
  '/speak                  read the latest reply',
  '/speak stop             stop reading',
  '/speak auto on|off      read every reply when it finishes',
  '/speak voice <name>     change the voice; without a name, list the voices',
  '/speak speed <number>   speech rate, 1 is normal',
  '/speak volume <number>  loudness, 1 is normal',
  '/speak keep on|off      keep the voice in memory for an instant start',
  '/speak help             show this list',
].join('\n')

type Row = { key: string; label: string; kind: 'toggle' | 'number' | 'choice' }

const ROWS: Record<string, Row> = {
  auto: { key: 'speak.auto', label: 'Speak automatically', kind: 'toggle' },
  keep: { key: 'speak.keepLoaded', label: 'Keep voice loaded', kind: 'toggle' },
  voice: { key: 'speak.voice', label: 'Voice', kind: 'choice' },
  speed: { key: 'speak.speed', label: 'Speed', kind: 'number' },
  volume: { key: 'speak.volume', label: 'Volume', kind: 'number' },
}

const PLAY = [
  'set -m',
  'model="$1/voices/$2.onnx"',
  'bin="$(command -v piper || true)"',
  '[ -n "$bin" ] || bin="$1/venv/bin/piper"',
  `[ -x "$bin" ] && [ -f "$model" ] && [ -f "$model.json" ] || exit ${NOT_INSTALLED}`,
  'rate="$(sed -n \'s/.*"sample_rate": *\\([0-9]*\\).*/\\1/p\' "$model.json" | head -n 1)"',
  'if command -v pw-play >/dev/null; then sink=(pw-play --raw --rate "$rate" --channels 1 --format s16 -)',
  'elif command -v paplay >/dev/null; then sink=(paplay --raw --rate="$rate" --channels=1 --format=s16le)',
  'elif command -v aplay >/dev/null; then sink=(aplay -q -t raw -r "$rate" -c 1 -f S16_LE)',
  `else exit ${NO_PLAYER}; fi`,
  'idle="$5" fifo=""',
  'if [ -n "$idle" ]; then',
  '  fifo="$(mktemp -u "${XDG_RUNTIME_DIR:-/tmp}/speak.XXXXXX")"',
  '  mkfifo -m 600 "$fifo"',
  '  echo "$fifo"',
  'fi',
  'text() { if [ -n "$fifo" ]; then timeout "$idle" cat "$fifo"; else cat; fi; }',
  'sound() {',
  '  first="$(dd bs=2 count=1 2>/dev/null | od -An -v -tx1)"',
  '  [ -n "$first" ] || return 0',
  '  { printf "$(printf \'\\\\x%s\' $first)"; cat; } | "${sink[@]}"',
  '}',
  'text <&0 | "$bin" -m "$model" --length-scale "$3" --volume "$4" --output-raw 2>/dev/null | sound &',
  'trap "kill -- -$(jobs -p); rm -f \'$fifo\'" TERM INT HUP',
  'wait',
  'rm -f "$fifo"',
].join('\n')

const INSTALL = [
  'set -e',
  'if ! command -v piper >/dev/null && ! [ -x "$1/venv/bin/piper" ]; then',
  '  python3 -m venv "$1/venv"',
  '  "$1/venv/bin/pip" install --quiet piper-tts',
  'fi',
  'model="$1/voices/$2.onnx"',
  'if ! [ -f "$model" ] || ! [ -f "$model.json" ]; then',
  '  IFS=- read -r locale name quality <<<"$2"',
  '  url="https://huggingface.co/rhasspy/piper-voices/resolve/main/${locale%%_*}/$locale/$name/$quality/$2.onnx"',
  '  mkdir -p "$1/voices"',
  '  curl -fsSL "$url.json" -o "$model.json.part"',
  '  curl -fsSL "$url" -o "$model.part"',
  '  mv "$model.json.part" "$model.json"',
  '  mv "$model.part" "$model"',
  'fi',
].join('\n')

const FEED = '[ -p "$1" ] && cat 1<>"$1"'

type Child = HookStream<ProcessSpawnChunk, ProcessSpawnResult>
type Standby = { child: Child; fifo: string; code: Promise<number | null> }
type Settings = { voice: string; speed: number; volume: number; keepLoaded: boolean; auto: boolean }

const ENDED: ProcessSpawnResult = { code: null, signal: 'SIGTERM' }

let settings: Settings = { voice: 'en_US-amy-medium', speed: 1, volume: 1, keepLoaded: false, auto: false }
let current: Child | null = null
let standby: Standby | null = null
let isWarming = false
let round = 0

export function settingsOf(options: PluginOptions): Settings {
  const { voice, speed, volume, keepLoaded, auto } = options
  return {
    voice: typeof voice === 'string' && /^[A-Za-z_]+-[A-Za-z0-9_]+-[a-z_]+$/.test(voice) ? voice : settings.voice,
    speed: typeof speed === 'number' && speed > 0 ? speed : settings.speed,
    volume: typeof volume === 'number' && volume > 0 ? volume : settings.volume,
    keepLoaded: keepLoaded === true,
    auto: auto === true,
  }
}

async function codeOf(child: Child) {
  try {
    for await (const _ of child) void _
    return (await child.result).code
  } catch {
    return null
  }
}

async function spawn($: EngineInterface, script: string, input: string, idle: string) {
  const data = (await $.env.get('XDG_DATA_HOME')) ?? `${(await $.env.get('HOME')) ?? ''}/.local/share`
  const scale = (1 / settings.speed).toFixed(2)
  return $.process.spawn({
    argv: ['bash', '-c', script, 'speak', `${data}/speak`, settings.voice, scale, String(settings.volume), idle],
    input,
  })
}

async function warm($: EngineInterface) {
  if (!settings.keepLoaded || standby !== null || isWarming) return
  isWarming = true
  try {
    const child = await spawn($, PLAY, '', String(IDLE_SECONDS))
    const first = await child.next()
    if (first.done === true) return
    const ready: Standby = { child, fifo: first.value.text.trim(), code: codeOf(child) }
    standby = ready
    void ready.code.then(() => {
      if (standby === ready) standby = null
    })
  } catch {
    standby = null
  } finally {
    isWarming = false
  }
}

async function halt($: EngineInterface) {
  round += 1
  const child = current
  current = null
  await update($, playing, () => null)
  await update($, reading, () => '')
  if (child !== null) await child.return(ENDED).catch(() => undefined)
  return child !== null
}

async function stop($: EngineInterface) {
  if (await halt($)) void warm($)
}

async function say($: EngineInterface, text: string) {
  const ready = standby
  if (ready !== null) {
    standby = null
    current = ready.child
    await codeOf($.process.spawn({ argv: ['bash', '-c', FEED, 'speak', ready.fifo], input: text }))
    return ready.code
  }
  const child = await spawn($, PLAY, text, '')
  current = child
  return codeOf(child)
}

async function perform($: EngineInterface, mine: number, text: string) {
  let code = await say($, text)
  if (mine === round && code === NOT_INSTALLED) {
    $.ui.toast('speak: installing the voice, one time')
    const install = await spawn($, INSTALL, '', '')
    current = install
    code = await codeOf(install)
    if (mine === round) code = code === 0 ? await say($, text) : NOT_INSTALLED
  }
  if (mine !== round) return
  current = null
  await update($, playing, () => null)
  await update($, reading, () => '')
  if (code === NOT_INSTALLED) $.ui.toast('speak: could not install the voice')
  else if (code === NO_PLAYER) $.ui.toast('speak: no audio player found (pw-play, paplay or aplay)')
  else if (code !== 0) $.ui.toast('speak: playback failed')
  else void warm($)
}

async function play($: EngineInterface, id: string, text: string) {
  await halt($)
  const lines = spoken(text)
  if (lines === '') return false
  await update($, playing, () => id)
  await update($, reading, () => (id === WHOLE_REPLY ? text : ''))
  void perform($, round, `${lines}\n`)
  return true
}

async function latest($: EngineInterface, fallback: string) {
  const found = await $.session.messages().catch(() => undefined)
  if (!Array.isArray(found)) return fallback
  const from = found.findLastIndex(m => m.role === 'user' && m.text.trim() !== '')
  const text = found
    .slice(from + 1)
    .filter(m => m.role === 'assistant')
    .map(m => m.text)
    .join('\n')
  return spoken(text) === '' ? fallback : text
}

export function valueOf(kind: Row['kind'], word: string): string | number | boolean | undefined {
  if (kind === 'toggle') return word === 'on' ? true : word === 'off' ? false : undefined
  if (kind === 'choice') return word === '' ? undefined : word
  return word !== '' && Number.isFinite(Number(word)) ? Number(word) : undefined
}

function shown(value: unknown) {
  return value === true ? 'on' : value === false ? 'off' : String(value)
}

async function setting($: EngineInterface, row: Row, word: string) {
  const found = (await $.config.list().catch(() => [])).find(one => one.key === row.key)
  const choices = found?.options === undefined ? '' : ` Choices: ${found.options.join(', ')}.`
  const value = valueOf(row.kind, word)
  if (value === undefined) return `${row.label}: ${found === undefined ? 'unknown' : shown(found.value)}.${choices}`
  const answer = await $.config.set({ key: row.key, value })
  return 'deny' in answer ? `${row.label} cannot be ${word}.${choices}` : `${row.label}: ${shown(value)}.`
}

async function command($: EngineInterface, args: string) {
  if (args === '') return (await play($, WHOLE_REPLY, await latest($, ''))) ? 'Reading the latest reply.' : 'Nothing to read yet.'
  if (args === 'stop') {
    await stop($)
    return 'Stopped.'
  }
  const [name = '', word = ''] = args.split(' ')
  const row = ROWS[name]
  return row === undefined ? HELP : setting($, row, word)
}

export const register: Register = (on, options) => {
  settings = settingsOf(options)

  on('session.start', async ($, e, next) => {
    await update($, playing, () => null)
    await update($, reading, () => '')
    await $.command.register({ name: 'speak', description: 'Read replies aloud', argumentHint: HINT })
    return next(e)
  })

  on('command.run', { command: 'speak' }, async ($, e) => ({ text: await command($, e.args.trim().replace(/\s+/g, ' ')) }))

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (settings.auto && e.agentId === undefined && e.reason === 'answer') await play($, WHOLE_REPLY, await latest($, done.text))
    return done
  })

  on('turn.start', async ($, e, next) => {
    await stop($)
    return next(e)
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const message = await next(e)
    const { text } = e.props
    if (spoken(text) === '') return message
    const { requestId } = e
    const { Box, Button, Text } = $.ui.resolve(e)
    const isPlaying = (await read($, playing)) === requestId || (await read($, reading)).includes(text.trim())
    return (
      <Box flexDirection="column">
        {message}
        <Box flexDirection="row" marginLeft={2}>
          <Text color={PILL_BG}>{CAP_LEFT}</Text>
          <Button key="speak" plain label={isPlaying ? 'Stop' : 'Play'} onPress={() => (isPlaying ? stop($) : play($, requestId, text))}>
            <Text backgroundColor={PILL_BG} color={isPlaying ? 'error' : 'success'}>
              {isPlaying ? ' ■ ' : ' ▶ '}
            </Text>
          </Button>
          <Text color={PILL_BG}>{CAP_RIGHT}</Text>
        </Box>
      </Box>
    )
  })
}
