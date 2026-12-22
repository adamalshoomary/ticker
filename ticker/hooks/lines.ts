// The text work behind ticker, with no `$` in it: clean a running
// command's output, count what known tools report across the whole output,
// mask secrets and write the line. The tests feed it saved output directly.

import type { Doing } from './steps'

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}[@-Z\\\\-_]`, 'g')

/** Longest line shown under the command's row. */
export const MAX_LINE = 90
/** Newest lines kept for the rules. */
const KEEP_LATEST = 25
/** Longest unfinished line kept between reads (a progress bar redrawn with \r). */
const MAX_CARRY = 8192

export const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)

/** One raw line as a person would see it: escape codes gone, a \r redraw kept as its last state. */
export function cleanLine(raw: string): string {
  const parts = raw
    .replace(ANSI, '')
    .split('\r')
    .filter(part => part.trim().length > 0)
  return (parts[parts.length - 1] ?? '').trimEnd()
}

// Secrets that a command may print while it runs. Any line can end up
// on screen, so each one is masked before anything reads it.
const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----.*/g,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
]
/** A long opaque run: mixed case with digits, or long hex. A snake_case test name is neither. */
const OPAQUE = /\b[A-Za-z0-9_+=-]{40,}/g
const isOpaque = (run: string) => (/\d/.test(run) && /[A-Z]/.test(run) && /[a-z]/.test(run) && !/[a-z]_[a-z]/.test(run)) || /^[0-9a-f]{40,}$/i.test(run)
const SECRET_ASSIGNED =
  /\b((?:[A-Za-z0-9]+[_-])*(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|credentials?|auth))(["']?\s*[:=]\s*["']?)(?!\[hidden\])[^\s"',;]{4,}/gi
const SECRET_HEADER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g
const SECRET_IN_URL = /(\/\/)[^\s/:@]+:[^\s/@]+@/g

export function mask(line: string): string {
  let out = line.replace(SECRET_ASSIGNED, '$1$2[hidden]').replace(SECRET_HEADER, '$1 [hidden]').replace(SECRET_IN_URL, '$1[hidden]@')
  for (const shape of SECRET_SHAPES) out = out.replace(shape, '[hidden]')
  return out.replace(OPAQUE, run => (isOpaque(run) ? '[hidden]' : run))
}

type Tests = {
  passed: number
  failed: number
  skipped: number
  /** How many tests the runner said the run holds. */
  total?: number
  current?: string
  failedNames: string[]
  /** Test files a jest-style runner reported, which are not tests. */
  files?: { passed: number; failed: number }
  /** The runner printed its closing summary. */
  isFinal: boolean
  /** The runner's closing summary gave the counts, so they hold for the whole run. */
  isSummed?: boolean
  /** The runner prints a dot for each test. */
  hasDots?: boolean
  /** Some results may be missing from the count. */
  isAtLeast?: boolean
  pending?: string
}

/** Lines that start with PASS or FAIL, as many a person's own check script prints. */
type Marks = { pass: number; fail: number }
const MARK = /^(?:-->|\[\w+\]|[-*•✓✔✗✘×])?\s*(PASS|PASSED|FAIL|FAILED)\b(?!\s*[=(]\s*\w+=)/

type Build = {
  /** What is counted: `files` for a C compiler, `crates` for cargo, `tasks` for Gradle. */
  unit?: 'files' | 'crates' | 'tasks'
  compiled: number
  current?: string
  step?: [number, number]
  percent?: number
  errors: number
  firstError?: string
}

type Fetch = {
  tool?: 'npm' | 'pip'
  /** Each package name once: npm fetches a package's details and its archive. */
  names: Set<string>
  latest?: string
  /** The tool's own closing line, such as `added 386 packages in 50s`. */
  finished?: string
}

type Packages = { ok: number; failed: number; failedNames: string[] }

/** What the rules have read from one command's output so far. */
export type Tally = {
  /** Bytes of the output file read so far. */
  bytes: number
  /** Some output was skipped, so no count covers the whole output. */
  isPartial: boolean
  carry: string
  latest: string[]
  /** Which reader matched most recently, so the rules line follows the tool that is talking. */
  lastKind?: 'tests' | 'marks' | 'build' | 'fetch'
  marks?: Marks
  /** Some line holds PASS or FAIL further in, so a count of the marks would leave results out. */
  hasInnerMark?: boolean
  /** This is one turn of a loop, and turns before it may have gone unread. */
  isOneTurn?: boolean
  /** The command runs a test runner that prints one dot for each test. */
  isDotted?: boolean
  /** Lines with text read so far. */
  lines: number
  /** The newest error a program printed, and the count of lines at that time. */
  error?: { text: string; at: number }
  tests?: Tests
  build?: Build
  fetch?: Fetch
  packages?: Packages
}

export function newTally(command = ''): Tally {
  return { ...(DOT_RUNNER.test(command) ? { isDotted: true } : {}), bytes: 0, isPartial: false, carry: '', latest: [], lines: 0 }
}

const tests = (t: Tally): Tests => (t.tests ??= { passed: 0, failed: 0, skipped: 0, failedNames: [], isFinal: false })
const build = (t: Tally): Build => (t.build ??= { compiled: 0, errors: 0 })
const fetch = (t: Tally): Fetch => (t.fetch ??= { names: new Set() })

function addName(names: string[], name: string) {
  if (!names.includes(name)) names.push(name)
}

function testResult(t: Tally, name: string, result: string) {
  const s = tests(t)
  const r = result.toLowerCase()
  if (r === 'ok' || r === 'passed' || r === 'pass' || r === 'unexpected success' || r === 'xpass') s.passed += 1
  else if (r === 'fail' || r === 'failed' || r === 'error') {
    s.failed += 1
    addName(s.failedNames, name)
  } else s.skipped += 1
  s.current = undefined
  s.pending = undefined
  t.lastKind = 'tests'
}

/**
 * A line in which a program reports its own error: `TypeError: …`,
 * `error: …`, `fatal: …`, `zsh: command not found: …`. A line that only holds
 * the word, such as `3 turns, 0 with errors`, is none.
 */
const ERROR_LINE = [
  /^(?:[\w$]+\.)*[A-Z]\w*(?:Error|Exception)(?:: \S|$)/,
  /^\s*(?:npm )?(?:error|ERROR|Error|fatal|FATAL|ERR!)(?:\[\w+\])?:? (?!0\b|handl)(?=\S)/,
  /^\s*(?:npm )?(?:error|ERROR|Error|fatal|FATAL|ERR!)(?:\[\w+\])?: \S/,
  /^[\w./ -]{1,60}: (?:(?:line )?\d+: )?(?:[^:]{1,80}: )?(?:command not found|No such file or directory|Permission denied|Operation not permitted)\b/,
  /^(?:panic: |thread '.*' panicked at |Segmentation fault|Uncaught \w*(?:Error|Exception)\b)/,
]
const isErrorLine = (line: string) => ERROR_LINE.some(shape => shape.test(line)) && !/^\s*(?:error|Error|ERROR)s? (?:rate|count|budget|bar|margin)/.test(line)

/** Results printed as one letter each: Python's unittest, pytest -q. `...F..s` stands at the start of its line. */
const DOTS = /^[.FEsxuX]*\.[.FEsxuX]*(?=(?:\s*\[\s*\d+%\])?\s*$)/
/** The dots of one line, with the runner's own `[ 45%]` behind them or its test prints. */
function dotsOf(line: string) {
  const run = DOTS.exec(line)?.[0] ?? ''
  const count = (letters: RegExp) => run.match(letters)?.length ?? 0
  return { passed: count(/[.uX]/g), failed: count(/[FE]/g), skipped: count(/[sx]/g) }
}
const DOT_RUNNER = /\bunittest\b|\bpytest\b|\bmanage\.py test\b|\bpython[\d.]*\s+\S*tests?\b/

/** Reads one clean line into the tally. Each reader looks for its own tool's lines. */
export function readLine(t: Tally, line: string) {
  let m: RegExpMatchArray | null
  if (/\b(?:PASS|FAIL)(?:ED)?\b/.test(line) && !MARK.test(line)) t.hasInnerMark = true

  // Python unittest -v, and the result of a slow test on the next line.
  if ((m = line.match(/^(\w+) \([\w.]+\)(?: \.\.\. ?(.*))?$/))) {
    const result = m[2]?.trim()
    if (result && /^(ok|FAIL|ERROR|skipped\b.*|expected failure|unexpected success)$/.test(result)) testResult(t, m[1] ?? 'a test', result.split(' ')[0] ?? 'skipped')
    else if (m[2] !== undefined) {
      tests(t).current = m[1]
      tests(t).pending = m[1]
      t.lastKind = 'tests'
    }
  } else if (t.tests?.pending && (m = line.match(/^(ok|FAIL|ERROR|skipped\b.*)$/))) {
    testResult(t, t.tests.pending, (m[1] ?? 'skipped').split(' ')[0] ?? 'skipped')
  } else if ((m = line.match(/^Ran (\d+) tests? in /))) {
    const s = tests(t)
    s.total = Number(m[1])
    s.isFinal = true
    s.isSummed = false
    t.lastKind = 'tests'
  } else if (t.tests?.isFinal && !t.tests.isSummed && t.tests.total !== undefined && (m = line.match(/^(OK|FAILED)(?: \((.*)\))?$/))) {
    // unittest's own verdict, under its `Ran 92 tests`.
    const s = t.tests
    const count = (word: string) => Number((m?.[2] ?? '').match(new RegExp(`\\b${word}=(\\d+)`))?.[1] ?? 0)
    s.failed = count('failures') + count('errors')
    s.skipped = count('skipped')
    s.passed = Math.max(0, (s.total ?? 0) - s.failed - s.skipped)
    s.isSummed = true
    t.lastKind = 'tests'
  } else if ((m = line.match(/^(?:FAIL|ERROR): (\w+) \(/))) {
    addName(tests(t).failedNames, m[1] ?? 'a test')
    t.lastKind = 'tests'
  }

  // pytest: the header count, verbose rows, progress rows of dots, the closing summary.
  else if ((m = line.match(/^(?:collecting \.\.\. ?)?collected (\d+) items?(?!.*\bselected\b)/))) {
    tests(t).total = Number(m[1])
    t.lastKind = 'tests'
  } else if ((m = line.match(/^(\S+?)::(\S+) (PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\b/))) {
    testResult(t, m[2] ?? 'a test', m[3] === 'XFAIL' ? 'skipped' : (m[3] ?? 'skipped'))
  } else if ((m = line.match(/^(\S+\.py) ([.FEsxX]+)\s*\[\s*\d+%\]$/))) {
    const s = tests(t)
    for (const ch of m[2] ?? '') {
      if (ch === '.' || ch === 'X') s.passed += 1
      else if (ch === 'F' || ch === 'E') {
        s.failed += 1
        addName(s.failedNames, m[1] ?? 'a test file')
      } else s.skipped += 1
    }
    s.current = m[1]
    t.lastKind = 'tests'
  } else if ((m = line.match(/^FAILED (\S+?)::(\S+)/))) {
    addName(tests(t).failedNames, m[2] ?? 'a test')
  } else if ((m = line.match(/^=+ (.*\b(?:passed|failed)\b.*) in [\d.]+s/) ?? line.match(/^((?:\d+ (?:passed|failed|skipped|errors?|warnings?|xfailed|xpassed|deselected)(?:, )?)+) in [\d.]+s/))) {
    const s = tests(t)
    const count = (word: string) => Number((m?.[1] ?? '').match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0)
    s.passed = count('passed')
    s.failed = count('failed') + count('errors?')
    s.skipped = count('skipped')
    s.isFinal = true
    s.isSummed = true
    t.lastKind = 'tests'
  }

  // Go: top-level tests only, then each package's line.
  else if ((m = line.match(/^=== RUN\s+([^\s/]+)$/))) {
    tests(t).current = m[1]
    t.lastKind = 'tests'
  } else if ((m = line.match(/^--- (PASS|FAIL|SKIP): (\S+)/))) {
    testResult(t, m[2] ?? 'a test', m[1] ?? 'SKIP')
  } else if ((m = line.match(/^ok\s+(\S*[./]\S*|\w+)\s+(?:[\d.]+s|\(cached\))/))) {
    ;(t.packages ??= { ok: 0, failed: 0, failedNames: [] }).ok += 1
    t.lastKind = 'tests'
  } else if ((m = line.match(/^FAIL\s+(\S*[./]\S*)\s+[\d.]+s$/))) {
    const p = (t.packages ??= { ok: 0, failed: 0, failedNames: [] })
    p.failed += 1
    addName(p.failedNames, m[1] ?? 'a package')
    t.lastKind = 'tests'
  }

  // cargo test and jest-style summaries.
  else if ((m = line.match(/^test (\S+) \.\.\. (ok|FAILED|ignored)$/))) {
    testResult(t, m[1] ?? 'a test', m[2] === 'ignored' ? 'skipped' : (m[2] ?? 'skipped'))
  } else if ((m = line.match(/^Tests:\s+(.*\d+ total)/))) {
    const s = tests(t)
    const count = (word: string) => Number((m?.[1] ?? '').match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0)
    s.passed = count('passed')
    s.failed = count('failed')
    s.skipped = count('skipped') + count('todo')
    s.total = count('total')
    s.isFinal = true
    s.isSummed = true
    t.lastKind = 'tests'
  } else if ((m = line.match(/^(PASS|FAIL)\s+(\S+\.(?:test|spec)\.[jt]sx?)\b/))) {
    const s = tests(t)
    const files = (s.files ??= { passed: 0, failed: 0 })
    if (m[1] === 'FAIL') {
      files.failed += 1
      addName(s.failedNames, (m[2] ?? 'a test file').split('/').pop() ?? 'a test file')
    } else files.passed += 1
    t.lastKind = 'tests'
  }

  // Vitest, Node's own runner and Bun.
  else if ((m = line.match(/^\s+Tests\s+(.*\d+ (?:passed|failed).*)$/))) {
    const s = tests(t)
    const count = (word: string) => Number((m?.[1] ?? '').match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0)
    s.passed = count('passed')
    s.failed = count('failed')
    s.skipped = count('skipped')
    s.isFinal = s.isSummed = true
    t.lastKind = 'tests'
  } else if ((m = line.match(/^(?:ℹ|#) (pass|fail) (\d+)$/) ?? line.match(/^ (\d+) (pass|fail)$/))) {
    const s = tests(t)
    const isWordFirst = /^\D/.test(m[1] ?? '')
    const word = isWordFirst ? m[1] : m[2]
    const n = Number(isWordFirst ? m[2] : m[1])
    if (word === 'pass') s.passed = n
    else {
      s.failed = n
      s.isFinal = s.isSummed = true
    }
    t.lastKind = 'tests'
  } else if ((m = line.match(/^\((pass|fail|skip)\) (.+?)(?: \[[\d.]+m?s\])?$/))) {
    testResult(t, m[2] ?? 'a test', m[1] ?? 'skip')
  } else if ((m = line.match(/^Test Case '-\[\S+ (\w+)\]' (passed|failed|skipped)\b/))) {
    testResult(t, m[1] ?? 'a test', m[2] ?? 'skipped')
  }

  // A script's own marks, one to a line.
  else if ((m = line.match(MARK))) {
    const marks = (t.marks ??= { pass: 0, fail: 0 })
    if (m[1]?.startsWith('PASS')) marks.pass += 1
    else marks.fail += 1
    t.lastKind = 'marks'
  }

  // Builds: C compilers, ninja, cmake, cargo, Gradle, make's own error line.
  else if ((m = line.match(/^(\S*\/)?(cc|gcc|clang|g\+\+|c\+\+|clang\+\+)\s.*\s-c\s.*?(\S+\.(?:c|cc|cpp|cxx|m|mm))\b/))) {
    const b = build(t)
    b.unit = 'files'
    b.compiled += 1
    b.current = (m[3] ?? '').split('/').pop()
    t.lastKind = 'build'
  } else if ((m = line.match(/^\[\s*(\d+)\/(\d+)\]\s+((?:Building|Linking|Compiling|Generating|Emitting|Archiving|CXX|CC|AR|LD)\b.*)$/))) {
    const b = build(t)
    b.step = [Number(m[1]), Number(m[2])]
    const file = (m[3] ?? '').match(/(\S+\.\w+)\s*$/)?.[1]
    if (file) b.current = file.split('/').pop()
    t.lastKind = 'build'
  } else if ((m = line.match(/^\[\s*(\d+)%\]\s+(?:Building|Linking|Built)\b(.*)$/))) {
    const b = build(t)
    b.percent = Number(m[1])
    const file = (m[2] ?? '').match(/(\S+\.\w+)\s*$/)?.[1]
    if (file) b.current = file.split('/').pop()
    t.lastKind = 'build'
  } else if ((m = line.match(/^\s*Compiling (\S+) v\S+/))) {
    const b = build(t)
    b.unit = 'crates'
    b.compiled += 1
    b.current = m[1]
    t.lastKind = 'build'
  } else if ((m = line.match(/^> Task (\S+)/))) {
    const b = build(t)
    b.unit = 'tasks'
    b.compiled += 1
    b.current = m[1]
    t.lastKind = 'build'
  } else if ((m = line.match(/^(\S+\.\w+):\d+(?::\d+)?: (?:fatal )?error: (.*)$/) ?? line.match(/^(\S+\.\w+)\(\d+,\d+\): error (TS\d+: .*)$/))) {
    const b = build(t)
    b.errors += 1
    b.firstError ??= `${(m[1] ?? '').split('/').pop()}: ${m[2]}`
    t.lastKind = 'build'
  } else if (/^(g?make)(\[\d+\])?: \*\*\*/.test(line)) {
    const b = build(t)
    if (b.errors === 0) b.errors = 1
    b.firstError ??= line
    t.lastKind = 'build'
  }

  // Package downloads.
  else if ((m = line.match(/^npm (?:http|info) fetch GET \d+ https?:\/\/\S*?registry[^/\s]*\/((?:@[^/\s]+(?:%2f|\/))?[^/\s]+)/i))) {
    const f = fetch(t)
    f.tool = 'npm'
    f.latest = decodeURIComponent(m[1] ?? '')
    f.names.add(f.latest)
    t.lastKind = 'fetch'
  } else if ((m = line.match(/^(added|removed|changed) \d+ packages?.*|^up to date.*/))) {
    fetch(t).finished = line
    fetch(t).tool ??= 'npm'
    t.lastKind = 'fetch'
  } else if ((m = line.match(/^Collecting (\S+)/))) {
    const f = fetch(t)
    f.tool = 'pip'
    f.latest = (m[1] ?? '').split(/[<>=!~[;]/)[0] ?? ''
    f.names.add(f.latest.toLowerCase())
    t.lastKind = 'fetch'
  } else if ((m = line.match(/^Successfully installed (.+)$/))) {
    const f = fetch(t)
    f.tool = 'pip'
    f.finished = `installed ${(m[1] ?? '').trim().split(/\s+/).length} packages`
    t.lastKind = 'fetch'
  }

  if (isErrorLine(line) && t.lastKind !== 'tests') t.error = { text: cut(line.trim(), 200), at: t.lines }
}

/**
 * Feeds the bytes read since the last call. `bytes` is where the file now
 * stands. A line is counted once it has ended; the unfinished one is kept,
 * at its last \r state, for the newest-line view.
 */
export function feed(t: Tally, text: string, bytes: number) {
  const parts = (t.carry + text).split('\n')
  const rest = parts.pop() ?? ''
  const redraw = rest.lastIndexOf('\r', rest.length - 2)
  t.carry = (redraw > 0 ? rest.slice(redraw) : rest).slice(-MAX_CARRY)
  for (const raw of parts) {
    const line = mask(cleanLine(raw))
    if (t.isDotted === true && DOTS.test(line)) {
      const dots = dotsOf(line)
      const s = tests(t)
      s.hasDots = true
      s.passed += dots.passed
      s.failed += dots.failed
      s.skipped += dots.skipped
      t.lastKind = 'tests'
      continue
    }
    if (!/[A-Za-z0-9]/.test(line)) continue
    t.lines += 1
    // A test that prints text can hide the dots beside it.
    if (t.tests?.hasDots === true && !t.tests.isFinal) t.tests.isAtLeast = true
    readLine(t, line)
    t.latest.push(cut(line, 200))
    if (t.latest.length > KEEP_LATEST) t.latest.shift()
  }
  t.bytes = bytes
}

/** Marks a jump past output that was never read: the counts no longer cover it. */
export function skipTo(t: Tally, bytes: number) {
  t.isPartial = true
  t.carry = ''
  t.bytes = bytes
}

/** The line that has not ended yet, as a person would see it. */
const openLine = (t: Tally) => mask(cleanLine(t.carry))

/** A progress bar, or a percent that a word such as `Downloading` or `Progress` explains. A score or a share is none. */
const BAR = /[█▉▊▋▌▍▎▏▓▒░━╸■]{2,}|[=#>-]{4,}[> .\]]|\|\s*\d+\/\d+ \[/
const PROGRESS_WORD = /^\W*(?:download|upload|progress|render|encod|install|copy|extract|build|bundl|fetch|receiving|resolving|writing|counting|compressing|transcod|process|export|import|convert|index|scan)\w*\b/i

/** Progress that a line states itself. */
export function progressOf(line: string | undefined): string | undefined {
  if (line === undefined || !(BAR.test(line) || PROGRESS_WORD.test(line) || /^\s*\d{1,3}(?:\.\d+)?\s?%/.test(line))) return undefined
  const percent = Number(line.match(/(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s?%/)?.[1] ?? NaN)
  const step = line.match(/\b(\d+)\s*\/\s*(\d+)\b/)
  const [x, y] = [Number(step?.[1] ?? NaN), Number(step?.[2] ?? NaN)]
  const isStep = y > 1 && x <= y
  if (!(percent <= 100)) return isStep && BAR.test(line) ? `${x} of ${y} done` : undefined
  return isStep ? `${Math.floor(percent)}% done, ${x} of ${y}` : `${Math.floor(percent)}% done`
}

/** A line made for a person: it has words, and is no data, no file listing, no row of numbers and no code. */
export function isReadable(line: string): boolean {
  const text = line.trim()
  if (/^(?:[{}\]<]|\[(?:[[{"'\]]|-?[\d.]+,)|"[^"]*":)/.test(text)) return false
  if (/^[-dlbcps][-r][-w][-xsS]/.test(text) || /^total \d+$/.test(text)) return false
  if (/^(?:File ".*", line \d+|Traceback \(most recent|at \S+ \(|\^+$|[~^]+$|import |from \S+ import |def |const |let |return\b|raise |self\.|(?:if|elif|for|while|with|except)\b.*:(?: *#.*)?$|\d+:["'])/.test(text)) return false
  if (/^[\w.]+\(.*\)[;,]?$/.test(text)) return false
  if (/^\[exited with code/.test(text)) return false
  const words = text.match(/[A-Za-z’']{3,}/g) ?? []
  const letters = words.join('').length
  const marks = text.match(/[\d.,|$%{}()[\]<>=;_*\\/]/g)?.length ?? 0
  return words.length > 0 && (letters >= marks || words.length >= 4)
}

/** A pipe into a tool that prints only once its input ends. */
const PIPED = /\|\s*(tail|head|sort|uniq|wc|less|more|jq|column|grep|awk|sed|xargs)\b/

const REDIRECT = /(?:^|[^0-9&<>])(?:&>|1?>>?)\s*([^\s;&|]+)/

/** The command sends output to a file somewhere, so a log may be open. */
export const hasRedirect = (command: string) => /(?:&>|>>?)\s*(?![&\s]|\/dev\/null)/.test(command)

/** What the command's own text says about where its output goes. */
export function heldBack(command: string): string | undefined {
  const pipe = command.match(PIPED)
  if (pipe) return `The command pipes into ${pipe[1]}, so its output is held back until it ends.`
  const redirect = command.match(REDIRECT)
  if (redirect && redirect[1] !== '/dev/null' && !/^&\d$/.test(redirect[1] ?? '')) return `The command writes its output to ${redirect[1]}, so little shows here.`
  return undefined
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const names = (list: readonly string[], max = 1) => (list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} and ${list.length - max} more`)

