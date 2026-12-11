"use client";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        await authClient.signOut();
        window.location.href = "/connexion";
      }}
    >
      Déconnexion
    </button>
  );
}
