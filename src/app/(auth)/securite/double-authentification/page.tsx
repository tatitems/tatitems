import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/authz";
import { TwoFactorSetup } from "./setup";

export const metadata: Metadata = { title: "Double authentification" };

// Activation obligatoire à la première connexion (SFD 17.2, décision Q14).
export default async function TwoFactorSetupPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/connexion");
  if (user.twoFactorEnabled) redirect("/");
  return (
    <>
      <p className="eyebrow">Première connexion</p>
      <h1 className="mt-2 mb-2 text-2xl font-medium">Activer la double authentification</h1>
      <p className="mb-6 text-sm text-text-2">
        Le TMS est accessible sur Internet : chaque connexion demande, en plus du mot de passe, un code affiché par
        une application sur votre téléphone (Google Authenticator, Microsoft Authenticator…).
      </p>
      <TwoFactorSetup email={user.email} />
    </>
  );
}
