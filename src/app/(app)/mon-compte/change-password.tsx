"use client";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

export function ChangePasswordForm() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newPassword = String(f.get("new"));
    if (newPassword !== String(f.get("confirm"))) {
      setMsg({ ok: false, text: "Les deux nouveaux mots de passe ne sont pas identiques." });
      return;
    }
    setPending(true);
    const { error } = await authClient.changePassword({
      currentPassword: String(f.get("current")),
      newPassword,
      revokeOtherSessions: true,
    });
    setPending(false);
    if (error) setMsg({ ok: false, text: authErrorMessage(error) });
    else {
      form.reset();
      setMsg({ ok: true, text: "Mot de passe modifié. Vos autres sessions ont été fermées." });
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <label className="field">
        <span>Mot de passe actuel</span>
        <input className="input" type="password" name="current" autoComplete="current-password" required />
      </label>
      <label className="field">
        <span>Nouveau mot de passe (10 caractères minimum)</span>
        <input className="input" type="password" name="new" autoComplete="new-password" minLength={10} required />
      </label>
      <label className="field">
        <span>Confirmez le nouveau mot de passe</span>
        <input className="input" type="password" name="confirm" autoComplete="new-password" minLength={10} required />
      </label>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-ok" : "text-err"}`}>
          {msg.text}
        </p>
      )}
      <div>
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Enregistrement…" : "Changer le mot de passe"}
        </button>
      </div>
    </form>
  );
}
