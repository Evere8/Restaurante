export const metadata = {
  title: 'Pedidos · Equipo',
  robots: { index: false, follow: false },
  manifest: '/equipo.webmanifest',
  appleWebApp: { capable: true, title: 'Pedidos', statusBarStyle: 'default' },
  icons: { apple: '/equipo192.png', icon: '/equipo192.png' },
}
export const viewport = { themeColor: '#153329' }
export default function Layout({ children }) {
  return children
}
