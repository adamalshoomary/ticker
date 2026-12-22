import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import { feed, hasRedirect, newTally, rulesLine, skipTo, type Tally } from './lines'
import { DRAW_S, HOLD_S, type Room, UNDRAW_S, waveCleared, waveRunning, waveUndraw } from './icons'
import { withCopies } from './shell'
import { doingNow, planOf, type Doing, type Plan, type Proc } from './steps'
import { checkSoon, registerUpdate } from './update'

// ticker: while a Bash command runs in the main chat, read the output file
// Claude Code writes for it, count what known tools report, and show one
// plain-words line under the command's row. The spinner keeps Claude Code's
// own words. A command that runs in the background keeps its line under its
// row, though the row has stopped running, until no process holds its output
// file open. A subagent's commands get no line. No model is called: the mod's
// own rules write the line. When the command ends, its line stays while the
// wave draws out.
//
// A pipe such as `| tail -5` keeps the output out of that file until the end.
// So ticker puts a copy step before the pipe and reads the copy (shell.ts). It
// does so only for a command that would run without a question, and the
// permission rules judge the command as Claude wrote it. When a command sends
// its output to a log file, ticker finds the open file and reads it.
//
// A command is often several in a row. ticker lists the command's running
// processes at each read, so the line names the step that runs now, or what a
// waiting loop waits for (steps.ts). A new step starts its own counts.

/** How often the output file is read. */
const POLL_MS = 5_000
/** When the line first shows. A shorter command needs no line. */
const SHOW_AFTER_MS = 30_000
/** Polls in a row with no process holding a background command's output file before its line goes. */
const FREE_POLLS = 2
/** The words wait until the wave has loaded and drawn itself in. */
const WORDS_AFTER_MS = DRAW_S * 1000 + 300
/** New output read in one poll at most; past it the counts are dropped as partial. */
const READ_MAX = 1 << 20
const READ_TAIL = 64 * 1024
/** When a copy step starts to write. A command that ends sooner leaves nothing on the disk. */
const COPY_AFTER_MS = 20_000
/** A log a command writes, by its name. A data file has no progress to show. */
const LOG_NAME = /\.(?:log|txt|out|err)$|\/[^./]+$/i
/** The open-file flag lsof gives a file that is added to, on macOS. */
const APPENDS = 0x8
/** A path to log each step to while developing; empty in a release. */
const DEV_LOG: string = ''

/** One place a command's output can be read: Claude Code's file, a copy, or the command's own log. */
type Source = {
  tally: Tally
  changedAt: number
  /** Higher wins when two sources changed in the same poll. */
  rank: 0 | 1 | 2
  /** The file last read, so a new copy under the same number is noticed. */
  path: string
  isBinary: boolean
  /** When it was first seen, on the mod's clock. */
  foundAt: number
}

type Run = {
  id: string
  command: string
  /** The command with its copy steps, when it has any. */
  ranAs?: string
  /** The folder its copies are in. */
  copies?: string
  /** The shell that runs the command, once its output file is matched. */
  pid?: string
  sources: Map<string, Source>
  /** The command's steps and waits; undefined when its text is unclear. */
  plan: Plan | undefined
  /** The step the counts belong to. */
  stepKey?: string
  startedAt: number
  /** Output files that were there before the command started. */
  before: Set<string>
  file?: string
  tally: Tally
  changedAt: number
  /** The words under the row, from 30 s on. */
  line?: string
  isPolling: boolean
  /** The command runs on in the background: started there, or moved there by Ctrl+B or its timeout. */
  isBackground: boolean
  freePolls: number
  timer?: { cancel(): void }
  /** When a surface first drew this command's line. */
  shownAt?: number
  /** The wave's markup where it draws: under the command's own row, and under its folded group. It stays the same while the room does, so the app keeps its frame. */
  waves: Partial<Record<Site, Wave>>
  /** Where the line last drew. */
  place?: Room
}

