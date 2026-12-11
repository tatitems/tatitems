"use client";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

export function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const f = new FormData(e.currentTarget);
    const { data, error } = await authClient.signIn.email({
      email: String(f.get("email")).trim(),
      password: String(f.get("password")),
    });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    // Avec la double authentification active, le client redirige vers /connexion/verification.
    if (data && !("twoFactorRedirect" in data && data.twoFactorRedirect)) window.location.href = "/";
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <label className="field">
        <span>Email</span>
        <input className="input" name="email" type="email" autoComplete="username" required autoFocus />
      </label>
      <label className="field">
        <span>Mot de passe</span>
        <input className="input" name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && (
        <p role="alert" className="text-sm text-err">
          {error}
        </p>
      )}
      <button className="btn btn-primary mt-2" disabled={pending}>
        {pending ? "Connexion…" : "Se connecter"}
      </button>
      <p className="text-xs text-text-3">
        Mot de passe oublié : demandez à un administrateur de le réinitialiser.
      </p>
    </form>
  );
}
