"use client";

import { useEffect, useRef, useState } from "react";
import CommandField from "@/components/CommandField";
import { configProblem, parseCommands, type SavedConfig } from "@/lib/server";

type Props = {
  configs: SavedConfig[];
  onSave: (config: SavedConfig, previous?: string) => Promise<void>;
  onRemove: (name: string) => Promise<void>;
  onClose: () => void;
};

/** Add, edit and remove saved configs. Open for as long as it is mounted. */
export default function ConfigsDialog({ configs, onSave, onRemove, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  // The saved config being edited, or null while writing a new one.
  const [editing, setEditing] = useState<SavedConfig | null>(null);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function show(config: SavedConfig | null) {
    setEditing(config);
    setName(config?.name ?? "");
    setText(config?.commands.join("\n") ?? "");
    setError("");
    nameInput.current?.focus();
  }

  const changed = name !== (editing?.name ?? "") || text !== (editing?.commands.join("\n") ?? "");
  const mayDiscard = () => !changed || window.confirm("Discard your unsaved changes?");
  const close = () => {
    if (mayDiscard()) onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="dialog large"
      aria-labelledby="configs-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="configs-title">Saved configs</h2>

      {configs.length === 0 ? (
        <p className="muted">Nothing saved yet.</p>
      ) : (
        <ul className="saved-list">
          {configs.map((c) => (
            <li key={c.name}>
              <span className="name">{c.name}</span>
              <span className="muted">
                {c.commands.length} {c.commands.length === 1 ? "command" : "commands"}
              </span>
              <button
                type="button"
                className="small"
                aria-label={`Edit ${c.name}`}
                disabled={busy}
                onClick={() => {
                  if (mayDiscard()) show(c);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="danger small"
                aria-label={`Remove ${c.name}`}
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Remove the config ${c.name}?`)) return;
                  attempt(async () => {
                    await onRemove(c.name);
                    if (editing?.name === c.name) show(null);
                  });
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const commands = parseCommands(text);
          const problem = configProblem(commands);
          if (problem) {
            setError(problem);
            return;
          }
          attempt(async () => {
            await onSave({ name: name.trim(), commands }, editing?.name);
            show(null);
          });
        }}
      >
        <h3>{editing ? `Edit ${editing.name}` : "New config"}</h3>
        <label>
          Name
          <input
            ref={nameInput}
            placeholder="e.g. 1v1 Practice"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="field">
          <span>Commands, one per line. They run from top to bottom.</span>
          <CommandField
            multiline
            label="Commands, one per line"
            placeholder={"mp_freezetime 1\nmp_roundtime 60\nmp_restartgame 1"}
            value={text}
            onChange={setText}
          />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="buttons end">
          {editing && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (mayDiscard()) show(null);
              }}
            >
              Cancel edit
            </button>
          )}
          <button type="button" onClick={close}>
            Close
          </button>
          <button className="primary" disabled={busy || !name.trim() || !text.trim()}>
            {editing ? "Save" : "Add"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
