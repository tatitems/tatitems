import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Connexion" };

export default function LoginPage() {
  return (
    <>
      <p className="eyebrow">Espace interne</p>
      <h1 className="mt-2 mb-6 text-2xl font-medium">Connexion</h1>
      <LoginForm />
    </>
  );
}
