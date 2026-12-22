// @ts-nocheck: this file runs in Node, and the mod's types have no Node.
// Runs each kind of command as written and with ticker's copy step, in zsh and
// in bash, and compares the output, the errors, the exit code, the files it
// wrote and the time it took. Then checks the copies themselves.
//
// Run: node --experimental-strip-types --no-warnings copy-step.mts
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { withCopies } from '../hooks/shell.ts'

const root = mkdtempSync(join(tmpdir(), 'ticker-copy-'))
let made = 0

type Ran = { out: string; err: string; code: number | null; signal: string | null; ms: number; side: string }

function run(shell: string, command: string): Promise<Ran> {
  const cwd = mkdtempSync(join(root, 'run-'))
  // Claude Code runs a command as `<shell> -c "… eval '<command>' < /dev/null"`.
  const child = spawn(shell, ['-c', 'eval "$1" < /dev/null', shell, command], { cwd, detached: true })
  const started = performance.now()
  let out = ''
  let err = ''
  child.stdout.on('data', one => (out += one))
  child.stderr.on('data', one => (err += one))
  return new Promise(resolve =>
    child.on('close', (code, signal) => {
      const side = readdirSync(cwd).sort().map(name => `${name}=${readFileSync(join(cwd, name), 'utf8')}`).join('|')
      resolve({ out, err, code, signal, ms: Math.round(performance.now() - started), side })
    }),
  )
}

const slow = (lines: number, gap: number) => `for i in $(seq ${lines}); do echo line $i; sleep ${gap}; done`

