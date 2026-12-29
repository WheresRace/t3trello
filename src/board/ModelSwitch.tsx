import {
  Fragment,
  useContext,
  createContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type CSSProperties,
} from "react";
import { Bot, Check, ChevronsUpDown, Orbit, PencilLine } from "lucide-react";
import { SearchField } from "./SearchField";
import { choiceFor, modelName, sameChoice, type Choice, type Model } from "./plans.ts";

// The host supplies its own provider icons, including icons from installed drivers.
export const ProviderMark = createContext<ComponentType<{ choice: Choice }> | null>(null);

function Mark({ choice }: { choice: Choice }) {
  const Icon = useContext(ProviderMark);
  return (
    <span className="tt-provider-mark" aria-hidden="true">
      {Icon ? <Icon choice={choice} /> : <Orbit size={17} />}
    </span>
  );
}

export type Item = {
  key: string;
  label: string;
  hint?: string | undefined;
  keywords?: string | undefined;
  group?: string | undefined;
  icon?: ReactNode;
};

export function Switcher({
  label,
  items,
  selected,
  placeholder,
  search,
  disabled,
  pick,
  initial,
}: {
  label: string;
  items: Item[];
  selected: string | undefined;
  placeholder: string;
  search: string;
  disabled?: boolean | undefined;
  initial?: boolean;
  pick: (key: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [cursor, setCursor] = useState(0);
  const value = items.find((entry) => entry.key === selected);
  const groups = [...new Set(items.flatMap((entry) => (entry.group ? [entry.group] : [])))];
  const terms = query.toLowerCase().trim().split(/\s+/);
  const found = items.filter((item) => {
    if (group && item.group !== group) return false;
    const text = [item.label, item.hint, item.keywords, item.group].join(" ").toLowerCase();
    return terms.every((word) => text.includes(word));
  });
  const current = Math.min(cursor, found.length - 1);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const select = (entry: Item) => {
    dismiss();
    pick(entry.key);
  };
  useLayoutEffect(() => {
    if (!open) return;
    const menu = panel.current!;
    const button = trigger.current!;
    const win = button.ownerDocument.defaultView!;
    const position = () => {
      const box = button.getBoundingClientRect();
      const width = Math.min(win.innerWidth - 16, Math.max(290, box.width));
      const below = win.innerHeight - box.bottom - 14;
      const above = box.top - 14;
      const up = below < 260 && above > below;
      const space = Math.max(110, Math.min(360, up ? above : below));
      Object.assign(menu.style, {
        width: width + "px",
        maxHeight: space + "px",
        left: Math.max(8, Math.min(box.left, win.innerWidth - width - 8)) + "px",
        top: up ? "auto" : box.bottom + 6 + "px",
        bottom: up ? win.innerHeight - box.top + 6 + "px" : "auto",
      });
    };
    position();
    menu.showPopover();
    input.current?.focus({ preventScroll: true });
    const change = () => {
      if (!menu.matches(":popover-open")) setOpen(false);
    };
    const scroll = (event: Event) => {
      if (!menu.contains(event.target as Node)) position();
    };
    menu.addEventListener("toggle", change);
    win.addEventListener("scroll", scroll, true);
    win.addEventListener("resize", position);
    return () => {
      win.removeEventListener("scroll", scroll, true);
      win.removeEventListener("resize", position);
      menu.removeEventListener("toggle", change);
      if (menu.matches(":popover-open")) menu.hidePopover();
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open)
      panel.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, current, query, group]);
  return (
    <>
      <button
        ref={trigger}
        className="tt-switch"
        type="button"
        data-initial={initial || undefined}
        disabled={disabled || !items.length}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value ? [value.label, value.hint].filter(Boolean).join(" · ") : placeholder}
        onClick={() => {
          setGroup("");
          setQuery("");
          setCursor(
            Math.max(
              0,
              items.findIndex((v) => v.key === selected),
            ),
          );
          setOpen(true);
        }}
      >
        {value?.icon ?? <Bot size={16} />}
        <strong>{value?.label || placeholder}</strong>
        {value?.hint && <small>{value.hint}</small>}
        <ChevronsUpDown size={14} />
      </button>
      {open && (
        <div
          className="tt-switch-panel"
          popover="auto"
          ref={panel}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Tab") {
              setOpen(false);
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              dismiss();
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (found[current]) select(found[current]!);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (found.length)
                setCursor(
                  (current + (event.key === "ArrowDown" ? 1 : -1) + found.length) % found.length,
                );
            }
          }}
        >
          <div className="tt-switch-search">
            <SearchField
              ref={input}
              hint="Esc"
              role="combobox"
              autoComplete="off"
              aria-label={search}
              placeholder={search}
              aria-controls={id}
              aria-expanded="true"
              aria-activedescendant={current >= 0 ? id + "-" + current : undefined}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setCursor(0);
              }}
            />
          </div>
          {groups.length > 1 && (
            <div className="tt-switch-providers">
              {["", ...groups].map((name) => (
                <button
                  key={name}
                  type="button"
                  tabIndex={-1}
                  aria-pressed={name === group}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setGroup(name);
                    setCursor(0);
                    input.current?.focus({ preventScroll: true });
                  }}
                >
                  {name && items.find((item) => item.group === name)?.icon}
                  {name || "All"}
                </button>
              ))}
            </div>
          )}
          <div className="tt-switch-list" id={id} role="listbox" aria-label={label}>
            {found.map((item, i) => (
              <button
                type="button"
                tabIndex={-1}
                id={id + "-" + i}
                key={item.key}
                role="option"
                aria-selected={item.key === selected}
                data-current={i === current}
                title={[item.label, item.hint].filter(Boolean).join(" · ")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(item)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.hint && <small>{item.hint}</small>}
                {item.key === selected ? <Check size={14} /> : <i />}
              </button>
            ))}
            {!found.length && <p className="tt-hint">No matches. Try another name.</p>}
          </div>
        </div>
      )}
    </>
  );
}

