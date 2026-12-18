import Link from "next/link";
import { desc, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { ACTIVITY_TYPE, activityState, type ActivityType } from "@/lib/crm";
import { formatDate } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";

/** Dernières activités d'un prospect, d'un client ou d'une opportunité, avec le lien pour en ajouter. */
export async function ActivityList({ where, newHref }: { where: SQL; newHref: string | null }) {
  const rows = await db.select().from(schema.activity).where(where).orderBy(desc(schema.activity.dueDate), desc(schema.activity.id)).limit(15);
  const today = todayMorocco();
  return (
    <section className="card p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-medium">Activités</h2>
        {newHref && (
          <Link href={newHref} className="btn btn-ghost">
            Ajouter
          </Link>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-text-3">Aucune activité.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {rows.map((a) => {
            const st = activityState(a, today);
            return (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {ACTIVITY_TYPE[a.type as ActivityType] ?? a.type} · {a.subject}
                </span>
                <span className={st === "overdue" ? "text-err" : "text-text-2"}>
                  {formatDate(a.dueDate)}
                  {a.status === "done" ? " · faite" : a.status === "cancelled" ? " · annulée" : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
