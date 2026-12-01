# erp-frontend — UI standards not yet in CLAUDE.md

These rules exist only here today. Owner decision pending: move each into CLAUDE.md
(then delete it here) so every agent gets it from one place.

## Universal search on every list
- Search covers every column the user can see, including joined text (customer, vendor, item code, part name, machine). Case-insensitive and partial.
- Existing filters keep working; search narrows within them.
- Use the search built into `ListHeader` (`@/ui/layout`, shared `SearchInput`); a list with its own server search passes `searchSlot`. Never hand-roll another debounce block.
- Reference: `apps/web/src/modules/sales-orders/routes/list.tsx` — term in the `search` URL param, debounced with `replace: true`, page reset to 1.
- If a list searches server-side, missing columns are erp-backend's job: report them, never filter a partial page in the browser.
- The placeholder names the columns ("Search code, customer, client PO…").

## Header chrome — fix it in the shell, never on the page
- `#topbar`, `#breadcrumbs`, `#pagetabs` (innovic-theme.css, rendered by routes/_authenticated.tsx) read as one surface: no gap, no double border, the existing header background edge to edge.
- Breadcrumbs, tabs, title and actions line up with `#content` padding on every page.
- Never a page-local fix (negative margin, painted div, sticky hack). The shared files are SOLE-AGENT only — otherwise report the exact edit.
- A header change touches every screen: name the pages to eyeball, including one narrow-width page.

## Audit as you go — and change nothing else
- On a page you touch, check search, header and alignment against the standards. Bring it up to standard and say so.
- Preserve everything else exactly: design, behaviour, every permission gate, every filter and its default. A migration that drops a filter or a permission check is a failed migration — revert and report.
- Never leave a page half-migrated; if it needs a contract or backend change, leave it working and report under COULD NOT DO.
- Reference implementation for look and behaviour: the SO list, detail and create pages.
