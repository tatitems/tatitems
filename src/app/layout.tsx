import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "TATI Management System", template: "%s · TMS TATI" },
  description: "Gestion interne de TATI",
  robots: { index: false, follow: false },
  icons: { icon: "/brand/icon-64.png", apple: "/brand/icon-180.png" },
};

// Applique le thème choisi avant l'affichage, pour éviter un flash (sombre par défaut, comme le site).
const themeScript = `try{if(localStorage.getItem("tms-theme")==="light")document.documentElement.dataset.theme="light"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
