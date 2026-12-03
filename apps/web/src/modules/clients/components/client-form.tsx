// Client create + edit form (UI-003-03). Field order matches legacy
// clientForm (legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html L12996),
// which addClient (L13006) and editClient (L13018) both render: Code,
// Name (full), Address (full), Contact Person, Email. Extends legacy with
// Phone, GST, City/State/Pincode, Status (from current shared schema).
// Legacy marks Client Code required (user-typed, uniqueness-checked); here
// code is auto-generated server-side and is optional in the shared schema,
// so it carries no req marker.
//
// Create-page pattern (2026-09-26): the form owns a PageHeader and the fields
// sit in four sections on the 12-column grid — Identity · Address · Contact ·
// Terms. Cancel + the blue Save sit in FormActions at the page's end (owner
// 2026-11-04); Ctrl+S runs the same Save.
//
// Master rules (plan v3 Step 2): GST Category and a State pick-list (saving
// the 2-digit State Code) join the form; the GSTIN / State / GST Category
// problems show live under the fields — amber in Warn mode, red in Enforce
// mode — and an enforce-mode refusal's field errors land under the same
// fields. A valid GSTIN fills a blank State. See settings/master-rules-ui.
//
// ADR-244 (owner rule 2026-10-21): on a CUSTOMER the GSTIN rules are hard
// whatever the mode — GST Category is required, GSTIN is required unless the
// category is Unregistered / Overseas, and a GSTIN whose first two digits
// disagree with the State is refused. So those problems show in red here even
// in Warn mode (the server refuses them with fieldErrors on the same fields).

import {
  type Client,
  type CreateClientInput,
  type UpdateClientInput,
  createClientInputSchema,
  updateClientInputSchema,
} from '@innovic/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  type FieldErrors,
  type FieldValues,
  type UseFormRegister,
  type UseFormReturn,
  useForm,
} from 'react-hook-form';
import { useDraftSinkFill, useFormDraft, type FormDraft } from '@/lib/use-form-draft';
import {
  GST_CATEGORY_OPTIONS,
  type PartyGstNotes,
  STATE_OPTIONS,
  type ServerFieldErrors,
  blankToNull,
  gstinRequiredFor,
  hardPartyNotes,
  initialStateCode,
  oldStateHint,
  ruleHelp,
  unmappedOldState,
  usePartyGstNotes,
} from '@/modules/settings/master-rules-ui';
import { Panel } from '@/ui/data';
import { Banner } from '@/ui/feedback';
import { FormField, FormGrid } from '@/ui/forms';
import { FormActions, PageHeader, useSaveShortcut } from '@/ui/layout';
import { useNextClientCode } from '../api';

/** The page band the form draws: title, quiet line under it, where Back goes. */
export interface ClientFormHeader {
  title: string;
  subtitle?: ReactNode | undefined;
  backLabel: string;
}

/** ADR-313 — keep a draft of the typed values across a tab switch. The page
 *  passes the key + loaded version, and a sink that receives the draft so its
 *  exit guard can clear it. */
type DraftProps = {
  draftKey?: string | undefined;
  draftVersion?: string | null | undefined;
  draftSink?: { current: FormDraft | null } | undefined;
};

function useSinkedDraft<V extends FieldValues>(form: UseFormReturn<V>, p: DraftProps): FormDraft {
  // The form starts from its defaults at mount, so it is ready at once.
  const draft = useFormDraft({
    key: p.draftKey ?? null,
    ready: true,
    values: form.watch(),
    apply: (v) => form.reset(v, { keepDefaultValues: true }),
    version: p.draftVersion,
  });
  useDraftSinkFill(p.draftSink, draft);
  return draft;
}

type CreateMode = DraftProps & {
  mode: 'create';
  header: ClientFormHeader;
  defaultValues?: Partial<CreateClientInput>;
  onSubmit: (values: CreateClientInput) => Promise<void> | void;
  submitLabel?: string;
  submitError?: string | null;
  /** Field errors from an enforce-mode 400 (master rules), shown under the fields. */
  serverFieldErrors?: ServerFieldErrors | null;
  onCancel: () => void;
};

type EditMode = DraftProps & {
  mode: 'edit';
  header: ClientFormHeader;
  client: Client;
  /** Left side of the Save bar — the "Used on …" line (owner plan 2026-12-03). */
  actionsNote?: ReactNode;
  onSubmit: (values: UpdateClientInput) => Promise<void> | void;
  submitLabel?: string;
  submitError?: string | null;
  serverFieldErrors?: ServerFieldErrors | null;
  onCancel: () => void;
};

type ClientFormProps = CreateMode | EditMode;