type Site = 'row' | 'group'
type Wave = { room: Room; source: string }

/** A line whose command has ended, kept while its wave draws out over the running one. */
type Leaving = { text: string | undefined; waves: Run['waves']; ageS: number; isCleared: boolean }

const runs = new Map<string, Run>()
const leaving = new Map<string, Leaving>()
let tasksDir: string | undefined
const logLines: string[] = []

async function log($: EngineInterface, text: string) {
  if (DEV_LOG === '') return
  const now = new Date(await $.clock.now()).toISOString().slice(11, 23)
  logLines.push(`${now} ${text}`)
  if (logLines.length > 2000) logLines.splice(0, 500)
  await $.fs.write(DEV_LOG, `${logLines.join('\n')}\n`).catch(() => undefined)
}

let bases: Promise<string[]> | undefined

/** The folders Claude Code may keep its temporary files in, for this user. */
function tempBases($: EngineInterface): Promise<string[]> {
  bases ??= Promise.all([$.process.run(['id', '-u']).then(r => r.stdout.trim()), $.env.get('CLAUDE_CODE_TMPDIR')])
    .then(([uid, tmp]) => [tmp, '/private/tmp', '/tmp'].filter((one): one is string => Boolean(one)).map(one => `${one.replace(/\/$/, '')}/claude-${uid}`))
    .catch((error: unknown) => {
      bases = undefined
      throw error
    })
  return bases
}

// Claude Code writes a running command's output to
// <tmp>/claude-<uid>/<project path with / as ->/<session id>/tasks/<id>.output.
// The folder appears with the session's first command, so a miss is not kept.
async function findTasksDir($: EngineInterface): Promise<string | undefined> {
  if (tasksDir !== undefined) return tasksDir
  const [bases, id, root] = await Promise.all([tempBases($), $.session.id(), $.session.root()])
  const slug = root.replace(/[^A-Za-z0-9]/g, '-')
  for (const base of bases) {
    const guess = `${base}/${slug}/${id}/tasks`
    if (await $.fs.exists(guess)) return (tasksDir = guess)
  }
  // A long project path is shortened in the folder's name: look for the session id instead.
  for (const base of bases) {
    const projects = await $.fs.list(base).catch(() => [])
    for (const one of projects) {
      const guess = `${base}/${one.name}/${id}/tasks`
      if (one.kind === 'dir' && (await $.fs.exists(guess))) return (tasksDir = guess)
    }
  }
  return undefined
}

async function outputFiles($: EngineInterface, dir: string) {
  const entries = await $.fs.list(dir).catch(() => [])
  return entries.filter(one => one.name.endsWith('.output') && one.kind === 'file' && !one.isLink)
}