/** One command for each kind. `copies` is how many copy steps it should get. */
const kinds: { name: string; command: string; copies: number }[] = [
  { name: 'tail', command: `(${slow(6, 0.1)}) | tail -2`, copies: 1 },
  { name: 'tail with errors joined', command: `(echo out; echo bad >&2; exit 3) 2>&1 | tail -5`, copies: 1 },
  { name: 'pipe with |&', command: `(echo out; echo bad >&2) |& sort`, copies: 1 },
  { name: 'errors left apart', command: `(echo out; echo bad >&2) | tail -5`, copies: 1 },
  { name: 'grep with no match', command: `(${slow(3, 0.1)}) | grep nothing`, copies: 1 },
  { name: 'grep, sed, sort and wc', command: `seq 1 5000 | grep 7 | sed 's/7/x/' | sort -r | wc -l`, copies: 1 },
  { name: 'awk with quotes', command: `seq 1 50 | awk '{s+=$1} END {print "sum | " s}'`, copies: 1 },
  { name: 'python reads the pipe', command: `seq 1 9 | python3 -c "import sys; print(sum(int(x) for x in sys.stdin))"`, copies: 1 },
  { name: 'read loop keeps its variable', command: `n=0; seq 1 5 | while read x; do n=$((n+x)); done; echo $n`, copies: 1 },
  { name: 'head stops an endless command', command: `seq 1 100000000 | head -3`, copies: 1 },
  { name: 'head stops a slow command on time', command: `(echo ready; sleep 0.5; echo two; sleep 4; echo three) | head -1`, copies: 1 },
  { name: 'head stops a command with effects', command: `(for i in 1 2 3 4 5; do echo $i; echo $i >> did; sleep 0.4; done) | head -1`, copies: 1 },
  { name: 'grep -q', command: `(echo no; echo yes; sleep 0.4; echo more; sleep 4; echo end) | grep -q yes && echo found`, copies: 1 },
  { name: 'grep -m1', command: `(echo yes; sleep 0.4; echo more; sleep 4; echo end) | grep -m1 yes`, copies: 1 },
  { name: 'sed quits early', command: `(${slow(8, 0.2)}) | sed 2q`, copies: 1 },
  { name: 'exit code with pipefail', command: `set -o pipefail; (echo a; exit 7) | tail -1; echo "code $?"`, copies: 1 },
  { name: 'exit code of a failed pipe', command: `set -o pipefail; (echo a; exit 7) | tail -1`, copies: 1 },
  { name: 'pipefail when head stops it', command: `set -o pipefail; (echo a; sleep 0.4; echo b; sleep 0.4; echo c) | head -1; echo "code $?"`, copies: 1 },
  { name: 'errexit', command: `set -e; (echo a; exit 7) | tail -1; false; echo never`, copies: 1 },
  { name: 'several pipes', command: `seq 3 | tail -1; seq 4 | tail -1 && seq 5 | sort | tail -1`, copies: 3 },
  { name: 'here-document with a pipe', command: `python3 - <<'EOF' | tail -1\nprint("a | b")\nprint("it's c")\nEOF\necho after`, copies: 1 },
  { name: 'here-document holding a pipe', command: `cat > made.txt <<EOF\nnpm test | tail -5\nEOF\nseq 2 | tail -1`, copies: 1 },
  { name: 'quotes holding a pipe', command: `echo 'a | tail' "b | tail"; seq 2 | tail -1`, copies: 1 },
  { name: 'if', command: `if seq 5 | grep -q 3; then seq 9 | tail -1; else echo no; fi`, copies: 2 },
  { name: 'loop over known words', command: `for d in one two; do echo $d; seq 3 | tail -1; done`, copies: 1 },
  { name: 'loop over unknown words', command: `for d in $(seq 3); do seq $d | tail -1; done`, copies: 0 },
  { name: 'while loop', command: `n=0; while [ $n -lt 2 ]; do seq 3 | tail -1; n=$((n+1)); done`, copies: 0 },
  { name: 'function', command: `f() { seq 3 | tail -1; }; f; f`, copies: 0 },
  { name: 'background', command: `(${slow(3, 0.1)}) | tail -1 & wait; echo waited`, copies: 1 },
  { name: 'binary output', command: `head -c 300000 /dev/zero | tr '\\0' '\\377' | cksum`, copies: 1 },
  { name: 'no newline at the end', command: `(printf 'a\\nb') | sort -r`, copies: 1 },
  { name: 'output of 40 MB', command: `seq 1 5000000 | cksum`, copies: 1 },
  { name: 'nothing printed', command: `sleep 0.2 | tail -3`, copies: 1 },
  { name: 'first command not found', command: `no-such-command-here 2>/dev/null | tail -3; echo "code $?"`, copies: 1 },
  { name: 'second command not found', command: `seq 3 | no-such-command-here 2>/dev/null; echo "code $?"`, copies: 1 },
  { name: 'pipe status', command: `false | tail -1; echo "\${PIPESTATUS[*]} \${pipestatus[*]}"`, copies: 0 },
  { name: 'traced', command: `set -x; seq 2 | tail -1`, copies: 0 },
  { name: 'time', command: `(time seq 2 | tail -1) 2>/dev/null`, copies: 0 },
  { name: 'case', command: `case a in a) seq 2 | tail -1;; esac`, copies: 0 },
  { name: 'lists processes', command: `(seq 3 | tail -1; ps -p $$ | wc -l)`, copies: 0 },
  { name: 'lists processes in quotes only', command: `seq 3 | grep -v 'ps | top'; echo jobs history`, copies: 1 },
  { name: 'already shows', command: `seq 3 | tee kept.txt`, copies: 0 },
  { name: 'instant', command: `echo "a b" | sed 's/a/c/'`, copies: 0 },
  { name: 'bad syntax', command: `seq 3 | tail -1 )`, copies: 0 },
]

const steps = (command: string) => command.split('PERL_BADLANG=0').length - 1
const failures: string[] = []
let checks = 0
const check = (isRight: boolean, text: string) => {
  checks += 1
  if (!isRight) failures.push(text)
}

