import './globals.css';

export const metadata = {
  title: 'Manechi Pizzería · Panel',
  description: 'Manechi Pizzería — pizzas salvajes 🐒🍕',
  icons: {
    apple: { url: '/icon.png', sizes: '256x256', type: 'image/png' }
  }
};

export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
