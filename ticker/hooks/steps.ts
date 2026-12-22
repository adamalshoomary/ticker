// Reads a command for what it does: its steps, what each is called, and what
// it waits for. With the list of the command's running processes, it names the
// step that runs now. It never guesses: when a part is unclear it says less.

import { mask } from './lines'
import { readWord } from './shell'

/** A command the shell runs, as the words of its first pipe stage that does work. */
export type Step = {
  words: string[]
  /** Its label, such as `check_test.py org`. */
  label: string
  /** Text a running process of this step has in its own command line. */
  key: string
  /** It runs in the background with `&`, beside the steps that follow. */
  isBehind?: boolean
  /** Its place among the steps that take time, from 1; undefined when it has none. */
  place?: number
}
/** A loop that sleeps until something happens. */
export type Wait = { text: string; seconds?: string }
export type Plan = {
  steps: Step[]
  count: number
  waits: Wait[]
  /** Sleeps between the turns of a loop that does other work. */
  pauses: string[]
  /** Sleeps in a part that runs in the background with `&`. */
  behind: string[]
  /** Some step stands in a loop, so its earlier turns may have gone unread. */
  hasLoop: boolean
}
/** One running process of the command. */
export type Proc = { pid: string; parent: string; seconds: number; command: string }
/** What runs now. `text` is a whole line for a wait. */
export type Doing = {
  /** Changes when the command moves to another step; undefined for a pause inside one. */
  key?: string
  label?: string
  place?: number
  count?: number
  wait?: string
  /** What the program printed tells more than this wait. */
  isWeak?: boolean
}

type Token = { op: string } | { word: string }
type Node =
  | { kind: 'command'; stages: string[][]; isNegated: boolean; joint: string; isBehind: boolean }
  | { kind: 'loop'; how: 'until' | 'while' | 'for'; head: Node[]; body: Node[]; joint: string; isBehind: boolean }
  | { kind: 'if'; head: Node[]; body: Node[]; joint: string; isBehind: boolean }
  | { kind: 'group'; body: Node[]; joint: string; isBehind: boolean }

/** Commands that end at once, so they are no step of their own. */
const QUICK = new Set(
  'cd echo printf export set unset true false : test [ [[ mkdir touch chmod ls cat head tail wc cut tr sort uniq column date pwd which type source . read wait kill pkill pgrep ps disown break continue exit return shift local declare let basename dirname stat file jq grep egrep rg sed awk cp mv rm ln diff cmp open nl tee xargs git-status less more id whoami uname sleep eval env trap uptime hostname sw_vers defaults'.split(' '),
)
const WRAPPERS = new Set(['command', 'nohup', 'nice', 'caffeinate', 'exec', 'builtin', 'time', 'timeout', 'gtimeout', 'env', 'sudo', 'arch', 'stdbuf', 'unbuffer'])
const INTERPRETERS = /^(?:python[\d.]*|node|bun|deno|ruby|perl|bash|sh|zsh|tsx|ts-node|osascript|php|Rscript|swift)$/i
/** Tools whose first words say what they do. */
const TOOLS = new Set('git gh npm pnpm yarn bun docker sf sfdx cargo go brew pip pip3 claude supabase vercel wrangler kubectl terraform swift uv gradle dotnet forge firebase aws gcloud az fly heroku mvn bundle rails composer apt apt-get xcrun'.split(' '))

