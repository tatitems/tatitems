import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ------------------------------------------------------------------ */
/* Connexion (tables attendues par Better Auth + plugin twoFactor)     */
/* ------------------------------------------------------------------ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  twoFactorEnabled: boolean("two_factor_enabled").default(false),
  /** Un compte n'est jamais supprimé : il est désactivé (SFD 13). */
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: ts("locked_until"),
  },
  (t) => [index("two_factor_user_idx").on(t.userId), index("two_factor_secret_idx").on(t.secret)],
);

/* ------------------------------------------------------------------ */
/* Rôles et permissions (SFD module 11)                                */
/* ------------------------------------------------------------------ */

export const role = pgTable("role", {
  id: text("id").primaryKey(), // code lisible : admin, direction, commercial…
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /** Rôle livré avec le TMS : modifiable, mais pas supprimable. */
  system: boolean("system").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const rolePermission = pgTable(
  "role_permission",
  {
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
    module: text("module").notNull(),
    action: text("action").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.module, t.action] })],
);

export const userRole = pgTable(
  "user_role",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

/* ------------------------------------------------------------------ */
/* Paramètres (SFD module 13)                                          */
/* ------------------------------------------------------------------ */

/** Une seule ligne (id = 1) : identité légale de TATI, reprise sur les documents. */
export const companySettings = pgTable("company_settings", {
  id: integer("id").primaryKey().default(1),
  legalName: text("legal_name").notNull().default("TATI"),
  tradeName: text("trade_name").notNull().default("TATI"),
  address: text("address").notNull().default(""),
  city: text("city").notNull().default("Rabat"),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  website: text("website").notNull().default(""),
  ice: text("ice").notNull().default(""),
  taxId: text("tax_id").notNull().default(""), // IF
  tradeRegister: text("trade_register").notNull().default(""), // RC
  professionalTax: text("professional_tax").notNull().default(""), // TP
  cnss: text("cnss").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  rib: text("rib").notNull().default(""),
  baseCurrency: text("base_currency").notNull().default("MAD"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const taxRate = pgTable("tax_rate", {
  id: text("id").primaryKey(), // ex. TVA20
  label: text("label").notNull(),
  rate: numeric("rate", { precision: 5, scale: 2 }).notNull(), // en %
  isDefault: boolean("is_default").notNull().default(false),
  active: boolean("active").notNull().default(true),
});

export const currency = pgTable("currency", {
  code: text("code").primaryKey(), // ISO 4217
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
});

/** Taux saisi à la date de la facture fournisseur (décision Q11) ; historique conservé. */
export const exchangeRate = pgTable(
  "exchange_rate",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    currency: text("currency")
      .notNull()
      .references(() => currency.code),
    day: date("day").notNull(),
    rateToMad: numeric("rate_to_mad", { precision: 14, scale: 6 }).notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("exchange_rate_currency_day").on(t.currency, t.day)],
);

export const fiscalYear = pgTable("fiscal_year", {
  year: integer("year").primaryKey(),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  closed: boolean("closed").notNull().default(false),
});

/** Numérotation par type de document et par exercice : FAC-2027-00001 (décision Q6). */
export const documentType = pgTable("document_type", {
  code: text("code").primaryKey(), // FAC, AV, DEV, BC, BL, BCF, REC…
  label: text("label").notNull(),
  prefix: text("prefix").notNull(),
  padding: integer("padding").notNull().default(5),
});

export const documentSequence = pgTable(
  "document_sequence",
  {
    documentType: text("document_type")
      .notNull()
      .references(() => documentType.code),
    year: integer("year").notNull(),
    lastNumber: integer("last_number").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.documentType, t.year] })],
);

export const warehouse = pgTable("warehouse", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  /** Dépôt Quarantaine : stock jamais disponible à la vente (SFD 5.2). */
  quarantine: boolean("quarantine").notNull().default(false),
  active: boolean("active").notNull().default(true),
});

export const unit = pgTable("unit", {
  code: text("code").primaryKey(),
  label: text("label").notNull(),
  active: boolean("active").notNull().default(true),
});

export const paymentMethod = pgTable("payment_method", {
  code: text("code").primaryKey(),
  label: text("label").notNull(),
  active: boolean("active").notNull().default(true),
});

/** Seuils de validation (montant d'achat, remise maximale, paiement fournisseur…). */
export const approvalThreshold = pgTable("approval_threshold", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  value: numeric("value", { precision: 14, scale: 2 }).notNull(),
  unit: text("unit").notNull(), // MAD ou %
});

/* ------------------------------------------------------------------ */
/* Catalogue (SFD module 02)                                           */
/* ------------------------------------------------------------------ */

/** Familles et sous-familles (2 niveaux), configurables (SFD 4.2). */
export const category = pgTable(
  "category",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    parentId: integer("parent_id").references((): AnyPgColumn => category.id),
    active: boolean("active").notNull().default(true),
  },
  (t) => [unique("category_parent_name").on(t.parentId, t.name).nullsNotDistinct()],
);

export const brand = pgTable("brand", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  active: boolean("active").notNull().default(true),
});

