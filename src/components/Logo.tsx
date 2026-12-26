/* The NoteDown mark: a page with one corner sharpened like a pencil. Paint and wood are fixed colours
   (tokens --logo-body and --logo-wood); the lead takes the text colour around it, so the point shows
   on light and dark panels alike. */
let n = 0

export function Logo({ size = 24, className }: { size?: number; className?: string }) {
  const id = `logo-clip-${++n}`
  return (
    <svg className={`logo${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden focusable="false">
      <clipPath id={id}>
        <path d="M34 10 H66 A24 24 0 0 1 90 34 V66 A24 24 0 0 1 66 90 H13 Q10 90 10 87 V34 A24 24 0 0 1 34 10 Z" />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <rect width="100" height="100" fill="var(--logo-body)" />
        <path d="M10 36 L64 90 H10 Z" fill="var(--logo-wood)" />
        <path d="M10 63 L37 90 H10 Z" fill="currentColor" />
      </g>
    </svg>
  )
}
