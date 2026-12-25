import {
  Home, GraduationCap, HeartPulse, Lightbulb, Smartphone, Landmark, Car,
  CreditCard, Repeat, Gamepad2, Tag, HandCoins, FileText, AlertTriangle,
  ShoppingCart, Utensils, Coffee, PawPrint, Baby, Plane, Gift, Dumbbell,
  Shirt, Briefcase, Fuel, Wifi, BookOpen, Music, Heart, PiggyBank, Wrench, Pill,
  Wallet, Banknote, Laptop, Coins, Hammer, Store, Sparkles, Leaf, Package, PartyPopper,
} from "lucide-react-native";

/* lucide-react-native expoe os mesmos nomes de lucide-react, entao a string do
   catalogo serve aos dois lados — so esta tabela de traducao e especifica. */
const ICONS = {
  Home, GraduationCap, HeartPulse, Lightbulb, Smartphone, Landmark, Car,
  CreditCard, Repeat, Gamepad2, Tag, HandCoins, FileText, AlertTriangle,
  ShoppingCart, Utensils, Coffee, PawPrint, Baby, Plane, Gift, Dumbbell,
  Shirt, Briefcase, Fuel, Wifi, BookOpen, Music, Heart, PiggyBank, Wrench, Pill,
  Wallet, Banknote, Laptop, Coins, Hammer, Store, Sparkles, Leaf, Package, PartyPopper,
};

export const iconFor = (name) => ICONS[name] || Tag;

/* Traco dos SVG do kit (assets/icons/*.svg: stroke-width 1.7, pontas redondas).
   Os do lucide ja sao redondos; so o peso muda. */
export const STROKE = 1.7;
