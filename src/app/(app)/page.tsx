import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { can, requireUser } from "@/lib/authz";
import { MODULES } from "@/lib/permissions";

export default async function DashboardPage() {
  const user = await requireUser();
  const admin = [
    { href: "/administration/utilisateurs", label: "Utilisateurs", text: "Créer les comptes de l'équipe et leur attribuer des rôles.", ok: can(user, "users") },
    { href: "/administration/roles", label: "Rôles et permissions", text: "Ajuster ce que chaque rôle peut consulter, créer, valider ou exporter.", ok: can(user, "users") },
    { href: "/administration/parametres", label: "Paramètres", text: "Identité légale de TATI, TVA, devises, numérotation, dépôts.", ok: can(user, "settings") },
    { href: "/administration/journal", label: "Journal d'activité", text: "Qui a fait quoi, quand, avec les valeurs avant et après.", ok: can(user, "audit") },
  ].filter((c) => c.ok);

  return (
    <>
      <PageHeader
        eyebrow="Tableau de bord"
        title={`Bonjour ${user.name.split(" ")[0]}`}
        description="Phases 1 à 4 en service : catalogue, kits, stock, inventaires, lots, Quarantaine, imports Excel, achats (commandes, réceptions, factures fournisseurs, dossiers d'import), charges et ventes (clients, devis, commandes, livraisons, retours). Les indicateurs du tableau de bord arriveront en phase 7."
      />
      {admin.length > 0 && (
        <section className="mb-10 grid gap-4 sm:grid-cols-2">
          {admin.map((c) => (
            <Link key={c.href} href={c.href} className="card group p-6 transition-colors hover:border-accent">
              <p className="text-lg font-medium group-hover:text-accent">{c.label}</p>
              <p className="mt-2 text-sm text-text-2">{c.text}</p>
            </Link>
          ))}
        </section>
      )}
      <section>
        <p className="eyebrow mb-3">Avancement du TMS</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Module</th>
                <th>Phase</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {[...MODULES]
                .sort((a, b) => a.phase - b.phase)
                .map((m) => (
                  <tr key={m.id}>
                    <td>{m.label}</td>
                    <td>{m.phase}</td>
                    <td>
                      {m.phase <= 4 ? (
                        <span className="badge badge-accent">Disponible</span>
                      ) : m.id === "purchases" ? (
                        <span className="badge">En cours</span>
                      ) : (
                        <span className="badge">À venir</span>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