function testsLine(t: Tally, s: Tests): string {
  // The dots of the line that still grows count too.
  const open = t.isDotted === true && !s.isFinal ? dotsOf(openLine(t)) : { passed: 0, failed: 0, skipped: 0 }
  const failedCount = s.failed + open.failed
  const done = s.passed + open.passed + failedCount + s.skipped + open.skipped
  const of = s.total !== undefined && s.total >= done ? ` of ${s.total}` : ''
  const failed = s.failedNames.length > 0 ? ` (${names(s.failedNames)})` : ''
  if (s.isFinal && s.isSummed) {
    const all = s.passed + s.failed
    return s.failed > 0 ? `Tests ended: ${s.failed} of ${all} failed${failed}` : `Tests ended: ${plural(all, 'test')} passed`
  }
  if (s.isFinal) return failed ? `Tests ended, with failures${failed}` : `Tests ended${s.total === undefined ? '' : `: ${plural(s.total, 'test')} run`}`
  if (t.isPartial) return s.current ? `Testing ${s.current}` : failed ? `Failed so far: ${names(s.failedNames)}` : 'Tests are running'
  if (done === 0 && s.files) {
    const files = s.files.passed + s.files.failed
    return `${plural(files, 'test file')} done, ${s.files.failed > 0 ? `${s.files.failed} failed${failed}` : 'none failed'}`
  }
  if (done === 0) return s.current ? `Testing ${s.current}` : failed ? `Failed so far: ${names(s.failedNames)}` : 'Tests are running'
  if (s.isAtLeast) return `${done}+${of} tests done${failedCount > 0 ? `, ${failedCount}+ failed${failed}` : ''}`
  return `${done}${of} ${done === 1 && of === '' ? 'test' : 'tests'} done, ${failedCount > 0 ? `${failedCount} failed${failed}` : 'none failed'}`
}

