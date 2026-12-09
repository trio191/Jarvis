export function Logo({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid size-8 place-items-center rounded-lg bg-brand text-sm font-bold text-white shadow-sm">J</div>
      <div className="leading-tight">
        <p className={light ? "font-semibold text-white" : "font-semibold text-gray-900"}>JARVIS</p>
        <p className={light ? "text-[11px] text-white/50" : "text-[11px] text-muted"}>WhatsApp AI assistant</p>
      </div>
    </div>
  );
}