export const product = pgTable(
  "product",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    designation: text("designation").notNull(),
    categoryId: integer("category_id").references(() => category.id),
    brandId: integer("brand_id").references(() => brand.id),
    manufacturerRef: text("manufacturer_ref").notNull().default(""),
    description: text("description").notNull().default(""),
    barcode: text("barcode").notNull().default(""),
    unitCode: text("unit_code")
      .notNull()
      .references(() => unit.code),
    /** Dernier coût d'acquisition en MAD, frais d'approche inclus. Masqué sans le droit « coûts ». */
    purchasePrice: numeric("purchase_price", { precision: 14, scale: 4 }),
    /** Coût moyen unitaire pondéré (Q3), recalculé à chaque entrée valorisée. */
    avgCost: numeric("avg_cost", { precision: 14, scale: 4 }),
    salePrice: numeric("sale_price", { precision: 14, scale: 2 }).notNull().default("0"),
    taxRateId: text("tax_rate_id")
      .notNull()
      .references(() => taxRate.id),
    minStock: numeric("min_stock", { precision: 14, scale: 3 }).notNull().default("0"),
    maxStock: numeric("max_stock", { precision: 14, scale: 3 }),
    defaultWarehouse: text("default_warehouse").references(() => warehouse.code),
    defaultLocation: text("default_location").notNull().default(""),
    /** none | lot | serial (SFD 5.5) */
    tracking: text("tracking").notNull().default("none"),
    expiryManaged: boolean("expiry_managed").notNull().default(false),
    /** Kit (Q9) : pack défini par ses composants, sans stock propre. */
    isKit: boolean("is_kit").notNull().default(false),
    customMade: boolean("custom_made").notNull().default(false),
    regNumber: text("reg_number").notNull().default(""),
    regDate: date("reg_date"),
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("product_designation").on(t.designation), index("product_category").on(t.categoryId)],
);

/** Photos et documents (fiche technique, notice, certificat) d'un produit. */
export const productFile = pgTable(
  "product_file",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // photo | document
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [index("product_file_product").on(t.productId)],
);

/** Historique des prix d'achat et de vente (SFD 4.3). */
export const productPriceHistory = pgTable(
  "product_price_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // purchase | sale
    oldPrice: numeric("old_price", { precision: 14, scale: 4 }),
    newPrice: numeric("new_price", { precision: 14, scale: 4 }),
    at: ts("at").notNull().defaultNow(),
    userName: text("user_name"),
  },
  (t) => [index("product_price_history_product").on(t.productId, t.at)],
);

/* ------------------------------------------------------------------ */
/* Fournisseurs (SFD 7.1)                                              */
/* ------------------------------------------------------------------ */

export const supplier = pgTable(
  "supplier",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(), // FRS-0001
    tradeName: text("trade_name").notNull(),
    legalName: text("legal_name").notNull().default(""),
    country: text("country").notNull().default("MA"), // ISO 3166-1 alpha-2
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    website: text("website").notNull().default(""),
    contactName: text("contact_name").notNull().default(""),
    contactPhone: text("contact_phone").notNull().default(""),
    contactEmail: text("contact_email").notNull().default(""),
    // Identifiants légaux, si fournisseur marocain
    ice: text("ice").notNull().default(""),
    taxId: text("tax_id").notNull().default(""), // IF
    rc: text("rc").notNull().default(""),
    paymentTerms: text("payment_terms").notNull().default(""), // ex. 30 % à la commande, solde à l'expédition
    paymentDays: integer("payment_days"),
    currency: text("currency")
      .notNull()
      .default("MAD")
      .references(() => currency.code),
    bankName: text("bank_name").notNull().default(""),
    iban: text("iban").notNull().default(""), // IBAN ou RIB
    swift: text("swift").notNull().default(""),
    docLanguage: text("doc_language").notNull().default("fr"), // fr | en (Q12)
    leadTimeDays: integer("lead_time_days"),
    notes: text("notes").notNull().default(""),
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("supplier_trade_name").on(t.tradeName)],
);

