import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock, Mounted } from 'claude-code/testing'

import { unittestOutput } from './fixtures'

// The hooks each test registers stand for the engine: they answer the mod's
// calls on `$` from a made-up session whose one command prints a unittest
// result every 2.5 s into its output file.

const TASKS = '/private/tmp/claude-501/-work-app/sess-1/tasks'
const TASK = 'b7x2k9q1z'
const FILE = `${TASK}.output`
const COMMAND = 'cd tests && python3 -m unittest -v test_suite 2>&1'
const PIPED = `${COMMAND} | tail -5`
const COPIES = '/private/tmp/claude-501/ticker/'
const COPY_STEP = 'PERL_BADLANG=0'
const SPINNER = { word: 'Running the app tests', message: null, suffix: '…', mode: 'tool-use' } as const
const BAND = { hasSurvey: false, isCollapsed: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} } as const

const ran = (stdout: string, exitCode = 0) => ({ exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })

type World = {
  /** The process that runs under the command's shell, when a test gives one. */
  now?: string
  /** Calls to a model. ticker makes none. */
  modelCalls: number
  lists: number
  toolUseId: string
  commands: string[]
  /** Each command as the shell got it. */
  ran: string[]
  /** Folders of copies the mod deleted. */
  removed: string[]
  /** The permission check's answer to a command, asked ahead or for the call itself; everything runs unless a test says otherwise. */
  verdict: (command: string, isAhead: boolean) => 'allow' | 'ask' | 'deny'
}

/**
 * How the command meets the background: `start` runs it there and closes its
 * output with Claude Code's exit line; `moved` sends it there after 40 s, as
 * Ctrl+B does, and ends with no exit line, so only lsof tells it ended.
 */
type Background = 'start' | 'moved'

function session(on: On, clock: MockClock, commandMs = 90_000, background?: Background): World {
  const world: World = { modelCalls: 0, lists: 0, toolUseId: '', commands: [], ran: [], removed: [], verdict: () => 'allow' }
  let startedAt: number | undefined
  /** When a background command ended: its file stays, and no process holds it. */
  let endedAt: number | undefined
  const output = () => {
    if (startedAt === undefined) return ''
    const text = unittestOutput(Math.min(36, Math.floor(((endedAt ?? clock.now()) - startedAt) / 2500)))
    return endedAt !== undefined && background === 'start' ? `${text}\n[exited with code 0]\n` : text
  }

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => {
    world.commands.push(e.name)
    return { value: { command: e.name } }
  })
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: '/work/app' }))
  on('env.get', () => ({ value: undefined }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: e.path === TASKS }))
  // With a copy step, the pipe holds Claude Code's own file empty and the copy has the lines.
  const isCopied = () => world.ran.at(-1)?.includes(COPY_STEP) === true
  const size = (path: string) => (isCopied() && path.startsWith(TASKS) ? 0 : output().length)
  on('fs.list', (_, e) => {
    world.lists += 1
    if (e.path.startsWith(COPIES)) {
      return { value: startedAt !== undefined && isCopied() ? [{ name: '1.77.0', kind: 'file' as const, size: output().length, mtimeMs: 1, isLink: false }] : [] }
    }
    const link = { name: 'a2fe06a0fcf9634fe.output', kind: 'other' as const, size: 0, mtimeMs: 0, isLink: true }
    return { value: startedAt === undefined ? [link] : [link, { name: FILE, kind: 'file' as const, size: output().length, mtimeMs: 0, isLink: false }] }
  })
  on('fs.stat', (_, e) => ({ value: { kind: 'file' as const, size: size(e.path), mtimeMs: 0, isLink: false } }))
  on('process.run', (_, e) => {
    const [command, ...args] = e.argv
    if (command === 'id') return { value: ran('501\n') }
    if (command === '/usr/bin/perl') return { value: ran('1') }
    if (command === '/bin/rm') {
      world.removed.push(String(args[1]))
      return { value: ran('') }
    }
    if (command === 'lsof') return { value: startedAt !== undefined && endedAt === undefined ? ran('4242\n') : ran('', 1) }
    if (command === 'ps' && world.now !== undefined && args.includes('pid=,ppid=')) return { value: ran('4242 1\n5000 4242\n') }
    if (command === 'ps' && world.now !== undefined && args.includes('pid=,ppid=,etime=,command=')) return { value: ran(` 5000 4242 00:20 ${world.now}\n`) }
    if (command === 'ps') return { value: ran(`/bin/zsh -c source /snap.sh && eval '${world.ran.at(-1) ?? COMMAND}' < /dev/null && pwd -P\n`) }
    if (command === '/bin/sh') {
      const from = Number(args[3]) - 1
      return { value: ran(output().slice(from, from + Number(args[5]))) }
    }
    return { value: ran('', 1) }
  })
  on('model.complete', () => {
    world.modelCalls += 1
    return { value: { isAnswered: true as const, text: 'unused', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  on('tool.check', (_, e) => ({ decision: world.verdict(String((e.input as { command?: unknown }).command), e.tool_use_id === undefined) }))
  on('tool.call', async (_, e) => {
    world.toolUseId = e.tool_use_id
    if (e.tool === 'Bash') world.ran.push(e.command)
    startedAt = clock.now()
    if (background === undefined) {
      await clock.sleep(commandMs)
      startedAt = undefined
      return { result: { stdout: 'done', stderr: '', interrupted: false } }
    }
    void clock.sleep(commandMs).then(() => {
      endedAt = clock.now()
    })
    if (background === 'moved') await clock.sleep(40_000)
    return { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: TASK, backgroundedByUser: background === 'moved' } }
  })
  // What the engine draws: the spinner's text, and a plain row for the command.
  on('ui.render', { component: 'Spinner' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.message ?? e.props.word}</Text>
  })
  on('ui.render', { component: 'ToolUse' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>row</Text>
  })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>group</Text>
  })
  return world
}