/** The shell that runs this command and holds the file open: '' when no such shell does, undefined without lsof. */
async function shellOf($: EngineInterface, run: Run, path: string): Promise<string | undefined> {
  const head = (run.ranAs ?? run.command).split(/['\n]/)[0]?.slice(0, 60) ?? ''
  const lsof = await $.process.run(['lsof', '-t', path]).catch(() => undefined)
  if (lsof === undefined) return undefined
  for (const pid of lsof.stdout.split(/\s+/).filter(Boolean)) {
    const ps = await $.process.run(['ps', '-ww', '-o', 'command=', '-p', pid]).catch(() => undefined)
    if (ps?.stdout.includes(`eval '${head}`)) return pid
  }
  return ''
}

// The shell that runs the command holds its output file open, and its own
// command line holds the command after `eval '`. That ties a new file to its
// command when two commands start together.
async function claimFile($: EngineInterface, run: Run, dir: string) {
  const held = new Set([...runs.values()].map(one => one.file))
  const fresh = (await outputFiles($, dir)).filter(one => !run.before.has(one.name) && !held.has(one.name))
  if (fresh.length === 0) return
  let isLsofRun = false
  for (const one of fresh) {
    const pid = await shellOf($, run, `${dir}/${one.name}`)
    if (pid === undefined) continue
    isLsofRun = true
    if (pid === '') continue
    run.file = one.name
    run.pid = pid
    await log($, `claim ${run.id} file=${one.name} by=lsof candidates=${fresh.length}`)
    return
  }
  // Without lsof, one new file and one command waiting for a file belong together.
  const waiting = [...runs.values()].filter(one => one.file === undefined)
  if (!isLsofRun && fresh.length === 1 && waiting.length === 1 && fresh[0]) {
    run.file = fresh[0].name
    await log($, `claim ${run.id} file=${run.file} by=only-one`)
  }
}

/** Reads what is new in a source's file. A new file under the same key starts over at its first byte. */
async function readNew($: EngineInterface, source: Source, now: number) {
  const stat = await $.fs.stat(source.path).catch(() => undefined)
  if (stat === undefined || stat.size === source.tally.bytes) return
  let from = source.tally.bytes
  if (stat.size < from) from = 0
  let length = stat.size - from
  if (length > READ_MAX) {
    skipTo(source.tally, stat.size - READ_TAIL)
    from = stat.size - READ_TAIL
    length = READ_TAIL
  }
  const read = await $.process.run(['/bin/sh', '-c', 'tail -c "+$1" "$2" | head -c "$3"', 'sh', String(from + 1), source.path, String(length)])
  if (read.exitCode !== 0 && read.stdout === '') return
  // A film or an archive in the pipe has no lines to show.
  if (read.stdout.includes('\0')) source.isBinary = true
  if (!source.isBinary) feed(source.tally, read.stdout, from + length)
  else source.tally.bytes = from + length
  source.changedAt = now
}

/** Finds a run's copies. A copy is named `<number>.<process id>.<cut>`; see shell.ts. */
async function findCopies($: EngineInterface, run: Run, now: number) {
  if (run.copies === undefined) return
  const newest = new Map<string, { name: string; mtimeMs: number }>()
  for (const one of await $.fs.list(run.copies).catch(() => [])) {
    const n = one.name.split('.')[0] ?? ''
    if (one.kind === 'file' && !one.isLink && one.mtimeMs >= (newest.get(n)?.mtimeMs ?? 0)) newest.set(n, one)
  }
  for (const [n, { name }] of newest) {
    const path = `${run.copies}/${name}`
    const known = run.sources.get(`copy ${n}`)
    if (known?.path === path) continue
    const [, pid, cut] = name.split('.')
    // The same process with a higher cut dropped some output; another process is the pipe's next turn in a loop.
    const isSame = known !== undefined && known.path.split('/').pop()?.split('.')[1] === pid
    const tally = isSame ? known.tally : newTally(run.command)
    if (cut !== '0') skipTo(tally, 0)
    if (run.plan?.hasLoop !== false) tally.isOneTurn = true
    run.sources.set(`copy ${n}`, { tally, changedAt: known?.changedAt ?? run.startedAt, rank: 2, path, isBinary: isSame && known.isBinary, foundAt: isSame ? known.foundAt : now })
  }
}

/** The command's shell and every process under it, or none when the shell is not known. */
async function familyOf($: EngineInterface, run: Run): Promise<string[]> {
  if (run.pid === undefined) return []
  const table = await $.process.run(['ps', '-Ao', 'pid=,ppid=']).catch(() => undefined)
  if (table === undefined) return []
  const family = new Set([run.pid])
  const rows = table.stdout.split('\n').map(row => row.trim().split(/\s+/))
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, parent] of rows) {
      if (pid === undefined || parent === undefined || family.has(pid) || !family.has(parent)) continue
      family.add(pid)
      grew = true
    }
  }
  return [...family]
}

