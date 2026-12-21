// Person page (Team Day Logs → a name, ADR-255): ONE person, ONE day.
// Header: ← Team Day Logs (← Pending Entries when opened from there), the name, the department, a date box (max today;
// opens on the team date, else today) and Print / Export. Then the day's
// entries on the FIT table: Sr No · Log Date · Log Time · Start Time · Stop Time
// · Working Hours · Entry Rev No · Entry Rev Date · Entry Rev Time · Working On (one line). The
// three Entry Rev columns are a Super Admin's only (the server sends them null
// to anyone else). Anyone else (a Dept Admin, or a team mate a Super Admin
// paired on Teams Config) sees SO / JWSO there instead, as on My Day Log
// (owner 2026-10-30) — read-only: no ⋯, no add, no replies. ▸ opens, for a Super Admin, every saved version of the
// entry — one Entry Rev per changed save of Working On, Start Time, Stop Time
// or SO / JWSO (ADR-256) — with what changed (LEFT) and the replies with
// Send reply (RIGHT); for anyone else the full text only. Search (Working On, SO / JWSO — and every earlier
// Entry Rev's Working On for a Super Admin) and the ADR-200 Sort & Filter ▾
// run in the browser: the whole day is loaded. A Super Admin also gets, on a row,
// a ✎ n badge and, when opened, the Working On box with one line per edit
// (Option I). A blank day: "Not entered" and the replies on the day itself.
// Print (ADR-288, owner 2026-11-07), read again at the click: a Super Admin gets the
// History PDF of this date; anyone else the same layout without the edit history,
// which only a Super Admin may read. Print is always the whole day; CSV / Excel
// hold the entries shown after the search and the ▾ filters (ADR-336). Files
// (ADR-341): 📎 n on the row, buttons when opened, for everyone who sees the entry.

import type { DayLogPersonDay, DayLogPersonDayEntry } from '@innovic/shared';
import { fmt12, fmtDuration } from '@innovic/shared';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { matchesSearchTerm, normalizeSearchTerm } from '@/components/shared/search-match';
import { DataTable, type DataTableColumn, useTableView } from '@/ui/data';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { Banner } from '@/ui/feedback';
import { Input } from '@/ui/forms';
import { PageState } from '@/ui/layout';
import { runPrint } from '@/lib/print/preview-host';
import { dayLogDayQuery, dayLogFileUrls, usePersonDay } from '../api';
import { personDayTable, fileSlug } from '../lib/export';
import { fmtDate } from '@/lib/date';
import { errText, firstName, istStamp } from '../lib/format';
import { filterWords } from '../lib/print-day-log';
import { loadPrintPictures } from '../lib/print-files';
import { dayLogFileName, printDayLog } from '../lib/print-my-day-log';
import { sortEntries } from '../lib/sheet';
import { printHistoryAtClick, readCompany } from './day-log-history';
import { EntryFiles, FilesMark } from './entry-files';
import { EntrySearch } from './entry-search';
import { logColumns } from './log-columns';
import { DayReplies, PersonReplies } from './person-replies';
import { PersonRevisions, WorkingOnBox } from './person-revisions';
import { PrintExportTools } from './print-export-tools';
import '../day-log-sheet.css';

type Entry = DayLogPersonDayEntry;

const REV_IDS = ['entryRevNo', 'entryRevDate', 'entryRevTime'];
/** Shown to anyone but a Super Admin, in the Entry Rev columns' place. */
const ORDER_ID = 'order';

export function personDayColumns(): DataTableColumn<Entry>[] {
  const revAt = (r: Entry) => (r.entryRevNo ? istStamp(r.entryRevisedAt) : null);
  return [
    { id: 'srNo', header: 'Sr No', kind: 'code', className: 'mono', render: (r) => r.srNo },
    ...logColumns<Entry>(),
    {
      id: 'start',
      header: 'Start Time',
      kind: 'date',
      className: 'mono',
      render: (r) => fmt12(r.fromTime),
      filterValue: (r) => r.fromTime,
    },
    {
      id: 'stop',
      header: 'Stop Time',
      kind: 'date',
      className: 'mono',
      render: (r) => fmt12(r.toTime),
      filterValue: (r) => r.toTime,
    },
    {
      id: 'hours',
      header: 'Working Hours',
      kind: 'num',
      align: 'right',
      className: 'mono fw-700',
      render: (r) => fmtDuration(r.minutes),
      filterValue: (r) => r.minutes,
    },
    {
      id: ORDER_ID,
      header: 'SO / JWSO',
      kind: 'code',
      className: 'td-code',
      render: (r) => r.order?.code ?? '—',
      filterValue: (r) => r.order?.code ?? '',
    },
    {
      id: 'entryRevNo',
      header: 'Entry Rev No',
      kind: 'num',
      align: 'right',
      className: 'mono',
      render: (r) => r.entryRevNo ?? '—',
      filterValue: (r) => r.entryRevNo,
    },
    {
      id: 'entryRevDate',
      header: 'Entry Rev Date',
      kind: 'date',
      className: 'mono',
      render: (r) => revAt(r)?.date ?? '—',
      filterValue: (r) => (r.entryRevNo ? r.entryRevisedAt : null),
    },
    {
      id: 'entryRevTime',
      header: 'Entry Rev Time',
      kind: 'date',
      className: 'mono',
      render: (r) => revAt(r)?.time ?? '—',
    },
    {
      id: 'work',
      header: 'Working On',
      kind: 'text',
      align: 'left',
      ellipsis: true,
      title: (r) => r.description,
      filterValue: (r) => r.description,
      render: (r) => (
        <>
          {r.replies.length ? (
            <span
              className="dl-rc"
              title={`${r.replies.length} repl${r.replies.length > 1 ? 'ies' : 'y'}`}
            >
              💬{r.replies.length}{' '}
            </span>
          ) : null}
          {r.entryRevNo ? (
            <span className="badge b-blue dl-editcount" title={`Edited ${r.entryRevNo} times`}>
              ✎ {r.entryRevNo}
            </span>
          ) : null}
          <FilesMark files={r.files} />
          {r.description}
        </>
      ),
    },
  ];
}

