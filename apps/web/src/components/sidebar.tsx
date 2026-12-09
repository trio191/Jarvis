"use client";

import clsx from "clsx";
import {
  BookOpen,
  Brain,
  FlaskConical,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessagesSquare,
  Package,
  Settings,
  Smartphone,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/(auth)/actions";
import { Logo } from "./logo";

const groups = [
  {
    label: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/dashboard/conversations", label: "Conversations", icon: MessagesSquare },
      { href: "/dashboard/broadcast", label: "Broadcast", icon: Megaphone },
    ],
  },
  {
    label: "Train JARVIS",
    items: [
      { href: "/dashboard/training", label: "Business & rules", icon: Brain },
      { href: "/dashboard/faqs", label: "FAQs", icon: HelpCircle },
      { href: "/dashboard/products", label: "Products & prices", icon: Package },
      { href: "/dashboard/documents", label: "Documents", icon: BookOpen },
      { href: "/dashboard/playground", label: "Test chat", icon: FlaskConical },
    ],
  },
  {
    label: "Setup",
    items: [
      { href: "/dashboard/whatsapp", label: "WhatsApp", icon: Smartphone },
      { href: "/dashboard/settings", label: "Settings & API", icon: Settings },
    ],
  },
];

export function Sidebar({ businessName, userName, attention }: { businessName: string; userName: string; attention: number }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/dashboard" ? pathname === href : pathname.startsWith(href));

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col bg-ink text-white">
      <div className="px-5 py-5">
        <Logo light />
      </div>
      <div className="mx-3 mb-4 rounded-lg bg-ink-2 px-3 py-2.5">
        <p className="text-[11px] uppercase tracking-wide text-white/40">Workspace</p>
        <p className="truncate text-sm font-medium">{businessName}</p>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="mb-1.5 px-3 text-[11px] font-medium uppercase tracking-wide text-white/35">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className={clsx(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition",
                      isActive(href) ? "bg-white/10 font-medium text-white" : "text-white/60 hover:bg-white/5 hover:text-white",
                    )}
                  >
                    <Icon className={clsx("size-4", isActive(href) && "text-brand")} />
                    <span className="flex-1">{label}</span>
                    {href === "/dashboard/conversations" && attention > 0 && (
                      <span className="rounded-full bg-amber-400 px-1.5 text-[11px] font-semibold text-ink">{attention}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 px-2 py-2">
          <div className="grid size-8 place-items-center rounded-full bg-ink-3 text-xs font-semibold uppercase">{userName.slice(0, 2)}</div>
          <p className="flex-1 truncate text-sm text-white/80">{userName}</p>
          <form action={logout}>
            <button className="rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white" title="Log out">
              <LogOut className="size-4" />
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