/** What each of these processes runs, and for how long. */
async function procsOf($: EngineInterface, family: readonly string[]): Promise<Proc[]> {
  const list = await $.process.run(['ps', '-ww', '-o', 'pid=,ppid=,etime=,command=', '-p', family.join(',')]).catch(() => undefined)
  const procs: Proc[] = []
  for (const row of (list?.stdout ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(.*)$/.exec(row)
    if (!m) continue
    const [, pid = '', parent = '', days = 0, hours = 0, minutes = 0, secs = 0, command = ''] = m
    procs.push({ pid, parent, seconds: ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(secs), command })
  }
  return procs
}

/** Steps that only fetch or install. They give no test, build or PASS count for a later step to inherit. */
const FETCHES = /^(?:git (?:clone|fetch|pull|checkout|submodule)|curl|wget|pip3?(?: install)?|venv|ensurepip|brew install|uv (?:sync|venv|pip)|(?:npm|pnpm|yarn|bun) (?:ci|i|install))\b/

/**
 * Starts the counts again when the command has moved to another step, so a
 * result never stands under a step that did not give it. A source first seen
 * in this read belongs to the new step and stays. One that grew in this read
 * may hold lines of both steps, so its new counts are partial.
 */
function followStep(run: Run, doing: Doing | undefined, now: number) {
  if (doing?.key === undefined || doing.key === run.stepKey) return
  const at = Number(/^step (\d+)$/.exec(doing.key)?.[1] ?? 0)
  const isFirst = run.stepKey === undefined && doing.key !== 'wait' && (run.plan?.steps ?? []).slice(0, at).every(step => step.isBehind === true || FETCHES.test(step.label))
  run.stepKey = doing.key
  if (isFirst) return
  for (const source of run.sources.values()) {
    if (source.foundAt === now) continue
    const { bytes, isPartial } = source.tally
    source.tally = { ...newTally(run.command), ...(source.tally.isOneTurn === true ? { isOneTurn: true } : {}), bytes, isPartial: isPartial || source.changedAt === now }
    source.changedAt = run.startedAt
  }
  run.tally = newTally(run.command)
  keepBest(run)
}

// `python train.py > run.log` prints nothing to Claude Code's file. The
// command's processes hold the log open, so lsof names it, whatever variables
// or folder changes the command used.
async function findLogs($: EngineInterface, run: Run, outputPath: string, family: readonly string[], now: number) {
  if (family.length === 0 || !hasRedirect(run.command)) return
  const open = await $.process.run(['lsof', '+fg', '-a', '-p', family.join(','), '-d', '1,2', '-F', 'ftGn']).catch(() => undefined)
  let isFile = false
  let isAppend = false
  for (const field of (open?.stdout ?? '').split('\n')) {
    if (field.startsWith('f')) isFile = isAppend = false
    else if (field === 'tREG') isFile = true
    else if (field.startsWith('G')) isAppend = (Number(field.slice(1).split(';')[0]) & APPENDS) !== 0 || run.command.includes('>>')
    else if (field.startsWith('n') && isFile) {
      const path = field.slice(1)
      if (path === outputPath || path.startsWith(`${run.copies}/`) || run.sources.has(path) || !LOG_NAME.test(path)) continue
      const tally = newTally(run.command)
      // Lines from an earlier run may stand in a file that is added to, so only new ones count.
      if (isAppend) skipTo(tally, (await $.fs.stat(path).catch(() => undefined))?.size ?? 0)
      run.sources.set(path, { tally, changedAt: run.startedAt, rank: 1, path, isBinary: false, foundAt: now })
      await log($, `log ${run.id} path=${path} append=${isAppend}`)
    }
  }
}

/** Reads every place the command's output goes, and keeps the one that spoke last. */
async function readAll($: EngineInterface, run: Run, dir: string | undefined, family: readonly string[], now: number) {
  const outputPath = dir !== undefined && run.file !== undefined ? `${dir}/${run.file}` : undefined
  await findCopies($, run, now)
  if (outputPath !== undefined) {
    if (!run.sources.has('output')) {
      const tally = newTally(run.command)
      // A pipe such as `| tail -5` lets only part of the output through.
      tally.isPartial = run.copies !== undefined
      run.sources.set('output', { tally, changedAt: run.startedAt, rank: 0, path: outputPath, isBinary: false, foundAt: run.startedAt })
    }
    await findLogs($, run, outputPath, family, now)
  }
  for (const source of run.sources.values()) await readNew($, source, now)
  keepBest(run)
}

/** Shows the source that spoke last. */
function keepBest(run: Run) {
  const heard = [...run.sources.values()].filter(one => one.tally.bytes > 0 && !one.isBinary)
  const best = heard.sort((a, b) => b.changedAt - a.changedAt || b.rank - a.rank)[0]
  if (best === undefined) return
  run.tally = best.tally
  run.changedAt = best.changedAt
}

let perl: Promise<boolean> | undefined

/** Whether this computer has the Perl that the copy step runs in. */
function hasPerl($: EngineInterface): Promise<boolean> {
  return (perl ??= $.process.run(['/usr/bin/perl', '-e', 'print 1']).then(
    ran => ran.stdout === '1',
    () => false,
  ))
}

/** Commands ticker added a copy step to, by the text that runs, while they wait for the permission check. */
const written = new Map<string, string>()

/**
 * Puts the copy steps in when the command would run without a question both
 * as written and with them. A command that a person or auto mode still has to
 * judge stays as Claude wrote it, so nobody is asked about ticker's step.
 */
async function addCopies($: EngineInterface, run: Run, input: { command: string }) {
  if (!/^[\w-]+$/.test(run.id)) return
  const [base] = await tempBases($)
  if (base === undefined) return
  const dir = `${base}/ticker/${run.id}`
  const changed = withCopies(run.command, dir, run.startedAt + COPY_AFTER_MS)
  if (changed === undefined || !(await hasPerl($))) return
  if ((await $.tool.check({ tool: 'Bash', input })).decision !== 'allow') return
  written.set(changed, run.command)
  if ((await $.tool.check({ tool: 'Bash', input: { ...input, command: changed } })).decision !== 'allow') return void written.delete(changed)
  run.ranAs = changed
  run.copies = dir
}

/** The last line Claude Code writes to a background command's output file when the command ends. */
const EXITED = /^\[exited with code -?\d+\]$/

// The shell that runs a command holds its output file open until the command
// ends. Without lsof nothing counts as held, so a background line goes at once.
async function isHeld($: EngineInterface, path: string) {
  const lsof = await $.process.run(['lsof', '-t', path]).catch(() => undefined)
  return lsof !== undefined && lsof.stdout.trim() !== ''
}

/** A background command has ended at its exit line, or after polls in a row with no process holding its file. */
async function hasEnded($: EngineInterface, run: Run, path: string) {
  if (EXITED.test(run.sources.get('output')?.tally.latest.at(-1) ?? '')) return true
  run.freePolls = (await isHeld($, path)) ? 0 : run.freePolls + 1
  return run.freePolls >= FREE_POLLS
}

async function end($: EngineInterface, run: Run) {
  run.timer?.cancel()
  runs.delete(run.id)
  grouped.delete(run.id)
  const now = await $.clock.now()
  if (run.copies !== undefined && now - run.startedAt >= COPY_AFTER_MS - 1_000) await $.process.run(['/bin/rm', '-rf', run.copies]).catch(() => undefined)
  await log($, `end ${run.id} after ${Math.round((now - run.startedAt) / 1000)}s`)
  if (run.line !== undefined && run.shownAt !== undefined) {
    // The undraw is drawn over the running wave, which stays until the
    // undraw's frame has loaded and covers it; a swapped source would blink.
    const ageS = (now - run.shownAt) / 1000
    // A command that ends while the wave still draws in never shows its words.
    const text = now - run.shownAt >= WORDS_AFTER_MS ? run.line : undefined
    const last: Leaving = { text, waves: run.waves, ageS, isCleared: false }
    leaving.set(run.id, last)
    $.clock.after(HOLD_S * 1000 - 50, () => {
      last.isCleared = true
      $.ui.invalidate('ui.render')
    })
    $.clock.after((HOLD_S + UNDRAW_S) * 1000 + 150, () => {
      if (leaving.get(run.id) === last) leaving.delete(run.id)
      $.ui.invalidate('ui.render')
    })
  }
  if (run.line !== undefined) $.ui.invalidate('ui.render')
}

/** Deletes copies that a closed app left behind more than a day ago. */
async function sweep($: EngineInterface) {
  const [base] = await tempBases($).catch(() => [])
  if (base === undefined || !(await $.fs.exists(`${base}/ticker`).catch(() => false))) return
  await $.process.run(['find', `${base}/ticker`, '-mindepth', '1', '-maxdepth', '1', '-mtime', '+1', '-exec', 'rm', '-rf', '{}', '+']).catch(() => undefined)
}

/** The tool's result names a background task when the command runs on after the call returns. */
function backgroundTaskOf(answer: unknown) {
  const id = (answer as { result?: { backgroundTaskId?: unknown } } | undefined)?.result?.backgroundTaskId
  return typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id) ? id : undefined
}