function PersonExpand({ r, p }: { r: Entry; p: DayLogPersonDay }): React.JSX.Element {
  if (!p.isSuperAdmin) {
    return (
      <div className="dl-expand">
        <span className="dl-xl">Working On</span>
        <div className="dl-full">{r.description}</div>
        <EntryFiles files={r.files} />
      </div>
    );
  }
  return (
    <div className="dl-expand">
      <WorkingOnBox description={r.description} revisions={r.revisions} />
      <EntryFiles files={r.files} />
      {/* A Super Admin's own day: the versions only — nobody replies to themself. */}
      {p.canReply ? (
        <div className="dl-panes">
          <PersonRevisions revisions={r.revisions} />
          <PersonReplies
            entryId={r.id}
            replies={r.replies}
            first={firstName(p.userName)}
            goesToInbox={p.replyGoesToInbox}
          />
        </div>
      ) : (
        <PersonRevisions revisions={r.revisions} />
      )}
    </div>
  );
}

function printPerson(qc: QueryClient, p: DayLogPersonDay): boolean {
  const { userId, userName, date } = p;
  if (p.isSuperAdmin) {
    printHistoryAtClick(qc, { userId, from: date, to: date }, userName);
    return true;
  }
  const fileName = dayLogFileName(userName, date);
  void runPrint('preview', { title: 'Day Log', fileName }, async () => {
    const [day, company] = await Promise.all([
      qc.fetchQuery({ ...dayLogDayQuery({ userId, date }), staleTime: 0 }),
      readCompany(qc),
    ]);
    // Something may have gone since the screen last read; never an empty sheet.
    if (day.entries.length === 0) throw new Error(`Nothing logged on ${fmtDate(date)}.`);
    const files = day.entries.flatMap((e) => e.files);
    const pictures = await loadPrintPictures(files, dayLogFileUrls);
    return () => printDayLog(day, company, pictures);
  });
  return true;
}

export function PersonDayLogs({
  userId,
  date,
  onDate,
  backLabel,
  onBack,
}: {
  userId: string;
  /** ?date= — the team date the page was opened from; none = today. */
  date: string | undefined;
  onDate: (d: string) => void;
  /** The back button's words: where it goes. */
  backLabel: string;
  onBack: () => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const query = usePersonDay(userId, date);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [term, setTerm] = useState('');
  const view = useTableView<Entry>();
  const p = query.data;
  if (!p) {
    return query.isError ? (
      <PageState
        state="error"
        message={errText(query.error, "Could not load this person's day.")}
      />
    ) : (
      <PageState state="loading" />
    );
  }

  const rows = sortEntries(p.entries);
  const needle = normalizeSearchTerm(term);
  const shown = needle
    ? rows.filter((r) =>
        matchesSearchTerm(
          [r.description, r.order?.code, ...r.revisions.map((v) => v.description)],
          needle,
        ),
      )
    : rows;
  const cols = personDayColumns().filter((c) =>
    p.isSuperAdmin ? c.id !== ORDER_ID : !REV_IDS.includes(c.id ?? ''),
  );
  const toggle = (id: string): void =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const goDate = (d: string): void => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= p.today && d !== p.date) {
      setOpen(new Set());
      onDate(d);
    }
  };

  return (
    <div>
      <div className="dl-toolbar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          {backLabel}
        </button>
        <span className="section-hdr dl-name">{p.userName}</span>
        {p.deptLabel ? <span className="text3">{p.deptLabel}</span> : null}
        <Input
          type="date"
          mono
          fieldWidth="md"
          aria-label="Day"
          max={p.today}
          value={p.date}
          onChange={(e) => goDate(e.target.value)}
        />
        {p.notEntered ? <span className="badge b-orange">Not entered</span> : null}
        <span style={{ flex: 1 }} />
        <PrintExportTools
          table={() => personDayTable(p, view.current?.rows ?? shown)}
          disabled={p.entries.length === 0}
          filter={() => filterWords(term, view.current?.filterText)}
          fileName={`day-log-${fileSlug(p.userName)}-${p.date}`}
          sheetName="Day Log"
          onPrint={() => printPerson(qc, p)}
        />
      </div>
      {query.isError ? <Banner tone="error">{errText(query.error)}</Banner> : null}
      <EntrySearch
        value={term}
        onChange={setTerm}
        placeholder={
          p.isSuperAdmin
            ? 'Search Working On (every Entry Rev), SO / JWSO…'
            : 'Search Working On, SO / JWSO…'
        }
        shown={shown.length}
        total={rows.length}
      />
      <DataTable<Entry>
        tableKey={TABLE_KEYS.personDayLog}
        wrapClassName="dl-fit"
        columns={cols}
        rows={shown}
        viewRef={view}
        empty={needle ? 'No entries match.' : `Nothing logged on ${fmtDate(p.date)}.`}
        wholeRowClick
        onRowClick={(r) => toggle(r.id)}
        onToggleExpanded={(r) => toggle(r.id)}
        renderExpanded={(r) => (open.has(r.id) ? <PersonExpand r={r} p={p} /> : null)}
      />
      {p.canReplyDay || p.dayReplies.length > 0 ? (
        <div className="dl-daypane">
          <DayReplies key={p.date} p={p} />
        </div>
      ) : null}
    </div>
  );
}
