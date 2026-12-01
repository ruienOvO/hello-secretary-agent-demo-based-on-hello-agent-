import { tabs as mainTabs, type Tab } from "../Workspace";

export function BottomNav({ activeTab, setActiveTab }: { activeTab: Tab | "settings"; setActiveTab: (tab: Tab) => void }) {
  return (
    <nav aria-label="工作台" className="bottom-tabbar fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 px-2 pb-[max(env(safe-area-inset-bottom),0.45rem)] pt-1.5 backdrop-blur-xl md:hidden">
      {mainTabs.map((tab) => {
        const active = activeTab === tab.key;
        return (
          <button
            key={tab.key}
            aria-current={active ? "page" : undefined}
            className={`bottom-tab flex min-h-[3.6rem] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold tracking-wide transition ${active ? "text-orange-300" : "text-slate-500 hover:text-slate-300"}`}
            onClick={() => setActiveTab(tab.key)}
          >
            <span aria-hidden="true" className={`bottom-tab-icon grid h-7 w-7 place-items-center rounded-lg text-[18px] leading-none transition ${active ? "bg-orange-500 text-black shadow-lg shadow-orange-500/20" : "text-slate-500"}`}>{tab.icon}</span>
            <span>{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
