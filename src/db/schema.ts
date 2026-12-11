import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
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