function tokens(s: string): Token[] {
  const out: Token[] = []
  const docs: { mark: string; isIndented: boolean }[] = []
  let i = 0
  while (i < s.length) {
    const c = s[i] as string
    if (c === '\\' && s[i + 1] === '\n') i += 2
    else if (c === ' ' || c === '\t' || c === '\r') i += 1
    else if (c === '#') i = s.indexOf('\n', i) === -1 ? s.length : s.indexOf('\n', i)
    else if (c === '\n') {
      i += 1
      for (const doc of docs.splice(0)) {
        while (i < s.length) {
          const end = s.indexOf('\n', i) === -1 ? s.length : s.indexOf('\n', i)
          const line = s.slice(i, end)
          i = end + 1
          if ((doc.isIndented ? line.replace(/^\t+/, '') : line) === doc.mark) break
        }
      }
      out.push({ op: ';' })
    } else {
      const redirect = /^(?:\d*(?:<<<|<<-|<<|<&|<>|>>\||>>|>&|>\||[<>])|&>>|&>)(?!\()/.exec(s.slice(i, i + 12))
      if (redirect) {
        const op = redirect[0].replace(/^\d+/, '')
        i += redirect[0].length
        while (s[i] === ' ' || s[i] === '\t') i += 1
        const target = readWord(s, i)
        if (target.end === i) throw new Error('redirect')
        i = target.end
        if (op === '<<' || op === '<<-') docs.push({ mark: target.text.replace(/['"\\]/g, ''), isIndented: op === '<<-' })
        continue
      }
      const op = /^(?:&&|\|\||\|&|;;|\(\(|[;&|()])/.exec(s.slice(i, i + 2))?.[0]
      if (op !== undefined) {
        if (op === ';;' || op === '((') throw new Error('unclear')
        out.push({ op: op === '|&' ? '|' : op })
        i += op.length
        continue
      }
      const word = readWord(s, i)
      if (word.end === i) throw new Error('unclear')
      out.push({ word: word.text })
      i = word.end
    }
  }
  return out
}

/** Reads tokens into commands, loops and groups. Throws on a form it does not know. */
function parse(list: Token[]): Node[] {
  let i = 0
  const word = () => {
    const t = list[i]
    return t && 'word' in t ? t.word : undefined
  }
  const op = () => {
    const t = list[i]
    return t && 'op' in t ? t.op : undefined
  }
  const until = (...ends: string[]): Node[] => {
    const nodes: Node[] = []
    let joint = ';'
    for (;;) {
      while (op() === ';' || op() === '&') i += 1
      if (i >= list.length) {
        if (ends.length > 0) throw new Error('open')
        return nodes
      }
      const end = word() ?? op() ?? ''
      if (ends.includes(end)) {
        i += 1
        return nodes
      }
      const node = one(joint)
      nodes.push(node)
      const after = op()
      if (after === '&') node.isBehind = true
      if (after === '&&' || after === '||') {
        joint = after
        i += 1
        while (op() === ';') i += 1
      } else joint = ';'
    }
  }
  const tail = () => {
    // `… | tail` after a loop or a group: the filter adds nothing.
    while (op() === '|') {
      i += 1
      while (op() === ';') i += 1
      one('|')
    }
  }
  const one = (joint: string): Node => {
    if (op() === '(') {
      i += 1
      const body = until(')')
      tail()
      return { kind: 'group', body, joint, isBehind: false }
    }
    const first = word()
    if (first === undefined) throw new Error('unclear')
    if (first === '{') {
      i += 1
      const body = until('}')
      tail()
      return { kind: 'group', body, joint, isBehind: false }
    }
    if (first === 'until' || first === 'while') {
      i += 1
      const head = until('do')
      const body = until('done')
      tail()
      return { kind: 'loop', how: first, head, body, joint, isBehind: false }
    }
    if (first === 'for') {
      while (i < list.length && word() !== 'do') i += 1
      i += 1
      const body = until('done')
      tail()
      return { kind: 'loop', how: 'for', head: [], body, joint, isBehind: false }
    }
    if (first === 'if') {
      i += 1
      const head = until('then')
      const body: Node[] = []
      let depth = 0
      // `else` and `elif` parts are read as more of the body: no count covers them.
      for (;;) {
        const start = i
        try {
          body.push(...until('fi'))
          break
        } catch {
          i = start
          if ((depth += 1) > 1) throw new Error('if')
          body.push(...until('else', 'elif'))
        }
      }
      tail()
      return { kind: 'if', head, body, joint, isBehind: false }
    }
    if (/^(?:case|select|function|coproc|repeat|foreach)$/.test(first)) throw new Error('unclear')
    const stages: string[][] = [[]]
    let isNegated = false
    if (first === '!') {
      isNegated = true
      i += 1
    }
    const start = word()
    if (start === '[[') {
      while (i < list.length && word() !== ']]') {
        stages[0]?.push(word() ?? op() ?? '')
        i += 1
      }
      i += 1
      return { kind: 'command', stages, isNegated, joint, isBehind: false }
    }
    for (;;) {
      const w = word()
      if (w !== undefined) {
        stages[stages.length - 1]?.push(w)
        i += 1
      } else if (op() === '|') {
        i += 1
        while (op() === ';') i += 1
        // A loop at a pipe's end, such as `| while read x; do …`, reads what came before it.
        if (op() === '(' || /^(?:while|until|for|if|\{)$/.test(word() ?? '')) {
          one('|')
          break
        }
        stages.push([])
      } else if (op() === '(') throw new Error('function')
      else break
    }
    return { kind: 'command', stages, isNegated, joint, isBehind: false }
  }
  return until()
}

/** A word as the shell would pass it, as far as the command's own text says. `$x` stays where its value is unknown. */
function valueOf(raw: string, vars: Map<string, string>): string {
  let out = ''
  for (const part of raw.match(/'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^'"\\]+/gs) ?? []) {
    if (part.startsWith("'")) out += part.slice(1, -1)
    else {
      const text = part.startsWith('"') ? part.slice(1, -1).replace(/\\(["$`\\])/g, '$1') : part.startsWith('\\') ? part.slice(1) : part
      out += text.replace(/\$(?:(\w+)|\{(\w+)\})/g, (all, a, b) => vars.get(a ?? b) ?? all)
    }
  }
  return out
}

const isUnknown = (text: string) => /[$`*?]/.test(text)
const fileName = (path: string) => path.replace(/\/+$/, '').split('/').pop() ?? path

/** Drops `A=1`, `nohup`, `timeout 60` and the like, to reach the program itself. */
function unwrap(words: string[]): string[] {
  let at = 0
  while (at < words.length) {
    const w = words[at] as string
    if (/^[A-Za-z_]\w*\+?=/.test(w)) at += 1
    else if (WRAPPERS.has(fileName(w))) {
      at += 1
      while (/^-/.test(words[at] ?? '')) at += words[at] === '-n' ? 2 : 1
      if (/timeout$/.test(w) && /^\d/.test(words[at] ?? '')) at += 1
    } else break
  }
  return words.slice(at)
}

const cutLabel = (text: string) => (text.length <= 34 ? text : `${text.slice(0, 33).trimEnd()}…`)

/** What to call a program that runs with these words, and the text that finds it among the processes. */
export function nameOf(given: string[]): { label: string; key: string } | undefined {
  const words = unwrap(given)
  const program = fileName(words[0] ?? '')
  if (program === '') return undefined
  const rest = words.slice(1)
  const withArg = (name: string, next: string | undefined) => (next !== undefined && /^[A-Za-z][\w.:@-]{0,17}$/.test(next) ? `${name} ${next}` : name)
  if (/^\$/.test(program) || INTERPRETERS.test(program)) {
    const at = rest.findIndex((w, n) => !/^-/.test(w) && !/^-[WXr]$/.test(rest[n - 1] ?? ''))
    const flag = rest.find(w => w === '-m' || w === '-c' || w === '-e' || w === '-')
    const flagAt = flag === undefined ? -1 : rest.indexOf(flag)
    if (flagAt !== -1 && (at === -1 || flagAt < at)) {
      const module = rest[flagAt + 1]
      if (flag === '-m' && module !== undefined && !isUnknown(module)) return { label: module, key: module }
    }
    const script = at === -1 || (flagAt !== -1 && flagAt < at) ? undefined : (rest[at] as string)
    if (script !== undefined && !isUnknown(fileName(script)) && /[A-Za-z]/.test(script)) {
      const name = fileName(script)
      // `$C plugin test`: the program is unknown, the words after it are not.
      if (/^\$/.test(program) && !/\.\w+$/.test(name)) return { label: `${name}${/^[a-z][\w-]*$/.test(rest[at + 1] ?? '') ? ` ${rest[at + 1]}` : ''}`, key: name }
      return { label: withArg(name, rest[at + 1]), key: name }
    }
    if (/^\$/.test(program)) return undefined
    const language = /^python/i.test(program) ? 'Python' : /^node/.test(program) ? 'Node' : /^osascript/.test(program) ? 'AppleScript' : /^(?:ba|z)?sh$/.test(program) ? 'shell' : program
    return { label: `${language} code`, key: program.replace(/[\d.]+$/, '') }
  }
  if (isUnknown(program)) return undefined
  if (program === 'npx' || program === 'bunx') {
    let at = 0
    while (at < rest.length && /^-/.test(rest[at] ?? '')) at += rest[at] === '-p' || rest[at] === '--package' ? 2 : 1
    const tool = rest[at]?.replace(/(.)@[\w.^~-]+$/, '$1')
    if (tool !== undefined && !isUnknown(tool)) return { label: withArg(tool, rest[at + 1]), key: tool }
  }
  if (program === 'ssh') {
    const given = rest.find((w, n) => !/^-/.test(w) && !/^-[oipFJlLRD]$/.test(rest[n - 1] ?? ''))
    const host = given?.split('@').pop() ?? ''
    return { label: host !== '' && !isUnknown(host) ? `ssh ${/^[\d.]+$/.test(host) ? host : host.split('.')[0]}` : 'ssh', key: 'ssh' }
  }
  if (TOOLS.has(program)) {
    const said: string[] = []
    // `git -C folder status`: the folder comes before the word that says what it does.
    for (const w of rest[0] === '-C' ? rest.slice(2) : rest) {
      if (!/^[a-z][a-z0-9:_-]*$/.test(w) || said.length === 3) break
      said.push(w)
    }
    return { label: [program, ...said].join(' '), key: program }
  }
  return { label: program, key: program }
}

const seconds = (text: string) => {
  const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(text)
  return m ? Number(m[1]) * (m[2] === 'h' ? 3600 : m[2] === 'm' ? 60 : 1) : undefined
}

/** The seconds a process sleeps for, when all it does is sleep. */
function sleeps(command: string): number | undefined {
  const plain = /^(?:\S*\/)?sleep\s+(\S+)\s*$/.exec(command)?.[1]
  if (plain !== undefined) return seconds(plain)
  const python = /^\S*python[\d.]*\s+-c\s+import time\s*;\s*time\.sleep\((\d+(?:\.\d+)?)\)\s*$/i.exec(command)?.[1]
  return python === undefined ? undefined : Number(python)
}

/** A file a wait looks at, in words. */
function fileText(raw: string): string | undefined {
  if (/\/tasks\/\w+\.output$/.test(raw)) return "a background command's output"
  const name = fileName(raw)
  return name === '' || isUnknown(name) ? undefined : name
}

/** A search pattern as the plain words it looks for. */
function patternText(raw: string): string | undefined {
  const parts = raw
    .split(/\\?\|/)
    .map(p => p.replace(/^\^?\\?\(|\\?\)[:$]?$/g, '').replace(/^\^|\$$/g, '').replace(/\[(\w)\]/g, '$1').replace(/\\([.\-[\]()/])/g, '$1').trim())
    .filter(p => p !== '')
  if (parts.length === 0 || parts.some(p => /[*+?{}[\]\\^$`]|\.\*/.test(p) || p.length > 40)) return undefined
  const shown = parts.slice(0, 2).map(p => `“${mask(p)}”`)
  return parts.length > 2 ? `${shown[0]} or ${parts.length - 1} other texts` : shown.join(' or ')
}

/** What must happen for this test to come out as wanted, in words. */
function conditionText(node: Node, wanted: boolean, vars: Map<string, string>): string | undefined {
  if (node.kind !== 'command') return undefined
  const isTrue = node.isNegated ? !wanted : wanted
  const words = (node.stages[0] ?? []).map(w => valueOf(w, vars))
  const program = fileName(words[0] ?? '')
  if (node.stages.length > 1) return undefined
  if (/^(?:grep|egrep|rg)$/.test(program)) {
    const args: string[] = []
    let pattern: string | undefined
    for (let n = 1; n < words.length; n += 1) {
      const w = words[n] as string
      if (w === '-e') pattern = words[(n += 1)]
      else if (/^-[A-Za-z]*[mABC]$/.test(w)) n += 1
      else if (!/^-/.test(w)) args.push(w)
    }
    pattern ??= args.shift()
    const text = pattern === undefined ? undefined : patternText(pattern)
    const file = args.length === 1 ? fileText(args[0] as string) : undefined
    if (!isTrue) return text && file ? `${text} to go from ${file}` : undefined
    if (text) return file ? `${text} in ${file}` : text
    return file ? `a line in ${file}` : undefined
  }
  if (program === '[' || program === 'test' || program === '[[') {
    const args = words.slice(1).filter(w => w !== ']')
    let sign = isTrue
    if (args[0] === '!') {
      sign = !sign
      args.shift()
    }
    if (args.length !== 2) return undefined
    const file = fileText(args[1] as string)
    if (file === undefined) return undefined
    const isTask = file.startsWith('a background')
    if (/^-[fedrL]$/.test(args[0] as string)) return isTask ? undefined : `${file} to ${sign ? 'appear' : 'be removed'}`
    if (args[0] === '-s' && sign) return isTask ? file : `${file} to be written`
    return undefined
  }
  if (program === 'pgrep' && !isTrue) {
    const args = words.slice(1).filter(w => !/^-/.test(w))
    const name = args[0]?.replace(/\[(\w)\]/g, '$1')
    return name && !/[*+?{}\\^$`|]/.test(name) ? `“${cutLabel(name)}” to end` : 'another program to end'
  }
  if (program === 'kill' && words[1] === '-0' && !isTrue) return 'another program to end'
  if (program === 'curl' && isTrue) {
    const host = words.map(w => /^(?:https?:\/\/)?([\w.-]+(?::\d+)?)(?:\/|$)/.exec(w)?.[1]).find((h, n) => n > 0 && h !== undefined && /[.:]/.test(h))
    return host ? `${host} to answer` : undefined
  }
  return undefined
}

/** The parts of a condition such as `a || ! b`, in words; the counter that ends a wait early is left out. */
function headText(head: Node[], wanted: boolean, vars: Map<string, string>): string | undefined {
  const isCounter = (n: Node) => n.kind === 'command' && /^(?:\[|\[\[|test)$/.test(n.stages[0]?.[0] ?? '') && (n.stages[0] ?? []).some(w => /^-(?:lt|le|gt|ge)$/.test(w)) && !(n.stages[0] ?? []).some(w => w.includes('$('))
  const real = head.filter(n => !isCounter(n))
  const texts = real.map(n => conditionText(n, wanted, vars))
  if (texts.length === 0 || texts.some(t => t === undefined)) return undefined
  if (texts.length === 1) return texts[0]
  // `until a || b` ends at either; `while ! a && ! b` does too.
  const needed = wanted ? '||' : '&&'
  if (!real.slice(1).every(n => n.joint === needed)) return undefined
  return texts.join(', or ')
}

const flat = (nodes: Node[]): Node[] => nodes.flatMap(n => (n.kind === 'command' ? [n] : n.kind === 'group' ? flat(n.body) : [n, ...flat(n.head), ...flat(n.body)]))

/** A wait whose test this reader cannot put in words. */
const ANY_WAIT = 'Waiting'

/** What a loop that sleeps waits for, or the length of its pause when it only slows other work. */
function waitOf(loop: Extract<Node, { kind: 'loop' }>, vars: Map<string, string>): Wait | string | undefined {
  const inside = flat(loop.body)
  let every: string | undefined
  for (const n of inside) {
    if (n.kind !== 'command') continue
    const words = (n.stages[0] ?? []).map(w => valueOf(w, vars))
    if (fileName(words[0] ?? '') === 'sleep') every = words[1]
  }
  if (every === undefined) return undefined
  let text: string | undefined
  if (loop.how !== 'for') text = headText(loop.head, loop.how === 'until', vars)
  if (text === undefined) {
    // `test && break`, `test || break`, `if test; then break; fi`.
    const isBreak = (n: Node | undefined) => n?.kind === 'command' && n.stages[0]?.[0] === 'break'
    loop.body.forEach((n, at) => {
      if (n.kind === 'if' && isBreak(n.body[0])) text ??= headText(n.head, true, vars)
      if (isBreak(n) && at > 0 && n.joint !== ';') text ??= headText(loop.body.slice(at - 1, at), n.joint === '&&', vars)
    })
  }
  if (text === undefined && loop.how === 'for' && !inside.some(n => n.kind === 'command' && n.stages[0]?.[0] === 'break')) return every
  return { text: text === undefined ? ANY_WAIT : `Waiting for ${text}`, seconds: every }
}

/** Reads a command into its steps and waits, or nothing when a part is unclear. */
export function planOf(command: string): Plan | undefined {
  let nodes: Node[]
  try {
    nodes = parse(tokens(command))
  } catch {
    return undefined
  }
  const vars = new Map<string, string>()
  const all = flat(nodes)
  for (const n of all) {
    if (n.kind !== 'command') continue
    for (const w of n.stages[0] ?? []) {
      const m = /^([A-Za-z_]\w*)=(.*)$/s.exec(w)
      if (!m) break
      // A name with two values has no one value.
      vars.set(m[1] as string, vars.has(m[1] as string) ? '$?' : valueOf(m[2] as string, vars))
    }
  }
  const plan: Plan = { steps: [], count: 0, waits: [], pauses: [], behind: [], hasLoop: false }
  let isCounted = true
  const walk = (list: Node[], isSure: boolean, isAside = false) => {
    for (const n of list) {
      const isBehind = isAside || n.isBehind
      if (isBehind && n.kind === 'command') {
        const words = unwrap((n.stages[0] ?? []).map(w => valueOf(w, vars)))
        if (fileName(words[0] ?? '') === 'sleep' && words[1] !== undefined) plan.behind.push(words[1])
      }
      if (n.kind === 'loop') {
        const wait = isBehind ? undefined : waitOf(n, vars)
        if (typeof wait === 'string') plan.pauses.push(wait)
        else if (wait) plan.waits.push(wait)
        const before = plan.steps.length
        walk([...n.head, ...n.body], isSure, isBehind)
        if (plan.steps.length > before) plan.hasLoop = true
        continue
      }
      if (n.kind === 'if') {
        walk(n.head, isSure, isBehind)
        walk(n.body, false, isBehind)
        continue
      }
      if (n.kind === 'group') {
        walk(n.body, isSure, isBehind)
        continue
      }
      const stage = n.stages.find(words => {
        const name = fileName(valueOf(unwrap(words)[0] ?? '', vars))
        return name !== '' && !QUICK.has(name) && !(name === 'git' && /^(?:status|log|diff|add|show|commit|branch|rev-parse|stash|checkout|switch|ls-files|tag|config|remote|restore|reset|rm|mv)$/.test(words[words.indexOf('-C') === -1 ? 1 : 3] ?? ''))
      })
      if (stage === undefined) continue
      const words = stage.map(w => valueOf(w, vars))
      const name = nameOf(words)
      const step: Step = { words, label: name?.label ?? '', key: name?.key ?? '' }
      plan.steps.push(step)
      if (isBehind) {
        step.isBehind = true
        continue
      }
      // A command that may be passed over makes the count unsure.
      if (!isSure || n.joint === '||') isCounted = false
      else step.place = plan.count += 1
    }
  }
  walk(nodes, true)
  if (!isCounted) {
    plan.count = 0
    for (const step of plan.steps) delete step.place
  }
  return plan
}

/** Filters at a pipe's end. They run beside the program that does the work. */
const FILTERS = /^(?:\S*\/)?(?:tail|head|grep|egrep|sed|awk|sort|uniq|cut|tr|wc|tee|cat|jq|column|less|more|xargs|ts)\b/
/** ticker's own copy step. */
const COPY_STEP = /perl -e \(\$d,\$n,\$t\)=@ARGV/

/** The process that does the command's work now, below the shell `root`. */
function busiest(procs: readonly Proc[], root: string): Proc[] {
  const shell = procs.find(p => p.pid === root)?.command
  const under = procs.filter(p => p.parent === root && !COPY_STEP.test(p.command))
  // A part in brackets or a pipe runs in a copy of the shell, which carries the shell's own command line.
  const found = under.flatMap(p => (p.command === shell ? busiest(procs, p.pid) : [p]))
  const working = found.filter(p => !FILTERS.test(p.command))
  return working.length > 0 ? working : found
}

const has = (command: string, text: string) => {
  const at = command.toLowerCase().indexOf(text.toLowerCase())
  return at !== -1 && (at === 0 || /[\s/]/.test(command[at - 1] ?? '')) && /^(?:$|[\s\d.])/.test(command.slice(at + text.length))
}

/** Names what runs now, from the command's text and its running processes. */
export function doingNow(plan: Plan | undefined, procs: readonly Proc[], root: string): Doing | undefined {
  const busy = busiest(procs, root)
  if (busy.length === 0) return undefined
  type Fit = { proc: Proc; step: Step; score: number }
  const fits: Fit[] = []
  for (const proc of busy) {
    for (const step of plan?.steps ?? []) {
      if (step.key === '' || !has(proc.command, step.key)) continue
      const score = step.words.slice(1).filter(w => !isUnknown(w) && proc.command.includes(w)).length
      fits.push({ proc, step, score })
    }
  }
  const inFront = fits.filter(f => f.step.isBehind !== true)
  const best = Math.max(...inFront.map(f => f.score))
  const top = inFront.filter(f => f.score === best)
  const pick = top[0]
  // A sleep that a waiting loop makes comes before one that merely runs beside it.
  const isSleepOf = (list: readonly (string | undefined)[], p: Proc) => {
    const slept = sleeps(p.command)
    return slept !== undefined && list.some(one => one !== undefined && (isUnknown(one) || seconds(one) === slept))
  }
  const rest = busy.filter(p => !fits.some(f => f.proc === p) && !isSleepOf(plan?.behind ?? [], p))
  const proc =
    pick?.proc ??
    busy.find(p => isSleepOf((plan?.waits ?? []).map(w => w.seconds), p)) ??
    rest.find(p => sleeps(p.command) === undefined) ??
    rest[0] ??
    fits[0]?.proc
  if (proc === undefined) return undefined
  const slept = sleeps(proc.command)
  if (slept !== undefined && pick === undefined) {
    const waits = (plan?.waits ?? []).filter(w => isSleepOf([w.seconds], proc))
    const wait = waits.length === 1 ? waits[0] : undefined
    if (wait?.text === ANY_WAIT) return { wait: `Waiting, with a check every ${spanText(slept)}`, isWeak: true }
    if (wait) return { key: 'wait', wait: mask(wait.text) }
    if (slept < 20 || isSleepOf(plan?.pauses ?? [], proc)) return {}
    const left = Math.max(0, slept - proc.seconds)
    return { key: 'wait', wait: `Waiting ${spanText(slept)}${left >= 10 ? `, ${spanText(Math.round(left / 10) * 10)} left` : ', nearly over'}` }
  }
  // A check in a waiting loop runs for a moment between two sleeps.
  if (pick === undefined && plan?.waits.length === 1 && QUICK.has(fileName(proc.command.split(' ')[0] ?? ''))) {
    const text = plan.waits[0]?.text ?? ANY_WAIT
    return text === ANY_WAIT ? { wait: 'Waiting, with a check', isWeak: true } : { key: 'wait', wait: mask(text) }
  }
  const own = nameOf(proc.command.split(' '))
  const label = own?.label.endsWith(' code') || own === undefined ? (pick?.step.label ?? fits.find(f => f.proc === proc)?.step.label ?? own?.label) : own.label
  if (label === undefined) return undefined
  const doing: Doing = { key: pick === undefined ? `program ${own?.key ?? label}` : `step ${plan?.steps.indexOf(pick.step)}`, label: cutLabel(mask(label)) }
  // Two steps that look the same leave the place open.
  const places = new Set(top.map(f => f.step.place))
  if (places.size === 1 && pick?.step.place !== undefined && plan !== undefined && plan.count > 1) {
    doing.place = pick.step.place
    doing.count = plan.count
  }
  return doing
}

/** Seconds as a person says them: `40 s`, `3 min`, `1 min 20 s`. */
export function spanText(total: number): string {
  if (total < 60) return `${Math.round(total * 10) / 10} s`
  const minutes = Math.floor(total / 60)
  const rest = Math.round(total % 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`
  return `${minutes} min${rest ? ` ${rest} s` : ''}`
}
