// Reads a shell command well enough to find its pipes, and puts a copy step
// behind the first one that hides the command's output:
// `npm test | tail -5` becomes `npm test | <copy> | tail -5`.
//
// Anything this reader does not know (case, time, arrays of globs, a word it
// cannot place) makes it give up, and the command runs exactly as written.

/** Copy steps in one command at most, loops counted once for each turn. */
const MAX_COPIES = 20

/** Commands that end at once or print nothing worth reading. A copy after them would show nothing. */
const INSTANT = new Set(['echo', 'printf', 'pwd', 'ls', 'cat', 'date', 'which', 'yes', 'true', ':', 'env', 'type'])
/** Commands that pass each line straight on, so the output already shows. */
const PASSES_ON = new Set(['tee', 'cat'])

/** Text that lets a command notice one more pipe stage or a changed command. It runs as written. */
const NOTICES = /pipestatus|xtrace|\bset\s+[-+]\w*[xv]|\bset\s+-o\s+verbose|\bBASH_COMMAND\b/i

/**
 * Commands that stop this reader. The first group opens a form it does not
 * follow. The second lists processes or commands, or changes how the shell
 * reads the rest, so one more process could show in its output.
 */
const STOPS = new Set([
  ...['case', 'esac', 'select', 'coproc', 'function', 'time', 'repeat', 'foreach', 'end', 'always', 'noglob', 'nocorrect', '(('],
  ...['ps', 'pgrep', 'lsof', 'top', 'jobs', 'fc', 'history', 'trap', 'setopt', 'unsetopt', 'shopt', 'emulate', 'alias'],
])

type Stage = { name?: string }
type Pipeline = { stages: Stage[]; pipes: number[] }
type Frame = {
  kind: 'top' | '(' | '{' | 'if' | 'loop' | 'function'
  /** How often its commands run; undefined when the text does not say. */
  times: number | undefined
  pipeline: Pipeline
}

export class GiveUp extends Error {}
const giveUp = (): never => {
  throw new GiveUp()
}

/** The end of a single-quoted text that opens at `i`. */
function afterSingle(s: string, i: number): number {
  const end = s.indexOf("'", i + 1)
  return end === -1 ? giveUp() : end + 1
}

/** The end of a `$'…'` text whose quote opens at `i`. */
function afterAnsi(s: string, i: number): number {
  for (let j = i + 1; j < s.length; j += 1) {
    if (s[j] === '\\') j += 1
    else if (s[j] === "'") return j + 1
  }
  return giveUp()
}

function afterBacktick(s: string, i: number): number {
  for (let j = i + 1; j < s.length; j += 1) {
    if (s[j] === '\\') j += 1
    else if (s[j] === '`') return j + 1
  }
  return giveUp()
}

/** The end of `${…}`, whose brace opens at `i`. */
function afterBrace(s: string, i: number, isQuoted: boolean): number {
  for (let j = i + 1; j < s.length; ) {
    const c = s[j]
    if (c === '}') return j + 1
    if (c === '\\') j += 2
    else if (c === "'" && isQuoted) giveUp()
    else if (c === "'") j = afterSingle(s, j)
    else if (c === '"') j = afterDouble(s, j)
    else if (c === '`') j = afterBacktick(s, j)
    else if (c === '$') j = afterDollar(s, j, isQuoted)
    else j += 1
  }
  return giveUp()
}

/** The end of `$((…))` or `((…))`, whose first bracket opens at `i`. */
function afterSum(s: string, i: number): number {
  let depth = 0
  for (let j = i; j < s.length; ) {
    const c = s[j]
    if (c === "'" || c === '"' || c === '`' || c === '\\' || c === '#') giveUp()
    if (c === '$') {
      j = afterDollar(s, j, true)
      continue
    }
    if (c === '(') depth += 1
    if (c === ')') {
      depth -= 1
      if (depth === 0) return s[j - 1] === ')' ? j + 1 : giveUp()
    }
    j += 1
  }
  return giveUp()
}