/** Keeps a command's line going under its row after the call returns, while the command runs on. */
async function follow($: EngineInterface, run: Run, taskId: string) {
  run.isBackground = true
  run.file = `${taskId}.output`
  runs.set(run.id, run)
  run.timer ??= $.clock.every(POLL_MS, () => {
    void poll($, run)
  })
  await log($, `background ${run.id} task=${taskId}`)
  if (run.line !== undefined) $.ui.invalidate('ui.render')
}

async function poll($: EngineInterface, run: Run) {
  if (run.isPolling) return
  run.isPolling = true
  try {
    const now = await $.clock.now()
    const dir = await findTasksDir($)
    if (dir !== undefined && run.file === undefined) await claimFile($, run, dir)
    if (dir !== undefined && run.file !== undefined && run.pid === undefined) run.pid = (await shellOf($, run, `${dir}/${run.file}`)) || undefined
    const family = await familyOf($, run)
    const doing = family.length > 0 ? doingNow(run.plan, await procsOf($, family), run.pid ?? '') : undefined
    await readAll($, run, dir, family, now)
    followStep(run, doing, now)
    if (run.isBackground && dir !== undefined && run.file !== undefined && (await hasEnded($, run, `${dir}/${run.file}`))) {
      return void (await end($, run))
    }
    // The command ended while its output was read: its last line stands.
    if (!runs.has(run.id)) return
    const elapsed = now - run.startedAt
    if (elapsed < SHOW_AFTER_MS - 1_000) return
    const line = rulesLine(run.tally, run.command, doing)
    await log($, `poll ${run.id} t=${Math.round(elapsed / 1000)}s file=${run.file ?? '-'} bytes=${run.tally.bytes} line=${JSON.stringify(line)}`)
    if (line === run.line) return
    run.line = line
    $.ui.invalidate('ui.render')
  } catch (error) {
    await log($, `poll ${run.id} failed: ${String(error)}`)
  } finally {
    run.isPolling = false
  }
}

