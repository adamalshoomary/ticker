import { describe, expect, test } from 'claude-code/testing'

import { feed, heldBack, mask, newTally, rulesLine, skipTo } from '../hooks/lines'
import { goOutput, makeError, makeOutput, npmOutput, unittestEnd, unittestOutput } from './fixtures'

const read = (text: string) => {
  const t = newTally()
  feed(t, text, text.length)
  return t
}

describe('the rules line', () => {
  test('counts unittest results across the whole output and leads with the failure', () => {
    const t = read(unittestOutput(22))
    expect(rulesLine(t, 'python3 -m unittest -v')).toBe('22 tests done, 1 failed (test_08_rotate_image)')
  })

  test('reads the closing summary of a unittest run', () => {
    const t = read(unittestOutput(36) + unittestEnd)
    expect(rulesLine(t, 'python3 -m unittest -v')).toBe('Tests ended: 2 of 36 failed (test_08_rotate_image and 1 more)')
  })

  test('gives the same counts when the output arrives cut mid-line', () => {
    const text = unittestOutput(30)
    const t = newTally()
    for (let at = 0; at < text.length; at += 37) feed(t, text.slice(at, at + 37), Math.min(text.length, at + 37))
    expect({ ...t, bytes: 0 }).toEqual({ ...read(text), bytes: 0 })
  })

  test('counts compiled files and names the current one', () => {
    expect(rulesLine(read(makeOutput(19)), 'make 2>&1')).toBe('19 files built so far, now mod18.c')
  })

  test('names a compiler error from its own line', () => {
    expect(rulesLine(read(makeError), 'make 2>&1')).toBe("Build error in mod08.c: invalid digit '8' in octal constant")
  })

  test('counts top-level Go tests and the one running now', () => {
    expect(rulesLine(read(goOutput), 'go test -v ./...')).toBe('9 tests done, 1 failed (TestRefunds)')
  })

  test('counts each npm package once, though npm fetches it twice', () => {
    const t = read(npmOutput(['typescript', 'eslint', '@babel/core', 'jest']))
    expect(rulesLine(t, 'npm install --loglevel http')).toBe('4 packages downloaded so far, now jest')
  })

  test('says when a pipe holds the output back', () => {
    const command = 'go test -v -count=1 ./... 2>&1 | tail -25'
    expect(heldBack(command)).toBe('The command pipes into tail, so its output is held back until it ends.')
    expect(rulesLine(newTally(), command)).toBe('The output goes through tail and shows at the end')
    expect(rulesLine(newTally(), 'grep -vE "toolu_(JuvJ|GDQo)" dev.log | tail -12')).toBe('The output goes through tail and shows at the end')
    expect(heldBack('make 2>&1')).toBeUndefined()
    expect(heldBack('make > build.log')).toBe('The command writes its output to build.log, so little shows here.')
  })

  test('reads a progress bar redrawn with carriage returns', () => {
    const t = newTally()
    const text = 'Epoch 1/3\n 45%|████▌     | 450/1000 [00:10<00:12, 45.0it/s]\r 46%|████▌     | 460/1000 [00:10<00:12, 45.0it/s]'
    feed(t, text, text.length)
    expect(rulesLine(t, 'python3 train.py')).toBe('46% done, 460 of 1000')
  })

  test('drops every count once output was skipped', () => {
    const t = newTally()
    skipTo(t, 5_000_000)
    feed(t, unittestOutput(30), 5_100_000)
    expect(rulesLine(t, 'python3 -m unittest -v')).toBe('Failed so far: test_08_rotate_image')
  })

  test("takes the counts from the runner's own summary when only part of the output got through", () => {
    const t = newTally()
    t.isPartial = true
    const text = unittestOutput(36) + unittestEnd
    feed(t, text, text.length)
    expect(rulesLine(t, 'python3 -m unittest -v | tail -60')).toBe('Tests ended: 2 of 36 failed (test_08_rotate_image and 1 more)')
  })

  test('passes over a line of data to the last line a person can read', () => {
    expect(rulesLine(read('Fetching the map\n{"elements":[{"id":1}]}\n'), 'sh map.sh')).toBe('Last printed: Fetching the map')
    expect(rulesLine(read('[{"id":1}]\n'), 'curl x | python3 load.py | sort')).toBe('1 line printed so far')
  })

  test('shows the last line when no rule knows the tool', () => {
    expect(rulesLine(read('Fetching shard alpha\nFetching shard beta\n'), './sync.sh')).toBe('Last printed: Fetching shard beta')
    expect(rulesLine(newTally(), 'python3 train.py --epochs 3')).toBe('Nothing to show yet')
  })
})

