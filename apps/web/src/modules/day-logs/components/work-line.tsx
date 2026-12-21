// "Working On" — the compulsory free text of every entry.
//   WorkBox  — the textarea of a new row and of "Edit Working on". It GROWS AS
//              YOU TYPE (auto height, no scrollbar, no resize handle). Enter
//              is a newline. 📎 Attach file sits under it, and Ctrl+V of a
//              picture without text adds a screenshot (ADR-341).
//   RowError — the red "Row N: …" line under a row.

import type { DayLogFile } from '@innovic/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import { addPicked, pastedPictures, type PickedFile } from '../lib/files';
import { PickFiles } from './entry-files';

export const WORK_PLACEHOLDER = 'Working on * — work, lunch, meeting, leave…';

/** The Working on box of a new / edited row; `children` go under it. */
export function WorkBox({
  value,
  onChange,
  picked,
  onPicked,
  saved = [],
  onRemoveSaved,
  disabled,
  placeholder = WORK_PLACEHOLDER,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Files not saved yet. */
  picked: readonly PickedFile[];
  onPicked: (next: PickedFile[]) => void;
  /** An edit: the files the entry already holds and keeps. */
  saved?: readonly DayLogFile[];
  onRemoveSaved?: (id: string) => void;
  disabled: boolean;
  placeholder?: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const add = (files: File[]): void => {
    const r = addPicked(picked, saved.length, files);
    setErrors(r.errors);
    if (r.picked.length !== picked.length) onPicked(r.picked);
  };
  const paste = (e: React.ClipboardEvent): void => {
    const names = [...saved.map((f) => f.fileName), ...picked.map((p) => p.file.name)];
    const shots = pastedPictures(e.clipboardData, names);
    if (shots.length === 0) return;
    e.preventDefault();
    add(shots);
  };
  // Grow with the text: auto height, never a scrollbar.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <div className="dl-wcell">
      <textarea
        ref={ref}
        className="innovic-textarea dl-wbox"
        aria-label="Working on"
        rows={3}
        maxLength={2000}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onPaste={paste}
      />
      <PickFiles
        saved={saved}
        picked={picked}
        errors={errors}
        disabled={disabled}
        onAdd={add}
        onRemoveSaved={(id) => {
          setErrors([]);
          onRemoveSaved?.(id);
        }}
        onRemovePicked={(key) => {
          setErrors([]);
          onPicked(picked.filter((p) => p.key !== key));
        }}
      />
      {children}
    </div>
  );
}

/** The red "Row N: …" line, full width under its row. */
export function RowError({ text }: { text: string }): React.JSX.Element {
  return (
    <div role="alert" className="dl-err" style={{ color: 'var(--red2)', fontSize: 'var(--fs-xs)' }}>
      {text}
    </div>
  );
}
