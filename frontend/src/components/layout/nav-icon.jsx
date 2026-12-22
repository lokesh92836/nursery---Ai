import { Home, LayoutDashboard, ClipboardList, Stethoscope, ShieldCheck, Warehouse, Bean, Sprout, Box, QrCode, ScanLine, Award, TrendingUp, Bot, MapPin, Layers, Wheat, FlaskConical, Droplets, CloudSun, Cpu, ShieldAlert, Workflow, Store, Package, BarChart3, Wallet, Landmark, FileText, Bell, Settings, } from "lucide-react";
const ICON_MAP = {
    Home,
    LayoutDashboard,
    ClipboardList,
    Stethoscope,
    ShieldCheck,
    Warehouse,
    Bean,
    Sprout,
    Box,
    QrCode,
    ScanLine,
    Award,
    TrendingUp,
    Bot,
    MapPin,
    Layers,
    Wheat,
    FlaskConical,
    Droplets,
    CloudSun,
    Cpu,
    ShieldAlert,
    Workflow,
    Store,
    Package,
    BarChart3,
    Wallet,
    Landmark,
    FileText,
    Bell,
    Settings,
};
export function NavIcon({ name, className = "h-4 w-4", }) {
    const Icon = ICON_MAP[name] ?? Sprout;
    return <Icon className={className} aria-hidden="true"/>;
}