describe('what the output proves', () => {
  const line = (text: string, command = './run.sh') => {
    const t = newTally(command)
    feed(t, text, text.length)
    return rulesLine(t, command)
  }

  test('a line that only holds the word error is no error', () => {
    expect(line('Session f51e588e: 3 turns, 0 with errors\n')).toBe('Last printed: Session f51e588e: 3 turns, 0 with errors')
    expect(line('HARNESS: 40 Canvas requests failed, 928 passed\n')).toBe('Last printed: HARNESS: 40 Canvas requests failed, 928 passed')
    expect(line('> eslint src || npm run --silent hook-errors\n').startsWith('Last printed:')).toBe(true)
  })

  test("a program's own error shows until 25 lines have followed it", () => {
    const error = 'Traceback (most recent call last):\n  File "a.py", line 2, in <module>\nRuntimeError: no target\n'
    expect(line(error)).toBe('Printed an error: RuntimeError: no target')
    expect(line('zsh: command not found: foo\n')).toBe('Printed an error: zsh: command not found: foo')
    expect(line(`${error}${'Copied one more file\n'.repeat(25)}`)).toBe('Last printed: Copied one more file')
  })

  test('counts the dots of a quiet test run, the growing line included', () => {
    const run = 'python3 -m unittest discover -s tests 2>&1 | tail -5'
    expect(line('.'.repeat(50) + 'F...', run)).toBe('54 tests done, 1 failed')
    expect(line('....\nretrying a read\n...', run)).toBe('7+ tests done')
    expect(line('...', './run.sh')).toBe('Nothing to show yet')
    expect(line('.....\n-----\nRan 5 tests in 2.0s\n\nOK (skipped=1)\n', run)).toBe('Tests ended: 4 tests passed')
    expect(line('.F...\n-----\nRan 5 tests in 2.0s\n\n', run)).toBe('Tests ended: 5 tests run')
  })

  test("counts a script's own PASS and FAIL lines, which are no Go packages", () => {
    expect(line('PASS in 28s, handed to the worker\nFAIL in 40s, handed to the worker\nPASS in 25s\n')).toBe('2 PASS, 1 FAIL so far')
    expect(line('ok  \texample.com/app\t1.2s\nFAIL\texample.com/api\t0.4s\n')).toBe('2 Go packages tested, 1 failed (example.com/api)')
    expect(line('PASS\nfetch    FAIL   0.49s\nPASS\n')).toBe('Last printed: PASS')
    const turn = newTally()
    turn.isOneTurn = true
    feed(turn, 'PASS in 28s\n', 12)
    expect(rulesLine(turn, './run.sh')).toBe('Last printed: PASS in 28s')
  })

  test("pytest's own total stands in the count, with -v too, and not when some tests are left out", () => {
    const one = 'tests/test_a.py::test_x PASSED  [ 33%]\n'
    expect(line(`collected 3 items\n\n${one}`)).toBe('1 of 3 tests done, none failed')
    expect(line(`collecting ... collected 3 items\n\n${one}`)).toBe('1 of 3 tests done, none failed')
    expect(line(`collected 9 items / 6 deselected / 3 selected\n\n${one}`)).toBe('1 test done, none failed')
  })

  test('a share or a score is no progress, and a printed count stays as printed', () => {
    expect(line('Agreement: 57 of 63 facts (90.5%).\n')).toBe('Last printed: Agreement: 57 of 63 facts (90.5%).')
    expect(line('SEEDCHECK TOTAL  21 of 21 checks passed\n')).toBe('Last printed: SEEDCHECK TOTAL 21 of 21 checks passed')
    expect(line('[3/8] AC-ATK-18: pass\n')).toBe('Last printed: [3/8] AC-ATK-18: pass')
    expect(line('Downloading model.bin 45%\n')).toBe('45% done')
  })

  test("leaves out a line's clock and the folders of its paths", () => {
    expect(line('2026-12-22 14:13:06 done /Users/sam/site/research/run-1/index.md\n')).toBe('Last printed: done …/index.md')
    expect(line('Copying the notes\n-rw-r--r--@ 1 sam staff 224 Oct 2 a.txt\n20   3.0   240   12.0\n')).toBe('Last printed: Copying the notes')
  })
})

describe('masking', () => {
  test('hides keys, tokens and passwords before anything reads a line', () => {
    expect(mask('export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe('export ANTHROPIC_API_KEY=[hidden]')
    expect(mask('Authorization: Bearer abc.def-123456789')).toBe('Authorization: Bearer [hidden]')
    expect(mask('cloning with ghp_abcdefghijklmnopqrstuvwxyz0123')).toBe('cloning with [hidden]')
    expect(mask('remote: https://adam:hunter22@example.com/repo.git')).toBe('remote: https://[hidden]@example.com/repo.git')
    expect(mask('"password": "correct-horse"')).toBe('"password": "[hidden]"')
  })

  test('keeps ordinary lines whole', () => {
    const line = 'tests/test_api.py::test_this_is_a_really_long_descriptive_test_name PASSED [ 45%]'
    expect(mask(line)).toBe(line)
    expect(mask('npm http fetch GET 200 https://registry.npmjs.org/escalade 24ms')).toBe('npm http fetch GET 200 https://registry.npmjs.org/escalade 24ms')
  })

  test('masks a secret in the line that shows', () => {
    expect(rulesLine(read('Using token=abcd1234efgh\n'), './deploy.sh')).toBe('Last printed: Using token=[hidden]')
  })
})