const drawn = new Set<string>()

// Development evidence: each new line a surface asked the mod to draw, once.
async function noteDrawn($: EngineInterface, site: string, surface: string, line: string) {
  if (DEV_LOG === '' || drawn.has(`${site}/${line}`)) return
  drawn.add(`${site}/${line}`)
  await log($, `drawn ${site} surface=${surface} line=${JSON.stringify(line)}`)
}

/** Under a running row the wave sits below the row's dots, and the words start below its words. */
const TOP_LEVEL: Room = { inset: 6.3, tail: 14.3 }
/** Inside a grouped run box the row has no dots and its text starts at the left edge (desktop, 2026-10-28), so the words sit beside the wave. */
const GROUPED: Room = { inset: 0, tail: 6 }
/** A stopped row, such as a background command's, draws no spinner, so its text starts at the same edge (desktop, 2026-10-28). */
const STOPPED: Room = GROUPED

/** Running commands the app has drawn inside a grouped run box, by tool_use_id. */
const grouped = new Set<string>()

/** The size the wave draws at, in CSS pixels. */
const LINE_PX = 16

/**
 * The line under a row: the wave, then the words once it has drawn in. As the line goes, its undraw lies exactly over the wave.
 */
function subLine(
  $: EngineInterface,
  e: Drawing,
  text: string | undefined,
  { place, wave, undraw }: { place: Room; wave: string; undraw?: string },
) {
  const els = $.ui.resolve(e)
  const { Box, Text } = els
  const Svg = 'Svg' in els ? els.Svg : undefined
  const width = LINE_PX + place.inset + place.tail
  return (
    <Box flexDirection="row" alignItems="center">
      {Svg && (
        <Box key="tape" position="relative">
          <Box key="wave">
            <Svg source={wave} alt="ticker" width={width} height={LINE_PX} isInteractive />
          </Box>
          {undraw !== undefined && (
            <Box key="undraw" position="absolute" top={0} left={0}>
              <Svg source={undraw} alt="ticker" width={width} height={LINE_PX} isInteractive />
            </Box>
          )}
        </Box>
      )}
      {text !== undefined && (
        <Text size="footnote" dimColor>
          {text}
        </Text>
      )}
    </Box>
  )
}

