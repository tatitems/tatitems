import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Application interne : chaque page dépend de l'utilisateur connecté et de ses droits.
  // Pas de pré-rendu statique (Cache Components) : rendu à chaque requête, plus simple et plus sûr.
  cacheComponents: false,
  poweredByHeader: false,
  output: "standalone", // image Docker légère pour le VPS
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
