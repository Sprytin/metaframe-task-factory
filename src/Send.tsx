import { ArrowUp } from 'lucide-react'

/** The one send button (docs/design-system.md «Send»): a round accent button with an arrow; its word is the tooltip. */
export function Send({ title, onClick, disabled, small }: { title: string; onClick: () => void; disabled?: boolean; small?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} aria-label={title}
      className={`grid shrink-0 place-items-center rounded-full bg-violet-600 text-[#fff] hover:bg-violet-500 disabled:bg-white/10 disabled:text-zinc-500 ${small ? 'h-6 w-6' : 'h-7 w-7'}`}>
      <ArrowUp className={small ? 'h-3.5 w-3.5' : 'h-4 w-4'} strokeWidth={2.5} />
    </button>
  )
}
