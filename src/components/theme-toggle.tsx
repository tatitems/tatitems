"use client";

// Bascule thème sombre / clair, mémorisée sur le poste (comme le site vitrine).
export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const light = root.dataset.theme !== "light";
    if (light) root.dataset.theme = "light";
    else delete root.dataset.theme;
    try {
      localStorage.setItem("tms-theme", light ? "light" : "dark");
    } catch {}
  }
  return (
    <button type="button" onClick={toggle} className="btn btn-ghost btn-sm" aria-label="Changer de thème (clair / sombre)">
      Thème
    </button>
  );
}
