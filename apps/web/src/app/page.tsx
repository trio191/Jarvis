import { Bot, FileText, MessageCircle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/logo";
import { getCurrentAccount } from "@/lib/auth";

export const dynamic = "force-dynamic";

const features = [
  { icon: MessageCircle, title: "Connect with a QR scan", text: "Link your business WhatsApp in seconds. JARVIS answers customers 24/7." },
  { icon: Bot, title: "Train it your way", text: "Tell JARVIS about your business, rules, tone, FAQs and prices — no code." },
  { icon: FileText, title: "Learns from your documents", text: "Upload menus, price lists and policies. JARVIS finds the right answer." },
  { icon: ShieldCheck, title: "You stay in control", text: "Reply yourself any time and JARVIS steps back. Get alerts when a human is needed." },
];

export default async function Home() {
  if (await getCurrentAccount()) redirect("/dashboard");
  return (
    <main className="min-h-screen bg-ink text-white">
      <div className="mx-auto max-w-6xl px-6">
        <nav className="flex items-center justify-between py-6">
          <Logo light />
          <div className="flex items-center gap-3 text-sm">
            <Link href="/login" className="rounded-lg px-4 py-2 text-white/80 hover:text-white">Log in</Link>
            <Link href="/signup" className="rounded-lg bg-brand px-4 py-2 font-medium hover:bg-brand-dark">Start free</Link>
          </div>
        </nav>

        <section className="py-20 md:py-28">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/70">
            <span className="size-1.5 rounded-full bg-brand" /> Powered by Groq · GPT-OSS 120B
          </p>
          <h1 className="max-w-3xl text-4xl font-semibold tracking-tight md:text-6xl">
            Your business on WhatsApp, answered in seconds.
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-white/60">
            JARVIS is an AI assistant you train on your own business. It replies to customers in English, Urdu or Roman Urdu,
            quotes only your real prices, and hands over to you when it should.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Link href="/signup" className="rounded-lg bg-brand px-6 py-3 font-medium hover:bg-brand-dark">Create your assistant</Link>
            <Link href="/login" className="rounded-lg border border-white/15 px-6 py-3 font-medium text-white/80 hover:bg-white/5">I have an account</Link>
          </div>
        </section>

        <section className="grid gap-4 pb-24 sm:grid-cols-2 lg:grid-cols-4">
          {features.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-xl border border-white/10 bg-ink-2 p-5">
              <Icon className="mb-4 size-5 text-brand" />
              <h3 className="font-medium">{title}</h3>
              <p className="mt-1.5 text-sm text-white/55">{text}</p>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
