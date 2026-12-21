import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/readex-pro';
import { TrackingPixels } from '@/components/TrackingPixels';
import './globals.css';

export const metadata: Metadata = {
  title: 'QashFlow Rewards — اربح من التسويق والمهام',
  description:
    'سوّق منتجات حقيقية وأنجز مهام مدفوعة، وتابع أرباحك من لحظة البيع حتى السحب. العمولات تُحتسب على المبيعات والتحويلات المؤكدة فقط.',
};

export const viewport: Viewport = {
  themeColor: '#0A3A35',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-screen antialiased bg-paper text-ink">
        <TrackingPixels />
        {children}
      </body>
    </html>
  );
}
