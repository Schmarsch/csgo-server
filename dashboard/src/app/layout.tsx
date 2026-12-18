import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CS:GO Server",
  description: "Admin dashboard for the CS:GO server",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
