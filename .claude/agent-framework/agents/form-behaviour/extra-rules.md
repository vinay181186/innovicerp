# form-behaviour — cascade rules not yet in CLAUDE.md

These rules exist only here today (the house rule DEPENDENT FIELD SYNCHRONIZATION says only
"A changes → B updates, A clears → B clears"). Owner decision pending: move into CLAUDE.md
(then delete it here) so every agent gets it from one place.

## The shared hook is the one way to do it
- Use `useFieldCascade` / `cascadeField` from `apps/web/src/lib/use-field-cascade.ts`. Never hand-roll the refill inside an `onChange`.
- If the hook is missing a feature the form needs, extend it in a generic way (controller value, resolve function, source → dependent mapping, fields to skip). Never fork a second copy.
- The hook never fetches by itself: pass `resolve` backed by the module's own list/detail hook (a cached master map or a lookup).

## What the cascade must do
- Controller changes → every dependent is refilled from the new source record, replacing the old value.
- Controller cleared or no match → every dependent the match would fill is reset (no half reset).
- Race-safe: a slower, older lookup must never land after a newer selection. Keep the request-id / abort guard; drop stale replies.
- Never overwrite what the user typed: fields the user owns (Qty, manual Rate, remarks) are not dependents. A field that is both auto-filled and typed uses `userEditable` / `keepUserEdits`.
- Edit forms open with saved data: the first run only records the controller value; nothing cascades until the user changes it.
