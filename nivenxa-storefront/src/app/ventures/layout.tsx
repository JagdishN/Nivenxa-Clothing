// /ventures is a placeholder ("coming soon", not indexed). It needs no navigation, cart, sign-in, toast or translation provider, so none is
// initialised here: before this change it loaded the whole Studio provider stack and the Studio navbar and footer for one line of text.
export default function VenturesLayout({ children }: { children: React.ReactNode }) {
  return <main>{children}</main>
}
