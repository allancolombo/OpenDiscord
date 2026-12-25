import { useLayoutEffect, useRef } from 'react';
import { rollNumber } from '../motion';

/** Número que rola quando muda: o antigo sobe (ou desce) e o novo chega no lugar dele. */
export function Roll({ value }: { value: number | string }) {
  const box = useRef<HTMLSpanElement>(null);
  const last = useRef(value);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = value;
    if (before !== value && box.current) rollNumber(box.current, String(before), parseFloat(String(value)) > parseFloat(String(before)));
  }, [value]);
  return (
    <span className="roll" ref={box}>
      <span>{value}</span>
    </span>
  );
}
