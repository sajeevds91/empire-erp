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
  /** intake: a lot as it arrives. pre_shipment: a packed shop order before it is loaded. */
  stage: text("stage").notNull().default("intake"),
  lotId: integer("lot_id").references(() => lots.id),
  shopOrderId: integer("shop_order_id"),
  result: text("result").notNull(), // passed | failed | hold
  moisturePct: numeric("moisture_pct", { precision: 5, scale: 2, mode: "number" }),
  appearance: text("appearance"),
  liquor: text("liquor"),
  /** Stored photo keys: the cup, the infused leaf and the dry leaf. */
  photoKeys: jsonb("photo_keys").$type<{ cup?: string; infused?: string; dry?: string }>(),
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
  /** Outer volume of one pack, for container fill. */
  cbmPerUnit: numeric("cbm_per_unit", { precision: 10, scale: 4, mode: "number" }).notNull().default(0),
  /** Net tea plus packaging, for container payload. */
  grossKg: kg("gross_kg"),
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
  /** The salesperson who looks after this customer. */
  ownerId: integer("owner_id").references(() => users.id),
  /** For the customer's stock run-down: tea they use a month, and order-to-arrival lead time. */
  monthlyUseKg: kg("monthly_use_kg"),
  leadTimeDays: integer("lead_time_days").notNull().default(60),
  /** The port their containers go to, for the shipment map. */
  destinationPort: text("destination_port"),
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
  /** The customer's own purchase order number, and the call-off contract it belongs to. */
  customerPo: text("customer_po"),
  customerPoId: integer("customer_po_id").references(() => customerPos.id),
  /** The salesperson answerable for this order; defaults from the customer. */
  ownerId: integer("owner_id").references(() => users.id),
  /** When the customer needs the goods; staff orders must have one. */
  requiredDelivery: date("required_delivery", { mode: "string" }),
  /** Last time anyone did anything on the order, for the unattended list. */
  lastActionAt: timestamp("last_action_at", { withTimezone: true }).defaultNow(),
  createdAt: createdAt(),
});

/**
 * A customer's purchase order for a number of containers, called off over
 * months as separate orders and shipments (e.g. 120 x 20 ft of one blend).
 */
export const customerPos = pgTable("customer_pos", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  poNo: text("po_no").notNull(),
  containerType: text("container_type").notNull().default("20"),
  containers: integer("containers").notNull(),
  blendId: integer("blend_id").references(() => blends.id),
  pricePerKg: money("price_per_kg"),
  notes: text("notes"),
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
  /** The machine this line must be made on. */
  machineId: integer("machine_id").references(() => machines.id),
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

/* ======================= Version 2 ======================= */

/** Production machines. Daily capacity comes from rated speed, hours a day and efficiency. */
export const machines = pgTable("machines", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  /** bulk_blending | tea_bagging (more work centres by configuration) */
  workCentre: text("work_centre").notNull(),
  /** kg_h | bags_min */
  rateUnit: text("rate_unit").notNull().default("kg_h"),
  ratedSpeed: numeric("rated_speed", { precision: 10, scale: 2, mode: "number" }).notNull(),
  /** Grams of tea per bag, for machines rated in bags per minute. */
  bagGrams: numeric("bag_grams", { precision: 6, scale: 2, mode: "number" }),
  hoursPerDay: numeric("hours_per_day", { precision: 4, scale: 2, mode: "number" }).notNull().default(20.5),
  efficiencyPct: numeric("efficiency_pct", { precision: 5, scale: 2, mode: "number" }).notNull().default(80),
  crewSize: integer("crew_size").notNull().default(4),
  active: boolean("active").notNull().default(true),
});