/** The spinner row, mounted for the whole test as the app keeps it on screen. */
function spinner($: Engine, requestId = 'main') {
  return $.ui.mount({ plugin: 'ticker', surface: 'desktop', component: 'Spinner', requestId, props: SPINNER })
}

function band($: Engine, isWorking: boolean) {
  return $.ui.mount({ plugin: 'ticker', surface: 'desktop', component: 'AbovePrompt', props: { ...BAND, isWorking } })
}

async function textOf(ui: { find: Mounted<'desktop'>['find'] }, text: RegExp = /./) {
  return (await ui.find({ type: 'Text', text }))?.text
}

/** The command's row, mounted and kept on screen as the transcript keeps it. A background command's row has stopped running. */
function toolRow($: Engine, toolUseId: string, isRunning = true) {
  return $.ui.mount({
    plugin: 'ticker',
    surface: 'desktop',
    component: 'ToolUse',
    requestId: toolUseId,
    props: { tool_use_id: toolUseId, tool: 'Bash', input: { command: COMMAND }, isRunning, isErrored: false, isInterrupted: false },
  })
}

async function lineUnder(ui: { find: Mounted<'desktop'>['find'] }) {
  return textOf(ui, /^(?!row$)/)
}

test('the line shows under the row after 30 s and follows the count; the spinner keeps its own words', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  const spin = await spinner($)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND, description: 'Run the 36 app tests' })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)

  await clock.advance(24_000)
  expect(await lineUnder(row)).toBeUndefined()

  await clock.advance(5_000)
  await clock.advance(1_500)
  expect(await lineUnder(row)).toBe('12 tests done, 1 failed (test_08_rotate_image)')
  expect(await textOf(spin)).toBe('Running the app tests')

  await clock.advance(28_500)
  expect(await lineUnder(row)).toBe('24 tests done, 1 failed (test_08_rotate_image)')
  await clock.advance(31_500)
  await call
  expect(await textOf(spin)).toBe('Running the app tests')
  expect(world.modelCalls).toBe(0)
})

