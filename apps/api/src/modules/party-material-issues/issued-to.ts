// ADR-332 (D2-2, migration 0273) — Purpose / Issued To on a Customer Material
// Issue. Both are optional on the API (Party GRN › Issue does not ask); the
// Store Issue screen's Customer RM mode sends them.
//
// Issued To = a Production person (issued_to_user_id, checked with THE Item
// Issue person rule, store-issues/slip.ts readIssuedToUser) or a typed name
// (issued_to_text). The name shown is read live: the person's full name, else
// the e-mail before '@', else the typed text.

import type { CreatePartyMaterialIssueInput } from '@innovic/shared';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { DbTransaction } from '../../db/with-user-context';
import { readIssuedToUser } from '../store-issues/slip';

export interface PmiIssuedTo {
  purpose: string | null;
  issuedToUserId: string | null;
  issuedToText: string | null;
  /** The display name (null when neither was given). */
  issuedToName: string | null;
}

/** Validate and normalise the three optional inputs. A picked person must be
 *  an active login of the company; a typed name is kept only when no person
 *  was picked (one fact, one place). */
export async function resolvePmiIssuedTo(
  tx: DbTransaction,
  companyId: string,
  input: Pick<CreatePartyMaterialIssueInput, 'purpose' | 'issuedToUserId' | 'issuedToText'>,
): Promise<PmiIssuedTo> {
  const purpose = input.purpose?.trim() || null;
  if (input.issuedToUserId) {
    const u = await readIssuedToUser(tx, companyId, input.issuedToUserId);
    const name = u.full_name?.trim() || u.email.split('@')[0] || null;
    return { purpose, issuedToUserId: u.id, issuedToText: null, issuedToName: name };
  }
  const typed = input.issuedToText?.trim() || null;
  return { purpose, issuedToUserId: null, issuedToText: typed, issuedToName: typed };
}

/** The Issued To display name in SQL, from a row's user id + typed text
 *  columns (both already table-qualified by the caller). */
export function issuedToNameSql(userIdCol: SQLWrapper, textCol: SQLWrapper): SQL<string | null> {
  return sql<string | null>`COALESCE(
    (SELECT COALESCE(NULLIF(btrim(itu.full_name), ''), split_part(itu.email, '@', 1))
       FROM public.users itu WHERE itu.id = ${userIdCol}),
    NULLIF(btrim(${textCol}), '')
  )`;
}

/** Activity-log tail: ", Issued To X, Purpose Y" (empty when neither). */
export function issuedToLogTail(it: PmiIssuedTo): string {
  return (
    (it.issuedToName ? `, Issued To ${it.issuedToName}` : '') +
    (it.purpose ? `, Purpose ${it.purpose}` : '')
  );
}
