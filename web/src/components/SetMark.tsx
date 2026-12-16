export default function SetMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <img src="/lookout.svg" alt="" width={size} height={size}
      className={'shrink-0 rounded-[15%] ' + className} />
  );
}
