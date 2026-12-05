import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

/** Money and kg are stored as exact decimals and read back as JS numbers. */
const kg = (name: string) => numeric(name, { precision: 14, scale: 3, mode: "number" });
const money = (name: string) => numeric(name, { precision: 16, scale: 4, mode: "number" });

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** Empire Kenya EPZ Ltd now; a company field keeps Sri Lanka possible later. */
export const companies = pgTable("companies", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // EKL, ETL
  name: text("name").notNull(),
  currency: text("currency").notNull().default("USD"),
});

/** Standard teas that blend recipes are written against (e.g. "BP1 bright"). */
export const teaStandards = pgTable("tea_standards", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  grade: text("grade"),
  /** Used to price shortfalls when there is not enough stock. */
  estimatePerKg: money("estimate_per_kg"),
});

/** A lot bought at auction (from the OKLO General Report) or by private purchase. */
export const lots = pgTable(
  "lots",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id").notNull().references(() => companies.id),
    source: text("source").notNull().default("auction"), // auction | private
    saleNo: text("sale_no"),
    saleDate: date("sale_date", { mode: "string" }).notNull(),
    broker: text("broker"),
    brokerLot: text("broker_lot"),
    garden: text("garden"),
    grade: text("grade"),
    invoiceNo: text("invoice_no"),
    standardId: integer("standard_id").references(() => teaStandards.id),
    packages: integer("packages"),
    totalKg: kg("total_kg").notNull(),
    remainingKg: kg("remaining_kg").notNull(),
    auctionPricePerKg: money("auction_price_per_kg").notNull(),
    levyPerKg: money("levy_per_kg").notNull().default(0),
    /** Landed cost per kg: auction price + levy + brokerage and handling. */
    costPerKg: money("cost_per_kg").notNull(),
    warehouse: text("warehouse"),
    location: text("location"),
    palletTag: text("pallet_tag"),
    qcStatus: text("qc_status").notNull().default("pending"), // pending | passed | failed | hold
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("lots_auction_key").on(t.saleNo, t.broker, t.brokerLot),
    index("lots_standard_idx").on(t.standardId),
  ],
);

export const qcRecords = pgTable("qc_records", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => lots.id),
  result: text("result").notNull(), // passed | failed | hold
  moisturePct: numeric("moisture_pct", { precision: 5, scale: 2, mode: "number" }),
  notes: text("notes"),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

/** Every change to lot stock, so stock can be rebuilt and audited. */
export const stockMovements = pgTable("stock_movements", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => lots.id),
  kind: text("kind").notNull(), // receipt | issue | release | adjust
  kg: kg("kg").notNull(), // positive in, negative out
  orderId: integer("order_id"),
  reason: text("reason"),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

/** Weekly auction price history, kept from every import (all buyers, not just us). */
export const auctionPrices = pgTable(
  "auction_prices",
  {
    id: serial("id").primaryKey(),
    saleNo: text("sale_no").notNull(),
    saleDate: date("sale_date", { mode: "string" }).notNull(),
    broker: text("broker").notNull(),
    brokerLot: text("broker_lot").notNull(),
    garden: text("garden"),
    grade: text("grade"),
    buyer: text("buyer"),
    kg: kg("kg"),
    pricePerKg: money("price_per_kg"),
    status: text("status"), // sold | unsold | withdrawn
  },
  (t) => [uniqueIndex("auction_prices_key").on(t.saleNo, t.broker, t.brokerLot)],
);

export const auctionImports = pgTable("auction_imports", {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  saleNo: text("sale_no"),
  rowsRead: integer("rows_read").notNull(),
  pricesAdded: integer("prices_added").notNull(),
  lotsAdded: integer("lots_added").notNull(),
  duplicates: integer("duplicates").notNull(),
  rejected: jsonb("rejected").$type<{ row: number; reason: string }[]>().notNull(),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

export const blends = pgTable("blends", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  productType: text("product_type").notNull().default("bulk"), // bulk | teabag
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("draft"), // draft | pending_approval | approved | rejected
  tasterNotes: text("taster_notes"),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const blendComponents = pgTable("blend_components", {
  id: serial("id").primaryKey(),
  blendId: integer("blend_id").notNull().references(() => blends.id, { onDelete: "cascade" }),
  standardId: integer("standard_id").notNull().references(() => teaStandards.id),
  percent: numeric("percent", { precision: 7, scale: 4, mode: "number" }).notNull(),
});

export const packSizes = pgTable("pack_sizes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  productType: text("product_type").notNull(), // bulk | teabag
  netKg: kg("net_kg").notNull(),
  costPerUnit: money("cost_per_unit").notNull(),
  active: boolean("active").notNull().default(true),
});

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  country: text("country"),
  contactEmail: text("contact_email"),
  currency: text("currency").notNull().default("USD"),
  paymentTerms: text("payment_terms").notNull().default("CAD"),
  creditLimit: money("credit_limit").notNull().default(0),
  outstanding: money("outstanding").notNull().default(0),
  overdue: money("overdue").notNull().default(0),
  creditHold: boolean("credit_hold").notNull().default(false),
  /** Secret part of the customer's ordering link; reset it to revoke the link. */
  portalToken: text("portal_token").unique(),
  phone: text("phone"),
  createdAt: createdAt(),
});

