import { atom, read, update } from 'claude-code'
import type { Register, RenderElement } from 'claude-code'

const shown = atom({ plugin: 'prompt-tab', key: 'text' } as const, '{}')

type Reading = { line?: string; pct?: number; err?: string }

const parse = (raw: string): Reading => {
  try { return JSON.parse(raw) as Reading } catch { return {} }
}

const heat = (usd: number) => (usd < 0.25 ? 'success' : usd < 1 ? 'warning' : 'error')
const fillColor = (pct: number) => (pct < 50 ? 'success' : pct < 80 ? 'warning' : 'error')
const meter = (pct: number, width: number) => {
  const full = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return '▰'.repeat(full) + '▱'.repeat(width - full)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // Nothing heavy here: the engine refuses a module that runs a process while the session starts.
    // The first count comes from the timer, a few seconds in.
    const script = `${$.plugin.root}/bin/prompt-tab.js`
    let busy = false
    $.clock.every(4000, () => {
      if (busy) return
      busy = true
      Promise.all([
        $.session.info().then(info => $.process.run(['node', script, 'statusline'], { stdin: JSON.stringify({ transcript_path: info.transcriptPath }), timeoutMs: 15000 })),
        $.session.usage().catch(() => null),
      ])
        .then(([r, usage]) => {
          const reading: Reading = { pct: usage?.context.percent }
          if (r.exitCode === 0 && r.stdout.trim()) reading.line = r.stdout.trim()
          else reading.err = `exit ${r.exitCode}`
          return update($, shown, () => JSON.stringify(reading))
        })
        .catch(err => update($, shown, () => JSON.stringify({ err: String(err).slice(0, 80) })))
        .finally(() => { busy = false })
    })
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const r = parse(await read($, shown))
    const { Box, Text } = $.ui.resolve(e)
    const sep = () => h(Text, { color: 'subtle' }, '│')
    const label = (s: string) => h(Text, { color: 'subtle' }, s)

    const parts: unknown[] = [h(Text, { color: 'claude', bold: true }, '◆ prompt-tab')]

    if (r.line) {
      const prompt = /this prompt \$([\d.]+)/.exec(r.line)?.[1]
      const session = /session \$([\d.]+)/.exec(r.line)?.[1]
      const ctx = /ctx (\S+)/.exec(r.line)?.[1]
      if (prompt) {
        parts.push(sep(), label('this prompt'), h(Text, { color: heat(Number(prompt)), bold: true, tabular: true }, `$${prompt}`))
      }
      if (session) {
        parts.push(sep(), label('session'), h(Text, { color: 'text', bold: true, tabular: true }, `$${session}`))
      }
      if (ctx || r.pct !== undefined) {
        parts.push(sep(), label('context'))
        if (r.pct !== undefined) parts.push(h(Text, { color: fillColor(r.pct) }, meter(r.pct, 10)))
        const bits = [ctx, r.pct !== undefined ? `${Math.round(r.pct)}%` : undefined].filter(Boolean)
        parts.push(h(Text, { color: 'text', tabular: true }, bits.join(' · ')))
      }
    } else {
      parts.push(sep(), label(r.err ? `waiting (${r.err})` : 'counting…'))
    }

    const row = h(Box, { flexDirection: 'row', gap: 1, alignItems: 'center', paddingX: 1 }, ...parts)
    return row ? (row as RenderElement) : next(e)
  })
}