type Drawing = Parameters<EngineInterface['ui']['resolve']>[0]

/** The line of a running command. The words follow once the wave has drawn in. */
async function runningLine($: EngineInterface, e: Drawing, run: Run, site: Site, room: Room) {
  const now = await $.clock.now()
  if (run.shownAt === undefined) {
    run.shownAt = now
    $.clock.after(WORDS_AFTER_MS, () => $.ui.invalidate('ui.render'))
  }
  let wave = run.waves[site]
  if (wave?.room !== room) wave = run.waves[site] = { room, source: waveRunning(LINE_PX, room, (now - run.shownAt) / 1000) }
  return subLine($, e, now - run.shownAt >= WORDS_AFTER_MS ? run.line : undefined, { place: room, wave: wave.source })
}

/** The line of a command that has just ended, while its wave draws out. */
function leavingLine($: EngineInterface, e: Drawing, id: string, site: Site) {
  const gone = leaving.get(id)
  const wave = gone?.waves[site]
  if (gone === undefined || wave === undefined) return undefined
  const { room, source } = wave
  return subLine($, e, gone.text, { place: room, wave: gone.isCleared ? waveCleared(LINE_PX, room) : source, undraw: waveUndraw(LINE_PX, room, gone.ageS) })
}

/** A row with ticker's line under it. */
function under($: EngineInterface, e: Drawing, row: RenderChildren, line: RenderChildren) {
  const { Box } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      {row}
      {line}
    </Box>
  )
}

