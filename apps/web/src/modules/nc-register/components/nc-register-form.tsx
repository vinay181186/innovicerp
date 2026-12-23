// NC create + light-edit form (UI-003-06).
// Create: full fields. Edit: only date / reason / reportedBy (status='pending').
// Create-page pattern: the form draws its own PageHeader (Back · title) and
// FormActions (Cancel · blue Save), which stays in view at the bottom edge so
// Save never scrolls away; Ctrl+S saves; an amber "Not saved" pill shows once a
// field is edited.

import {
  type CreateNcRegisterInput,
  type JobCardListItem,
  NC_REASON_CATEGORIES,
  NC_REASON_CATEGORY_LABELS,
  type NcReasonCategory,
  type NcRegister,
  type UpdateNcRegisterInput,
  opSrNo,
  QTY_STEP,
  qtyUomProblem,
} from '@innovic/shared';
import { todayIst } from '@/lib/date';
import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type FormDraftLink, useFormDraftLink } from '@/lib/use-form-draft';
import { useForm } from 'react-hook-form';
import { SearchableSelect } from '@/ui/forms';
import { docDrawingRev, itemCodeWithRev } from '@/lib/item-code';
import { useSalesOrdersList } from '@/modules/sales-orders/api';
import { useJobCard, useJobCardsList } from '@/modules/job-cards/api';
import { useJcOpsEnriched } from '@/modules/op-entry/api';
import { FormActions, PageHeader, useSaveShortcut } from '@/ui/layout';

interface FormValues {
  code: string;
  ncDate: string;
  jobCardId: string;
  jcOpId?: string;
  opSeq?: number;
  operationText?: string;
  qcOperationText?: string;
  itemId: string;
  itemCodeText?: string;
  itemNameText?: string;
  /** The picked SO's id (0184) — sent with its code so the NC links to the SO. */
  soId?: string;
  soCodeText?: string;
  machineCodeText?: string;
  operatorText?: string;
  rejectedQty: number;
  reasonCategory: NcReasonCategory;
  reason?: string;
  reportedByText?: string;
}

const DEFAULTS: FormValues = {
  code: '',
  ncDate: todayIst(),
  jobCardId: '',
  itemId: '',
  rejectedQty: 1,
  reasonCategory: 'other',
};

/** The page header the form draws above its fields. */
type HeaderProps = {
  title: string;
  subtitle?: React.ReactNode;
  /** "Back to NC Register" — names where Back returns to. */
  backLabel: string;
  onBack: () => void;
};

type CreateMode = HeaderProps & {
  /** ADR-313 — the page's draft of this form. */
  draftLink?: FormDraftLink | undefined;
  mode: 'create';
  /** Seed values, laid OVER the blank defaults. Used when the form is opened
   *  from a QC operation card, which already knows the job card, the item, the
   *  operation and how many pieces it rejected. */
  initial?: Partial<FormValues>;
  onSubmit: (values: CreateNcRegisterInput) => Promise<void> | void;
  submitLabel?: string;
  submitError?: string | null;
  onCancel?: () => void;
};

type EditMode = HeaderProps & {
  /** ADR-313 — the page's draft of this form. */
  draftLink?: FormDraftLink | undefined;
  mode: 'edit';
  detail: NcRegister;
  onSubmit: (values: UpdateNcRegisterInput) => Promise<void> | void;
  submitLabel?: string;
  submitError?: string | null;
  onCancel?: () => void;
};

export type NcRegisterFormProps = CreateMode | EditMode;

