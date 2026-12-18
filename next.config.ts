import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Application interne : chaque page dépend de l'utilisateur connecté et de ses droits.
  // Pas de pré-rendu statique (Cache Components) : rendu à chaque requête, plus simple et plus sûr.
  cacheComponents: false,
  poweredByHeader: false,
  // Photos et notices produits : 10 Mo par fichier (contrôlé dans lib/storage.ts).
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  output: "standalone", // image Docker légère pour le VPS
  serverExternalPackages: ["playwright-core"],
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
