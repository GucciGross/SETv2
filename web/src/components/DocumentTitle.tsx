import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

type Props = Pick<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onBlur' | 'onKeyDown' | 'readOnly' | 'placeholder' | 'className' | 'aria-describedby'> & {
  label: string; value: string; change: (title: string) => void; selectOnOpen?: boolean;
};

/** Titles remain a single line of data even when they wrap on screen. */
export default function DocumentTitle({ label, value, change, selectOnOpen, className, onKeyDown, ...props }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = input.current!;
    const resize = () => {
      field.style.height = 'auto';
      field.style.height = field.scrollHeight + 'px';
    };
    resize();
    let width = field.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      // Changing the observed box inside its callback drops notifications in WebKit.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(field);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [value]);
  useLayoutEffect(() => {
    const field = input.current!;
    if (selectOnOpen) {
      field.focus({ preventScroll: true });
      field.select();
    }
  }, [selectOnOpen]);

  return <textarea {...props} ref={input} rows={1} value={value} aria-label={label}
    className={'block w-full min-w-0 resize-none overflow-hidden bg-transparent text-set-text placeholder:text-set-dim focus:shadow-[inset_0_-1px_rgb(var(--set-accent))] ' + className}
    onChange={e => change(e.target.value.replace(/[\r\n]+/g, ' '))}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Enter') e.preventDefault();
      onKeyDown?.(e);
    }} />;
}
