import { expect, test } from 'claude-code/testing'

import { pipesToCopy, withCopies } from '../hooks/shell'

/** The command with a mark where each copy step goes. */
const marked = (command: string) => {
  let out = command
  for (const place of pipesToCopy(command).sort((a, b) => b - a)) out = `${out.slice(0, place)}<copy>|${out.slice(place)}`
  return out
}

test('a copy goes behind the first command that does the work', () => {
  expect(marked('npm test 2>&1 | tail -5')).toBe('npm test 2>&1 |<copy>| tail -5')
  expect(marked('cd app && npm test | grep -v ok | tail -5; ls | wc -l')).toBe('cd app && npm test |<copy>| grep -v ok | tail -5; ls | wc -l')
  expect(marked('cat list | xargs curl | sort')).toBe('cat list | xargs curl |<copy>| sort')
  expect(marked('A=1 B="$x" nohup npm test |& head -3')).toBe('A=1 B="$x" nohup npm test |&<copy>| head -3')
})

test('a pipe inside quotes, a here-document or a comment is left alone', () => {
  for (const command of [`git commit -m 'a | tail'`, `echo "x | tail $(date | cut -c1)"`, `cat > f <<'EOF'\nnpm test | tail\nEOF`, `npm test # | tail`, `ssh host "npm test | tail"`]) {
    expect(marked(command)).toBe(command)
  }
  expect(marked(`python3 - <<'E' | tail -1\nprint("it's | here")\nE\necho done`)).toBe(`python3 - <<'E' |<copy>| tail -1\nprint("it's | here")\nE\necho done`)
})

test('a loop gets a copy only when its turns can be counted', () => {
  expect(marked('for d in api web; do make $d | tail -1; done')).toBe('for d in api web; do make $d |<copy>| tail -1; done')
  for (const command of ['for f in *.md; do wc $f | tail -1; done', 'for f in $(ls); do wc $f | tail -1; done', 'while true; do make | tail -1; done', 'run() { make | tail -1; }; run']) {
    expect(marked(command)).toBe(command)
  }
})

test('a command that is unclear, or could notice the copy, runs as written', () => {
  for (const command of [
    'make | tail -1; echo ${PIPESTATUS[0]}',
    'set -x; make | tail -1',
    'time make | tail -1',
    'case $x in a) make | tail -1;; esac',
    'make | tail -1; ps aux | wc -l',
    'make | tail -1 )',
    `make | tail -1; echo 'open`,
    'if make | tail -1; then echo yes',
    'npm test | tee run.log',
  ]) {
    expect(marked(command)).toBe(command)
  }
})

test('the copy step names its folder, its number and its start time', () => {
  const changed = withCopies('make | tail -1; make | tail -2', "/tmp/it's", 20_500) ?? ''
  expect(changed.includes(`'/tmp/it'\\''s' 1 21 | tail -1;`)).toBe(true)
  expect(changed.includes(`'/tmp/it'\\''s' 2 21 | tail -2`)).toBe(true)
  expect(withCopies('npm test', '/tmp/x', 0)).toBeUndefined()
})
