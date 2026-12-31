import { useId, type CSSProperties } from 'react'
import { countFont, hopSeconds, shortCount } from './favicon'

/** The mark with the whole name, over the screens before the app. `short`: a phone has room for the frames only. */
export const Brand = ({ short }: { short?: boolean }) => (
  <span className="flex items-center gap-2"><LogoMark size={30} />
    <span className={`flex flex-col ${short ? 'max-sm:hidden' : ''}`}><span className="wordmark mt-1 select-none">MetaFrame</span><span className="-mt-1 select-none pl-1 text-[10px] uppercase leading-tight tracking-[.3em] text-zinc-400">Task Factory</span></span>
  </span>
)

/**
 * The product mark: three stacked tilted frames — meta, a frame of frames — beside the pen-written «MetaFrame» wordmark.
 * With `count` above zero it carries how many agents work right now: the number in the front frame, the back frames
 * brighter and breathing,
 * written by hand in Gochi Hand, tilted with the frames.
 * `hop`: an agent is at work, the layers spring up in turn like piano hammers.
 * The count hops with the front frame, the quicker the more agents work.
 */
export function LogoMark({ size = 28, count = 0, hop }: { size?: number; count?: number; hop?: boolean }) {
  const id = useId()
  const g = `url(#${id})`
  const on = count > 0
  const s = shortCount(count), { size: fontSize, y } = countFont(s)
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={`shrink-0 overflow-visible ${on ? 'logo-live' : ''} ${hop || on ? 'logo-hop' : ''}`}
      style={on ? { '--hop': `${hopSeconds(count).toFixed(2)}s` } as CSSProperties : undefined} aria-hidden fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--color-violet-400)" /><stop offset="1" stopColor="#b44dff" />
        </linearGradient>
      </defs>
      <g transform="rotate(-10 16 16)">
        <g><rect x="9" y="9" width="18" height="18" rx="5" fill={g} /></g>
        <g><rect x="6" y="6" width="18" height="18" rx="5" stroke={g} strokeWidth="2" opacity={on ? 0.95 : 0.75} className="logo-back" /></g>
        <g><rect x="3" y="3" width="18" height="18" rx="5" stroke={g} strokeWidth="2" opacity={on ? 0.7 : 0.45} className="logo-back" /></g>
        {on && <g><text x="18" y={y} textAnchor="middle" fill="#fff" fontSize={fontSize} className="select-none" style={{ fontFamily: '"Gochi Hand", cursive' }}>{s}</text></g>}
      </g>
    </svg>
  )
}
