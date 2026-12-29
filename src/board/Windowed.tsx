import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Props<T> = {
  items: T[];
  render: (item: T) => ReactNode;
  estimate: number;
  gap: number;
  dragging?: number | undefined;
};

// Keep small lanes simple. Long ones retain card data for search and counts, while
// mounting only the viewport, overscan and any active keyboard/drag target.
export function Windowed<T extends { number: number }>(props: Props<T>) {
  if (props.items.length <= 60) return <>{props.items.map(props.render)}</>;
  return <LongList {...props} />;
}

function LongList<T extends { number: number }>({
  items,
  render,
  estimate,
  gap,
  dragging,
}: Props<T>) {
  const root = useRef<HTMLDivElement>(null);
  const heights = useRef(new Map<number, number>());
  const [version, resize] = useState(0);
  const [viewport, setViewport] = useState({ top: 0, height: 820, width: 0 });
  const [focus, setFocus] = useState<number>();
  const layout = useMemo(() => {
    let y = 0;
    const positions = items.map(({ number }) => {
      const position = y;
      y += (heights.current.get(number) ?? estimate) + gap;
      return position;
    });
    return { positions, height: y - gap };
  }, [items, version, estimate, gap]);

  useLayoutEffect(() => {
    const ids = new Set(items.map((item) => item.number));
    for (const id of heights.current.keys()) if (!ids.has(id)) heights.current.delete(id);
  }, [items]);

  useLayoutEffect(() => {
    const list = root.current!;
    const parent = list.parentElement!;
    const win = list.ownerDocument.defaultView!;
    let frame = 0,
      width = parent.clientWidth;
    const read = () => {
      frame = 0;
      if (parent.clientWidth !== width) {
        width = parent.clientWidth;
        heights.current.clear();
        resize((n) => n + 1);
      }
      const top = parent.scrollTop,
        height = parent.clientHeight;
      setViewport((old) =>
        old.top === top && old.height === height && old.width === width
          ? old
          : { top, height, width },
      );
    };
    const schedule = () => {
      if (!frame) frame = win.requestAnimationFrame(read);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(parent);
    parent.addEventListener("scroll", schedule, { passive: true });
    read();
    return () => {
      parent.removeEventListener("scroll", schedule);
      observer.disconnect();
      win.cancelAnimationFrame(frame);
    };
  }, []);

  const padding = Math.max(360, estimate * 4);
  const start = viewport.top - padding,
    end = viewport.top + viewport.height + padding;
  const rows: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const id = items[i]!.number;
    if (
      (layout.positions[i]! <= end && (layout.positions[i + 1] ?? layout.height) >= start) ||
      id === dragging ||
      id === focus
    )
      rows.push(i);
  }
  const ids = rows.map((i) => items[i]!.number).join(",");
  useLayoutEffect(() => {
    const list = root.current!;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const { target, contentRect } of entries) {
        const id = Number((target as HTMLElement).dataset.row);
        const height = Math.ceil(contentRect.height);
        if (height && heights.current.get(id) !== height) {
          heights.current.set(id, height);
          changed = true;
        }
      }
      if (changed) resize((n) => n + 1);
    });
    for (const row of list.children) observer.observe(row);
    return () => observer.disconnect();
  }, [ids, viewport.width]);
  return (
    <div ref={root} className="tt-virtual" style={{ height: layout.height }}>
      {rows.map((index) => {
        const item = items[index]!;
        return (
          <div
            key={item.number}
            data-row={item.number}
            className="tt-virtual-row"
            onFocusCapture={() => setFocus(item.number)}
            onBlurCapture={() => setFocus(undefined)}
            style={{ top: layout.positions[index] }}
          >
            {render(item)}
          </div>
        );
      })}
    </div>
  );
}
