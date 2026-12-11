import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import { Suspense } from "react";
import AuthGuard from "./components/AuthGuard";
import AuthProvider from "./components/AuthProvider";
import "./globals.css";

// One family, two voices: normal width for reading, condensed black italic for scores.
const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["wdth"],
});

export const metadata: Metadata = {
  title: "Ngadu",
  description: "Badminton results and a ladder for you and your friends.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b16e0",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${archivo.variable} h-full antialiased`}>
      <body><div className="app-window"><AuthProvider><Suspense fallback={null}><AuthGuard>{children}</AuthGuard></Suspense></AuthProvider></div></body>
    </html>
  );
}
