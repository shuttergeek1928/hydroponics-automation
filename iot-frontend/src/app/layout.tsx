// src/app/layout.tsx
import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import SidebarLayout from "@/components/layout/SidebarLayout";
import { ToastProvider } from "@/components/ui/Toast";
import { RealtimeProvider } from "@/lib/realtime";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "HydroFlow — Premium Hydroponics Automation",
  description:
    "Advanced monitoring and automated climate control dashboard for modern hydroponic agriculture.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body
        className="min-h-full flex flex-col font-sans bg-surface text-text antialiased"
        suppressHydrationWarning
      >
        <ToastProvider>
          <RealtimeProvider>
            <SidebarLayout>{children}</SidebarLayout>
          </RealtimeProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
