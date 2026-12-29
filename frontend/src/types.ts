export type Currency = "ARS" | "USD";
export type ExpenseSource = "manual" | "import_pdf" | "bank_import" | "mercadopago" | "cash" | "transfer" | "other";
export type SharedScope = "all" | "shared" | "personal";

export type Category = {
  id: number;
  name: string;
  color: string;
  icon: string;
  subcategories?: Subcategory[];
};

export type Subcategory = {
  id: number;
  category_id: number;
  name: string;
  is_system?: boolean;
};

export type User = {
  id: number;
  email: string;
  display_name: string;
  role?: string;
  consumption_count?: number;
};

export type HomeGroup = {
  id: number;
  name: string;
};

export type MercadoPagoIntegration = {
  user_id: number;
  connected: boolean;
  enabled: boolean;
  fund_role: "personal" | "fondo_comun";
  mp_user_id: string | null;
  mp_nickname: string | null;
  mp_site_id: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_sync_error: string | null;
  last_report_file_name: string | null;
  last_sync_started_at: string | null;
  last_sync_completed_at: string | null;
  last_sync_begin_date: string | null;
  last_sync_end_date: string | null;
  last_sync_imported: number | null;
  last_sync_ignored: number | null;
  last_sync_duplicates: number | null;
  updated_at: string | null;
};

export type FundMpIncome = {
  assignment_id: number;
  earning_id: number;
  date: string;
  description: string;
  amount_ars: string;
  classification: "pending" | "contribution" | "excluded";
  contributor_user_id: number | null;
  contributor_name: string | null;
  stable_origin_id: string | null;
  payer_name: string | null;
  payer_document_suffix: string | null;
  payment_method_type: string | null;
  can_remember_origin: boolean;
  integration_id: number;
  account_user_id: number | null;
  account_name: string | null;
  assignment_source: "manual" | "rule" | "payer_name" | null;
  legacy_refund: boolean;
};

export type FundMpPersonalOutflow = {
  expense_id: number;
  date: string;
  description: string;
  amount_ars: string;
  account_user_id: number;
  account_name: string | null;
};

export type FundMpActivity = {
  incomes: FundMpIncome[];
  personal_outflows: FundMpPersonalOutflow[];
};

export type FundSummary = {
  period: string;
  activated: boolean;
  status: "abierto" | "pendiente_aprobacion" | "cerrado" | "desactualizado";
  members?: Array<{ user_id: number; display_name: string }>;
  config?: {
    source_period: string;
    inherited: boolean;
    monthly_amount: string;
    shares: Array<{ user_id: number; percentage: string }>;
  };
  opening_balance?: { start_date: string; amount: string } | null;
  totals?: {
    configured_fund: string;
    shared_expenses: string;
    financing_base: string;
    surplus_or_excess: string;
    agreed_opening_balance: string;
    agreed_balance: string;
    verified_balance: string;
    difference: string;
    personal_outflows: string;
    personal_to_repay: string;
  };
  positions?: Array<{
    user_id: number;
    display_name: string;
    percentage: string;
    quota: string;
    base_quota: string;
    extra_quota: string;
    direct_paid: string;
    contributed: string;
    fund_deposits: string;
    reimbursements_sent: string;
    reimbursements_received: string;
    personal_outflow: string;
    personal_repaid: string;
    personal_to_repay: string;
    economic_contribution: string;
    outstanding: string;
    to_receive: string;
  }>;
  plan?: Array<{
    from_user_id: number;
    from_name: string;
    to_kind: "person" | "fund";
    to_user_id: number | null;
    to_name: string;
    amount: string;
    reason?: "personal_mp_outflow";
  }>;
  approvals?: Array<{ user_id: number; display_name: string; approved: boolean; approved_at: string | null }>;
  alerts: string[];
  movements?: Array<{ id: number | string; kind: string; date: string; label: string; amount: string; note?: string | null; from_user_id?: number | null; to_user_id?: number | null; editable: boolean }>;
  mp_contributions: FundMpIncome[];
  mp_personal_outflows?: FundMpPersonalOutflow[];
  mp_integrations: Array<{ id: number; user_id: number; display_name: string | null; fund_role: "personal" | "fondo_comun"; nickname: string | null; enabled: boolean }>;
};

export type FundSeriesRow = {
  period: string;
  configured_fund: string;
  shared_expenses: string;
  surplus_or_excess: string;
  agreed_balance: string;
  verified_balance: string;
};

