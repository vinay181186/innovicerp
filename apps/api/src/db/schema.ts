import {
  BOM_LINE_TYPES,
  BOM_STATUSES,
  CUSTOMER_DISPATCH_STATUSES,
  DAILY_REPORT_LINE_STATUSES,
  DAY_LOG_ENTRY_KINDS,
  DAY_LOG_STATUSES,
  DC_STATUSES,
  DESKTOP_POPUPS,
  DOCUMENT_EDIT_STATUSES,
  GRN_QC_STATUSES,
  INVOICE_STATUSES,
  ITEM_TYPES,
  JC_PRIORITIES,
  NC_DISPOSITIONS,
  NC_REASON_CATEGORIES,
  NC_STATUSES,
  OP_LOG_CHANGE_STATUSES,
  OP_LOG_TYPES,
  OP_TYPES,
  OUTSOURCE_STATUSES,
  PLAN_STATUSES,
  PLAN_TYPES,
  PO_STATUSES,
  PO_TYPES,
  PR_STATUSES,
  PR_TYPES,
  RUNNING_OP_STATUSES,
  SHIFTS,
  SO_STATUSES,
  SO_TYPES,
  STORE_TXN_SOURCE_TYPES,
  STORE_TXN_TYPES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  UOMS,
  USER_ROLES,
} from '@innovic/shared';
import type { ActivityChange, JwsoRcState, JwsoRmStatus } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** ADR-193 — a stock quantity: numeric(14,3) in Postgres (KGS / MTR can be
 *  12.5), a plain JS number in code. drizzle 0.36 returns numeric as a string;
 *  this type converts at the driver edge so every caller keeps `number`.
 *  Whole-number units (NOS / SET) are enforced by lib/stock-ledger.ts. */
/** ADR-193 phase 3a — raw material per piece: numeric(14,4) ↔ JS number. */
const rmPerPiece = customType<{ data: number; driverData: string | number }>({
  dataType() {
    return 'numeric(14, 4)';
  },
  fromDriver(v) {
    return Number(v);
  },
  toDriver(v) {
    return String(v);
  },
});

const stockQty = customType<{ data: number; driverData: string | number }>({
  dataType() {
    return 'numeric(14, 3)';
  },
  fromDriver(v) {
    return Number(v);
  },
  toDriver(v) {
    return String(v);
  },
});

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const uomEnum = pgEnum('uom', UOMS);
export const itemTypeEnum = pgEnum('item_type', ITEM_TYPES);

// ─── Phase 3 enums (T-024b) ───────────────────────────────────────────────
export const opTypeEnum = pgEnum('op_type', OP_TYPES);
export const opLogTypeEnum = pgEnum('op_log_type', OP_LOG_TYPES);
export const opLogChangeStatusEnum = pgEnum('op_log_change_status', OP_LOG_CHANGE_STATUSES);
// ADR-202 — lifecycle of a staged document-edit request (edit-approval).
export const documentEditStatusEnum = pgEnum('document_edit_status', DOCUMENT_EDIT_STATUSES);
export const outsourceStatusEnum = pgEnum('outsource_status', OUTSOURCE_STATUSES);
export const runningOpStatusEnum = pgEnum('running_op_status', RUNNING_OP_STATUSES);
export const shiftEnum = pgEnum('shift', SHIFTS);
export const jcPriorityEnum = pgEnum('jc_priority', JC_PRIORITIES);

export const prTypeEnum = pgEnum('pr_type', PR_TYPES);

// ─── Phase 4 enums (T-029b) ───────────────────────────────────────────────
export const soTypeEnum = pgEnum('so_type', SO_TYPES);
export const soStatusEnum = pgEnum('so_status', SO_STATUSES);

// ─── Phase 5 enums (T-035b) ───────────────────────────────────────────────
export const poStatusEnum = pgEnum('po_status', PO_STATUSES);
export const prStatusEnum = pgEnum('pr_status', PR_STATUSES);
export const poTypeEnum = pgEnum('po_type', PO_TYPES);
export const grnQcStatusEnum = pgEnum('grn_qc_status', GRN_QC_STATUSES);
export const storeTxnTypeEnum = pgEnum('store_txn_type', STORE_TXN_TYPES);
export const storeTxnSourceTypeEnum = pgEnum('store_txn_source_type', STORE_TXN_SOURCE_TYPES);

// ─── Phase 6 enums (T-039) ────────────────────────────────────────────────
export const ncStatusEnum = pgEnum('nc_status', NC_STATUSES);
export const ncDispositionEnum = pgEnum('nc_disposition', NC_DISPOSITIONS);
export const ncReasonCategoryEnum = pgEnum('nc_reason_category', NC_REASON_CATEGORIES);
export const dcStatusEnum = pgEnum('dc_status', DC_STATUSES);

// ─── Phase 8 Finance enums (0050) ─────────────────────────────────────────
export const invoiceStatusEnum = pgEnum('invoice_status', INVOICE_STATUSES);
export const customerDispatchStatusEnum = pgEnum(
  'customer_dispatch_status',
  CUSTOMER_DISPATCH_STATUSES,
);

// ─── Phase 8 BOM Master enums (BOM-1) ─────────────────────────────────────
export const bomStatusEnum = pgEnum('bom_status', BOM_STATUSES);
export const bomLineTypeEnum = pgEnum('bom_line_type', BOM_LINE_TYPES);

// ─── Phase B Planning enums (PL-3) ───────────────────────────────────────
export const planStatusEnum = pgEnum('plan_status', PLAN_STATUSES);
export const planTypeEnum = pgEnum('plan_type', PLAN_TYPES);

// ─── Phase 8 Tasks enums (0051) ───────────────────────────────────────────
export const taskStatusEnum = pgEnum('task_status', TASK_STATUSES);
export const taskPriorityEnum = pgEnum('task_priority', TASK_PRIORITIES);
export const dailyReportLineStatusEnum = pgEnum(
  'daily_report_line_status',
  DAILY_REPORT_LINE_STATUSES,
);
// Day Log (0222) — the day's state and an entry's kind.
export const dayLogStatusEnum = pgEnum('day_log_status', DAY_LOG_STATUSES);
export const dayLogEntryKindEnum = pgEnum('day_log_entry_kind', DAY_LOG_ENTRY_KINDS);

