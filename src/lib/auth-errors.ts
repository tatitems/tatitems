// Messages d'erreur de connexion en français.
export function authErrorMessage(err: { code?: string; message?: string; status?: number } | null | undefined) {
  if (!err) return "Une erreur est survenue.";
  if (err.status === 429) return "Trop de tentatives. Réessayez dans 15 minutes.";
  switch (err.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Email ou mot de passe incorrect.";
    case "INVALID_PASSWORD":
      return "Mot de passe incorrect.";
    case "INVALID_CODE":
    case "INVALID_TWO_FACTOR_CODE":
    case "INVALID_BACKUP_CODE":
      return "Code incorrect.";
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
    case "ACCOUNT_LOCKED":
      return "Trop d'essais : le compte est bloqué 15 minutes.";
    case "PASSWORD_TOO_SHORT":
      return "Le mot de passe doit contenir au moins 10 caractères.";
  }
  if (err.message?.includes("désactivé")) return err.message;
  if (err.status === 403) return "Ce compte est désactivé.";
  return err.message || "Une erreur est survenue.";
}
