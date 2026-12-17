import type { Metadata, Viewport } from 'next';
import { Sora } from 'next/font/google';
import './globals.css';
import { headers } from 'next/headers';

export const metadata: Metadata = {
  title: 'Fazoo Admin',
  description: 'Field-force management portal',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Fazoo',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#15223E',
};

const sora = Sora({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sora',
  display: 'swap',
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" className={sora.variable}>
      <body>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `if('serviceWorker' in navigator){var hadController=!!navigator.serviceWorker.controller;var key='fazoo:sw-reloaded';navigator.serviceWorker.addEventListener('controllerchange',function(){if(!hadController)return;if(sessionStorage.getItem(key))return;sessionStorage.setItem(key,'1');window.location.reload()});window.addEventListener('load',function(){try{sessionStorage.removeItem(key)}catch(e){}navigator.serviceWorker.register('/sw.js?v=4',{updateViaCache:'none'}).then(function(reg){reg.update()}).catch(function(){})})}`,
          }}
        />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-primary focus:px-4 focus:py-2 focus:text-white focus:outline-none"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
