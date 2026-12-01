import type { ReactNode } from "react";

export function DarkCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`app-card rounded-2xl bg-white/[0.045] p-3 shadow-[0_18px_60px_rgba(0,0,0,0.22)] backdrop-blur md:p-5 ${className}`}>{children}</section>;
}

export type MobileTopBarActions = {
  openSettings: () => void;
  openAssistant: () => void;
};

export function MobileTopBar({ title, openSettings, openAssistant }: MobileTopBarActions & { title: string }) {
  return (
    <header className="mobile-top-chrome flex items-center justify-between md:hidden">
      <button className="app-icon-button grid h-9 w-9 place-items-center rounded-xl bg-white/[0.045] text-lg leading-none" type="button" onClick={openAssistant} aria-label="打开助手面板">≡</button>
      <div className="text-center">
        <p className="text-[10px] text-slate-500">HelloSecretary</p>
        <h1 className="text-base font-semibold leading-tight">{title}</h1>
      </div>
      <button className="app-icon-button grid h-9 w-9 place-items-center rounded-xl bg-white/[0.045] text-lg leading-none" type="button" onClick={openSettings} aria-label="打开设置"><span aria-hidden="true">⚙</span></button>
    </header>
  );
}