function buildLine(t: Tally, b: Build): string {
  if (b.firstError) return `Build error in ${b.firstError}`
  const unit = b.unit === 'crates' ? 'crate' : b.unit === 'tasks' ? 'task' : 'file'
  const now = b.current ? `, now ${b.current}` : ''
  if (b.step) return `Building ${b.step[0]} of ${b.step[1]}${now}`
  if (b.percent !== undefined) return `${b.percent}% built${now}`
  if (t.isPartial || b.compiled === 0) return `Building ${b.current ?? 'the project'}`
  return `${plural(b.compiled, unit)} built so far${now}`
}

function fetchLine(t: Tally, f: Fetch): string {
  if (f.finished) return `${f.tool ?? 'Install'} ended: ${f.finished}`
  const latest = f.latest ? `, now ${f.latest}` : ''
  if (t.isPartial || f.names.size === 0) return `Downloading packages${latest}`
  return `${plural(f.names.size, 'package')} downloaded so far${latest}`
}

/** The fact the output proves: a count, a progress figure, an error or the newest line. */
export function factOf(t: Tally): string | undefined {
  const kind = t.lastKind
  // An error goes once 25 newer lines have followed it.
  const error = t.error !== undefined && t.lines - t.error.at < KEEP_LATEST ? t.error.text : undefined
  const open = openLine(t)
  if (kind === undefined && t.isDotted === true && DOTS.test(open)) return testsLine(t, tests(t))
  if (kind === 'tests' && t.tests) return testsLine(t, t.tests)
  if (kind === 'tests' && t.packages) {
    const { ok, failed, failedNames } = t.packages
    return `${plural(ok + failed, 'Go package')} tested, ${failed > 0 ? `${failed} failed (${names(failedNames)})` : 'none failed'}`
  }
  if (kind === 'build' && t.build) return buildLine(t, t.build)
  if (kind === 'fetch' && t.fetch) return fetchLine(t, t.fetch)
  if (error !== undefined) return `Printed an error: ${error}`
  if (kind === 'marks' && t.marks && !t.isPartial && !t.hasInnerMark && t.isOneTurn !== true) return `${t.marks.pass} PASS, ${t.marks.fail} FAIL so far`
  const progress = progressOf(open) ?? progressOf(t.latest.at(-1))
  if (progress !== undefined) return progress
  const last = t.latest.findLast(isReadable)
  return last === undefined ? undefined : `Last printed: ${shorten(last)}`
}

