import { useRef } from "react";
import type { ReactNode } from "react";

import { tabs as mainTabs, type Tab } from "../Workspace";
import { BottomNav } from "./BottomNav";
import { FloatingActionButton } from "./FloatingActionButton";
type TabKey = Tab | "settings";

export function AppShell({
  activeTab,
  setActiveTab,
  children,
  assistantPanel,
  dialogs,
  openMainAction,
  openSecondaryAction,
  openSettings,
  themeSkin = "midnight",
  themeAccent = "orange",
  themeMode = "dark",
  mobileAssistantActive = false,
}: {
  activeTab: TabKey;
  setActiveTab: (tab: Tab) => void;
  children: ReactNode;
  assistantPanel: ReactNode;
  dialogs: ReactNode;
  openMainAction: () => void;
  openSecondaryAction?: () => void;
  openSettings?: () => void;
  themeSkin?: string;
  themeAccent?: string;
  themeMode?: string;
  mobileAssistantActive?: boolean;
}) {
  const normalizedMode = themeMode === "light" ? "light" : "dark";
  const modeClass = normalizedMode === "light" ? "app-light" : "app-dark";
  const tabOrder: TabKey[] = [...mainTabs.map(tab => tab.key), "settings"];
  const previousTabRef = useRef<TabKey>(activeTab);
  const previousTab = previousTabRef.current;
  const previousIndex = tabOrder.indexOf(previousTab);
  const activeIndex = tabOrder.indexOf(activeTab);
  const tabTransitionDirection = activeIndex >= previousIndex ? "forward" : "back";
  if (previousTab !== activeTab) previousTabRef.current = activeTab;
  const lightShellStyle = normalizedMode === "light"
    ? { background: "var(--app-bg, linear-gradient(180deg, #ffffff 0%, #f8fafc 48%, #eef2f7 100%))", color: "#0f172a", colorScheme: "light" as const }
    : undefined;

  return (
    <main data-theme={normalizedMode} data-skin={themeSkin} data-accent={themeAccent} style={lightShellStyle} className={`${modeClass} app-shell app-mode-${normalizedMode} app-skin-${themeSkin} app-accent-${themeAccent} ${mobileAssistantActive ? "app-shell-mobile-assistant-active" : ""} min-h-screen antialiased`}>
      <div className="app-shell-layout mx-auto grid min-h-screen max-w-[1760px] gap-2 px-2 pb-28 pt-2 text-[13px] md:gap-4 md:grid-cols-[minmax(0,1fr)_minmax(420px,34vw)] md:px-6 md:pb-6 md:pt-6 md:text-base xl:grid-cols-[minmax(0,1fr)_minmax(480px,35vw)]">
        <div className="app-shell-primary min-w-0">
          <header className="hidden items-center justify-between gap-4 md:flex">
            <div>
              <h1 className="text-2xl font-semibold">HelloSecretary</h1>
              <p className="mt-1 text-sm text-slate-400">今天优先，智能秘书协助安排。</p>
            </div>
            <nav className="flex flex-wrap justify-end gap-2" aria-label="工作台">
              {mainTabs.map((tab) => (
                <button
                  key={tab.key}
                  aria-current={activeTab === tab.key ? "page" : undefined}
                  className={`rounded-xl px-4 py-2 text-sm transition ${activeTab === tab.key ? "bg-orange-500 text-black" : "bg-white/[0.035] text-slate-300 hover:bg-white/[0.08]"}`}
                  onClick={() => setActiveTab(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
            <button
              className={`rounded-xl px-3 py-2 text-xs transition ${activeTab === "settings" ? "bg-orange-500 text-black" : "bg-white/[0.025] text-slate-400 hover:bg-white/[0.06]"}`}
              type="button"
              onClick={openSettings}
            >
              设置
            </button>
          </header>
          <div className="app-tab-stage">
            <div key={activeTab} className={`app-tab-page app-tab-page-${tabTransitionDirection}`}>
              {children}
            </div>
          </div>
        </div>
        <aside aria-label="智能秘书" role={mobileAssistantActive ? "dialog" : undefined}
          aria-modal={mobileAssistantActive || undefined} className={mobileAssistantActive
          ? "assistant-sheet-overlay assistant-standalone-page fixed inset-0 z-50 md:sticky md:inset-auto md:top-6 md:h-[calc(100vh-3rem)]"
          : "sticky top-6 hidden h-[calc(100vh-3rem)] min-h-0 md:block"}>
          <div className={mobileAssistantActive ? "assistant-standalone-inner h-full min-h-0" : "h-full min-h-0"}>{assistantPanel}</div>
        </aside>
      </div>
      {!mobileAssistantActive && <BottomNav activeTab={activeTab} setActiveTab={setActiveTab} />}
      {!mobileAssistantActive && (
        <div className="md:hidden">
          <FloatingActionButton onClick={openMainAction} onLongPress={activeTab === "time" ? openSecondaryAction : undefined} label="打开智能秘书" />
        </div>
      )}
      {dialogs}
    </main>
  );
}
