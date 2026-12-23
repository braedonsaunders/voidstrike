import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Orbitron } from 'next/font/google';
import './globals.css';
import { InterfaceSounds } from '@/components/audio/InterfaceSounds';
import { ServiceWorkerRegistrar } from '@/components/pwa/ServiceWorkerRegistrar';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const orbitron = Orbitron({ subsets: ['latin'], variable: '--font-orbitron' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains' });

const TITLE = 'Voidstrike - real-time strategy in your browser';
const DESCRIPTION =
  'Three races, one battlefield. Play against the computer or your friends, right in the browser. Nothing to install.';

export const metadata: Metadata = {
  metadataBase: new URL('https://voidstrike-five.vercel.app'),
  title: TITLE,
  description: DESCRIPTION,
  // What a link looks like when it is shared. The picture is opengraph-image.jpg
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Voidstrike',
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: { card: 'summary_large_image' },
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
  themeColor: '#ff9a40',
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