const CREATE_DEFAULTS: CreateClientInput = {
  // Code is auto-generated server-side; never seed an empty string (it would
  // fail the schema's min-length check). Leave it undefined.
  code: undefined,
  name: '',
  contactPerson: undefined,
  email: undefined,
  phone: undefined,
  gstNumber: undefined,
  gstCategory: null,
  addressLine1: undefined,
  city: undefined,
  stateCode: null,
  pincode: undefined,
  paymentDays: null,
  isActive: true,
};

function clientToUpdateDefaults(c: Client): UpdateClientInput {
  return {
    name: c.name,
    contactPerson: c.contactPerson ?? undefined,
    email: c.email ?? undefined,
    phone: c.phone ?? undefined,
    gstNumber: c.gstNumber ?? undefined,
    gstCategory: c.gstCategory ?? null,
    addressLine1: c.addressLine1 ?? undefined,
    city: c.city ?? undefined,
    // The State pick-list saves the State Code; the free-text `state` is no
    // longer sent (the server stores the list name for the code).
    stateCode: initialStateCode(c.stateCode, c.state),
    pincode: c.pincode ?? undefined,
    paymentDays: c.paymentDays ?? null,
    isActive: c.isActive,
  };
}

export function ClientForm(props: ClientFormProps): React.JSX.Element {
  if (props.mode === 'create') return <CreateClientForm {...props} />;
  return <EditClientForm {...props} />;
}

function CreateClientForm(props: CreateMode): React.JSX.Element {
  const form = useForm<CreateClientInput>({
    resolver: zodResolver(createClientInputSchema),
    defaultValues: { ...CREATE_DEFAULTS, ...props.defaultValues },
  });
  const draft = useSinkedDraft(form, props);
  const { register, formState, watch, setValue } = form;
  const errors = formState.errors;
  const setStateCode = useCallback(
    (code: string) => setValue('stateCode', code, { shouldDirty: true }),
    [setValue],
  );
  const stateCode = watch('stateCode');
  const notes = usePartyGstNotes({
    gstNumber: watch('gstNumber'),
    gstCategory: watch('gstCategory'),
    stateCode,
    setStateCode,
    // An untouched new form does not open covered in amber.
    show: formState.isDirty || formState.isSubmitted,
    serverFieldErrors: props.serverFieldErrors,
  });

  // Show the next server-assigned CLI-### before save.
  // ADR-227 — the box is a PREVIEW and is never sent, so this follows the
  // server's latest answer instead of latching the first one. It cannot clobber
  // anything: the input is read-only, there is no typing to lose. (CREATE
  // component only — in edit mode the real code must never be overwritten.)
  const { data: nextCode } = useNextClientCode();
  useEffect(() => {
    const next = nextCode?.code;
    if (next && form.getValues('code') !== next) form.setValue('code', next);
  }, [nextCode, form]);

  return (
    <ClientFormShell
      header={props.header}
      onSubmit={form.handleSubmit(async (values) => {
        // A blank pick-list is simply not sent on a new customer.
        // ADR-227: `code` is dropped — the CLI-### on screen is a preview, and
        // sending it is what made two people saving at once collide. The server
        // numbers it instead, so a stale preview costs nothing. (This series is
        // guarded by withUniqueRetry rather than by lockDocSeries — a master is
        // not on the document-series lock. Same guarantee for the user, by a
        // different mechanism.)
        // (`stateCode` was destructured into a local called `code` here, which
        // is how the real code slipped through in `...rest` unnoticed.)
        const { code: _preview, stateCode, gstCategory, ...rest } = values;
        void _preview;
        await props.onSubmit({
          ...rest,
          ...(stateCode ? { stateCode } : {}),
          ...(gstCategory ? { gstCategory } : {}),
        });
      })}
      isSubmitting={formState.isSubmitting}
      dirty={formState.isDirty}
      submitLabel={props.submitLabel ?? 'Save Customer'}
      submitError={props.submitError ?? null}
      onCancel={props.onCancel}
      band={draft.band}
    >
      <ClientFields
        // Both forms carry the same fields with the same types; the union of
        // the two register functions is not callable as-is, so narrow to one.
        register={register as unknown as UseFormRegister<UpdateClientInput>}
        errors={errors as unknown as FieldErrors<UpdateClientInput>}
        notes={notes}
        gstCategory={watch('gstCategory')}
        oldState={null}
        stateChosen={!!stateCode}
        autoFocusName
        codeField={
          <FormField label="Code" size="sm" htmlFor="code" error={errors.code?.message}>
            <input
              id="code"
              className="innovic-input"
              readOnly
              autoComplete="off"
              placeholder="Auto-generated on save"
              {...register('code', {
                // The field is read-only and auto-generated server-side. RHF reads
                // the empty DOM value back as "" on submit, which fails the schema's
                // min(1); coerce blank → undefined so `code` is omitted (optional).
                setValueAs: (v: string) =>
                  typeof v === 'string' && v.trim() ? v.trim() : undefined,
              })}
            />
          </FormField>
        }
      />
    </ClientFormShell>
  );
}

