// /day-log-file/$id (ADR-341): the page a file name in the Day Log Excel links
// to. The server decides who may open it (anyone who may see the entry) and its
// refusal is shown as it is. A picture or PDF shows in the preview; any other
// type is offered to download there.

import { useQuery } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { authenticatedRoute } from '@/routes/_authenticated';
import { PageState } from '@/ui/layout';
import { dayLogFileQuery } from '../api';
import { DayLogFileView } from '../components/entry-files';
import { errText } from '../lib/format';

export const dayLogFileRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'day-log-file/$id',
  component: DayLogFilePage,
});

function DayLogFilePage(): React.JSX.Element {
  const { id } = dayLogFileRoute.useParams();
  const query = useQuery(dayLogFileQuery(id));
  const [closedId, setClosedId] = useState<string | null>(null);
  if (!query.data) {
    return query.isError ? (
      <PageState
        as="page"
        state="error"
        message={errText(query.error, 'Could not open the file.')}
      />
    ) : (
      <PageState as="page" state="loading" />
    );
  }
  const { fileName, fileType } = query.data;
  return (
    <div>
      <button type="button" className="btn btn-ghost" onClick={() => setClosedId(null)}>
        📎 {fileName}
      </button>
      {closedId !== id ? (
        <DayLogFileView file={{ id, fileName, fileType }} onClose={() => setClosedId(id)} />
      ) : null}
    </div>
  );
}
