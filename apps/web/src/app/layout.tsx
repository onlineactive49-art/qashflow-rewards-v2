import type { Metadata } from 'next';
import { TrackingPixels } from '@/components/TrackingPixels';
import './globals.css';

export const metadata: Metadata = {
  title: 'QashFlow Rewards V2 — منصة التجارة بالعمولة والمكافآت',
  description:
    'منصة عربية-عالمية متكاملة للتسويق بالعمولة للمنتجات الملموسة والرقمية والخدمات المشروعة مع دفتر محاسبي مزدوج.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800&family=JetBrains+Mono:wght@500;700&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen antialiased bg-[#F8FAFC] text-[#0F2854]">
        <TrackingPixels />
        {children}
      </body>
    </html>
  );
}
