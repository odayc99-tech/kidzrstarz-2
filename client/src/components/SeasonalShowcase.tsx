import { Link } from "wouter";
import { ArrowRight, Gift, Sparkles } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { ThemeIllustration, themeGroup } from "@/components/ThemeCardPicker";
import type { PublicTheme } from "@shared/experienceCatalog";

export default function SeasonalShowcase() {
  const catalog = trpc.themes.listPublic.useQuery();
  const themes = ((catalog.data?.themes ?? []) as PublicTheme[])
    .filter(theme => ["holidays", "birthdays"].includes(themeGroup(theme.category)))
    .slice(0, 8);
  // A discovery outage must never block the homepage or invent hidden themes.
  if (!themes.length) return null;
  return (
    <section aria-labelledby="seasonal-adventures-title" className="bg-gradient-to-b from-white to-purple-50/70 py-14 sm:py-20">
      <div className="container">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 flex items-center gap-2 text-sm font-bold text-pink-600"><Gift className="h-4 w-4" /> A reason to make a little magic</p>
            <h2 id="seasonal-adventures-title" className="text-3xl font-bold text-slate-900 sm:text-4xl" style={{ fontFamily: "'Fredoka', sans-serif" }}>Big adventures. Special moments.</h2>
            <p className="mt-3 max-w-xl text-slate-600">A sparkling holiday, a birthday blastoff, or just a wonderfully ordinary day. Pick their next adventure.</p>
          </div>
          <Link href="/upload" className="inline-flex items-center gap-2 text-sm font-bold text-purple-700 hover:text-pink-600">Explore all adventures <ArrowRight className="h-4 w-4" /></Link>
        </div>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {themes.map(theme => (
            <Link key={theme.id} href={`/upload?theme=${encodeURIComponent(theme.id)}`} className="group overflow-hidden rounded-3xl border border-purple-100 bg-white shadow-sm transition-shadow hover:shadow-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-purple-300">
              <ThemeIllustration theme={theme} className="aspect-[4/3] w-full object-cover" />
              <div className="p-4 sm:p-5">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-pink-600">{themeGroup(theme.category) === "birthdays" ? "Birthday magic" : "Holiday adventure"}</p>
                <h3 className="text-base font-bold leading-snug text-slate-900 sm:text-lg" style={{ fontFamily: "'Fredoka', sans-serif" }}>{theme.title}</h3>
                <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-600 sm:text-sm">{theme.description}</p>
                <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-purple-700"><Sparkles className="h-3.5 w-3.5" /> Choose this adventure <ArrowRight className="h-3.5 w-3.5" /></span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