export const register: Register = on => {
  registerUpdate(on)

  on('session.start', ($, e, next) => {
    checkSoon($)
    void sweep($)
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const isBackground = e.run_in_background === true
    const dir = isBackground ? undefined : await findTasksDir($)
    const startedAt = await $.clock.now()
    const run: Run = {
      id: e.tool_use_id,
      command: e.command,
      startedAt,
      before: new Set(dir === undefined ? [] : (await outputFiles($, dir)).map(one => one.name)),
      sources: new Map(),
      plan: planOf(e.command),
      tally: newTally(e.command),
      changedAt: startedAt,
      isPolling: false,
      isBackground: false,
      freePolls: 0,
      waves: {},
    }
    const { tool: _tool, tool_use_id: _id, agentId: _agent, requestMeta: _meta, ...input } = e
    await addCopies($, run, input).catch(error => log($, `copies ${run.id} failed: ${String(error)}`))
    const call = run.ranAs === undefined ? e : { ...e, command: run.ranAs }
    await log($, `start ${run.id} copies=${run.copies !== undefined} background=${isBackground} cmd=${JSON.stringify(run.command.slice(0, 120))}`)
    if (isBackground) {
      const answer = await next(call)
      const taskId = backgroundTaskOf(answer)
      if (run.ranAs !== undefined) written.delete(run.ranAs)
      if (taskId !== undefined) await follow($, run, taskId)
      return answer
    }
    runs.set(run.id, run)
    run.timer = $.clock.every(POLL_MS, () => {
      void poll($, run)
    })
    let taskId: string | undefined
    try {
      const answer = await next(call)
      taskId = backgroundTaskOf(answer)
      return answer
    } finally {
      if (run.ranAs !== undefined) written.delete(run.ranAs)
      if (taskId === undefined) await end($, run)
      else await follow($, run, taskId)
    }
  }).catch(($, e, next) => next(e))

  // The person's rules know the command Claude wrote. When they would stop the
  // same command only for ticker's copy step, the verdict on Claude's own text stands.
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    const verdict = await next(e)
    const input = e.input as { command?: unknown }
    const original = typeof input.command === 'string' ? written.get(input.command) : undefined
    if (original === undefined || verdict.decision !== 'ask' || verdict.hook !== undefined || verdict.plugin !== undefined) return verdict
    const asWritten = await $.tool.check({ tool: 'Bash', input: { ...input, command: original } })
    return asWritten.decision === 'allow' ? asWritten : verdict
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.props.tool !== 'Bash') return next(e)
    const gone = leavingLine($, e, e.props.tool_use_id, 'row')
    if (gone !== undefined) return under($, e, await next(e), gone)
    const run = runs.get(e.props.tool_use_id)
    const line = run?.line
    // A row that stops before the command's end is handled keeps the line where it was.
    if (run === undefined || line === undefined || !(e.props.isRunning || run.isBackground || run.place !== undefined)) return next(e)
    const isGrouped = grouped.has(run.id)
    void noteDrawn($, isGrouped ? 'ToolUse in group' : 'ToolUse', e.surface, line)
    const place = isGrouped ? GROUPED : e.props.isRunning ? TOP_LEVEL : run.isBackground ? STOPPED : (run.place ?? STOPPED)
    run.place = place
    const drawn = await runningLine($, e, run, 'row', place)
    return under($, e, await next(e), drawn)
  })

  // When Claude batches calls, the app folds them into one box, and a row
  // inside it starts further left. The box names its calls, so a command's
  // row there gets the grouped room; a line already drawn is redrawn. The box
  // can draw before the command's tool.call hook runs, so its ids are kept
  // until it says the command ended.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    let isMoved = false
    for (const call of e.props.calls) {
      const id = call.tool_use_id
      if (id === undefined || call.tool !== 'Bash') continue
      if (!call.isRunning) {
        grouped.delete(id)
        continue
      }
      if (grouped.has(id)) continue
      grouped.add(id)
      void log($, `grouped ${id} surface=${e.surface} expanded=${e.props.isExpanded}`)
      if (runs.get(id)?.line !== undefined) isMoved = true
    }
    if (isMoved) $.ui.invalidate('ui.render')
    // A folded box shows none of its rows, so the newest command's line goes under the box's own row.
    if (e.props.isExpanded) return next(e)
    const ids = e.props.calls.flatMap(call => (call.tool === 'Bash' && call.tool_use_id !== undefined ? [call.tool_use_id] : []))
    const run = ids.map(id => runs.get(id)).findLast(one => one?.line !== undefined && !one.isBackground)
    if (run !== undefined) return under($, e, await next(e), await runningLine($, e, run, 'group', TOP_LEVEL))
    const gone = ids.map(id => leavingLine($, e, id, 'group')).findLast(one => one !== undefined)
    return gone === undefined ? next(e) : under($, e, await next(e), gone)
  })
}
