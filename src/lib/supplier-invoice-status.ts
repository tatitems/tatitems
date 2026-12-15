/** Statuts d'une facture fournisseur (SFD 7.4) : une facture en écart ne se paie qu'après validation. */
export const INVOICE_STATUS = {
  pending: { label: "Écart à valider", tone: "badge-accent" },
  approved: { label: "Bon à payer", tone: "badge-ok" },
  cancelled: { label: "Annulée", tone: "" },
} as const;
export type InvoiceStatus = keyof typeof INVOICE_STATUS;
export const isInvoiceStatus = (s: string): s is InvoiceStatus => s in INVOICE_STATUS;
