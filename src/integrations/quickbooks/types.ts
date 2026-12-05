/** One QuickBooks record, normalised. Amounts in the record's currency; exchangeRate converts to the home currency (USD). */
export interface QboRow {
  entity: "customer" | "vendor" | "invoice" | "bill" | "payment" | "bill_payment";
  qboId: string;
  docNumber?: string | null;
  name?: string | null;
  txnDate?: string | null;
  dueDate?: string | null;
  amount: number;
  balance: number;
  currency: string;
  exchangeRate: number;
  data: Record<string, unknown>;
}

export interface AgedRow {
  name: string;
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90plus: number;
  total: number;
}

/** Where QuickBooks data comes from: the sample (the ERP's own books) or a live company. */
export interface QboSource {
  mode: "sample" | "live";
  customers(): Promise<QboRow[]>;
  vendors(): Promise<QboRow[]>;
  invoices(): Promise<QboRow[]>;
  bills(): Promise<QboRow[]>;
  payments(): Promise<QboRow[]>;
  billPayments(): Promise<QboRow[]>;
  agedReceivables(): Promise<AgedRow[]>;
  agedPayables(): Promise<AgedRow[]>;
}