export function NcRegisterForm(props: NcRegisterFormProps): React.JSX.Element {
  const isEdit = props.mode === 'edit';
  const seed = props.mode === 'create' ? props.initial : undefined;
  const defaults: FormValues = isEdit ? detailToFormValues(props.detail) : { ...DEFAULTS, ...seed };

  const form = useForm<FormValues>({ defaultValues: defaults });
  const { register, handleSubmit, formState, watch, setValue } = form;
  const errors = formState.errors;
  // ADR-313 — tell the page about every change (its draft), and let it put one back.
  const { draftLink } = props;
  const resetForm = form.reset;
  useFormDraftLink(draftLink, form.watch(), (v) =>
    resetForm(v as Parameters<typeof resetForm>[0], { keepDefaultValues: true }),
  );

  // JC No. is a searchable picker (server search), not a fixed list of the
  // latest 200 — older JCs were unreachable. The picked row is kept so the
  // item / SO prefill still works after the search term changes.
  const [jcSearch, setJcSearch] = useState('');
  const { data: jcData, isFetching: jcFetching } = useJobCardsList(
    { search: jcSearch || undefined, limit: 50, offset: 0 },
    { enabled: !isEdit },
  );
  const jcs = useMemo(() => jcData?.items ?? [], [jcData]);
  const [pickedJc, setPickedJc] = useState<JobCardListItem | null>(null);
  const jcOptions = jcs.map((jc) => ({
    id: jc.id,
    code: jc.code,
    // CODE/REV so two job cards on the same part at different drawing
    // revisions can be told apart. What the pick WRITES stays bare — the
    // prefill effect sets itemCodeText from jc.itemCode alone.
    name: `${itemCodeWithRev(jc.itemCode, docDrawingRev(jc), '')} ${jc.itemName}`.trim(),
  }));

  // SO No.: the picker stores the chosen SO's code (the soCodeText snapshot)
  // AND its id (soId, 0184 — the real link the server stores).
  const [soSearch, setSoSearch] = useState('');
  const soQuery = useSalesOrdersList({ search: soSearch || undefined, limit: 20, offset: 0 });
  const soOptions = (soQuery.data?.items ?? []).map((s) => ({
    id: s.id,
    code: s.code,
    name: s.customerName ?? '',
  }));

  const selectedJcId = watch('jobCardId');

  // The job card the form OPENED on (seeded from a QC op card). It may not be
  // in the searched list, so it is fetched by id — the JC box shows its code
  // and the item / SO prefill can read it.
  const seededJcId = useRef(defaults.jobCardId);
  const { data: seededJc } = useJobCard(
    !isEdit && seededJcId.current ? seededJcId.current : undefined,
  );
  const resolveJc = (id: string): JobCardListItem | undefined =>
    (pickedJc?.id === id ? pickedJc : undefined) ??
    jcs.find((j) => j.id === id) ??
    (seededJc?.id === id ? seededJc : undefined);

  // Operation dropdown depends on the selected JC's ops (legacy `_ncFillJC`,
  // HTML L22609). Reuses op-entry's enriched-ops hook (cross-module read hook).
  const jcOpsQuery = useJcOpsEnriched(
    { jobCardId: selectedJcId || undefined },
    { enabled: !isEdit && Boolean(selectedJcId) },
  );
  const jcOps = jcOpsQuery.data;
  const opsForJc = useMemo(() => (jcOps ?? []).slice().sort((a, b) => a.opSeq - b.opSeq), [jcOps]);
  // ADR-346 — a new NC must name its Operation: the pieces are taken from that
  // op's QC Pending (QC op) or Available (any other op). A JC with no ops at all
  // cannot carry an NC, so Save stays off. Only once THIS JC's list has loaded
  // (placeholderData keeps the previous JC's ops while the new one fetches).
  const noOps =
    !isEdit &&
    Boolean(selectedJcId) &&
    jcOpsQuery.isSuccess &&
    !jcOpsQuery.isPlaceholderData &&
    opsForJc.length === 0;
  const selectedOpId = watch('jcOpId');
  const selectedOp = selectedOpId ? opsForJc.find((o) => o.id === selectedOpId) : undefined;
  // The most this op can give up to the NC. The server re-checks under lock.
  const maxDeviated =
    selectedOp == null
      ? null
      : // Same rule as the server: a QC op gives up from QC Pending; a process op
        // with QC on from QC Pending, or from Available when QC Pending has no
        // room (so the larger of the two); any other op from Available. The
        // server also takes QC Hold off and names the bucket when it refuses.
        selectedOp.opType === 'qc'
        ? selectedOp.qcPending
        : selectedOp.qcRequired
          ? Math.max(selectedOp.qcPending, selectedOp.available)
          : selectedOp.available;

  // NC No. is assigned by the server on save (NC series, like an ERPNext
  // naming series) — the form shows "Auto" and sends no code.

  // Op fields are reset only when the JC actually CHANGES — not when the
  // searched JC list refreshes, and not on mount when the op card seeded a JC
  // and an operation (legacy behaviour, `fRejOp`).
  const prevJcId = useRef(defaults.jobCardId);
  // The SO No. this form last filled from a JC. When the JC changes and SO No.
  // still holds that value (the user did not type over it), it follows the
  // new JC.
  const autoSoCode = useRef<string | null>(null);

  useEffect(() => {
    if (isEdit) return;
    const jcChanged = selectedJcId !== prevJcId.current;
    prevJcId.current = selectedJcId;
    if (jcChanged) {
      // Reset the op selection when the JC changes — legacy clears `fRejOp`.
      setValue('jcOpId', undefined, { shouldDirty: false });
      setValue('opSeq', undefined, { shouldDirty: false });
      setValue('operationText', undefined, { shouldDirty: false });
    }
    if (!selectedJcId) {
      // No JC → no item: Item Code is locked to the JC's part.
      if (jcChanged) {
        setValue('itemId', '', { shouldDirty: true });
        setValue('itemCodeText', undefined, { shouldDirty: true });
        setValue('itemNameText', undefined, { shouldDirty: true });
      }
      return;
    }
    const jc = resolveJc(selectedJcId);
    if (!jc) return;
    if (jc.itemId) {
      setValue('itemId', jc.itemId, { shouldDirty: true });
      if (jc.itemCode) {
        setValue('itemCodeText', jc.itemCode, { shouldDirty: true });
      }
      if (jc.itemName) {
        setValue('itemNameText', jc.itemName, { shouldDirty: true });
      }
    }
    // Fetch-from: the JC already knows its SO — fill SO No. when it is blank
    // or still holds the value filled from the previous JC.
    const currentSo = watch('soCodeText') ?? '';
    if (!currentSo || currentSo === autoSoCode.current) {
      const jcSo = jc.sourceLink?.type === 'so' ? jc.sourceLink.code : '';
      if (jcSo !== currentSo) {
        setValue('soCodeText', jcSo, { shouldDirty: true });
        // 0184 — the JC's own SO id travels with its code.
        setValue('soId', jc.sourceLink?.type === 'so' ? jc.sourceLink.salesOrderId : undefined, {
          shouldDirty: true,
        });
      }
      autoSoCode.current = jcSo || null;
    }
  }, [selectedJcId, isEdit, jcs, pickedJc, seededJc, setValue, watch]);

  const onValid = async (values: FormValues): Promise<void> => {
    if (isEdit) {
      const payload: UpdateNcRegisterInput = {
        ncDate: values.ncDate,
        reasonCategory: values.reasonCategory,
        reason: values.reason?.trim() || undefined,
        // ADR-226 — the trimmed Reported By is sent AS IT IS, blank included.
        // The old `|| undefined` turned a box the user had CLEARED into
        // "untouched", so deleting a wrongly-entered name did nothing at all and
        // the screen still said "Nothing changed on this NC" while the stale
        // name stayed on the record. Same one-line fix as the Users, QC Process
        // and Cost Centre forms, same reason.
        //
        // A blank only reaches the server when the user actually cleared it: an
        // NC whose Reported By is already NULL seeds the box empty, and
        // `changedFields` treats NULL and '' as the same value, so an untouched
        // empty box is still not sent.
        reportedByText: values.reportedByText?.trim() ?? '',
        operatorText: values.operatorText?.trim() || undefined,
      };
      await props.onSubmit(payload);
    } else {
      // No `code`: the server assigns the next NC No.
      const payload: CreateNcRegisterInput = {
        ncDate: values.ncDate,
        jobCardId: values.jobCardId,
        // ADR-346 — required; the hidden field's validate stops an empty one.
        jcOpId: values.jcOpId ?? '',
        ...(values.opSeq != null && !Number.isNaN(values.opSeq)
          ? { opSeq: Number(values.opSeq) }
          : {}),
        ...(values.operationText?.trim() ? { operationText: values.operationText.trim() } : {}),
        ...(values.qcOperationText?.trim()
          ? { qcOperationText: values.qcOperationText.trim() }
          : {}),
        itemId: values.itemId,
        ...(values.itemNameText?.trim() ? { itemNameText: values.itemNameText.trim() } : {}),
        ...(values.soCodeText?.trim() ? { soCodeText: values.soCodeText.trim() } : {}),
        ...(values.soId && values.soCodeText?.trim() ? { soId: values.soId } : {}),
        ...(values.machineCodeText?.trim()
          ? { machineCodeText: values.machineCodeText.trim() }
          : {}),
        ...(values.operatorText?.trim() ? { operatorText: values.operatorText.trim() } : {}),
        rejectedQty: Number(values.rejectedQty),
        reasonCategory: values.reasonCategory,
        // Defect description is required (legacy L22591) — validated by RHF below.
        reason: values.reason?.trim() ?? '',
        ...(values.reportedByText?.trim() ? { reportedByText: values.reportedByText.trim() } : {}),
      };
      await props.onSubmit(payload);
    }
  };

  const submit = handleSubmit(onValid);
  useSaveShortcut(() => void submit(), !formState.isSubmitting && !noOps);

  return (
    <form onSubmit={submit}>
      <PageHeader
        title={props.title}
        subtitle={props.subtitle}
        backLabel={props.backLabel}
        onBack={props.onBack}
      />
      <div className="panel">
        <div className="panel-body">
          <div className="form-grid">
            <div className="form-grp">
              <label className="form-label" htmlFor="code">
                NC No.
              </label>
              <input
                id="code"
                className="innovic-input"
                autoComplete="off"
                readOnly
                placeholder="Auto"
                {...register('code')}
              />
            </div>
            <div className="form-grp">
              <label className="form-label" htmlFor="ncDate">
                NC Date<span className="req">★</span>
              </label>
              <input
                id="ncDate"
                type="date"
                className="innovic-input"
                {...register('ncDate', { required: 'NC Date is required.' })}
              />
            </div>

            {!isEdit ? (
              <>
                <div className="form-grp">
                  <label className="form-label" htmlFor="jobCardId">
                    JC No.<span className="req">★</span>
                  </label>
                  <SearchableSelect
                    id="jobCardId"
                    value={selectedJcId || null}
                    valueLabel={selectedJcId ? resolveJc(selectedJcId)?.code : undefined}
                    onChange={(id) => {
                      setPickedJc(jcs.find((j) => j.id === id) ?? null);
                      setValue('jobCardId', id ?? '', { shouldDirty: true, shouldValidate: true });
                    }}
                    onSearch={setJcSearch}
                    loading={jcFetching}
                    placeholder="Search JC No. or item…"
                    options={jcOptions}
                  />
                  <input
                    type="hidden"
                    {...register('jobCardId', { required: 'JC No. is required.' })}
                  />
                  {errors.jobCardId?.message ? (
                    <div className="form-error">{errors.jobCardId.message}</div>
                  ) : null}
                </div>
                <div className="form-grp">
                  <label className="form-label" htmlFor="itemCodeText">
                    Item Code<span className="req">★</span>
                  </label>
                  {/* Locked to the picked JC's part (CODE/REV — name): an NC
                      saying JC-A with part B mis-books the rejection. The
                      server enforces the same rule. */}
                  <input
                    id="itemCodeText"
                    className="innovic-input"
                    readOnly
                    tabIndex={-1}
                    placeholder="Fills from JC"
                    style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--text)' }}
                    value={(() => {
                      const jc = selectedJcId ? resolveJc(selectedJcId) : undefined;
                      const code = itemCodeWithRev(
                        jc?.itemCode ?? watch('itemCodeText'),
                        jc ? docDrawingRev(jc) : null,
                        '',
                      );
                      const name = jc?.itemName ?? watch('itemNameText') ?? '';
                      return code ? (name ? `${code} — ${name}` : code) : '';
                    })()}
                  />
                  {/* itemId is the submitted value; hidden so RHF can validate it. */}
                  <input
                    type="hidden"
                    {...register('itemId', { required: 'Item Code is required.' })}
                  />
                  {errors.itemId?.message ? (
                    <div className="form-error">{errors.itemId.message}</div>
                  ) : null}
                </div>
                <div className="form-grp">
                  <label className="form-label" htmlFor="nc-so">
                    SO No.
                  </label>
                  <SearchableSelect
                    id="nc-so"
                    value={
                      watch('soId') ??
                      soOptions.find((o) => o.code === watch('soCodeText'))?.id ??
                      null
                    }
                    valueLabel={watch('soCodeText') || undefined}
                    onChange={(id) => {
                      const so = soOptions.find((o) => o.id === id);
                      setValue('soCodeText', so?.code ?? '', { shouldDirty: true });
                      setValue('soId', so?.id, { shouldDirty: true });
                    }}
                    onSearch={setSoSearch}
                    loading={soQuery.isFetching}
                    placeholder="Search SO No. or customer…"
                    options={soOptions}
                  />
                </div>

                <div className="form-grp">
                  <label className="form-label" htmlFor="jcOpId">
                    Operation<span className="req">★</span>
                  </label>
                  {noOps ? (
                    <div className="form-error">
                      This Job Card has no operations — an NC needs one
                    </div>
                  ) : (
                    <select
                      id="jcOpId"
                      className="innovic-select"
                      value={watch('jcOpId') ?? ''}
                      disabled={!selectedJcId}
                      onChange={(e) => {
                        const opId = e.target.value;
                        const op = opsForJc.find((o) => o.id === opId);
                        setValue('jcOpId', opId || undefined, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                        setValue('opSeq', op ? op.opSeq : undefined, { shouldDirty: true });
                        setValue('operationText', op ? op.operation : undefined, {
                          shouldDirty: true,
                        });
                        // The cap moved with the op — re-check a Deviated already flagged.
                        if (errors.rejectedQty) void form.trigger('rejectedQty');
                      }}
                    >
                      <option value="">
                        {selectedJcId ? '-- Select Op --' : '-- Select JC first --'}
                      </option>
                      {opsForJc.map((op) => (
                        <option key={op.id} value={op.id}>
                          Op {opSrNo(op.opSeq)}: {op.operation}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="hidden"
                    {...register('jcOpId', {
                      validate: (v) => Boolean(v) || 'Pick the Operation the pieces were found at.',
                    })}
                  />
                  {errors.jcOpId?.message && !noOps ? (
                    <div className="form-error">{errors.jcOpId.message}</div>
                  ) : null}
                </div>
                <div className="form-grp">
                  <label className="form-label" htmlFor="operatorText">
                    Operator
                  </label>
                  <input
                    id="operatorText"
                    className="innovic-input"
                    autoComplete="off"
                    {...register('operatorText')}
                  />
                </div>
                <div className="form-grp">
                  <label className="form-label" htmlFor="machineCodeText">
                    Actual Machine
                  </label>
                  <input
                    id="machineCodeText"
                    className="innovic-input"
                    autoComplete="off"
                    {...register('machineCodeText')}
                  />
                </div>

                <div className="form-grp">
                  <label className="form-label" htmlFor="rejectedQty">
                    Deviated<span className="req">★</span>
                  </label>
                  <input
                    id="rejectedQty"
                    type="number"
                    min={QTY_STEP}
                    step={QTY_STEP}
                    placeholder="Qty"
                    className="innovic-input fw-700 red"
                    {...register('rejectedQty', {
                      valueAsNumber: true,
                      // The unit rule (whole pieces for NOS / SET) is the server's.
                      validate: (v) =>
                        !(v > 0)
                          ? 'Deviated must be more than 0.'
                          : // Job Card operations count whole pieces (the server refuses decimals).
                            selectedOp != null && !Number.isInteger(v)
                            ? 'Deviated must be whole pieces on a Job Card operation.'
                            : selectedOp != null && maxDeviated != null && v > maxDeviated
                              ? `Only ${maxDeviated} left on Op ${opSrNo(selectedOp.opSeq)} — Deviated cannot be more.`
                              : (qtyUomProblem(v, null, 'Deviated') ?? true),
                    })}
                  />
                  {maxDeviated != null ? (
                    <div
                      className="text3"
                      style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-0)' }}
                    >
                      Max {maxDeviated}
                    </div>
                  ) : null}
                  {errors.rejectedQty?.message ? (
                    <div className="form-error">{errors.rejectedQty.message}</div>
                  ) : null}
                </div>
              </>
            ) : null}

            <div className="form-grp">
              <label className="form-label" htmlFor="reasonCategory">
                Reason Category
              </label>
              <select
                id="reasonCategory"
                className="innovic-select"
                {...register('reasonCategory')}
              >
                {NC_REASON_CATEGORIES.map((r) => (
                  <option key={r} value={r}>
                    {NC_REASON_CATEGORY_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-grp">
              <label className="form-label" htmlFor="reportedByText">
                Reported By
              </label>
              <input
                id="reportedByText"
                className="innovic-input"
                autoComplete="off"
                placeholder="Name"
                {...register('reportedByText')}
              />
            </div>

            <div className="form-grp form-full">
              <label className="form-label" htmlFor="reason">
                Defect Description<span className="req">★</span>
              </label>
              <textarea
                id="reason"
                className="innovic-textarea"
                rows={3}
                {...register('reason', {
                  validate: (v) => (v?.trim().length ?? 0) > 0 || 'Defect Description is required.',
                })}
              />
              {errors.reason?.message ? (
                <div className="form-error">{errors.reason.message}</div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <FormActions
        dirty={formState.isDirty}
        note={
          props.submitError ? (
            <div
              style={{
                color: 'var(--red2)',
                background: 'var(--red3)',
                border: '1px solid var(--red)',
                borderRadius: 'var(--radius)',
                padding: '6px 10px',
                fontSize: 'var(--fs-sm)',
              }}
            >
              {props.submitError}
            </div>
          ) : undefined
        }
      >
        {props.onCancel ? (
          <button type="button" className="btn btn-ghost" onClick={props.onCancel}>
            Cancel
          </button>
        ) : null}
        <button
          type="submit"
          className="btn btn-primary"
          disabled={formState.isSubmitting || noOps}
          title={noOps ? 'This Job Card has no operations — an NC needs one' : undefined}
        >
          {formState.isSubmitting ? <Loader2 size={13} className="animate-spin" /> : null}
          {formState.isSubmitting
            ? 'Saving…'
            : (props.submitLabel ?? (isEdit ? 'Save Changes' : 'Save NC'))}
        </button>
      </FormActions>
    </form>
  );
}

function detailToFormValues(detail: NcRegister): FormValues {
  return {
    code: detail.code,
    ncDate: detail.ncDate,
    jobCardId: detail.jobCardId ?? '',
    ...(detail.jcOpId ? { jcOpId: detail.jcOpId } : {}),
    ...(detail.opSeq != null ? { opSeq: detail.opSeq } : {}),
    ...(detail.operationText ? { operationText: detail.operationText } : {}),
    ...(detail.qcOperationText ? { qcOperationText: detail.qcOperationText } : {}),
    itemId: detail.itemId,
    ...(detail.itemNameText ? { itemNameText: detail.itemNameText } : {}),
    ...(detail.soCodeText ? { soCodeText: detail.soCodeText } : {}),
    ...(detail.machineCodeText ? { machineCodeText: detail.machineCodeText } : {}),
    ...(detail.operatorText ? { operatorText: detail.operatorText } : {}),
    rejectedQty: Number(detail.rejectedQty),
    reasonCategory: detail.reasonCategory,
    ...(detail.reason ? { reason: detail.reason } : {}),
    ...(detail.reportedByText ? { reportedByText: detail.reportedByText } : {}),
  };
}
