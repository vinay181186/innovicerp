// Item Issue Register (PL-II-1) — daily-use consumable register.
// Mirrors legacy renderIssueRegister (HTML L23874) + addIssue (L23914).
//
// PHASE 4 GROUP 5 — migrated off the legacy plain `.innovic-table` onto the
// ruled sheet, with modules/invoices/routes/list.tsx and
// modules/clients/routes/list.tsx as the reference. The composition is the
// canonical one and nothing else:
//
//   <TabStrip>              📋 Item Issues | 🔧 Tool Issues
//   <ListHeader>            title · count · SearchInput · primary
//   <Panel><DataTable>      THE ruled sheet — loading + empty are its own states
//   <ListFooter>            Showing 26–50 of 312 · Prev / Page n / Next · 💡 hint
//   <PageState>             no-access and load failure
//   <Modal>                 + New Issue
//
// Everything this file used to draw by hand — the tab strip, the section header,
// the search box, the <table>/<thead>, the colSpan empty row, the loading and
// error blocks, the no-access `.empty-state` div, the count line, the Prev/Next
// pager, the overlay + `.modal` markup, the raw `.form-grid`/`.innovic-input`
// fields and the hand-rolled item dropdown — now comes from ui/. What is left is
// the DATA and the RULES.
//
// WHAT DID NOT CHANGE: the route and its `?tab` / `?search` deep-link schema,
// the once-only seeding of the local search box from that landing, the 25-row
// server page, the un-debounced search straight into the query, "typing resets
// to page 1", the `issue_create` gate (view hides the page, entry shows + New
// Issue), the Tool Issues tab (a separate component under its own
// `toolissue_create` key, untouched), and the modal's own validation in its own
// words.
//
// PAGER, NOT SCROLL COUNT: this is an unbounded register — one row per issue
// ever posted — so it keeps Prev/Next, exactly the pager it drew by hand.
// The page number stays in LOCAL state rather than moving into the URL: the
// route's validateSearch is deliberately unchanged, and adding `page` to it
// would change what a link to this screen means.

import {
  type CreateStoreIssueInput,
  STORE_ISSUE_REF_TYPES,
  type StoreIssueListItem,
  type StoreIssueRefType,
} from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { todayLocal } from '@/lib/date';
import { ToolIssueRegisterView } from '@/modules/tool-issues/components/tool-issue-register-view';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Button } from '@/ui/core';
import { DataTable, Panel, type DataTableColumn } from '@/ui/data';
import { Banner, Modal } from '@/ui/feedback';
import { FormField, FormGrid, Input, SearchableSelect, Select } from '@/ui/forms';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { TabStrip } from '@/ui/navigation';
import { useItemsList } from '../../items/api';
import { useCreateStoreIssue, useNextStoreIssueCode, useStoreIssuesList } from '../api';

const PAGE_SIZE = 25;

const TABS = [
  { key: 'items', label: '📋 Item Issues' },
  { key: 'tools', label: '🔧 Tool Issues' },
];

// Deep-link seed for Global Search (no detail page here): `?tab=tools&search=
// TIS-00003` opens the Tool Issues tab with its box pre-filled. Read ONCE into
// the local state below — tab clicks and typing stay local, never navigate.
const searchSchema = z.object({
  tab: z.enum(['items', 'tools']).optional(),
  search: z.string().optional(),
});

export const storeIssuesListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'issue-register',
  validateSearch: (search) => searchSchema.parse(search),
  component: StoreIssuesListPage,
});

