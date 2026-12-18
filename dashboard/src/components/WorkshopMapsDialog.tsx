"use client";

import { useEffect, useRef, useState } from "react";
import type { WorkshopMap } from "@/lib/server";

type Props = {
  maps: WorkshopMap[];
  initialId: string;
  onSave: (id: string, name: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onClose: () => void;
};

/** Add, rename and remove saved Workshop maps. Open for as long as it is mounted. */
export default function WorkshopMapsDialog({ maps, initialId, onSave, onRemove, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const idInput = useRef<HTMLInputElement>(null);
  const [id, setId] = useState(initialId);
  const [name, setName] = useState("");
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

  const existing = maps.find((m) => m.id === id);

  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby="workshop-maps-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id="workshop-maps-title">Saved Workshop maps</h2>

      {maps.length === 0 ? (
        <p className="muted">Nothing saved yet.</p>
      ) : (
        <ul className="saved-maps">
          {maps.map((m) => (
            <li key={m.id}>
              <span className="name">{m.name}</span>
              <span className="mono muted">{m.id}</span>
              <button
                type="button"
                className="danger small"
                aria-label={`Remove ${m.name}`}
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Remove ${m.name} from the saved maps?`)) {
                    attempt(() => onRemove(m.id));
                  }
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
          attempt(async () => {
            await onSave(id, name.trim());
            setId("");
            setName("");
            idInput.current?.focus();
          });
        }}
      >
        <label>
          Workshop ID
          <input
            ref={idInput}
            placeholder="e.g. 123456789"
            inputMode="numeric"
            value={id}
            onChange={(e) => setId(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <label>
          Name
          <input
            placeholder="e.g. Aim Redline"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {existing && <p className="hint">Already saved as “{existing.name}”. Saving renames it.</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="buttons end">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button className="primary" disabled={busy || id.length < 6 || !name.trim()}>
            {existing ? "Rename" : "Add"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