export type MercadoPagoSyncAccepted = {
  status: "running";
};

export type Expense = {
  id: number;
  date: string;
  description: string;
  category_id: number | null;
  subcategory_id?: number | null;
  paid_by_user_id: number;
  uploaded_by_user_id: number;
  source: ExpenseSource;
  card_network?: string | null;
  deleted_at?: string | null;
  currency: Currency;
  original_amount: string;
  amount_ars: string;
  notes?: string | null;
  is_recurring?: boolean;
  is_shared: boolean;
};

export type DashboardSummary = {
  total_ars: string;
  by_category: Array<{ name: string; amount_ars: string }>;
  by_user: Array<{ user_id: number; amount_ars: string }>;
  trend: Array<{ period: string; amount_ars: string }>;
  monthly_by_category: Array<Record<string, string>>;
  monthly_category_by_payer: Array<{
    period: string;
    categories: Array<{
      name: string;
      total_amount_ars: string;
      by_user: Array<{ user_id: number; amount_ars: string }>;
    }>;
  }>;
  cumulative_by_category: Array<Record<string, string>>;
  card_statement_periods?: string[];
  fx_rate?: {
    from_currency: Currency;
    to_currency: Currency;
    rate: string;
    source: string;
    date: string | null;
    is_fallback: boolean;
  } | null;
  recurring_preview: Array<{
    description: string;
    category?: string | null;
    subcategory?: string | null;
    last_period?: string | null;
    last_amount?: string;
    monthly_average?: string;
    expected_amount: string;
    accumulated_amount?: string;
    annualized_amount?: string;
    currency: Currency;
    cadence: string;
    warning?: string | null;
    items?: Array<{ date: string; description: string; amount: string; amount_ars: string; currency: Currency }>;
  }>;
};

export type ImportLine = {
  id: number;
  date: string;
  description: string;
  cardholder_name: string | null;
  coupon: string | null;
  kind:
    | "purchase"
    | "refund"
    | "payment"
    | "tax"
    | "fee"
    | "adjustment"
    | "debit_purchase"
    | "cash_withdrawal"
    | "card_payment"
    | "transfer"
    | "income"
    | "reimbursement"
    | "previous_payment";
  currency: Currency;
  original_amount: string;
  suggested_category_id: number | null;
  suggested_subcategory_id: number | null;
  suggested_recurring: boolean;
  suggested_shared: boolean;
  notes?: string | null;
  status: string;
  duplicate_status: "new" | "previously_parsed" | "already_committed" | "deleted";
};

export type ImportBatch = {
  id: number;
  filename: string;
  source_type: string;
  uploaded_by_user_id: number;
  statement_account: string | null;
  period_label: string | null;
  statement_period: string | null;
  card_network: string | null;
  owner_name?: string | null;
  default_paid_by_user_id?: number | null;
  fx_rate_ars_per_usd: string | null;
  status: string;
  created_at: string | null;
  paid_by_user_ids: number[];
  lines: ImportLine[];
};

export type ImportCoverageBatch = Pick<ImportBatch, "id" | "filename" | "source_type" | "uploaded_by_user_id" | "card_network" | "fx_rate_ars_per_usd" | "status" | "created_at" | "paid_by_user_ids"> & {
  periods: string[];
};

export type CashWalletSummary = {
  balances: Array<{ user_id: number; currency: Currency; balance: string }>;
  entries: Array<{ id: number; user_id: number; date: string; description: string; currency: Currency; amount: string }>;
};

export type AuditLog = {
  id: number;
  actor_user_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  description: string;
  currency: Currency | null;
  amount: string | null;
  created_at: string;
};

export type ReceiptImport = {
  id: number;
  expense_id: number | null;
  category_id: number | null;
  filename: string;
  status: "parsed" | "parsed_llm" | "reviewed" | "associated" | "ocr_no_items" | "uploaded_pending_ocr" | "uploaded_unsupported" | string;
  created_at: string;
  parsed_total: string | null;
  items: ReceiptItem[];
};

export type ReceiptItem = {
  id: number;
  description: string;
  subcategory_id: number | null;
  suggested_subcategory_name: string | null;
  quantity: string | null;
  unit_price: string | null;
  total_amount: string;
  status: "accepted" | "rejected" | string;
};
