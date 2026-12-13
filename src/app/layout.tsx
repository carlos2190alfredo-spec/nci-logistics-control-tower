import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import localFont from "next/font/local";
import { connection } from "next/server";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_SHORT_NAME,
  SITE_THEME_COLOR,
  allowsIndexing,
  resolveSiteOrigin,
  siteOpenGraph,
  siteTwitter,
} from "@/components/brand/site";
import { RegisterServiceWorker } from "@/components/register-service-worker";
import "./globals.css";

// Display de ancho variable para titulares tipo estampado. El archivo vive en el repositorio (subconjunto latino de
// Archivo, licencia OFL en ./fonts/ARCHIVO-OFL.txt): `next build` ya no descarga nada de Google Fonts, así que el
// build no depende de la red ni de la salida a internet del servidor de CI (ADR-060).
const archivo = localFont({
  src: "./fonts/archivo-latin-wdth-normal.woff2",
  variable: "--font-archivo",
  weight: "100 900",
  display: "swap",
});

// Fuera de produccion (local, staging o APP_ENV desconocido) ninguna pagina se
// indexa; robots.ts y sitemap.ts aplican la misma regla (allowsIndexing).
export const metadata: Metadata = {
  metadataBase: new URL(resolveSiteOrigin()),
  title: { default: SITE_NAME, template: `%s · ${SITE_SHORT_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icons/icon-192x192.png",
    apple: "/apple-touch-icon.png",
  },
  openGraph: siteOpenGraph(),
  twitter: siteTwitter(),
  ...(allowsIndexing() ? {} : { robots: { index: false, follow: false } }),
};

export const viewport: Viewport = {
  themeColor: SITE_THEME_COLOR,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // SEG-11: la CSP lleva una clave distinta en cada petición, así que ninguna página puede generarse por adelantado.
  await connection();
  return (
    <html
      data-scroll-behavior="smooth"
      lang="es"
      className={`h-full antialiased ${GeistSans.variable} ${GeistMono.variable} ${archivo.variable}`}
    >
      <body className="min-h-full flex flex-col font-sans">
        <RegisterServiceWorker />
        {children}
      </body>
    </html>
  );
}