test('the wave draws itself in before the words show', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 31_000)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(29_000)
  expect((await wavesUnder(row)).length).toBe(1)
  expect(await lineUnder(row)).toBeUndefined()
  // The command ends while the wave still draws in: the wave goes, and no words flash up.
  await clock.advance(1_000)
  await call
  await clock.advance(600)
  expect((await wavesUnder(row)).length).toBe(2)
  expect(await lineUnder(row)).toBeUndefined()
})

/** The wave's markup under a row, and the undraw's while the line goes. */
async function wavesUnder(ui: { findAll: Mounted<'desktop'>['findAll'] }) {
  return (await ui.findAll({ type: 'Svg' })).map(one => String(one.props.source))
}

test('the wave keeps one source while the line changes, so the app keeps its frame', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(29_000)
  await clock.advance(1_500)
  const [first] = await wavesUnder(row)
  expect(first?.includes('animation:i 1.2s')).toBe(true)
  await clock.advance(1_000)
  expect(await lineUnder(row)).toBe('12 tests done, 1 failed (test_08_rotate_image)')
  expect(await wavesUnder(row)).toEqual([first])
  await clock.advance(30_000)
  expect(await wavesUnder(row)).toEqual([first])
  await clock.advance(30_000)
  await call
})

test('when the command ends, its line stays while the wave draws out over it', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 40_000)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(34_000)
  const [running] = await wavesUnder(row)
  await clock.advance(5_000)
  await call
  await clock.advance(0)
  // The undraw lies over the running wave, which stays until the undraw has loaded.
  const ending = await wavesUnder(row)
  expect(ending.length).toBe(2)
  expect(ending[0]).toBe(running)
  expect(ending[1]?.includes('animation:o 1.7s')).toBe(true)
  expect((await row.find({ type: 'Box', key: 'undraw' }))?.props.position).toBe('absolute')
  expect(await lineUnder(row)).toBe('14 tests done, 1 failed (test_08_rotate_image)')
  await clock.advance(500)
  const cleared = await wavesUnder(row)
  expect(cleared[0]?.includes('<path')).toBe(false)
  expect(cleared[1]).toBe(ending[1])
  await clock.advance(1_400)
  expect(await lineUnder(row)).toBeUndefined()
  expect(await wavesUnder(row)).toEqual([])
})

test('a command that ends before its line shows leaves nothing to draw out', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 10_000)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(10_000)
  await call
  expect(await wavesUnder(row)).toEqual([])
  expect(await lineUnder(row)).toBeUndefined()
})

/** The empty room beside the line's wave, read from the width its frame draws at. */
async function placeUnder(ui: { find: Mounted<'desktop'>['find'] }) {
  const icon = await ui.find({ type: 'Svg' })
  return icon === undefined ? undefined : Math.round((Number(icon.props.width) - 16) * 10) / 10
}

test("a command's line inside a grouped run box moves left with the row's text", async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(30_000)
  await clock.advance(1_500)
  expect(await placeUnder(row)).toBe(20.6)
  await clock.advance(2_000)

  const calls = [
    { tool_use_id: 'read-1', tool: 'Read', input: { file_path: '/work/app/README.md' }, isRunning: false, isErrored: false, isInterrupted: false },
    { tool_use_id: world.toolUseId, tool: 'Bash', input: { command: COMMAND }, isRunning: true, isErrored: false, isInterrupted: false },
  ]
  await $.ui.mount({ plugin: 'ticker', surface: 'desktop', component: 'ToolGroup', props: { calls, isActive: true, isExpanded: true } })
  await clock.advance(0)
  expect(await placeUnder(row)).toBe(6)
  expect(await lineUnder(row)).toBe('12 tests done, 1 failed (test_08_rotate_image)')
  // Moved after its draw in, the wave starts drawn, its sway in step.
  const [moved] = await wavesUnder(row)
  expect(moved?.includes('animation:i ')).toBe(false)
  expect(moved?.includes('animation:s 4.8s')).toBe(true)

  await clock.advance(60_000)
  await call
})

