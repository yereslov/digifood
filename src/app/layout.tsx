import type { Metadata } from "next";
import type { Viewport } from "next";
import "./globals.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const metadata: Metadata = {
  title: "formdaily — your food journal",
  description: "A simple local food journal for meals, daily expenditure, and trends.",
  applicationName: "formdaily",
  manifest: `${basePath}/manifest.webmanifest`,
  icons: {
    icon: { url: `${basePath}/icon.svg`, type: "image/svg+xml" },
  },
  appleWebApp: {
    capable: true,
    title: "formdaily",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#121214",
  colorScheme: "light dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
