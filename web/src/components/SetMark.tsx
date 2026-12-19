export default function SetMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <img
      src={size < 32 ? '/lookout-small.svg?v=4' : '/lookout.svg?v=4'}
      alt=""
      width={size}
      height={size}
      className={'shrink-0 rounded-[15%] ' + className}
    />
  );
}

export function SetWordmark({ height = 17 }: { height?: number }) {
  return (
    <span className="inline-flex items-center">
      <span className="sr-only">SET</span>
      <svg
        aria-hidden="true"
        viewBox="319 50 445 156"
        fill="currentColor"
        height={height}
        width={Math.round((height * 445) / 156)}
      >
        <path d="M448 50H366A46 46 0 0 0 366 142H405A14 14 0 0 1 405 170H319V206H407A50 50 0 0 0 407 106H368A10 10 0 0 1 368 86H448Z M484 50H604V85H524V111H597V144H524V171H604V206H484Z M626 50H764V86H715V206H675V86H626Z" />
      </svg>
    </span>
  );
}
