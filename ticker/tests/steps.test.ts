import { describe, expect, test } from 'claude-code/testing'

import { newTally, rulesLine } from '../hooks/lines'
import { doingNow, planOf, type Proc } from '../hooks/steps'

/** The steps that count, by label. */
const steps = (command: string) => planOf(command)?.steps.map(one => (one.place === undefined ? one.label : `${one.place} ${one.label}`))
const waits = (command: string) => planOf(command)?.waits.map(one => one.text)

const SHELL = "/bin/zsh -c source /snap.sh && eval '…'"
/** The line for a command whose shell runs these processes. */
const lineFor = (command: string, ...running: (string | [string, number])[]) => {
  const procs: Proc[] = [{ pid: '1', parent: '0', seconds: 60, command: SHELL }]
  running.forEach((one, n) => procs.push({ pid: `${n + 2}`, parent: '1', seconds: typeof one === 'string' ? 5 : one[1], command: typeof one === 'string' ? one : one[0] }))
  return rulesLine(newTally(command), command, doingNow(planOf(command), procs, '1'))
}

describe('the steps of a command', () => {
  test('counts the commands that take time and passes over the quick ones', () => {
    expect(steps('cd app && npm ci && npm run build 2>&1 | tail -3; git status --short; npm test')).toEqual(['1 npm ci', '2 npm run build', '3 npm test'])
    expect(steps("python3 - <<'E'\nnpm test && x\nE\nsh tests/watcher.test.sh")).toEqual(['1 Python code', '2 watcher.test.sh'])
    expect(steps('S=/tmp/x; $S/venv/bin/python -I $S/render3.py 1 && timeout 60 node a/capture.mjs --out x')).toEqual(['1 render3.py', '2 capture.mjs'])
  })

  test('gives no count when a step may be passed over', () => {
    expect(steps('npm ci || npm install; npm test')).toEqual(['npm ci', 'npm install', 'npm test'])
    expect(steps('npm ci; if [ -f a ]; then npm test; fi')).toEqual(['npm ci', 'npm test'])
  })

  test('says nothing about a command it cannot read', () => {
    for (const command of ['case $x in a) make;; esac', 'run() { make; }; run', `echo 'open`]) expect(planOf(command)).toBeUndefined()
  })
})

describe('what a command waits for', () => {
  test('names the text, the file or the program', () => {
    expect(waits('until grep -q "@@ EXIT" $Q/codex-run.err 2>/dev/null; do sleep 3; done')).toEqual(['Waiting for “@@ EXIT” in codex-run.err'])
    expect(waits('until [ -f "$F/probe4.done" ] || ! pgrep -f "sh probe4.sh" >/dev/null; do sleep 15; done')).toEqual(['Waiting for probe4.done to appear, or “sh probe4.sh” to end'])
    expect(waits('i=0; while ! grep -q "B1 COMPLETE\\|FAILED" "$RUN/driver.log" && [ $i -lt 60 ]; do sleep 5; i=$((i+1)); done')).toEqual(['Waiting for “B1 COMPLETE” or “FAILED” in driver.log'])
    expect(waits('for i in $(seq 1 14); do pgrep -f "run_all.py --mode solo" >/dev/null || break; sleep 30; done')).toEqual(['Waiting for “run_all.py --mode solo” to end'])
    expect(waits('for i in 1 2 3; do if grep -q "Deployed" /tmp/d.log; then break; fi; sleep 5; done')).toEqual(['Waiting for “Deployed” in d.log'])
    expect(waits("f=/tmp/s/tasks/b1x.output; until [ -s $f ]; do sleep 2; done")).toEqual(["Waiting for a background command's output"])
  })

  test('says only that it waits when the test is not plain', () => {
    expect(waits('until [ "$(ls out | wc -l)" -ge 9 ]; do sleep 30; done')).toEqual(['Waiting'])
    expect(lineFor('until [ "$(ls out | wc -l)" -ge 9 ]; do sleep 30; done', 'sleep 30')).toBe('Waiting, with a check every 30 s')
  })

  test('a loop that prints between sleeps is no wait', () => {
    expect(waits('for i in 1 2 3; do echo "step $i"; sleep 5; done')).toEqual([])
  })
})

describe('the step that runs now', () => {
  const chain = 'npm ci && npm run build | tail -3 && npm test'
  test('is found by its process', () => {
    expect(lineFor(chain, 'npm run build', 'tail -3')).toBe('Step 2 of 3: npm run build')
    expect(lineFor(chain, 'npm test')).toBe('Step 3 of 3: npm test')
    expect(lineFor('python3 slow.py 40 | tail -3', '/opt/Python.app/Contents/MacOS/Python slow.py 40', 'tail -3')).toBe('Running slow.py, nothing to show yet')
  })

  test('is found inside a copy of the shell', () => {
    const procs: Proc[] = [
      { pid: '1', parent: '0', seconds: 9, command: SHELL },
      { pid: '2', parent: '1', seconds: 9, command: SHELL },
      { pid: '3', parent: '2', seconds: 9, command: 'sh tests/watcher.test.sh' },
    ]
    expect(doingNow(planOf('npm ci; (cd app && sh tests/watcher.test.sh | tail -1)'), procs, '1')?.place).toBe(2)
  })

  test('gets no number when two steps look the same', () => {
    expect(lineFor('node cap.mjs; node cap.mjs', 'node cap.mjs')).toBe('Running cap.mjs, nothing to show yet')
    expect(lineFor('sh a.sh x; sh a.sh y', 'sh a.sh y')).toBe('Step 2 of 2: a.sh y')
  })

  test('a part that runs beside the steps with & is no step and no wait', () => {
    const command = '(sleep 41; screencapture -x a.png) & sh a.sh 1; sh a.sh 2; (sleep 24; echo DONE >> r.log) & until grep -q DONE r.log; do sleep 2; done'
    expect(steps(command)).toEqual(['screencapture', '1 a.sh', '2 a.sh'])
    expect(lineFor(command, 'sleep 41', 'sh a.sh 2')).toBe('Step 2 of 2: a.sh')
    expect(lineFor(command, 'sleep 24', 'sleep 2')).toBe('Waiting for “DONE” in r.log')
  })

  test('a sleep says how long is left', () => {
    expect(lineFor('sleep 180; tail -3 run.log', ['sleep 180', 100])).toBe('Waiting 3 min, 1 min 20 s left')
    expect(lineFor('npm test; sleep 5; npm run e2e', 'sleep 5')).toBe('Nothing to show yet')
  })

  test('a secret in its words is masked', () => {
    expect(lineFor('until grep -q "token=abcd1234efgh" a.log; do sleep 9; done', 'sleep 9')).toBe('Waiting for “token=[hidden]” in a.log')
  })
})