export const companies = pgTable(
  'companies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    gstNumber: text('gst_number'),
    phone: text('phone'),
    // Letterhead footer e-mail (migration 0054) — printed on outward docs.
    email: text('email'),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city'),
    state: text('state'),
    pincode: text('pincode'),
    // Master data rule settings (migration 0183, plan v3 Step 2).
    // 'warn' | 'enforce' — CHECK companies_master_rules_mode_check.
    masterRulesMode: text('master_rules_mode').notNull().default('warn'),
    // Check HSN: an item we sell (Component / Assembly) needs an HSN Code.
    checkHsn: boolean('check_hsn').notNull().default(false),
    // HSN Min Digits: 4 / 6 / 8 — CHECK companies_hsn_min_digits_check.
    hsnMinDigits: integer('hsn_min_digits').notNull().default(6),
    // Day Log Pending Entries (0240): the first date that can be pending.
    dayLogPendingFrom: date('day_log_pending_from')
      .notNull()
      .default(sql`((now() AT TIME ZONE 'Asia/Kolkata')::date)`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('companies_slug_uniq')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    index('companies_deleted_at_idx').on(t.deletedAt),
    pgPolicy('companies_company_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`id = current_company_id()`,
    }),
    pgPolicy('companies_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND id = current_company_id()`,
    }),
  ],
).enableRLS();

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    companyId: uuid('company_id').references(() => companies.id),
    email: text('email').notNull(),
    fullName: text('full_name'),
    role: userRoleEnum('role').notNull().default('viewer'),
    phone: text('phone'),
    isActive: boolean('is_active').notNull().default(false),
    // ADR-314 (0261) — Desktop Pop-ups: 'disabled' = no Web Push on any laptop.
    desktopPopups: text('desktop_popups', { enum: DESKTOP_POPUPS }).notNull().default('allowed'),
    // Per-user PO approval limit (0046). NULL ⇒ fall back to
    // approval_config.po_manager_limit for non-admin approvers.
    // Admin is always unlimited per service-layer check.
    approvalLimit: numeric('approval_limit', { precision: 14, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('users_company_id_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('users_email_uniq')
      .on(t.email)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('users_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('users_manager_update', {
      for: 'update',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const items = pgTable(
  'items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    drawingNo: text('drawing_no'),
    revision: text('revision').notNull().default('A'),
    material: text('material'),
    uom: uomEnum('uom').notNull().default('NOS'),
    itemType: itemTypeEnum('item_type').notNull().default('component'),
    // ADR-171 (migration 0134): 'make' | 'buy'. Buy items skip plan / route
    // card / Production Order — the Planning line raises a PR instead.
    procurementType: text('procurement_type').notNull().default('make'),
    // ADR-193 phase 4 (0159): Tool / Instrument items only — one register row
    // (instruments) per piece. Locked once ledger rows or instruments exist.
    trackSerial: boolean('track_serial').notNull().default(false),
    hsnCode: text('hsn_code'),
    drawingFilePath: text('drawing_file_path'),
    /** Product image (migration 0136) — storage path of the 3D render in the
     *  private bucket under `<companyId>/item-images/…`. A product picture, not
     *  a controlled drawing: shown as a thumbnail next to code · name. */
    imagePath: text('image_path'),
    // ADR-203: a Party Supplied Material (`<code>-RM`) item points at the order
    // item it is the customer's raw material for. One RM item per order item
    // (unique index items_company_parent_rm_uniq); null for every other type.
    parentItemId: uuid('parent_item_id').references((): AnyPgColumn => items.id, {
      onDelete: 'restrict',
    }),
    /** Reorder Level (PL-SI-1 0028; numeric since 0160, ADR-193 phase 5).
     *  Below Reorder = Available + On PO < this, when > 0. */
    minStockQty: stockQty('min_stock_qty').notNull().default(0),
    /** Reorder Qty (0160) — how much one reorder buys; 0 = buy the shortfall. */
    reorderQty: stockQty('reorder_qty').notNull().default(0),
    /** ADR-290 (0248) — the customer's own part number for this item. */
    customerPartNo: text('customer_part_no'),
    /** ADR-290 (0248) — the item that replaces this one (never itself — CHECK). */
    replacementItemId: uuid('replacement_item_id').references((): AnyPgColumn => items.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('items_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    // ADR-203: codes are unique regardless of letter case.
    uniqueIndex('items_company_lower_code_uniq')
      .on(t.companyId, sql`lower(${t.code})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('items_company_parent_rm_uniq')
      .on(t.companyId, t.parentItemId)
      .where(sql`${t.deletedAt} is null AND ${t.parentItemId} is not null`),
    check(
      'items_parent_only_psm',
      sql`${t.parentItemId} IS NULL OR ${t.itemType} = 'party_supplied_material'`,
    ),
    index('items_company_id_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    index('items_company_type_idx')
      .on(t.companyId, t.itemType)
      .where(sql`${t.deletedAt} is null`),
    check(
      'items_replacement_not_self_check',
      sql`${t.replacementItemId} IS NULL OR ${t.replacementItemId} <> ${t.id}`,
    ),
    index('items_company_customer_part_no_idx')
      .on(t.companyId, t.customerPartNo)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('items_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('items_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 2 master data (T-014) ──────────────────────────────────────────
// Storage layer only. API/Web modules ship in T-022.
// All four tables follow the items pattern: company_id FK, code unique within
// company while not soft-deleted, audit columns, soft delete, BEFORE UPDATE
// trigger (added in 0002_phase2_master.sql), and the company_read /
// manager_write RLS policy pair.

export const clients = pgTable(
  'clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    email: text('email'),
    phone: text('phone'),
    gstNumber: text('gst_number'),
    // GST Category (migration 0183, plan D1) — GST_CATEGORIES; NULL = not chosen.
    gstCategory: text('gst_category'),
    addressLine1: text('address_line1'),
    city: text('city'),
    state: text('state'),
    // GST State Code, 2 digits (INDIAN_STATES) — migration 0183.
    stateCode: char('state_code', { length: 2 }),
    pincode: text('pincode'),
    // Payment Days (ADR-188): days allowed to pay an invoice; the default for a
    // new invoice's Payment Terms. Null = not set. DB check 0..365 (0150).
    paymentDays: integer('payment_days'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('clients_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('clients_company_id_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('clients_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('clients_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const vendors = pgTable(
  'vendors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    email: text('email'),
    phone: text('phone'),
    gstNumber: text('gst_number'),
    // GST Category (migration 0183, plan D1) — GST_CATEGORIES; NULL = not chosen.
    gstCategory: text('gst_category'),
    addressLine1: text('address_line1'),
    city: text('city'),
    state: text('state'),
    // GST State Code, 2 digits (INDIAN_STATES) — migration 0183.
    stateCode: char('state_code', { length: 2 }),
    pincode: text('pincode'),
    materialsSupplied: text('materials_supplied'),
    rating: text('rating'),
    // Payment Terms (days) (migration 0183, plan D6): days we may take to pay
    // this vendor. Null = not set. DB check 0..365.
    paymentTermsDays: integer('payment_terms_days'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('vendors_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('vendors_company_id_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('vendors_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('vendors_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// Machine GROUP master (migration 0116) — the second tab of the Machine Master
// screen. A controlled list a machine can be filed under, sitting ALONGSIDE the
// existing free-text `machines.machine_type`, which is unchanged.
//
// Shaped as a deliberate sibling of material_grades / tpi_masters: `code` IS
// the name the user types and reads ('VMC'), unique per company and permanent
// once created, because machines and their screens quote it. Retire a group
// with is_active rather than renaming it.
export const machineGroups = pgTable(
  'machine_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** The group as written on the shop floor — 'VMC', 'CNC', 'Lathe'. */
    code: text('code').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('machine_groups_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('machine_groups_company_active_idx')
      .on(t.companyId, t.isActive)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('machine_groups_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('machine_groups_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const machines = pgTable(
  'machines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** Free-text Type, typed on the machine form. Unchanged by migration 0116:
     *  the Machine Group below is a SEPARATE field alongside it, not a
     *  replacement. Read by alerts AL-013, job-queue, machine-loading,
     *  production-schedule and shop-floor. */
    machineType: text('machine_type'),
    /** FK to the Machine Group master (migration 0116). Independent of the
     *  free-text machineType above. */
    machineGroupId: uuid('machine_group_id').references(() => machineGroups.id),
    /** The product this machine runs. Free text on the machine form. */
    productCode: text('product_code'),
    capacityPerShift: integer('capacity_per_shift'),
    shiftsPerDay: integer('shifts_per_day').notNull().default(1),
    status: text('status').notNull().default('Idle'),
    // Hourly machine rate (₹/hr) for SO Costing machine-time (migration 0050).
    hourRate: numeric('hour_rate', { precision: 12, scale: 2 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('machines_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('machines_company_id_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    index('machines_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('machines_machine_group_id_idx')
      .on(t.machineGroupId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('machines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('machines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const operators = pgTable(
  'operators',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    department: text('department'),
    skills: text('skills'),
    isActive: boolean('is_active').notNull().default(true),
    userId: uuid('user_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('operators_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('operators_company_id_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    index('operators_user_id_idx')
      .on(t.userId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('operators_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('operators_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Raw Material masters (migration 0105) ───────────────────────────────
// Two INDEPENDENT masters behind ONE menu entry ("Raw Material Master",
// Production → Master, tabs Grade | Size). A size is not scoped to a grade,
// so picking EN24 does not narrow the size list.
//
// Shaped exactly like machines / operators above: company-scoped, auto code
// series (GRD-### / SZ-####), Active flag, soft delete, audit columns, RLS.
// Item Master's existing free-text `material` column is deliberately left
// alone and is NOT migrated into these tables.

export const materialGrades = pgTable(
  'material_grades',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    // Auto GRD-### in the company series; a caller may pass its own.
    code: text('code').notNull(),
    // The grade as written on the shop floor — 'EN24', 'SS304'.
    name: text('name').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // Live rows only: a deleted code is not re-issued by the series but also
    // does not block a deliberate re-entry.
    uniqueIndex('material_grades_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('material_grades_company_name_idx')
      .on(t.companyId, t.name)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('material_grades_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('material_grades_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const materialSizes = pgTable(
  'material_sizes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    // Auto SZ-#### in the company series; a caller may pass its own.
    code: text('code').notNull(),
    // The size verbatim, symbols and all — 'Ø30 × 1000'. ONE box, by decision.
    name: text('name').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('material_sizes_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('material_sizes_company_name_idx')
      .on(t.companyId, t.name)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('material_sizes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('material_sizes_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 6 tables — Quality + Dispatch (T-038, qc_processes only) ──────
// Per ADR-016. Master-data lookup only — per-inspection record table is
// deferred to T-040 (where the workflow UX drives the schema).

export const qcProcesses = pgTable(
  'qc_processes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    description: text('description'),
    defaultCycleTimeMin: numeric('default_cycle_time_min', { precision: 8, scale: 2 })
      .notNull()
      .default('0'),
    isActive: boolean('is_active').notNull().default(true),
    // ADR-252 (migration 0216) — the Report Type this QC process produces.
    // Null = the step expects no report. report_types.default_mandatory says
    // whether Submit QC refuses an entry without it.
    reportTypeId: uuid('report_type_id').references((): AnyPgColumn => reportTypes.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('qc_processes_report_type_idx')
      .on(t.reportTypeId)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('qc_processes_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('qc_processes_company_active_idx')
      .on(t.companyId, t.isActive)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('qc_processes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('qc_processes_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── TPI Master (migration 0114) ──────────────────────────────────────────
// The third-party inspectors this company works with. Before this, the TPI
// entry screen took Inspector Name and Organization as free text, so one
// person arrived spelled three ways and no TPI history could be grouped by
// who actually signed it off.
//
// Deliberately shaped like its qc_processes sibling one screen away in the
// Quality menu: `code` holds the name the user types and reads, is unique per
// company, and is permanent once created — every TPI log snapshots it, so
// renaming it would make the master disagree with inspections already signed.
// Retire an inspector with is_active instead.
//
// op_log.tpi_inspector still stores the NAME as text, not an FK to this table:
// a QC log records what was true on the day it was signed.
export const tpiMasters = pgTable(
  'tpi_masters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** The inspector's name. Named `code` to match the master-table convention
     *  used across this schema; labelled "Inspector Name" in the UI. */
    code: text('code').notNull(),
    organization: text('organization'),
    contactNo: text('contact_no'),
    email: text('email'),
    remarks: text('remarks'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('tpi_masters_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('tpi_masters_company_active_idx')
      .on(t.companyId, t.isActive)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('tpi_masters_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('tpi_masters_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Cost Center Master (CC-1, Phase A item 4) ────────────────────────────
// Mirror of legacy renderCostCenters L17165. Sales orders already snapshot
// the code via sales_orders.cost_center (L912) — promoting that to FK is a
// future migration; this slice ships the master only.

export const costCenters = pgTable(
  'cost_centers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    department: text('department'),
    type: text('type'),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('cost_centers_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('cost_centers_company_active_idx')
      .on(t.companyId, t.isActive)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('cost_centers_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('cost_centers_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 3 tables — Op Entry Chain (T-024b) ─────────────────────────────
// Per ADR-011 and SCHEMA.md §"Phase 3 Tables".
// Status columns deliberately absent from job_cards / jc_ops — derived via
// SQL views v_jc_op_status / v_jc_status (defined in 0005_phase3_views.sql).

export const routeCards = pgTable(
  'route_cards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    // A new card is born at revision 0; the first edit bumps it to 1
    // (migration 0111). Cards created before that change started at 1 and
    // were left as they were, so old and new numbering both exist on
    // purpose. Nothing writes this default today — both create paths pass
    // the value explicitly — but a third copy saying "1" would be a trap.
    currentRevision: integer('current_revision').notNull().default(0),
    // Raw material this item is normally cut from (migration 0108). The route
    // card says HOW the part is made; grade + size say WHAT it is made from,
    // so they sit on the same sheet. Both masters are optional and independent.
    //
    // FK + text snapshot together, same as job_cards / plans / BOM lines: the
    // snapshot is what the detail page and the printed route card show, so an
    // old card still reads the grade/size it was written with after the master
    // row is renamed or removed (FK is ON DELETE SET NULL — the reference
    // drops, the record does not change).
    rawMaterialGradeId: uuid('raw_material_grade_id').references(() => materialGrades.id, {
      onDelete: 'set null',
    }),
    rawMaterialGradeText: text('raw_material_grade_text'),
    rawMaterialSizeId: uuid('raw_material_size_id').references(() => materialSizes.id, {
      onDelete: 'set null',
    }),
    rawMaterialSizeText: text('raw_material_size_text'),
    // ADR-193 phase 3a (0156): raw-material ITEM + qty per piece (Route Card is
    // the source; Plan / Job Card keep a snapshot).
    rawMaterialItemId: uuid('raw_material_item_id').references((): AnyPgColumn => items.id, {
      onDelete: 'set null',
    }),
    rmQtyPerPiece: rmPerPiece('rm_qty_per_piece'),
    notes: text('notes'),
    // How this item is normally made — the same three-way choice SO Planning
    // asks per plan (migration 0123). The card is the natural home for the
    // default; the planner starts from it instead of re-deciding per order.
    planType: planTypeEnum('plan_type').notNull().default('manufacture'),
    // ADR-253 (migration 0219): pending / approved / rejected. Only an APPROVED
    // card may drive work. DB default stays 'approved' (old code during the
    // release window); every new-code insert sets 'pending' EXPLICITLY.
    approvalStatus: text('approval_status').notNull().default('approved'),
    approvedBy: uuid('approved_by').references((): AnyPgColumn => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectedBy: uuid('rejected_by').references((): AnyPgColumn => users.id),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('route_cards_item_revision_idx').on(t.itemRevisionId),
    check(
      'route_cards_approval_status_check',
      sql`${t.approvalStatus} IN ('draft', 'pending', 'approved', 'rejected')`,
    ),
    check(
      'route_cards_rm_qty_per_piece_check',
      sql`${t.rmQtyPerPiece} IS NULL OR ${t.rmQtyPerPiece} > 0`,
    ),
    uniqueIndex('route_cards_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    // 0232: one Route Card per Item + Drawing Rev; cards with no Rev (old
    // cards / Buy items) keep one per item.
    uniqueIndex('route_cards_company_itemrev_uniq')
      .on(t.companyId, t.itemRevisionId)
      .where(sql`${t.deletedAt} is null and ${t.itemRevisionId} is not null`),
    uniqueIndex('route_cards_company_item_norev_uniq')
      .on(t.companyId, t.itemId)
      .where(sql`${t.deletedAt} is null and ${t.itemRevisionId} is null`),
    index('route_cards_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('route_cards_pending_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null and ${t.approvalStatus} = 'pending'`),
    pgPolicy('route_cards_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('route_cards_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const routeCardOps = pgTable(
  'route_card_ops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    routeCardId: uuid('route_card_id')
      .notNull()
      .references(() => routeCards.id, { onDelete: 'cascade' }),
    opSeq: integer('op_seq').notNull(),
    machineId: uuid('machine_id').references(() => machines.id),
    machineCodeText: text('machine_code_text'),
    operation: text('operation').notNull(),
    opType: opTypeEnum('op_type').notNull().default('process'),
    cycleTimeMin: numeric('cycle_time_min', { precision: 10, scale: 2 }).notNull().default('0'),
    program: text('program'),
    toolNo: text('tool_no'),
    toolDetails: text('tool_details'),
    // Free text about THIS step for whoever runs it (migration 0195): "leave
    // 0.4 mm for the grind", "send with the DC + MTC copy". Not tooling and
    // not a status — nothing computes from it. Shown through the form's
    // "▸ More" row, and carried in route_card_revisions.ops_snapshot so a
    // revision keeps it. Does NOT travel to jc_ops.
    remarks: text('remarks'),
    qcRequired: boolean('qc_required').notNull().default(false),
    // OSP step fields (RC-1, migration 0022). Live FK + free-text
    // fallback + lead days. All nullable; only populated when
    // op_type = 'outsource'.
    ospVendorId: uuid('osp_vendor_id').references(() => vendors.id),
    ospVendorCodeText: text('osp_vendor_code_text'),
    ospLeadDays: integer('osp_lead_days'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('route_card_ops_card_seq_uniq')
      .on(t.routeCardId, t.opSeq)
      .where(sql`${t.deletedAt} is null`),
    index('route_card_ops_machine_idx')
      .on(t.machineId)
      .where(sql`${t.deletedAt} is null`),
    index('route_card_ops_osp_vendor_idx')
      .on(t.ospVendorId)
      .where(sql`${t.ospVendorId} is not null`),
    pgPolicy('route_card_ops_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('route_card_ops_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const routeCardRevisions = pgTable(
  'route_card_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    routeCardId: uuid('route_card_id')
      .notNull()
      .references(() => routeCards.id, { onDelete: 'cascade' }),
    revisionNo: integer('revision_no').notNull(),
    notes: text('notes'),
    opsSnapshot: jsonb('ops_snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('route_card_revisions_card_rev_uniq').on(t.routeCardId, t.revisionNo),
    index('route_card_revisions_card_created_idx').on(t.routeCardId, t.createdAt),
    pgPolicy('route_card_revisions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('route_card_revisions_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jobCards = pgTable(
  'job_cards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    jcDate: date('jc_date').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    orderQty: integer('order_qty').notNull(),
    priority: jcPriorityEnum('priority').notNull().default('normal'),
    dueDate: date('due_date'),
    drawingFilePath: text('drawing_file_path'),
    remarks: text('remarks'),
    // Source SO/JW link — FKs landed in Phase 4 (0008_phase4_jc_alters.sql)
    // per ADR-012 #2-#4. source_jw_id renamed to source_jw_line_id; both
    // columns now FK-enforced (ON DELETE SET NULL — drop the SO/JW without
    // cascade-deleting JCs) + CHECK num_nonnulls(...) <= 1.
    sourceSoLineId: uuid('source_so_line_id').references((): AnyPgColumn => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    sourceJwLineId: uuid('source_jw_line_id').references((): AnyPgColumn => jobWorkOrderLines.id, {
      onDelete: 'set null',
    }),
    sourceLegacyRef: text('source_legacy_ref'),
    // T-040b — supplementary JC traceability. Set when this JC was created
    // by an NC `make_fresh` disposition. Inherits the original JC's source
    // SO/JW link separately so the T-033 close cascade still works on the
    // supplementary; this column just records the NC origin for reports.
    parentNcId: uuid('parent_nc_id').references((): AnyPgColumn => ncRegister.id, {
      onDelete: 'set null',
    }),
    // ── Rework / repair child (migration 0122, design §4) ──────────────────
    // A card raised by an NC disposition to recover rejected pieces. The parent
    // is where the pieces came from; origin_op_seq is the op they were rejected
    // at and the op cleared pieces re-enter after the child's terminal QC.
    parentJobCardId: uuid('parent_job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    originOpSeq: integer('origin_op_seq'),
    recoveryKind: text('recovery_kind'),
    // Migration 0133. Set when a Production Order built this JC. The stock
    // cascades (qc_accept / grn_qc) read it as an OFF switch: such a JC is
    // credited only when its Production Order is closed. The FK is declared
    // in SQL (production_orders is defined further down this file).
    productionOrderId: uuid('production_order_id'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    // ADR-103 (migration 0083). TRUE → the first op is capped at party material
    // ISSUED to this JC. FALSE → legacy ADR-096/097 cap on material RECEIVED for
    // the part. Every JC that existed at cutover was set FALSE so live work was
    // not frozen retroactively; all new ones default TRUE. Read only for
    // JWSO-sourced JCs — SO-sourced ones are never capped.
    clientMaterialGate: boolean('client_material_gate').notNull().default(true),
    // Raw material this JC is cut from (migration 0106). Copied down from the
    // plan that created it, or picked by hand on a manually raised JC. Both
    // masters are optional and independent.
    //
    // FK + text snapshot together on purpose: the snapshot is what the JC
    // header and the printed JC show, so an old JC still reads the grade/size
    // it was raised with after the master row is renamed or removed (the FK is
    // ON DELETE SET NULL — the reference drops, the record does not change).
    rawMaterialGradeId: uuid('raw_material_grade_id').references(() => materialGrades.id, {
      onDelete: 'set null',
    }),
    rawMaterialGradeText: text('raw_material_grade_text'),
    rawMaterialSizeId: uuid('raw_material_size_id').references(() => materialSizes.id, {
      onDelete: 'set null',
    }),
    rawMaterialSizeText: text('raw_material_size_text'),
    // ADR-193 phase 3a (0156): raw-material ITEM + qty per piece (Route Card is
    // the source; Plan / Job Card keep a snapshot).
    rawMaterialItemId: uuid('raw_material_item_id').references((): AnyPgColumn => items.id, {
      onDelete: 'set null',
    }),
    rmQtyPerPiece: rmPerPiece('rm_qty_per_piece'),
    // ADR-182 (migration 0143). The size the store really had / really cut,
    // typed on the Production Order that built this card and copied down here
    // so the traveller prints what was cut, not only what was planned. Free
    // text beside the master-picked raw_material_size_text above.
    actualSize: text('actual_size'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0221) — the cancel's reason / stamp (deleted_at is stamped too).
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
    // ADR-282 (0244): the Route Card and Rev this Job Card is built on (NULL = never
    // recorded, never guessed), and whether a routing change of its own is held back.
    // One writer: job-cards/route-card-outcome.ts (line-rev.ts moves it with the PRO).
    routeCardId: uuid('route_card_id').references((): AnyPgColumn => routeCards.id, {
      onDelete: 'set null',
    }),
    routeCardRevision: integer('route_card_revision'),
    routeCardNotSent: boolean('route_card_not_sent').notNull().default(false),
    // ADR-364 (0288): who closed the "Differs from Route Card" line, and when. Never
    // a reason to change route_card_not_sent. A new routing outcome clears both.
    routeCardNoticeClosedAt: timestamp('route_card_notice_closed_at', { withTimezone: true }),
    routeCardNoticeClosedBy: uuid('route_card_notice_closed_by').references(
      (): AnyPgColumn => users.id,
    ),
  },
  (t) => [
    index('job_cards_item_revision_idx').on(t.itemRevisionId),
    index('job_cards_route_card_idx')
      .on(t.routeCardId)
      .where(sql`${t.routeCardId} is not null`),
    check(
      'job_cards_rm_qty_per_piece_check',
      sql`${t.rmQtyPerPiece} IS NULL OR ${t.rmQtyPerPiece} > 0`,
    ),
    index('job_cards_rm_item_idx')
      .on(t.rawMaterialItemId)
      .where(sql`${t.deletedAt} is null and ${t.rawMaterialItemId} is not null`),
    uniqueIndex('job_cards_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('job_cards_company_item_idx')
      .on(t.companyId, t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('job_cards_company_due_idx')
      .on(t.companyId, t.dueDate)
      .where(sql`${t.deletedAt} is null AND ${t.closedAt} is null`),
    index('job_cards_company_date_idx')
      .on(t.companyId, t.jcDate)
      .where(sql`${t.deletedAt} is null`),
    index('job_cards_parent_nc_idx')
      .on(t.parentNcId)
      .where(sql`${t.parentNcId} is not null`),
    check('job_cards_order_qty_positive', sql`${t.orderQty} > 0`),
    check(
      'job_cards_source_check',
      sql`num_nonnulls(${t.sourceSoLineId}, ${t.sourceJwLineId}) <= 1`,
    ),
    pgPolicy('job_cards_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('job_cards_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jcOps = pgTable(
  'jc_ops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jobCardId: uuid('job_card_id')
      .notNull()
      .references(() => jobCards.id, { onDelete: 'cascade' }),
    opSeq: integer('op_seq').notNull(),
    machineId: uuid('machine_id').references(() => machines.id),
    machineCodeText: text('machine_code_text'),
    operation: text('operation').notNull(),
    opType: opTypeEnum('op_type').notNull().default('process'),
    cycleTimeMin: numeric('cycle_time_min', { precision: 10, scale: 2 }).notNull().default('0'),
    program: text('program'),
    toolNo: text('tool_no'),
    toolDetails: text('tool_details'),
    qcRequired: boolean('qc_required').notNull().default(false),
    qcCallDate: date('qc_call_date'),
    qcAttendedDate: date('qc_attended_date'),
    reworkQty: integer('rework_qty').notNull().default(0),
    outsourceVendorId: uuid('outsource_vendor_id').references(() => vendors.id),
    outsourceVendorText: text('outsource_vendor_text'),
    outsourceCost: numeric('outsource_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    outsourceStatus: outsourceStatusEnum('outsource_status'),
    // Phase 5 FK upgrade per ADR-015 #5. Forward-ref to the procurement
    // tables defined later in this file. The legacy text columns
    // (outsource_pr_no, outsource_po_no) these supersede were dropped by
    // 0014_phase5_jc_ops_drop_legacy.sql after T-035c backfill verified.
    outsourcePrId: uuid('outsource_pr_id').references((): AnyPgColumn => purchaseRequests.id, {
      onDelete: 'set null',
    }),
    outsourcePoLineId: uuid('outsource_po_line_id').references(
      (): AnyPgColumn => purchaseOrderLines.id,
      { onDelete: 'set null' },
    ),
    outsourceDcNo: text('outsource_dc_no'),
    outsourceSentQty: integer('outsource_sent_qty').notNull().default(0),
    outsourceSentDate: date('outsource_sent_date'),
    outsourceReturnedQty: integer('outsource_returned_qty').notNull().default(0),
    // Production-scheduling columns added by migration 0034 (Production
    // slices F + G). All nullable — NULL queue_position sorts to end.
    queuePosition: integer('queue_position'),
    plannedStart: date('planned_start'),
    plannedEnd: date('planned_end'),
    // ADR-291 (0250) — an operation on hold refuses every writer
    // (lib/jc-op-hold.ts). hold_kind: 'ecr' | 'rev_not_released' | 'manual'.
    holdKind: text('hold_kind'),
    holdReason: text('hold_reason'),
    heldAt: timestamp('held_at', { withTimezone: true }),
    heldBy: uuid('held_by').references((): AnyPgColumn => users.id),
    holdEcrId: uuid('hold_ecr_id').references((): AnyPgColumn => engineeringChanges.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('jc_ops_card_seq_uniq')
      .on(t.jobCardId, t.opSeq)
      .where(sql`${t.deletedAt} is null`),
    index('jc_ops_machine_idx')
      .on(t.machineId)
      .where(sql`${t.deletedAt} is null`),
    index('jc_ops_company_type_idx')
      .on(t.companyId, t.opType)
      .where(sql`${t.deletedAt} is null`),
    index('jc_ops_outsource_vendor_idx')
      .on(t.outsourceVendorId)
      .where(sql`${t.deletedAt} is null AND ${t.opType} = 'outsource'`),
    index('jc_ops_outsource_pr_id_idx')
      .on(t.outsourcePrId)
      .where(sql`${t.outsourcePrId} is not null`),
    index('jc_ops_outsource_po_line_id_idx')
      .on(t.outsourcePoLineId)
      .where(sql`${t.outsourcePoLineId} is not null`),
    pgPolicy('jc_ops_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jc_ops_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
    // ADR-291 (0250) — hold columns.
    check(
      'jc_ops_hold_kind_check',
      sql`${t.holdKind} IS NULL OR ${t.holdKind} IN ('ecr', 'rev_not_released', 'manual')`,
    ),
    index('jc_ops_hold_ecr_idx')
      .on(t.holdEcrId)
      .where(sql`${t.holdEcrId} is not null`),
    index('jc_ops_held_idx')
      .on(t.companyId)
      .where(sql`${t.holdKind} is not null AND ${t.deletedAt} is null`),
  ],
).enableRLS();

export const opLog = pgTable(
  'op_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jcOpId: uuid('jc_op_id')
      .notNull()
      .references(() => jcOps.id, { onDelete: 'cascade' }),
    logNo: text('log_no').notNull(),
    logType: opLogTypeEnum('log_type').notNull(),
    logDate: date('log_date').notNull(),
    shift: shiftEnum('shift').notNull(),
    qty: integer('qty').notNull().default(0),
    rejectQty: integer('reject_qty').notNull().default(0),
    operatorId: uuid('operator_id').references(() => operators.id),
    operatorName: text('operator_name'),
    // The QC USER who signed this inspection off (migration 0115 / ADR-149).
    // Distinct from operator_id, which points at the OPERATORS master — the
    // shop-floor machinists. A QC inspection is signed by a person with a
    // login, configured in Access Control, and there was nowhere to record
    // which one: only operator_name held the text, so a QC entry named a
    // person and linked to nobody. Null on production entries and on every
    // row written before 0115. operator_name still keeps its own snapshot —
    // a signed-off inspection must not change when a person is renamed.
    qcUserId: uuid('qc_user_id').references(() => users.id),
    // The machine that produced THIS entry's qty, stamped at log time from the
    // open running session (falling back to the op's machine). Migration 0095.
    // Before it existed, machine-wise output had to be read off the operation's
    // single machine_id, so changing that machine silently re-attributed all
    // past production. Text fallback mirrors jc_ops (ADR-012 #10); both are null
    // on QC ops, which have no machine.
    machineId: uuid('machine_id').references(() => machines.id),
    machineCodeText: text('machine_code_text'),
    startTime: time('start_time'),
    remarks: text('remarks'),
    // TPI (Third Party Inspection) metadata — set on a QC log when it is a TPI
    // inspection (legacy renderTPI L21381 / _tpiSubmit). Migration 0037.
    isTpi: boolean('is_tpi').notNull().default(false),
    tpiInspector: text('tpi_inspector'),
    tpiOrganization: text('tpi_organization'),
    tpiCertNo: text('tpi_cert_no'),
    // QC report attachment — Supabase Storage path (qc-docs bucket) + original
    // file name for a report attached to this QC/TPI entry. Migration 0043.
    qcReportPath: text('qc_report_path'),
    qcReportName: text('qc_report_name'),
    // ADR-252 (migration 0216) — stamped at Submit QC: true when the op's QC
    // process produces a report, false when it does not. NULL = an entry saved
    // before 0216 (red in the QC Dossier, never on the dashboard — D8).
    reportRequired: boolean('report_required'),
    // The one permitted mutation on an append-only table (0097 / ADR-127): a
    // wrong log_date or start_time can be corrected. Stamped by the BEFORE
    // UPDATE trigger op_log_timing_only_update, which refuses the write if any
    // other column moved — qty stays immutable. Null = never edited.
    timingEditedAt: timestamp('timing_edited_at', { withTimezone: true }),
    timingEditedBy: uuid('timing_edited_by').references(() => users.id),
    // Migration 0179 (ADR-197, req. 3.2 "Correct a wrong entry"). Set on a
    // REVERSAL row only: the entry it cancels. The reversal carries the
    // NEGATIVE of that entry's qty / reject_qty with the same log_type, so every
    // SUM over op_log nets without a filter. One reversal per entry (partial
    // unique index); a reason is mandatory (CHECK).
    reversalOfId: uuid('reversal_of_id').references((): AnyPgColumn => opLog.id),
    reversalReason: text('reversal_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('op_log_reversal_of_uq')
      .on(t.reversalOfId)
      .where(sql`${t.reversalOfId} is not null`),
    index('op_log_company_op_date_idx').on(t.companyId, t.jcOpId, t.logDate),
    // ADR-252 (0216) — the QC Dossier opens a Submit QC report by its path.
    index('op_log_qc_report_path_idx')
      .on(t.companyId, t.qcReportPath)
      .where(sql`${t.qcReportPath} is not null`),
    // ADR-252 (0216) — home "Reports to upload" list (rows-qc.ts); predicate
    // matches that query's WHERE word for word so the planner can use it.
    index('op_log_qc_report_owed_idx')
      .on(t.companyId)
      .where(
        sql`${t.logType} = 'qc' and ${t.reportRequired} = true and nullif(btrim(coalesce(${t.qcReportPath}, '')), '') is null`,
      ),
    index('op_log_company_tpi_idx')
      .on(t.companyId, t.logDate)
      .where(sql`${t.isTpi} = true`),
    index('op_log_company_date_complete_idx')
      .on(t.companyId, t.logDate)
      .where(sql`${t.logType} = 'complete'`),
    index('op_log_operator_date_idx')
      .on(t.operatorId, t.logDate)
      .where(sql`${t.operatorId} is not null`),
    index('op_log_machine_date_idx')
      .on(t.machineId, t.logDate)
      .where(sql`${t.machineId} is not null`),
    check(
      'op_log_qty_nonneg',
      sql`(${t.reversalOfId} is null and ${t.qty} >= 0) or (${t.reversalOfId} is not null and ${t.qty} <= 0)`,
    ),
    check(
      'op_log_reject_qty_nonneg',
      sql`(${t.reversalOfId} is null and ${t.rejectQty} >= 0) or (${t.reversalOfId} is not null and ${t.rejectQty} <= 0)`,
    ),
    check(
      'op_log_reversal_reason_required',
      sql`${t.reversalOfId} is null or length(btrim(coalesce(${t.reversalReason}, ''))) > 0`,
    ),
    pgPolicy('op_log_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('op_log_operator_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() = 'operator' AND company_id = current_company_id() AND log_type IN ('start', 'complete')`,
    }),
    pgPolicy('op_log_qc_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() = 'qc' AND company_id = current_company_id() AND log_type = 'qc'`,
    }),
    pgPolicy('op_log_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// A requested date/time correction on an op entry, waiting for a manager
// (0098 / ADR-130). While a request is 'pending' the op_log row is UNTOUCHED —
// the entry, every report and every derived view still read the original
// values. Approving is what performs the 0097 update; rejecting performs
// nothing. Kept off op_log deliberately: that table's whole guarantee is that
// almost nothing about it can be written, and parking a pending value on it
// would widen the one surface every production number is derived from.
export const opLogTimeChangeRequests = pgTable(
  'op_log_time_change_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    opLogId: uuid('op_log_id')
      .notNull()
      .references(() => opLog.id, { onDelete: 'cascade' }),
    jcOpId: uuid('jc_op_id')
      .notNull()
      .references(() => jcOps.id, { onDelete: 'cascade' }),
    // Snapshot of what the entry read when the change was asked for, so the
    // approval screen can show "was → asked for" and a stale request is
    // visibly stale if an admin retimes the row in between.
    prevLogDate: date('prev_log_date').notNull(),
    prevStartTime: time('prev_start_time'),
    requestedLogDate: date('requested_log_date').notNull(),
    requestedStartTime: time('requested_start_time'),
    reason: text('reason'),
    status: opLogChangeStatusEnum('status').notNull().default('pending'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionReason: text('decision_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // One open request per entry — a second edit before the first is decided
    // would queue two conflicting values and the last approval would win.
    uniqueIndex('op_log_time_change_pending_uq')
      .on(t.opLogId)
      .where(sql`${t.status} = 'pending' and ${t.deletedAt} is null`),
    index('op_log_time_change_company_status_idx')
      .on(t.companyId, t.status, t.requestedAt)
      .where(sql`${t.deletedAt} is null`),
    index('op_log_time_change_op_log_idx')
      .on(t.opLogId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('op_log_time_change_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('op_log_time_change_request_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`company_id = current_company_id() AND current_user_role() IN ('admin', 'manager', 'operator', 'qc')`,
    }),
    pgPolicy('op_log_time_change_decide', {
      for: 'update',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND current_user_role() IN ('admin', 'manager')`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Edit-approval (ADR-202) ────────────────────────────────────────────────
// Every edit to a LIVE document (Phase 1: Purchase Order only) is STAGED here
// and goes for per-change approval. Modeled on op_log_time_change_requests: the
// live document is untouched while a request is 'pending'; approving applies the
// approved + still-fresh changes, rejecting applies nothing. Who decided is
// recorded on the document's own History tab (entity = 'PurchaseOrder'), not a
// new view. The document's business status keeps its single writer (§20.1).
export const documentEditRequests = pgTable(
  'document_edit_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    // The ActivityLog entity name (e.g. 'PurchaseOrder') + the document's uuid.
    entity: text('entity').notNull(),
    entityId: uuid('entity_id').notNull(),
    // Snapshot of the document code (IN-MPO-00042) for the inbox, so a request
    // reads without joining back to a table only this entity's module knows.
    docCode: text('doc_code').notNull(),
    // The updated_at the edit form carried (R5 / §20.4). The engine refuses a
    // decision if the document moved under the request.
    expectedUpdatedAt: timestamp('expected_updated_at', { withTimezone: true }).notNull(),
    // The full proposed edit input (e.g. UpdatePurchaseOrderInput), replayed
    // field-by-field at approval — only approved + still-fresh fields are kept.
    proposedPayload: jsonb('proposed_payload').notNull(),
    // The before → after list the approver ticks (ADR-197 change shape + id).
    changes: jsonb('changes').notNull(),
    // Per-change outcome once decided (approved / rejected / superseded).
    decisions: jsonb('decisions').notNull().default([]),
    status: documentEditStatusEnum('status').notNull().default('pending'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionReason: text('decision_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // One open edit per document — a second edit before the first is decided
    // would stage two conflicting payloads and the last approval would win.
    uniqueIndex('document_edit_pending_uq')
      .on(t.entity, t.entityId)
      .where(sql`${t.status} = 'pending' and ${t.deletedAt} is null`),
    index('document_edit_company_status_idx')
      .on(t.companyId, t.status, t.requestedAt)
      .where(sql`${t.deletedAt} is null`),
    index('document_edit_entity_idx')
      .on(t.entity, t.entityId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('document_edit_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // Insert = whoever may edit SOME document; the service's requireFormAccess
    // is the real per-form gate, this is the coarse RLS backstop.
    pgPolicy('document_edit_request_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`company_id = current_company_id() AND current_user_role() IN ('admin', 'manager', 'operator', 'qc', 'procurement', 'dispatch', 'design')`,
    }),
    pgPolicy('document_edit_decide', {
      for: 'update',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND current_user_role() IN ('admin', 'manager')`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type DocumentEditRequestRow = typeof documentEditRequests.$inferSelect;

// ─── Cancel Requests (migration 0217, ADR-235 Phase A) ──────────────────────
// ONE standard Cancel: a live document is never deleted, only Cancelled, after
// a holder of the Approve tick on its page approves a Cancel Request. While a
// row is 'pending' the document is untouched (its edit paths refuse); approving
// runs the document's own cancel worker in the same transaction. doc_type is a
// named CHECK (not an enum) so a later phase widens it with a new migration.
export const cancelRequests = pgTable(
  'cancel_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    // packages/shared CANCEL_DOC_TYPES: 'invoice' | 'jw_invoice' | 'customer_dispatch'.
    docType: text('doc_type').notNull(),
    docId: uuid('doc_id').notNull(),
    // Snapshot of the document code for the inbox (no join back per type).
    docCode: text('doc_code').notNull(),
    reason: text('reason').notNull(),
    // 'pending' | 'approved' | 'rejected' | 'withdrawn'
    status: text('status').notNull().default('pending'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'cancel_requests_doc_type_chk',
      sql`${t.docType} IN ('invoice', 'jw_invoice', 'customer_dispatch')`,
    ),
    check(
      'cancel_requests_status_chk',
      sql`${t.status} IN ('pending', 'approved', 'rejected', 'withdrawn')`,
    ),
    check('cancel_requests_reason_chk', sql`length(btrim(${t.reason})) > 0`),
    // One open Cancel Request per document.
    uniqueIndex('cancel_requests_pending_uq')
      .on(t.docType, t.docId)
      .where(sql`${t.status} = 'pending' and ${t.deletedAt} is null`),
    index('cancel_requests_company_status_idx')
      .on(t.companyId, t.status, t.requestedAt)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('cancel_requests_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // Coarse RLS backstop; the service's Edit tick check is the real gate.
    pgPolicy('cancel_requests_request_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`company_id = current_company_id() AND current_user_role() IN ('admin', 'manager', 'operator', 'qc', 'procurement', 'dispatch', 'design')`,
    }),
    // The API checks the Approve tick (ADR-232); this only fences other companies.
    pgPolicy('cancel_requests_decide', {
      for: 'update',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type CancelRequestDbRow = typeof cancelRequests.$inferSelect;

export const runningOps = pgTable(
  'running_ops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jcOpId: uuid('jc_op_id')
      .notNull()
      .references(() => jcOps.id, { onDelete: 'cascade' }),
    machineId: uuid('machine_id').references(() => machines.id),
    isOsp: boolean('is_osp').notNull().default(false),
    operatorId: uuid('operator_id').references(() => operators.id),
    operatorName: text('operator_name'),
    startDate: date('start_date').notNull(),
    startTime: time('start_time').notNull(),
    shift: shiftEnum('shift').notNull(),
    status: runningOpStatusEnum('status').notNull().default('running'),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('running_ops_op_running_uniq')
      .on(t.companyId, t.jcOpId)
      .where(sql`${t.status} = 'running'`),
    uniqueIndex('running_ops_machine_running_uniq')
      .on(t.machineId)
      .where(sql`${t.status} = 'running' AND ${t.isOsp} = false`),
    index('running_ops_company_status_date_idx').on(t.companyId, t.status, t.startDate),
    pgPolicy('running_ops_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('running_ops_operator_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'operator' AND company_id = current_company_id() AND created_by = (current_setting('request.jwt.claims', true)::jsonb->>'sub')::uuid`,
      withCheck: sql`current_user_role() = 'operator' AND company_id = current_company_id()`,
    }),
    pgPolicy('running_ops_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 4 tables — Sales Chain (T-029b) ────────────────────────────────
// Per ADR-012 and SCHEMA.md §"Phase 4 Tables".
// Each legacy SO/JW doc was a LINE with header fields repeated; transforms
// group by code (soNo/jwNo) to derive headers. Both header+lines splits use
// the shared so_status enum (auto-close cascade rules are identical).

export const salesOrders = pgTable(
  'sales_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    // 0197 / ADR-207 — the old typed "Internal SO No.". Retired by ADR-306:
    // 0254 moved it into `code` and cleared it; new SOs leave it NULL.
    internalSoNo: text('internal_so_no'),
    /** ADR-306 (0254) — the old IN-SO-##### number of an SO renamed to its
     *  internal number. Search only; never shown. */
    legacyCode: text('legacy_code'),
    soDate: date('so_date').notNull(),
    clientId: uuid('client_id').references(() => clients.id),
    customerName: text('customer_name'),
    clientPoNo: text('client_po_no'),
    type: soTypeEnum('type').notNull(),
    status: soStatusEnum('status').notNull().default('open'),
    gstPercent: numeric('gst_percent', { precision: 5, scale: 2 }).notNull().default('18.00'),
    // ADR-243 (migration 0212): SGST + CGST or IGST, decided by the server from
    // the customer's State on every save. NULL = state unknown (warn only) or
    // an SO not saved since 0212. CHECK sales_orders_tax_type_check.
    taxType: text('tax_type').$type<'sgst_cgst' | 'igst'>(),
    // ADR-243 (0212): Place of Supply (GST State Code) the tax type came from.
    placeOfSupply: char('place_of_supply', { length: 2 }),
    // 0184: uuid FK (was text holding a uuid). Only an Active BOM may be
    // linked — checked by the SO service when the link is set or changed.
    bomMasterId: uuid('bom_master_id').references((): AnyPgColumn => bomMasters.id),
    bomStatus: text('bom_status'),
    costCenter: text('cost_center'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0220) — the cancel's reason / stamp.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('sales_orders_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('sales_orders_company_legacy_code_idx')
      .on(t.companyId, t.legacyCode)
      .where(sql`${t.legacyCode} is not null`),
    uniqueIndex('sales_orders_company_internal_so_no_uniq')
      .on(t.companyId, sql`lower(${t.internalSoNo})`)
      .where(sql`${t.deletedAt} is null and ${t.internalSoNo} is not null`),
    index('sales_orders_company_client_idx')
      .on(t.companyId, t.clientId)
      .where(sql`${t.deletedAt} is null`),
    index('sales_orders_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('sales_orders_company_date_idx')
      .on(t.companyId, t.soDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('sales_orders_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('sales_orders_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const salesOrderLines = pgTable(
  'sales_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    partName: text('part_name').notNull(),
    material: text('material'),
    drawingNo: text('drawing_no'),
    // The customer's DRAWING REVISION, as written on the drawing they sent —
    // often a letter ('A', 'B'), sometimes a number. Typed on the SO line and
    // compulsory on the form (migration 0119).
    //
    // Independent of drawingFilePath. 0112 had made this an integer the server
    // owned, climbing by one whenever the drawing FILE changed; that welded two
    // separate facts together, so a revision could not be recorded without an
    // upload and re-uploading invented one that does not exist on paper. Nothing
    // on the server computes this value any more.
    //
    // The default exists for the server paths that insert a line without naming
    // a revision (BOM cascade, JW-sourced lines); "compulsory" is enforced on
    // the form, the only layer that can ask a human.
    revision: text('revision').notNull().default('0'),
    drawingFilePath: text('drawing_file_path'),
    uom: uomEnum('uom').notNull().default('NOS'),
    orderQty: integer('order_qty').notNull(),
    rate: numeric('rate', { precision: 12, scale: 2 }).notNull().default('0'),
    dueDate: date('due_date'),
    // Cumulative customer-dispatched qty (migration 0050). Maintained by the
    // customer-dispatches service; drives pending-dispatch + invoice gating.
    dispatchedQty: integer('dispatched_qty').notNull().default(0),
    clientPoLineNo: text('client_po_line_no'),
    // ADR-236 (migration 0211): the line's own optional Remarks.
    remarks: text('remarks'),
    status: soStatusEnum('status').notNull().default('open'),
    // ADR-196 (0177): the line was CLOSED short (ERPNext Sales Order "Close").
    // status stays 'closed' (so_status is NOT widened, as ADR-194 R6); these
    // record who / when / why, all or none (CHECK). Every Pending / to-plan /
    // dispatchable reader drops the undelivered qty of a line with
    // short_closed_at set.
    shortClosedAt: timestamp('short_closed_at', { withTimezone: true }),
    shortClosedBy: uuid('short_closed_by').references(() => users.id),
    shortCloseReason: text('short_close_reason'),
    // BOM-8 cascade source: when set, SO line creation walks the BOM lines
    // and spawns child JCs / PRs based on bom_type. Forward-ref to bomMasters
    // defined later in this file.
    sourceBomMasterId: uuid('source_bom_master_id').references((): AnyPgColumn => bomMasters.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('sales_order_lines_item_revision_idx').on(t.itemRevisionId),
    uniqueIndex('sales_order_lines_so_line_uniq')
      .on(t.salesOrderId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('sales_order_lines_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('sales_order_lines_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('sales_order_lines_source_bom_idx')
      .on(t.sourceBomMasterId)
      .where(sql`${t.sourceBomMasterId} is not null`),
    check('sales_order_lines_order_qty_positive', sql`${t.orderQty} > 0`),
    // ADR-196 (0177) — who / when / why of a short close, all or none.
    check(
      'sales_order_lines_short_close_all_or_none',
      sql`(${t.shortClosedAt} is null and ${t.shortClosedBy} is null and ${t.shortCloseReason} is null)
        or (${t.shortClosedAt} is not null and ${t.shortClosedBy} is not null
            and length(btrim(${t.shortCloseReason})) > 0)`,
    ),
    index('sales_order_lines_short_closed_idx')
      .on(t.salesOrderId)
      .where(sql`${t.deletedAt} is null and ${t.shortClosedAt} is not null`),
    pgPolicy('sales_order_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('sales_order_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// Append-only drawing history for a sales-order line (migration 0112).
//
// One row per revision of that line's drawing FILE. Rev 0 is the drawing the
// line was born with; every later row is a replacement or a removal. Rows are
// never updated and never deleted — an old drawing stays reachable forever,
// which is the whole point (the files themselves were never deleted either:
// uploadFile timestamps every name and never upserts).
//
// drawingFilePath is null ONLY on an 'removed' row. drawingNo/itemCodeText are
// snapshots taken at the moment of the change so the history still reads
// correctly after the line is re-pointed at another item.
//
// Mirrors route_card_revisions / bom_master_revisions: parent carries the
// current number, this table carries the trail.
export const soLineDrawingRevisions = pgTable(
  'so_line_drawing_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    soLineId: uuid('so_line_id')
      .notNull()
      .references(() => salesOrderLines.id, { onDelete: 'cascade' }),
    /** "the Nth time this line's drawing changed" — NOT the line's Rev, which
     *  since 0119 is free text a human types. This stays an integer because it
     *  orders the history and backs a (so_line_id, revision_no) unique index. */
    revisionNo: integer('revision_no').notNull(),
    /** The line's typed Rev at the moment this drawing change was recorded, so a
     *  history row can still say which drawing revision it belonged to. Null on
     *  rows written before 0119 only if the backfill could not reach them — the
     *  backfill is exact, because until 0119 the two were the same number. */
    lineRevisionText: text('line_revision_text'),
    /** 'added' | 'replaced' | 'removed' — kept as text, not an enum: this is a
     *  descriptive label, and a new kind of change should not need a migration
     *  to the type graph. */
    action: text('action').notNull(),
    drawingFilePath: text('drawing_file_path'),
    drawingNo: text('drawing_no'),
    itemCodeText: text('item_code_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('so_line_drawing_revisions_line_rev_uniq').on(t.soLineId, t.revisionNo),
    index('so_line_drawing_revisions_so_idx').on(t.salesOrderId),
    index('so_line_drawing_revisions_line_created_idx').on(t.soLineId, t.createdAt),
    pgPolicy('so_line_drawing_revisions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('so_line_drawing_revisions_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// SO Delivery Schedule / Milestones (ISSUE-015, migration 0056). Legacy
// soHeaderForm "📅 Delivery Schedule / Milestones": repeatable delivery lots
// {lot#, qty, dueDate, remarks} planned against an SO (`_soMilestones`). SO-level
// (not per-line). Child rows merged like sales_order_lines — soft-delete rows
// absent from an update payload.
export const soMilestones = pgTable(
  'so_milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    lotNo: integer('lot_no').notNull(),
    qty: integer('qty').notNull().default(0),
    dueDate: date('due_date'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('so_milestones_so_idx')
      .on(t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('so_milestones_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('so_milestones_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type SoMilestoneRow = typeof soMilestones.$inferSelect;
export type NewSoMilestoneRow = typeof soMilestones.$inferInsert;

export const jobWorkOrders = pgTable(
  'job_work_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    jwDate: date('jw_date').notNull(),
    clientId: uuid('client_id').references(() => clients.id),
    customerName: text('customer_name'),
    clientPoNo: text('client_po_no'),
    status: soStatusEnum('status').notNull().default('open'),
    // GST % on the JWSO header (migration 0061) — parity with sales_orders so
    // the JWSO form shows subtotal / GST / grand totals.
    gstPercent: numeric('gst_percent', { precision: 5, scale: 2 }).notNull().default('18'),
    // ADR-243 (migration 0212): same two facts as sales_orders.tax_type /
    // place_of_supply. CHECK job_work_orders_tax_type_check.
    taxType: text('tax_type').$type<'sgst_cgst' | 'igst'>(),
    placeOfSupply: char('place_of_supply', { length: 2 }),
    remarks: text('remarks'),
    // Client material details (header-level, migration 0053).
    clientMaterial: text('client_material'),
    clientMaterialQty: numeric('client_material_qty', { precision: 12, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0220) — the cancel's reason / stamp.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('job_work_orders_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('job_work_orders_company_client_idx')
      .on(t.companyId, t.clientId)
      .where(sql`${t.deletedAt} is null`),
    index('job_work_orders_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('job_work_orders_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('job_work_orders_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jobWorkOrderLines = pgTable(
  'job_work_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jobWorkOrderId: uuid('job_work_order_id')
      .notNull()
      .references(() => jobWorkOrders.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    partName: text('part_name').notNull(),
    material: text('material'),
    drawingNo: text('drawing_no'),
    // ADR-236 (migration 0210): POL, the customer's PO line number — same
    // column as sales_order_lines.client_po_line_no. Compulsory on input
    // (packages/shared/src/lib/pol.ts); nullable for lines saved before 0210.
    clientPoLineNo: text('client_po_line_no'),
    // ADR-236 (migration 0211): the line's own optional Remarks.
    remarks: text('remarks'),
    // The customer's DRAWING REVISION and the drawing FILE (migration 0120),
    // the sales-order line's two columns copied deliberately so a JWSO line and
    // an SO line are the same shape and one screen can serve both. Before this
    // a Job Card raised from a JWSO line had no drawing to show, while the same
    // card raised from an SO line did.
    //
    // Free text, independent of the file, exactly as on the SO line since 0119:
    // it is what is printed on the customer's drawing, not a counter the server
    // owns. The default backfills existing lines; "compulsory" is enforced on
    // the form, the only layer that can ask a human.
    revision: text('revision').notNull().default('0'),
    // Storage path inside the private `qc-docs` bucket, under
    // <company_id>/jw-line-drawings/. Null when the line has no drawing.
    drawingFilePath: text('drawing_file_path'),
    uom: uomEnum('uom').notNull().default('NOS'),
    orderQty: integer('order_qty').notNull(),
    rate: numeric('rate', { precision: 12, scale: 2 }).notNull().default('0'),
    // ADR-203: the customer's raw material for THIS line — the `<item>-RM` item
    // and the per-customer party material (register) it is booked under. Set
    // by the server on every JWSO save; never typed.
    rmItemId: uuid('rm_item_id').references((): AnyPgColumn => items.id, { onDelete: 'restrict' }),
    partyMaterialId: uuid('party_material_id').references((): AnyPgColumn => partyMaterials.id, {
      onDelete: 'restrict',
    }),
    // Job-work reconciliation counters (migration 0074): processed goods
    // returned to the customer, and quantity billed on the labour invoice.
    // Guards read these to cap returns (<= produced) and invoices (<= returned).
    returnedQty: integer('returned_qty').notNull().default(0),
    invoicedQty: integer('invoiced_qty').notNull().default(0),
    dueDate: date('due_date'),
    status: soStatusEnum('status').notNull().default('open'),
    // R6 (ADR-194): short-close a line — closed with a recorded shortfall.
    // status stays 'closed' (the shared so_status enum is NOT widened); these
    // flag columns record that the close left an unmet balance and why.
    shortClosedAt: timestamp('short_closed_at', { withTimezone: true }),
    shortClosedBy: uuid('short_closed_by').references(() => users.id),
    shortCloseReason: text('short_close_reason'),
    // BOM-8 for job work (migration 0086): when set, the BOM cascade spawns a
    // child Job Card per component and readiness becomes weakest-component
    // rather than this line's own output. A BOM containing a `purchase`
    // component is refused at the service — job work uses client material.
    sourceBomMasterId: uuid('source_bom_master_id').references((): AnyPgColumn => bomMasters.id, {
      onDelete: 'restrict',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('job_work_order_lines_item_revision_idx').on(t.itemRevisionId),
    uniqueIndex('job_work_order_lines_jw_line_uniq')
      .on(t.jobWorkOrderId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('job_work_order_lines_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('job_work_order_lines_source_bom_idx')
      .on(t.sourceBomMasterId)
      .where(sql`${t.sourceBomMasterId} is not null`),
    check('job_work_order_lines_order_qty_positive', sql`${t.orderQty} > 0`),
    check('job_work_order_lines_returned_cap', sql`${t.returnedQty} <= ${t.orderQty}`),
    check(
      'job_work_order_lines_counters_check',
      sql`${t.returnedQty} >= 0 AND ${t.invoicedQty} >= 0 AND ${t.invoicedQty} <= ${t.returnedQty}`,
    ),
    index('job_work_order_lines_rm_item_idx')
      .on(t.rmItemId)
      .where(sql`${t.deletedAt} is null AND ${t.rmItemId} is not null`),
    index('job_work_order_lines_party_material_idx')
      .on(t.partyMaterialId)
      .where(sql`${t.deletedAt} is null AND ${t.partyMaterialId} is not null`),
    pgPolicy('job_work_order_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('job_work_order_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 5 tables — Procurement (T-035b) ────────────────────────────────
//
// 5 new tables: purchase_requests, purchase_orders, purchase_order_lines,
// goods_receipt_notes, goods_receipt_note_lines, store_transactions.
// Plus jc_ops gets two new FK columns (outsource_pr_id,
// outsource_po_line_id) defined inline above. The legacy text columns
// (outsource_pr_no, outsource_po_no) were dropped by
// 0014_phase5_jc_ops_drop_legacy.sql once T-035c backfill was verified.
// Forward references via AnyPgColumn handle the circular dep between
// jc_ops and PR/PO_line.

export const purchaseRequests = pgTable(
  'purchase_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    prDate: date('pr_date').notNull(),
    status: prStatusEnum('status').notNull().default('open'),
    prType: prTypeEnum('pr_type').notNull().default('standard'),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    vendorCodeText: text('vendor_code_text'),
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name'),
    // Decimal (KGS / MTR) — 0172; NOS / SET stay whole by the API rule.
    qty: stockQty('qty').notNull(),
    estCost: numeric('est_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    requiredDate: date('required_date'),
    sourceJcOpId: uuid('source_jc_op_id').references((): AnyPgColumn => jcOps.id, {
      onDelete: 'set null',
    }),
    sourceSoLineId: uuid('source_so_line_id').references(() => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    // ADR-225 phase 4 (0204) — the Multi-Level Plan row this PR was raised
    // from (a Buy row). Bound to demand exactly like source_so_line_id.
    mlPlanNodeId: uuid('ml_plan_node_id').references((): AnyPgColumn => mlPlanNodes.id),
    operation: text('operation'),
    remarks: text('remarks'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    poId: uuid('po_id').references((): AnyPgColumn => purchaseOrders.id, {
      onDelete: 'set null',
    }),
    poCreatedAt: timestamp('po_created_at', { withTimezone: true }),
    // SHORT-CLOSE (migration 0117, ADR-152 gap 6) — "we ordered 10 of 100 and
    // the rest is not coming". Deliberately NOT the same as editing qty down:
    // the PR still records that 100 was asked for, and separately that the
    // remainder was abandoned, by whom and why. While balance_closed_at is set
    // the derived balanceQty reports 0 and the PR drops out of the PO picker.
    balanceClosedAt: timestamp('balance_closed_at', { withTimezone: true }),
    balanceClosedBy: uuid('balance_closed_by').references(() => users.id),
    balanceClosedReason: text('balance_closed_reason'),
    // ADR-197 (0178) — who rejected the PR, when and why (as purchase_orders).
    rejectedBy: uuid('rejected_by').references(() => users.id),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('purchase_requests_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_requests_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_requests_company_vendor_idx')
      .on(t.companyId, t.vendorId)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_requests_source_jc_op_idx')
      .on(t.sourceJcOpId)
      .where(sql`${t.sourceJcOpId} is not null AND ${t.deletedAt} is null`),
    index('purchase_requests_ml_plan_node_idx')
      .on(t.mlPlanNodeId)
      .where(sql`${t.mlPlanNodeId} is not null`),
    // Drives the "still to order" list (migration 0117): a short-closed PR must
    // drop out of the PO form's picker even though its arithmetic balance is
    // still positive.
    index('purchase_requests_balance_open_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null AND ${t.balanceClosedAt} is null`),
    check('purchase_requests_qty_positive', sql`${t.qty} > 0`),
    // A closed balance must carry BOTH a closer and a reason — enforced at the
    // database, not only in Zod, so a direct SQL fix cannot leave an
    // unexplained abandonment (migration 0117).
    check(
      'purchase_requests_balance_close_complete',
      sql`${t.balanceClosedAt} is null OR (${t.balanceClosedBy} is not null AND length(btrim(coalesce(${t.balanceClosedReason}, ''))) > 0)`,
    ),
    check(
      'purchase_requests_vendor_check',
      sql`num_nonnulls(${t.vendorId}, ${t.vendorCodeText}) >= 1`,
    ),
    check('purchase_requests_item_check', sql`num_nonnulls(${t.itemId}, ${t.itemCodeText}) >= 1`),
    pgPolicy('purchase_requests_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('purchase_requests_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    poDate: date('po_date').notNull(),
    poType: poTypeEnum('po_type').notNull().default('standard'),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    vendorCodeText: text('vendor_code_text'),
    status: poStatusEnum('status').notNull().default('draft'),
    dueDate: date('due_date'),
    // 'sgst_cgst' | 'igst' | null — CHECK purchase_orders_tax_type_check (0182).
    taxType: text('tax_type').$type<'sgst_cgst' | 'igst'>(),
    sgstPct: numeric('sgst_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    cgstPct: numeric('cgst_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    igstPct: numeric('igst_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    // Stored computed totals (migration 0078) — mirror of the invoices header
    // (subtotal / gst_amount / grand_total). The PO form's Grand Total preview
    // (`_poUpdateTotal()` L25502) was never persisted; these make it durable.
    // subtotal = Σ(qty×rate); tax_amount = subtotal×(sgst+cgst+igst)/100;
    // total_amount = subtotal + tax_amount. NOT the legal CGST/SGST/IGST split
    // (out of scope) — an internal roll-up only.
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    prCodeText: text('pr_code_text'),
    // Forward FK to the source Purchase Request (migration 0075, ADR-080). Was
    // previously modelled only as the reverse purchase_requests.po_id + the
    // free-text pr_code_text snapshot; this makes PR->PO navigable both ways.
    prId: uuid('pr_id').references(() => purchaseRequests.id, { onDelete: 'set null' }),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalRemarks: text('approval_remarks'),
    rejectedBy: uuid('rejected_by').references(() => users.id),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    // ADR-189 (0151) — who stopped an issued PO, when and why (all or none).
    shortClosedAt: timestamp('short_closed_at', { withTimezone: true }),
    shortClosedBy: uuid('short_closed_by').references(() => users.id),
    shortCloseReason: text('short_close_reason'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // ADR-189 (0151) — who / when / why of a short close, all or none.
    check(
      'purchase_orders_short_close_all_or_none',
      sql`(${t.shortClosedAt} is null and ${t.shortClosedBy} is null and ${t.shortCloseReason} is null)
        or (${t.shortClosedAt} is not null and ${t.shortClosedBy} is not null
            and length(btrim(${t.shortCloseReason})) > 0)`,
    ),
    uniqueIndex('purchase_orders_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_orders_company_vendor_idx')
      .on(t.companyId, t.vendorId)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_orders_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_orders_company_date_idx')
      .on(t.companyId, t.poDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('purchase_orders_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('purchase_orders_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name').notNull(),
    // Decimal (KGS / MTR) — 0172; NOS / SET stay whole by the API rule.
    qty: stockQty('qty').notNull(),
    rate: numeric('rate', { precision: 12, scale: 2 }).notNull().default('0'),
    receivedQty: stockQty('received_qty').notNull().default(0),
    /** ADR-320 (0262) — the qty last APPROVED; null = never approved. Kept
     *  through an edit that sends the PO back for re-approval. Written ONLY by
     *  stampPoApprovedQty (modules/purchase-orders). Read by SO Status. */
    approvedQty: stockQty('approved_qty'),
    dueDate: date('due_date'),
    sourceSoLineId: uuid('source_so_line_id').references(() => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    sourceJcOpId: uuid('source_jc_op_id').references((): AnyPgColumn => jcOps.id, {
      onDelete: 'set null',
    }),
    // The Purchase Request this LINE was raised from (0103). One PO may now
    // cover several PRs — one per line — so the link lives here, not only on
    // the header's single `pr_id`. Nullable: a line typed by hand on the PO
    // form has no PR behind it.
    sourcePrId: uuid('source_pr_id').references((): AnyPgColumn => purchaseRequests.id, {
      onDelete: 'set null',
    }),
    // ADR-217 / migration 0200 — the non-conformance this line answers, beside
    // the three `source_*` links above. A PO is normally raised against a
    // Purchase Request (ADR-138); a return to vendor is raised against the NC
    // instead, which is a stronger document — it names an inspector, a quantity,
    // a reason and a vendor.
    sourceNcId: uuid('source_nc_id').references((): AnyPgColumn => ncRegister.id, {
      onDelete: 'set null',
    }),
    ramRemark: text('ram_remark'),
    lineRemarks: text('line_remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('purchase_order_lines_po_line_uniq')
      .on(t.purchaseOrderId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_order_lines_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('purchase_order_lines_so_line_idx')
      .on(t.sourceSoLineId)
      .where(sql`${t.sourceSoLineId} is not null`),
    index('purchase_order_lines_jc_op_idx')
      .on(t.sourceJcOpId)
      .where(sql`${t.sourceJcOpId} is not null`),
    index('purchase_order_lines_source_pr_idx')
      .on(t.sourcePrId)
      .where(sql`${t.deletedAt} is null`),
    check('purchase_order_lines_qty_positive', sql`${t.qty} > 0`),
    check(
      'purchase_order_lines_received_qty_check',
      // Allow up to 10% over-receipt (legitimate vendor over-shipments).
      sql`${t.receivedQty} >= 0 AND ${t.receivedQty} <= ${t.qty} * 1.1`,
    ),
    pgPolicy('purchase_order_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('purchase_order_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// An outsourced operation and the purchase order lines that cover it (0118,
// ADR-152 phase 4). One row per (op, PO line) carrying the quantity that link
// buys, so an op split across two purchase orders is found from EITHER of them
// and its outsourced quantity is the SUM of its live links.
//
// `jc_ops.outsource_po_line_id` is deliberately kept and still written with the
// FIRST link (exactly as `machines.machine_type` was kept in 0116) so every
// screen and cascade that still reads the column keeps working while callers
// move across one at a time.
export const jcOpPoLines = pgTable(
  'jc_op_po_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jcOpId: uuid('jc_op_id')
      .notNull()
      .references(() => jcOps.id, { onDelete: 'cascade' }),
    purchaseOrderLineId: uuid('purchase_order_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id, { onDelete: 'cascade' }),
    /** How much of this operation this particular PO line covers. */
    qty: numeric('qty', { precision: 14, scale: 3 }).notNull(), // 0184: was integer
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // One link per (op, line): a second PO for the same op on the SAME line is a
    // mistake, not a second lane. A second lane is a different line.
    uniqueIndex('jc_op_po_lines_op_line_uniq')
      .on(t.jcOpId, t.purchaseOrderLineId)
      .where(sql`${t.deletedAt} is null`),
    // The two directions the cascades travel: a challan/receipt arrives holding
    // a PO line and needs its ops; the job card screen holds an op and needs
    // its lines.
    index('jc_op_po_lines_po_line_idx')
      .on(t.purchaseOrderLineId)
      .where(sql`${t.deletedAt} is null`),
    index('jc_op_po_lines_jc_op_idx')
      .on(t.jcOpId)
      .where(sql`${t.deletedAt} is null`),
    check('jc_op_po_lines_qty_positive', sql`${t.qty} > 0`),
    pgPolicy('jc_op_po_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jc_op_po_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const goodsReceiptNotes = pgTable(
  'goods_receipt_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    grnDate: date('grn_date').notNull(),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id, {
      onDelete: 'set null',
    }),
    poCodeText: text('po_code_text'),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    vendorCodeText: text('vendor_code_text'),
    dcNo: text('dc_no'),
    // Forward FK to the source Delivery Challan for OSP-return GRNs (migration
    // 0075, ADR-080). The auto-GRN path holds the DC id but previously stored
    // only dc_no text, leaving GRN->DC unnavigable.
    deliveryChallanId: uuid('delivery_challan_id').references(() => deliveryChallans.id, {
      onDelete: 'set null',
    }),
    invoiceNo: text('invoice_no'),
    remarks: text('remarks'),
    // ── Replacement receipt for a return-to-vendor NC (migration 0122, §5).
    // Set on the auto-GRN raised when an NC challan is received back, so
    // Incoming QC can credit the NC's cleared/failed qty.
    ncId: uuid('nc_id').references((): AnyPgColumn => ncRegister.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0220) — the cancel's reason / stamp.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('goods_receipt_notes_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('goods_receipt_notes_company_po_idx')
      .on(t.companyId, t.purchaseOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('goods_receipt_notes_company_vendor_idx')
      .on(t.companyId, t.vendorId)
      .where(sql`${t.deletedAt} is null`),
    index('goods_receipt_notes_company_date_idx')
      .on(t.companyId, t.grnDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('goods_receipt_notes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('goods_receipt_notes_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const goodsReceiptNoteLines = pgTable(
  'goods_receipt_note_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    goodsReceiptNoteId: uuid('goods_receipt_note_id')
      .notNull()
      .references(() => goodsReceiptNotes.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLines.id, {
      onDelete: 'set null',
    }),
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name').notNull(),
    // Decimal (KGS / MTR) — 0172.
    receivedQty: stockQty('received_qty').notNull(),
    // 0237 — the NC this replacement line settles (copied from the return DC
    // line at receipt). Null on every other GRN line; pre-0237 rows backfilled
    // from the header nc_id.
    ncId: uuid('nc_id').references((): AnyPgColumn => ncRegister.id, { onDelete: 'set null' }),
    dcRefNo: text('dc_ref_no'),
    qcStatus: grnQcStatusEnum('qc_status').notNull().default('pending'),
    qcAcceptedQty: stockQty('qc_accepted_qty').notNull().default(0),
    qcRejectedQty: stockQty('qc_rejected_qty').notNull().default(0),
    qcDate: date('qc_date'),
    qcRemarks: text('qc_remarks'),
    qcInspectedBy: uuid('qc_inspected_by').references(() => users.id),
    // Named QC inspector typed on the QC Call Register (may differ from the
    // submitting account qc_inspected_by). Mandatory on the form. Mig 0072.
    qcInspectedByText: text('qc_inspected_by_text'),
    // Incoming-QC report attachment — Storage path (qc-docs bucket) + file name
    // for the inspection report on this GRN line (legacy _viewQCReport). Mig 0043.
    qcReportPath: text('qc_report_path'),
    qcReportName: text('qc_report_name'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('goods_receipt_note_lines_grn_line_uniq')
      .on(t.goodsReceiptNoteId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('goods_receipt_note_lines_po_line_idx')
      .on(t.purchaseOrderLineId)
      .where(sql`${t.purchaseOrderLineId} is not null`),
    index('goods_receipt_note_lines_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('goods_receipt_note_lines_qc_status_idx')
      .on(t.companyId, t.qcStatus)
      .where(sql`${t.deletedAt} is null`),
    check('goods_receipt_note_lines_received_qty_nonneg', sql`${t.receivedQty} >= 0`),
    check('goods_receipt_note_lines_qc_accepted_qty_nonneg', sql`${t.qcAcceptedQty} >= 0`),
    check('goods_receipt_note_lines_qc_rejected_qty_nonneg', sql`${t.qcRejectedQty} >= 0`),
    check(
      'goods_receipt_note_lines_qc_total_check',
      sql`${t.qcAcceptedQty} + ${t.qcRejectedQty} <= ${t.receivedQty}`,
    ),
    pgPolicy('goods_receipt_note_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('goods_receipt_note_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
    // QC role may UPDATE only the QC fields. Forward-defined for Phase 6.
    // Drizzle's pgPolicy doesn't support column-level GRANT — we declare the
    // intent here and the hand-written 0011_phase5_qc_grants.sql migration
    // pins down the exact GRANT UPDATE (qc_status, ...) ON TABLE.
    pgPolicy('goods_receipt_note_lines_qc_update', {
      for: 'update',
      to: 'authenticated',
      using: sql`current_user_role() = 'qc' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'qc' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-372 — the QC reports of a GRN line after its first one, which stays in
// goods_receipt_note_lines.qc_report_path (lib/grn-line-reports.ts). Only the API
// writes: read policy only. Mig 0290.
export const grnLineQcReports = pgTable(
  'grn_line_qc_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    grnLineId: uuid('grn_line_id')
      .notNull()
      .references(() => goodsReceiptNoteLines.id, { onDelete: 'cascade' }),
    // The order the files were picked.
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
    storagePath: text('storage_path').notNull(),
    fileName: text('file_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    unique('grn_line_qc_reports_line_path_uq').on(t.grnLineId, t.storagePath),
    check('grn_line_qc_reports_storage_path_check', sql`btrim(${t.storagePath}) <> ''`),
    check('grn_line_qc_reports_file_name_check', sql`btrim(${t.fileName}) <> ''`),
    pgPolicy('grn_line_qc_reports_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const storeTransactions = pgTable(
  'store_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    txnDate: date('txn_date').notNull(),
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    txnType: storeTxnTypeEnum('txn_type').notNull(),
    qty: stockQty('qty').notNull(),
    sourceType: storeTxnSourceTypeEnum('source_type').notNull(),
    sourceRef: text('source_ref').notNull(),
    stockBefore: stockQty('stock_before').notNull(),
    stockAfter: stockQty('stock_after').notNull(),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    // Phase C (0233): the Item + Rev bucket this move hits; null = blank bucket (old stock / Buy item).
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('store_transactions_item_revision_idx').on(t.itemRevisionId),
    index('store_transactions_company_item_date_idx').on(t.companyId, t.itemId, t.txnDate),
    index('store_transactions_company_source_idx').on(t.companyId, t.sourceType, t.sourceRef),
    index('store_transactions_company_date_idx').on(t.companyId, t.txnDate),
    check('store_transactions_qty_positive', sql`${t.qty} > 0`),
    pgPolicy('store_transactions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('store_transactions_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
    // No UPDATE/DELETE policies — append-only, like op_log per ADR-011 #4.
  ],
).enableRLS();

// ─── SO stock reservation (migration 0099, reshaped by 0141 / ADR-180) ───
// Books on-hand stock to a specific SO line WITHOUT moving it. Reserving
// writes NO store_transactions row: physical stock stays where it is and only
// the AVAILABLE figure falls (available = physical − active reserved).
// Dispatch consumes the booking (consumed_qty up) and posts the one real
// stock-out; releasing gives pieces back (released_qty up). The old "hard
// move" of 0099 — a 'reservation' ledger row at reserve time — is retired;
// both databases held zero such rows when 0141 landed.
export const soStockReservations = pgTable(
  'so_stock_reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    // SO line id for an SO plan, JW line id for a JW plan (mirrors plans.soLineId).
    soLineId: uuid('so_line_id').notNull(),
    soCodeText: text('so_code_text').notNull(),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    itemCodeText: text('item_code_text'),
    qty: integer('qty').notNull(),
    /** Of `qty`, how many pieces have actually shipped (migration 0141). */
    consumedQty: integer('consumed_qty').notNull().default(0),
    /** Of `qty`, how many were given back to free stock. */
    releasedQty: integer('released_qty').notNull().default(0),
    /** 'auto_production' (written by a Production Order close) | 'manual'. */
    reservationSource: text('reservation_source').notNull().default('manual'),
    productionOrderId: uuid('production_order_id').references(
      (): AnyPgColumn => productionOrders.id,
      { onDelete: 'set null' },
    ),
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    /** The close that created this automatic booking. UNIQUE while live, so a
     *  replayed close API call cannot book the same pieces twice. */
    productionOrderCloseId: uuid('production_order_close_id').references(
      (): AnyPgColumn => productionOrderCloses.id,
      { onDelete: 'set null' },
    ),
    releaseReason: text('release_reason'),
    // 'active' | 'partially_consumed' | 'consumed' | 'released' | 'cancelled'
    status: text('status').notNull().default('active'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Phase C (0233): the Item + Rev bucket booked; null = blank bucket.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('so_stock_reservations_item_revision_idx').on(t.itemRevisionId),
    index('so_stock_reservations_company_line_idx').on(t.companyId, t.soLineId),
    index('so_stock_reservations_company_item_idx').on(t.companyId, t.itemId),
    check('so_stock_reservations_qty_positive', sql`${t.qty} > 0`),
    check(
      'so_stock_reservations_status_valid',
      sql`${t.status} IN ('active', 'partially_consumed', 'consumed', 'released', 'cancelled', 'dispatched')`,
    ),
    check(
      'so_stock_reservations_source_valid',
      sql`${t.reservationSource} IN ('auto_production', 'manual')`,
    ),
    check(
      'so_stock_reservations_settled_within_qty',
      sql`${t.consumedQty} >= 0 AND ${t.releasedQty} >= 0 AND ${t.consumedQty} + ${t.releasedQty} <= ${t.qty}`,
    ),
    uniqueIndex('so_stock_reservations_close_uniq')
      .on(t.productionOrderCloseId)
      .where(sql`${t.productionOrderCloseId} is not null AND ${t.deletedAt} is null`),
    pgPolicy('so_stock_reservations_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('so_stock_reservations_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── T-042: item stock balance cache ─────────────────────────────────────
// Incrementally-maintained materialization of v_item_stock (which is now
// a view over this table). Updated by an AFTER INSERT trigger on
// store_transactions defined in migration 0020. No app-level writes —
// the trigger function runs with SECURITY DEFINER and is the only writer.
// Drizzle entry exists for type safety + future readers; nothing here
// inserts/updates directly.

export const itemStockBalances = pgTable(
  'item_stock_balances',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    onHandQty: stockQty('on_hand_qty').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.itemId] }),
    index('item_stock_balances_company_idx').on(t.companyId),
    pgPolicy('item_stock_balances_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // No write policy — the SECURITY DEFINER trigger is the only writer.
  ],
).enableRLS();

// ─── Phase 6 tables — NC + Dispatch (T-039) ───────────────────────────────
// Per ADR-017. Three transactional tables. Legacy `dispatchLog`,
// `jwDCOutward`, `jwDCInward`, `partyMaterials`, `partyGrn`, `ospDC`,
// `outsourceJobs`, `storeIssues` are all doc_missing and intentionally not
// migrated — T-040+ workflows will design fresh tables when UX requirements
// are clear (matches the qcAssignments / qcDocUploads carve-out from ADR-016).

export const ncRegister = pgTable(
  'nc_register',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    ncDate: date('nc_date').notNull(),
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id),
    jcOpId: uuid('jc_op_id').references((): AnyPgColumn => jcOps.id, {
      onDelete: 'set null',
    }),
    opSeq: integer('op_seq'),
    operationText: text('operation_text'),
    qcOperationText: text('qc_operation_text'),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    itemCodeText: text('item_code_text').notNull(),
    itemNameText: text('item_name_text'),
    // 0184: the live SO link; soCodeText stays as its snapshot (read soId first).
    soId: uuid('so_id').references((): AnyPgColumn => salesOrders.id, { onDelete: 'set null' }),
    soCodeText: text('so_code_text'),
    machineCodeText: text('machine_code_text'),
    // Operator who ran the rejected op — legacy Report-NC captured this. Mig 0043.
    operatorText: text('operator_text'),
    rejectedQty: numeric('rejected_qty', { precision: 14, scale: 3 }).notNull(),
    reasonCategory: ncReasonCategoryEnum('reason_category').notNull().default('other'),
    reason: text('reason'),
    disposition: ncDispositionEnum('disposition'),
    dispositionDate: date('disposition_date'),
    dispositionByText: text('disposition_by_text'),
    dispositionRemarks: text('disposition_remarks'),
    // ADR-197 (0178) — the user who decided the disposition; read
    // dispositionBy ?? dispositionByText (the typed snapshot).
    dispositionBy: uuid('disposition_by').references(() => users.id),
    dispositionAt: timestamp('disposition_at', { withTimezone: true }),
    reworkJcCodeText: text('rework_jc_code_text'),
    reworkOpSeq: integer('rework_op_seq'),
    reworkDoneQty: numeric('rework_done_qty', { precision: 14, scale: 3 }),
    scrapCost: numeric('scrap_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    status: ncStatusEnum('status').notNull().default('pending'),
    // ── QC–NC handling (migration 0122, docs/QC-NC-HANDLING-DESIGN.md §3) ──
    // The inspection that raised this NC, and the GRN line for an Incoming-QC
    // reject — the two ends of the spec's traceability chain that were missing.
    qcLogId: uuid('qc_log_id').references((): AnyPgColumn => opLog.id, { onDelete: 'set null' }),
    grnLineId: uuid('grn_line_id').references((): AnyPgColumn => goodsReceiptNoteLines.id, {
      onDelete: 'set null',
    }),
    // ADR-247 (0213): customer material deviated at Party GRN Incoming QC.
    partyGrnLineId: uuid('party_grn_line_id').references((): AnyPgColumn => partyGrnLines.id),
    // Sibling on a partial disposition: this row holds the remainder that is
    // still pending, and points at the row whose disposition split it.
    splitFromNcId: uuid('split_from_nc_id').references((): AnyPgColumn => ncRegister.id, {
      onDelete: 'set null',
    }),
    // The NC whose return-to-vendor REPLACEMENT this NC was raised on: Incoming
    // QC rejects a replacement GRN line (header nc_id set) and the piece carries
    // forward into this new NC. Migration 0129 (audit gap G8).
    parentNcId: uuid('parent_nc_id').references((): AnyPgColumn => ncRegister.id, {
      onDelete: 'set null',
    }),
    childJobCardId: uuid('child_job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    deliveryChallanId: uuid('delivery_challan_id').references(
      (): AnyPgColumn => deliveryChallans.id,
      { onDelete: 'set null' },
    ),
    // ADR-217 / migration 0200 — the zero-value job-work order this return
    // raised. Before it, a return was the only material movement with no
    // purchase order, and the challan and GRN both put the NC code in a column
    // named `po_code_text`. One per NC (partial unique index).
    replacementPoId: uuid('replacement_po_id').references((): AnyPgColumn => purchaseOrders.id, {
      onDelete: 'set null',
    }),
    // ADR-217 — which outward challan the rejected pieces went out on. NOT
    // derivable: there is no piece, lot or batch tracking in this system, so for
    // an NC raised at the machine the only source is the person who packed it.
    // Null is a correct answer (nothing was sent out, or nobody could say).
    sourceDeliveryChallanId: uuid('source_delivery_challan_id').references(
      (): AnyPgColumn => deliveryChallans.id,
      { onDelete: 'set null' },
    ),
    // The quantity ledger. rejected_qty is what this row owes; cleared+failed
    // is what recovery has resolved; the difference is the open qty every
    // gate reads. rtv_* track the return-to-vendor round trip.
    rtvSentQty: numeric('rtv_sent_qty', { precision: 14, scale: 3 }).notNull().default('0'),
    rtvReceivedQty: numeric('rtv_received_qty', { precision: 14, scale: 3 }).notNull().default('0'),
    clearedQty: numeric('cleared_qty', { precision: 14, scale: 3 }).notNull().default('0'),
    failedQty: numeric('failed_qty', { precision: 14, scale: 3 }).notNull().default('0'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id),
    // ADR-346 (0281) — set when an approved Cancel Request cancelled this NC.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    reportedByText: text('reported_by_text'),
    timeLogged: timestamp('time_logged', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // ADR-189 (0151) — a bought-material NC has no job card but a GRN line.
    // ADR-247 (0213) — a customer-material NC has a Party GRN line instead.
    check(
      'nc_register_job_card_or_grn_line',
      sql`${t.jobCardId} is not null or ${t.grnLineId} is not null or ${t.partyGrnLineId} is not null`,
    ),
    uniqueIndex('nc_register_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('nc_register_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('nc_register_company_jc_idx')
      .on(t.companyId, t.jobCardId)
      .where(sql`${t.deletedAt} is null`),
    index('nc_register_company_date_idx')
      .on(t.companyId, t.ncDate)
      .where(sql`${t.deletedAt} is null`),
    // ADR-247 (0213): customer-material NCs by their Party GRN line.
    index('nc_register_party_grn_line_idx')
      .on(t.partyGrnLineId)
      .where(sql`${t.partyGrnLineId} is not null and ${t.deletedAt} is null`),
    index('nc_register_jc_op_idx')
      .on(t.jcOpId)
      .where(sql`${t.jcOpId} is not null`),
    index('nc_register_parent_nc_idx')
      .on(t.parentNcId)
      .where(sql`${t.parentNcId} is not null and ${t.deletedAt} is null`),
    index('nc_register_item_idx').on(t.itemId),
    check('nc_register_rejected_qty_positive', sql`${t.rejectedQty} > 0`),
    check(
      'nc_register_rework_done_qty_check',
      sql`${t.reworkDoneQty} is null OR ${t.reworkDoneQty} >= 0`,
    ),
    pgPolicy('nc_register_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('nc_register_entry_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager', 'operator') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager', 'operator') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const deliveryChallans = pgTable(
  'delivery_challans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    dcDate: date('dc_date').notNull(),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id, {
      onDelete: 'set null',
    }),
    poCodeText: text('po_code_text').notNull(),
    // Nullable: FK-or-text (ADR-015). A DC from a free-text-vendor JW PO keeps the
    // name in vendor_code_text (NOT NULL) with vendor_id null. See migration 0063.
    vendorId: uuid('vendor_id').references(() => vendors.id),
    vendorCodeText: text('vendor_code_text').notNull(),
    salesOrderLineId: uuid('sales_order_line_id').references(() => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    soRefText: text('so_ref_text'),
    transport: text('transport'),
    // Vehicle number the goods left on — separate from `transport`, which holds
    // the transporter's NAME. Same column name/type as jw_dc_outward,
    // jw_dc_inward, jw_return_challans and customer_dispatches.
    vehicleNo: text('vehicle_no'),
    // ── Return-to-vendor challan raised from an NC (migration 0122, design §5)
    // No purchase order behind it: po_code_text carries the NC code instead.
    ncId: uuid('nc_id').references((): AnyPgColumn => ncRegister.id, { onDelete: 'set null' }),
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    reason: text('reason'),
    status: dcStatusEnum('status').notNull().default('issued'),
    // ADR-197 (0178) — who issued (sent) / received / cancelled the challan.
    issuedBy: uuid('issued_by').references(() => users.id),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    receivedBy: uuid('received_by').references(() => users.id),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('delivery_challans_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challans_company_date_idx')
      .on(t.companyId, t.dcDate)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challans_company_po_idx')
      .on(t.companyId, t.purchaseOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challans_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challans_so_line_idx')
      .on(t.salesOrderLineId)
      .where(sql`${t.salesOrderLineId} is not null`),
    pgPolicy('delivery_challans_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('delivery_challans_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const deliveryChallanLines = pgTable(
  'delivery_challan_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    deliveryChallanId: uuid('delivery_challan_id')
      .notNull()
      .references(() => deliveryChallans.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    // Nullable: FK-or-text (ADR-012 #10). A free-text line item keeps its name in
    // item_code_text (NOT NULL) with item_id null. See migration 0063.
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text').notNull(),
    itemNameText: text('item_name_text'),
    qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
    uom: uomEnum('uom').notNull(),
    materialText: text('material_text'),
    dcRemarks: text('dc_remarks'),
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLines.id, {
      onDelete: 'set null',
    }),
    // 0237 — the NC this return-to-vendor line carries. One DC may hold several
    // NCs of one SO; the header nc_id stays the FIRST and marks the DC as a
    // return DC. Null on an ordinary OSP line.
    ncId: uuid('nc_id').references((): AnyPgColumn => ncRegister.id, { onDelete: 'set null' }),
    // ADR-289 (0247) — the Drawing Rev this challan line was made with (the
    // Job Card's Rev, else the SO / JWSO line's at create). NULL on older rows.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('delivery_challan_lines_dc_line_uniq')
      .on(t.deliveryChallanId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challan_lines_item_idx').on(t.itemId),
    index('delivery_challan_lines_po_line_idx')
      .on(t.purchaseOrderLineId)
      .where(sql`${t.purchaseOrderLineId} is not null`),
    check('delivery_challan_lines_qty_positive', sql`${t.qty} > 0`),
    pgPolicy('delivery_challan_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('delivery_challan_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
    index('delivery_challan_lines_item_revision_idx').on(t.itemRevisionId),
  ],
).enableRLS();

// ─── Phase 6: DC receipts (T-059b — outsource receive-back) ───────────────
// Receipts are many-per-outward-line (partial receives over time). Each
// receipt line captures received + rejected qty against a specific
// delivery_challan_line, with reject_reason required when rejected_qty > 0.
// Auto-NC fires at the service layer on rejected_qty.

export const deliveryChallanReceipts = pgTable(
  'delivery_challan_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    deliveryChallanId: uuid('delivery_challan_id')
      .notNull()
      .references(() => deliveryChallans.id, { onDelete: 'cascade' }),
    receiptCode: text('receipt_code').notNull(),
    receiptDate: date('receipt_date').notNull(),
    vendorInvoiceText: text('vendor_invoice_text'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0221) — the cancel's reason / stamp (deleted_at is stamped too).
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0221) — the auto-GRN this receipt raised (null on an old
    // receipt that could not be matched — its cancel is refused).
    goodsReceiptNoteId: uuid('goods_receipt_note_id').references(
      (): AnyPgColumn => goodsReceiptNotes.id,
    ),
  },
  (t) => [
    uniqueIndex('delivery_challan_receipts_company_code_uniq')
      .on(t.companyId, t.receiptCode)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challan_receipts_dc_idx')
      .on(t.deliveryChallanId)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challan_receipts_company_date_idx')
      .on(t.companyId, t.receiptDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('delivery_challan_receipts_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('delivery_challan_receipts_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const deliveryChallanReceiptLines = pgTable(
  'delivery_challan_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => deliveryChallanReceipts.id, { onDelete: 'cascade' }),
    deliveryChallanLineId: uuid('delivery_challan_line_id')
      .notNull()
      .references(() => deliveryChallanLines.id, { onDelete: 'cascade' }),
    receivedQty: numeric('received_qty', { precision: 14, scale: 3 }).notNull(),
    rejectedQty: numeric('rejected_qty', { precision: 14, scale: 3 }).notNull().default('0'),
    rejectReason: text('reject_reason'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('delivery_challan_receipt_lines_receipt_idx')
      .on(t.receiptId)
      .where(sql`${t.deletedAt} is null`),
    index('delivery_challan_receipt_lines_dc_line_idx')
      .on(t.deliveryChallanLineId)
      .where(sql`${t.deletedAt} is null`),
    check('dcr_lines_qty_nonneg', sql`${t.receivedQty} >= 0 AND ${t.rejectedQty} >= 0`),
    check('dcr_lines_qty_positive_sum', sql`${t.receivedQty} + ${t.rejectedQty} > 0`),
    check(
      'dcr_lines_reject_reason_when_rejected',
      sql`${t.rejectedQty} = 0 OR ${t.rejectReason} IS NOT NULL`,
    ),
    pgPolicy('delivery_challan_receipt_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('delivery_challan_receipt_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 8 BOM Master (BOM-1, ports legacy renderBOMMaster L8438) ───────
// Three tables: header + lines + append-only revisions log. Revisions
// store the previous lines[] as jsonb so the diff trail survives even
// after the underlying line rows are replaced on update. sales_order_lines
// gets a source_bom_master_id FK (above) that the BOM-8 cascade walks
// to spawn child JCs / PRs per bom_type. Status (draft/active/obsolete)
// + revision integer auto-bumped on edit.

export const bomMasters = pgTable(
  'bom_masters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    bomNo: text('bom_no').notNull(),
    bomName: text('bom_name').notNull(),
    /** The assembled item this BOM builds — exactly one per BOM (migration
     *  0085). Nullable at the DB level only because six BOMs predate the
     *  column; the service requires it on every create AND update. */
    parentItemId: uuid('parent_item_id').references(() => items.id),
    revision: integer('revision').notNull().default(1),
    status: bomStatusEnum('status').notNull().default('draft'),
    revisionDate: date('revision_date').notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('bom_masters_company_no_uniq')
      .on(t.companyId, t.bomNo)
      .where(sql`${t.deletedAt} is null`),
    index('bom_masters_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('bom_masters_parent_item_idx')
      .on(t.parentItemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('bom_masters_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('bom_masters_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const bomMasterLines = pgTable(
  'bom_master_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    bomMasterId: uuid('bom_master_id')
      .notNull()
      .references(() => bomMasters.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    childItemId: uuid('child_item_id')
      .notNull()
      .references(() => items.id),
    qtyPerSet: numeric('qty_per_set', { precision: 14, scale: 3 }).notNull(),
    bomType: bomLineTypeEnum('bom_type').notNull(),
    // Raw material for THIS child part (migration 0107). A BOM child is a
    // different part from its parent and is generally cut from different stock,
    // so there is nothing to inherit — the BOM line is the only place that
    // knows what the child is made from. Copied onto the child Job Card the
    // BOM cascade raises. FK + text snapshot, same rule as plans / job_cards:
    // the snapshot is what prints, so it survives a master rename.
    rawMaterialGradeId: uuid('raw_material_grade_id').references(() => materialGrades.id, {
      onDelete: 'set null',
    }),
    rawMaterialGradeText: text('raw_material_grade_text'),
    rawMaterialSizeId: uuid('raw_material_size_id').references(() => materialSizes.id, {
      onDelete: 'set null',
    }),
    rawMaterialSizeText: text('raw_material_size_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // D2 (0232): the child part's Item + Drawing Rev (SHAFT/2); null = Buy part / old line.
    childItemRevisionId: uuid('child_item_revision_id').references(
      (): AnyPgColumn => itemRevisions.id,
    ),
  },
  (t) => [
    index('bom_master_lines_child_item_revision_idx').on(t.childItemRevisionId),
    uniqueIndex('bom_master_lines_bom_item_uniq')
      .on(t.bomMasterId, t.childItemId)
      .where(sql`${t.deletedAt} is null`),
    index('bom_master_lines_bom_idx')
      .on(t.bomMasterId)
      .where(sql`${t.deletedAt} is null`),
    index('bom_master_lines_item_idx')
      .on(t.childItemId)
      .where(sql`${t.deletedAt} is null`),
    check('bom_master_lines_qty_positive', sql`${t.qtyPerSet} > 0`),
    pgPolicy('bom_master_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('bom_master_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const bomMasterRevisions = pgTable(
  'bom_master_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    bomMasterId: uuid('bom_master_id')
      .notNull()
      .references(() => bomMasters.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    changedByText: text('changed_by_text').notNull(),
    notes: text('notes'),
    itemsSnapshot: jsonb('items_snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('bom_master_revisions_bom_rev_uniq').on(t.bomMasterId, t.revision),
    index('bom_master_revisions_bom_idx').on(t.bomMasterId),
    pgPolicy('bom_master_revisions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // Append-only: only INSERT policy, no UPDATE/DELETE.
    pgPolicy('bom_master_revisions_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Multi-Level BOM (ADR-225, migration 0202) ─────────────────────────────
// A SEPARATE document from BOM Master above (which is untouched). A line may
// link its child item's own DEFAULT Multi-Level BOM (child_ml_bom_id), so one
// BOM nests to any depth (max ML_BOM_MAX_LEVELS). The composite FK
// (child_ml_bom_id, child_item_id) → ml_boms(id, item_id) means a link can only
// point at THAT child item's BOM. Links are resolved by the server only.

export const mlBoms = pgTable(
  'ml_boms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** IN-MLB-00001 */
    code: text('code').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    revision: integer('revision').notNull().default(1),
    isDefault: boolean('is_default').notNull().default(false),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('ml_boms_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    unique('ml_boms_id_item_uniq').on(t.id, t.itemId),
    uniqueIndex('ml_boms_one_default_per_item_uniq')
      .on(t.companyId, t.itemId)
      .where(sql`${t.isDefault} and ${t.deletedAt} is null`),
    index('ml_boms_item_idx').on(t.itemId),
    pgPolicy('ml_boms_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('ml_boms_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const mlBomLines = pgTable(
  'ml_bom_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    mlBomId: uuid('ml_bom_id')
      .notNull()
      .references(() => mlBoms.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    childItemId: uuid('child_item_id')
      .notNull()
      .references(() => items.id),
    qtyPerSet: numeric('qty_per_set', { precision: 14, scale: 3 }).notNull(),
    bomType: bomLineTypeEnum('bom_type').notNull(),
    /** Server-resolved sub-assembly link (manufacture lines only). */
    childMlBomId: uuid('child_ml_bom_id'),
    rawMaterialGradeId: uuid('raw_material_grade_id').references(() => materialGrades.id, {
      onDelete: 'set null',
    }),
    rawMaterialGradeText: text('raw_material_grade_text'),
    rawMaterialSizeId: uuid('raw_material_size_id').references(() => materialSizes.id, {
      onDelete: 'set null',
    }),
    rawMaterialSizeText: text('raw_material_size_text'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // D2 (0232): the child part's Item + Drawing Rev (SHAFT/2); null = Buy part / old line.
    childItemRevisionId: uuid('child_item_revision_id').references(
      (): AnyPgColumn => itemRevisions.id,
    ),
  },
  (t) => [
    index('ml_bom_lines_child_item_revision_idx').on(t.childItemRevisionId),
    foreignKey({
      name: 'ml_bom_lines_child_ml_bom_fk',
      columns: [t.childMlBomId, t.childItemId],
      foreignColumns: [mlBoms.id, mlBoms.itemId],
    }),
    check(
      'ml_bom_lines_link_manufacture_only',
      sql`${t.childMlBomId} IS NULL OR ${t.bomType} = 'manufacture'`,
    ),
    check('ml_bom_lines_qty_positive', sql`${t.qtyPerSet} > 0`),
    uniqueIndex('ml_bom_lines_bom_item_uniq')
      .on(t.mlBomId, t.childItemId)
      .where(sql`${t.deletedAt} is null`),
    index('ml_bom_lines_bom_idx').on(t.mlBomId),
    index('ml_bom_lines_child_bom_idx').on(t.childMlBomId),
    pgPolicy('ml_bom_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('ml_bom_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const mlBomRevisions = pgTable(
  'ml_bom_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    mlBomId: uuid('ml_bom_id')
      .notNull()
      .references(() => mlBoms.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    changedByText: text('changed_by_text').notNull(),
    notes: text('notes'),
    linesSnapshot: jsonb('lines_snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    // Rule 3 audit columns — set once on insert; the table stays append-only.
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('ml_bom_revisions_bom_rev_uniq').on(t.mlBomId, t.revision),
    index('ml_bom_revisions_bom_idx').on(t.mlBomId),
    pgPolicy('ml_bom_revisions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // Append-only: only INSERT policy, no UPDATE/DELETE.
    pgPolicy('ml_bom_revisions_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Multi-Level Plan (ADR-225 phase 3, migration 0203) ────────────────────
// ERPNext Production Plan for ONE SO line whose item has a Default
// Multi-Level BOM. Creating it COPIES the BOM tree into ml_plan_nodes with the
// figures worked out once (snapshot); the copy pins ml_bom_revision. One live
// plan per SO line (partial unique index — the double-submit backstop).

export const mlPlans = pgTable(
  'ml_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** IN-MLP-00001 */
    code: text('code').notNull(),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id),
    soLineId: uuid('so_line_id')
      .notNull()
      .references(() => salesOrderLines.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    mlBomId: uuid('ml_bom_id')
      .notNull()
      .references(() => mlBoms.id),
    mlBomRevision: integer('ml_bom_revision').notNull(),
    planQty: integer('plan_qty').notNull(),
    /** draft | released | cancelled (CHECK) */
    status: text('status').notNull().default('draft'),
    remarks: text('remarks'),
    snapshotAt: timestamp('snapshot_at', { withTimezone: true }).notNull().defaultNow(),
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('ml_plans_plan_qty_positive', sql`${t.planQty} > 0`),
    check('ml_plans_status_check', sql`${t.status} IN ('draft', 'released', 'cancelled')`),
    check(
      'ml_plans_cancelled_stamp',
      sql`${t.status} <> 'cancelled' OR ${t.cancelledAt} IS NOT NULL`,
    ),
    uniqueIndex('ml_plans_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('ml_plans_one_live_per_so_line_uniq')
      .on(t.soLineId)
      .where(sql`${t.status} <> 'cancelled' and ${t.deletedAt} is null`),
    index('ml_plans_sales_order_idx').on(t.salesOrderId),
    index('ml_plans_ml_bom_idx').on(t.mlBomId),
    pgPolicy('ml_plans_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('ml_plans_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const mlPlanNodes = pgTable(
  'ml_plan_nodes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    mlPlanId: uuid('ml_plan_id')
      .notNull()
      .references(() => mlPlans.id, { onDelete: 'cascade' }),
    parentNodeId: uuid('parent_node_id').references((): AnyPgColumn => mlPlanNodes.id),
    /** Level — top row 0. */
    depth: integer('depth').notNull(),
    /** Display order (depth-first by BOM line no.). */
    seq: integer('seq').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    /** null on the top row. */
    bomType: bomLineTypeEnum('bom_type'),
    isSubAssembly: boolean('is_sub_assembly').notNull().default(false),
    mlBomId: uuid('ml_bom_id').references(() => mlBoms.id),
    mlBomRevision: integer('ml_bom_revision'),
    qtyPerSet: numeric('qty_per_set', { precision: 14, scale: 3 }),
    grossNeedQty: numeric('gross_need_qty', { precision: 14, scale: 3 }).notNull(),
    fromStockQty: numeric('from_stock_qty', { precision: 14, scale: 3 }).notNull(),
    onPoPrQty: numeric('on_po_pr_qty', { precision: 14, scale: 3 }).notNull(),
    netNeedQty: numeric('net_need_qty', { precision: 14, scale: 3 }).notNull(),
    rawMaterialGradeText: text('raw_material_grade_text'),
    rawMaterialSizeText: text('raw_material_size_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('ml_plan_nodes_item_revision_idx').on(t.itemRevisionId),
    check('ml_plan_nodes_depth_nonneg', sql`${t.depth} >= 0`),
    check('ml_plan_nodes_seq_nonneg', sql`${t.seq} >= 0`),
    check('ml_plan_nodes_gross_nonneg', sql`${t.grossNeedQty} >= 0`),
    check('ml_plan_nodes_from_stock_nonneg', sql`${t.fromStockQty} >= 0`),
    check('ml_plan_nodes_on_po_pr_nonneg', sql`${t.onPoPrQty} >= 0`),
    check('ml_plan_nodes_net_nonneg', sql`${t.netNeedQty} >= 0`),
    uniqueIndex('ml_plan_nodes_plan_seq_uniq')
      .on(t.mlPlanId, t.seq)
      .where(sql`${t.deletedAt} is null`),
    index('ml_plan_nodes_plan_idx').on(t.mlPlanId),
    index('ml_plan_nodes_item_idx').on(t.itemId),
    pgPolicy('ml_plan_nodes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('ml_plan_nodes_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 7: saved (ad-hoc) reports (T-041b) ─────────────────────────────
// User-composed report definitions. The `spec` jsonb stores the AdHocSpec
// (sourceKey + columns + filters + groupBy + sumCol + sumFn + sort) — see
// packages/shared/src/schemas/saved-report.ts for the schema. The runner
// validates each spec against a whitelisted source catalog before building
// SQL with bind-vars only — values from `spec` are never interpolated.
//
// RLS:
//   read   — anyone in the company (service filters by owner_id + is_shared)
//   write  — admin/manager OR the owner via service-layer ownership check
//
// The service layer is responsible for filtering shared vs private and for
// enforcing owner-only edits — RLS provides the company isolation floor.

export const savedReports = pgTable(
  'saved_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    sourceKey: text('source_key').notNull(),
    spec: jsonb('spec').notNull(),
    isShared: boolean('is_shared').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('saved_reports_company_owner_name_uniq')
      .on(t.companyId, t.ownerId, t.name)
      .where(sql`${t.deletedAt} is null`),
    index('saved_reports_company_shared_idx')
      .on(t.companyId, t.isShared)
      .where(sql`${t.deletedAt} is null`),
    index('saved_reports_owner_idx')
      .on(t.ownerId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('saved_reports_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('saved_reports_company_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 7: alert config (T-041d Phase A) ───────────────────────────────
// Per-company per-rule on/off toggle for the hard-coded alert registry
// (apps/api/src/modules/alerts/definitions/*.ts). Mirrors legacy
// `alertConfig` Firestore collection per ADR-024 — only user overrides of
// the default `active` flag are persisted; rule definitions live in code.
//
// No soft-delete: a row IS the override. If a rule code disappears from
// the registry the orphaned row is harmless leftover.

export const alertConfig = pgTable(
  'alert_config',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    active: boolean('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('alert_config_company_code_uniq').on(t.companyId, t.code),
    pgPolicy('alert_config_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('alert_config_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 7: alert subscriptions + deliveries (T-041d Phase B) ───────────
// Per-user opt-in to email delivery of alert digests, plus an append-only
// audit log of dispatch attempts. Per ADR-024:
//   - alert_subscriptions: row IS the subscription. No soft-delete; an
//     unsubscribe is a DELETE. Self or admin/manager can write.
//   - alert_deliveries: append-only (no updated_at / no soft-delete, same
//     shape as activity_log). The (code, user_id, window_start, channel)
//     unique index is the worker's idempotency key — a second tick in the
//     same window hits unique_violation and skips the dispatch.

export const alertSubscriptions = pgTable(
  'alert_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    channel: text('channel').notNull().default('email'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('alert_subs_company_user_code_channel_uniq').on(
      t.companyId,
      t.userId,
      t.code,
      t.channel,
    ),
    index('alert_subs_company_code_idx').on(t.companyId, t.code),
    pgPolicy('alert_subs_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('alert_subs_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

export const alertDeliveries = pgTable(
  'alert_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    channel: text('channel').notNull().default('email'),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    messageId: text('message_id').notNull(),
    recordCount: integer('record_count').notNull().default(0),
    realSend: boolean('real_send').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('alert_deliv_idem_uniq').on(t.code, t.userId, t.windowStart, t.channel),
    index('alert_deliv_company_created_idx').on(t.companyId, t.createdAt),
    pgPolicy('alert_deliv_manager_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND current_user_role() IN ('admin','manager')`,
    }),
    pgPolicy('alert_deliv_self_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`company_id = current_company_id() AND user_id = current_user_id()`,
    }),
  ],
).enableRLS();

// ─── Phase 8: activity log (T-051) ────────────────────────────────────────
// Append-only audit trail. Per ADR-019, no soft-delete + no updated_at —
// rows are immutable once written. `action` is text not enum because the
// legacy app emits ad-hoc strings (CREATE / EDIT / DELETE / OP START /
// OP COMPLETE / DISPATCH / IMPORT / RESTORE / PERM DELETE / ...). user_id
// is nullable so legacy "System" / unmapped-user-name rows can survive
// migration; user_name snapshot keeps display intact even if the user is
// hard-deleted later.

export const activityLog = pgTable(
  'activity_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    detail: text('detail').notNull().default(''),
    refId: text('ref_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id),
    // ── ADR-197 (0178) accountability — see docs/AUDIT-TRAIL.md ──
    // The DOCUMENT (header row) the action is about; null on legacy rows.
    // No FK: it points into whichever table `entity` names.
    entityId: uuid('entity_id'),
    // Where inside the document: a line ("Line 2") / an op ("Op 20 · Turning").
    lineRef: text('line_ref'),
    opRef: text('op_ref'),
    // The quantity this one action moved.
    qty: numeric('qty', { precision: 14, scale: 3 }),
    // Before → after per edited field: [{field,label,before,after}].
    changes: jsonb('changes').$type<ActivityChange[]>(),
    // Why — required for reject / reverse / close short / cancel / delete.
    reason: text('reason'),
    // Operator / inspector named on the entry when not the logged-in user.
    operatorName: text('operator_name'),
    // Snapshot of users.full_name at the time (user_name keeps the e-mail).
    userFullName: text('user_full_name'),
  },
  (t) => [
    index('activity_log_company_ts_idx').on(t.companyId, t.ts),
    index('activity_log_company_action_idx').on(t.companyId, t.action),
    index('activity_log_company_user_idx').on(t.companyId, t.userId),
    index('activity_log_company_entity_doc_idx').on(t.companyId, t.entity, t.entityId, t.ts.desc()),
    index('activity_log_company_ref_idx').on(t.companyId, t.refId),
    check(
      'activity_log_changes_is_array',
      sql`${t.changes} IS NULL OR jsonb_typeof(${t.changes}) = 'array'`,
    ),
    // No SELECT policy (0279, ADR-345): the log is read only through the API,
    // which limits each person to the users chosen for them.
    pgPolicy('activity_log_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
    // No UPDATE/DELETE policies — append-only.
  ],
).enableRLS();

// ─── Phase B Planning module (PL-3) ──────────────────────────────────────
// Per ADR-030. Wide nullable shape — DP / FO / manufacture / assembly type
// columns coexist; service-layer Zod refines enforce which are required per
// plan_type. DB CHECK constraints (defined in 0024_phase8_plans.sql) lock
// down (type, status) legal combinations + status→FK requirements.

export const plans = pgTable(
  'plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    planDate: date('plan_date').notNull(),
    planStatus: planStatusEnum('plan_status').notNull().default('in_planning'),
    planType: planTypeEnum('plan_type').notNull(),
    // Migration 0133: 'plan' (old flow, ops on plan_ops, Execute builds the
    // JC) | 'route_card' (new flow, no ops here; a Production Order builds the
    // JC from the item's Route Card). See shared enums/plan-ops-source.
    opsSource: text('ops_source').notNull().default('plan'),

    // SO/JW source link. A plan carries at most one of (soLineId, jwLineId);
    // enforced at the service layer. soCodeText/lineNo hold the display code +
    // line no for whichever source is set.
    soLineId: uuid('so_line_id').references(() => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    jwLineId: uuid('jw_line_id').references(() => jobWorkOrderLines.id, {
      onDelete: 'set null',
    }),
    // ADR-225 phase 4 (0204) — the Multi-Level Plan row this plan was raised
    // from. Set only by ml-plan "Raise orders"; a child row's plan has no SO
    // line and carries this instead, so it never moves SO line coverage.
    mlPlanNodeId: uuid('ml_plan_node_id').references((): AnyPgColumn => mlPlanNodes.id),
    soCodeText: text('so_code_text'),
    lineNo: integer('line_no'),

    // Item under plan
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    itemNameText: text('item_name_text'),

    orderQty: integer('order_qty').notNull(),
    planQty: integer('plan_qty').notNull(),

    plannedStartDate: date('planned_start_date'),
    plannedEndDate: date('planned_end_date'),
    /** The day the goods must leave for the customer (migration 0137). Set at
     *  plan creation, defaulted from the SO line's due date; pre-fills the
     *  Production Order target date and is shown on the Job Card and the
     *  Customer Dispatch pending list. Null on older / JW-sourced plans. */
    customerDispatchDate: date('customer_dispatch_date'),

    // Raw material for this plan (migration 0106) — two INDEPENDENT master
    // pickers, both optional (a Direct Purchase plan buys a finished item and
    // has no raw material). FK + text snapshot; the snapshot is copied onto the
    // Job Card at plan execute so the JC prints what the plan said.
    rawMaterialGradeId: uuid('raw_material_grade_id').references(() => materialGrades.id, {
      onDelete: 'set null',
    }),
    rawMaterialGradeText: text('raw_material_grade_text'),
    rawMaterialSizeId: uuid('raw_material_size_id').references(() => materialSizes.id, {
      onDelete: 'set null',
    }),
    rawMaterialSizeText: text('raw_material_size_text'),
    // ADR-193 phase 3a (0156): raw-material ITEM + qty per piece (Route Card is
    // the source; Plan / Job Card keep a snapshot).
    rawMaterialItemId: uuid('raw_material_item_id').references((): AnyPgColumn => items.id, {
      onDelete: 'set null',
    }),
    rmQtyPerPiece: rmPerPiece('rm_qty_per_piece'),

    bomMasterId: uuid('bom_master_id').references((): AnyPgColumn => bomMasters.id, {
      onDelete: 'set null',
    }),
    bomParentCode: text('bom_parent_code'),
    bomChildCode: text('bom_child_code'),

    jcId: uuid('jc_id').references(() => jobCards.id, { onDelete: 'set null' }),

    dpVendorId: uuid('dp_vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    dpVendorCodeText: text('dp_vendor_code_text'),
    dpCost: numeric('dp_cost', { precision: 12, scale: 2 }),
    dpRemarks: text('dp_remarks'),
    dpPrId: uuid('dp_pr_id').references(() => purchaseRequests.id, { onDelete: 'set null' }),

    foVendorId: uuid('fo_vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    foVendorCodeText: text('fo_vendor_code_text'),
    foProcess: text('fo_process'),
    foRate: numeric('fo_rate', { precision: 12, scale: 2 }),
    foMaterialSrc: text('fo_material_src'),
    foDeliveryDate: date('fo_delivery_date'),
    foCostCenter: text('fo_cost_center'),
    foRemarks: text('fo_remarks'),
    foPrId: uuid('fo_pr_id').references(() => purchaseRequests.id, { onDelete: 'set null' }),
    foMatPrId: uuid('fo_mat_pr_id').references(() => purchaseRequests.id, {
      onDelete: 'set null',
    }),

    materialPrId: uuid('material_pr_id').references(() => purchaseRequests.id, {
      onDelete: 'set null',
    }),

    requiredDocs: jsonb('required_docs')
      .notNull()
      .default(sql`'[]'::jsonb`),

    remarks: text('remarks'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0220) — the cancel's reason / stamp.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('plans_item_revision_idx').on(t.itemRevisionId),
    check(
      'plans_rm_qty_per_piece_check',
      sql`${t.rmQtyPerPiece} IS NULL OR ${t.rmQtyPerPiece} > 0`,
    ),
    uniqueIndex('plans_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('plans_company_status_idx')
      .on(t.companyId, t.planStatus)
      .where(sql`${t.deletedAt} is null`),
    index('plans_so_line_idx')
      .on(t.soLineId)
      .where(sql`${t.soLineId} is not null`),
    index('plans_jw_line_idx')
      .on(t.jwLineId)
      .where(sql`${t.jwLineId} is not null`),
    index('plans_ml_plan_node_idx')
      .on(t.mlPlanNodeId)
      .where(sql`${t.mlPlanNodeId} is not null`),
    index('plans_jc_id_idx')
      .on(t.jcId)
      .where(sql`${t.jcId} is not null`),
    index('plans_item_idx')
      .on(t.itemId)
      .where(sql`${t.itemId} is not null AND ${t.deletedAt} is null`),
    index('plans_company_date_idx')
      .on(t.companyId, t.planDate)
      .where(sql`${t.deletedAt} is null`),
    check('plans_order_qty_positive', sql`${t.orderQty} > 0`),
    check('plans_plan_qty_positive', sql`${t.planQty} > 0`),
    // (type, status) + status→FK CHECKs live in 0024_phase8_plans.sql.
    pgPolicy('plans_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('plans_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const planOps = pgTable(
  'plan_ops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    opSeq: integer('op_seq').notNull(),
    machineId: uuid('machine_id').references(() => machines.id),
    machineCodeText: text('machine_code_text'),
    operation: text('operation').notNull(),
    opType: opTypeEnum('op_type').notNull().default('process'),
    cycleTimeMin: numeric('cycle_time_min', { precision: 10, scale: 2 }).notNull().default('0'),
    program: text('program'),
    // Migration 0104. route_card_ops and jc_ops both carried a tool number; the
    // plan between them did not, so it was lost on the way to the Job Card and
    // blanked back onto the route card on plan execute.
    toolNo: text('tool_no'),
    toolDetails: text('tool_details'),
    qcRequired: boolean('qc_required').notNull().default(false),
    outsourceVendorId: uuid('outsource_vendor_id').references(() => vendors.id, {
      onDelete: 'set null',
    }),
    outsourceVendorText: text('outsource_vendor_text'),
    outsourceCost: numeric('outsource_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    outsourcePrId: uuid('outsource_pr_id').references(() => purchaseRequests.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('plan_ops_plan_seq_uniq')
      .on(t.planId, t.opSeq)
      .where(sql`${t.deletedAt} is null`),
    index('plan_ops_machine_idx')
      .on(t.machineId)
      .where(sql`${t.deletedAt} is null`),
    index('plan_ops_outsource_pr_idx')
      .on(t.outsourcePrId)
      .where(sql`${t.outsourcePrId} is not null`),
    pgPolicy('plan_ops_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('plan_ops_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Phase B Assembly Tracker (PL-5) ─────────────────────────────────────
// Per ADR-030. assembly_units = one row per assembled equipment unit;
// assembly_tracking = manual override per (so_id, child_item_code) for the
// component readiness rollup.

export const assemblyUnits = pgTable(
  'assembly_units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    soCodeText: text('so_code_text').notNull(),
    unitNo: integer('unit_no').notNull(),
    // Batch quantity for this record. One row now represents `qty` assembled
    // units built in a single action (batch assemble), sharing one serial.
    // Legacy/pre-batch rows are 1. All rollups SUM(qty), never COUNT(*).
    qty: integer('qty').notNull().default(1),
    // Assembly Start/Stop (ADR-129). 'in_progress' = a started batch of `qty`
    // units still on the bench (no stock debited yet); 'completed' = built units
    // that debited their components (one-shot assemble or a Stop). Rollups sum
    // qty FILTER (status='completed') for Assembled and status='in_progress' for
    // the In-Assembly (WIP) count. Existing/one-shot rows default 'completed'.
    status: text('status').notNull().default('completed'),
    serialNo: text('serial_no'),
    assemblyDate: date('assembly_date').notNull(),
    assembledBy: text('assembled_by'),
    // 0201 — "Assembled By" now also points at the app login picked from the
    // Planning people list (planning-user.ts), so the person is traceable.
    // `assembledBy` above stays and is still written on every path: it is the
    // SNAPSHOT every read, print and activity-log line shows, and it has to
    // survive the login being deactivated, renamed or FK'd away by ON DELETE
    // SET NULL. Optional on purpose — a name may still be typed free-hand.
    assembledByUserId: uuid('assembled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    remarks: text('remarks'),
    bomMasterId: uuid('bom_master_id').references((): AnyPgColumn => bomMasters.id, {
      onDelete: 'set null',
    }),
    partNoText: text('part_no_text'),
    customerText: text('customer_text'),
    dispatched: boolean('dispatched').notNull().default(false),
    dispatchDate: date('dispatch_date'),
    dispatchedBy: text('dispatched_by'),
    dispatchRemarks: text('dispatch_remarks'),
    deductions: jsonb('deductions'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('assembly_units_so_unit_uniq')
      .on(t.salesOrderId, t.unitNo)
      .where(sql`${t.deletedAt} is null`),
    index('assembly_units_company_dispatch_idx')
      .on(t.companyId, t.dispatched)
      .where(sql`${t.deletedAt} is null`),
    index('assembly_units_serial_idx')
      .on(t.serialNo)
      .where(sql`${t.serialNo} is not null AND ${t.deletedAt} is null`),
    index('assembly_units_so_status_idx')
      .on(t.salesOrderId, t.status)
      .where(sql`${t.deletedAt} is null`),
    check('assembly_units_unit_no_positive', sql`${t.unitNo} > 0`),
    check('assembly_units_qty_positive', sql`${t.qty} > 0`),
    check('assembly_units_status_check', sql`${t.status} in ('in_progress', 'completed')`),
    pgPolicy('assembly_units_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('assembly_units_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const assemblyTracking = pgTable(
  'assembly_tracking',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    childItemCode: text('child_item_code').notNull(),
    childItemId: uuid('child_item_id').references(() => items.id, { onDelete: 'set null' }),
    readyQtyOverride: integer('ready_qty_override').notNull().default(0),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('assembly_tracking_so_child_uniq')
      .on(t.salesOrderId, t.childItemCode)
      .where(sql`${t.deletedAt} is null`),
    index('assembly_tracking_company_so_idx')
      .on(t.companyId, t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    check('assembly_tracking_override_nonneg', sql`${t.readyQtyOverride} >= 0`),
    pgPolicy('assembly_tracking_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('assembly_tracking_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── PL-TI-1 (migration 0029) — tool_issues + tool_issue_returns ────────
// Returnable items register: tools / inserts / fixtures issued and tracked
// until returned. Multiple returns can land against one issue (partial).
// Only Good qty restores stock; Damaged + Consumed are permanent removals.

export const toolIssues = pgTable(
  'tool_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    issueDate: date('issue_date').notNull(),
    expectedReturnDate: date('expected_return_date'),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name'),
    qty: stockQty('qty').notNull(),
    issuedTo: text('issued_to').notNull(),
    // ADR-193 phase 4 (0159): the Operator picked (issuedTo keeps the name).
    issuedToOperatorId: uuid('issued_to_operator_id').references(() => operators.id, {
      onDelete: 'set null',
    }),
    jobCardId: uuid('job_card_id').references(() => jobCards.id, { onDelete: 'set null' }),
    refType: text('ref_type'),
    refNo: text('ref_no'),
    purpose: text('purpose'),
    remarks: text('remarks'),
    // issued | partial | returned | cancelled. Good / Damaged / Lost / Consumed
    // totals are derived from tool_issue_returns (0159 dropped the running totals).
    returnStatus: text('return_status').notNull().default('issued'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('tool_issues_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('tool_issues_company_date_idx')
      .on(t.companyId, t.issueDate)
      .where(sql`${t.deletedAt} is null`),
    index('tool_issues_company_status_idx')
      .on(t.companyId, t.returnStatus)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('tool_issues_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('tool_issues_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const toolIssueReturns = pgTable(
  'tool_issue_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    toolIssueId: uuid('tool_issue_id')
      .notNull()
      .references((): AnyPgColumn => toolIssues.id, { onDelete: 'cascade' }),
    returnDate: date('return_date').notNull(),
    goodQty: stockQty('good_qty').notNull().default(0),
    damagedQty: stockQty('damaged_qty').notNull().default(0),
    lostQty: stockQty('lost_qty').notNull().default(0),
    consumedQty: stockQty('consumed_qty').notNull().default(0),
    reason: text('reason'),
    remarks: text('remarks'),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('tool_issue_returns_issue_idx')
      .on(t.toolIssueId, t.returnDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('tool_issue_returns_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('tool_issue_returns_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── ADR-193 phase 4 (migration 0159) — instrument register ──────────────
// One row per serial piece of a Tool / Instrument item with track_serial.
// Registering never moves stock: In Store + At Calibration ≤ On Hand (the
// serial cover in lib/stock-ledger.ts postStockMove holds it afterwards).
export const instruments = pgTable(
  'instruments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    serialNo: text('serial_no').notNull(),
    status: text('status').notNull().default('in_store'),
    calibrationIntervalDays: integer('calibration_interval_days'),
    lastCalibratedOn: date('last_calibrated_on'),
    calibrationDueOn: date('calibration_due_on'),
    location: text('location'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'instruments_status_check',
      sql`${t.status} IN ('in_store', 'issued', 'at_calibration', 'lost', 'scrapped')`,
    ),
    check('instruments_calibration_interval_days_check', sql`${t.calibrationIntervalDays} > 0`),
    check('instruments_serial_not_blank', sql`length(btrim(${t.serialNo})) > 0`),
    uniqueIndex('instruments_item_serial_uniq')
      .on(t.companyId, t.itemId, sql`lower(${t.serialNo})`)
      .where(sql`${t.deletedAt} is null`),
    index('instruments_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('instruments_company_due_idx')
      .on(t.companyId, t.calibrationDueOn)
      .where(sql`${t.deletedAt} is null AND ${t.status} NOT IN ('lost', 'scrapped')`),
    pgPolicy('instruments_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const instrumentCalibrations = pgTable(
  'instrument_calibrations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    instrumentId: uuid('instrument_id')
      .notNull()
      .references(() => instruments.id),
    calibratedOn: date('calibrated_on').notNull(),
    result: text('result').notNull(),
    certificateNo: text('certificate_no'),
    agency: text('agency'),
    nextDueOn: date('next_due_on'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('instrument_calibrations_result_check', sql`${t.result} IN ('pass', 'fail')`),
    index('instrument_calibrations_instrument_idx')
      .on(t.instrumentId, t.calibratedOn)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('instrument_calibrations_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// Which instruments went out on a Tool Issue, and how each came back.
export const toolIssueInstruments = pgTable(
  'tool_issue_instruments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    toolIssueId: uuid('tool_issue_id')
      .notNull()
      .references(() => toolIssues.id, { onDelete: 'cascade' }),
    instrumentId: uuid('instrument_id')
      .notNull()
      .references(() => instruments.id),
    returnedOn: date('returned_on'),
    returnCondition: text('return_condition'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'tool_issue_instruments_return_condition_check',
      sql`${t.returnCondition} IN ('good', 'damaged', 'lost')`,
    ),
    uniqueIndex('tool_issue_instruments_issue_instrument_uniq').on(t.toolIssueId, t.instrumentId),
    index('tool_issue_instruments_instrument_idx')
      .on(t.instrumentId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('tool_issue_instruments_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// Damaged / Lost on a return, or Scrap of an in-store instrument, waiting for
// the Store In-charge (approve tier, not the recorder). Only an approved Scrap
// moves stock ('tool_writeoff' out); the rest already left at issue.
export const toolWriteoffs = pgTable(
  'tool_writeoffs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    instrumentId: uuid('instrument_id').references(() => instruments.id),
    toolIssueId: uuid('tool_issue_id').references(() => toolIssues.id),
    toolIssueReturnId: uuid('tool_issue_return_id').references(() => toolIssueReturns.id),
    kind: text('kind').notNull(),
    qty: stockQty('qty').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionRemarks: text('decision_remarks'),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('tool_writeoffs_kind_check', sql`${t.kind} IN ('damaged', 'lost', 'scrap')`),
    check('tool_writeoffs_qty_check', sql`${t.qty} > 0`),
    check('tool_writeoffs_reason_check', sql`length(btrim(${t.reason})) > 0`),
    check('tool_writeoffs_status_check', sql`${t.status} IN ('pending', 'approved', 'rejected')`),
    index('tool_writeoffs_pending_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null AND ${t.status} = 'pending'`),
    index('tool_writeoffs_issue_idx')
      .on(t.toolIssueId)
      .where(sql`${t.deletedAt} is null`),
    index('tool_writeoffs_instrument_idx')
      .on(t.instrumentId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('tool_writeoffs_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── PL-II-1 (migration 0028) — store_issues ──────────────────────────────
// Daily-use consumable register (legacy renderIssueRegister HTML L23874).
// Write cascades into store_transactions (existing append-only ledger);
// item.stockQty decrements via the same service helper used by GRN.

// ADR-193 phase 2 (0155) — Stock Count: opening stock + periodic physical
// counts (ERPNext Stock Reconciliation). Submit snapshots each line's system
// qty; approve (another user) posts counted − snapshot via lib/stock-ledger.
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    countDate: date('count_date').notNull(),
    purpose: text('purpose').notNull(),
    status: text('status').notNull().default('draft'),
    remarks: text('remarks'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvalReason: text('approval_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('stock_counts_purpose_check', sql`${t.purpose} IN ('opening', 'periodic')`),
    check(
      'stock_counts_status_check',
      sql`${t.status} IN ('draft', 'submitted', 'posted', 'cancelled')`,
    ),
    check(
      'stock_counts_posted_has_approver',
      sql`${t.status} <> 'posted' OR (${t.approvedAt} IS NOT NULL AND ${t.approvedBy} IS NOT NULL)`,
    ),
    check(
      'stock_counts_cancel_has_reason',
      sql`${t.status} <> 'cancelled' OR (${t.cancelledAt} IS NOT NULL AND length(btrim(coalesce(${t.cancelReason}, ''))) > 0)`,
    ),
    uniqueIndex('stock_counts_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('stock_counts_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('stock_counts_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    stockCountId: uuid('stock_count_id')
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    itemCodeText: text('item_code_text').notNull(),
    countedQty: stockQty('counted_qty').notNull(),
    systemQtyAtCount: stockQty('system_qty_at_count'),
    reason: text('reason'),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Phase C (0233): the Item + Rev bucket counted; null = blank bucket.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('stock_count_lines_item_revision_idx').on(t.itemRevisionId),
    check('stock_count_lines_counted_qty_check', sql`${t.countedQty} >= 0`),
    // 0233: one line per item PER Rev bucket in a count.
    uniqueIndex('stock_count_lines_count_item_rev_uniq')
      .on(
        t.stockCountId,
        t.itemId,
        sql`COALESCE(${t.itemRevisionId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.deletedAt} is null`),
    index('stock_count_lines_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('stock_count_lines_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const storeIssues = pgTable(
  'store_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    issueDate: date('issue_date').notNull(),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    // ADR-193 phase 3b (0157): item_name / qty (and item_id, item_code_text,
    // store_transaction_id) are the pre-slip single-item columns — nullable,
    // no longer written; the items now live in store_issue_lines.
    itemName: text('item_name'),
    qty: integer('qty'),
    issuedTo: text('issued_to').notNull(),
    refType: text('ref_type'),
    refNo: text('ref_no'),
    purpose: text('purpose'),
    remarks: text('remarks'),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    // ADR-185 (migration 0149) — the Job Card / Production Order the material
    // was issued against, as a real link (ref_no stays as typed). Set on issue
    // when the reference names a card or an order; null for other purposes.
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    productionOrderId: uuid('production_order_id').references(
      (): AnyPgColumn => productionOrders.id,
      { onDelete: 'set null' },
    ),
    // ADR-193 phase 3b (0157) — what the slip was issued against, and to whom.
    issueAgainst: text('issue_against').notNull().default('general'),
    salesOrderId: uuid('sales_order_id').references((): AnyPgColumn => salesOrders.id, {
      onDelete: 'set null',
    }),
    issuedToOperatorId: uuid('issued_to_operator_id').references((): AnyPgColumn => operators.id, {
      onDelete: 'set null',
    }),
    // 0199 — "Issued To" now points at an app login holding a granted Production
    // right (production-user.ts). issuedToOperatorId is kept, unwritten, for the
    // historical slips that used the Operator master.
    issuedToUserId: uuid('issued_to_user_id').references(() => users.id, { onDelete: 'set null' }),
    department: text('department'),
    // ADR-189 (migration 0152) — reversal by an opposite 'in' ledger entry;
    // all-or-none CHECK on who / when / why.
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reversedBy: uuid('reversed_by').references(() => users.id),
    reversalReason: text('reversal_reason'),
    reversalStoreTransactionId: uuid('reversal_store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'store_issues_issue_against_check',
      sql`${t.issueAgainst} IN ('job_card', 'assembly_so', 'general')`,
    ),
    check(
      'store_issues_reversal_all_or_none',
      sql`(${t.reversedAt} is null and ${t.reversedBy} is null and ${t.reversalReason} is null)
        or (${t.reversedAt} is not null and ${t.reversedBy} is not null
            and length(btrim(${t.reversalReason})) > 0)`,
    ),
    uniqueIndex('store_issues_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('store_issues_company_date_idx')
      .on(t.companyId, t.issueDate)
      .where(sql`${t.deletedAt} is null`),
    index('store_issues_company_item_idx')
      .on(t.companyId, t.itemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('store_issues_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('store_issues_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-193 phase 3b (migration 0157) — the items of an Item Issue slip, one row
// per item, each linked to the ledger line it posted.
export const storeIssueLines = pgTable(
  'store_issue_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => storeIssues.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    itemCodeText: text('item_code_text').notNull(),
    qty: stockQty('qty').notNull(),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    // ADR-193 3c (0158): this SO's own assembly reservation used by the line;
    // given back to the reservation when the slip is Reversed.
    reservedUsedQty: stockQty('reserved_used_qty').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('store_issue_lines_qty_check', sql`${t.qty} > 0`),
    check('store_issue_lines_reserved_used_check', sql`${t.reservedUsedQty} >= 0`),
    index('store_issue_lines_issue_idx')
      .on(t.issueId)
      .where(sql`${t.deletedAt} is null`),
    index('store_issue_lines_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('store_issue_lines_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-193 phase 3b (migration 0157) — leftovers put back against an issue line
// (any qty up to what is still unused), each with its 'in' ledger line.
export const storeIssueReturns = pgTable(
  'store_issue_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    issueLineId: uuid('issue_line_id')
      .notNull()
      .references(() => storeIssueLines.id, { onDelete: 'cascade' }),
    returnDate: date('return_date').notNull(),
    qty: stockQty('qty').notNull(),
    reason: text('reason').notNull(),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('store_issue_returns_qty_check', sql`${t.qty} > 0`),
    check('store_issue_returns_reason_check', sql`length(btrim(${t.reason})) > 0`),
    index('store_issue_returns_line_idx')
      .on(t.issueLineId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('store_issue_returns_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-193 phase 3c (migration 0158) — free stock held for an assembly
// (Equipment) SO's BOM parts. Separate from so_stock_reservations (integer,
// per SO line, read by dispatch / PRO close — P27). v_item_stock_availability
// counts both kinds as Reserved.
export const assemblyPartReservations = pgTable(
  'assembly_part_reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id),
    soCodeText: text('so_code_text').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    qty: stockQty('qty').notNull(),
    consumedQty: stockQty('consumed_qty').notNull().default(0),
    releasedQty: stockQty('released_qty').notNull().default(0),
    status: text('status').notNull().default('active'),
    releaseReason: text('release_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Phase C (0233): the Item + Rev bucket booked; null = blank bucket.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('assembly_part_reservations_item_revision_idx').on(t.itemRevisionId),
    check('assembly_part_reservations_qty_check', sql`${t.qty} > 0`),
    check('assembly_part_reservations_consumed_qty_check', sql`${t.consumedQty} >= 0`),
    check('assembly_part_reservations_released_qty_check', sql`${t.releasedQty} >= 0`),
    check(
      'assembly_part_reservations_settled_check',
      sql`${t.consumedQty} + ${t.releasedQty} <= ${t.qty}`,
    ),
    check(
      'assembly_part_reservations_status_check',
      sql`${t.status} IN ('active', 'partially_consumed', 'consumed', 'released')`,
    ),
    index('assembly_part_reservations_so_idx')
      .on(t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('assembly_part_reservations_item_idx')
      .on(t.itemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('assembly_part_reservations_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-193 phase 3c (migration 0158) — parts FITTED into an assembled unit by
// Complete. No ledger row: the parts left the store when they were issued.
// Undo of the unit soft-deletes its rows (the parts are Still Out again).
export const assemblyUnitConsumptions = pgTable(
  'assembly_unit_consumptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    assemblyUnitId: uuid('assembly_unit_id')
      .notNull()
      .references(() => assemblyUnits.id),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    qty: stockQty('qty').notNull(),
    varianceReason: text('variance_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('assembly_unit_consumptions_qty_check', sql`${t.qty} > 0`),
    index('assembly_unit_consumptions_unit_idx')
      .on(t.assemblyUnitId)
      .where(sql`${t.deletedAt} is null`),
    index('assembly_unit_consumptions_so_item_idx')
      .on(t.salesOrderId, t.itemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('assembly_unit_consumptions_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Store slice 1 (migration 0030) — party_materials ────────────────────
// Catalogue of raw materials supplied by clients for Job Work orders.
// Distinct from `items` master — these belong to the client. Stock is
// tracked separately (issued/received/on-hand) and feeds Party Material
// GRN + JW DC workflows. Legacy `db.partyMaterials` (renderPartyMaterial
// HTML L24129). See docs/PARITY/party-material.md.

export const partyMaterials = pgTable(
  'party_materials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    material: text('material'),
    uom: text('uom').notNull().default('NOS'),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    clientCodeText: text('client_code_text'),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    stockQty: integer('stock_qty').notNull().default(0),
    issuedQty: integer('issued_qty').notNull().default(0),
    receivedQty: integer('received_qty').notNull().default(0),
    // R7 (ADR-194): spare customer material returned to the customer.
    returnedQty: integer('returned_qty').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('party_materials_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('party_materials_company_client_idx')
      .on(t.companyId, t.clientId)
      .where(sql`${t.deletedAt} is null`),
    // ADR-203: one party material per customer + RM item (was code-only).
    uniqueIndex('party_materials_company_item_client_uniq')
      .on(t.companyId, t.itemId, t.clientId)
      .where(sql`${t.deletedAt} is null AND ${t.itemId} is not null`),
    check('party_materials_returned_nonneg', sql`${t.returnedQty} >= 0`),
    index('party_materials_company_item_idx')
      .on(t.companyId, t.itemId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('party_materials_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('party_materials_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Store slice 2 (migration 0031) — party_grn + party_grn_lines ────────
// Records client-supplied raw material received against a JW order.
// Mirrors legacy db.partyGrn (renderPartyGRN HTML L24251) + addPartyGRN
// (L24298). Numbering: PGRN-NNNNN.

export const partyGrn = pgTable(
  'party_grn',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    grnDate: date('grn_date').notNull(),
    jobWorkOrderId: uuid('job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'set null',
    }),
    jwCodeText: text('jw_code_text'),
    // ADR-307 (0255): Equipment SO whose customer-supplied BOM parts this row is about.
    salesOrderId: uuid('sales_order_id').references((): AnyPgColumn => salesOrders.id, {
      onDelete: 'restrict',
    }),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    clientCodeText: text('client_code_text'),
    clientPoNo: text('client_po_no'),
    dcNo: text('dc_no'),
    remarks: text('remarks'),
    receivedByText: text('received_by_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0218) — the cancel's reason / stamp; the cancel stamps deleted_at
    // too, so live readers keep skipping it. List screens show it as Cancelled.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('party_grn_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('party_grn_company_date_idx')
      .on(t.companyId, t.grnDate)
      .where(sql`${t.deletedAt} is null`),
    index('party_grn_company_jw_idx')
      .on(t.companyId, t.jobWorkOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('party_grn_company_client_idx')
      .on(t.companyId, t.clientId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('party_grn_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('party_grn_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const partyGrnLines = pgTable(
  'party_grn_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    partyGrnId: uuid('party_grn_id')
      .notNull()
      .references((): AnyPgColumn => partyGrn.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    partyMaterialId: uuid('party_material_id').references((): AnyPgColumn => partyMaterials.id, {
      onDelete: 'set null',
    }),
    partyMaterialCodeText: text('party_material_code_text').notNull(),
    partyMaterialName: text('party_material_name'),
    receivedQty: integer('received_qty').notNull(),
    jwLineNoText: text('jw_line_no_text'),
    // R4 (ADR-194): real FK to the JWSO line (replaces the typed line-no text).
    jwLineId: uuid('jw_line_id').references((): AnyPgColumn => jobWorkOrderLines.id, {
      onDelete: 'restrict',
    }),
    // R2 (ADR-194): compulsory incoming QC — only accepted qty enters the party store.
    acceptedQty: integer('accepted_qty').notNull().default(0),
    rejectedQty: integer('rejected_qty').notNull().default(0),
    rejectReason: text('reject_reason'),
    // Migration 0232: QC Remarks typed at Incoming QC — any line, deviated or not.
    qcRemarks: text('qc_remarks'),
    qcBy: uuid('qc_by').references(() => users.id),
    qcAt: timestamp('qc_at', { withTimezone: true }),
    // ADR-203 (D3): rejected pieces already sent back on a Customer Material
    // Return. Held = rejected_qty − rejected_returned_qty.
    rejectedReturnedQty: integer('rejected_returned_qty').notNull().default(0),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('party_grn_lines_grn_line_uniq')
      .on(t.partyGrnId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('party_grn_lines_grn_idx')
      .on(t.partyGrnId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('party_grn_lines_material_idx')
      .on(t.partyMaterialId)
      .where(sql`${t.deletedAt} is null`),
    index('party_grn_lines_jw_line_idx')
      .on(t.jwLineId)
      .where(sql`${t.deletedAt} is null AND ${t.jwLineId} is not null`),
    pgPolicy('party_grn_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('party_grn_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Party Store (migration 0173, ADR-194) — separate zero-value ledger ────
// Q6 decision: customer-supplied (party) material is kept in a SEPARATE store
// at ZERO value — it is never company stock (ADR-189) and never touches
// store_transactions. Every movement is one append-only row here:
//   receive  (in)  — accepted qty from a Party GRN line enters the party store
//   issue    (out) — client material issued to a Job Card
//   consume  (out) — booked as consumed against production
//   return   (out) — spare material returned to the customer
//   reversal (in/out) — compensating entry that undoes a prior movement
// No value column: party material carries no rupee value on our books.

export const partyStockLedger = pgTable(
  'party_stock_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    partyMaterialId: uuid('party_material_id')
      .notNull()
      .references((): AnyPgColumn => partyMaterials.id),
    jwLineId: uuid('jw_line_id').references((): AnyPgColumn => jobWorkOrderLines.id, {
      onDelete: 'restrict',
    }),
    // ADR-307 (0255): Equipment SO whose customer-supplied BOM parts this row is about.
    salesOrderId: uuid('sales_order_id').references((): AnyPgColumn => salesOrders.id, {
      onDelete: 'restrict',
    }),
    movement: text('movement').notNull(),
    direction: text('direction').notNull(),
    qty: integer('qty').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    sourceDocType: text('source_doc_type').notNull(),
    sourceDocId: uuid('source_doc_id'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('party_stock_ledger_material_idx')
      .on(t.partyMaterialId)
      .where(sql`${t.deletedAt} is null`),
    index('party_stock_ledger_jw_line_idx')
      .on(t.jwLineId)
      .where(sql`${t.deletedAt} is null AND ${t.jwLineId} is not null`),
    check(
      'party_stock_ledger_movement_check',
      sql`${t.movement} IN ('receive','issue','consume','return','reversal')`,
    ),
    check(
      'party_stock_ledger_movement_direction_check',
      sql`(${t.movement} = 'receive' AND ${t.direction} = 'in') OR (${t.movement} IN ('issue','consume','return') AND ${t.direction} = 'out') OR ${t.movement} = 'reversal'`,
    ),
    check('party_stock_ledger_direction_check', sql`${t.direction} IN ('in','out')`),
    check('party_stock_ledger_qty_positive', sql`${t.qty} > 0`),
    pgPolicy('party_stock_ledger_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('party_stock_ledger_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Job-Work cycle completion (migration 0074) — 3 tables ─────────────────
// Closes the customer-material job-work loop (ADR-079):
//   party_material_issues — issue client material to a JC (debits party stock)
//   jw_return_challans     — return processed goods to the customer
//   jw_invoices            — bill the labour/processing charge (rate x qty + GST)
// All flat single-line docs mirroring party_grn's shape. Party (customer-owned)
// material stays OUT of store_transactions — issues move party_materials only.

export const partyMaterialIssues = pgTable(
  'party_material_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    issueDate: date('issue_date').notNull(),
    jobWorkOrderId: uuid('job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'set null',
    }),
    jwCodeText: text('jw_code_text'),
    jobCardId: uuid('job_card_id').references(() => jobCards.id, { onDelete: 'set null' }),
    jcCodeText: text('jc_code_text'),
    // ADR-307 (0255): Equipment SO whose customer-supplied BOM parts this row is about.
    salesOrderId: uuid('sales_order_id').references((): AnyPgColumn => salesOrders.id, {
      onDelete: 'restrict',
    }),
    // ADR-203: the JWSO line this issue draws on (the JC's source line).
    jwLineId: uuid('jw_line_id').references((): AnyPgColumn => jobWorkOrderLines.id, {
      onDelete: 'restrict',
    }),
    partyMaterialId: uuid('party_material_id')
      .notNull()
      .references(() => partyMaterials.id),
    partyMaterialCodeText: text('party_material_code_text'),
    partyMaterialName: text('party_material_name'),
    qty: integer('qty').notNull(),
    // ADR-203: unused pieces put back from the Job Card into the register.
    returnedToStoreQty: integer('returned_to_store_qty').notNull().default(0),
    remarks: text('remarks'),
    // ADR-332 (0273) — Purpose / Issued To from the Store Issue screen's
    // Customer RM mode; null on Party GRN › Issue rows and older rows.
    // Both text columns are varchar(255) in the database.
    purpose: text('purpose'),
    issuedToUserId: uuid('issued_to_user_id').references((): AnyPgColumn => users.id),
    issuedToText: text('issued_to_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0218) — the cancel's reason / stamp; the cancel stamps deleted_at
    // too, so live readers keep skipping it. List screens show it as Cancelled.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('party_material_issues_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('party_material_issues_company_jw_idx')
      .on(t.companyId, t.jobWorkOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('party_material_issues_jw_line_idx')
      .on(t.jwLineId)
      .where(sql`${t.deletedAt} is null AND ${t.jwLineId} is not null`),
    check('party_material_issues_qty_positive', sql`${t.qty} > 0`),
    index('party_material_issues_company_pm_idx')
      .on(t.companyId, t.partyMaterialId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('party_material_issues_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('party_material_issues_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Customer Material Return (migration 0193, ADR-203 / owner D3) ─────────
// IN-CMR-##### — sends the CUSTOMER'S OWN material back (spare good stock from
// the register, or pieces Incoming QC rejected and held). Not the JW Return,
// which sends back finished parts.

export const customerMaterialReturns = pgTable(
  'customer_material_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    returnDate: date('return_date').notNull(),
    // ADR-307 (0255): nullable — exactly one of job_work_order_id / sales_order_id.
    jobWorkOrderId: uuid('job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'restrict',
    }),
    // ADR-307 (0255): Equipment SO whose customer-supplied BOM parts this row is about.
    salesOrderId: uuid('sales_order_id').references((): AnyPgColumn => salesOrders.id, {
      onDelete: 'restrict',
    }),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'restrict' }),
    vehicleNo: text('vehicle_no'),
    remarks: text('remarks'),
    status: text('status').notNull().default('issued'),
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('customer_material_returns_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('customer_material_returns_jw_idx')
      .on(t.companyId, t.jobWorkOrderId)
      .where(sql`${t.deletedAt} is null`),
    check('customer_material_returns_status_check', sql`${t.status} IN ('issued','cancelled')`),
    pgPolicy('customer_material_returns_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('customer_material_returns_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const customerMaterialReturnLines = pgTable(
  'customer_material_return_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    returnId: uuid('return_id')
      .notNull()
      .references((): AnyPgColumn => customerMaterialReturns.id, { onDelete: 'restrict' }),
    lineNo: integer('line_no').notNull(),
    kind: text('kind').notNull(),
    // ADR-307 (0255): null on an Equipment SO return line.
    jwLineId: uuid('jw_line_id').references((): AnyPgColumn => jobWorkOrderLines.id, {
      onDelete: 'restrict',
    }),
    partyMaterialId: uuid('party_material_id')
      .notNull()
      .references((): AnyPgColumn => partyMaterials.id, { onDelete: 'restrict' }),
    partyGrnLineId: uuid('party_grn_line_id').references((): AnyPgColumn => partyGrnLines.id, {
      onDelete: 'restrict',
    }),
    qty: integer('qty').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('customer_material_return_lines_line_uniq')
      .on(t.returnId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('customer_material_return_lines_jw_line_idx')
      .on(t.jwLineId)
      .where(sql`${t.deletedAt} is null`),
    check('customer_material_return_lines_kind_check', sql`${t.kind} IN ('good','rejected')`),
    check('customer_material_return_lines_qty_check', sql`${t.qty} > 0`),
    check(
      'customer_material_return_lines_rejected_has_grn',
      sql`${t.kind} = 'good' OR ${t.partyGrnLineId} IS NOT NULL`,
    ),
    pgPolicy('customer_material_return_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('customer_material_return_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jwReturnChallans = pgTable(
  'jw_return_challans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    // 'issued' | 'cancelled' — cancelling reverses the returned_qty bump and the
    // JWSO dispatched-flip (see jw-returns service.cancelJwReturnChallan).
    status: text('status').notNull().default('issued'),
    returnDate: date('return_date').notNull(),
    jobWorkOrderId: uuid('job_work_order_id')
      .notNull()
      .references(() => jobWorkOrders.id),
    jobWorkOrderLineId: uuid('job_work_order_line_id')
      .notNull()
      .references(() => jobWorkOrderLines.id),
    jwCodeText: text('jw_code_text'),
    jobCardId: uuid('job_card_id').references(() => jobCards.id, { onDelete: 'set null' }),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    qty: integer('qty').notNull(),
    transport: text('transport'),
    vehicleNo: text('vehicle_no'),
    remarks: text('remarks'),
    clientNameText: text('client_name_text'),
    clientGstText: text('client_gst_text'),
    // Legal copy of the customer (migration 0186, plan D7 — ERPNext
    // address_display): taken when the paper is made; the print reads it.
    // clientCopyAt NULL = no copy (older row) → print falls back to the master.
    clientAddressLine1: text('client_address_line1'),
    clientCity: text('client_city'),
    clientState: text('client_state'),
    clientStateCode: char('client_state_code', { length: 2 }),
    clientPincode: text('client_pincode'),
    // Place of Supply (0186, plan D2): GST State Code billed / shipped to.
    placeOfSupply: char('place_of_supply', { length: 2 }),
    clientCopyAt: timestamp('client_copy_at', { withTimezone: true }),
    // R10 (ADR-194, migration 0174): cancel audit trail, symmetric with jw_invoices.
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('jw_return_challans_qty_positive', sql`${t.qty} > 0`),
    check('jw_return_challans_status_check', sql`${t.status} IN ('issued','cancelled')`),
    uniqueIndex('jw_return_challans_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('jw_return_challans_company_jw_idx')
      .on(t.companyId, t.jobWorkOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('jw_return_challans_company_line_idx')
      .on(t.companyId, t.jobWorkOrderLineId)
      .where(sql`${t.deletedAt} is null`),
    index('jw_return_challans_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('jw_return_challans_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jw_return_challans_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jwInvoices = pgTable(
  'jw_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    invoiceDate: date('invoice_date').notNull(),
    jobWorkOrderId: uuid('job_work_order_id')
      .notNull()
      .references(() => jobWorkOrders.id),
    jobWorkOrderLineId: uuid('job_work_order_line_id')
      .notNull()
      .references(() => jobWorkOrderLines.id),
    jwCodeText: text('jw_code_text'),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    qty: integer('qty').notNull(),
    rate: numeric('rate', { precision: 12, scale: 2 }).notNull().default('0'),
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    gstPercent: numeric('gst_percent', { precision: 5, scale: 2 }).notNull().default('18'),
    gstAmount: numeric('gst_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    // ADR-248 (0214): Total brought to the rupee. NULL = issued before 0214.
    roundOff: numeric('round_off', { precision: 14, scale: 2 }),
    // 'sgst_cgst' | 'igst' (same codes as purchase_orders.tax_type), migration
    // 0148. NULL on rows raised before it: those print a single GST row.
    taxType: text('tax_type'),
    clientNameText: text('client_name_text'),
    clientGstText: text('client_gst_text'),
    // Legal copy of the customer (migration 0186, plan D7 — ERPNext
    // address_display): taken when the paper is made; the print reads it.
    // clientCopyAt NULL = no copy (older row) → print falls back to the master.
    clientAddressLine1: text('client_address_line1'),
    clientCity: text('client_city'),
    clientState: text('client_state'),
    clientStateCode: char('client_state_code', { length: 2 }),
    clientPincode: text('client_pincode'),
    // Place of Supply (0186, plan D2): GST State Code billed / shipped to.
    placeOfSupply: char('place_of_supply', { length: 2 }),
    clientCopyAt: timestamp('client_copy_at', { withTimezone: true }),
    // Payment Terms (days) + Due Date (0186, plan D6) from the customer's
    // Payment Days. NULL on JW invoices raised before 0186. CHECK 0..365.
    paymentTermsDays: integer('payment_terms_days'),
    dueDate: date('due_date'),
    remarks: text('remarks'),
    // R5 (ADR-194): a JW Invoice can be cancelled. 'issued' | 'cancelled'.
    status: text('status').notNull().default('issued'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('jw_invoices_qty_positive', sql`${t.qty} > 0`),
    uniqueIndex('jw_invoices_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('jw_invoices_company_jw_idx')
      .on(t.companyId, t.jobWorkOrderId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('jw_invoices_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jw_invoices_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Store slice 3 (migration 0032) — JW Delivery Challan (4 tables) ────
// Outward = Returnable Gate Pass (material sent to JW vendor). Inward =
// material received back (with OK/Rejected split). Mirrors legacy
// renderJWDC (HTML L24434). Numbering: JWDC-OUT-NNNN / JWIN-NNNN.

export const jwDcOutward = pgTable(
  'jw_dc_outward',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    dcDate: date('dc_date').notNull(),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id, {
      onDelete: 'set null',
    }),
    jwpoCodeText: text('jwpo_code_text'),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    vendorCodeText: text('vendor_code_text'),
    vendorNameText: text('vendor_name_text'),
    vehicleNo: text('vehicle_no'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0220) — the cancel's reason / stamp.
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('jw_dc_outward_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_outward_company_date_idx')
      .on(t.companyId, t.dcDate)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_outward_company_po_idx')
      .on(t.companyId, t.purchaseOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_outward_company_vendor_idx')
      .on(t.companyId, t.vendorId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('jw_dc_outward_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jw_dc_outward_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jwDcOutwardLines = pgTable(
  'jw_dc_outward_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jwDcOutwardId: uuid('jw_dc_outward_id')
      .notNull()
      .references((): AnyPgColumn => jwDcOutward.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLines.id, {
      onDelete: 'set null',
    }),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text').notNull(),
    itemNameText: text('item_name_text'),
    processText: text('process_text'),
    // Decimal (KGS / MTR) — 0172.
    poQty: stockQty('po_qty').notNull().default(0),
    sentQty: stockQty('sent_qty').notNull(),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('jw_dc_outward_lines_dc_idx')
      .on(t.jwDcOutwardId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_outward_lines_po_line_idx')
      .on(t.purchaseOrderLineId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('jw_dc_outward_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jw_dc_outward_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jwDcInward = pgTable(
  'jw_dc_inward',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    inwardDate: date('inward_date').notNull(),
    jwDcOutwardId: uuid('jw_dc_outward_id')
      .notNull()
      .references((): AnyPgColumn => jwDcOutward.id, { onDelete: 'restrict' }),
    dcCodeText: text('dc_code_text'),
    vendorChallanNo: text('vendor_challan_no'),
    vehicleNo: text('vehicle_no'),
    remarks: text('remarks'),
    // The QC-pending GRN raised for this receipt (0172, ADR-189 — Incoming QC is
    // the only inspector). NULL on receipts made before 0172.
    goodsReceiptNoteId: uuid('goods_receipt_note_id').references(
      (): AnyPgColumn => goodsReceiptNotes.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0221) — the cancel's reason / stamp (deleted_at is stamped too).
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('jw_dc_inward_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_inward_company_date_idx')
      .on(t.companyId, t.inwardDate)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_inward_company_dc_idx')
      .on(t.companyId, t.jwDcOutwardId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('jw_dc_inward_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jw_dc_inward_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const jwDcInwardLines = pgTable(
  'jw_dc_inward_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jwDcInwardId: uuid('jw_dc_inward_id')
      .notNull()
      .references((): AnyPgColumn => jwDcInward.id, { onDelete: 'cascade' }),
    jwDcOutwardLineId: uuid('jw_dc_outward_line_id')
      .notNull()
      .references((): AnyPgColumn => jwDcOutwardLines.id, { onDelete: 'restrict' }),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text').notNull(),
    itemNameText: text('item_name_text'),
    processText: text('process_text'),
    // Decimal (KGS / MTR) — 0172. From 0172 a receipt goes to Incoming QC on a
    // GRN, so new rows carry ok / rejected 0 / 0 (CHECK ok + rejected <= received).
    sentQty: stockQty('sent_qty').notNull().default(0),
    receivedQty: stockQty('received_qty').notNull(),
    okQty: stockQty('ok_qty').notNull().default(0),
    rejectedQty: stockQty('rejected_qty').notNull().default(0),
    remarks: text('remarks'),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('jw_dc_inward_lines_inward_idx')
      .on(t.jwDcInwardId)
      .where(sql`${t.deletedAt} is null`),
    index('jw_dc_inward_lines_outward_line_idx')
      .on(t.jwDcOutwardLineId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('jw_dc_inward_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jw_dc_inward_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-289 (0247) — every Rev bucket an un-named stock 'out' took (postStockMove
// splits it across buckets), per Item Issue line / JW DC Outward line, so a
// Return / Cancel / JW receipt puts stock back into the SAME buckets.
// returned_qty is written only by lib/stock-out-parts.ts giveBackToParts.
export const stockOutParts = pgTable(
  'stock_out_parts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    storeIssueLineId: uuid('store_issue_line_id').references(() => storeIssueLines.id, {
      onDelete: 'cascade',
    }),
    jwDcOutwardLineId: uuid('jw_dc_outward_line_id').references(
      (): AnyPgColumn => jwDcOutwardLines.id,
      { onDelete: 'cascade' },
    ),
    takeOrder: integer('take_order').notNull(),
    storeTransactionId: uuid('store_transaction_id').references(
      (): AnyPgColumn => storeTransactions.id,
      { onDelete: 'set null' },
    ),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
    qty: stockQty('qty').notNull(),
    returnedQty: stockQty('returned_qty').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'stock_out_parts_one_source_check',
      sql`(${t.storeIssueLineId} IS NULL) <> (${t.jwDcOutwardLineId} IS NULL)`,
    ),
    check('stock_out_parts_qty_check', sql`${t.qty} > 0`),
    check(
      'stock_out_parts_returned_check',
      sql`${t.returnedQty} >= 0 AND ${t.returnedQty} <= ${t.qty}`,
    ),
    index('stock_out_parts_issue_line_idx')
      .on(t.storeIssueLineId)
      .where(sql`${t.deletedAt} is null`),
    index('stock_out_parts_jw_line_idx')
      .on(t.jwDcOutwardLineId)
      .where(sql`${t.deletedAt} is null`),
    index('stock_out_parts_item_revision_idx').on(t.itemRevisionId),
    pgPolicy('stock_out_parts_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Design Section (migration 0033) — 8 tables ─────────────────────────
// Mirrors legacy renderDesignTracker L7259 + renderDesignProjects L7570 +
// renderDesignIssuesPage L7890 + renderDesignWorkLog L7935.
// See docs/PARITY/design-section.md.

export const designTracker = pgTable(
  'design_tracker',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id, {
      onDelete: 'set null',
    }),
    soCodeText: text('so_code_text'),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    itemNameText: text('item_name_text'),
    designer: text('designer').notNull(),
    estimatedHours: numeric('estimated_hours', { precision: 8, scale: 2 }).notNull().default('0'),
    startDate: date('start_date').notNull(),
    targetDate: date('target_date').notNull(),
    status: text('status').notNull().default('In Progress'),
    revision: integer('revision').notNull().default(0),
    remarks: text('remarks'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedByText: text('approved_by_text'),
    reviewSubmittedAt: timestamp('review_submitted_at', { withTimezone: true }),
    revisionHistory: jsonb('revision_history')
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('design_tracker_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('design_tracker_company_so_idx')
      .on(t.companyId, t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('design_tracker_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_tracker_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_tracker_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designTimeLog = pgTable(
  'design_time_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    designTrackerId: uuid('design_tracker_id')
      .notNull()
      .references((): AnyPgColumn => designTracker.id, { onDelete: 'cascade' }),
    logDate: date('log_date').notNull(),
    hours: numeric('hours', { precision: 6, scale: 2 }).notNull(),
    workerText: text('worker_text').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('design_time_log_tracker_idx')
      .on(t.designTrackerId, t.logDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_time_log_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_time_log_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designProjects = pgTable(
  'design_projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    projectName: text('project_name').notNull(),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id, {
      onDelete: 'set null',
    }),
    soCodeText: text('so_code_text'),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    clientText: text('client_text'),
    leadText: text('lead_text'),
    engineers: jsonb('engineers')
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: text('status').notNull().default('Design Active'),
    startDate: date('start_date').notNull(),
    targetDate: date('target_date').notNull(),
    description: text('description'),
    checklist: jsonb('checklist')
      .notNull()
      .default(sql`'{}'::jsonb`),
    releasedDate: date('released_date'),
    releasedByText: text('released_by_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('design_projects_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('design_projects_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_projects_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_projects_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designTasks = pgTable(
  'design_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    designProjectId: uuid('design_project_id')
      .notNull()
      .references((): AnyPgColumn => designProjects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    partText: text('part_text'),
    assigneeText: text('assignee_text'),
    priority: text('priority').notNull().default('Medium'),
    status: text('status').notNull().default('Not Started'),
    dueDate: date('due_date'),
    description: text('description'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    discussions: jsonb('discussions')
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('design_tasks_project_idx')
      .on(t.designProjectId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_tasks_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_tasks_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designIssues = pgTable(
  'design_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    designProjectId: uuid('design_project_id')
      .notNull()
      .references((): AnyPgColumn => designProjects.id, { onDelete: 'cascade' }),
    designTaskId: uuid('design_task_id').references((): AnyPgColumn => designTasks.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    partText: text('part_text'),
    severity: text('severity').notNull().default('Major'),
    status: text('status').notNull().default('Open'),
    raisedByText: text('raised_by_text'),
    assignedToText: text('assigned_to_text'),
    raisedDate: date('raised_date').notNull(),
    resolvedDate: date('resolved_date'),
    description: text('description'),
    discussions: jsonb('discussions')
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('design_issues_project_idx')
      .on(t.designProjectId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('design_issues_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_issues_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_issues_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designWorkLog = pgTable(
  'design_work_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    logDate: date('log_date').notNull(),
    engineerText: text('engineer_text').notNull(),
    designProjectId: uuid('design_project_id').references((): AnyPgColumn => designProjects.id, {
      onDelete: 'set null',
    }),
    // ADR-188: a row logged from a Design Tracker entry ("Log Time") keeps the
    // tracker it came from. Null for rows entered on the Design Work Log itself.
    designTrackerId: uuid('design_tracker_id').references((): AnyPgColumn => designTracker.id, {
      onDelete: 'set null',
    }),
    taskText: text('task_text'),
    category: text('category').notNull().default('Design'),
    hours: numeric('hours', { precision: 6, scale: 2 }).notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('design_work_log_company_date_idx')
      .on(t.companyId, t.logDate)
      .where(sql`${t.deletedAt} is null`),
    index('design_work_log_engineer_date_idx')
      .on(t.companyId, t.engineerText, t.logDate)
      .where(sql`${t.deletedAt} is null`),
    index('design_work_log_project_idx')
      .on(t.designProjectId)
      .where(sql`${t.deletedAt} is null`),
    index('design_work_log_tracker_idx')
      .on(t.designTrackerId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_work_log_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_work_log_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designDcrs = pgTable(
  'design_dcrs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    designProjectId: uuid('design_project_id')
      .notNull()
      .references((): AnyPgColumn => designProjects.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    title: text('title').notNull(),
    changeType: text('change_type').notNull().default('Other'),
    partAffected: text('part_affected'),
    priority: text('priority').notNull().default('Normal'),
    status: text('status').notNull().default('Submitted'),
    requestedByText: text('requested_by_text'),
    requestDate: date('request_date').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('design_dcrs_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('design_dcrs_project_idx')
      .on(t.designProjectId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_dcrs_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_dcrs_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const designDcns = pgTable(
  'design_dcns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    designProjectId: uuid('design_project_id')
      .notNull()
      .references((): AnyPgColumn => designProjects.id, { onDelete: 'cascade' }),
    linkedDcrId: uuid('linked_dcr_id').references((): AnyPgColumn => designDcrs.id, {
      onDelete: 'set null',
    }),
    code: text('code').notNull(),
    title: text('title').notNull(),
    status: text('status').notNull().default('Draft'),
    description: text('description'),
    releasedDate: date('released_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('design_dcns_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('design_dcns_project_idx')
      .on(t.designProjectId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('design_dcns_dcr_idx')
      .on(t.linkedDcrId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('design_dcns_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('design_dcns_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── PL-PSV-1 (migration 0027) — invoices + invoice_lines ────────────────
// Sales-side revenue / cashflow tracking. Drives the Pending SO Value report
// (legacy renderPendingSOValue HTML L19272). See docs/PARITY/pendingsovalue.md.

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    invoiceDate: date('invoice_date').notNull(),
    // ADR-184 (migration 0146): RESTRICT, was CASCADE — permanently deleting
    // an SO must never take its invoices with it.
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'restrict' }),
    soCodeText: text('so_code_text'),
    // Client snapshot (migration 0050) — invoice prints from these even if the
    // client master later changes. clientId for the live link.
    clientId: uuid('client_id').references(() => clients.id),
    clientNameText: text('client_name_text'),
    clientCodeText: text('client_code_text'),
    clientGstText: text('client_gst_text'),
    // Legal copy of the customer (migration 0186, plan D7 — ERPNext
    // address_display): taken when the paper is made; the print reads it.
    // clientCopyAt NULL = no copy (older row) → print falls back to the master.
    clientAddressLine1: text('client_address_line1'),
    clientCity: text('client_city'),
    clientState: text('client_state'),
    clientStateCode: char('client_state_code', { length: 2 }),
    clientPincode: text('client_pincode'),
    // Place of Supply (0186, plan D2): GST State Code billed / shipped to.
    placeOfSupply: char('place_of_supply', { length: 2 }),
    clientCopyAt: timestamp('client_copy_at', { withTimezone: true }),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    gstPercent: numeric('gst_percent', { precision: 5, scale: 2 }).notNull().default('18'),
    gstAmount: numeric('gst_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    grandTotal: numeric('grand_total', { precision: 14, scale: 2 }).notNull().default('0'),
    // ADR-248 (0214): Grand Total brought to the rupee. NULL = issued before 0214.
    roundOff: numeric('round_off', { precision: 14, scale: 2 }),
    totalPaid: numeric('total_paid', { precision: 14, scale: 2 }).notNull().default('0'),
    // Σ invoice_payments.tds_amount (migration 0171) — TDS / short amount the
    // customer deducted; counts toward settling. Outstanding = grand − paid − tds.
    totalTds: numeric('total_tds', { precision: 14, scale: 2 }).notNull().default('0'),
    // 'sgst_cgst' | 'igst' (same codes as jw_invoices.tax_type), migration
    // 0171. NULL on invoices raised before it: those print as they always did.
    taxType: text('tax_type'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(45),
    dueDate: date('due_date'),
    status: invoiceStatusEnum('status').notNull().default('unpaid'),
    // ADR-202 Phase 3 (0198): an invoice is a statutory GST document, so a
    // correction is a reason-logged CANCEL (cancel-and-reissue), never an edit.
    // Mirror jw_invoices' cancel columns. The INV-#### series is never
    // renumbered or deleted — a cancelled row is kept so the series stays intact.
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('invoices_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('invoices_company_so_idx')
      .on(t.companyId, t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('invoices_company_date_idx')
      .on(t.companyId, t.invoiceDate)
      .where(sql`${t.deletedAt} is null`),
    index('invoices_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('invoices_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('invoices_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name').notNull(),
    qty: integer('qty').notNull(),
    rate: numeric('rate', { precision: 12, scale: 2 }).notNull().default('0'),
    lineAmount: numeric('line_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    salesOrderLineId: uuid('sales_order_line_id').references(() => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    // ADR-289 (0247) — the Drawing Rev invoiced (the Rev the SO line was
    // dispatched at, else the SO line's at create). NULL on older rows.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('invoice_lines_invoice_line_uniq')
      .on(t.invoiceId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('invoice_lines_so_line_idx')
      .on(t.salesOrderLineId)
      .where(sql`${t.salesOrderLineId} is not null and ${t.deletedAt} is null`),
    pgPolicy('invoice_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('invoice_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
    index('invoice_lines_item_revision_idx').on(t.itemRevisionId),
  ],
).enableRLS();

// ─── Finance: invoice payments (migration 0050) ───────────────────────────
// One row per receipt against an invoice. invoices.total_paid + status are
// maintained by the invoices service on payment insert/cancel.
export const invoicePayments = pgTable(
  'invoice_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    paymentDate: date('payment_date').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    // TDS / short amount the customer deducted on this payment (migration
    // 0171). Counts toward settling the invoice; never part of `amount`.
    tdsAmount: numeric('tds_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    mode: text('mode').notNull().default('NEFT'),
    refNo: text('ref_no'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('invoice_payments_invoice_idx')
      .on(t.invoiceId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('invoice_payments_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('invoice_payments_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Customer dispatch (migration 0050) ───────────────────────────────────
// Records dispatch of ready (produced + QC-accepted) qty against SO lines —
// the customer Dispatch Register. The line service maintains
// sales_order_lines.dispatched_qty (increment on create, decrement on cancel).
export const customerDispatches = pgTable(
  'customer_dispatches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    dispatchDate: date('dispatch_date').notNull(),
    salesOrderId: uuid('sales_order_id')
      .notNull()
      .references(() => salesOrders.id),
    soCodeText: text('so_code_text'),
    customerText: text('customer_text'),
    // Legal copy (0186): the name copy is customerText above.
    clientGstText: text('client_gst_text'),
    // Legal copy of the customer (migration 0186, plan D7 — ERPNext
    // address_display): taken when the paper is made; the print reads it.
    // clientCopyAt NULL = no copy (older row) → print falls back to the master.
    clientAddressLine1: text('client_address_line1'),
    clientCity: text('client_city'),
    clientState: text('client_state'),
    clientStateCode: char('client_state_code', { length: 2 }),
    clientPincode: text('client_pincode'),
    // Place of Supply (0186, plan D2): GST State Code billed / shipped to.
    placeOfSupply: char('place_of_supply', { length: 2 }),
    clientCopyAt: timestamp('client_copy_at', { withTimezone: true }),
    transport: text('transport'),
    vehicleNo: text('vehicle_no'),
    status: customerDispatchStatusEnum('status').notNull().default('dispatched'),
    remarks: text('remarks'),
    // ADR-235 (0217) — the reason on the cancelled row, as invoices carry.
    // NULL on dispatches cancelled before 0217 (reason is in the activity log).
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('customer_dispatches_company_code_uq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('customer_dispatches_company_so_idx')
      .on(t.companyId, t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('customer_dispatches_company_date_idx')
      .on(t.companyId, t.dispatchDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('customer_dispatches_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('customer_dispatches_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const customerDispatchLines = pgTable(
  'customer_dispatch_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    customerDispatchId: uuid('customer_dispatch_id')
      .notNull()
      .references(() => customerDispatches.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    salesOrderLineId: uuid('sales_order_line_id').references(() => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name').notNull(),
    qty: integer('qty').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // Phase C (0233): the Item + Rev bucket shipped; null = blank bucket / Buy item / old row.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('customer_dispatch_lines_item_revision_idx').on(t.itemRevisionId),
    uniqueIndex('customer_dispatch_lines_line_uq')
      .on(t.customerDispatchId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    index('customer_dispatch_lines_so_line_idx')
      .on(t.salesOrderLineId)
      .where(sql`${t.salesOrderLineId} is not null and ${t.deletedAt} is null`),
    check('customer_dispatch_lines_qty_positive', sql`${t.qty} > 0`),
    pgPolicy('customer_dispatch_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('customer_dispatch_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Tasks: Task Board (migration 0051) ───────────────────────────────────
// Mirror of legacy taskAllocations / renderTaskBoard. Overdue is DERIVED
// (status != 'completed' && due_date < today), never stored.
export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    assignedTo: uuid('assigned_to').references(() => users.id),
    assignedBy: uuid('assigned_by').references(() => users.id),
    // Migration 0245: when the task reached its current assignee — creation, else the last Reassign.
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    priority: taskPriorityEnum('priority').notNull().default('medium'),
    dueDate: date('due_date'),
    status: taskStatusEnum('status').notNull().default('todo'),
    startedDate: date('started_date'),
    completedDate: date('completed_date'),
    // ADR-176 (migration 0139): assigned vs personal to-do, planned start,
    // optional reminder stamp, and who completed it / when / with what remark.
    // due_date became nullable for personal to-dos; assigned tasks still
    // require one (service rule). Overdue stays DERIVED, never stored.
    taskType: text('task_type').notNull().default('assigned'),
    startDate: date('start_date'),
    reminderAt: timestamp('reminder_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: uuid('completed_by').references(() => users.id),
    completionRemark: text('completion_remark'),
    // Contextual link to a source record (PR/PO/SO/NC/CAPA/JC/GRN/DESIGN).
    linkedRefType: text('linked_ref_type'),
    linkedRefId: text('linked_ref_id'),
    linkedRefDisplay: text('linked_ref_display'),
    linkedRefNavPage: text('linked_ref_nav_page'),
    // Null = unread by the assignee. Stamped when the assignee opens the board.
    viewedAt: timestamp('viewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('tasks_company_code_uq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('tasks_company_assignee_idx')
      .on(t.companyId, t.assignedTo)
      .where(sql`${t.deletedAt} is null`),
    index('tasks_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('tasks_company_creator_idx')
      .on(t.companyId, t.createdBy)
      .where(sql`${t.deletedAt} is null`),
    // 0242 (ADR-274) — one OPEN task per Day Log entry / date per sender.
    uniqueIndex('tasks_day_log_reply_open_uq')
      .on(t.companyId, t.linkedRefType, t.linkedRefId, t.createdBy)
      .where(
        sql`${t.linkedRefType} IN ('day_log_date', 'day_log_entry') AND ${t.deletedAt} is null AND ${t.status} IN ('todo', 'in_progress')`,
      ),
    pgPolicy('tasks_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // Assignee may update their own task (status/comments keep assigned_to
    // unchanged); admin/manager may assign/edit anything.
    pgPolicy('tasks_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (assigned_to = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (assigned_to = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

export const taskComments = pgTable(
  'task_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    commentDate: date('comment_date').notNull(),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('task_comments_task_idx')
      .on(t.taskId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('task_comments_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('task_comments_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (created_by = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (created_by = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

// ─── Task History — migration 0139 (ADR-176) ─────────────────────────────
// Append-only trail of everything that happens to a task: created,
// reassigned, status / priority / due-date changed, edited, remark,
// attachment, completed, cancelled. Written inside the tasks service tx in
// the style of so_line_drawing_revisions. No updated_at / deleted_at — rows
// are never edited or removed. The task's current values stay on `tasks`.
export const taskHistory = pgTable(
  'task_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    // TASK_HISTORY_ACTIONS vocabulary (text, not enum — same as revisions).
    action: text('action').notNull(),
    fromValue: text('from_value'),
    toValue: text('to_value'),
    note: text('note'),
    // clock_timestamp(), not now(): several rows land in one transaction and
    // the timeline must keep the order they were written in.
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    index('task_history_task_created_idx').on(t.taskId, t.createdAt),
    pgPolicy('task_history_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('task_history_company_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`company_id = current_company_id() AND created_by = current_user_id()`,
    }),
  ],
).enableRLS();

// ─── Tasks: Daily Task Reports (migration 0051) ───────────────────────────
// Mirror of legacy dailyReports / renderDailyReports. User-submitted "what I
// did today" reports. DISTINCT from the production op-log daily report.
export const dailyReports = pgTable(
  'daily_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    reportDate: date('report_date').notNull(),
    shift: shiftEnum('shift').notNull().default('day'),
    // Day Log (0222).
    dayStatus: dayLogStatusEnum('day_status').notNull().default('open'),
    workFrom: time('work_from').notNull().default('09:00'),
    workTo: time('work_to').notNull().default('18:00'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references((): AnyPgColumn => users.id),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedBy: uuid('reopened_by').references((): AnyPgColumn => users.id),
    reopenReason: text('reopen_reason'),
    leaveReason: text('leave_reason'),
    // Personal Leave Full Day / Half Day + the Half Day's time (0268).
    leaveKind: text('leave_kind').notNull().default('full'),
    leaveFrom: time('leave_from'),
    leaveTo: time('leave_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('daily_reports_company_user_idx')
      .on(t.companyId, t.userId)
      .where(sql`${t.deletedAt} is null`),
    index('daily_reports_company_date_idx')
      .on(t.companyId, t.reportDate)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('daily_reports_user_day_uq')
      .on(t.companyId, t.userId, t.reportDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('daily_reports_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('daily_reports_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

export const dailyReportLines = pgTable(
  'daily_report_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    dailyReportId: uuid('daily_report_id')
      .notNull()
      .references(() => dailyReports.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    description: text('description').notNull(),
    ref: text('ref'),
    hours: numeric('hours', { precision: 6, scale: 2 }).notNull().default('0'),
    status: dailyReportLineStatusEnum('status').notNull().default('completed'),
    remarks: text('remarks'),
    // Day Log (0222). to_time NULL = the entry is Open; `hours` is written
    // only by the day-logs service from From/To.
    kind: dayLogEntryKindEnum('kind').notNull().default('work'),
    fromTime: time('from_time'),
    toTime: time('to_time'),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    stopNote: text('stop_note'),
    // Day Log (0223): the SO or JWSO a work entry was for — at most one.
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id, {
      onDelete: 'set null',
    }),
    jobWorkOrderId: uuid('job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'set null',
    }),
    // Day Log (0225): an edit waiting for approval (pending_at NULL = none);
    // the row keeps its values until it is approved.
    pendingFrom: time('pending_from'),
    pendingTo: time('pending_to'),
    pendingDescription: text('pending_description'),
    pendingSalesOrderId: uuid('pending_sales_order_id').references(() => salesOrders.id, {
      onDelete: 'set null',
    }),
    pendingJobWorkOrderId: uuid('pending_job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'set null',
    }),
    pendingAt: timestamp('pending_at', { withTimezone: true }),
    pendingBy: uuid('pending_by').references((): AnyPgColumn => users.id),
    rejectReason: text('reject_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    // 0225 — the approvals list.
    index('daily_report_lines_pending_idx')
      .on(t.companyId)
      .where(sql`${t.pendingAt} is not null and ${t.deletedAt} is null`),
    uniqueIndex('daily_report_lines_line_uq')
      .on(t.dailyReportId, t.lineNo)
      .where(sql`${t.deletedAt} is null`),
    // 0223 — one Open entry per day, work or break.
    uniqueIndex('daily_report_lines_open_uq')
      .on(t.dailyReportId)
      .where(sql`${t.toTime} is null and ${t.fromTime} is not null and ${t.deletedAt} is null`),
    index('daily_report_lines_so_idx')
      .on(t.salesOrderId)
      .where(sql`${t.salesOrderId} is not null`),
    index('daily_report_lines_jwo_idx')
      .on(t.jobWorkOrderId)
      .where(sql`${t.jobWorkOrderId} is not null`),
    index('daily_report_lines_report_idx')
      .on(t.dailyReportId)
      .where(sql`${t.deletedAt} is null`),
    index('daily_report_lines_task_idx').on(t.taskId),
    check(
      'daily_report_lines_from_to_chk',
      sql`${t.toTime} is null or ${t.fromTime} is null or ${t.toTime} > ${t.fromTime}`,
    ),
    check(
      'daily_report_lines_one_order_chk',
      sql`${t.salesOrderId} is null or ${t.jobWorkOrderId} is null`,
    ),
    pgPolicy('daily_report_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('daily_report_lines_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (created_by = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (created_by = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

// ─── Day Log: entry revisions + Super Admin replies (0228, 0229, ADR-255/256)
// Read and written by the API only (deny-all SELECT for client roles, not in
// Realtime): the owner must never see that edits are kept.
export const dailyReportLineRevisions = pgTable(
  'daily_report_line_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    lineId: uuid('line_id')
      .notNull()
      .references(() => dailyReportLines.id),
    // Entry Rev 0 = first save, +1 per changed save of ANY field (0229, ADR-256).
    entryRevNo: integer('entry_rev_no').notNull(),
    // The whole entry as it was after that save.
    description: text('description').notNull(),
    fromTime: time('from_time'),
    toTime: time('to_time'),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id, {
      onDelete: 'set null',
    }),
    jobWorkOrderId: uuid('job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'set null',
    }),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('dl_revisions_rev_chk', sql`${t.entryRevNo} >= 0`),
    check(
      'dl_revisions_one_order_chk',
      sql`${t.salesOrderId} IS NULL OR ${t.jobWorkOrderId} IS NULL`,
    ),
    index('dl_revisions_so_idx')
      .on(t.salesOrderId)
      .where(sql`${t.salesOrderId} IS NOT NULL`),
    index('dl_revisions_jw_idx')
      .on(t.jobWorkOrderId)
      .where(sql`${t.jobWorkOrderId} IS NOT NULL`),
    uniqueIndex('dl_revisions_line_rev_uq')
      .on(t.lineId, t.entryRevNo)
      .where(sql`${t.deletedAt} is null`),
    index('dl_revisions_company_line_idx')
      .on(t.companyId, t.lineId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('dl_revisions_no_client_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`false`,
    }),
  ],
).enableRLS();

export const dailyReportLineReplies = pgTable(
  'daily_report_line_replies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    lineId: uuid('line_id')
      .notNull()
      .references(() => dailyReportLines.id),
    body: text('body').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    // When the entry's owner first opened it since it was sent / last edited.
    seenAt: timestamp('seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The author (a Super Admin).
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('dl_replies_body_chk', sql`length(btrim(${t.body})) > 0`),
    index('dl_replies_company_line_idx')
      .on(t.companyId, t.lineId, t.sentAt)
      .where(sql`${t.deletedAt} is null`),
    index('dl_replies_unseen_idx')
      .on(t.companyId, t.lineId)
      .where(sql`${t.seenAt} is null and ${t.deletedAt} is null`),
    pgPolicy('dl_replies_no_client_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`false`,
    }),
  ],
).enableRLS();

// ─── Day Log: files on an entry (0277, ADR-341). Read and written by the API
// only (deny-all SELECT for client roles, not in Realtime); the objects sit in
// the private bucket 'day-log-files'.
export const dailyReportLineFiles = pgTable(
  'daily_report_line_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    lineId: uuid('line_id')
      .notNull()
      .references(() => dailyReportLines.id),
    // Never leaves the API.
    storagePath: text('storage_path').notNull(),
    fileName: text('file_name').notNull(),
    fileSize: integer('file_size').notNull(),
    fileType: text('file_type'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    // Taken off the entry: hidden, kept for the Super Admin's History.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('dl_files_size_chk', sql`${t.fileSize} > 0`),
    // Unique outright: a stored file belongs to one entry only, removed or not.
    uniqueIndex('dl_files_storage_path_uq').on(t.storagePath),
    index('dl_files_company_line_idx').on(t.companyId, t.lineId),
    pgPolicy('dl_files_no_client_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`false`,
    }),
  ],
).enableRLS();

// A Super Admin's reply on a person's BLANK day (0239, Pending Entries): on the
// day header, no line to hang it on. API only, like the line replies above.
export const dailyReportDayReplies = pgTable(
  'daily_report_day_replies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    dailyReportId: uuid('daily_report_id')
      .notNull()
      .references(() => dailyReports.id),
    body: text('body').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    // When the owner first opened that date since it was sent / last edited.
    seenAt: timestamp('seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The author (a Super Admin).
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('dl_day_replies_body_chk', sql`length(btrim(${t.body})) > 0`),
    index('dl_day_replies_company_report_idx')
      .on(t.companyId, t.dailyReportId, t.sentAt)
      .where(sql`${t.deletedAt} is null`),
    index('dl_day_replies_unseen_idx')
      .on(t.companyId, t.dailyReportId)
      .where(sql`${t.seenAt} is null and ${t.deletedAt} is null`),
    pgPolicy('dl_day_replies_no_client_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`false`,
    }),
  ],
).enableRLS();

// ─── Day Log: break template + company holidays (migration 0222) ──────────
// Each user's own breaks; copied into a day's break lines when the day is
// opened (earlier days keep their snapshot).
export const userBreakTimes = pgTable(
  'user_break_times',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    fromTime: time('from_time').notNull(),
    toTime: time('to_time').notNull(),
    sortNo: integer('sort_no').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('user_break_times_user_idx')
      .on(t.companyId, t.userId)
      .where(sql`${t.deletedAt} is null`),
    check('user_break_times_from_to_chk', sql`${t.toTime} > ${t.fromTime}`),
    pgPolicy('user_break_times_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('user_break_times_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

export const companyHolidays = pgTable(
  'company_holidays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    holidayDate: date('holiday_date').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('company_holidays_day_uq')
      .on(t.companyId, t.holidayDate)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('company_holidays_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('company_holidays_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND current_user_role() = 'admin'`,
      withCheck: sql`company_id = current_company_id() AND current_user_role() = 'admin'`,
    }),
  ],
).enableRLS();

// Day Log Teams Config (0230, one-way since 0231): user_id SEES mate_id's day.
// No client write policy — the API (BYPASSRLS) checks Super Admin.
export const dayLogTeamMates = pgTable(
  'day_log_team_mates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    mateId: uuid('mate_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('day_log_team_mates_not_self_chk', sql`${t.userId} <> ${t.mateId}`),
    uniqueIndex('day_log_team_mates_user_mate_uq')
      .on(t.companyId, t.userId, t.mateId)
      .where(sql`${t.deletedAt} is null`),
    index('day_log_team_mates_mate_idx')
      .on(t.mateId)
      .where(sql`${t.deletedAt} is null`),
    // A client reads only the rows where it is the User.
    pgPolicy('day_log_team_mates_user_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
    }),
  ],
).enableRLS();

// ─── Dashboard: per-user home layout preference (migration 0052) ───────────
// Mirror of legacy db.dashboardConfig = [{userId, widgets:[keys], quickLinks:
// [pages]}]. widgets/quick_links are ordered lists of UI keys (layout
// preference) — jsonb, not the entity-blob anti-pattern. null = show all.
export const dashboardConfig = pgTable(
  'dashboard_config',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    widgets: jsonb('widgets').$type<string[]>(),
    quickLinks: jsonb('quick_links').$type<string[]>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('dashboard_config_company_user_uq')
      .on(t.companyId, t.userId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('dashboard_config_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('dashboard_config_self_or_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
      withCheck: sql`company_id = current_company_id() AND (user_id = current_user_id() OR current_user_role() IN ('admin','manager'))`,
    }),
  ],
).enableRLS();

// ─── Per-user table preferences (ADR-199, migrations 0189 + 0190) ─────────
// Private to the user: RLS self read + self write only, no manager override.
// user_ui_settings: one row per (user, setting_key) — first key 'table_density'.
export const userUiSettings = pgTable(
  'user_ui_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    settingKey: text('setting_key').notNull(),
    settingValue: text('setting_value').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('user_ui_settings_company_user_key_uq')
      .on(t.companyId, t.userId, t.settingKey)
      .where(sql`${t.deletedAt} is null`),
    check('user_ui_settings_setting_key_format', sql`${t.settingKey} ~ '^[a-z_]{1,64}$'`),
    pgPolicy('user_ui_settings_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
    }),
    // 0190: a write must also stamp the writer (updated_by / deleted_by).
    pgPolicy('user_ui_settings_self_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
      withCheck: sql`company_id = current_company_id() AND user_id = current_user_id() AND updated_by = current_user_id() AND (deleted_by IS NULL OR deleted_by = current_user_id())`,
    }),
  ],
).enableRLS();

// user_table_columns: one row per (user, table_key, column_key) — order, pin, hide.
export const userTableColumns = pgTable(
  'user_table_columns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tableKey: text('table_key').notNull(),
    columnKey: text('column_key').notNull(),
    position: integer('position').notNull(),
    pinned: boolean('pinned').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('user_table_columns_company_user_table_column_uq')
      .on(t.companyId, t.userId, t.tableKey, t.columnKey)
      .where(sql`${t.deletedAt} is null`),
    check('user_table_columns_table_key_format', sql`${t.tableKey} ~ '^[a-z0-9][a-z0-9-]{0,63}$'`),
    check(
      'user_table_columns_column_key_format',
      sql`${t.columnKey} ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$'`,
    ),
    check('user_table_columns_position_range', sql`${t.position} between 0 and 200`),
    check('user_table_columns_not_pinned_and_hidden', sql`not (${t.pinned} and ${t.hidden})`),
    pgPolicy('user_table_columns_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
    }),
    // 0190: a write must also stamp the writer (updated_by / deleted_by).
    pgPolicy('user_table_columns_self_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
      withCheck: sql`company_id = current_company_id() AND user_id = current_user_id() AND updated_by = current_user_id() AND (deleted_by IS NULL OR deleted_by = current_user_id())`,
    }),
  ],
).enableRLS();

// notification_reads (0236, ADR-264): the bell's per-item read state. One row
// per user per notification key; no row = read when the event is on or before
// the user's notifications_seen_at. Private to the user (self-only RLS, not live).
export const notificationReads = pgTable(
  'notification_reads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    noteKey: text('note_key').notNull(),
    noteTs: timestamp('note_ts', { withTimezone: true }).notNull(),
    isRead: boolean('is_read').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('notification_reads_company_user_key_uq')
      .on(t.companyId, t.userId, t.noteKey)
      .where(sql`${t.deletedAt} is null`),
    index('notification_reads_company_user_ts_idx').on(t.companyId, t.userId, t.noteTs),
    check('notification_reads_note_key_len', sql`char_length(${t.noteKey}) between 1 and 128`),
    pgPolicy('notification_reads_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
    }),
    pgPolicy('notification_reads_self_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
      withCheck: sql`company_id = current_company_id() AND user_id = current_user_id() AND updated_by = current_user_id() AND (deleted_by IS NULL OR deleted_by = current_user_id())`,
    }),
  ],
).enableRLS();

export type Company = typeof companies.$inferSelect;
export type NewCompany = typeof companies.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Item = typeof items.$inferSelect;
export type NewItem = typeof items.$inferInsert;
export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;
export type Vendor = typeof vendors.$inferSelect;
export type NewVendor = typeof vendors.$inferInsert;
export type Machine = typeof machines.$inferSelect;
export type NewMachine = typeof machines.$inferInsert;
export type Operator = typeof operators.$inferSelect;
export type NewOperator = typeof operators.$inferInsert;
export type RouteCard = typeof routeCards.$inferSelect;
export type NewRouteCard = typeof routeCards.$inferInsert;
export type RouteCardOp = typeof routeCardOps.$inferSelect;
export type NewRouteCardOp = typeof routeCardOps.$inferInsert;
export type RouteCardRevision = typeof routeCardRevisions.$inferSelect;
export type NewRouteCardRevision = typeof routeCardRevisions.$inferInsert;
export type JobCard = typeof jobCards.$inferSelect;
export type NewJobCard = typeof jobCards.$inferInsert;
export type JcOp = typeof jcOps.$inferSelect;
export type NewJcOp = typeof jcOps.$inferInsert;
export type OpLog = typeof opLog.$inferSelect;
export type NewOpLog = typeof opLog.$inferInsert;
export type RunningOp = typeof runningOps.$inferSelect;
export type NewRunningOp = typeof runningOps.$inferInsert;
export type SalesOrder = typeof salesOrders.$inferSelect;
export type NewSalesOrder = typeof salesOrders.$inferInsert;
export type SalesOrderLine = typeof salesOrderLines.$inferSelect;
export type NewSalesOrderLine = typeof salesOrderLines.$inferInsert;
export type JobWorkOrder = typeof jobWorkOrders.$inferSelect;
export type NewJobWorkOrder = typeof jobWorkOrders.$inferInsert;
export type JobWorkOrderLine = typeof jobWorkOrderLines.$inferSelect;
export type NewJobWorkOrderLine = typeof jobWorkOrderLines.$inferInsert;
export type PurchaseRequest = typeof purchaseRequests.$inferSelect;
export type NewPurchaseRequest = typeof purchaseRequests.$inferInsert;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type NewPurchaseOrder = typeof purchaseOrders.$inferInsert;
export type PurchaseOrderLine = typeof purchaseOrderLines.$inferSelect;
export type NewPurchaseOrderLine = typeof purchaseOrderLines.$inferInsert;
export type JcOpPoLine = typeof jcOpPoLines.$inferSelect;
export type NewJcOpPoLine = typeof jcOpPoLines.$inferInsert;
export type GoodsReceiptNote = typeof goodsReceiptNotes.$inferSelect;
export type NewGoodsReceiptNote = typeof goodsReceiptNotes.$inferInsert;
export type GoodsReceiptNoteLine = typeof goodsReceiptNoteLines.$inferSelect;
export type NewGoodsReceiptNoteLine = typeof goodsReceiptNoteLines.$inferInsert;
export type StoreTransaction = typeof storeTransactions.$inferSelect;
export type NewStoreTransaction = typeof storeTransactions.$inferInsert;
export type NcRegister = typeof ncRegister.$inferSelect;
export type NewNcRegister = typeof ncRegister.$inferInsert;
export type DeliveryChallan = typeof deliveryChallans.$inferSelect;
export type NewDeliveryChallan = typeof deliveryChallans.$inferInsert;
export type DeliveryChallanLine = typeof deliveryChallanLines.$inferSelect;
export type NewDeliveryChallanLine = typeof deliveryChallanLines.$inferInsert;
export type SavedReport = typeof savedReports.$inferSelect;
export type NewSavedReport = typeof savedReports.$inferInsert;
export type AlertConfig = typeof alertConfig.$inferSelect;
export type NewAlertConfig = typeof alertConfig.$inferInsert;
export type AlertSubscription = typeof alertSubscriptions.$inferSelect;
export type NewAlertSubscription = typeof alertSubscriptions.$inferInsert;
export type AlertDelivery = typeof alertDeliveries.$inferSelect;
export type NewAlertDelivery = typeof alertDeliveries.$inferInsert;
export type ActivityLog = typeof activityLog.$inferSelect;
export type NewActivityLog = typeof activityLog.$inferInsert;
export type Plan = typeof plans.$inferSelect;
export type NewPlan = typeof plans.$inferInsert;
export type PlanOp = typeof planOps.$inferSelect;
export type NewPlanOp = typeof planOps.$inferInsert;
export type AssemblyUnit = typeof assemblyUnits.$inferSelect;
export type NewAssemblyUnit = typeof assemblyUnits.$inferInsert;
export type AssemblyTracking = typeof assemblyTracking.$inferSelect;
export type NewAssemblyTracking = typeof assemblyTracking.$inferInsert;
export type Invoice = typeof invoices.$inferSelect;
export type NewInvoice = typeof invoices.$inferInsert;
export type InvoiceLine = typeof invoiceLines.$inferSelect;
export type NewInvoiceLine = typeof invoiceLines.$inferInsert;
export type StoreIssue = typeof storeIssues.$inferSelect;
export type NewStoreIssue = typeof storeIssues.$inferInsert;
export type ToolIssue = typeof toolIssues.$inferSelect;
export type NewToolIssue = typeof toolIssues.$inferInsert;
export type ToolIssueReturn = typeof toolIssueReturns.$inferSelect;
export type NewToolIssueReturn = typeof toolIssueReturns.$inferInsert;
export type PartyMaterial = typeof partyMaterials.$inferSelect;
export type NewPartyMaterial = typeof partyMaterials.$inferInsert;
export type PartyGrn = typeof partyGrn.$inferSelect;
export type NewPartyGrn = typeof partyGrn.$inferInsert;
export type PartyGrnLine = typeof partyGrnLines.$inferSelect;
export type NewPartyGrnLine = typeof partyGrnLines.$inferInsert;
export type JwDcOutward = typeof jwDcOutward.$inferSelect;
export type NewJwDcOutward = typeof jwDcOutward.$inferInsert;
export type JwDcOutwardLine = typeof jwDcOutwardLines.$inferSelect;
export type NewJwDcOutwardLine = typeof jwDcOutwardLines.$inferInsert;
export type JwDcInward = typeof jwDcInward.$inferSelect;
export type NewJwDcInward = typeof jwDcInward.$inferInsert;
export type JwDcInwardLine = typeof jwDcInwardLines.$inferSelect;
export type NewJwDcInwardLine = typeof jwDcInwardLines.$inferInsert;
export type DesignTracker = typeof designTracker.$inferSelect;
export type NewDesignTracker = typeof designTracker.$inferInsert;
export type DesignTimeLog = typeof designTimeLog.$inferSelect;
export type NewDesignTimeLog = typeof designTimeLog.$inferInsert;
export type DesignProject = typeof designProjects.$inferSelect;
export type NewDesignProject = typeof designProjects.$inferInsert;
export type DesignTask = typeof designTasks.$inferSelect;
export type NewDesignTask = typeof designTasks.$inferInsert;
export type DesignIssue = typeof designIssues.$inferSelect;
export type NewDesignIssue = typeof designIssues.$inferInsert;
export type DesignWorkLog = typeof designWorkLog.$inferSelect;
export type NewDesignWorkLog = typeof designWorkLog.$inferInsert;
export type DesignDcr = typeof designDcrs.$inferSelect;
export type NewDesignDcr = typeof designDcrs.$inferInsert;
export type DesignDcn = typeof designDcns.$inferSelect;
export type NewDesignDcn = typeof designDcns.$inferInsert;

// ─── CAPA (Corrective & Preventive Action) — migration 0036 ───────────────
// Mirrors legacy renderCAPA L22779 + _capaNew/_capaEdit (5-step process).
export const capaRecords = pgTable(
  'capa_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(), // CAPA-NNNN
    type: text('type').notNull().default('Corrective'), // Corrective | Preventive
    capaDate: date('capa_date').notNull(),
    ncRefs: jsonb('nc_refs')
      .notNull()
      .default(sql`'[]'::jsonb`), // [ncNo, ...]
    jcNo: text('jc_no'),
    soNo: text('so_no'),
    itemCode: text('item_code'),
    operation: text('operation'),
    problem: text('problem').notNull(),
    rootCauseMethod: text('root_cause_method'),
    rootCause: text('root_cause'),
    correctiveAction: text('corrective_action'),
    responsible: text('responsible'),
    targetDate: date('target_date'),
    verification: text('verification'),
    verifiedBy: text('verified_by'),
    verifiedDate: date('verified_date'),
    preventiveAction: text('preventive_action'),
    effectiveness: text('effectiveness'), // Effective | Not Effective | ''
    reviewDate: date('review_date'),
    status: text('status').notNull().default('Open'), // Open | In Progress | Verified | Closed
    department: text('department'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('capa_records_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('capa_records_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('capa_records_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('capa_records_qc_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type CapaRecord = typeof capaRecords.$inferSelect;
export type NewCapaRecord = typeof capaRecords.$inferInsert;

// ─── Report / Document Master — migration 0038 ────────────────────────────
// Mirrors legacy renderReportMaster L23677. Report/document types that appear
// as QC document-requirement options in SO/JW Planning.
export const reportTypes = pgTable(
  'report_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    description: text('description'),
    defaultMandatory: boolean('default_mandatory').notNull().default(false),
    // 0235 — owner rule 2026-10-31: a Mandatory report with this flag is
    // compulsory only on the job card's last op (highest live op_seq).
    lastStageOnly: boolean('last_stage_only').notNull().default(false),
    status: text('status').notNull().default('Active'), // Active | Inactive
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('report_types_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('report_types_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('report_types_qc_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type ReportType = typeof reportTypes.$inferSelect;
export type NewReportType = typeof reportTypes.$inferInsert;

// ─── QC Documents — migration 0039 ────────────────────────────────────────
// File repository (MIR/MCR/inspection/TPI reports) per JC/SO. Files live in
// the `qc-docs` Supabase Storage bucket; this table registers the metadata.
// Mirrors legacy renderQCDocuments L23039.
export const qcDocuments = pgTable(
  'qc_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    jcCodeText: text('jc_code_text'),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id, { onDelete: 'set null' }),
    soCodeText: text('so_code_text'),
    category: text('category').notNull().default('qc-docs'),
    docType: text('doc_type').notNull(),
    fileName: text('file_name').notNull(),
    storagePath: text('storage_path').notNull(),
    uploadedByText: text('uploaded_by_text'),
    // QC-completion matrix link (migration 0043): which JC QC op this doc
    // certifies + the piece serial-range it covers. Drives the SO-pivoted
    // matrix in renderQCDocuments (per-op column cells + serial tracking).
    jcOpId: uuid('jc_op_id').references((): AnyPgColumn => jcOps.id),
    qcOpName: text('qc_op_name'),
    srFrom: integer('sr_from'),
    srTo: integer('sr_to'),
    // ADR-252 (migration 0216) — the order line (POL folder), the QC entry and
    // the report folder this file is. At most one of the two line links.
    soLineId: uuid('so_line_id').references((): AnyPgColumn => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    jwLineId: uuid('jw_line_id').references((): AnyPgColumn => jobWorkOrderLines.id, {
      onDelete: 'set null',
    }),
    opLogId: uuid('op_log_id').references((): AnyPgColumn => opLog.id, { onDelete: 'set null' }),
    reportTypeId: uuid('report_type_id').references((): AnyPgColumn => reportTypes.id, {
      onDelete: 'set null',
    }),
    // ADR-371 (migration 0289) — which report of the QC entry this file is a version
    // of: NULL = the main report, an added report = its own first file's id. No FK:
    // the first file can be deleted while later versions live. Rule and readers:
    // lib/qc-entry-reports.ts.
    reportSlotId: uuid('report_slot_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('qc_documents_company_jc_idx')
      .on(t.companyId, t.jobCardId)
      .where(sql`${t.deletedAt} is null`),
    index('qc_documents_company_cat_idx')
      .on(t.companyId, t.category)
      .where(sql`${t.deletedAt} is null`),
    // 0043 — was in the database but missing here.
    index('qc_documents_jc_op_idx')
      .on(t.jcOpId)
      .where(sql`${t.deletedAt} is null`),
    // ADR-252 (0216).
    index('qc_documents_company_so_line_idx')
      .on(t.companyId, t.soLineId)
      .where(sql`${t.deletedAt} is null`),
    index('qc_documents_company_jw_line_idx')
      .on(t.companyId, t.jwLineId)
      .where(sql`${t.deletedAt} is null`),
    index('qc_documents_op_log_idx')
      .on(t.opLogId)
      .where(sql`${t.deletedAt} is null`),
    // ADR-371 (0289) — the same stored file is never twice on one QC entry.
    uniqueIndex('qc_documents_op_log_path_uq')
      .on(t.opLogId, t.storagePath)
      .where(sql`${t.deletedAt} is null and ${t.opLogId} is not null`),
    index('qc_documents_company_so_idx')
      .on(t.companyId, t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    check('qc_documents_one_line', sql`num_nonnulls(${t.soLineId}, ${t.jwLineId}) <= 1`),
    pgPolicy('qc_documents_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // 0039, kept by ADR-252 (0216): guards DIRECT browser -> PostgREST writes
    // only. The API connects as postgres (BYPASSRLS) and decides by the Access
    // Control ticks (qcdocs_upload entry; delete = Super Admin, ADR-232).
    pgPolicy('qc_documents_qc_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type QcDocument = typeof qcDocuments.$inferSelect;
export type NewQcDocument = typeof qcDocuments.$inferInsert;

// ─── File Registry — migration 0055 (SO Documents, ADR-047) ───────────────
// Unified general-purpose file metadata store. Legacy kept ONE db.fileRegistry
// aggregating every uploaded file system-wide, keyed (among others) by soNo +
// soLineNo; renderSODocs reads it. Our architecture stores files per-module, so
// this is the canonical registry going forward — the SO Documents screen is its
// first producer/consumer. Files themselves live in the `qc-docs` Storage
// bucket (client uploads direct, then registers metadata here). QC docs keep
// their own qc_documents table (QC matrix columns) and are surfaced read-only on
// the SO Documents page via UNION — not duplicated here. Other producers
// (item drawings, dispatch, PO) can register here incrementally.
export const fileRegistry = pgTable(
  'file_registry',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id, { onDelete: 'set null' }),
    soCodeText: text('so_code_text'),
    soLineId: uuid('so_line_id').references((): AnyPgColumn => salesOrderLines.id, {
      onDelete: 'set null',
    }),
    soLineNo: integer('so_line_no'),
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id, {
      onDelete: 'set null',
    }),
    jcCodeText: text('jc_code_text'),
    // JWSO producer dimension (migration 0058). JWSOs live in job_work_orders,
    // not sales_orders — the JWSO PO-doc upload registers here keyed by these.
    jobWorkOrderId: uuid('job_work_order_id').references(() => jobWorkOrders.id, {
      onDelete: 'set null',
    }),
    jwCodeText: text('jw_code_text'),
    jwLineId: uuid('jw_line_id').references(() => jobWorkOrderLines.id, {
      onDelete: 'set null',
    }),
    jwLineNo: integer('jw_line_no'),
    // Task attachment owner (migration 0139, ADR-176). category = 'task'.
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    // Free-text category (drawing/qc-docs/inspection/tpi/incoming-qc/po-docs/
    // design/dispatch/other) — same vocabulary as legacy fileRegistry.category.
    category: text('category').notNull().default('other'),
    docType: text('doc_type'),
    fileName: text('file_name').notNull(),
    storagePath: text('storage_path').notNull(),
    fileSize: integer('file_size'),
    fileType: text('file_type'),
    // active | archived (legacy fileRegistry.status). Archive flow is backlog.
    status: text('status').notNull().default('active'),
    uploadedByText: text('uploaded_by_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('file_registry_company_so_idx')
      .on(t.companyId, t.salesOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('file_registry_company_jw_idx')
      .on(t.companyId, t.jobWorkOrderId)
      .where(sql`${t.deletedAt} is null`),
    index('file_registry_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('file_registry_company_task_idx')
      .on(t.companyId, t.taskId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('file_registry_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // Documents are broadly editable — any company member except read-only
    // viewers (legacy canEdit('sodocs')). Service still records the uploader.
    pgPolicy('file_registry_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() <> 'viewer' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() <> 'viewer' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type FileRegistryRow = typeof fileRegistry.$inferSelect;
export type NewFileRegistryRow = typeof fileRegistry.$inferInsert;

// ─── QC Assignments — migration 0040 ──────────────────────────────────────
// Pick-Up / Assign for the QC Command Center queue (legacy db.qcAssignments,
// _qccPickUp / _qccAssign L18719-18755). One ACTIVE assignment per jc_op
// (unique partial index). Pick-Up assigns to self (any QC writer); assigning
// to *another* inspector is admin-only — enforced in the service, not RLS.
// inspector_name is a display snapshot alongside the FK so the queue renders
// without a join and survives a later user rename.
export const qcAssignments = pgTable(
  'qc_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    jcOpId: uuid('jc_op_id')
      .notNull()
      .references(() => jcOps.id, { onDelete: 'cascade' }),
    inspectorUserId: uuid('inspector_user_id').references(() => users.id),
    inspectorName: text('inspector_name').notNull(),
    note: text('note'),
    assignedByText: text('assigned_by_text'),
    /** ADR-298 (0253): the Task Board task this assignment raised. */
    taskId: uuid('task_id').references((): AnyPgColumn => tasks.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('qc_assignments_company_op_uq')
      .on(t.companyId, t.jcOpId)
      .where(sql`${t.deletedAt} is null`),
    index('qc_assignments_task_idx')
      .on(t.taskId)
      .where(sql`${t.taskId} is not null`),
    index('qc_assignments_company_inspector_idx')
      .on(t.companyId, t.inspectorUserId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('qc_assignments_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('qc_assignments_qc_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager', 'qc') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type QcAssignment = typeof qcAssignments.$inferSelect;
export type NewQcAssignment = typeof qcAssignments.$inferInsert;

// ── Print Templates (0042) ──────────────────────────────────────────
// Admin-customisable editable text blocks for PO / OSP DC / JW DC prints.
// One active row per (company, template_key); absent ⇒ factory default
// (PRINT_TEMPLATE_DEFAULTS in @innovic/shared). Admin-only writes.
// Mirror of legacy db.printTemplates (renderPrintTemplates L14660).
export const printTemplates = pgTable(
  'print_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    templateKey: text('template_key').notNull(),
    content: text('content').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('print_templates_company_key_uq')
      .on(t.companyId, t.templateKey)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('print_templates_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('print_templates_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type PrintTemplateRow = typeof printTemplates.$inferSelect;
export type NewPrintTemplateRow = typeof printTemplates.$inferInsert;

// Append-only revision history; service trims to last 5 per key.
export const printTemplateRevisions = pgTable(
  'print_template_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    templateKey: text('template_key').notNull(),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    index('print_template_revisions_company_key_created_idx').on(
      t.companyId,
      t.templateKey,
      t.createdAt,
    ),
    pgPolicy('print_template_revisions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('print_template_revisions_admin_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type PrintTemplateRevisionRow = typeof printTemplateRevisions.$inferSelect;
export type NewPrintTemplateRevisionRow = typeof printTemplateRevisions.$inferInsert;

// ── Access Control matrix (0045) ────────────────────────────────────
// Per-user fine-grained permissions on top of the role enum. One row per
// user with `full_access` flag, `departments` map (sidebar gates), and
// `forms` map of { form_key: { view, entry, edit } }. Mirror of legacy
// db.userAccess (renderAccessControl L13861). Admin-only writes; self +
// admin read. ADR-035: matrix is UI-only enforcement in this slice.
export const userAccess = pgTable(
  'user_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    // L6 Super Admin — everything, everywhere, bypasses the maps below.
    fullAccess: boolean('full_access').notNull().default(false),
    // L7 Auditor (0100) — read EVERY department, write nothing. Distinct
    // from full_access, which also grants write.
    auditor: boolean('auditor').notNull().default(false),
    // "Can download drawing files" (migration 0121). A whole-account switch,
    // not a per-page tick: a drawing shows up on Items, Sales Orders, JWSOs,
    // Job Cards and QC Documents, so a per-page permission would have to be set
    // five times and forgotten once.
    //
    // Anyone who can open the ERP may LOOK at a drawing; only the people with
    // this may take a copy away. FALSE for everybody on day one. `admin`
    // bypasses it and `full_access` implies it; `auditor` deliberately does
    // NOT — reading everything and being handed the company's drawings are two
    // different decisions.
    drawingDownload: boolean('drawing_download').notNull().default(false),
    // ADR-289 (0247) — "Can print drawings": a print is a copy on paper, so it
    // is its own right beside drawing_download (same bypass rules).
    drawingPrint: boolean('drawing_print').notNull().default(false),
    // ADR-290 (0248) — "Can release drawings": approved → released in the
    // Drawing Register, and approve a correction on a released Rev.
    drawingRelease: boolean('drawing_release').notNull().default(false),
    // 0266 — "Undo chain" Special Right: may undo everything holding an SO /
    // JWSO line from one list. Only an L6 Super Admin may change it
    // (saveUserAccess). Full Access implies it; no admin-role bypass.
    undoChain: boolean('undo_chain').notNull().default(false),
    // ADR-345 (0279) — whose entries this person sees on the Activity Log page:
    // everyone's, or the chosen users' (own always included). Read through
    // activityLogUserIds in shared.
    activityLogAll: boolean('activity_log_all').notNull().default(false),
    activityLogUsers: uuid('activity_log_users')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    // Which department this person belongs to (0101). Picking it seeds that
    // department's tier; changing it clears the old one and seeds the new.
    // Stored rather than derived because "main" and "extra" departments look
    // identical in the map, and reopening the box has to tell them apart.
    mainDept: text('main_dept'),
    // dept key → tier key (L1…L5) since 0100. Pre-0100 rows hold `true`,
    // which the shared normaliser reads as L1.
    departments: jsonb('departments').notNull().default({}),
    // form key → { view, entry, edit, approve }. Additive extras on top of
    // the department tier — see packages/shared/src/schemas/access-control.ts.
    forms: jsonb('forms').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('user_access_user_uq')
      .on(t.userId)
      .where(sql`${t.deletedAt} is null`),
    index('user_access_company_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('user_access_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`user_id = current_user_id()`,
    }),
    pgPolicy('user_access_admin_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
    pgPolicy('user_access_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type UserAccessRow = typeof userAccess.$inferSelect;
export type NewUserAccessRow = typeof userAccess.$inferInsert;

// ── Approval Configuration (0046) ───────────────────────────────────
// One row per company. PO/PR/Invoice approval toggles + manager amount
// limit + explicit approvers list. Mirror of legacy db.approvalConfig
// (renderApprovalConfig L21608). Admin-only writes; everyone in the
// company reads (PO list needs to know which users can approve).
export const approvalConfig = pgTable(
  'approval_config',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    poApproval: boolean('po_approval').notNull().default(true),
    poManagerLimit: numeric('po_manager_limit', { precision: 14, scale: 2 })
      .notNull()
      .default('100000'),
    prApproval: boolean('pr_approval').notNull().default(true),
    invoiceApproval: boolean('invoice_approval').notNull().default(false),
    // 0098 / ADR-130. On: an operator's date/time correction waits for a
    // manager. Off: it applies on save, exactly as ADR-127 shipped it.
    // Unlike prApproval / invoiceApproval, this flag is actually read — see
    // op-entry/service.ts updateOpLogTiming.
    opEntryEditApproval: boolean('op_entry_edit_approval').notNull().default(true),
    // 0191 / ADR-202. On: an edit to a LIVE Purchase Order is staged and goes
    // for per-change approval (Phase 1). Off (default): edits apply on save.
    docEditApproval: boolean('doc_edit_approval').notNull().default(false),
    // 0250 / ADR-291. On: a MAKE item needs a Drawing Rev on every Production
    // Order / Job Card (lib/drawing-rev-strict.ts).
    drawingRevStrict: boolean('drawing_rev_strict').notNull().default(false),
    poApprovers: jsonb('po_approvers').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('approval_config_company_uq')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('approval_config_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('approval_config_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const stockReservationEvents = pgTable(
  'stock_reservation_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    reservationId: uuid('reservation_id')
      .notNull()
      .references((): AnyPgColumn => soStockReservations.id, { onDelete: 'cascade' }),
    /** reserve | consume | release | cancel | amend_release */
    eventType: text('event_type').notNull(),
    qty: integer('qty').notNull(),
    remainingBefore: integer('remaining_before').notNull(),
    remainingAfter: integer('remaining_after').notNull(),
    reason: text('reason'),
    sourceRef: text('source_ref'),
    customerDispatchId: uuid('customer_dispatch_id').references(
      (): AnyPgColumn => customerDispatches.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    index('stock_reservation_events_res_idx').on(t.reservationId, t.createdAt),
    check('stock_reservation_events_qty_positive', sql`${t.qty} > 0`),
    check(
      'stock_reservation_events_type_valid',
      sql`${t.eventType} IN ('reserve', 'consume', 'release', 'cancel', 'amend_release')`,
    ),
    pgPolicy('stock_reservation_events_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('stock_reservation_events_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type StockReservationEventRow = typeof stockReservationEvents.$inferSelect;

export type ApprovalConfigRow = typeof approvalConfig.$inferSelect;
export type NewApprovalConfigRow = typeof approvalConfig.$inferInsert;

// ── OSP Process Configuration (0047) ────────────────────────────────
// Outside-process name → preferred vendor + auto-PO + lead-time.
// When an op_seq name matches one of these (case-insensitive substring
// per legacy _isOspOperation), the system auto-creates a JW PR (and
// optionally a draft PO if vendor + autoPO). Manager/admin writes.
export const ospProcesses = pgTable(
  'osp_processes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    processName: text('process_name').notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    autoPo: boolean('auto_po').notNull().default(false),
    leadDays: integer('lead_days').notNull().default(5),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('osp_processes_company_name_uq')
      .on(t.companyId, sql`lower(${t.processName})`)
      .where(sql`${t.deletedAt} is null`),
    index('osp_processes_company_idx')
      .on(t.companyId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('osp_processes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('osp_processes_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type OspProcessRow = typeof ospProcesses.$inferSelect;
export type NewOspProcessRow = typeof ospProcesses.$inferInsert;

// ── Service POs (0049) ──────────────────────────────────────────────
// Non-inventory purchase orders (labour / maintenance / calibration /
// consultancy). Mirror of legacy db.servicePOs (renderServicePO L27504).
// Manager/admin writes; admin approves.
export const servicePoStatusEnum = pgEnum('service_po_status', [
  'draft',
  'pending',
  'approved',
  'completed',
  'cancelled',
]);
export const servicePoCostCenterEnum = pgEnum('service_po_cost_center', ['so', 'general']);
export const servicePoTaxTypeEnum = pgEnum('service_po_tax_type', ['sgst_cgst', 'igst']);

export const servicePos = pgTable(
  'service_pos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    spoNo: text('spo_no').notNull(),
    spoDate: date('spo_date').notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    vendorCodeText: text('vendor_code_text'),
    expenseHead: text('expense_head').notNull().default('Other'),
    costCenter: servicePoCostCenterEnum('cost_center').notNull().default('so'),
    soRefId: uuid('so_ref_id').references((): AnyPgColumn => salesOrders.id),
    soNoText: text('so_no_text'),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxType: servicePoTaxTypeEnum('tax_type').notNull().default('sgst_cgst'),
    gstPct: numeric('gst_pct', { precision: 5, scale: 2 }).notNull().default('18'),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
    paymentTerms: text('payment_terms').notNull().default('Immediate'),
    remarks: text('remarks'),
    status: servicePoStatusEnum('status').notNull().default('draft'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('service_pos_company_no_uq')
      .on(t.companyId, t.spoNo)
      .where(sql`${t.deletedAt} is null`),
    index('service_pos_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('service_pos_company_date_idx')
      .on(t.companyId, t.spoDate)
      .where(sql`${t.deletedAt} is null`),
    index('service_pos_vendor_idx')
      .on(t.vendorId)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('service_pos_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('service_pos_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type ServicePoRow = typeof servicePos.$inferSelect;
export type NewServicePoRow = typeof servicePos.$inferInsert;

export const servicePoLines = pgTable(
  'service_po_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    servicePoId: uuid('service_po_id')
      .notNull()
      .references(() => servicePos.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    // Item Master link (0094). `item_name` is the renamed `description` column —
    // pre-0094 rows keep their free text with a null item_id / item_code_text.
    itemId: uuid('item_id').references(() => items.id),
    itemCodeText: text('item_code_text'),
    itemName: text('item_name').notNull(),
    qty: numeric('qty', { precision: 12, scale: 2 }).notNull().default('1'),
    rate: numeric('rate', { precision: 14, scale: 2 }).notNull().default('0'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('service_po_lines_po_lineno_uq').on(t.servicePoId, t.lineNo),
    index('service_po_lines_item_idx').on(t.itemId),
    pgPolicy('service_po_lines_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('service_po_lines_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export type ServicePoLineRow = typeof servicePoLines.$inferSelect;
export type NewServicePoLineRow = typeof servicePoLines.$inferInsert;

// ─── Production Orders (migration 0133) ─────────────────────────────────────
// Plan + Route Card + Target Date → Job Card. One per plan. Stock for the JC is
// credited ONCE, at close, with the JC's actually finished qty. Progress is
// never stored here — it is read off v_jc_status for job_card_id.
export const productionOrders = pgTable(
  'production_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    // 'open' | 'partially_closed' | 'closed' | 'short_closed' (ADR-182)
    status: text('status').notNull().default('open'),

    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    planCodeText: text('plan_code_text').notNull(),
    soCodeText: text('so_code_text'),
    lineNo: integer('line_no'),

    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    itemCodeText: text('item_code_text').notNull(),
    itemNameText: text('item_name_text'),

    routeCardId: uuid('route_card_id')
      .notNull()
      .references(() => routeCards.id),
    routeCardCodeText: text('route_card_code_text').notNull(),
    routeCardRevision: integer('route_card_revision').notNull().default(0),

    jobCardId: uuid('job_card_id')
      .notNull()
      .references(() => jobCards.id),
    jcCodeText: text('jc_code_text').notNull(),

    orderQty: integer('order_qty').notNull(),
    targetDate: date('target_date').notNull(),

    // ADR-182 (migration 0143). The shop floor confirms the material is on hand
    // BEFORE the order is raised; Create refuses a false value. Rows raised
    // before the tick existed were backfilled true.
    rawMaterialAvailable: boolean('raw_material_available').notNull().default(true),
    // ADR-182. The size actually available / cut, free text. The plan's
    // master-picked Raw Material Size stays the intent; this is what the store
    // really had. Copied onto the Job Card this order builds.
    actualSize: text('actual_size'),

    // ADR-182 short close — the order was stopped at some stage. All three are
    // mandatory once status = 'short_closed' (DB CHECK, 0117's PR shape).
    shortClosedAt: timestamp('short_closed_at', { withTimezone: true }),
    shortClosedBy: uuid('short_closed_by').references(() => users.id),
    shortCloseReason: text('short_close_reason'),

    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id),
    // Running total credited to stock so far (sum of the close ledger, ADR-179).
    creditedQty: integer('credited_qty'),
    // Pieces recorded as lost on a short close (order_qty − credited on finish).
    lostQty: integer('lost_qty'),
    remarks: text('remarks'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
    // ADR-235 (0221) — the cancel's reason / stamp (deleted_at is stamped too).
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    // Drawing Rev register (0232): the Item + Drawing Rev (ABC/1); null = old row / Buy item.
    itemRevisionId: uuid('item_revision_id').references((): AnyPgColumn => itemRevisions.id),
  },
  (t) => [
    index('production_orders_item_revision_idx').on(t.itemRevisionId),
    uniqueIndex('production_orders_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    // ADR-182 (0143): a plan may be covered by SEVERAL orders now, so the old
    // partial UNIQUE index on plan_id is gone. The server caps
    // SUM(order_qty) of a plan's live, non-short-closed orders at
    // plans.plan_qty inside the plan's row lock; this plain index is that
    // read path.
    index('production_orders_plan_idx')
      .on(t.planId)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('production_orders_job_card_uniq')
      .on(t.jobCardId)
      .where(sql`${t.deletedAt} is null`),
    index('production_orders_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    check(
      'production_orders_status_check',
      sql`${t.status} in ('open', 'partially_closed', 'closed', 'short_closed')`,
    ),
    // A short-closed order must say who stopped it, when, and why (0117 shape).
    check(
      'production_orders_short_close_check',
      sql`${t.status} <> 'short_closed'
        or (${t.shortClosedAt} is not null and ${t.shortClosedBy} is not null
            and ${t.shortCloseReason} is not null and btrim(${t.shortCloseReason}) <> '')`,
    ),
    check('production_orders_lost_qty_check', sql`${t.lostQty} is null or ${t.lostQty} >= 0`),
    pgPolicy('production_orders_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('production_orders_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// Append-only close ledger for partial Production Order close (ADR-179,
// migration 0140). One row per partial close; a reversal is another row
// (isReversal) pointing at the close it undoes. production_orders.credited_qty
// is the running sum of the signed qty here.
export const productionOrderCloses = pgTable(
  'production_order_closes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    productionOrderId: uuid('production_order_id')
      .notNull()
      .references(() => productionOrders.id),
    // Pieces credited by this row (a reversal's qty is the amount undone).
    qty: integer('qty').notNull(),
    isReversal: boolean('is_reversal').notNull().default(false),
    reversesCloseId: uuid('reverses_close_id').references(
      (): AnyPgColumn => productionOrderCloses.id,
    ),
    // Set only on the close-short row that finishes the PO under target.
    lostQty: integer('lost_qty'),
    // The store_transactions row this close wrote (null on a 0-credit short close).
    storeTxnId: uuid('store_txn_id').references(() => storeTransactions.id),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('production_order_closes_po_idx')
      .on(t.productionOrderId)
      .where(sql`${t.deletedAt} is null`),
    check('production_order_closes_qty_check', sql`${t.qty} > 0`),
    check('production_order_closes_lost_qty_check', sql`${t.lostQty} is null or ${t.lostQty} >= 0`),
    pgPolicy('production_order_closes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('production_order_closes_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ─── Idempotency keys (migration 0135) ──────────────────────────────────────
// Server-only bookkeeping for the idempotency plugin (ADR-172). The web app
// sends a one-off `Idempotency-Key` on every write; the plugin records
// (user, key) here BEFORE the handler runs and the response AFTER, so a
// resent request is answered with the stored result instead of running the
// handler twice. Rows live for one day (the plugin purges them), are keyed by
// the authenticated user and are never company-scoped — RLS is enabled with
// NO policies on purpose: only the API's own connection (which bypasses RLS)
// may read or write this table.
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    statusCode: integer('status_code'),
    responseBody: jsonb('response_body'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('idempotency_keys_user_key_uniq').on(t.userId, t.key),
    index('idempotency_keys_created_idx').on(t.createdAt),
  ],
).enableRLS();

export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect;
export type NewIdempotencyKeyRow = typeof idempotencyKeys.$inferInsert;

// ─── Item + Drawing Rev register (0232 / 0233) ────────────────────────────
// "ABC/1" = Item ABC at customer Drawing Rev 1 = ONE record holding one
// drawing. Contract: packages/shared/src/schemas/item-revision.ts — the DB
// column `rev` is the contract's `drawingRev`. Created by whichever document
// names it first (SO line, JWSO line, Route Card, BOM child line); 0232
// backfilled 'legacy' rows from live SO / JWSO lines of MAKE items.
export const itemRevisions = pgTable(
  'item_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    /** Upper-case Drawing Rev, REVISION_PATTERN (CHECK). */
    rev: text('rev').notNull(),
    drawingFilePath: text('drawing_file_path'),
    drawingNo: text('drawing_no'),
    /** ITEM_REVISION_SOURCES (CHECK). */
    sourceType: text('source_type').notNull(),
    sourceRef: text('source_ref'),
    /** ADR-323 (0263) — REV_RELEASE_STATUSES unverified / verified / obsolete
     *  (CHECK still accepts the ADR-290 words until 0264; read through
     *  normalizeRevStatus). Writers: lib/item-revision.ts (new rows
     *  'unverified'), lib/item-revision-drawing.ts (replaced file → unverified),
     *  item-revisions/release.ts (verify / unverify / obsolete). */
    releaseStatus: text('release_status').notNull().default('unverified'),
    changeNote: text('change_note'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references((): AnyPgColumn => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references((): AnyPgColumn => users.id),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedBy: uuid('released_by').references((): AnyPgColumn => users.id),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectedBy: uuid('rejected_by').references((): AnyPgColumn => users.id),
    rejectReason: text('reject_reason'),
    obsoletedAt: timestamp('obsoleted_at', { withTimezone: true }),
    obsoletedBy: uuid('obsoleted_by').references((): AnyPgColumn => users.id),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    /** SHA-256 of the drawing file, stored at Verify (ADR-323). */
    fileHash: text('file_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    // set_updated_at trigger (0232) — §20.4 guard for Replace drawing.
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check('item_revisions_rev_check', sql`${t.rev} ~ '^[A-Z0-9][A-Z0-9./-]{0,31}$'`),
    check(
      'item_revisions_source_type_check',
      sql`${t.sourceType} IN ('so_line', 'jw_line', 'route_card', 'bom_line', 'ml_bom_line', 'legacy', 'register')`,
    ),
    // One live ABC/1 per company — a second first-namer gets 23505.
    uniqueIndex('item_revisions_company_item_rev_uniq')
      .on(t.companyId, t.itemId, t.rev)
      .where(sql`${t.deletedAt} is null`),
    index('item_revisions_item_idx').on(t.itemId),
    check(
      'item_revisions_release_status_check',
      sql`${t.releaseStatus} IN ('unverified', 'verified', 'obsolete', 'draft', 'under_review', 'approved', 'released', 'superseded', 'rejected')`,
    ),
    index('item_revisions_company_status_idx')
      .on(t.companyId, t.releaseStatus)
      .where(sql`${t.deletedAt} is null`),
    pgPolicy('item_revisions_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('item_revisions_manager_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

/** Append-only drawing history of one Item + Rev (born / adopted / copied /
 *  replaced / cleared). `reason` is compulsory for `replaced` (service rule). */
export const itemRevisionDrawings = pgTable(
  'item_revision_drawings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemRevisionId: uuid('item_revision_id')
      .notNull()
      .references(() => itemRevisions.id),
    /** ITEM_REVISION_DRAWING_ACTIONS (CHECK). */
    action: text('action').notNull(),
    drawingFilePath: text('drawing_file_path'),
    drawingNo: text('drawing_no'),
    reason: text('reason'),
    sourceType: text('source_type'),
    sourceRef: text('source_ref'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'item_revision_drawings_action_check',
      sql`${t.action} IN ('born', 'adopted', 'copied', 'replaced', 'cleared')`,
    ),
    check(
      'item_revision_drawings_source_type_check',
      sql`${t.sourceType} IS NULL OR ${t.sourceType} IN ('so_line', 'jw_line', 'route_card', 'bom_line', 'ml_bom_line', 'legacy', 'register')`,
    ),
    index('item_revision_drawings_rev_created_idx').on(t.itemRevisionId, t.createdAt),
    pgPolicy('item_revision_drawings_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // ADR-290 (0248) — append-only: INSERT only (trigger refuses UPDATE / DELETE).
    pgPolicy('item_revision_drawings_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

/** D1 — one Rev change on an SO / JWSO line: which open docs moved, which
 *  closed Job Cards kept the old Rev (document codes). */
export const itemRevisionChanges = pgTable(
  'item_revision_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    soLineId: uuid('so_line_id').references(() => salesOrderLines.id),
    jwLineId: uuid('jw_line_id').references(() => jobWorkOrderLines.id),
    fromItemRevisionId: uuid('from_item_revision_id').references(() => itemRevisions.id),
    toItemRevisionId: uuid('to_item_revision_id')
      .notNull()
      .references(() => itemRevisions.id),
    movedDocs: text('moved_docs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    keptDocs: text('kept_docs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    index('item_revision_changes_so_line_idx').on(t.soLineId),
    index('item_revision_changes_jw_line_idx').on(t.jwLineId),
    pgPolicy('item_revision_changes_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // ADR-290 (0248) — append-only: INSERT only (trigger refuses UPDATE / DELETE).
    pgPolicy('item_revision_changes_manager_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`current_user_role() IN ('admin', 'manager') AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

/** ADR-290 (0248) — a drawing file change asked for on a released / superseded
 *  Rev; the file changes only when someone with the release switch approves.
 *  One pending per Rev (partial unique index). */
export const drawingCorrections = pgTable(
  'drawing_corrections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemRevisionId: uuid('item_revision_id')
      .notNull()
      .references(() => itemRevisions.id),
    drawingFilePath: text('drawing_file_path').notNull(),
    drawingNo: text('drawing_no'),
    reason: text('reason').notNull(),
    /** DRAWING_CORRECTION_STATUSES (CHECK). */
    status: text('status').notNull().default('pending'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references((): AnyPgColumn => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    check(
      'drawing_corrections_status_check',
      sql`${t.status} IN ('pending', 'approved', 'rejected')`,
    ),
    uniqueIndex('drawing_corrections_one_pending_uniq')
      .on(t.itemRevisionId)
      .where(sql`${t.status} = 'pending' AND ${t.deletedAt} is null`),
    index('drawing_corrections_rev_idx').on(t.itemRevisionId, t.requestedAt),
    pgPolicy('drawing_corrections_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

/** Phase C (0233) — the blank Rev bucket key (old stock / Buy items / RM). */
export const REV_KEY_BLANK = '00000000-0000-0000-0000-000000000000';

/** Phase C (0233) — on hand per (company, item, Rev bucket), maintained ONLY by
 *  the apply_store_txn_to_balance trigger beside item_stock_balances (whose
 *  item totals are unchanged). rev_key = item_revision_id or REV_KEY_BLANK.
 *  Per item, SUM(on_hand_qty) = item_stock_balances.on_hand_qty. No >= 0
 *  CHECK on purpose (see 0233 header). */
export const itemRevStockBalances = pgTable(
  'item_rev_stock_balances',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    itemRevisionId: uuid('item_revision_id').references(() => itemRevisions.id),
    revKey: uuid('rev_key')
      .notNull()
      .generatedAlwaysAs(
        sql`COALESCE(item_revision_id, '00000000-0000-0000-0000-000000000000'::uuid)`,
      ),
    onHandQty: stockQty('on_hand_qty').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.itemId, t.revKey] }),
    index('item_rev_stock_balances_company_idx').on(t.companyId),
    index('item_rev_stock_balances_item_revision_idx').on(t.itemRevisionId),
    pgPolicy('item_rev_stock_balances_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    // No write policy — the SECURITY DEFINER trigger is the only writer.
  ],
).enableRLS();

// ── ADR-291 (0250) — Engineering Change (ECR) ──────────────────────────
// Contract: packages/shared/src/schemas/engineering-change.ts. Status /
// classification / customer approval CHECKs mirror ECR_STATUSES etc.
const ecrAuditCols = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => users.id),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
});

export const engineeringChanges = pgTable(
  'engineering_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    status: text('status').notNull().default('draft'),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    fromItemRevisionId: uuid('from_item_revision_id')
      .notNull()
      .references(() => itemRevisions.id),
    toItemRevisionId: uuid('to_item_revision_id').references(() => itemRevisions.id),
    replacementItemId: uuid('replacement_item_id').references(() => items.id),
    classification: text('classification').notNull(),
    description: text('description').notNull(),
    customerApproval: text('customer_approval').notNull().default('not_required'),
    customerApprovalRef: text('customer_approval_ref'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references((): AnyPgColumn => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectedBy: uuid('rejected_by').references((): AnyPgColumn => users.id),
    rejectReason: text('reject_reason'),
    implementedAt: timestamp('implemented_at', { withTimezone: true }),
    implementedBy: uuid('implemented_by').references((): AnyPgColumn => users.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references((): AnyPgColumn => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references((): AnyPgColumn => users.id),
    ...ecrAuditCols(),
  },
  (t) => [
    check(
      'engineering_changes_status_check',
      sql`${t.status} IN ('draft', 'submitted', 'approved', 'rejected', 'implemented', 'closed', 'cancelled')`,
    ),
    check(
      'engineering_changes_classification_check',
      sql`${t.classification} IN ('documentation_only', 'interchangeable', 'non_interchangeable')`,
    ),
    check(
      'engineering_changes_customer_approval_check',
      sql`${t.customerApproval} IN ('not_required', 'pending', 'received')`,
    ),
    uniqueIndex('engineering_changes_company_code_uniq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    index('engineering_changes_company_status_idx')
      .on(t.companyId, t.status)
      .where(sql`${t.deletedAt} is null`),
    index('engineering_changes_item_idx').on(t.itemId),
    index('engineering_changes_from_rev_idx').on(t.fromItemRevisionId),
    index('engineering_changes_to_rev_idx').on(t.toItemRevisionId),
    index('engineering_changes_replacement_item_idx').on(t.replacementItemId),
    pgPolicy('engineering_changes_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const engineeringChangeImpacts = pgTable(
  'engineering_change_impacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    ecrId: uuid('ecr_id')
      .notNull()
      .references(() => engineeringChanges.id, { onDelete: 'cascade' }),
    /** 'so_line' | 'jw_line' | 'job_card' | 'stock' (CHECK). */
    docType: text('doc_type').notNull(),
    soLineId: uuid('so_line_id').references(() => salesOrderLines.id),
    jwLineId: uuid('jw_line_id').references(() => jobWorkOrderLines.id),
    jobCardId: uuid('job_card_id').references(() => jobCards.id),
    itemRevisionId: uuid('item_revision_id').references(() => itemRevisions.id),
    label: text('label').notNull(),
    qtyDone: stockQty('qty_done').notNull().default(0),
    qtyWip: stockQty('qty_wip').notNull().default(0),
    qtyNotStarted: stockQty('qty_not_started').notNull().default(0),
    qtyStock: stockQty('qty_stock').notNull().default(0),
    /** ECR_DISPOSITIONS (CHECK) or null. */
    disposition: text('disposition'),
    moveQty: stockQty('move_qty').notNull().default(0),
    note: text('note'),
    newProductionOrderId: uuid('new_production_order_id').references(
      (): AnyPgColumn => productionOrders.id,
    ),
    newJobCardId: uuid('new_job_card_id').references(() => jobCards.id),
    ...ecrAuditCols(),
  },
  (t) => [
    check(
      'engineering_change_impacts_doc_type_check',
      sql`${t.docType} IN ('so_line', 'jw_line', 'job_card', 'stock')`,
    ),
    check(
      'engineering_change_impacts_disposition_check',
      sql`${t.disposition} IS NULL OR ${t.disposition} IN ('keep_old', 'move_new', 'decide_later')`,
    ),
    check('engineering_change_impacts_move_qty_check', sql`${t.moveQty} >= 0`),
    index('engineering_change_impacts_ecr_idx')
      .on(t.ecrId)
      .where(sql`${t.deletedAt} is null`),
    index('engineering_change_impacts_so_line_idx').on(t.soLineId),
    index('engineering_change_impacts_jw_line_idx').on(t.jwLineId),
    index('engineering_change_impacts_job_card_idx').on(t.jobCardId),
    index('engineering_change_impacts_item_revision_idx').on(t.itemRevisionId),
    index('engineering_change_impacts_new_po_idx').on(t.newProductionOrderId),
    index('engineering_change_impacts_new_jc_idx').on(t.newJobCardId),
    pgPolicy('engineering_change_impacts_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

export const engineeringChangeApprovals = pgTable(
  'engineering_change_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    ecrId: uuid('ecr_id')
      .notNull()
      .references(() => engineeringChanges.id, { onDelete: 'cascade' }),
    /** ECR_APPROVER_ROLES (CHECK). */
    role: text('role').notNull(),
    /** 'approved' | 'rejected' (CHECK). */
    decision: text('decision').notNull(),
    decidedBy: uuid('decided_by')
      .notNull()
      .references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
    ...ecrAuditCols(),
  },
  (t) => [
    check(
      'engineering_change_approvals_role_check',
      sql`${t.role} IN ('design', 'qc', 'production')`,
    ),
    check(
      'engineering_change_approvals_decision_check',
      sql`${t.decision} IN ('approved', 'rejected')`,
    ),
    // One decision per role — a second decider of the same role gets 23505.
    uniqueIndex('engineering_change_approvals_ecr_role_uniq')
      .on(t.ecrId, t.role)
      .where(sql`${t.deletedAt} is null`),
    index('engineering_change_approvals_decided_by_idx').on(t.decidedBy),
    pgPolicy('engineering_change_approvals_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// An approved use of Rev A stock where Rev B is asked for, on exactly one SO
// line / JWSO line / Job Card, capped by qty_allowed (lib/rev-substitution.ts).
export const revSubstitutions = pgTable(
  'rev_substitutions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    fromItemRevisionId: uuid('from_item_revision_id')
      .notNull()
      .references(() => itemRevisions.id),
    toItemRevisionId: uuid('to_item_revision_id')
      .notNull()
      .references(() => itemRevisions.id),
    salesOrderLineId: uuid('sales_order_line_id').references(() => salesOrderLines.id),
    jwLineId: uuid('jw_line_id').references(() => jobWorkOrderLines.id),
    jobCardId: uuid('job_card_id').references(() => jobCards.id),
    qtyAllowed: stockQty('qty_allowed').notNull(),
    qtyUsed: stockQty('qty_used').notNull().default(0),
    reason: text('reason').notNull(),
    ecrId: uuid('ecr_id').references(() => engineeringChanges.id),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
    ...ecrAuditCols(),
  },
  (t) => [
    check('rev_substitutions_qty_allowed_check', sql`${t.qtyAllowed} > 0`),
    check(
      'rev_substitutions_qty_used_check',
      sql`${t.qtyUsed} >= 0 AND ${t.qtyUsed} <= ${t.qtyAllowed}`,
    ),
    check(
      'rev_substitutions_one_scope_check',
      sql`(CASE WHEN ${t.salesOrderLineId} IS NULL THEN 0 ELSE 1 END) + (CASE WHEN ${t.jwLineId} IS NULL THEN 0 ELSE 1 END) + (CASE WHEN ${t.jobCardId} IS NULL THEN 0 ELSE 1 END) = 1`,
    ),
    check(
      'rev_substitutions_revs_differ_check',
      sql`${t.fromItemRevisionId} <> ${t.toItemRevisionId}`,
    ),
    index('rev_substitutions_item_idx')
      .on(t.companyId, t.itemId)
      .where(sql`${t.deletedAt} is null`),
    index('rev_substitutions_from_rev_idx').on(t.fromItemRevisionId),
    index('rev_substitutions_to_rev_idx').on(t.toItemRevisionId),
    index('rev_substitutions_so_line_idx').on(t.salesOrderLineId),
    index('rev_substitutions_jw_line_idx').on(t.jwLineId),
    index('rev_substitutions_job_card_idx').on(t.jobCardId),
    index('rev_substitutions_ecr_idx').on(t.ecrId),
    pgPolicy('rev_substitutions_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-292 (0251) — one row per use of an approved substitution by a dispatch
// line / Item Issue line; a reversal gives back exactly these rows.
export const revSubstitutionUses = pgTable(
  'rev_substitution_uses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    substitutionId: uuid('substitution_id')
      .notNull()
      .references(() => revSubstitutions.id),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    qty: stockQty('qty').notNull(),
    returnedQty: stockQty('returned_qty').notNull().default(0),
    ...ecrAuditCols(),
  },
  (t) => [
    check(
      'rev_substitution_uses_source_type_check',
      sql`${t.sourceType} IN ('dispatch_line', 'store_issue_line')`,
    ),
    check('rev_substitution_uses_qty_check', sql`${t.qty} > 0`),
    check(
      'rev_substitution_uses_returned_check',
      sql`${t.returnedQty} >= 0 AND ${t.returnedQty} <= ${t.qty}`,
    ),
    index('rev_substitution_uses_source_idx')
      .on(t.sourceType, t.sourceId)
      .where(sql`${t.deletedAt} is null`),
    index('rev_substitution_uses_substitution_idx').on(t.substitutionId),
    index('rev_substitution_uses_company_idx').on(t.companyId),
    pgPolicy('rev_substitution_uses_company_all', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
      withCheck: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-293 (0252) — AI Chat log: one row per question the super-admin chat was
// asked. The chat's only write; files hold name/type/bytes, never content.
export const aiChatLog = pgTable(
  'ai_chat_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    question: text('question').notNull(),
    modelChoice: text('model_choice').notNull(),
    providerUsed: text('provider_used'),
    model: text('model'),
    toolsUsed: jsonb('tools_used')
      .notNull()
      .default(sql`'[]'::jsonb`),
    files: jsonb('files')
      .notNull()
      .default(sql`'[]'::jsonb`),
    answer: text('answer'),
    outcome: text('outcome').notNull(),
    error: text('error'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    durationMs: integer('duration_ms'),
    ...ecrAuditCols(),
  },
  (t) => [
    check('ai_chat_log_model_choice_check', sql`${t.modelChoice} IN ('auto', 'claude', 'gemini')`),
    check(
      'ai_chat_log_provider_used_check',
      sql`${t.providerUsed} IS NULL OR ${t.providerUsed} IN ('claude', 'gemini')`,
    ),
    check(
      'ai_chat_log_outcome_check',
      sql`${t.outcome} IN ('pending', 'ok', 'refused', 'no_credit', 'limit', 'error')`,
    ),
    index('ai_chat_log_company_user_asked_idx').on(t.companyId, t.userId, t.askedAt.desc()),
    pgPolicy('ai_chat_log_admin_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND current_user_role() = 'admin'`,
    }),
    pgPolicy('ai_chat_log_admin_insert', {
      for: 'insert',
      to: 'authenticated',
      withCheck: sql`company_id = current_company_id() AND current_user_role() = 'admin'`,
    }),
  ],
).enableRLS();

// task_notices (0257, ADR-309): one row per person per task event (assigned /
// completed / cancelled). Feeds the bell AND the Windows pop-up (Web Push).
// Private to the recipient (self-read RLS, not live — ADR-254). Written only
// by tasks/notices.ts; push_status moved only by push/sender.ts.
export const taskNotices = pgTable(
  'task_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id),
    kind: text('kind').notNull(),
    actorId: uuid('actor_id').references((): AnyPgColumn => users.id),
    eventAt: timestamp('event_at', { withTimezone: true }).notNull(),
    pushStatus: text('push_status').notNull().default('pending'),
    pushAttempts: integer('push_attempts').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('task_notices_event_uq')
      .on(t.taskId, t.kind, t.recipientId, t.eventAt)
      .where(sql`${t.deletedAt} is null`),
    index('task_notices_company_recipient_event_idx')
      .on(t.companyId, t.recipientId, t.eventAt.desc())
      .where(sql`${t.deletedAt} is null`),
    index('task_notices_pending_idx')
      .on(t.eventAt)
      .where(sql`${t.pushStatus} = 'pending' and ${t.deletedAt} is null`),
    check(
      'task_notices_kind_chk',
      sql`${t.kind} IN ('task_assigned', 'task_completed', 'task_cancelled')`,
    ),
    check(
      'task_notices_push_status_chk',
      sql`${t.pushStatus} IN ('pending', 'sent', 'failed', 'off')`,
    ),
    check('task_notices_push_attempts_chk', sql`${t.pushAttempts} >= 0`),
    pgPolicy('task_notices_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND recipient_id = current_user_id()`,
    }),
  ],
).enableRLS();

// pro_close_notices (0278, ADR-344): one row per person per Production Order
// per finished stage (partly / fully finished). Feeds the bell AND the pop-up.
// recipient_id NULL = a marker, nobody told. Private to the recipient, not
// live. Written only by production-orders/close-notices.ts (a system timer, so
// created_by / updated_by are nullable); push_status only by push/sender.ts.
export const proCloseNotices = pgTable(
  'pro_close_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    recipientId: uuid('recipient_id').references((): AnyPgColumn => users.id),
    productionOrderId: uuid('production_order_id')
      .notNull()
      .references((): AnyPgColumn => productionOrders.id),
    kind: text('kind').notNull(),
    orderQty: integer('order_qty').notNull(),
    finishedQty: integer('finished_qty').notNull(),
    stockReceivedQty: integer('stock_received_qty').notNull(),
    eventAt: timestamp('event_at', { withTimezone: true }).notNull().defaultNow(),
    pushStatus: text('push_status').notNull().default('pending'),
    pushAttempts: integer('push_attempts').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Nothing was left to close after this notice: later pieces are news. */
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('pro_close_notices_event_uq')
      .on(t.productionOrderId, t.recipientId, t.kind, t.orderQty, t.finishedQty, t.stockReceivedQty)
      .where(sql`${t.deletedAt} is null and ${t.recipientId} is not null`),
    uniqueIndex('pro_close_notices_marker_uq')
      .on(t.productionOrderId, t.kind, t.orderQty, t.finishedQty, t.stockReceivedQty)
      .where(sql`${t.deletedAt} is null and ${t.recipientId} is null`),
    index('pro_close_notices_company_recipient_event_idx')
      .on(t.companyId, t.recipientId, t.eventAt.desc())
      .where(sql`${t.deletedAt} is null`),
    index('pro_close_notices_pending_idx')
      .on(t.eventAt)
      .where(sql`${t.pushStatus} = 'pending' and ${t.deletedAt} is null`),
    check('pro_close_notices_kind_chk', sql`${t.kind} IN ('partly_finished', 'fully_finished')`),
    check(
      'pro_close_notices_push_status_chk',
      sql`${t.pushStatus} IN ('pending', 'sent', 'failed', 'off')`,
    ),
    check(
      'pro_close_notices_marker_chk',
      sql`${t.recipientId} IS NOT NULL OR ${t.pushStatus} = 'off'`,
    ),
    check(
      'pro_close_notices_qty_chk',
      sql`${t.finishedQty} > 0 AND ${t.stockReceivedQty} >= 0 AND ${t.pushAttempts} >= 0`,
    ),
    pgPolicy('pro_close_notices_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND recipient_id = current_user_id()`,
    }),
  ],
).enableRLS();

// work_notices (0283, ADR-350): one row per person per event. Store: a released
// Job Card has material to issue (bell AND pop-up). QC: a Party GRN was received
// (pop-up only). jc_issue_start = one marker per company, no recipient: the
// first check ran. Private to the recipient, not live. Written only by
// modules/work-notices; push_status only by push/sender.ts.
export const workNotices = pgTable(
  'work_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    recipientId: uuid('recipient_id').references((): AnyPgColumn => users.id),
    kind: text('kind').notNull(),
    jobCardId: uuid('job_card_id').references((): AnyPgColumn => jobCards.id),
    partyGrnId: uuid('party_grn_id').references((): AnyPgColumn => partyGrn.id),
    /** Available to Issue, or the GRN's Received Qty, at that time. */
    qty: integer('qty').notNull().default(0),
    /** jc_issue_ready: the lowest (available + issued) since this notice. More
     *  than this = new material. */
    baseQty: integer('base_qty').notNull().default(0),
    eventAt: timestamp('event_at', { withTimezone: true }).notNull().defaultNow(),
    pushStatus: text('push_status').notNull().default('pending'),
    pushAttempts: integer('push_attempts').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('work_notices_jc_uq')
      .on(t.jobCardId, t.recipientId, t.eventAt)
      .where(sql`${t.kind} = 'jc_issue_ready' and ${t.deletedAt} is null`),
    uniqueIndex('work_notices_start_uq')
      .on(t.companyId)
      .where(sql`${t.kind} = 'jc_issue_start'`),
    uniqueIndex('work_notices_pgrn_uq')
      .on(t.partyGrnId, t.recipientId)
      .where(sql`${t.kind} = 'party_grn_qc' and ${t.deletedAt} is null`),
    index('work_notices_company_recipient_event_idx')
      .on(t.companyId, t.recipientId, t.eventAt.desc())
      .where(sql`${t.deletedAt} is null`),
    index('work_notices_pending_idx')
      .on(t.eventAt)
      .where(sql`${t.pushStatus} = 'pending' and ${t.deletedAt} is null`),
    check(
      'work_notices_doc_chk',
      sql`(${t.kind} = 'jc_issue_ready' AND ${t.recipientId} IS NOT NULL AND ${t.qty} > 0
          AND ${t.jobCardId} IS NOT NULL AND ${t.partyGrnId} IS NULL)
        OR (${t.kind} = 'party_grn_qc' AND ${t.recipientId} IS NOT NULL AND ${t.qty} > 0
          AND ${t.partyGrnId} IS NOT NULL AND ${t.jobCardId} IS NULL)
        OR (${t.kind} = 'jc_issue_start' AND ${t.recipientId} IS NULL AND ${t.pushStatus} = 'off'
          AND ${t.jobCardId} IS NULL AND ${t.partyGrnId} IS NULL)`,
    ),
    check(
      'work_notices_push_status_chk',
      sql`${t.pushStatus} IN ('pending', 'sent', 'failed', 'off')`,
    ),
    check(
      'work_notices_qty_chk',
      sql`${t.qty} >= 0 AND ${t.baseQty} >= 0 AND ${t.pushAttempts} >= 0`,
    ),
    pgPolicy('work_notices_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND recipient_id = current_user_id()`,
    }),
  ],
).enableRLS();

// push_subscriptions (0257, ADR-309): one row per browser that switched task
// pop-ups on. An endpoint belongs to one person at a time. Private (self RLS).
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    // 0258: the push service said this endpoint is dead (404/410); a re-save
    // of the same endpoint is refused (410) so the browser subscribes fresh.
    goneAt: timestamp('gone_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_uq')
      .on(t.endpoint)
      .where(sql`${t.deletedAt} is null`),
    index('push_subscriptions_company_user_idx')
      .on(t.companyId, t.userId)
      .where(sql`${t.deletedAt} is null`),
    index('push_subscriptions_gone_endpoint_idx')
      .on(t.endpoint)
      .where(sql`${t.goneAt} is not null`),
    check('push_subscriptions_endpoint_len', sql`char_length(${t.endpoint}) between 1 and 1000`),
    pgPolicy('push_subscriptions_self_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
    }),
    pgPolicy('push_subscriptions_self_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`company_id = current_company_id() AND user_id = current_user_id()`,
      withCheck: sql`company_id = current_company_id() AND user_id = current_user_id() AND updated_by = current_user_id() AND (deleted_by IS NULL OR deleted_by = current_user_id())`,
    }),
  ],
).enableRLS();

// so_status_snapshots (0269, ADR-325): the saved copy of the 11 SO / JWSO status
// figures, one row per order per IST day. ONE writer: the API timer
// (modules/so-jwso-status/snapshot-job.ts), today's snap_date only. order_id has
// no FK — it points at sales_orders ('SO') or job_work_orders ('JWSO').
// created_by / updated_by are nullable: the writer is a system timer with no
// signed-in user (same precedent as alert_deliveries, 0016).
export const soStatusSnapshots = pgTable(
  'so_status_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    snapDate: date('snap_date').notNull(),
    orderKind: text('order_kind').notNull(),
    orderId: uuid('order_id').notNull(),
    orderCode: text('order_code').notNull(),
    totalLines: integer('total_lines').notNull().default(0),
    totalPlans: integer('total_plans').notNull().default(0),
    totalRc: integer('total_rc').notNull().default(0),
    proReleased: integer('pro_released').notNull().default(0),
    jcReleased: integer('jc_released').notNull().default(0),
    jcNotStarted: integer('jc_not_started').notNull().default(0),
    jcRunning: integer('jc_running').notNull().default(0),
    jcClosed: integer('jc_closed').notNull().default(0),
    proClosed: integer('pro_closed').notNull().default(0),
    dispatchQty: stockQty('dispatch_qty').notNull().default(0),
    physicalStock: stockQty('physical_stock').notNull().default(0),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('so_status_snapshots_day_order_uq')
      .on(t.companyId, t.snapDate, t.orderKind, t.orderId)
      .where(sql`${t.deletedAt} is null`),
    index('so_status_snapshots_company_day_idx')
      .on(t.companyId, t.snapDate)
      .where(sql`${t.deletedAt} is null`),
    check('so_status_snapshots_order_kind_chk', sql`${t.orderKind} IN ('SO', 'JWSO')`),
    pgPolicy('so_status_snapshots_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('so_status_snapshots_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// jwso_line_status_snapshots (0274, ADR-333): the saved copy of every live JWSO
// line's figures (shared jwsoLineRowSchema), one row per JWSO line per IST day.
// ONE writer: the ADR-325 timer (so-jwso-status/snapshot-job.ts →
// jwso-line-status/snapshot.ts), today's snap_date only, same lock. source =
// 'saved' (timer) or 'rebuilt' (backfill 0275). jw_id / jw_line_id have no FK
// on purpose (a copy of the day). created_by / updated_by nullable (system timer).
export const jwsoLineStatusSnapshots = pgTable(
  'jwso_line_status_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    snapDate: date('snap_date').notNull(),
    jwId: uuid('jw_id').notNull(),
    jwCode: text('jw_code').notNull(),
    jwCreatedAt: timestamp('jw_created_at', { withTimezone: true, mode: 'string' }).notNull(),
    jwCreatedByName: text('jw_created_by_name'),
    customerName: text('customer_name'),
    jwLineId: uuid('jw_line_id').notNull(),
    lineNo: integer('line_no'),
    clientPoLineNo: text('client_po_line_no'),
    itemCode: text('item_code'),
    drawingRev: text('drawing_rev'),
    partName: text('part_name'),
    orderQty: stockQty('order_qty').notNull().default(0),
    planNos: text('plan_nos'),
    planCount: integer('plan_count').notNull().default(0),
    planQty: stockQty('plan_qty').notNull().default(0),
    rmReceivedQty: stockQty('rm_received_qty').notNull().default(0),
    rmStatus: text('rm_status').$type<JwsoRmStatus>().notNull(),
    rcState: text('rc_state').$type<JwsoRcState>().notNull(),
    proNos: text('pro_nos'),
    jcNos: text('jc_nos'),
    jcCount: integer('jc_count').notNull().default(0),
    jcQty: stockQty('jc_qty').notNull().default(0),
    jcStarted: boolean('jc_started').notNull().default(false),
    completedQty: stockQty('completed_qty').notNull().default(0),
    returnedQty: stockQty('returned_qty').notNull().default(0),
    source: text('source').$type<'saved' | 'rebuilt'>().notNull().default('saved'),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('jwso_line_status_snapshots_day_line_uq')
      .on(t.companyId, t.snapDate, t.jwLineId)
      .where(sql`${t.deletedAt} is null`),
    index('jwso_line_status_snapshots_company_day_idx')
      .on(t.companyId, t.snapDate)
      .where(sql`${t.deletedAt} is null`),
    check(
      'jwso_line_status_snapshots_rm_status_chk',
      sql`${t.rmStatus} IN ('done', 'part_done', 'not_done', 'none')`,
    ),
    check(
      'jwso_line_status_snapshots_rc_state_chk',
      sql`${t.rcState} IN ('ready', 'not_approved', 'pending', 'none')`,
    ),
    check('jwso_line_status_snapshots_source_chk', sql`${t.source} IN ('saved', 'rebuilt')`),
    pgPolicy('jwso_line_status_snapshots_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('jwso_line_status_snapshots_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// so_line_status_snapshots (0284, ADR-358): the SO twin of the table above, one
// row per live SO line per IST day (shared soLineRowSchema). ONE writer: the
// same timer run (so-line-status/snapshot.ts), today only. so_id / so_line_id
// have no FK on purpose (a copy of the day); created_by / updated_by nullable.
export const soLineStatusSnapshots = pgTable(
  'so_line_status_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    snapDate: date('snap_date').notNull(),
    soId: uuid('so_id').notNull(),
    soCode: text('so_code').notNull(),
    soCreatedAt: timestamp('so_created_at', { withTimezone: true, mode: 'string' }).notNull(),
    soCreatedByName: text('so_created_by_name'),
    customerName: text('customer_name'),
    soLineId: uuid('so_line_id').notNull(),
    lineNo: integer('line_no'),
    clientPoLineNo: text('client_po_line_no'),
    itemCode: text('item_code'),
    drawingRev: text('drawing_rev'),
    partName: text('part_name'),
    orderQty: stockQty('order_qty').notNull().default(0),
    planNos: text('plan_nos'),
    planCount: integer('plan_count').notNull().default(0),
    planQty: stockQty('plan_qty').notNull().default(0),
    rcState: text('rc_state').$type<JwsoRcState>().notNull(),
    proNos: text('pro_nos'),
    jcNos: text('jc_nos'),
    jcCount: integer('jc_count').notNull().default(0),
    jcQty: stockQty('jc_qty').notNull().default(0),
    jcStarted: boolean('jc_started').notNull().default(false),
    completedQty: stockQty('completed_qty').notNull().default(0),
    dispatchedQty: stockQty('dispatched_qty').notNull().default(0),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id),
  },
  (t) => [
    uniqueIndex('so_line_status_snapshots_day_line_uq')
      .on(t.companyId, t.snapDate, t.soLineId)
      .where(sql`${t.deletedAt} is null`),
    index('so_line_status_snapshots_company_day_idx')
      .on(t.companyId, t.snapDate)
      .where(sql`${t.deletedAt} is null`),
    check(
      'so_line_status_snapshots_rc_state_chk',
      sql`${t.rcState} IN ('ready', 'not_approved', 'pending', 'none')`,
    ),
    pgPolicy('so_line_status_snapshots_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
    pgPolicy('so_line_status_snapshots_admin_write', {
      for: 'all',
      to: 'authenticated',
      using: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
      withCheck: sql`current_user_role() = 'admin' AND company_id = current_company_id()`,
    }),
  ],
).enableRLS();

// ADR-340 (0276) — QC Hold: pieces of one Party GRN line, GRN line or QC
// operation held at inspection. Held at / by = created_at / created_by; open =
// released_at IS NULL. Written and read only by modules/qc-holds/service.ts.
export const qcHolds = pgTable(
  'qc_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    partyGrnLineId: uuid('party_grn_line_id').references(() => partyGrnLines.id, {
      onDelete: 'cascade',
    }),
    goodsReceiptNoteLineId: uuid('goods_receipt_note_line_id').references(
      () => goodsReceiptNoteLines.id,
      { onDelete: 'cascade' },
    ),
    jcOpId: uuid('jc_op_id').references(() => jcOps.id, { onDelete: 'cascade' }),
    holdQty: stockQty('hold_qty').notNull(),
    holdReason: text('hold_reason').notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedBy: uuid('released_by').references((): AnyPgColumn => users.id),
    releaseNote: text('release_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references((): AnyPgColumn => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references((): AnyPgColumn => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'qc_holds_one_target_check',
      sql`num_nonnulls(${t.partyGrnLineId}, ${t.goodsReceiptNoteLineId}, ${t.jcOpId}) = 1`,
    ),
    check('qc_holds_hold_qty_check', sql`${t.holdQty} > 0`),
    check('qc_holds_hold_reason_check', sql`btrim(${t.holdReason}) <> ''`),
    check(
      'qc_holds_release_check',
      sql`num_nonnulls(${t.releasedAt}, ${t.releasedBy}, ${t.releaseNote}) IN (0, 3)
        AND (${t.releaseNote} IS NULL OR btrim(${t.releaseNote}) <> '')`,
    ),
    index('qc_holds_party_grn_line_open_idx')
      .on(t.partyGrnLineId)
      .where(sql`${t.releasedAt} is null and ${t.deletedAt} is null`),
    index('qc_holds_grn_line_open_idx')
      .on(t.goodsReceiptNoteLineId)
      .where(sql`${t.releasedAt} is null and ${t.deletedAt} is null`),
    index('qc_holds_jc_op_open_idx')
      .on(t.jcOpId)
      .where(sql`${t.releasedAt} is null and ${t.deletedAt} is null`),
    index('qc_holds_company_idx').on(t.companyId, t.createdAt.desc()),
    pgPolicy('qc_holds_company_read', {
      for: 'select',
      to: 'authenticated',
      using: sql`company_id = current_company_id()`,
    }),
  ],
).enableRLS();