/** A printed line without its clock, its bullet and the folders of its paths, so the words fit. */
function shorten(line: string): string {
  const text = line
    .trim()
    .replace(/^\[?(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d:\d\d(?:[.,]\d+)?Z?\]?\s+/, '')
    .replace(/^(?:[-=#*]{2,}|[-*•>])\s*/, '')
    .replace(/(^|[\s'"(=])(?:~|\.{1,2})?\/(?:[^\s'"/]+\/){2,}([^\s'"/]+)/g, '$1…/$2')
    .replace(/\s+/g, ' ')
  return text === '' ? line.trim() : text
}

/** The whole line: the step, when the command has several, and the fact or the program's name. */
export function rulesLine(t: Tally, command: string, doing?: Doing): string {
  if (doing?.wait !== undefined && doing.isWeak !== true) return cut(doing.wait, MAX_LINE)
  const fact = factOf(t)
  const step = doing?.place !== undefined ? `Step ${doing.place} of ${doing.count}` : undefined
  const pipe = command.match(PIPED)?.[1]
  if (fact !== undefined) return cut(step ? `${step}, ${doing?.label}: ${fact}` : fact, MAX_LINE)
  if (doing?.wait !== undefined) return cut(doing.wait, MAX_LINE)
  const printed = t.lines === 0 ? 'nothing to show yet' : t.isPartial || t.isOneTurn === true ? undefined : `${plural(t.lines, 'line')} printed`
  if (doing?.label !== undefined) return cut([step ? `${step}: ${doing.label}` : `Running ${doing.label}`, step && t.lines === 0 ? undefined : printed].filter(Boolean).join(', '), MAX_LINE)
  if (t.lines > 0 && !t.isPartial && t.isOneTurn !== true) return `${plural(t.lines, 'line')} printed so far`
  if (pipe) return `The output goes through ${pipe} and shows at the end`
  return 'Nothing to show yet'
}