export const choiceKey = (m: Model) => JSON.stringify([m.instanceId ?? null, m.driver, m.model]);
const provider = (choice: Choice) =>
  [choice.providerName || choice.driver, choice.badge].filter(Boolean).join(" · ");

function Level({ level, count }: { level: number; count: number }) {
  return (
    <span aria-hidden="true" className="tt-strength">
      {Array.from({ length: 4 }, (_, i) => (
        <i key={i} data-lit={i < Math.ceil(((level + 1) * 4) / count)} />
      ))}
    </span>
  );
}

export function ModelSwitch({
  models,
  value,
  change,
  label,
  disabled,
  allowText,
  hideEffort,
  placeholder,
}: {
  models: Choice[];
  value: Model | undefined;
  change: (choice: Choice) => void;
  label: string;
  disabled?: boolean | undefined;
  allowText?: (() => void) | undefined;
  hideEffort?: boolean;
  placeholder?: string;
}) {
  const radioGroup = useId();
  const current = choiceFor(models, value);
  const items: Item[] = models.map((choice) => ({
    key: choiceKey(choice),
    label: choice.name,
    hint: provider(choice),
    keywords: [choice.model, choice.driver].join(" "),
    group: choice.providerName || choice.driver,
    icon: <Mark choice={choice} />,
  }));
  if (allowText)
    items.push({ key: "custom", label: "Enter a model name…", icon: <PencilLine size={15} /> });
  const control = current?.reasoning;
  const active = current?.effort ?? control?.current;
  const levels = control
    ? [
        ...(!control.current
          ? [{ id: "", label: "Default", description: "Use the provider default" }]
          : []),
        ...control.options,
      ]
    : [];
  // Even rows keep every label visible for providers with many effort levels.
  const rows = levels.length > 5 ? Math.ceil(levels.length / 4) : 1;
  return (
    <div className="tt-model-switch">
      <Switcher
        items={items}
        label={label}
        selected={current ? choiceKey(current) : undefined}
        disabled={disabled}
        search="Search models or providers"
        placeholder={
          placeholder ?? (value?.model ? modelName(value) + " · Choose connection" : "Choose model")
        }
        pick={(key) => {
          if (key === "custom") return allowText?.();
          const next = models.find((m) => choiceKey(m) === key);
          if (next) change(current && sameChoice(current, next) ? current : next);
        }}
      />
      {current && levels.length > 0 && !hideEffort && (
        <div className="tt-reasoning">
          <span>Reasoning</span>
          {/* Pradeepsaranbishnoi's Uiverse radio tabs. Each model step owns a unique group. */}
          <div role="radiogroup" aria-label={label + " reasoning effort"} className="tt-levels">
            {Array.from({ length: rows }, (_, row) => {
              const start = Math.ceil((row * levels.length) / rows);
              const options = levels.slice(start, Math.ceil(((row + 1) * levels.length) / rows));
              return (
                <div
                  className="tt-tab-row"
                  key={row}
                  style={{ "--steps": options.length } as CSSProperties}
                >
                  {options.map((option, i) => {
                    const id = radioGroup + "-" + (start + i);
                    return (
                      <Fragment key={option.id}>
                        <input
                          type="radio"
                          name={radioGroup}
                          id={id}
                          data-level={i + 1}
                          value={option.id}
                          disabled={disabled}
                          checked={option.id === (active ?? "")}
                          onChange={() => change({ ...current, effort: option.id || undefined })}
                        />
                        <label
                          className="tt-tab"
                          htmlFor={id}
                          title={option.description || option.label}
                        >
                          <Level level={start + i} count={levels.length} />
                          {option.label}
                        </label>
                      </Fragment>
                    );
                  })}
                  {options.some((o) => o.id === (active ?? "")) && (
                    <span className="tt-glider" aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
