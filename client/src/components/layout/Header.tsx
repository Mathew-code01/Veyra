// client/src/components/layout/Header.tsx

import { ArrowRight, Command, Settings2, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui/Badge";

export function Header() {
  return (
    <header className="sticky top-0 z-30 flex h-[60px] shrink-0 items-center justify-between border-b border-[#e9e9ed] bg-[#f8f8fa]/90 px-4 backdrop-blur-xl sm:px-7">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 text-[11px] text-[#8a8b94]">
          <Command size={13} className="text-[#aaaab1]" />

          <span className="hidden sm:inline">Veyra Workspace</span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="hidden items-center gap-1.5 rounded-full border border-[#e8e8ed] bg-white px-2.5 py-1 text-[10px] font-medium text-[#737580] sm:inline-flex"><Sparkles size={11} className="text-[#7261d4]" /> Desktop app</span>

        <Link to="/interview/setup" className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-[#292638] px-3 text-xs font-semibold text-white transition hover:-translate-y-0.5 hover:bg-[#423a61] sm:px-4 sm:text-sm"><span className="hidden sm:inline">New practice</span><span className="sm:hidden">Practice</span><ArrowRight size={14} /></Link>
        <Link to="/settings" aria-label="Open settings" className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#e8e8ed] bg-white text-[#777882] transition hover:bg-[#f1f0f4] hover:text-[#302d3d]"><Settings2 size={16} /></Link>
      </div>
    </header>
  );
}