function StoreIssuesListPage(): React.JSX.Element {
  const routeSearch = storeIssuesListRoute.useSearch();
  const [tab, setTab] = useState<'items' | 'tools'>(() => routeSearch.tab ?? 'items');
  // Seed this tab's box only when the landing targets it; a `?tab=tools`
  // landing must not pre-fill the Items box with a tool-issue code.
  const [search, setSearch] = useState(() =>
    (routeSearch.tab ?? 'items') === 'items' ? (routeSearch.search ?? '') : '',
  );
  const [page, setPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  // Tier-driven, per department (Store). Was `role === admin || manager`, which
  // let any manager in any department post a stock issue and locked out the
  // L2 storekeeper whose job this is. This gate covers the Item Issues tab
  // only — the Tool Issues tab hits a different endpoint under a different key
  // (`toolissue_create`) and carries its own create control inside
  // `tool-issues/components/tool-issue-register-view.tsx`, still on the old
  // role check. The server-side `toolissue_create` guard is in place either way.
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'issue_create');

  const { data, isLoading, isFetching, isError, error } = useStoreIssuesList({
    search: search.trim() || undefined,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });

  // Widths are `%` and sum to 100 — there is no Action column on this register
  // (an issue has no detail page and is never edited), so the ten data columns
  // carry the whole width and the sheet never scrolls sideways. Centred by the
  // standard; the three name columns are left-aligned so they share one edge,
  // and every free-text column ellipsizes with the full value on hover.
  const columns = useMemo<DataTableColumn<StoreIssueListItem>[]>(
    () => [
      {
        header: 'Issue No.',
        width: '9%',
        className: 'td-code',
        nowrap: true,
        render: (iss) => <span style={{ color: 'var(--cyan)' }}>{iss.code}</span>,
      },
      {
        header: 'Issue Date',
        width: '8%',
        className: 'mono text2',
        nowrap: true,
        key: 'issueDate',
      },
      {
        header: 'Item Code',
        width: '11%',
        className: 'td-code',
        nowrap: true,
        // The item code is the main thing on the row: mono 700 (from .td-code
        // inside the sheet) in the item-code purple, never the faint --text3.
        render: (iss) => (
          <span style={{ color: 'var(--purple)' }}>{iss.itemCode ?? iss.itemCodeText ?? '—'}</span>
        ),
      },
      {
        header: 'Item Name',
        width: '14%',
        align: 'left',
        className: 'fw-700',
        ellipsis: true,
        render: (iss) => iss.itemName || '—',
        title: (iss) => iss.itemName ?? '',
      },
      {
        header: 'Issue Qty',
        width: '6%',
        className: 'mono fw-700',
        nowrap: true,
        key: 'qty',
      },
      {
        header: 'Issued To',
        width: '11%',
        align: 'left',
        ellipsis: true,
        render: (iss) => iss.issuedTo || '—',
        title: (iss) => iss.issuedTo ?? '',
      },
      {
        header: 'Reference',
        width: '11%',
        className: 'mono',
        ellipsis: true,
        render: (iss) => (
          <span
            style={{ color: 'var(--purple)' }}
          >{`${iss.refType ?? ''} ${iss.refNo || '—'}`}</span>
        ),
        title: (iss) => `${iss.refType ?? ''} ${iss.refNo ?? ''}`.trim(),
      },
      {
        header: 'Purpose',
        width: '10%',
        className: 'text3',
        ellipsis: true,
        render: (iss) => iss.purpose || '—',
        title: (iss) => iss.purpose ?? '',
      },
      {
        header: 'Remarks',
        width: '10%',
        className: 'text3',
        ellipsis: true,
        render: (iss) => iss.remarks || '—',
        title: (iss) => iss.remarks ?? '',
      },
      {
        header: 'Issued By',
        width: '10%',
        align: 'left',
        ellipsis: true,
        render: (iss) => iss.issuedByName || '—',
        title: (iss) => iss.issuedByName ?? '',
      },
    ],
    [],
  );

  // "Hide page" (Access Control → Config): once access has loaded, a user whose
  // VIEW was removed for this page sees the no-access panel, not the page. `eff`
  // is undefined only while access loads — don't block then, or every legitimate
  // user flashes this panel on cold load. PageState's own wording is the exact
  // sentence this screen used to spell out for itself.
  if (eff && !perms.view) {
    return <PageState as="page" state="noaccess" />;
  }

  return (
    <div>
      <TabStrip
        label="Issue register type"
        tabs={TABS}
        activeKey={tab}
        onChange={(k) => setTab(k === 'tools' ? 'tools' : 'items')}
      />

      {tab === 'tools' ? (
        // key: a new ?search landing while already on this page remounts the
        // view so it re-seeds; nothing else changes the key.
        <ToolIssueRegisterView key={routeSearch.search ?? ''} initialSearch={routeSearch.search} />
      ) : (
        <>
          <ListHeader
            icon="📋"
            title="Item Issue Register"
            count={data?.total}
            noun="issue"
            search={search}
            onSearch={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder="Search issue, item, JC…"
            updating={!isLoading && isFetching}
            primary={
              perms.entry ? (
                <Button variant="primary" onClick={() => setShowModal(true)}>
                  + New Issue
                </Button>
              ) : null
            }
          />

          {isError ? (
            <PageState
              state="error"
              message={error instanceof Error ? error.message : 'Failed to load issues'}
            />
          ) : (
            <Panel bodyPadding="none">
              <DataTable
                columns={columns}
                rows={data?.items ?? []}
                loading={isLoading}
                rowKey={(iss) => iss.id}
                emptyText="No issues recorded — click + New Issue"
              />
            </Panel>
          )}

          {data ? (
            <ListFooter
              total={data.total}
              noun="issue"
              // Unbounded register: `page` switches the footer to the Prev/Next
              // pager, the same one this screen drew by hand.
              page={page}
              pageSize={PAGE_SIZE}
              onPage={setPage}
              hint={
                <>
                  Item Issue Register tracks material/consumables issued from Store. Stock is
                  auto-deducted. For returnable tools, use the{' '}
                  <button
                    type="button"
                    onClick={() => setTab('tools')}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      color: 'var(--cyan)',
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      font: 'inherit',
                    }}
                  >
                    🔧 Tool Issues
                  </button>{' '}
                  tab.
                </>
              }
            />
          ) : null}

          {showModal && perms.entry ? <NewIssueModal onClose={() => setShowModal(false)} /> : null}
        </>
      )}
    </div>
  );
}

function NewIssueModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [date, setDate] = useState(todayLocal());
  const [itemId, setItemId] = useState<string | null>(null);
  const [qty, setQty] = useState('');
  const [issuedTo, setIssuedTo] = useState('');
  const [refType, setRefType] = useState<StoreIssueRefType>('Job Card');
  const [refNo, setRefNo] = useState('');
  const [purpose, setPurpose] = useState('');
  const [remarks, setRemarks] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const createMut = useCreateStoreIssue();
  const { data: next } = useNextStoreIssueCode();
  const {
    data: itemsData,
    isLoading: itemsLoading,
    isFetching: itemsFetching,
  } = useItemsList({
    search: itemSearch.trim() || undefined,
    limit: 50,
    offset: 0,
  });

  // The picker is the shared SearchableSelect over the SAME server-searched page
  // the hand-rolled dropdown read: `onSearch` feeds the hook's ?search= param,
  // so the candidate set is unchanged.
  const options = useMemo(
    () => (itemsData?.items ?? []).map((it) => ({ id: it.id, code: it.code, name: it.name })),
    [itemsData],
  );

  const onSave = (): void => {
    setErr(null);
    if (!itemId) {
      setErr('Select an item');
      return;
    }
    const q = Number(qty);
    if (!Number.isFinite(q) || q <= 0) {
      setErr('Qty must be ≥ 1');
      return;
    }
    if (!issuedTo.trim()) {
      setErr('Enter who this is issued to');
      return;
    }
    const input: CreateStoreIssueInput = {
      issueDate: date,
      itemId,
      qty: q,
      issuedTo: issuedTo.trim(),
      refType,
    };
    if (refNo.trim()) input.refNo = refNo.trim();
    if (purpose.trim()) input.purpose = purpose.trim();
    if (remarks.trim()) input.remarks = remarks.trim();
    createMut.mutate(input, {
      onSuccess: () => onClose(),
      onError: (e) => setErr(e instanceof Error ? e.message : 'Failed to create issue'),
    });
  };

  return (
    <Modal
      title="📋 New Item Issue"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onSave} loading={createMut.isPending}>
            {createMut.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <FormGrid>
        <FormField label="Issue No." size="sm" htmlFor="ni-code">
          <Input id="ni-code" mono value={next?.code ?? '(auto on save)'} readOnly />
        </FormField>

        <FormField label="Issue Date" size="sm" htmlFor="ni-date">
          <Input
            id="ni-date"
            type="date"
            mono
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </FormField>

        <FormField
          label="Item"
          required
          size="lg"
          htmlFor="ni-item"
          help="Type to search from Item Master"
        >
          <SearchableSelect
            id="ni-item"
            value={itemId}
            onChange={setItemId}
            options={options}
            onSearch={setItemSearch}
            loading={itemsLoading || itemsFetching}
            placeholder="🔍 Type item code or name…"
          />
        </FormField>

        <FormField label="Qty to Issue" required size="sm" htmlFor="ni-qty">
          <Input
            id="ni-qty"
            type="number"
            min={1}
            mono
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0"
          />
        </FormField>

        <FormField label="Issued To" required size="lg" htmlFor="ni-issued-to">
          <Input
            id="ni-issued-to"
            value={issuedTo}
            onChange={(e) => setIssuedTo(e.target.value)}
            placeholder="Person / Dept / Machine"
          />
        </FormField>

        <FormField label="Reference Type" size="md" htmlFor="ni-ref-type">
          <Select
            id="ni-ref-type"
            value={refType}
            onChange={(e) => setRefType(e.target.value as StoreIssueRefType)}
            options={STORE_ISSUE_REF_TYPES.map((t) => ({ value: t, label: t }))}
          />
        </FormField>

        <FormField label="Reference No." size="md" htmlFor="ni-ref-no">
          <Input
            id="ni-ref-no"
            value={refNo}
            onChange={(e) => setRefNo(e.target.value)}
            placeholder="e.g. JC-00001, SO-001"
          />
        </FormField>

        <FormField label="Purpose" size="md" htmlFor="ni-purpose">
          <Input
            id="ni-purpose"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Manufacturing / Testing / Repair"
          />
        </FormField>

        <FormField label="Remarks" size="full" htmlFor="ni-remarks">
          <Input
            id="ni-remarks"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Additional notes"
          />
        </FormField>
      </FormGrid>
      {err ? (
        <Banner tone="error" role="alert" flush>
          {err}
        </Banner>
      ) : null}
    </Modal>
  );
}