function EditClientForm(props: EditMode): React.JSX.Element {
  const form = useForm<UpdateClientInput>({
    resolver: zodResolver(updateClientInputSchema),
    defaultValues: clientToUpdateDefaults(props.client),
  });
  const draft = useSinkedDraft(form, props);
  const { register, formState, watch, setValue } = form;
  const errors = formState.errors;
  const { client } = props;
  const setStateCode = useCallback(
    (code: string) => setValue('stateCode', code, { shouldDirty: true }),
    [setValue],
  );
  const stateCode = watch('stateCode');
  const notes = usePartyGstNotes({
    gstNumber: watch('gstNumber'),
    gstCategory: watch('gstCategory'),
    stateCode,
    setStateCode,
    show: true,
    serverFieldErrors: props.serverFieldErrors,
  });

  return (
    <ClientFormShell
      header={props.header}
      onSubmit={form.handleSubmit(async (values) => {
        // A State left blank on an old record that never had a State Code is
        // not sent, so its old free-text State is kept rather than cleared.
        const { stateCode: code, ...rest } = values;
        await props.onSubmit(code || client.stateCode ? values : rest);
      })}
      isSubmitting={formState.isSubmitting}
      dirty={formState.isDirty}
      submitLabel={props.submitLabel ?? 'Save Changes'}
      submitError={props.submitError ?? null}
      onCancel={props.onCancel}
      band={draft.band}
      note={props.actionsNote}
    >
      <ClientFields
        register={register}
        errors={errors}
        notes={notes}
        gstCategory={watch('gstCategory')}
        oldState={unmappedOldState(client.stateCode, client.state)}
        stateChosen={!!stateCode}
        codeField={
          <FormField label="Code" size="sm" htmlFor="code">
            <input id="code" className="innovic-input" value={props.client.code} readOnly />
          </FormField>
        }
      />
    </ClientFormShell>
  );
}

/** The page: header, the save error right under it, the sections, then the
 *  bottom bar (Cancel + blue Save, Ctrl+S). The bar's Save is a real submit button
 *  of this form, so Enter, the button and Ctrl+S all run the one handleSubmit. */
function ClientFormShell(props: {
  header: ClientFormHeader;
  onSubmit: (e?: React.BaseSyntheticEvent) => Promise<void>;
  isSubmitting: boolean;
  dirty: boolean;
  submitLabel: string;
  submitError: string | null;
  onCancel: () => void;
  band?: ReactNode;
  /** FormActions' left-side note (edit page: where the customer is used). */
  note?: ReactNode;
  children: ReactNode;
}): React.JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  const runSave = useCallback(() => formRef.current?.requestSubmit(), []);
  useSaveShortcut(runSave, !props.isSubmitting);

  return (
    <form ref={formRef} onSubmit={(e) => void props.onSubmit(e)}>
      <PageHeader
        icon="🏢"
        title={props.header.title}
        subtitle={props.header.subtitle}
        backLabel={props.header.backLabel}
        onBack={props.onCancel}
      />
      {props.band}
      {props.submitError ? (
        <Banner tone="error" role="alert">
          {props.submitError}
        </Banner>
      ) : null}
      {props.children}
      <FormActions dirty={props.dirty} note={props.note}>
        <button type="button" className="btn btn-ghost" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={props.isSubmitting}>
          {props.isSubmitting ? <Loader2 size={13} className="animate-spin" /> : null}
          {props.isSubmitting ? 'Saving…' : props.submitLabel}
        </button>
      </FormActions>
    </form>
  );
}

/** The four sections. Every row sums to 12 on the grid:
 *    Identity  Code 3 · Customer 6 · GSTIN 3
 *    Address   Address 12 · City 4 · State 4 · Pincode 4
 *    Contact   Contact Person 4 · Phone 4 · Email 4
 *    Terms     GST Category 4 · Payment Days 4 · Status 4 */
