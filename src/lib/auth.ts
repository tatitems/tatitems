import "server-only";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * Inscrit chaque connexion réussie au journal d'activité. Placé après twoFactor : à l'étape
 * du mot de passe, twoFactor supprime la session provisoire (newSession = null), donc seule
 * la session ouverte après le code est journalisée.
 */
const loginAudit = {
  id: "tati-login-audit",
  hooks: {
    after: [
      {
        matcher: (ctx) => ctx.path === "/sign-in/email" || !!ctx.path?.startsWith("/two-factor/verify"),
        handler: createAuthMiddleware(async (ctx) => {
          const s = ctx.context.newSession;
          if (!s) return;
          await db.insert(schema.auditLog).values({
            userId: s.user.id,
            userName: s.user.name,
            action: "login",
            entity: "user",
            entityId: s.user.id,
            summary: "Connexion",
            ip: s.session.ipAddress ?? null,
          });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

export const auth = betterAuth({
  appName: "TATI TMS",
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
      twoFactor: schema.twoFactor,
    },
  }),
  emailAndPassword: {
    enabled: true,
    // Les comptes sont créés par un administrateur, jamais par inscription libre.
    disableSignUp: true,
    minPasswordLength: 10,
  },
  session: {
    // Session de 8 heures (une journée de travail), prolongée tant que l'utilisateur est actif.
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 30,
  },
  rateLimit: {
    enabled: true,
    // Limite par adresse IP. Tout le bureau de TATI sort par la même IP publique : 20 essais
    // par quart d'heure pour l'ensemble. Le verrouillage par compte (5 codes faux) est réglé
    // dans twoFactor ci-dessous (SFD 17.2).
    customRules: {
      "/sign-in/email": { window: 15 * 60, max: 20 },
      "/two-factor/verify-totp": { window: 15 * 60, max: 20 },
      "/two-factor/verify-backup-code": { window: 15 * 60, max: 20 },
    },
  },
  databaseHooks: {
    session: {
      create: {
        // Un compte désactivé ne peut plus ouvrir de session.
        before: async (s) => {
          const [u] = await db
            .select({ active: schema.user.active })
            .from(schema.user)
            .where(eq(schema.user.id, s.userId));
          if (!u?.active) {
            throw new APIError("FORBIDDEN", { message: "Ce compte est désactivé." });
          }
        },
      },
    },
  },
  plugins: [
    twoFactor({
      issuer: "TATI TMS",
      accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 15 * 60 },
    }),
    loginAudit, // après twoFactor : ne voit que les sessions réellement ouvertes
    nextCookies(), // doit rester le dernier plugin
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
