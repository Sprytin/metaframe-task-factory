import { tr } from './i18n'
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, File as FileIcon, Paperclip, X } from 'lucide-react'
import { uid, type Attached } from './db'
import { ConfirmDialog, iconBtn } from './ui'

/** Files of a description or a message: sending them, and showing what is attached. */
const MAX = 200_000_000, EACH = 10, SIDE = 2000
const srcOf = (f: Attached) => `/api/files/${f.id}`
const size = (n: number) => n < 1000 ? tr('shared.files.b', { n }) : n < 1e6 ? tr('shared.files.kb', { round: Math.round(n / 1000) }) : tr('shared.files.mb', { n: (n / 1e6).toFixed(1).replace('.', ',') })

/** A photo, or a picture larger than an agent can be shown, is drawn anew no wider than 2000 px; that drops where it was taken too. */
async function ready(file: File): Promise<File> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file
  const img = await createImageBitmap(file).catch(() => undefined)
  if (!img) return file
  try {
    const long = Math.max(img.width, img.height), photo = file.type === 'image/jpeg'
    if (!photo && file.size <= 3_500_000 && long <= 8000) return file
    const k = Math.min(1, SIDE / long), c = document.createElement('canvas')
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    const g = c.getContext('2d')!, blob = (type: string) => new Promise<Blob | null>(r => c.toBlob(r, type, 0.9))
    g.drawImage(img, 0, 0, c.width, c.height)
    let out = photo ? null : await blob('image/png')
    if (!out || out.size > 3_500_000) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); out = await blob('image/jpeg') }
    return out ? new File([out], file.name.replace(/\.\w+$/, '') + (out.type === 'image/png' ? '.png' : '.jpg'), { type: out.type }) : file
  } finally { img.close() }
}

export interface Upload { key: string; name: string; part: number; error?: string; stop: () => void }
/**
 * Files on their way to the server, one after another; each goes to `onDone` when it is there. `bind` takes what is pasted
 * or dropped, `input` is the hidden field behind the button. `keep`: they arrive even when this part of the page is closed.
 */
export function useUploads(orgId: string | undefined, onDone: (f: Attached) => unknown, { keep, have = 0 }: { keep?: boolean; have?: number } = {}) {
  const [uploads, setUploads] = useState<Upload[]>([])
  const [over, setOver] = useState(false)
  const line = useRef<Promise<unknown>>(Promise.resolve()), input = useRef<HTMLInputElement>(null), live = useRef<Upload[]>([])
  useEffect(() => { live.current = uploads })
  useEffect(() => () => { if (!keep) for (const u of live.current) u.stop() }, [keep])
  const gone = (key: string) => setUploads(l => l.filter(u => u.key !== key))
  const add = (list: Iterable<File>) => {
    let left = EACH - have - uploads.filter(u => !u.error).length
    for (const file of list) {
      const key = uid(), xhr = new XMLHttpRequest()
      let off = false
      const set = (p: Partial<Upload>) => setUploads(l => l.map(u => u.key === key ? { ...u, ...p } : u))
      const error = file.size > MAX ? tr('ui.files.over_200_mb') : !file.size ? tr('shared.files.the_file_is_empty') : left-- <= 0 ? tr('ui.files.at_most_files', { EACH }) : undefined
      setUploads(l => [...l, { key, name: file.name, part: 0, error, stop: () => { off = true; xhr.abort(); gone(key) } }])
      if (error) continue
      line.current = line.current.then(async () => {
        if (off) return
        const body = await ready(file)
        if (off) return
        const got = await new Promise<Attached>((ok, no) => {
          xhr.open('POST', `/api/orgs/${orgId}/files?name=${encodeURIComponent(body.name)}`)
          xhr.setRequestHeader('x-sdlc', '1'); xhr.setRequestHeader('content-type', 'application/octet-stream')
          xhr.upload.onprogress = e => set({ part: e.loaded / e.total })
          xhr.onload = () => { let b: Attached & { error?: string }; try { b = JSON.parse(xhr.responseText) } catch { b = {} as never } if (xhr.status === 200) ok(b); else no(new Error(b.error ?? tr('ui.files.did_not_upload'))) }
          xhr.onerror = () => no(new Error(tr('ui.task_marks.no_connection'))); xhr.onabort = () => no(new Error(''))
          xhr.send(body)
        })
        if (off) return
        await onDone(got); gone(key)
      }).catch(e => { if (!off) set({ error: (e as Error).message }) })
    }
  }
  const bind = {
    // text that comes with a picture of itself (a cell, a paragraph) is pasted as text
    onPaste: (e: ClipboardEvent) => { const l = [...e.clipboardData.files]; if (l.length && !e.clipboardData.getData('text/plain').trim()) { e.preventDefault(); e.stopPropagation(); add(l) } },
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true) } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) },
    onDrop: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(false); add(e.dataTransfer.files) } },
  }
  return { uploads, over, add, bind, busy: uploads.some(u => !u.error), clear: () => setUploads([]), pick: () => input.current?.click(),
    input: <input ref={input} type="file" multiple hidden aria-label={tr('ui.files.files')} onChange={e => { add([...e.target.files ?? []]); e.target.value = '' }} /> }
}

