import type { Metadata } from 'next';
import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import './globals.css';

export const metadata: Metadata = {
  title: 'WarmthGrid · Every blanket claimed exactly once',
  description:
    'Winter blanket-drive coordination for volunteer groups: live stock and shelter needs, explainable delivery plans, and exactly-once volunteer claims. Built on AWS.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-snow font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
