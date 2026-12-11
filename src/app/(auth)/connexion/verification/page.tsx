"use client";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

// Deuxième étape de connexion : code de l'application d'authentification, ou code de secours.
export default function VerificationPage() {
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const f = new FormData(e.currentTarget);
    const code = String(f.get("code")).replace(/\s/g, "");
    const trustDevice = f.get("trust") === "on";
    const { error } = backup
      ? await authClient.twoFactor.verifyBackupCode({ code, trustDevice })
      : await authClient.twoFactor.verifyTotp({ code, trustDevice });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    window.location.href = "/";
  }

  return (
    <>
      <p className="eyebrow">Double authentification</p>
      <h1 className="mt-2 mb-2 text-2xl font-medium">Code de vérification</h1>
      <p className="mb-6 text-sm text-text-2">
        {backup
          ? "Saisissez l'un de vos codes de secours. Chaque code ne sert qu'une fois."
          : "Saisissez le code à 6 chiffres affiché dans votre application d'authentification."}
      </p>
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <label className="field">
          <span>{backup ? "Code de secours" : "Code à 6 chiffres"}</span>
          <input
            className="input tracking-[0.3em]"
            name="code"
            inputMode={backup ? "text" : "numeric"}
            autoComplete="one-time-code"
            required
            autoFocus
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-text-2">
          <input type="checkbox" name="trust" className="accent-[var(--orange)]" />
          Faire confiance à cet appareil pendant 30 jours
        </label>
        {error && (
          <p role="alert" className="text-sm text-err">
            {error}
          </p>
        )}
        <button className="btn btn-primary mt-2" disabled={pending}>
          {pending ? "Vérification…" : "Valider"}
        </button>
        <button type="button" className="text-left text-xs text-text-3 underline" onClick={() => setBackup(!backup)}>
          {backup ? "Utiliser l'application d'authentification" : "Je n'ai pas mon téléphone : utiliser un code de secours"}
        </button>
      </form>
    </>
  );
}
