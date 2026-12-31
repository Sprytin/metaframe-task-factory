import { date, said, tr } from './i18n'
import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, Copy, RefreshCw } from 'lucide-react'
import { db, type StageNode } from './db'
import { api } from './sync'
import { Select } from './Select'
import { nextFire, type Spec } from './cron'
import { codeNames } from './tasks'
import { input, btnSecondary, iconBtn } from './ui'

/**
 * What a trigger card needs to really bring tasks: the address
 * an outside system calls, the bot and the chats it listens to, the next scheduled time, and
 * what the server last saw. The server fills `flow.inputs[nodeId]`; this only reads it and asks for a new address.
 */
export function TriggerInputs({ flowId, node, onNode, Row }: {
  flowId: string; node: StageNode; onNode: (p: Partial<StageNode['data']>) => void
  Row: (p: { label: string; children: React.ReactNode }) => React.ReactNode
}) {
  const flow = useLiveQuery(() => db.flows.get(flowId), [flowId])
  const project = useLiveQuery(async () => flow ? db.projects.get(flow.projectId) : undefined, [flow?.projectId])
  const secrets = useLiveQuery(async () => project ? db.secrets.where('orgId').equals(project.orgId).toArray() : [], [project?.orgId]) ?? []
  const codes = useLiveQuery(async () => codeNames(flow ? await db.tasks.where('projectId').equals(flow.projectId).toArray() : []), [flow?.projectId]) ?? new Map<string, string>()
  const [busy, setBusy] = useState(false), [copied, setCopied] = useState(false), [err, setErr] = useState('')
  const ch = node.data.channel
  const raw = flow?.inputs?.[node.id]
  const inp = raw && raw.channel && raw.channel !== node.data.channel ? { ...raw, error: undefined, note: undefined, lastAt: undefined } : raw   // an error or last task of the channel the card had before is not shown
  const url = inp?.token ? `${location.origin}/api/hooks/${inp.token}` : ''

  const newAddress = async () => {
    setBusy(true); setErr('')
    try { await api(`/api/flows/${encodeURIComponent(flowId)}/hooks/${encodeURIComponent(node.id)}`, {}) }
    catch (e) { setErr((e as { status?: number }).status === 404 ? tr('ui.trigger_inputs.the_card_is_still_being') : (e as Error).message) }
    setBusy(false)
  }
  const copy = () => { navigator.clipboard?.writeText(url).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1200) }
  const secretPick = (label: string, placeholder: string) => (
    <Row label={label}>
      <Select variant="plain" value={node.data.secret ?? ''} placeholder={placeholder} allowEmpty={tr('ui.agents.not_chosen_2')}
        onChange={v => onNode({ secret: v || undefined })}
        options={[...new Set([...secrets.map(s => s.name), ...(node.data.secret ? [node.data.secret] : [])])].map(n => ({ value: n, label: n }))} />
    </Row>
  )
  const when = (t?: number) => t ? date(t, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  const off = node.data.disabled

  return (
    <>
      {ch === 'cron' && !off && (() => { const t = nextFire(node.data.schedule as Spec | undefined, Date.now(), 32); return t ? <div className="px-2.5 pt-2 text-xs text-zinc-500">{tr('ui.trigger_inputs.next_run')}{' '}{when(t)}</div> : null })()}
      {(ch === 'webhook' || ch === 'alert' || ch === 'github') && (
        <div className="space-y-1.5 px-2.5 pb-1 pt-2">
          <div className="text-xs text-zinc-400">{ch === 'github' ? tr('ui.trigger_inputs.address_for_github_settings_webhooks') : ch === 'alert' ? tr('ui.trigger_inputs.address_for_monitoring_alertmanager_or') : tr('ui.trigger_inputs.address_post_with_json')}</div>
          {url ? (
            <div className="flex items-center gap-1">
              <input readOnly value={url} onFocus={e => e.currentTarget.select()} className={`${input} font-mono text-xs`} aria-label={tr('ui.trigger_inputs.entry_address')} />
              <button onClick={copy} title={tr('ui.trigger_inputs.copy_the_address')} className={iconBtn}>{copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}</button>
              <button onClick={newAddress} disabled={busy} title={tr('ui.trigger_inputs.new_address_the_old_one')} className={iconBtn}><RefreshCw className="h-4 w-4" /></button>
            </div>
          ) : <button onClick={newAddress} disabled={busy} className={btnSecondary}>{tr('ui.trigger_inputs.create_address')}</button>}
        </div>
      )}
      {ch === 'github' && <>
        {codes.size > 1 && <Row label={tr('ui.markdown.code')}>
          <Select variant="plain" value={node.data.repo ?? raw?.repo ?? ''} onChange={v => onNode({ repo: v || undefined })} options={[...codes].map(([value, label]) => ({ value, label }))} />
        </Row>}
        {secretPick(tr('ui.sdlc_mcp.token'), tr('ui.trigger_inputs.for_a_private_repository'))}
        <Row label={tr('ui.trigger_inputs.label')}><input value={node.data.label ?? ''} placeholder={tr('ui.trigger_inputs.any')} spellCheck={false} onChange={e => onNode({ label: e.target.value || undefined })} className={`${input} text-sm`} /></Row>
        <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm text-zinc-300">
          <input type="checkbox" checked={!!node.data.trusted} onChange={e => onNode({ trusted: e.target.checked || undefined })} className="accent-violet-500" />
          {tr('ui.trigger_inputs.agents_take_issues_at_once')}
        </label>
        {node.data.trusted && <div className="px-2.5 pb-1 text-xs leading-snug text-amber-300/90">{tr('ui.trigger_inputs.anyone_can_open_an_issue')}</div>}
      </>}
      {(ch === 'webhook' || ch === 'alert') && <>
        <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm text-zinc-300">
          <input type="checkbox" checked={!!node.data.trusted} onChange={e => onNode({ trusted: e.target.checked || undefined })} className="accent-violet-500" />
          {tr('ui.trigger_inputs.trust_the_text')}
        </label>
        <div className={`px-2.5 pb-1 text-xs leading-snug ${node.data.trusted ? 'text-amber-300/90' : 'text-zinc-500'}`}>{node.data.trusted ? tr('ui.trigger_inputs.agents_will_take_the_text') : tr('ui.trigger_inputs.agents_work_without_files_and')}</div>
      </>}
      {ch === 'telegram' && <>
        {secretPick(tr('ui.trigger_inputs.bot'), tr('ui.trigger_inputs.secret_with_the_token'))}
        <Row label={tr('ui.trigger_inputs.chats')}><input value={node.data.allow ?? ''} placeholder={tr('ui.trigger_inputs.chat_id_or_name_separated')} spellCheck={false} onChange={e => onNode({ allow: e.target.value || undefined })} className={`${input} text-sm`} aria-label={tr('ui.trigger_inputs.allowed_chats')} /></Row>
      </>}
      {(inp?.error || inp?.note || inp?.lastAt || err) && (
        <div className="space-y-0.5 px-2.5 pb-1.5 pt-2 text-xs leading-snug">
          {(err || inp?.error) && <div className="text-rose-300">{said(err || inp?.error)}</div>}
          {inp?.note && <div className="text-zinc-400">{said(inp.note)}</div>}
          {inp?.lastAt && <div className="text-zinc-500">{tr('ui.trigger_inputs.last_task')}{' '}{when(inp.lastAt)}</div>}
        </div>
      )}
    </>
  )
}

/** The hint under the source group, per channel. */
export function triggerNote(ch?: string): string | undefined {
  switch (ch) {
    case 'cron': return tr('ui.trigger_inputs.the_task_comes_to_the')
    case 'github': return tr('ui.trigger_inputs.new_issues_of_the_repository')
    case 'telegram': return tr('ui.trigger_inputs.a_separate_bot_from_botfather')
    case 'webhook': return tr('ui.trigger_inputs.every_call_to_the_address')
    case 'alert': return tr('ui.trigger_inputs.a_fired_alert_becomes_a')
    case 'chat': return tr('ui.trigger_inputs.people_create_tasks_in_the')
    default: return undefined
  }
}