for (const [before, isKept] of [['(sleep 36; screencapture -x a.png) & git clone -q https://example.com/app', true], ['make check', false]] as const) {
  test(`a test run first seen after \`${before}\` ${isKept ? 'keeps its' : 'gives no'} count`, async ($, on) => {
    const clock = mock.clock(on)
    const world = session(on, clock, 40_000)
    world.now = 'python3 -m unittest -v tests'
    const call = $.tool.call({ tool: 'Bash', command: `${before} && python3 -m unittest -v tests` })
    await clock.advance(1_000)
    const row = await toolRow($, world.toolUseId)
    await clock.advance(34_000)
    expect((await lineUnder(row))?.includes('14 tests done, 1 failed')).toBe(isKept)
    await clock.advance(5_000)
    await call
  })
}

test('a folded group shows the line of its running command, and an open one leaves it to the row', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 40_000)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const calls = [{ tool_use_id: world.toolUseId, tool: 'Bash', input: { command: COMMAND }, isRunning: true, isErrored: false, isInterrupted: false }]
  const mount = (isExpanded: boolean, requestId: string) =>
    $.ui.mount({ plugin: 'ticker', surface: 'desktop', component: 'ToolGroup', requestId, props: { calls, isActive: true, isExpanded } })
  const folded = await mount(false, 'folded')
  const open = await mount(true, 'open')
  expect(await wavesUnder(folded)).toEqual([])
  await clock.advance(34_000)
  expect(await folded.find({ type: 'Text', text: /^14 tests done, 1 failed/ })).toBeDefined()
  expect(await placeUnder(folded)).toBe(20.6)
  expect(await wavesUnder(open)).toEqual([])
  await clock.advance(5_000)
  await call
  await clock.advance(0)
  expect((await wavesUnder(folded)).length).toBe(2)
  await clock.advance(2_000)
  expect(await wavesUnder(folded)).toEqual([])
})

test('a command alone keeps the top-level place when a group of other calls draws', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  const calls = [{ tool_use_id: 'read-1', tool: 'Read', input: { file_path: '/work/app/README.md' }, isRunning: false, isErrored: false, isInterrupted: false }]
  await $.ui.mount({ plugin: 'ticker', surface: 'desktop', component: 'ToolGroup', props: { calls, isActive: false, isExpanded: true } })
  await clock.advance(30_000)
  await clock.advance(1_500)
  expect(await placeUnder(row)).toBe(20.6)
  await clock.advance(58_500)
  await call
})

test("a subagent's command gets no line", async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  const spin = await spinner($)
  const working = await band($, true)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND, agentId: 'a1' })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(60_000)
  expect(world.lists).toBe(0)
  expect(await lineUnder(row)).toBeUndefined()
  expect(await textOf(working)).toBeUndefined()
  expect(await textOf(spin)).toBe('Running the app tests')
  await clock.advance(30_000)
  await call
})

test('a background call whose result names no task gets no line', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 1_000)
  const call = $.tool.call({ tool: 'Bash', command: COMMAND, run_in_background: true })
  await clock.advance(40_000)
  await call
  expect(world.lists).toBe(0)
})

test('a background command keeps its line under its row until it ends', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 90_000, 'start')
  const idle = await band($, false)
  await $.tool.call({ tool: 'Bash', command: COMMAND, run_in_background: true })
  const row = await toolRow($, world.toolUseId, false)
  await clock.advance(29_000)
  expect(await lineUnder(row)).toBeUndefined()
  await clock.advance(2_000)
  await clock.advance(1_500)
  expect(await lineUnder(row)).toBe('12 tests done, 1 failed (test_08_rotate_image)')
  expect(await placeUnder(row)).toBe(6)
  await clock.advance(53_500)
  expect(await lineUnder(row)).toBe('34 tests done, 2 failed (test_08_rotate_image and 1 more)')
  expect(await textOf(idle)).toBeUndefined()
  // The command ends at 90 s with its exit line; the next poll removes the line.
  await clock.advance(10_000)
  expect(await lineUnder(row)).toBeUndefined()
})