/** The end of whatever the `$` at `i` starts. */
function afterDollar(s: string, i: number, isQuoted: boolean): number {
  const c = s[i + 1]
  if (c === '(') return s[i + 2] === '(' ? afterSum(s, i + 1) : read(s, i + 2, true).end
  if (c === '{') return afterBrace(s, i + 1, isQuoted)
  if (c === "'" && !isQuoted) return afterAnsi(s, i + 1)
  if (c === '[') return giveUp()
  // `$#`, `$$`, `$?`, `$!`: the second character is part of the name.
  return c !== undefined && /[#$?!*@-]/.test(c) ? i + 2 : i + 1
}

/** The end of a double-quoted text that opens at `i`. */
function afterDouble(s: string, i: number): number {
  for (let j = i + 1; j < s.length; ) {
    const c = s[j]
    if (c === '"') return j + 1
    if (c === '\\') j += 2
    else if (c === '`') j = afterBacktick(s, j)
    else if (c === '$') j = afterDollar(s, j, true)
    else j += 1
  }
  return giveUp()
}

const ENDS_WORD = /[\s;&|<>()]/

/** Reads the word that starts at `i`. `isPlain` means its text is exactly what the shell sees. */
export function readWord(s: string, i: number): { end: number; text: string; isPlain: boolean } {
  let j = i
  let isPlain = true
  while (j < s.length) {
    const c = s[j] as string
    if ((c === '<' || c === '>') && s[j + 1] === '(') {
      isPlain = false
      j = read(s, j + 2, true).end
      continue
    }
    // `list=(a b)`: skip to the bracket's end. Any other bracket inside a word is a glob or a function.
    if (c === '(' && /^[A-Za-z_]\w*\+?=$/.test(s.slice(i, j))) {
      isPlain = false
      j = afterList(s, j)
      continue
    }
    if (ENDS_WORD.test(c)) break
    if (c === "'") {
      isPlain = false
      j = afterSingle(s, j)
    } else if (c === '"') {
      isPlain = false
      j = afterDouble(s, j)
    } else if (c === '`') {
      isPlain = false
      j = afterBacktick(s, j)
    } else if (c === '$') {
      isPlain = false
      j = afterDollar(s, j, false)
    } else if (c === '\\') {
      isPlain = false
      j += 2
    } else j += 1
  }
  if (j > s.length) giveUp()
  return { end: j, text: s.slice(i, j), isPlain }
}

/** The end of an array's list, whose bracket opens at `i`. */
function afterList(s: string, i: number): number {
  let j = i + 1
  while (j < s.length) {
    const c = s[j] as string
    if (c === ')') return j + 1
    if (/\s/.test(c)) j += 1
    else if (/[;&|<>(#]/.test(c)) giveUp()
    else j = readWord(s, j).end
  }
  return giveUp()
}

/** The end of `[[ … ]]`, from just after its opening. */
function afterTest(s: string, i: number): number {
  let j = i
  while (j < s.length) {
    const c = s[j] as string
    if (/[\s&|<>()]/.test(c)) j += 1
    else if (c === ';' || c === '#') giveUp()
    else {
      const word = readWord(s, j)
      j = word.end
      if (word.text === ']]') return j
    }
  }
  return giveUp()
}

/** The commands a pipe stage passes over to reach the one that does the work. */
const WRAPPERS = new Set(['command', 'nohup', 'nice', 'caffeinate', 'exec', 'builtin'])

/**
 * Reads commands from `i` to the end of the text, or to the bracket that
 * closes a `$(…)`. Answers where it stopped and where copy steps go.
 */
function read(s: string, from: number, isNested: boolean): { end: number; at: number[] } {
  const at: number[] = []
  let copies = 0
  const fresh = (): Pipeline => ({ stages: [{}], pipes: [] })
  const frames: Frame[] = [{ kind: 'top', times: 1, pipeline: fresh() }]
  const heredocs: { mark: string; isIndented: boolean }[] = []
  /** The next word is a command's name, or a word such as `if`. */
  let isStart = true
  /** A `)`, `}`, `fi` or `done` has just closed; only a redirect, a pipe or a separator may follow. */
  let isClosed = false
  let i = from

  const top = () => frames[frames.length - 1] as Frame
  const stage = () => top().pipeline.stages[top().pipeline.stages.length - 1] as Stage

  const endPipeline = () => {
    const { pipeline, times } = top()
    top().pipeline = fresh()
    isStart = true
    isClosed = false
    if (isNested || pipeline.pipes.length === 0 || times === undefined) return
    // The first stage that does real work, when a later one holds its output back.
    const first = pipeline.stages.findIndex(one => !INSTANT.has(one.name ?? ''))
    const pipe = pipeline.pipes[first]
    if (first === -1 || pipe === undefined) return
    if (pipeline.stages.slice(first + 1).every(one => PASSES_ON.has(one.name ?? ''))) return
    if (copies + times > MAX_COPIES) return
    copies += times
    at.push(pipe)
  }
  const push = (kind: Frame['kind'], times: number | undefined) => {
    frames.push({ kind, times, pipeline: fresh() })
    isStart = true
    isClosed = false
  }
  const pop = (kind: Frame['kind']) => {
    if (top().kind !== kind && !(kind === '{' && top().kind === 'function')) giveUp()
    endPipeline()
    frames.pop()
    isStart = false
    isClosed = true
    stage().name ??= ''
  }

  while (i < s.length) {
    const c = s[i] as string
    if (c === '\\' && s[i + 1] === '\n') {
      i += 2
      continue
    }
    if (c === ' ' || c === '\t') {
      i += 1
      continue
    }
    if (c === '\r') giveUp()
    if (c === '#') {
      const end = s.indexOf('\n', i)
      i = end === -1 ? s.length : end
      continue
    }
    if (c === '\n') {
      i += 1
      for (const doc of heredocs.splice(0)) {
        for (;;) {
          if (i >= s.length) giveUp()
          const end = s.indexOf('\n', i)
          const line = s.slice(i, end === -1 ? s.length : end)
          i = end === -1 ? s.length : end + 1
          if ((doc.isIndented ? line.replace(/^\t+/, '') : line) === doc.mark) break
        }
      }
      // A newline after a pipe or a separator changes nothing.
      if (!isStart || isClosed) endPipeline()
      continue
    }
    if (c === ';') {
      if (s[i + 1] === ';' || s[i + 1] === '&') giveUp()
      endPipeline()
      i += 1
      continue
    }
    if (c === '&' && s[i + 1] === '&') {
      endPipeline()
      i += 2
      continue
    }
    if (c === '|' && s[i + 1] === '|') {
      endPipeline()
      i += 2
      continue
    }
    if (c === '|') {
      if (isStart) giveUp()
      i += s[i + 1] === '&' ? 2 : 1
      top().pipeline.pipes.push(i)
      top().pipeline.stages.push({})
      isStart = true
      isClosed = false
      continue
    }
    // Redirects: `>f`, `2>&1`, `&>f`, `<<EOF`, `<<<word`.
    const redirect = /^(?:\d*(?:<<<|<<-|<<|<&|<>|>>\||>>|>&|>\||[<>])|&>>|&>)(?!\()/.exec(s.slice(i, i + 12))
    if (redirect) {
      const op = redirect[0].replace(/^\d+/, '')
      i += redirect[0].length
      while (s[i] === ' ' || s[i] === '\t') i += 1
      const target = readWord(s, i)
      if (target.end === i) giveUp()
      i = target.end
      if (op === '<<' || op === '<<-') {
        if (/[$`\\]/.test(target.text)) giveUp()
        heredocs.push({ mark: target.text.replace(/['"]/g, ''), isIndented: op === '<<-' })
      }
      continue
    }
    if (c === '&') {
      endPipeline()
      i += 1
      continue
    }
    if (c === '(') {
      if (!isStart || stage().name !== undefined || s[i + 1] === '(') giveUp()
      push('(', top().times)
      i += 1
      continue
    }
    if (c === ')') {
      if (frames.length === 1 && isNested) {
        if (heredocs.length > 0) giveUp()
        endPipeline()
        return { end: i + 1, at }
      }
      pop('(')
      i += 1
      continue
    }

    const word = readWord(s, i)
    if (word.end === i) giveUp()
    const after = word.end
    const { text, isPlain } = word
    if (isClosed) giveUp()
    if (isStart && isPlain && stage().name === undefined) {
      if (STOPS.has(text.split('/').pop() ?? '')) giveUp()
      // `run() { … }`: how often it runs is unknown, so it gets no copy step.
      const brackets = /^[ \t]*\(\s*\)\s*\{(?=\s)/.exec(s.slice(after, after + 40))
      if (brackets && /^[A-Za-z_][\w-]*$/.test(text)) {
        push('function', undefined)
        i = after + brackets[0].length
        continue
      }
      if (text === '{') push('{', top().times)
      else if (text === '}') pop('{')
      else if (text === 'if') push('if', top().times)
      else if (text === 'fi') pop('if')
      else if (text === 'while' || text === 'until') push('loop', undefined)
      else if (text === 'done') pop('loop')
      else if (text === 'then' || text === 'elif' || text === 'else') {
        if (top().kind !== 'if') giveUp()
      } else if (text === 'do') {
        if (top().kind !== 'loop') giveUp()
      } else if (text === '[[') {
        stage().name = text
        isStart = false
        i = afterTest(s, after)
        continue
      } else if (text === 'for') {
        const head = readFor(s, after)
        const outer = top().times
        push('loop', outer === undefined || head.times === undefined ? undefined : outer * head.times)
        i = head.end
        continue
      } else if (text !== '!' && !/^[A-Za-z_]\w*\+?=/.test(text) && !WRAPPERS.has(text)) {
        stage().name = text.split('/').pop()
        isStart = false
      }
      i = after
      continue
    }
    if (isStart) {
      // An assignment before the command's name, such as `A="$b" npm test`.
      if (!/^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/.test(text) && !/^-/.test(text)) {
        stage().name ??= text
        isStart = false
      }
    } else if (isPlain && (text === '}' || text === '{')) giveUp()
    i = after
  }
  if (isNested || frames.length > 1 || heredocs.length > 0) giveUp()
  endPipeline()
  return { end: i, at }
}

/** Reads `NAME in a b c` up to the `do`, and counts the turns when each word is plain. */
function readFor(s: string, from: number): { end: number; times: number | undefined } {
  const head = /^[ \t]+[A-Za-z_]\w*[ \t]+in(?=[ \t])/.exec(s.slice(from, from + 200))
  if (!head) return giveUp()
  let i = from + head[0].length
  let times: number | undefined = 0
  while (i < s.length) {
    const c = s[i] as string
    if (c === ' ' || c === '\t') i += 1
    else if (c === '\\' && s[i + 1] === '\n') i += 2
    else if (c === ';' || c === '\n') return { end: i + 1, times }
    else if (ENDS_WORD.test(c) || c === '#') giveUp()
    else {
      const word = readWord(s, i)
      i = word.end
      // A quoted word is one turn. A variable, a glob or a brace list can be many.
      const isOne = word.isPlain ? !/[*?[\]{}~]/.test(word.text) : /^'[^']*'$|^"[^"$`\\]*"$/.test(word.text)
      times = isOne && times !== undefined ? times + 1 : undefined
    }
  }
  return giveUp()
}

/** Where copy steps go in a command, or none when any part of it is unclear. */
export function pipesToCopy(command: string): number[] {
  if (!command.includes('|') || NOTICES.test(command)) return []
  try {
    return read(command, 0, false).at
  } catch (error) {
    if (error instanceof GiveUp || error instanceof RangeError) return []
    throw error
  }
}

/**
 * The copy step, in Perl because it does four things `tee` cannot. It writes
 * nothing for a command that ends before the start time. It keeps the copy
 * under 1 MB. It stays silent when the copy cannot be written. It ends as soon
 * as the next command stops reading, so `| head -1` still stops the first
 * command on time.
 *
 * The folder is made once. After ticker deletes it, later writes fail in silence.
 *
 * Arguments: the folder, this copy's number, and the start time in seconds.
 * A copy is named `<number>.<process id>.<cut>`; a cut above 0 means that
 * earlier output was dropped.
 */
const COPY = [
  '($d,$n,$t)=@ARGV;$SIG{PIPE}="IGNORE";umask 077;$g=0;',
  // Appends what has gathered, at most once a second.
  'sub w{$t=time+1;return if$b eq"";if(!$e){($q=$d)=~s|/[^/]*$||;mkdir$q;mkdir$d}$e=1;$p="$d/$n.$$.";',
  'if($s+length$b>1048576){unlink$p.$g;$g++;$s=0}',
  'if(open F,">>",$p.$g){$s+=length$b;syswrite F,$b;close F}$b=""}',
  'while(1){$r="";vec($r,0,1)=vec($r,1,1)=1;$z=$t-time;$z=0if$z<0;',
  'select$r,undef,undef,$b eq""?undef:$z;w()if time>=$t;',
  // The next command has stopped reading.
  'last if vec$r,1,1;next if!vec$r,0,1;',
  '$l=sysread STDIN,$i,65536;next if!defined$l&&$!==4;last if!$l;',
  'for($o=0;$o<$l;){$x=syswrite STDOUT,$i,$l-$o,$o;if(defined$x){$o+=$x}elsif($!!=4){exit}}',
  '$b.=$i;if(length$b>1048576){$b=substr$b,-65536;$s=1048576}}',
  'w()if$e||time>=$t',
].join('')

const quote = (text: string) => `'${text.replace(/'/g, "'\\''")}'`

/** The command with its copy steps in, or undefined when it should run as written. */
export function withCopies(command: string, dir: string, startsAtMs: number, perl = '/usr/bin/perl'): string | undefined {
  const places = pipesToCopy(command)
  if (places.length === 0) return undefined
  const starts = Math.ceil(startsAtMs / 1000)
  let out = ''
  let from = 0
  places
    .sort((a, b) => a - b)
    .forEach((place, n) => {
      out += `${command.slice(from, place)} PERL_BADLANG=0 PERL5OPT= ${perl} -e ${quote(COPY)} ${quote(dir)} ${n + 1} ${starts} |`
      from = place
    })
  return out + command.slice(from)
}