function ClientFields(props: {
  register: UseFormRegister<UpdateClientInput>;
  errors: FieldErrors<UpdateClientInput>;
  codeField: ReactNode;
  notes: PartyGstNotes;
  /** The chosen GST Category — decides whether GSTIN carries the ★. */
  gstCategory: string | null | undefined;
  /** Old free-text State with no list match (edit only), shown as a hint. */
  oldState: string | null;
  stateChosen: boolean;
  autoFocusName?: boolean;
}): React.JSX.Element {
  const { register, errors } = props;
  const notes = hardPartyNotes(props.notes);
  const gstinRequired = gstinRequiredFor(props.gstCategory);
  const oldHint = props.stateChosen ? null : oldStateHint(props.oldState);
  const stateError = errors.stateCode?.message ?? notes.stateCode.error;
  return (
    <>
      <Panel title="Identity">
        <FormGrid>
          {props.codeField}
          <FormField
            label="Customer"
            required
            size="lg"
            htmlFor="name"
            error={errors.name?.message}
          >
            <input
              id="name"
              className="innovic-input"
              autoFocus={props.autoFocusName}
              autoComplete="off"
              {...register('name')}
            />
          </FormField>
          <FormField
            label="GSTIN"
            required={gstinRequired}
            size="sm"
            htmlFor="gstNumber"
            error={errors.gstNumber?.message ?? notes.gstNumber.error}
            help={ruleHelp(notes.gstNumber)}
          >
            <input
              id="gstNumber"
              className="innovic-input"
              autoComplete="off"
              {...register('gstNumber')}
            />
          </FormField>
        </FormGrid>
      </Panel>

      <Panel title="Address">
        <FormGrid>
          <FormField label="Address" size="full" htmlFor="addressLine1">
            <input
              id="addressLine1"
              className="innovic-input"
              autoComplete="off"
              {...register('addressLine1')}
            />
          </FormField>
          <FormField label="City" size="md" htmlFor="city">
            <input id="city" className="innovic-input" autoComplete="off" {...register('city')} />
          </FormField>
          <FormField
            label="State"
            size="md"
            htmlFor="stateCode"
            error={stateError ? [stateError, oldHint].filter(Boolean).join(' ') : undefined}
            help={
              notes.stateCode.warning ? (
                <>
                  {ruleHelp(notes.stateCode)}
                  {oldHint ? ` ${oldHint}` : null}
                </>
              ) : (
                oldHint
              )
            }
          >
            <select
              id="stateCode"
              className="innovic-select"
              {...register('stateCode', { setValueAs: blankToNull })}
            >
              <option value="">— choose —</option>
              {STATE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Pincode" size="md" htmlFor="pincode">
            <input
              id="pincode"
              className="innovic-input"
              autoComplete="off"
              {...register('pincode')}
            />
          </FormField>
        </FormGrid>
      </Panel>

      <Panel title="Contact">
        <FormGrid>
          <FormField label="Contact Person" size="md" htmlFor="contactPerson">
            <input
              id="contactPerson"
              className="innovic-input"
              autoComplete="off"
              {...register('contactPerson')}
            />
          </FormField>
          <FormField label="Phone" size="md" htmlFor="phone">
            <input id="phone" className="innovic-input" autoComplete="off" {...register('phone')} />
          </FormField>
          <FormField label="Email" size="md" htmlFor="email" error={errors.email?.message}>
            <input
              id="email"
              className="innovic-input"
              type="email"
              autoComplete="off"
              placeholder="email@domain.com"
              {...register('email')}
            />
          </FormField>
        </FormGrid>
      </Panel>

      <Panel title="Terms">
        <FormGrid>
          <FormField
            label="GST Category"
            required
            size="md"
            htmlFor="gstCategory"
            error={errors.gstCategory?.message ?? notes.gstCategory.error}
            help={ruleHelp(notes.gstCategory)}
          >
            <select
              id="gstCategory"
              className="innovic-select"
              {...register('gstCategory', { setValueAs: blankToNull })}
            >
              <option value="">— choose —</option>
              {GST_CATEGORY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </FormField>
          <PaymentDaysField register={register} error={errors.paymentDays?.message} />
          <FormField label="Status" size="md" htmlFor="isActive">
            <select
              id="isActive"
              className="innovic-select"
              {...register('isActive', {
                setValueAs: (v: string | boolean) => (typeof v === 'string' ? v === 'true' : v),
              })}
            >
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </FormField>
        </FormGrid>
      </Panel>
    </>
  );
}

/** Payment Days (ADR-188) — how many days this customer is allowed to pay an
 *  invoice in; a new invoice's Payment Terms starts from it. Optional:
 *  a blank box saves as null (clears it on edit). The 0–365 range is the
 *  shared schema's; the browser min/max only guide the spinner. */
function PaymentDaysField(props: {
  register: UseFormRegister<UpdateClientInput>;
  error: string | undefined;
}): React.JSX.Element {
  const { register } = props;
  return (
    <FormField
      label="Payment Days"
      size="md"
      htmlFor="paymentDays"
      error={props.error}
      help="Blank = not set."
    >
      <input
        id="paymentDays"
        className="innovic-input"
        type="number"
        inputMode="numeric"
        min={0}
        max={365}
        step={1}
        autoComplete="off"
        placeholder="e.g. 45"
        style={{ textAlign: 'right' }}
        {...register('paymentDays', {
          setValueAs: (v: string | number | null | undefined) =>
            v === '' || v == null ? null : Number(v),
        })}
      />
    </FormField>
  );
}
