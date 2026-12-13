/** Three folded sheets, drawn on a 32-unit grid for the small workspace rail. */
export default function SetMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"
      className={'shrink-0 text-set-accent ' + className}>
      <path d="M2 4.5 14.5 9v19L2 23.5zM17 9l13-4.5v5L17 14zM17 16.5 30 12v5l-13 4.5zM17 24l13-4.5v4L17 28z" />
    </svg>
  );
}
