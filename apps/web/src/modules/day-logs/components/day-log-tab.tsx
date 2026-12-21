// "My Day Log" tab of the Task Board (owner final 2026-10-27, ADR-255).
// One day of the signed-in user: a date box (max today) + Today (+ Holidays
// for whoever manages them, Print / Export), ONE summary strip (Working hours
// · First start · Last stop · Entries — server figures) and the sheet (saved
// entries on the FIT table, "+ Add entry" under it — day-sheet.tsx). `line` (?line=) opens and scrolls to one entry.
//
// Every write follows the SERVER's canWrite, never useCanWrite(): a
// view-only L1 user still logs their own day. Any day up to today takes
// new rows, in any order (ADR-266).
//
// Typed work on this day — new rows or an open edit form (useReportDayDirty) —
// is guarded by lib/exit-guard: EVERY way to another day or page (date box,
// Today, the pending banner, Task Board tabs, menu links, Back) asks "Leave this
// day?"; Cancel keeps it all. Moving within the same day (?line=) never asks.

import { leaveText } from '@innovic/shared';
import { useCallback, useEffect, useState } from 'react';
import { useLeaveGuard } from '@/lib/exit-guard';
import { runPrint } from '@/lib/print/preview-host';
import { Banner, ConfirmDialog } from '@/ui/feedback';
import { Input } from '@/ui/forms';
import { PageState } from '@/ui/layout';
import { dayLogFileUrls, useDayLog, useDayLogAccess, type DayQuery } from '../api';
import { dayTable, fileSlug } from '../lib/export';
import { errText, liveNowMin } from '../lib/format';
import { loadPrintPictures } from '../lib/print-files';
import { dayLogFileName, printDayLog } from '../lib/print-my-day-log';
import { DayDirtyReport } from './day-dirty';
import { DaySummaryStrip } from './day-header';
import { DaySheet } from './day-sheet';
import { HolidaysModal } from './holidays-modal';
import { PersonalLeaveModal } from './personal-leave-modal';
import { PrintExportTools } from './print-export-tools';

export function DayLogTab({
  date,
  line,
  onDate,
}: {
  date: string | undefined;
  /** ?line= — the entry to open and scroll to. */
  line: string | undefined;
  onDate: (d: string | undefined) => void;
}): React.JSX.Element {
  const q: DayQuery = { date };
  const query = useDayLog(q);
  const access = useDayLogAccess();
  const [holidays, setHolidays] = useState(false);
  const [leave, setLeave] = useState(false);
  // What holds typed, unsaved work: the new rows, each open edit form.
  const [dirtyParts, setDirtyParts] = useState<ReadonlySet<string>>(() => new Set());
  const reportDirty = useCallback((part: string, isDirty: boolean) => {
    setDirtyParts((s) => {
      if (s.has(part) === isDirty) return s;
      const next = new Set(s);
      if (isDirty) next.add(part);
      else next.delete(part);
      return next;
    });
  }, []);
  const shownDay = query.data;
  const guard = useLeaveGuard(dirtyParts.size > 0, (next) => {
    const stays =
      next.pathname === '/task-board' &&
      next.search.view === 'daylog' &&
      (next.search.date ?? shownDay?.today) === shownDay?.date;
    return !stays;
  });
  // Re-draw every 30 s so the picker's "after now" limit and Now stay current.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setTick(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const day = query.data;
  if (query.isLoading || !day) {
    return query.isError ? (
      <PageState state="error" message={errText(query.error, 'Could not load the day log.')} />
    ) : (
      <PageState state="loading" />
    );
  }

  const isToday = day.date === day.today;
  const nowMin = isToday ? liveNowMin(day.nowTime, query.dataUpdatedAt, tick) : null;
  // A Full Day Personal Leave takes no entries (owner 2026-11-27; the server
  // refuses too). A Half Day keeps the sheet open: entries outside its time.
  const onLeave = day.status === 'leave';
  const fullLeave = onLeave && day.leaveKind !== 'half';
  // While another day is loading the old one stays on screen — no writes then.
  const canWrite = day.canWrite && !query.isPlaceholderData && !fullLeave;

  const goDate = (d: string): void => {
    // A cleared or future date is not a day to show.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > day.today || d === day.date) return;
    onDate(d === day.today ? undefined : d);
  };

  return (
    <div>
      <ConfirmDialog
        open={guard.asking}
        title="Leave this day?"
        message="You have rows that are not saved. Leave this day and lose them?"
        confirmLabel="Leave"
        onCancel={guard.stay}
        onConfirm={guard.leave}
      />
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 'var(--sp-2)',
          marginBottom: 'var(--sp-2)',
        }}
      >
        <label className="text3" htmlFor="dl-day">
          Day
        </label>
        <Input
          id="dl-day"
          type="date"
          mono
          fieldWidth="md"
          max={day.today}
          value={day.date}
          onChange={(e) => goDate(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={isToday}
          title={isToday ? 'Already showing today' : undefined}
          onClick={() => goDate(day.today)}
        >
          Today
        </button>
        {!day.workingDay ? (
          <span className="badge b-grey">{day.holidayName ?? 'Not a working day'}</span>
        ) : null}
        {onLeave ? (
          <>
            <span className="badge b-grey">
              {leaveText(day.leaveKind, day.leaveFrom, day.leaveTo)}
            </span>
            {day.leaveReason ? (
              <span
                className="text3"
                title={day.leaveReason}
                style={{
                  maxWidth: 360,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {day.leaveReason}
              </span>
            ) : null}
          </>
        ) : null}
        <span style={{ flex: 1 }} />
        {access.data?.canManageHolidays ? (
          <button type="button" className="btn btn-ghost" onClick={() => setHolidays(true)}>
            Holidays
          </button>
        ) : null}
        {access.data?.canSetLeave ? (
          <button type="button" className="btn btn-ghost" onClick={() => setLeave(true)}>
            Personal Leave
          </button>
        ) : null}
        <PrintExportTools
          table={() => dayTable(day)}
          disabled={day.entries.length === 0}
          fileName={`day-log-${fileSlug(day.userName)}-${day.date}`}
          sheetName="Day Log"
          onPrint={(company) => {
            const fileName = dayLogFileName(day.userName, day.date);
            void runPrint('preview', { title: 'Day Log', fileName }, async () => {
              const files = day.entries.flatMap((e) => e.files);
              const pictures = await loadPrintPictures(files, dayLogFileUrls);
              return () => printDayLog(day, company, pictures);
            });
            return true;
          }}
        />
      </div>

      <DaySummaryStrip s={day.summary} />

      {query.isError ? <Banner tone="error">{errText(query.error)}</Banner> : null}
      {fullLeave && day.isOwner ? (
        <p className="text3" style={{ margin: 'var(--sp-2) 0', fontSize: 'var(--fs-sm)' }}>
          Personal Leave — remove it to log entries.
        </p>
      ) : null}

      <DayDirtyReport.Provider value={reportDirty}>
        <DaySheet key={day.date} day={day} q={q} nowMin={nowMin} canWrite={canWrite} line={line} />
      </DayDirtyReport.Provider>

      {holidays ? <HolidaysModal onClose={() => setHolidays(false)} /> : null}
      {leave ? <PersonalLeaveModal onClose={() => setLeave(false)} /> : null}
    </div>
  );
}