const shells = ['/bin/zsh', '/bin/bash'].filter(existsSync)
const jobs: (() => Promise<void>)[] = []
for (const shell of shells) {
  for (const { name, command, copies } of kinds) {
    // bash 3.2, which macOS ships, has no |&.
    if (shell === '/bin/bash' && command.includes('|&')) continue
    // Copies that write at once, and copies whose start time never comes.
    for (const startsAt of [0, Date.now() + 3_600_000]) {
      jobs.push(async () => {
        const dir = join(root, `copies-${(made += 1)}`, 'one')
        const changed = withCopies(command, dir, startsAt)
        const label = `${shell} ${name}${startsAt === 0 ? '' : ' (short)'}`
        check(steps(changed ?? '') === copies, `${label}: ${steps(changed ?? '')} copy steps, expected ${copies}`)
        if (changed === undefined) return
        const [plain, copied] = await Promise.all([run(shell, command), run(shell, changed)])
        for (const key of ['out', 'err', 'code', 'signal', 'side'] as const) {
          check(plain[key] === copied[key], `${label}: ${key} was ${JSON.stringify(plain[key]).slice(0, 200)}, with the copy ${JSON.stringify(copied[key]).slice(0, 200)}`)
        }
        check(copied.ms < plain.ms + 700, `${label}: took ${plain.ms} ms, with the copy ${copied.ms} ms`)
        if (startsAt > 0) check(!existsSync(dir), `${label}: a short command left a copy behind`)
      })
    }
  }
}

/** The copies a command leaves, by name. */
const copiesIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : [])

jobs.push(async () => {
  const dir = join(root, 'shown', 'one')
  const running = run('/bin/sh', withCopies(`(${slow(30, 0.1)}) | tail -1`, dir, 0) ?? '')
  await new Promise(resolve => setTimeout(resolve, 2_000))
  const [name] = copiesIn(dir)
  const early = name === undefined ? '' : readFileSync(join(dir, name), 'utf8')
  check(early.startsWith('line 1\nline 2\n') && !early.includes('line 30'), `the copy holds ${JSON.stringify(early)} while the command runs`)
  check(name !== undefined && (statSync(join(dir, name)).mode & 0o777) === 0o600 && (statSync(dir).mode & 0o777) === 0o700, 'the copy can be read by others')
  await running
  check(name !== undefined && readFileSync(join(dir, name), 'utf8').endsWith('line 30\n'), 'the copy misses the end')
})
jobs.push(async () => {
  const dir = join(root, 'large', 'one')
  let largest = 0
  const watch = setInterval(() => {
    for (const name of copiesIn(dir)) largest = Math.max(largest, statSync(join(dir, name), { throwIfNoEntry: false })?.size ?? 0)
  }, 50)
  await run('/bin/sh', withCopies('seq 1 30000000 | tail -1', dir, 0) ?? '')
  clearInterval(watch)
  check(copiesIn(dir).length === 1 && largest > 0 && largest <= 1 << 20, `230 MB of output left ${copiesIn(dir).length} copies, the largest ${largest} bytes`)
  check(!copiesIn(dir)[0]?.endsWith('.0'), 'a cut copy is not marked as cut')
})
jobs.push(async () => {
  const ran = await run('/bin/sh', withCopies('seq 5 | tail -1', '/no/such/folder', 0) ?? '')
  check(ran.out === '5\n' && ran.err === '' && ran.code === 0, `a copy that cannot be written changed the result: ${JSON.stringify(ran)}`)
})
jobs.push(async () => {
  // A stop from Claude Code reaches the whole group, the copy step included.
  const changed = withCopies('sleep 30.71 | tail -1', join(root, 'stopped', 'one'), 0) ?? ''
  const child = spawn('/bin/sh', ['-c', changed], { detached: true })
  await new Promise(resolve => setTimeout(resolve, 500))
  process.kill(-(child.pid as number), 'SIGTERM')
  const isGone = await Promise.race([new Promise(resolve => child.on('close', () => resolve(true))), new Promise(resolve => setTimeout(() => resolve(false), 2_000))])
  check(isGone === true, 'a stopped command left its copy step running')
})

await Promise.all(Array.from({ length: 8 }, async () => {
  for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) await job()
}))
rmSync(root, { recursive: true, force: true })
for (const failure of failures) console.log(`FAIL ${failure}`)
console.log(`${kinds.length} kinds of command, ${shells.length} shells: ${checks - failures.length} of ${checks} checks passed`)
process.exit(failures.length === 0 ? 0 : 1)