/** Contrats, certificats du fabricant, autres documents d'un fournisseur. */
export const supplierFile = pgTable(
  "supplier_file",
  {
    id: text("id").primaryKey(),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplier.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // photo | document
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [index("supplier_file_supplier").on(t.supplierId)],
);

/* ------------------------------------------------------------------ */
/* Stock et mouvements (SFD modules 03 et 04)                          */
/* ------------------------------------------------------------------ */

/** Lot ou numéro de série d'un produit suivi (SFD 5.5). */
export const stockLot = pgTable(
  "stock_lot",
  {
    id: serial("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    number: text("number").notNull(),
    kind: text("kind").notNull(), // lot | serial
    mfgDate: date("mfg_date"),
    expiryDate: date("expiry_date"),
    receivedDate: date("received_date"),
    supplierId: text("supplier_id").references(() => supplier.id),
    /** Lot bloqué (rappel fabricant) : ni vente ni livraison. */
    blocked: boolean("blocked").notNull().default(false),
    blockReason: text("block_reason").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("stock_lot_product_number").on(t.productId, t.number), index("stock_lot_expiry").on(t.expiryDate)],
);

/**
 * Quantités par produit, dépôt, emplacement et lot. Ne change QUE par un mouvement (SFD 5.3) :
 * seules les fonctions de lib/stock-moves.ts écrivent dans cette table.
 */
export const stockBalance = pgTable(
  "stock_balance",
  {
    id: serial("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    warehouse: text("warehouse")
      .notNull()
      .references(() => warehouse.code),
    location: text("location").notNull().default(""),
    lotId: integer("lot_id").references(() => stockLot.id),
    qty: numeric("qty", { precision: 14, scale: 3 }).notNull().default("0"),
    reserved: numeric("reserved", { precision: 14, scale: 3 }).notNull().default("0"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("stock_balance_key").on(t.productId, t.warehouse, t.location, t.lotId).nullsNotDistinct(),
    index("stock_balance_warehouse").on(t.warehouse),
  ],
);

/** Mouvement de stock historisé (SFD 6). Jamais supprimé : on crée un contre-mouvement. */
export const stockMovement = pgTable(
  "stock_movement",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    number: text("number").notNull().unique(), // MVT-2026-00001
    type: text("type").notNull(), // voir lib/stock-types.ts
    /** pending : attend la validation d'un responsable ; in_transit : transfert envoyé, pas encore reçu. */
    status: text("status").notNull(), // pending | validated | in_transit | rejected
    at: ts("at").notNull().defaultNow(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    lotId: integer("lot_id").references(() => stockLot.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    fromWarehouse: text("from_warehouse").references(() => warehouse.code),
    fromLocation: text("from_location").notNull().default(""),
    toWarehouse: text("to_warehouse").references(() => warehouse.code),
    toLocation: text("to_location").notNull().default(""),
    /** Coût unitaire au moment du mouvement (MAD). */
    unitCost: numeric("unit_cost", { precision: 14, scale: 4 }),
    docRef: text("doc_ref").notNull().default(""),
    reason: text("reason").notNull().default(""),
    comment: text("comment").notNull().default(""),
    allowNegative: boolean("allow_negative").notNull().default(false),
    reversalOf: integer("reversal_of"),
    reversedBy: integer("reversed_by"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    approvedBy: text("approved_by").references(() => user.id, { onDelete: "set null" }),
    approvedByName: text("approved_by_name"),
    approvedAt: ts("approved_at"),
    receivedAt: ts("received_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("stock_movement_product").on(t.productId, t.at),
    index("stock_movement_status").on(t.status),
    index("stock_movement_at").on(t.at),
  ],
);

/** Composition d'un kit (Q9) : le kit n'a pas de stock propre, ses composants si. */
export const kitComponent = pgTable(
  "kit_component",
  {
    kitId: text("kit_id")
      .notNull()
      .references(() => product.id, { onDelete: "cascade" }),
    componentId: text("component_id")
      .notNull()
      .references(() => product.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.kitId, t.componentId] })],
);

/** Inventaire physique d'un dépôt (SFD 5.1) : mouvements du dépôt bloqués pendant le comptage (SFD 6). */
export const inventory = pgTable(
  "inventory",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // INV-2026-00001
    warehouse: text("warehouse")
      .notNull()
      .references(() => warehouse.code),
    status: text("status").notNull(), // counting | validated | cancelled
    note: text("note").notNull().default(""),
    startedAt: ts("started_at").notNull().defaultNow(),
    startedBy: text("started_by").references(() => user.id, { onDelete: "set null" }),
    startedByName: text("started_by_name").notNull(),
    closedAt: ts("closed_at"),
    closedByName: text("closed_by_name"),
  },
  (t) => [index("inventory_status").on(t.status, t.warehouse)],
);

export const inventoryLine = pgTable(
  "inventory_line",
  {
    id: serial("id").primaryKey(),
    inventoryId: integer("inventory_id")
      .notNull()
      .references(() => inventory.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    location: text("location").notNull().default(""),
    lotId: integer("lot_id").references(() => stockLot.id),
    /** Quantité en stock au lancement de l'inventaire. */
    expected: numeric("expected", { precision: 14, scale: 3 }).notNull(),
    counted: numeric("counted", { precision: 14, scale: 3 }),
    countedByName: text("counted_by_name"),
    countedAt: ts("counted_at"),
  },
  (t) => [unique("inventory_line_key").on(t.inventoryId, t.productId, t.location, t.lotId).nullsNotDistinct()],
);

/* ------------------------------------------------------------------ */
/* Achats (SFD 7)                                                      */
/* ------------------------------------------------------------------ */

/** Commande fournisseur (SFD 7.3). Montants dans la devise de la commande ; taux = MAD pour 1 unité de devise. */
export const purchaseOrder = pgTable(
  "purchase_order",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // BCF-2026-00001
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplier.id),
    /** draft | pending | approved | sent | partial | received | cancelled */
    status: text("status").notNull().default("draft"),
    orderDate: date("order_date").notNull(),
    expectedDate: date("expected_date"),
    currency: text("currency")
      .notNull()
      .references(() => currency.code),
    exchangeRate: numeric("exchange_rate", { precision: 14, scale: 6 }).notNull(),
    shippingCost: numeric("shipping_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    shippingTaxRate: numeric("shipping_tax_rate", { precision: 5, scale: 2 }).notNull().default("0"),
    totalHt: numeric("total_ht", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTax: numeric("total_tax", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTtc: numeric("total_ttc", { precision: 14, scale: 2 }).notNull().default("0"),
    /** Total HT converti en MAD : sert au seuil de validation par la direction. */
    totalHtMad: numeric("total_ht_mad", { precision: 14, scale: 2 }).notNull().default("0"),
    docLanguage: text("doc_language").notNull().default("fr"),
    deliveryWarehouse: text("delivery_warehouse").references(() => warehouse.code),
    paymentTerms: text("payment_terms").notNull().default(""),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    approvedByName: text("approved_by_name"),
    approvedAt: ts("approved_at"),
    sentAt: ts("sent_at"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("purchase_order_status").on(t.status), index("purchase_order_supplier").on(t.supplierId)],
);

export const purchaseOrderLine = pgTable(
  "purchase_order_line",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => purchaseOrder.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    /** Désignation figée à la commande (la fiche produit peut changer ensuite). */
    designation: text("designation").notNull(),
    supplierRef: text("supplier_ref").notNull().default(""),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 4 }).notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }).notNull(),
    lineHt: numeric("line_ht", { precision: 14, scale: 2 }).notNull(),
    receivedQty: numeric("received_qty", { precision: 14, scale: 3 }).notNull().default("0"),
  },
  (t) => [index("purchase_order_line_order").on(t.orderId)],
);

/** Réception d'une commande fournisseur (SFD 7.2) : contrôle, entrée en stock, non-conformes en Quarantaine. */
export const purchaseReceipt = pgTable(
  "purchase_receipt",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // BRF-2026-00001
    orderId: integer("order_id")
      .notNull()
      .references(() => purchaseOrder.id),
    warehouse: text("warehouse")
      .notNull()
      .references(() => warehouse.code),
    receivedDate: date("received_date").notNull(),
    /** N° du bon de livraison du fournisseur ou du transporteur. */
    deliveryNote: text("delivery_note").notNull().default(""),
    comment: text("comment").notNull().default(""),
    /** validated | cancelled */
    status: text("status").notNull().default("validated"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    cancelledAt: ts("cancelled_at"),
    cancelledByName: text("cancelled_by_name"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("purchase_receipt_order").on(t.orderId)],
);

export const purchaseReceiptLine = pgTable(
  "purchase_receipt_line",
  {
    id: serial("id").primaryKey(),
    receiptId: integer("receipt_id")
      .notNull()
      .references(() => purchaseReceipt.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => purchaseOrderLine.id),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    conforming: boolean("conforming").notNull(),
    /** Motif de non-conformité (emballage, date, quantité…). */
    issue: text("issue").notNull().default(""),
    lotId: integer("lot_id").references(() => stockLot.id),
    location: text("location").notNull().default(""),
    /** Coût d'entrée unitaire en MAD : prix net converti, transport de la commande réparti. */
    unitCostMad: numeric("unit_cost_mad", { precision: 14, scale: 4 }).notNull(),
    movementId: bigint("movement_id", { mode: "number" }).references(() => stockMovement.id),
  },
  (t) => [index("purchase_receipt_line_receipt").on(t.receiptId), index("purchase_receipt_line_order_line").on(t.orderLineId)],
);

/**
 * Facture fournisseur (SFD 7.2, 7.4) rapprochée de sa commande et des réceptions.
 * Montants dans la devise de la commande ; taux du jour de la facture (Q11).
 */
export const supplierInvoice = pgTable(
  "supplier_invoice",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // FFR-2026-00001 (référence interne)
    supplierRef: text("supplier_ref").notNull(), // n° de facture du fournisseur
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplier.id),
    orderId: integer("order_id")
      .notNull()
      .references(() => purchaseOrder.id),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date"),
    currency: text("currency")
      .notNull()
      .references(() => currency.code),
    exchangeRate: numeric("exchange_rate", { precision: 14, scale: 6 }).notNull(),
    shippingCost: numeric("shipping_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    shippingTaxRate: numeric("shipping_tax_rate", { precision: 5, scale: 2 }).notNull().default("0"),
    totalHt: numeric("total_ht", { precision: 14, scale: 2 }).notNull(),
    totalTax: numeric("total_tax", { precision: 14, scale: 2 }).notNull(),
    totalTtc: numeric("total_ttc", { precision: 14, scale: 2 }).notNull(),
    totalTtcMad: numeric("total_ttc_mad", { precision: 14, scale: 2 }).notNull(),
    /** Écarts constatés au rapprochement (texte lisible, une ligne par écart). */
    gaps: text("gaps").notNull().default(""),
    /** pending (écart à valider) | approved (bon à payer) | cancelled */
    status: text("status").notNull(),
    approvedByName: text("approved_by_name"),
    approvedAt: ts("approved_at"),
    approvalNote: text("approval_note"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    fileKey: text("file_key"),
    fileName: text("file_name"),
    fileMime: text("file_mime"),
    fileSize: integer("file_size"),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("supplier_invoice_ref").on(t.supplierId, t.supplierRef), index("supplier_invoice_order").on(t.orderId), index("supplier_invoice_status").on(t.status)],
);

export const supplierInvoiceLine = pgTable(
  "supplier_invoice_line",
  {
    id: serial("id").primaryKey(),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => supplierInvoice.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => purchaseOrderLine.id),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 4 }).notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }).notNull(),
    lineHt: numeric("line_ht", { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [index("supplier_invoice_line_invoice").on(t.invoiceId), index("supplier_invoice_line_order_line").on(t.orderLineId)],
);

/**
 * Dossier d'import (SFD 7.5) : une ou plusieurs commandes, la déclaration en douane et les factures de frais
 * d'approche. À la clôture, les frais sont répartis sur les produits reçus et le coût du stock restant est recalculé.
 */
export const importFile = pgTable("import_file", {
  id: serial("id").primaryKey(),
  number: text("number").notNull().unique(), // DIM-2026-00001
  label: text("label").notNull(),
  customsNumber: text("customs_number").notNull().default(""), // n° de la déclaration (DUM)
  customsDate: date("customs_date"),
  /** value (prorata de la valeur, par défaut) | quantity */
  method: text("method").notNull().default("value"),
  /** open | closed (frais répartis) */
  status: text("status").notNull().default("open"),
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
  closedByName: text("closed_by_name"),
});

/** Une commande appartient au plus à un dossier. */
export const importFileOrder = pgTable("import_file_order", {
  orderId: integer("order_id")
    .primaryKey()
    .references(() => purchaseOrder.id),
  fileId: integer("file_id")
    .notNull()
    .references(() => importFile.id, { onDelete: "cascade" }),
});

/** Facture de frais d'approche, en MAD. La TVA récupérable est notée à part : elle n'entre pas dans le coût. */
export const importCost = pgTable(
  "import_cost",
  {
    id: serial("id").primaryKey(),
    fileId: integer("file_id")
      .notNull()
      .references(() => importFile.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    provider: text("provider").notNull().default(""),
    reference: text("reference").notNull().default(""),
    costDate: date("cost_date").notNull(),
    amountMad: numeric("amount_mad", { precision: 14, scale: 2 }).notNull(),
    taxMad: numeric("tax_mad", { precision: 14, scale: 2 }).notNull().default("0"),
    fileKey: text("file_key"),
    fileName: text("file_name"),
    fileMime: text("file_mime"),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("import_cost_file").on(t.fileId)],
);

/** Résultat de la répartition, ligne de commande par ligne de commande (figé à la clôture). */
export const importAllocation = pgTable(
  "import_allocation",
  {
    id: serial("id").primaryKey(),
    fileId: integer("file_id")
      .notNull()
      .references(() => importFile.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => purchaseOrderLine.id),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    /** Valeur reçue en MAD (prix converti + transport de la commande). */
    baseValue: numeric("base_value", { precision: 14, scale: 2 }).notNull(),
    share: numeric("share", { precision: 14, scale: 2 }).notNull(),
    unitExtra: numeric("unit_extra", { precision: 14, scale: 4 }).notNull(),
    /** Coût de revient unitaire en MAD : coût de réception + frais d'approche. */
    landedUnitCost: numeric("landed_unit_cost", { precision: 14, scale: 4 }).notNull(),
    /** Part des frais portée par le stock restant (le reste concerne des unités déjà sorties). */
    stockIncrease: numeric("stock_increase", { precision: 14, scale: 2 }).notNull(),
    prevPurchasePrice: numeric("prev_purchase_price", { precision: 14, scale: 4 }),
  },
  (t) => [index("import_allocation_file").on(t.fileId)],
);

/* ------------------------------------------------------------------ */
/* Charges (SFD module 06)                                             */
/* ------------------------------------------------------------------ */

export const expenseCategory = pgTable("expense_category", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  active: boolean("active").notNull().default(true),
});

/** Charge récurrente (loyer, abonnements) : une charge est générée pour chaque mois couvert. */
export const recurringExpense = pgTable("recurring_expense", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  categoryId: integer("category_id")
    .notNull()
    .references(() => expenseCategory.id),
  payee: text("payee").notNull().default(""),
  supplierId: text("supplier_id").references(() => supplier.id),
  amountHt: numeric("amount_ht", { precision: 14, scale: 2 }).notNull(),
  taxAmount: numeric("tax_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  paymentMethod: text("payment_method").references(() => paymentMethod.code),
  /** Jour du mois de la dépense (1 à 28) ; l'échéance est le même jour. */
  dayOfMonth: integer("day_of_month").notNull().default(1),
  startMonth: text("start_month").notNull(), // AAAA-MM
  endMonth: text("end_month"),
  active: boolean("active").notNull().default(true),
  comment: text("comment").notNull().default(""),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const expense = pgTable(
  "expense",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // DEP-2026-00001
    label: text("label").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => expenseCategory.id),
    payee: text("payee").notNull().default(""),
    supplierId: text("supplier_id").references(() => supplier.id),
    expenseDate: date("expense_date").notNull(),
    dueDate: date("due_date"),
    amountHt: numeric("amount_ht", { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric("tax_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    amountTtc: numeric("amount_ttc", { precision: 14, scale: 2 }).notNull(),
    paidAmount: numeric("paid_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    /** Moyen de paiement prévu. */
    paymentMethod: text("payment_method").references(() => paymentMethod.code),
    /** unpaid | partial | paid | cancelled */
    status: text("status").notNull().default("unpaid"),
    /** Espèces au-delà du plafond de déductibilité (Paramètres). */
    cashAlert: boolean("cash_alert").notNull().default(false),
    responsibleId: text("responsible_id").references(() => user.id, { onDelete: "set null" }),
    responsibleName: text("responsible_name").notNull(),
    comment: text("comment").notNull().default(""),
    fileKey: text("file_key"),
    fileName: text("file_name"),
    fileMime: text("file_mime"),
    recurringId: integer("recurring_id").references(() => recurringExpense.id),
    /** Mois couvert par une charge récurrente (AAAA-MM). */
    period: text("period"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("expense_by_date").on(t.expenseDate),
    index("expense_by_category").on(t.categoryId),
    index("expense_by_status").on(t.status),
    unique("expense_recurring_period").on(t.recurringId, t.period),
  ],
);

/** Règlement total ou partiel d'une charge. Le compte bancaire ou la caisse s'ajoutera en phase 6 (trésorerie). */
export const expensePayment = pgTable(
  "expense_payment",
  {
    id: serial("id").primaryKey(),
    expenseId: integer("expense_id")
      .notNull()
      .references(() => expense.id, { onDelete: "cascade" }),
    paidOn: date("paid_on").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    method: text("method")
      .notNull()
      .references(() => paymentMethod.code),
    reference: text("reference").notNull().default(""),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("expense_payment_expense").on(t.expenseId)],
);

/* ------------------------------------------------------------------ */
/* Clients (SFD 12.1, module CRM)                                      */
/* ------------------------------------------------------------------ */

/** Catégories de clients (SFD 12.1) ; la remise de la catégorie s'applique au prix de base (Q10). */
export const customerCategory = pgTable("customer_category", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  active: boolean("active").notNull().default(true),
});

export const customer = pgTable(
  "customer",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(), // CLI-0001
    name: text("name").notNull(), // nom ou raison sociale
    categoryId: integer("category_id").references(() => customerCategory.id),
    sector: text("sector").notNull().default(""),
    ice: text("ice").notNull().default(""),
    taxId: text("tax_id").notNull().default(""), // IF
    rc: text("rc").notNull().default(""),
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    contactName: text("contact_name").notNull().default(""),
    contactRole: text("contact_role").notNull().default(""),
    salesRepId: text("sales_rep_id").references(() => user.id, { onDelete: "set null" }),
    paymentTerms: text("payment_terms").notNull().default(""),
    paymentDays: integer("payment_days"),
    /** Plafond de crédit en MAD : alerte avant un nouveau devis si l'encours le dépasse. */
    creditLimit: numeric("credit_limit", { precision: 14, scale: 2 }),
    /** Remise propre au client ; sinon celle de sa catégorie. */
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }),
    notes: text("notes").notNull().default(""),
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("customer_name").on(t.name)],
);

/* ------------------------------------------------------------------ */
/* Ventes : devis (SFD 9.2)                                            */
/* ------------------------------------------------------------------ */

/** Une révision garde le numéro et passe à la version suivante ; l'ancienne version reste consultable. */
export const quote = pgTable(
  "quote",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull(), // DEV-2026-00001
    version: integer("version").notNull().default(1),
    previousId: integer("previous_id").references((): AnyPgColumn => quote.id),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    /** draft | pending | approved | sent | accepted | refused | revised | cancelled */
    status: text("status").notNull().default("draft"),
    quoteDate: date("quote_date").notNull(),
    validUntil: date("valid_until").notNull(),
    paymentTerms: text("payment_terms").notNull().default(""),
    deliveryTerms: text("delivery_terms").notNull().default(""),
    notes: text("notes").notNull().default(""),
    totalHt: numeric("total_ht", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTax: numeric("total_tax", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTtc: numeric("total_ttc", { precision: 14, scale: 2 }).notNull().default("0"),
    /** Remise la plus forte du devis : au-delà du seuil de Paramètres, la direction valide. */
    maxDiscount: numeric("max_discount", { precision: 5, scale: 2 }).notNull().default("0"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    approvedByName: text("approved_by_name"),
    approvedAt: ts("approved_at"),
    sentAt: ts("sent_at"),
    decidedAt: ts("decided_at"),
    closeReason: text("close_reason"),
  },
  (t) => [unique("quote_number_version").on(t.number, t.version), index("quote_customer").on(t.customerId), index("quote_status").on(t.status)],
);

export const quoteLine = pgTable(
  "quote_line",
  {
    id: serial("id").primaryKey(),
    quoteId: integer("quote_id")
      .notNull()
      .references(() => quote.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    designation: text("designation").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 4 }).notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }).notNull(),
    lineHt: numeric("line_ht", { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [index("quote_line_quote").on(t.quoteId)],
);

/* ------------------------------------------------------------------ */
/* Ventes : commandes clients (SFD 9.3, 9.5)                           */
/* ------------------------------------------------------------------ */

export const salesOrder = pgTable(
  "sales_order",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // BC-2026-00001
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    quoteId: integer("quote_id").references(() => quote.id),
    /** standard (stock) | custom (implant CPMH fabriqué pour un patient, Q7) */
    kind: text("kind").notNull().default("standard"),
    /** draft | pending | confirmed | preparing | partial | delivered | cancelled */
    status: text("status").notNull().default("draft"),
    orderDate: date("order_date").notNull(),
    expectedDate: date("expected_date"),
    paymentTerms: text("payment_terms").notNull().default(""),
    deliveryTerms: text("delivery_terms").notNull().default(""),
    notes: text("notes").notNull().default(""),
    totalHt: numeric("total_ht", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTax: numeric("total_tax", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTtc: numeric("total_ttc", { precision: 14, scale: 2 }).notNull().default("0"),
    maxDiscount: numeric("max_discount", { precision: 5, scale: 2 }).notNull().default("0"),
    /** Sur mesure : référence de cas du praticien. Aucune donnée de patient (Q8). */
    caseRef: text("case_ref").notNull().default(""),
    depositPct: numeric("deposit_pct", { precision: 5, scale: 2 }),
    /** none | deposit_pending | deposit_paid | in_production | balance_pending | ready (sur mesure uniquement) */
    customStage: text("custom_stage").notNull().default("none"),
    depositPaidAt: date("deposit_paid_at"),
    depositRef: text("deposit_ref").notNull().default(""),
    productionStartedAt: date("production_started_at"),
    productionDoneAt: date("production_done_at"),
    balancePaidAt: date("balance_paid_at"),
    balanceRef: text("balance_ref").notNull().default(""),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    approvedByName: text("approved_by_name"),
    approvedAt: ts("approved_at"),
    confirmedAt: ts("confirmed_at"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("sales_order_customer").on(t.customerId), index("sales_order_status").on(t.status)],
);

export const salesOrderLine = pgTable(
  "sales_order_line",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => salesOrder.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    designation: text("designation").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 4 }).notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }).notNull(),
    lineHt: numeric("line_ht", { precision: 14, scale: 2 }).notNull(),
    deliveredQty: numeric("delivered_qty", { precision: 14, scale: 3 }).notNull().default("0"),
  },
  (t) => [index("sales_order_line_order").on(t.orderId)],
);

/** Réservation : quantité mise de côté sur une ligne de stock précise ; seule la livraison la consomme (SFD 9.3). */
export const stockReservation = pgTable(
  "stock_reservation",
  {
    id: serial("id").primaryKey(),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => salesOrderLine.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    balanceId: integer("balance_id")
      .notNull()
      .references(() => stockBalance.id),
    qty: numeric("qty", { precision: 14, scale: 3 }).notNull(),
  },
  (t) => [index("stock_reservation_line").on(t.orderLineId)],
);

/* ------------------------------------------------------------------ */
/* Ventes : livraisons (SFD 9.4)                                       */
/* ------------------------------------------------------------------ */

/** Bon de livraison : c'est lui qui sort le stock. Une commande se livre en plusieurs fois. */
export const delivery = pgTable(
  "delivery",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // BL-2026-00001
    orderId: integer("order_id")
      .notNull()
      .references(() => salesOrder.id),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    /** delivered | cancelled */
    status: text("status").notNull().default("delivered"),
    deliveryDate: date("delivery_date").notNull(),
    notes: text("notes").notNull().default(""),
    /** Facture qui reprend ce bon (un bon n'est facturé qu'une fois). */
    invoiceId: integer("invoice_id").references((): AnyPgColumn => salesInvoice.id),
    /** Bon signé par le client (photo ou scan). */
    signedKey: text("signed_key"),
    signedName: text("signed_name"),
    signedMime: text("signed_mime"),
    signedSize: integer("signed_size"),
    signedAt: ts("signed_at"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("delivery_order").on(t.orderId), index("delivery_customer").on(t.customerId)],
);

/** Quantité livrée par ligne de commande. */
export const deliveryItem = pgTable(
  "delivery_item",
  {
    id: serial("id").primaryKey(),
    deliveryId: integer("delivery_id")
      .notNull()
      .references(() => delivery.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => salesOrderLine.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
  },
  (t) => [index("delivery_item_delivery").on(t.deliveryId)],
);

/** Ce qui sort physiquement : produit (composant d'un kit), lot ou série, dépôt, avec le mouvement de stock. */
export const deliveryPick = pgTable(
  "delivery_pick",
  {
    id: serial("id").primaryKey(),
    deliveryId: integer("delivery_id")
      .notNull()
      .references(() => delivery.id, { onDelete: "cascade" }),
    orderLineId: integer("order_line_id")
      .notNull()
      .references(() => salesOrderLine.id),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    lotId: integer("lot_id").references(() => stockLot.id),
    warehouse: text("warehouse").notNull(),
    location: text("location").notNull().default(""),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    movementId: bigint("movement_id", { mode: "number" }).references(() => stockMovement.id),
  },
  (t) => [index("delivery_pick_delivery").on(t.deliveryId)],
);

/* ------------------------------------------------------------------ */
/* Ventes : retours clients (SFD 9.6)                                  */
/* ------------------------------------------------------------------ */

/** Retour : entrée en Quarantaine, référencée au bon de livraison d'origine et au lot. */
export const customerReturn = pgTable(
  "customer_return",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // RET-2026-00001
    deliveryId: integer("delivery_id")
      .notNull()
      .references(() => delivery.id),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    /** received (en Quarantaine, à examiner) | accepted (avoir à émettre) | refused | cancelled */
    status: text("status").notNull().default("received"),
    returnDate: date("return_date").notNull(),
    reason: text("reason").notNull(),
    notes: text("notes").notNull().default(""),
    decidedByName: text("decided_by_name"),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("customer_return_delivery").on(t.deliveryId), index("customer_return_customer").on(t.customerId)],
);

export const customerReturnLine = pgTable(
  "customer_return_line",
  {
    id: serial("id").primaryKey(),
    returnId: integer("return_id")
      .notNull()
      .references(() => customerReturn.id, { onDelete: "cascade" }),
    pickId: integer("pick_id")
      .notNull()
      .references(() => deliveryPick.id),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    lotId: integer("lot_id").references(() => stockLot.id),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    movementId: bigint("movement_id", { mode: "number" }).references(() => stockMovement.id),
  },
  (t) => [index("customer_return_line_return").on(t.returnId)],
);

/* ------------------------------------------------------------------ */
/* Facturation clients (SFD 10)                                        */
/* ------------------------------------------------------------------ */

/**
 * Facture client ou facture pro forma. Un brouillon n'a pas de numéro définitif : le numéro FAC (ou PRO)
 * est attribué à la validation, sans trou (Q6). Une facture validée ne se modifie plus : on émet un avoir.
 */
export const salesInvoice = pgTable(
  "sales_invoice",
  {
    id: serial("id").primaryKey(),
    number: text("number").unique(), // FAC-2026-00001 ; vide tant que brouillon
    /** invoice | proforma */
    kind: text("kind").notNull().default("invoice"),
    /** standard | deposit (acompte, sur mesure) | balance (solde, sur mesure) */
    purpose: text("purpose").notNull().default("standard"),
    /** draft | validated | sent | cancelled */
    status: text("status").notNull().default("draft"),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    /** Commande d'origine pour un acompte ou un solde. */
    orderId: integer("order_id").references(() => salesOrder.id),
    /** Acompte repris dans une facture de solde. */
    deductedById: integer("deducted_by_id").references((): AnyPgColumn => salesInvoice.id),
    /** Avoir : facture d'origine, et retour client qui l'a motivé. */
    originId: integer("origin_id").references((): AnyPgColumn => salesInvoice.id),
    returnId: integer("return_id").references(() => customerReturn.id),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date").notNull(),
    paymentTerms: text("payment_terms").notNull().default(""),
    paymentMethod: text("payment_method").notNull().default(""),
    notes: text("notes").notNull().default(""),
    totalHt: numeric("total_ht", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTax: numeric("total_tax", { precision: 14, scale: 2 }).notNull().default("0"),
    totalTtc: numeric("total_ttc", { precision: 14, scale: 2 }).notNull().default("0"),
    paidAmount: numeric("paid_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    validatedAt: ts("validated_at"),
    validatedByName: text("validated_by_name"),
    sentAt: ts("sent_at"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("sales_invoice_customer").on(t.customerId), index("sales_invoice_status").on(t.status), index("sales_invoice_due").on(t.dueDate)],
);

export const salesInvoiceLine = pgTable(
  "sales_invoice_line",
  {
    id: serial("id").primaryKey(),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => salesInvoice.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    productId: text("product_id").references(() => product.id),
    orderLineId: integer("order_line_id").references(() => salesOrderLine.id),
    /** Avoir : ligne de la facture d'origine créditée. */
    creditedLineId: integer("credited_line_id").references((): AnyPgColumn => salesInvoiceLine.id),
    designation: text("designation").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 4 }).notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }).notNull(),
    lineHt: numeric("line_ht", { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [index("sales_invoice_line_invoice").on(t.invoiceId)],
);

/* ------------------------------------------------------------------ */
/* Encaissements clients (SFD 11)                                      */
/* ------------------------------------------------------------------ */

/** Compte bancaire ou caisse auquel chaque paiement est rattaché. */
export const paymentAccount = pgTable("payment_account", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  /** bank | cash */
  kind: text("kind").notNull().default("bank"),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * Paiement reçu d'un client. Chèques et effets suivent reçu → remis en banque → encaissé ou impayé ;
 * les autres moyens sont encaissés d'emblée. Ce qui n'est pas réparti sur des factures reste en avance du client.
 */
export const customerPayment = pgTable(
  "customer_payment",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // REC-AAAA-NNNNN
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    accountId: integer("account_id")
      .notNull()
      .references(() => paymentAccount.id),
    /** cash | transfer | cheque | card | lcn | other */
    method: text("method").notNull(),
    /** received | deposited | cashed | bounced | cancelled */
    status: text("status").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    paymentDate: date("payment_date").notNull(),
    /** Numéro de chèque ou de virement. */
    reference: text("reference").notNull().default(""),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("customer_payment_customer").on(t.customerId), index("customer_payment_account").on(t.accountId)],
);

/** Part d'un paiement affectée à une facture : un paiement peut en régler plusieurs. */
export const paymentAllocation = pgTable(
  "payment_allocation",
  {
    id: serial("id").primaryKey(),
    paymentId: integer("payment_id")
      .notNull()
      .references(() => customerPayment.id, { onDelete: "cascade" }),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => salesInvoice.id),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [index("payment_allocation_payment").on(t.paymentId), index("payment_allocation_invoice").on(t.invoiceId)],
);

/* ------------------------------------------------------------------ */
/* CRM : prospects et opportunités (SFD 12.2, 12.3)                     */
/* ------------------------------------------------------------------ */

/** Personne ou établissement pas encore client. Aucune donnée de patient (Q8). */
export const prospect = pgTable(
  "prospect",
  {
    id: serial("id").primaryKey(),
    /** Nom de la personne à contacter. */
    name: text("name").notNull(),
    establishment: text("establishment").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    city: text("city").notNull().default(""),
    /** Site, salon, recommandation, appel entrant… */
    source: text("source").notNull().default(""),
    need: text("need").notNull().default(""),
    products: text("products").notNull().default(""),
    salesRepId: text("sales_rep_id").references(() => user.id, { onDelete: "set null" }),
    nextAction: text("next_action").notNull().default(""),
    nextActionDate: date("next_action_date"),
    /** Loi 09-08 : date du consentement (site, salon) et sa preuve. */
    consentDate: date("consent_date"),
    consentNote: text("consent_note").notNull().default(""),
    /** open | converted | lost */
    status: text("status").notNull().default("open"),
    lostReason: text("lost_reason"),
    customerId: text("customer_id").references(() => customer.id),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("prospect_status").on(t.status), index("prospect_next_action").on(t.nextActionDate)],
);

/** Opportunité commerciale d'un prospect ou d'un client. */
export const opportunity = pgTable(
  "opportunity",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    prospectId: integer("prospect_id").references(() => prospect.id),
    customerId: text("customer_id").references(() => customer.id),
    /** new | first_contact | need_identified | offer_sent | negotiation | won | lost */
    stage: text("stage").notNull().default("new"),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
    probability: integer("probability").notNull().default(10),
    expectedClose: date("expected_close"),
    products: text("products").notNull().default(""),
    salesRepId: text("sales_rep_id").references(() => user.id, { onDelete: "set null" }),
    lostReason: text("lost_reason"),
    closedAt: ts("closed_at"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("opportunity_stage").on(t.stage), index("opportunity_prospect").on(t.prospectId), index("opportunity_customer").on(t.customerId)],
);

/* ------------------------------------------------------------------ */
/* CRM : activités (SFD 12.4)                                           */
/* ------------------------------------------------------------------ */

/** Appel, email, rendez-vous, visite, relance, note, tâche ou inscription à une formation, avec rappel à une date. */
export const activity = pgTable(
  "activity",
  {
    id: serial("id").primaryKey(),
    /** call | email | meeting | visit | followup | note | task | training */
    type: text("type").notNull(),
    subject: text("subject").notNull(),
    notes: text("notes").notNull().default(""),
    dueDate: date("due_date").notNull(),
    prospectId: integer("prospect_id").references(() => prospect.id),
    customerId: text("customer_id").references(() => customer.id),
    opportunityId: integer("opportunity_id").references(() => opportunity.id),
    assignedToId: text("assigned_to_id").references(() => user.id, { onDelete: "set null" }),
    /** open | done | cancelled */
    status: text("status").notNull().default("open"),
    doneAt: ts("done_at"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("activity_due").on(t.status, t.dueDate), index("activity_prospect").on(t.prospectId), index("activity_customer").on(t.customerId)],
);

/* ------------------------------------------------------------------ */
/* Décaissements fournisseurs (SFD 11)                                  */
/* ------------------------------------------------------------------ */

/**
 * Paiement d'un fournisseur. Au-delà du seuil « supplier_payment », il attend la validation d'une autre personne
 * que son auteur (séparation des tâches). Le montant est dans la devise des factures payées ; amount_mad sert à la trésorerie.
 */
export const supplierPayment = pgTable(
  "supplier_payment",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(), // PAF-AAAA-NNNNN
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplier.id),
    accountId: integer("account_id")
      .notNull()
      .references(() => paymentAccount.id),
    method: text("method").notNull(),
    currency: text("currency")
      .notNull()
      .references(() => currency.code),
    exchangeRate: numeric("exchange_rate", { precision: 14, scale: 6 }).notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    amountMad: numeric("amount_mad", { precision: 14, scale: 2 }).notNull(),
    paymentDate: date("payment_date").notNull(),
    reference: text("reference").notNull().default(""),
    notes: text("notes").notNull().default(""),
    /** pending (à valider) | paid | cancelled */
    status: text("status").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    decidedByName: text("decided_by_name"),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
  },
  (t) => [index("supplier_payment_supplier").on(t.supplierId), index("supplier_payment_account").on(t.accountId), index("supplier_payment_status").on(t.status)],
);

export const supplierPaymentAllocation = pgTable(
  "supplier_payment_allocation",
  {
    id: serial("id").primaryKey(),
    paymentId: integer("payment_id")
      .notNull()
      .references(() => supplierPayment.id, { onDelete: "cascade" }),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => supplierInvoice.id),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [index("supplier_payment_alloc_payment").on(t.paymentId), index("supplier_payment_alloc_invoice").on(t.invoiceId)],
);

/* ------------------------------------------------------------------ */
/* Journal d'activité (SFD règle 10)                                   */
/* ------------------------------------------------------------------ */

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: ts("at").notNull().defaultNow(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    userName: text("user_name"),
    action: text("action").notNull(), // create, update, deactivate, login…
    entity: text("entity").notNull(), // user, role, settings…
    entityId: text("entity_id"),
    summary: text("summary").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: text("ip"),
  },
  (t) => [index("audit_at_idx").on(t.at), index("audit_entity_idx").on(t.entity, t.entityId)],
);