export const AttachButton = ({ onClick, className = 'h-6 w-6' }: { onClick: () => void; className?: string }) =>
  <button type="button" title={tr('ui.files.attach_a_file')} aria-label={tr('ui.files.attach_a_file')} onMouseDown={e => e.preventDefault()} onClick={onClick} className={`grid shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-zinc-100 ${className}`}><Paperclip className="h-4 w-4" /></button>

const TILE = 'relative rounded-lg bg-white/[0.06] ring-[0.5px] ring-white/15'
function Cross({ onClick, title = tr('ui.account.remove') }: { onClick: () => void; title?: string }) {
  return <button type="button" title={title} aria-label={title} onClick={e => { e.stopPropagation(); onClick() }}
    className="absolute -right-2 -top-2 z-10 grid h-6 w-6 place-items-center"><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-zinc-700 text-zinc-100 ring-1 ring-[var(--pane)] hover:bg-zinc-600"><X className="h-3 w-3" strokeWidth={2.5} /></span></button>
}

/** Attached files, and those on their way. `onRemove` takes one off; `ask`: it is saved already, so a question comes first. */
export function FileRow({ files = [], uploads = [], onRemove, ask, className = '' }: { files?: Attached[]; uploads?: Upload[]; onRemove?: (id: string) => void; ask?: boolean; className?: string }) {
  const [open, setOpen] = useState<Attached | null>(null), [doomed, setDoomed] = useState<Attached | null>(null)
  if (!files.length && !uploads.length) return null
  const pictures = files.filter(f => f.type?.startsWith('image/'))
  const cross = (f: Attached) => onRemove && <Cross onClick={() => ask ? setDoomed(f) : onRemove(f.id)} />
  return (
    <div className={`flex flex-wrap items-start gap-2.5 ${className}`} onClick={e => e.stopPropagation()}>
      {files.some(f => f.type) && <Carousel>{files.filter(f => f.type).map(f => f.type!.startsWith('image/') ? (
        <div key={f.id} className={TILE}>
          <button type="button" title={f.name} aria-label={tr('ui.files.open', { fName: f.name })} onClick={() => setOpen(f)} className="block overflow-hidden rounded-lg"><img src={srcOf(f)} alt={f.name} loading="lazy" className="block h-16 min-w-10 max-w-[140px] object-cover" /></button>{cross(f)}
        </div>
      ) : <Video key={f.id} f={f}>{cross(f)}</Video>)}</Carousel>}
      {files.filter(f => !f.type).map(f => <Card key={f.id} f={f}>{cross(f)}</Card>)}
      {uploads.map(u => (
        <div key={u.key} className={`${TILE} flex h-11 w-[200px] max-w-full items-center gap-2 px-2.5`}>
          <div className="min-w-0 flex-1 text-xs">
            <div className="truncate text-zinc-200">{u.name}</div>
            {u.error ? <div role="alert" title={u.error} className="truncate text-rose-400">{u.error}</div>
              : <div role="progressbar" aria-valuenow={Math.round(u.part * 100)} className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-violet-500 transition-[width]" style={{ width: `${u.part * 100}%` }} /></div>}
          </div>
          <Cross title={u.error ? tr('ui.account.remove') : tr('ui.files.cancel_upload')} onClick={u.stop} />
        </div>
      ))}
      {open && <Whole fs={pictures} at={Math.max(0, pictures.indexOf(open))} onClose={() => setOpen(null)} />}
      {doomed && <ConfirmDialog title={tr('ui.files.remove_the_file')} text={doomed.name} action={tr('ui.account.remove')} onClose={() => setDoomed(null)} onConfirm={() => onRemove?.(doomed.id)} />}
    </div>
  )
}

function Card({ f, children }: { f: Attached; children?: React.ReactNode }) {
  return <div className={`${TILE} max-w-full`}>
    <a href={srcOf(f)} download={f.name} title={tr('ui.files.download', { fName: f.name })} className="flex h-11 max-w-[240px] items-center gap-2 rounded-lg pl-2.5 pr-4 hover:bg-white/[0.04]">
      <FileIcon className="h-4 w-4 shrink-0 text-zinc-400" /><span className="min-w-0 text-xs"><span className="block truncate text-zinc-100">{f.name}</span><span className="block text-zinc-500">{size(f.size)}</span></span>
    </a>{children}
  </div>
}

/**
 * Pictures and videos in one row that scrolls sideways (a finger, a touchpad, Shift with the wheel). When it does not fit,
 * arrows stand at the edges with more beyond them, and «2 из 3» under it tells which one is first in view.
 */
export function Carousel({ children, each = 'max-w-full' }: { children: React.ReactNode[]; each?: string }) {
  const track = useRef<HTMLDivElement>(null), [at, setAt] = useState({ n: 0, first: 0, left: false, right: false, more: false })
  const items = () => [...track.current!.children] as HTMLElement[]
  const look = () => {
    const t = track.current; if (!t) return
    const kids = items(), last = kids.at(-1)!, end = last.offsetLeft + last.offsetWidth <= t.scrollLeft + t.clientWidth + 1   // snapped to the last one, not the very edge
    const first = Math.max(0, kids.findIndex(k => k.offsetLeft + k.offsetWidth / 2 > t.scrollLeft)), n = end ? kids.length - 1 : first
    const now = { n, first, left: t.scrollLeft > 1, right: !end, more: !end || t.scrollLeft > 1 }
    setAt(was => was.n === now.n && was.first === now.first && was.left === now.left && was.right === now.right && was.more === now.more ? was : now)
  }
  useEffect(() => {
    const t = track.current!, watch = new ResizeObserver(look); watch.observe(t); for (const k of items()) watch.observe(k)
    return () => watch.disconnect()
  }, [children.length])
  // From the first in view, not the counter: at the end of a row of small ones the counter says the last, far right of it
  const go = (d: number) => { const t = track.current!, k = items()[Math.min(Math.max(at.first + d, 0), children.length - 1)]; t.scrollTo({ left: k.offsetLeft, behavior: 'smooth' }) }
  return <div className="min-w-0 max-w-full">
    <div className="relative">
      <div ref={track} onScroll={look} className="relative -mr-2 -mt-2 flex snap-x snap-mandatory items-start gap-2.5 overflow-x-auto pr-2 pt-2 [scrollbar-width:none]">
        {children.map((c, i) => <div key={i} className={`shrink-0 snap-start ${each}`}>{c}</div>)}
      </div>
      {at.left && <button type="button" title={tr('ui.new_cycle.back')} aria-label={tr('ui.new_cycle.back')} onClick={() => go(-1)} className={`${flip} left-1.5`}><ChevronLeft className="h-4 w-4" /></button>}
      {at.right && <button type="button" title={tr('ui.onboarding.next')} aria-label={tr('ui.onboarding.next')} onClick={() => go(1)} className={`${flip} right-1.5`}><ChevronRight className="h-4 w-4" /></button>}
    </div>
    {at.more && <div className="mt-1 text-xs opacity-60">{at.n + 1}{' '}{tr('ui.files.of', { childrenLength: children.length })}</div>}
  </div>
}
const flip = 'absolute top-[35%] z-20 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white ring-[0.5px] ring-white/20 hover:bg-black/70'

/** A picture as large as its place lets it; a press opens it over the page, with the others beside it to page through. */
function Picture({ f, all }: { f: Attached; all: Attached[] }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" aria-label={tr('ui.files.open', { fName: f.name })} onClick={() => setOpen(true)} className="block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-lg ring-[0.5px] ring-white/15">
      <img src={srcOf(f)} alt={f.name} width={f.w} height={f.h} className="block h-auto max-h-[420px] w-auto max-w-full" /></button>
    {open && <Whole fs={all} at={Math.max(0, all.indexOf(f))} onClose={() => setOpen(false)} />}
  </>
}
/** What an agent shows with its question: pictures large, a video that plays here, any other file to open. Several stand in a row that scrolls. */
export function Shown({ files }: { files: Attached[] }) {
  const seen = files.filter(f => f.type), pictures = seen.filter(f => f.type!.startsWith('image/')), rest = files.filter(f => !f.type), one = seen.length === 1
  const item = (f: Attached) => f.type!.startsWith('video/') ? <Video key={f.id} f={f} big /> : <Picture key={f.id} f={f} all={pictures} />
  return <>
    {seen.length > 0 && (one ? <div>{item(seen[0])}</div> : <Carousel each="max-w-[85%]">{seen.map(item)}</Carousel>)}
    {rest.length > 0 && <div className="flex flex-wrap gap-2">{rest.map(f => <Card key={f.id} f={f} />)}</div>}
  </>
}

/** What an agent gets of it: no model watches a video. */
const seen = (f: Attached) => f.frames ? tr('ui.files.the_agent_sees', { frames: f.frames, frames2: !!(f.frames === 1), frames3: !!(!(f.frames === 1)) && !!(f.frames < 5), startsWith: !!(f.type?.startsWith('video/')) }) : f.type?.startsWith('video/') ? tr('ui.files.the_agent_will_not_see') : ''
function Video({ f, children, big }: { f: Attached; children?: React.ReactNode; big?: boolean }) {
  const [bad, setBad] = useState(false)   // a format this browser does not play
  return <div className="max-w-full">
    {bad ? <Card f={f}>{children}</Card> : <div className={`${TILE} w-fit max-w-full`}><video src={srcOf(f)} title={f.name} controls playsInline preload="metadata" onError={() => setBad(true)} className={`block max-w-full rounded-lg bg-black ${big ? 'max-h-[420px]' : 'max-h-60 w-[300px]'}`} />{children}</div>}
    {!big && <div className="mt-1 text-xs text-zinc-500">{seen(f)}</div>}
  </div>
}

/**
 * A picture over the page: whole at first, larger by a click (a double tap on a phone), Ctrl with the wheel, or a pinch.
 * Larger than the window it is simply scrolled, so the wheel and a finger move it by themselves; the mouse drags it.
 * Several are paged through by the arrows on the screen and the keyboard, and on a phone by a swipe of the whole picture.
 */
const arrow = 'absolute top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white ring-[0.5px] ring-white/15 hover:bg-black/60'
function Whole({ fs, at, onClose }: { fs: Attached[]; at: number; onClose: () => void }) {
  const [width, setWidth] = useState<number>()   // none: the whole picture in the window
  // the one shown is kept by its id: the list changes when a picture is taken off elsewhere, and with none left it closes
  const [id, setId] = useState(fs[at]?.id), i = Math.max(0, fs.findIndex(x => x.id === id)), f = fs[i] as Attached | undefined, many = fs.length > 1
  const go = (d: number) => { if (many) { setWidth(undefined); setId(fs[(i + d + fs.length) % fs.length].id) } }
  useEffect(() => { if (!f) onClose() }, [f, onClose])
  const stage = useRef<HTMLDivElement>(null), img = useRef<HTMLImageElement>(null)
  const press = useRef({ touch: false, moved: false, x: 0, y: 0 }), tap = useRef({ at: 0, x: 0, y: 0 })
  /** The width the whole picture has in the window, and the one a click gives: its own pixels, or twice the whole for a small one. */
  const sizes = () => {
    const i = img.current!, s = stage.current!, whole = Math.min(i.naturalWidth, s.offsetWidth - 24, (s.offsetHeight - 12) * i.naturalWidth / i.naturalHeight)
    return { whole, near: Math.max(i.naturalWidth, whole * 2) }
  }
  /** The place of the picture under a point of the window, in parts of its sides. */
  const under = (x: number, y: number) => { const b = img.current!.getBoundingClientRect(), part = (n: number) => Math.min(1, Math.max(0, n)); return { px: part((x - b.left) / b.width), py: part((y - b.top) / b.height) } }
  /** Makes it `to` wide, with `place` under the point (x, y). */
  const zoom = (to: number, x: number, y: number, { px, py } = under(x, y)) => {
    const { whole, near } = sizes()
    flushSync(() => setWidth(to <= whole ? undefined : Math.min(to, near * 4)))
    const now = img.current!.getBoundingClientRect()
    stage.current!.scrollBy({ left: now.left + px * now.width - x, top: now.top + py * now.height - y, behavior: 'instant' })
  }
  const toggle = (x: number, y: number) => zoom(width ? 0 : sizes().near, x, y)
  const live = useRef({ zoom, under, go, width }); useEffect(() => { live.current = { zoom, under, go, width } })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      if (e.key === 'Escape') onClose(); else if (d && !live.current.width) live.current.go(d); else return
      e.preventDefault(); e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true)
  }, [onClose])
  // not React's: its wheel and touch listeners are passive, and the browser would zoom the page as well
  useEffect(() => {
    const s = stage.current!, wide = () => img.current!.getBoundingClientRect().width
    // a pinch on a touchpad comes as a wheel with Ctrl, in small steps; a notch of a mouse's wheel is a large one
    const wheel = (e: WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); live.current.zoom(wide() * Math.exp(-Math.max(-25, Math.min(25, e.deltaY)) / 100), e.clientX, e.clientY) } }
    let pinch: { k: number; place: { px: number; py: number } } | undefined   // as it began: the place stays under the fingers
    const two = ({ touches: [a, b] }: TouchEvent) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1 })
    let swipe: { x: number; y: number } | undefined   // one finger across the whole picture turns to the next
    const touch = (e: TouchEvent) => {
      const t = e.changedTouches[0]
      if (e.type === 'touchstart') swipe = e.touches.length === 1 && !live.current.width ? { x: t.clientX, y: t.clientY } : undefined
      else if (e.type === 'touchend' && swipe && !e.touches.length) {
        const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y; swipe = undefined
        if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) live.current.go(dx < 0 ? 1 : -1)
      }
      if (e.touches.length !== 2) { pinch = undefined; return }
      if (e.cancelable) e.preventDefault()
      const { x, y, gap } = two(e); if (pinch) live.current.zoom(pinch.k * gap, x, y, pinch.place); else pinch = { k: wide() / gap, place: live.current.under(x, y) }
    }
    // Safari on a Mac has events of its own for a pinch on a touchpad; on a phone they only repeat the touches
    let from = 0
    const gesture = (e: Event) => {
      const { scale, clientX, clientY } = e as Event & { scale: number; clientX: number; clientY: number }
      e.preventDefault(); if (navigator.maxTouchPoints) return
      if (e.type === 'gesturestart') from = wide(); else live.current.zoom(from * scale, clientX, clientY)
    }
    const on: Array<[string, (e: never) => void]> = [['wheel', wheel], ['touchstart', touch], ['touchmove', touch], ['touchend', touch], ['touchcancel', touch], ['gesturestart', gesture], ['gesturechange', gesture]]
    for (const [type, f] of on) s.addEventListener(type, f as EventListener, { passive: false })
    return () => { for (const [type, f] of on) s.removeEventListener(type, f as EventListener) }
  }, [])
  if (!f) return null
  return createPortal(
    <div role="dialog" aria-label={f.name} onMouseDown={e => e.stopPropagation()} onClick={onClose} className="anim-fade fixed inset-0 z-[100] flex flex-col bg-[var(--pane)]">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 text-sm" onClick={e => e.stopPropagation()}>
        <span className="min-w-0 flex-1 truncate text-zinc-100">{f.name}{many && <span className="text-zinc-500"> · {i + 1}{' '}{tr('ui.files.of_2', { fsLength: fs.length })}</span>}{seen(f) && <span className="text-zinc-500"> · {seen(f)}</span>}</span>
        <a href={srcOf(f)} download={f.name} title={tr('ui.files.download_2')} aria-label={tr('ui.files.download_2')} className={iconBtn}><Download className="h-4 w-4" /></a>
        <button title={tr('ui.task_panel.close_esc')} aria-label={tr('ui.app.close')} onClick={onClose} className={iconBtn}><X className="h-4 w-4" /></button>
      </div>
      <div ref={stage} className="flex min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain p-3 pt-0">
        <img key={f.id} ref={img} src={srcOf(f)} alt={f.name} draggable={false}
          className={`m-auto shrink-0 select-none ${width ? 'max-w-none cursor-zoom-out active:cursor-grabbing' : 'max-h-full max-w-full cursor-zoom-in object-contain'}`} style={width ? { width } : { maxHeight: 'calc(100dvh - 60px)' }}
          onPointerDown={e => { press.current = { touch: e.pointerType === 'touch', moved: false, x: e.clientX, y: e.clientY }; if (!press.current.touch && e.button === 0) e.currentTarget.setPointerCapture(e.pointerId) }}
          onPointerMove={e => {
            const p = press.current; if (p.touch || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return
            stage.current!.scrollBy({ left: p.x - e.clientX, top: p.y - e.clientY, behavior: 'instant' }); press.current = { touch: false, moved: true, x: e.clientX, y: e.clientY }
          }}
          onClick={e => {
            e.stopPropagation(); const { clientX: x, clientY: y, timeStamp: at } = e, { touch, moved } = press.current, t = tap.current
            if (!touch) { if (!moved) toggle(x, y); return }
            const twice = at - t.at < 350 && Math.hypot(x - t.x, y - t.y) < 40
            tap.current = { at: twice ? 0 : at, x, y }; if (twice) toggle(x, y)
          }} />
      </div>
      {many && <>
        <button title={tr('ui.files.previous')} aria-label={tr('ui.files.previous_2')} onClick={e => { e.stopPropagation(); go(-1) }} className={`${arrow} left-2 sm:left-4`}><ChevronLeft className="h-5 w-5" /></button>
        <button title={tr('ui.files.next')} aria-label={tr('ui.tablo.next')} onClick={e => { e.stopPropagation(); go(1) }} className={`${arrow} right-2 sm:right-4`}><ChevronRight className="h-5 w-5" /></button>
      </>}
    </div>, document.body)
}
