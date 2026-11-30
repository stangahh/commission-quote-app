import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Commission Quote",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-AU">
      <body>{children}</body>
    </html>
  );
}
