import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Leave Tracker",
  description: "Internal staff availability and leave scheduling.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: "try{document.documentElement.dataset.theme=localStorage.getItem('leave-theme')||'light'}catch{}" }} /></head>
    <body>{children}</body>
  </html>;
}
