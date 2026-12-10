import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Relay — LLM Tester",
  description: "Independent, parallel LLM comparison powered by OpenRouter.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