export const samples = pgTable("samples", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  blendId: integer("blend_id").references(() => blends.id),
  description: text("description").notNull(),
  status: text("status").notNull().default("requested"), // requested | sent | approved | rejected
  courierRef: text("courier_ref"),
  sentOn: date("sent_on", { mode: "string" }),
  feedback: text("feedback"),
  createdAt: createdAt(),
});

/** Single-row style key/value settings (cost settings, PI numbering). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  orderNo: text("order_no").notNull().unique(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  incoterm: text("incoterm").notNull().default("FOB"),
  destination: text("destination"),
  currency: text("currency").notNull().default("USD"),
  /** enquiry → confirmed → pi_issued → allocated → in_production → packed → shipped → closed */
  status: text("status").notNull().default("enquiry"),
  shipBy: date("ship_by", { mode: "string" }),
  coordinator: text("coordinator"),
  notes: text("notes"),
  /** erp (keyed by staff) | agent (taken by the ElevenLabs voice agent) */
  source: text("source").notNull().default("erp"),
  /** What the customer asked for, before sales prices it into order lines. */
  requestedItems: jsonb("requested_items").$type<RequestedItem[]>(),
  createdAt: createdAt(),
});

export interface RequestedItem {
  blendCode: string;
  packCode?: string;
  units?: number;
  kg?: number;
  targetPricePerKg?: number;
  note?: string;
}

/** Follow-ups: the next contact owed to a customer, by a person or by the agent. */
export const followUps = pgTable(
  "follow_ups",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id").notNull().references(() => customers.id),
    orderId: integer("order_id").references(() => orders.id, { onDelete: "cascade" }),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    /** agent | sales | coordinator */
    owner: text("owner").notNull().default("sales"),
    status: text("status").notNull().default("open"), // open | done | cancelled
    outcome: text("outcome"),
    doneBy: text("done_by"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("follow_ups_due_idx").on(t.status, t.dueAt)],
);

export const orderLines = pgTable("order_lines", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  blendId: integer("blend_id").notNull().references(() => blends.id),
  packSizeId: integer("pack_size_id").notNull().references(() => packSizes.id),
  units: integer("units").notNull(),
  kg: kg("kg").notNull(),
  pricePerKg: money("price_per_kg").notNull(),
  /** Snapshot of the pre-costing when the line was saved. */
  costing: jsonb("costing").$type<Record<string, unknown>>(),
});

export const orderAllocations = pgTable("order_allocations", {
  id: serial("id").primaryKey(),
  orderLineId: integer("order_line_id").notNull().references(() => orderLines.id, { onDelete: "cascade" }),
  lotId: integer("lot_id").notNull().references(() => lots.id),
  kg: kg("kg").notNull(),
  costPerKg: money("cost_per_kg").notNull(),
});

export const proformaInvoices = pgTable("proforma_invoices", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id),
  piNo: text("pi_no").notNull().unique(),
  total: money("total").notNull(),
  currency: text("currency").notNull(),
  issuedBy: text("issued_by").notNull(),
  overrideReason: text("override_reason"),
  overrideBy: text("override_by"),
  blockers: jsonb("blockers").$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
});

/** The coordinator's timeline: every status change and note on an order. */
export const orderEvents = pgTable("order_events", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // status | note | allocation | pi
  message: text("message").notNull(),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

/** Monthly management-account P&L, uploaded per company, for the directors' benchmark. */
export const pnlReports = pgTable(
  "pnl_reports",
  {
    id: serial("id").primaryKey(),
    companyCode: text("company_code").notNull(), // EKL | ETL
    period: text("period").notNull(), // YYYY-MM
    currency: text("currency").notNull(),
    /** Line code → amount for the month; see src/domain/pnl.ts for the codes. */
    lines: jsonb("lines").$type<Record<string, number>>().notNull(),
    ytdLines: jsonb("ytd_lines").$type<Record<string, number>>(),
    source: text("source"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pnl_company_period").on(t.companyCode, t.period)],
);

/** People who can sign in. Passwords are stored only as scrypt hashes. */
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** director | sales | coordinator | taster | warehouse */
  role: text("role").notNull(),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /** Bumped on password change or sign-out-everywhere, which ends old sessions. */
  sessionVersion: integer("session_version").notNull().default(1),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
});