/** Time a machine can't run: service, changeover, stock count, cleaning, breakdown. */
export const downtime = pgTable("downtime", {
  id: serial("id").primaryKey(),
  machineId: integer("machine_id").notNull().references(() => machines.id),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  endsOn: date("ends_on", { mode: "string" }).notNull(),
  /** Hours lost per day between the two dates. */
  hoursPerDay: numeric("hours_per_day", { precision: 4, scale: 2, mode: "number" }).notNull(),
  reason: text("reason").notNull(), // service | changeover | stock_count | cleaning | breakdown
  notes: text("notes"),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

/** One production job: an allocated order line made on one machine. */
export const shopOrders = pgTable("shop_orders", {
  id: serial("id").primaryKey(),
  shopOrderNo: text("shop_order_no").notNull().unique(),
  orderId: integer("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  orderLineId: integer("order_line_id").references(() => orderLines.id, { onDelete: "set null" }),
  blendId: integer("blend_id").notNull().references(() => blends.id),
  packSizeId: integer("pack_size_id").notNull().references(() => packSizes.id),
  kg: kg("kg").notNull(),
  units: integer("units").notNull(),
  machineId: integer("machine_id").references(() => machines.id),
  crewNeeded: integer("crew_needed").notNull().default(0),
  materialsCompleteOn: date("materials_complete_on", { mode: "string" }),
  inspectionOn: date("inspection_on", { mode: "string" }),
  cargoCutoffOn: date("cargo_cutoff_on", { mode: "string" }).notNull(),
  plannedStart: timestamp("planned_start", { withTimezone: true }),
  plannedFinish: timestamp("planned_finish", { withTimezone: true }),
  /** planned | released | running | done */
  status: text("status").notNull().default("planned"),
  late: boolean("late").notNull().default(false),
  /** The planner held it on the job board, and why. */
  holdReason: text("hold_reason"),
  heldBy: text("held_by"),
  heldAt: timestamp("held_at", { withTimezone: true }),
  /** Photo of the packed job, taken on the floor when it is finished. */
  completionPhoto: text("completion_photo"),
  kgOut: kg("kg_out"),
  lossPct: numeric("loss_pct", { precision: 6, scale: 2, mode: "number" }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** What a shift actually did on a shop order: hours, kg and the time lost. */
export const productionLogs = pgTable(
  "production_logs",
  {
    id: serial("id").primaryKey(),
    shopOrderId: integer("shop_order_id").notNull().references(() => shopOrders.id, { onDelete: "cascade" }),
    machineId: integer("machine_id").references(() => machines.id),
    workDate: date("work_date", { mode: "string" }).notNull(),
    /** day | night */
    shift: text("shift").notNull().default("day"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
    kgDone: kg("kg_done").notNull(),
    downtimeMinutes: integer("downtime_minutes").notNull().default(0),
    downtimeReason: text("downtime_reason"),
    notes: text("notes"),
    by: text("by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("production_logs_machine_idx").on(t.machineId, t.workDate)],
);

export const suppliers = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  /** broker | packaging | forwarder | transport | other */
  kind: text("kind").notNull(),
  kraPin: text("kra_pin"),
  /** registered | pending | not_registered */
  etimsStatus: text("etims_status").notNull().default("pending"),
  contact: text("contact"),
  phone: text("phone"),
  createdAt: createdAt(),
});

export const packagingItems = pgTable("packaging_items", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  /** sack | filter_paper | string | tag | envelope | inner_carton | master_carton | overwrap_film | label */
  kind: text("kind").notNull(),
  unit: text("unit").notNull().default("pcs"),
  onHand: numeric("on_hand", { precision: 14, scale: 3, mode: "number" }).notNull().default(0),
  reorderLevel: numeric("reorder_level", { precision: 14, scale: 3, mode: "number" }).notNull().default(0),
  unitCost: money("unit_cost").notNull().default(0),
  supplierId: integer("supplier_id").references(() => suppliers.id),
  /** Reference picture of the item, to check deliveries against. */
  photoKey: text("photo_key"),
});

/** Bill of materials: packaging needed for one unit of a pack size. */
export const packBom = pgTable(
  "pack_bom",
  {
    id: serial("id").primaryKey(),
    packSizeId: integer("pack_size_id").notNull().references(() => packSizes.id, { onDelete: "cascade" }),
    itemId: integer("item_id").notNull().references(() => packagingItems.id),
    qtyPerUnit: numeric("qty_per_unit", { precision: 14, scale: 4, mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("pack_bom_key").on(t.packSizeId, t.itemId)],
);

export const purchaseOrders = pgTable("purchase_orders", {
  id: serial("id").primaryKey(),
  poNo: text("po_no").notNull().unique(),
  supplierId: integer("supplier_id").notNull().references(() => suppliers.id),
  /** draft | ordered | received */
  status: text("status").notNull().default("draft"),
  orderedOn: date("ordered_on", { mode: "string" }),
  expectedOn: date("expected_on", { mode: "string" }),
  receivedOn: date("received_on", { mode: "string" }),
  currency: text("currency").notNull().default("KES"),
  /** local | import. Imports carry where from, when shipped, the ETA, the port and customs. */
  sourcing: text("sourcing").notNull().default("local"),
  origin: text("origin"),
  shipDate: date("ship_date", { mode: "string" }),
  eta: date("eta", { mode: "string" }),
  port: text("port"),
  /** pending | lodged | cleared */
  clearance: text("clearance").notNull().default("pending"),
  notes: text("notes"),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
});

export const poLines = pgTable("po_lines", {
  id: serial("id").primaryKey(),
  poId: integer("po_id").notNull().references(() => purchaseOrders.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull().references(() => packagingItems.id),
  qty: numeric("qty", { precision: 14, scale: 3, mode: "number" }).notNull(),
  unitCost: money("unit_cost").notNull(),
  /** Set when the line is received: what came in, when, by whom, and the photo of it. */
  receivedQty: numeric("received_qty", { precision: 14, scale: 3, mode: "number" }),
  receivedOn: date("received_on", { mode: "string" }),
  receivedBy: text("received_by"),
  photoKey: text("photo_key"),
});

export interface ShipmentDoc {
  ref: string;
  on: string;
  by: string;
}

export const shipments = pgTable("shipments", {
  id: serial("id").primaryKey(),
  shipmentNo: text("shipment_no").notNull().unique(),
  containerNo: text("container_no"),
  containerSize: text("container_size").notNull().default("20"), // 20 | 40 | 40HC
  forwarderId: integer("forwarder_id").references(() => suppliers.id),
  vessel: text("vessel"),
  blNo: text("bl_no"),
  destination: text("destination"),
  cutoffOn: date("cutoff_on", { mode: "string" }),
  etd: date("etd", { mode: "string" }),
  eta: date("eta", { mode: "string" }),
  /** planned | booked | loaded | shipped | arrived */
  status: text("status").notNull().default("planned"),
  /** Export documents recorded, keyed by document code. */
  docs: jsonb("docs").$type<Record<string, ShipmentDoc>>().notNull().default({}),
  shippedOn: date("shipped_on", { mode: "string" }),
  /** The day the container was stuffed and sealed: "packed" on the containers calendar. */
  loadedOn: date("loaded_on", { mode: "string" }),
  createdAt: createdAt(),
});

export const shipmentOrders = pgTable(
  "shipment_orders",
  {
    id: serial("id").primaryKey(),
    shipmentId: integer("shipment_id").notNull().references(() => shipments.id, { onDelete: "cascade" }),
    orderId: integer("order_id").notNull().references(() => orders.id),
  },
  (t) => [uniqueIndex("shipment_orders_order").on(t.orderId)],
);

export const invoices = pgTable("invoices", {
  id: serial("id").primaryKey(),
  invoiceNo: text("invoice_no").notNull().unique(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  orderId: integer("order_id").references(() => orders.id),
  shipmentId: integer("shipment_id").references(() => shipments.id),
  issuedOn: date("issued_on", { mode: "string" }).notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  currency: text("currency").notNull().default("USD"),
  amount: money("amount").notNull(),
  paid: money("paid").notNull().default(0),
  etimsRef: text("etims_ref"),
  /** open | paid */
  status: text("status").notNull().default("open"),
  createdAt: createdAt(),
});

export const payments = pgTable("payments", {
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull().references(() => invoices.id),
  paidOn: date("paid_on", { mode: "string" }).notNull(),
  amount: money("amount").notNull(),
  method: text("method").notNull(), // bank | mpesa
  ref: text("ref"),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

export const bills = pgTable("bills", {
  id: serial("id").primaryKey(),
  billNo: text("bill_no").notNull(),
  supplierId: integer("supplier_id").notNull().references(() => suppliers.id),
  /** packaging | freight | transport | broker | utilities | other */
  kind: text("kind").notNull().default("other"),
  issuedOn: date("issued_on", { mode: "string" }).notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  currency: text("currency").notNull().default("KES"),
  amount: money("amount").notNull(),
  etimsNo: text("etims_no"),
  /** draft | approved | paid */
  status: text("status").notNull().default("draft"),
  poId: integer("po_id").references(() => purchaseOrders.id),
  approvedBy: text("approved_by"),
  createdAt: createdAt(),
});

export const employees = pgTable("employees", {
  id: serial("id").primaryKey(),
  staffNo: text("staff_no").notNull().unique(),
  name: text("name").notNull(),
  /** permanent | contract | casual */
  kind: text("kind").notNull(),
  department: text("department").notNull(),
  jobTitle: text("job_title"),
  /** monthly | daily */
  payBasis: text("pay_basis").notNull(),
  /** KES per month or per day. */
  rate: money("rate").notNull(),
  /** bank | mpesa */
  payMethod: text("pay_method").notNull().default("bank"),
  phone: text("phone"),
  startedOn: date("started_on", { mode: "string" }),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/** Daily muster: who worked, which shift, on which shop order. */
export const muster = pgTable(
  "muster",
  {
    id: serial("id").primaryKey(),
    workDate: date("work_date", { mode: "string" }).notNull(),
    shift: text("shift").notNull().default("day"), // day | night
    employeeId: integer("employee_id").notNull().references(() => employees.id),
    shopOrderId: integer("shop_order_id").references(() => shopOrders.id, { onDelete: "set null" }),
    days: numeric("days", { precision: 4, scale: 2, mode: "number" }).notNull().default(1),
    by: text("by").notNull(),
  },
  (t) => [uniqueIndex("muster_key").on(t.workDate, t.shift, t.employeeId)],
);

export const vacancies = pgTable("vacancies", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  department: text("department").notNull(),
  status: text("status").notNull().default("open"), // open | closed
  openedOn: date("opened_on", { mode: "string" }).notNull(),
});

export const applicants = pgTable("applicants", {
  id: serial("id").primaryKey(),
  vacancyId: integer("vacancy_id").notNull().references(() => vacancies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  phone: text("phone"),
  /** applied | screened | interview | offer | hired | rejected */
  stage: text("stage").notNull().default("applied"),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const leads = pgTable("leads", {
  id: serial("id").primaryKey(),
  company: text("company").notNull(),
  contact: text("contact"),
  country: text("country"),
  email: text("email"),
  /** trade_fair | website | voice_agent | referral */
  source: text("source").notNull(),
  /** new | contacted | sampling | quoted | won | lost */
  stage: text("stage").notNull().default("new"),
  owner: text("owner"),
  estKgMonth: kg("est_kg_month"),
  estValue: money("est_value"),
  nextStep: text("next_step"),
  nextOn: date("next_on", { mode: "string" }),
  customerId: integer("customer_id").references(() => customers.id),
  createdAt: createdAt(),
});

export const complianceItems = pgTable(
  "compliance_items",
  {
    id: serial("id").primaryKey(),
    period: text("period").notNull(), // YYYY-MM
    code: text("code").notNull(),
    title: text("title").notNull(),
    authority: text("authority").notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    status: text("status").notNull().default("open"), // open | done
    doneOn: date("done_on", { mode: "string" }),
    doneBy: text("done_by"),
    ref: text("ref"),
  },
  (t) => [uniqueIndex("compliance_key").on(t.period, t.code)],
);

/**
 * Blended tea kept back from an order (a "blend balancer") so the next run of
 * the same blend can be matched to it. Its sources say which purchases it holds.
 */
export const blendBalances = pgTable("blend_balances", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  blendId: integer("blend_id").notNull().references(() => blends.id),
  orderId: integer("order_id").references(() => orders.id),
  shipmentId: integer("shipment_id").references(() => shipments.id),
  kg: kg("kg").notNull(),
  remainingKg: kg("remaining_kg").notNull(),
  costPerKg: money("cost_per_kg").notNull(),
  location: text("location"),
  notes: text("notes"),
  createdOn: date("created_on", { mode: "string" }).notNull(),
  by: text("by").notNull(),
});

export const blendBalanceSources = pgTable("blend_balance_sources", {
  id: serial("id").primaryKey(),
  balanceId: integer("balance_id").notNull().references(() => blendBalances.id, { onDelete: "cascade" }),
  lotId: integer("lot_id").notNull().references(() => lots.id),
  standardId: integer("standard_id").references(() => teaStandards.id),
  kg: kg("kg").notNull(),
});

/** Someone asking to become a customer, from the public sign-up page. */
export interface ScreeningHit {
  kind: string;
  value: string;
  reason: string;
}

export const customerApplications = pgTable("customer_applications", {
  id: serial("id").primaryKey(),
  /** Secret part of the applicant's own page; never shown to anyone else. */
  token: text("token").notNull().unique(),
  company: text("company").notNull(),
  contact: text("contact").notNull(),
  country: text("country"),
  phone: text("phone"),
  email: text("email").notNull(),
  expectedKgMonth: kg("expected_kg_month"),
  products: text("products"),
  /** pending | held | approved | rejected. "held" is never shown to the applicant. */
  status: text("status").notNull().default("pending"),
  screening: jsonb("screening").$type<ScreeningHit[]>().notNull().default([]),
  /** Answers the voice agent collected, plus answeredAt. */
  qualification: jsonb("qualification").$type<Record<string, unknown>>().notNull().default({}),
  reviewNote: text("review_note"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  customerId: integer("customer_id").references(() => customers.id),
  createdAt: createdAt(),
});

/** Who must not be let in quietly: competitors, people fishing for prices or recipes. */
export const screeningList = pgTable("screening_list", {
  id: serial("id").primaryKey(),
  /** competitor | info_seeker | domain | company | phone | email */
  kind: text("kind").notNull(),
  value: text("value").notNull(),
  reason: text("reason").notNull(),
  addedBy: text("added_by").notNull(),
  createdAt: createdAt(),
});

/** A customer's own login to the portal. Separate from staff users. */
export const customerUsers = pgTable("customer_users", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  mustChangePassword: boolean("must_change_password").notNull().default(true),
  sessionVersion: integer("session_version").notNull().default(1),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/* ---------- QuickBooks Online (read-only mirror) ---------- */

/** The one QuickBooks connection. Tokens are sealed with a key derived from SESSION_SECRET. */
export const qboConnection = pgTable("qbo_connection", {
  id: serial("id").primaryKey(),
  /** sample (built from the ERP's own books, no Intuit account) | live */
  mode: text("mode").notNull().default("sample"),
  realmId: text("realm_id"),
  accessTokenEnc: text("access_token_enc"),
  refreshTokenEnc: text("refresh_token_enc"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  connectedBy: text("connected_by"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: createdAt(),
});

/** Invoices, bills, payments, customers and vendors as QuickBooks last reported them. */
export const qboRecords = pgTable(
  "qbo_records",
  {
    id: serial("id").primaryKey(),
    /** customer | vendor | invoice | bill | payment | bill_payment */
    entity: text("entity").notNull(),
    qboId: text("qbo_id").notNull(),
    docNumber: text("doc_number"),
    name: text("name"),
    txnDate: date("txn_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    amount: money("amount").notNull().default(0),
    balance: money("balance").notNull().default(0),
    currency: text("currency").notNull().default("USD"),
    /** Home-currency units per one unit of the record's currency. */
    exchangeRate: numeric("exchange_rate", { precision: 18, scale: 8, mode: "number" }).notNull().default(1),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("qbo_records_entity_id").on(t.entity, t.qboId)],
);

/** Which QuickBooks customer is which ERP customer. */
export const qboCustomerMap = pgTable("qbo_customer_map", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull().unique().references(() => customers.id),
  qboCustomerId: text("qbo_customer_id").notNull().unique(),
  qboName: text("qbo_name").notNull(),
  /** auto (same name) | manual */
  how: text("how").notNull().default("auto"),
});

/**
 * A tea buyer's purchase. For an order it posts the lot at once; for stock it
 * waits for a director, and only approval posts the lot and its cost.
 */
export const purchaseRequests = pgTable("purchase_requests", {
  id: serial("id").primaryKey(),
  /** order | stock */
  purpose: text("purpose").notNull(),
  orderId: integer("order_id").references(() => orders.id),
  standardId: integer("standard_id").notNull().references(() => teaStandards.id),
  saleNo: text("sale_no"),
  saleDate: date("sale_date", { mode: "string" }).notNull(),
  broker: text("broker"),
  brokerLot: text("broker_lot"),
  garden: text("garden"),
  grade: text("grade"),
  kg: kg("kg").notNull(),
  pricePerKg: money("price_per_kg").notNull(),
  notes: text("notes"),
  /** posted (for an order) | pending | approved | rejected */
  status: text("status").notNull(),
  requestedBy: text("requested_by").notNull(),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  lotId: integer("lot_id").references(() => lots.id),
  createdAt: createdAt(),
});

/* ---------- warehouse: racks, pallets and stock counts ---------- */

export const warehouses = pgTable("warehouses", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/** A rack row: bays along it (1 at the aisle front), levels up it (1 is the floor). Forklift aisles run between rows. */
export const rackRows = pgTable(
  "rack_rows",
  {
    id: serial("id").primaryKey(),
    warehouseId: integer("warehouse_id").notNull().references(() => warehouses.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    bays: integer("bays").notNull(),
    levels: integer("levels").notNull(),
    /** Kept for one tea standard when set. */
    zoneStandardId: integer("zone_standard_id").references(() => teaStandards.id),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [uniqueIndex("rack_rows_label").on(t.warehouseId, t.label)],
);

/** One pallet at one position: a lot of tea, packaging, or packed finished goods. */
export const pallets = pgTable(
  "pallets",
  {
    id: serial("id").primaryKey(),
    rowId: integer("row_id").notNull().references(() => rackRows.id),
    bay: integer("bay").notNull(),
    level: integer("level").notNull(),
    /** lot | packaging | packed */
    kind: text("kind").notNull(),
    lotId: integer("lot_id").references(() => lots.id),
    itemId: integer("item_id").references(() => packagingItems.id),
    shopOrderId: integer("shop_order_id").references(() => shopOrders.id),
    /** Kg for tea and packed goods; units for packaging. */
    qty: numeric("qty", { precision: 14, scale: 3, mode: "number" }).notNull(),
    placedAt: createdAt(),
  },
  (t) => [uniqueIndex("pallets_position").on(t.rowId, t.bay, t.level), index("pallets_lot").on(t.lotId)],
);

/** Positions taken out of use (blocked: damaged beam) or held for an expected delivery (reserved). */
export const positionFlags = pgTable(
  "position_flags",
  {
    id: serial("id").primaryKey(),
    rowId: integer("row_id").notNull().references(() => rackRows.id, { onDelete: "cascade" }),
    bay: integer("bay").notNull(),
    level: integer("level").notNull(),
    state: text("state").notNull(),
    note: text("note"),
  },
  (t) => [uniqueIndex("position_flags_position").on(t.rowId, t.bay, t.level)],
);

export const palletMoves = pgTable("pallet_moves", {
  id: serial("id").primaryKey(),
  palletId: integer("pallet_id").notNull(),
  /** put_away | move | count | removed */
  kind: text("kind").notNull(),
  fromRowId: integer("from_row_id"),
  fromBay: integer("from_bay"),
  fromLevel: integer("from_level"),
  toRowId: integer("to_row_id"),
  toBay: integer("to_bay"),
  toLevel: integer("to_level"),
  reason: text("reason"),
  by: text("by").notNull(),
  createdAt: createdAt(),
});

export const stockCounts = pgTable("stock_counts", {
  id: serial("id").primaryKey(),
  warehouseId: integer("warehouse_id").notNull().references(() => warehouses.id),
  /** warehouse | row | positions */
  scope: text("scope").notNull(),
  rowId: integer("row_id").references(() => rackRows.id),
  /** open | submitted | approved | rejected */
  status: text("status").notNull().default("open"),
  startedBy: text("started_by").notNull(),
  submittedBy: text("submitted_by"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  accuracyPct: numeric("accuracy_pct", { precision: 5, scale: 1, mode: "number" }),
  createdAt: createdAt(),
});

export const stockCountLines = pgTable(
  "stock_count_lines",
  {
    id: serial("id").primaryKey(),
    countId: integer("count_id").notNull().references(() => stockCounts.id, { onDelete: "cascade" }),
    rowId: integer("row_id").notNull(),
    bay: integer("bay").notNull(),
    level: integer("level").notNull(),
    expectedPalletId: integer("expected_pallet_id"),
    expectedLotId: integer("expected_lot_id"),
    expectedKg: numeric("expected_kg", { precision: 14, scale: 3, mode: "number" }),
    counted: boolean("counted").notNull().default(false),
    countedEmpty: boolean("counted_empty").notNull().default(false),
    countedLotId: integer("counted_lot_id"),
    countedKg: numeric("counted_kg", { precision: 14, scale: 3, mode: "number" }),
    discrepancy: text("discrepancy"),
    countedBy: text("counted_by"),
  },
  (t) => [index("stock_count_lines_count").on(t.countId)],
);
