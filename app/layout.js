import './globals.css';

export const metadata = {
  title: 'Mini Compilador',
  description: 'Análisis léxico, sintáctico y semántico en el navegador',
};

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
