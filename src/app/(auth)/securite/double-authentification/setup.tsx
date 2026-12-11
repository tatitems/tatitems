"use client";
/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import QRCode from "qrcode";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

type Step = { kind: "password" } | { kind: "scan"; qr: string; secret: string; backupCodes: string[] };

export function TwoFactorSetup({ email }: { email: string }) {
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const password = String(new FormData(e.currentTarget).get("password"));
    const { data, error } = await authClient.twoFactor.enable({ password });
    setPending(false);
    if (error || !data || !("totpURI" in data) || !data.totpURI) {
      setError(authErrorMessage(error));
      return;
    }
    const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
    const qr = await QRCode.toDataURL(data.totpURI, { margin: 1, width: 220 });
    setStep({ kind: "scan", qr, secret, backupCodes: data.backupCodes ?? [] });
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const code = String(new FormData(e.currentTarget).get("code")).replace(/\s/g, "");
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    window.location.href = "/";
  }

  if (step.kind === "password") {
    return (
      <form onSubmit={start} className="flex flex-col gap-4">
        <p className="text-sm text-text-2">
          Compte : <strong className="font-medium text-text">{email}</strong>
        </p>
        <label className="field">
          <span>Confirmez votre mot de passe</span>
          <input className="input" name="password" type="password" autoComplete="current-password" required autoFocus />
        </label>
        {error && <p role="alert" className="text-sm text-err">{error}</p>}
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Préparation…" : "Continuer"}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={confirm} className="flex flex-col gap-5">
      <div>
        <p className="mb-3 text-sm">1. Scannez ce code avec l&apos;application d&apos;authentification.</p>
        <img src={step.qr} alt="QR code à scanner" width={220} height={220} className="rounded-lg bg-white p-2" />
        <p className="mt-2 text-xs text-text-3">
          Sans appareil photo, saisissez la clé : <code className="break-all text-text-2">{step.secret}</code>
        </p>
      </div>
      <div>
        <p className="mb-2 text-sm">2. Notez ces codes de secours et rangez-les en lieu sûr.</p>
        <p className="mb-2 text-xs text-text-3">
          Ils permettent de vous connecter si vous perdez votre téléphone. Ils ne seront plus affichés.
        </p>
        <ul className="grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-3 font-mono text-sm">
          {step.backupCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
      <label className="field">
        <span>3. Saisissez le code à 6 chiffres affiché par l&apos;application</span>
        <input className="input tracking-[0.3em]" name="code" inputMode="numeric" autoComplete="one-time-code" required />
      </label>
      {error && <p role="alert" className="text-sm text-err">{error}</p>}
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Vérification…" : "Activer"}
      </button>
    </form>
  );
}
