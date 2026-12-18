"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

type Command = { name: string; help?: string; cheat?: boolean };

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** A text area with one command per line, instead of a single-line input. */
  multiline?: boolean;
  placeholder?: string;
  disabled?: boolean;
  label?: string;
};

const MIN_CHARS = 2;

// Loaded once, the first time a command field is used.
let loading: Promise<Command[]> | null = null;
function loadCommands(): Promise<Command[]> {
  loading ??= import("@/lib/commands.json").then(
    (m) => m.default as Command[],
    (err) => {
      loading = null; // try again next time
      throw err;
    },
  );
  return loading;
}

/** The command name being typed at the caret: where it starts, and its text. */
function wordAt(text: string, caret: number) {
  const before = text.slice(0, caret);
  // A command starts on a new line or after ";".
  const commandStart = Math.max(before.lastIndexOf("\n"), before.lastIndexOf(";")) + 1;
  const typed = before.slice(commandStart).trimStart();
  return { start: caret - typed.length, typed };
}

/** Every command containing the text. Best first: starts with it, then a word starts with it. */
function search(commands: Command[], text: string): Command[] {
  const query = text.toLowerCase();
  const groups: Command[][] = [[], [], []];
  for (const command of commands) {
    const name = command.name.toLowerCase();
    if (name.startsWith(query)) groups[0].push(command);
    else if (name.includes(`_${query}`)) groups[1].push(command);
    else if (name.includes(query)) groups[2].push(command);
  }
  return groups.flat();
}

function Highlighted({ name, query }: { name: string; query: string }) {
  const at = name.toLowerCase().indexOf(query.toLowerCase());
  if (at === -1) return name;
  return (
    <>
      {name.slice(0, at)}
      <mark>{name.slice(at, at + query.length)}</mark>
      {name.slice(at + query.length)}
    </>
  );
}

/** Text field for console commands that suggests command names while typing. */
export default function CommandField({
  value,
  onChange,
  multiline = false,
  placeholder,
  disabled,
  label,
}: Props) {
  const listId = useId();
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nextCaret = useRef<number | null>(null);
  const [commands, setCommands] = useState<Command[]>([]);
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // -1: nothing picked with the arrow keys

  const { start, typed } = wordAt(value, caret);
  const matches = useMemo(
    () => (typed.length >= MIN_CHARS && !/\s/.test(typed) ? search(commands, typed) : []),
    [commands, typed],
  );
  const visible = open && !disabled && matches.length > 0;

  // After filling in a command, put the caret behind it.
  useEffect(() => {
    if (nextCaret.current === null) return;
    field.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [value]);

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function fillIn(command: Command) {
    // Replace the whole word, also the part behind the caret.
    const rest = value.slice(caret).replace(/^[^\s;]+/, "");
    const filled = `${value.slice(0, start)}${command.name}${/^[ \t]/.test(rest) ? "" : " "}`;
    const end = filled.length;
    nextCaret.current = end;
    onChange(filled + rest);
    setCaret(end);
    setOpen(false);
    setActive(-1);
    field.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!visible || e.nativeEvent.isComposing) return;
    const count = matches.length;
    if (e.key === "ArrowDown") setActive((active + 1) % count);
    else if (e.key === "ArrowUp") setActive(active <= 0 ? count - 1 : active - 1);
    else if (e.key === "Tab" && !e.shiftKey) fillIn(matches[Math.max(active, 0)]);
    else if (e.key === "Enter" && active >= 0) fillIn(matches[active]);
    else if (e.key === "Escape") setOpen(false);
    else return;
    e.preventDefault();
  }

  const props = {
    ref: field,
    className: "mono",
    value,
    placeholder,
    disabled,
    spellCheck: false,
    autoComplete: "off",
    autoCapitalize: "off",
    role: "combobox",
    "aria-label": label,
    "aria-autocomplete": "list" as const,
    "aria-expanded": visible,
    "aria-controls": listId,
    "aria-activedescendant": visible && active >= 0 ? `${listId}-${active}` : undefined,
    onKeyDown,
    onFocus: () => {
      // Without the list the field still works, just without suggestions.
      loadCommands().then(setCommands, () => {});
    },
    onBlur: () => setOpen(false),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value);
      setCaret(e.target.selectionStart ?? e.target.value.length);
      setOpen(true);
      setActive(-1);
    },
    // The caret moved without typing: the suggestions no longer fit.
    onSelect: (e: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const position = e.currentTarget.selectionStart ?? 0;
      if (position === caret) return;
      setCaret(position);
      setOpen(false);
    },
  };

  return (
    <div className={`command-field ${multiline ? "multiline" : ""}`}>
      {multiline ? <textarea rows={8} {...props} /> : <input {...props} />}
      {multiline && !visible && (
        // Always there, so the buttons below don't move when the list closes.
        <div className="suggestions">
          <p>Type part of a command to find it, e.g. freeze.</p>
        </div>
      )}
      {visible && (
        <div className="suggestions">
          <ul id={listId} ref={list} role="listbox" aria-label="Matching commands">
            {matches.map((command, i) => (
              <li
                key={command.name}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // Not onClick: the field would lose focus and close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (e.button === 0) fillIn(command);
                }}
              >
                <span className="mono">
                  <Highlighted name={command.name} query={typed} />
                </span>
                {command.cheat && <span className="tag">needs sv_cheats 1</span>}
                {command.help && <span className="help">{command.help}</span>}
              </li>
            ))}
          </ul>
          <p>
            {matches.length} {matches.length === 1 ? "match" : "matches"} · ↑↓ pick · Tab fill in ·
            Esc close
          </p>
        </div>
      )}
    </div>
  );
}
