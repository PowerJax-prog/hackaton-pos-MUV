import { Croissant, CupSoda, Package, ShoppingBasket, Cookie } from 'lucide-react'

export const ALL_CATEGORIES = 'Todos'
export const CATEGORY_TABS = [ALL_CATEGORIES, 'Bebidas', 'Botanas', 'Abarrotes']

// Ícono y color por categoría. Los productos sin categoría (p. ej. los del backend) usan "General".
const CATEGORY_META = {
  Bebidas: { icon: CupSoda, color: 'text-cat-drinks', bg: 'bg-cat-drinks/15' },
  Botanas: { icon: Cookie, color: 'text-cat-snacks', bg: 'bg-cat-snacks/15' },
  Abarrotes: { icon: ShoppingBasket, color: 'text-cat-grocery', bg: 'bg-cat-grocery/15' },
  Panadería: { icon: Croissant, color: 'text-cat-grocery', bg: 'bg-cat-grocery/15' },
}
const GENERAL = { icon: Package, color: 'text-cat-general', bg: 'bg-cat-general/15' }

export const categoryMeta = (category) => CATEGORY_META[category] ?? GENERAL