test('a command moved to the background keeps its line until no process holds its file', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 90_000, 'moved')
  const call = $.tool.call({ tool: 'Bash', command: COMMAND })
  await clock.advance(1_000)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(30_000)
  await clock.advance(1_500)
  expect(await lineUnder(row)).toBe('12 tests done, 1 failed (test_08_rotate_image)')
  await clock.advance(8_500)
  await call
  // The app redraws the row as stopped.
  await row.unmount()
  const stopped = await toolRow($, world.toolUseId, false)
  expect(await lineUnder(stopped)).toMatch(/^1[46] tests done, 1 failed \(test_08_rotate_image\)$/)
  await clock.advance(45_000)
  expect(await lineUnder(stopped)).toBe('34 tests done, 2 failed (test_08_rotate_image and 1 more)')
  // The command ends at 90 s with no exit line; the polls at 90 s and 95 s find no process holding its file.
  await clock.advance(15_000)
  expect(await lineUnder(stopped)).toBeUndefined()
})

test('ticker adds no command to the chat', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  await $.session.start({ cwd: '/work/app', surface: 'desktop', isInteractive: true })
  expect(world.commands).toEqual([])
})

test('a command that pipes into tail shows its progress from a copy, which is deleted at the end', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock)
  const call = $.tool.call({ tool: 'Bash', command: PIPED })
  await clock.advance(1_000)
  expect(world.ran.length).toBe(1)
  expect(world.ran[0]?.startsWith(`${COMMAND} | ${COPY_STEP}`)).toBe(true)
  expect(world.ran[0]?.endsWith('| tail -5')).toBe(true)
  const row = await toolRow($, world.toolUseId)
  await clock.advance(29_000)
  await clock.advance(1_500)
  expect(await lineUnder(row)).toBe('12 tests done, 1 failed (test_08_rotate_image)')
  expect(world.removed).toEqual([])
  await clock.advance(58_500)
  await call
  expect(world.removed).toEqual([`${COPIES}${world.toolUseId}`])
})

test('a command that a person or auto mode must judge runs as Claude wrote it', async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 10_000)
  for (const decision of ['ask', 'deny'] as const) {
    // The call itself is allowed: a person or auto mode said yes to it.
    world.verdict = (_, isAhead) => (isAhead ? decision : 'allow')
    const call = $.tool.call({ tool: 'Bash', command: PIPED })
    await clock.advance(11_000)
    await call
    expect(world.ran.at(-1)).toBe(PIPED)
  }
  expect(world.removed).toEqual([])
})

test("a rule that allows Claude's own command allows it with the copy step", async ($, on) => {
  const clock = mock.clock(on)
  const world = session(on, clock, 10_000)
  world.verdict = command => (command.includes(COPY_STEP) ? 'ask' : 'allow')
  const call = $.tool.call({ tool: 'Bash', command: PIPED })
  await clock.advance(1_000)
  const changed = world.ran.at(-1) ?? ''
  expect(changed.includes(COPY_STEP)).toBe(true)
  expect((await $.tool.check({ tool: 'Bash', input: { command: changed } })).decision).toBe('allow')
  await clock.advance(10_000)
  await call
  // Once the call is over, the same text gets no help from the mod.
  expect((await $.tool.check({ tool: 'Bash', input: { command: changed } })).decision).toBe('ask')
  world.verdict = command => (command.includes(COPY_STEP) ? 'deny' : 'allow')
  const refused = $.tool.call({ tool: 'Bash', command: PIPED })
  await clock.advance(11_000)
  await refused
  expect(world.ran.at(-1)).toBe(PIPED)
})
