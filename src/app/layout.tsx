import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Orbitron } from 'next/font/google';
import './globals.css';
import { InterfaceSounds } from '@/components/audio/InterfaceSounds';
import { ServiceWorkerRegistrar } from '@/components/pwa/ServiceWorkerRegistrar';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const orbitron = Orbitron({ subsets: ['latin'], variable: '--font-orbitron' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains' });

export const metadata: Metadata = {
  title: 'VOIDSTRIKE - Browser-Based RTS',
  description:
    'A competitive real-time strategy game built for the browser. Command your forces, gather resources, and dominate the battlefield.',
  keywords: ['RTS', 'strategy', 'game', 'browser', 'multiplayer', 'competitive'],
  icons: {
    icon: [
      { url: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'VOIDSTRIKE',
  },
  applicationName: 'VOIDSTRIKE',
};

export const viewport: Viewport = {
  themeColor: '#0a0015',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${orbitron.variable} ${mono.variable}`}>
      <body className="font-sans bg-black text-white antialiased">
        <ServiceWorkerRegistrar />
        <InterfaceSounds />
        {children}
      </body>
    </html>
  );
}
