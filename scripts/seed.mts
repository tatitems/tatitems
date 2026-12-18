// Données de départ : rôles et permissions, paramètres, premier administrateur.
// Ré-exécutable : n'écrase ni les réglages modifiés ni les comptes existants.
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/db/connect";
import * as s from "../src/db/schema";
import { DEFAULT_ROLES, SPECIAL } from "../src/lib/permissions";

const db = createDatabase();

await db.transaction(async (tx) => {
  for (const r of DEFAULT_ROLES) {
    const inserted = await tx
      .insert(s.role)
      .values({ id: r.id, name: r.name, description: r.description, system: true })
      .onConflictDoNothing()
      .returning();
    // Permissions par défaut posées seulement à la création du rôle.
    if (inserted.length) {
      await tx.insert(s.rolePermission).values(
        r.permissions.map((p) => {
          const [module, action] = p.split(":");
          return { roleId: r.id, module, action };
        }),
      );
    }
  }

  // L'administrateur a accès à tout : droits spéciaux ajoutés depuis sa création compris.
  await tx
    .insert(s.rolePermission)
    .values(SPECIAL.map((sp) => ({ roleId: "admin", module: "special", action: sp.id })))
    .onConflictDoNothing();

  await tx.insert(s.companySettings).values({ id: 1 }).onConflictDoNothing();

  // Q4 : taux normal pour toutes les familles ; modifiable par produit.
  await tx.insert(s.paymentAccount).values([{ name: "Caisse", kind: "cash" }, { name: "Banque principale", kind: "bank" }]).onConflictDoNothing();
  await tx.insert(s.taxRate).values([{ id: "TVA20", label: "TVA taux normal", rate: "20.00", isDefault: true }]).onConflictDoNothing();

  await tx
    .insert(s.currency)
    .values([
      { code: "MAD", name: "Dirham marocain" },
      { code: "EUR", name: "Euro" },
      { code: "USD", name: "Dollar américain" },
      { code: "BRL", name: "Real brésilien" },
    ])
    .onConflictDoNothing();

  await tx
    .insert(s.fiscalYear)
    .values([
      { year: 2026, startsOn: "2026-01-01", endsOn: "2026-12-31" },
      { year: 2027, startsOn: "2027-01-01", endsOn: "2027-12-31" },
    ])
    .onConflictDoNothing();

  // Q6 : préfixe par type + année + 5 chiffres (FAC-2027-00001).
  await tx
    .insert(s.documentType)
    .values([
      { code: "DEV", label: "Devis", prefix: "DEV" },
      { code: "BC", label: "Commande client", prefix: "BC" },
      { code: "BL", label: "Bon de livraison", prefix: "BL" },
      { code: "RET", label: "Retour client", prefix: "RET" },
      { code: "FAC", label: "Facture", prefix: "FAC" },
      { code: "AV", label: "Avoir", prefix: "AV" },
      { code: "PRO", label: "Facture pro forma", prefix: "PRO" },
      { code: "BCF", label: "Commande fournisseur", prefix: "BCF" },
      { code: "BRF", label: "Réception fournisseur", prefix: "BRF" },
      { code: "FFR", label: "Facture fournisseur", prefix: "FFR" },
      { code: "DIM", label: "Dossier d'import", prefix: "DIM" },
      { code: "DEP", label: "Charge", prefix: "DEP" },
      { code: "REC", label: "Reçu de paiement", prefix: "REC" },
      { code: "PAF", label: "Paiement fournisseur", prefix: "PAF" },
      { code: "MVT", label: "Mouvement de stock", prefix: "MVT" },
      { code: "INV", label: "Inventaire", prefix: "INV" },
    ])
    .onConflictDoNothing();

  await tx
    .insert(s.warehouse)
    .values([
      { code: "PRINC", name: "Dépôt principal" },
      { code: "SHOW", name: "Showroom" },
      { code: "SAV", name: "Stock SAV" },
      { code: "TEMP", name: "Stock temporaire" },
      { code: "QUAR", name: "Quarantaine", quarantine: true },
    ])
    .onConflictDoNothing();

  await tx
    .insert(s.unit)
    .values([
      { code: "PCE", label: "Pièce" },
      { code: "BTE", label: "Boîte" },
      { code: "CTN", label: "Carton" },
      { code: "LOT", label: "Lot" },
      { code: "KIT", label: "Kit" },
    ])
    .onConflictDoNothing();

  await tx
    .insert(s.paymentMethod)
    .values([
      { code: "ESP", label: "Espèces" },
      { code: "VIR", label: "Virement bancaire" },
      { code: "CHQ", label: "Chèque" },
      { code: "CB", label: "Carte bancaire" },
      { code: "LCN", label: "Effet de commerce (LCN)" },
    ])
    .onConflictDoNothing();

  // SFD 12.1 : catégories de clients, avec remise de catégorie (Q10) à fixer par la direction.
  await tx
    .insert(s.customerCategory)
    .values([{"name":"Cabinets dentaires"},{"name":"Cliniques"},{"name":"Hôpitaux"},{"name":"Centres médicaux"},{"name":"Distributeurs"},{"name":"Revendeurs"},{"name":"Laboratoires"},{"name":"Autres professionnels de santé"}])
    .onConflictDoNothing();

  // SFD 8 : catégories initiales des charges, modifiables ensuite.
  await tx
    .insert(s.expenseCategory)
    .values([{"name":"Loyer"},{"name":"Salaires"},{"name":"Téléphone et Internet"},{"name":"Électricité et eau"},{"name":"Transport et livraison"},{"name":"Carburant"},{"name":"Déplacements"},{"name":"Marketing et publicité"},{"name":"Frais bancaires"},{"name":"Maintenance"},{"name":"Fournitures de bureau"},{"name":"Abonnements logiciels"},{"name":"Frais administratifs"},{"name":"Douane et transit hors marchandises"},{"name":"Autres charges"}])
    .onConflictDoNothing();

  // Valeurs de départ à ajuster par la direction dans Paramètres.
  await tx
    .insert(s.approvalThreshold)
    .values([
      { key: "purchase_order", label: "Commande fournisseur à faire valider par la direction au-delà de", value: "50000", unit: "MAD" },
      { key: "max_discount", label: "Remise maximale sans validation de la direction", value: "10", unit: "%" },
      { key: "supplier_payment", label: "Paiement fournisseur validé par une autre personne au-delà de", value: "20000", unit: "MAD" },
      // SFD 5.5 : liste des lots proches de l'expiration, délai paramétrable.
      // SFD 8 : plafond à confirmer par le comptable.
      { key: "cash_expense", label: "Alerte : charge réglée en espèces au-delà de (plafond de déductibilité, à confirmer par le comptable)", value: "5000", unit: "MAD" },
      { key: "expiry_alert", label: "Alerte d'expiration des lots, à partir de", value: "90", unit: "jours avant" },
    ])
    .onConflictDoNothing();

  // Catégories initiales (SFD 4.2), modifiables ensuite dans Catalogue > Catégories.
  await tx
    .insert(s.category)
    .values(
      [
        "Équipements et machines médicales",
        "Instruments chirurgicaux",
        "Dispositifs médicaux",
        "Consommables médicaux",
        "Kits et accessoires",
        "Autres produits",
      ].map((name) => ({ name })),
    )
    .onConflictDoNothing();

  // Premier administrateur : créé une seule fois.
  const email = (process.env.SEED_ADMIN_EMAIL ?? "admin@tati.local").toLowerCase();
  const [existing] = await tx.select().from(s.user).where(eq(s.user.email, email));
  if (!existing) {
    const password = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(12).toString("base64url");
    const id = randomUUID();
    await tx.insert(s.user).values({ id, name: "Administrateur", email, emailVerified: true });
    await tx.insert(s.account).values({
      id: randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: await hashPassword(password),
    });
    await tx.insert(s.userRole).values({ userId: id, roleId: "admin" });
    await tx.insert(s.auditLog).values({
      action: "create",
      entity: "user",
      entityId: id,
      summary: `Création du premier administrateur ${email} (installation)`,
    });
    if (process.env.SEED_ADMIN_PASSWORD) {
      // Mot de passe fourni par l'environnement (serveur) : rien à noter.
      console.log(`Administrateur créé : ${email}.`);
    } else {
      // Mot de passe généré : noté dans .env.local (fichier local, jamais publié) plutôt qu'affiché.
      const envFile = ".env.local";
      const current = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
      if (!current.includes("SEED_ADMIN_PASSWORD=")) {
        appendFileSync(envFile, `\n# Premier administrateur (à changer après la première connexion)\nSEED_ADMIN_EMAIL=${email}\nSEED_ADMIN_PASSWORD=${password}\n`);
      }
      console.log(`Administrateur créé : ${email} (mot de passe dans ${envFile}).`);
    }
  }
});

console.log("Données de départ en place.");
process.exit(0);
