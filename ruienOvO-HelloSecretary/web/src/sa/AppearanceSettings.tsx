import { useState } from "react";
import { CallHistory } from "./CallHistory";
import { ModelConnectionSettings } from "./ModelConnectionSettings";
import type { ThemeAccent, ThemeMode, ThemeSkin } from "./theme";

const skinOptions: Array<{
  value: ThemeSkin;
  darkLabel: string;
  lightLabel: string;
  darkDescription: string;
  lightDescription: string;
  darkPreview: string;
  lightPreview: string;
}> = [
  {
    value: "midnight",
    darkLabel: "深夜黑",
    lightLabel: "晨雾白",
    darkDescription: "高对比黑底，适合夜间长期使用。",
    lightDescription: "对应深夜黑的清爽白底，文字对比最强。",
    darkPreview: "from-[#000000] via-[#000000] to-[#000000]",
    lightPreview: "from-white via-slate-50 to-slate-200",
  },
  {
    value: "graphite",
    darkLabel: "石墨灰",
    lightLabel: "石墨白",
    darkDescription: "低对比灰黑，界面更柔和克制。",
    lightDescription: "对应石墨灰的浅灰纸面，边界更柔和。",
    darkPreview: "from-[#101113] via-[#1a1c20] to-[#0d0f12]",
    lightPreview: "from-[#ffffff] via-[#f4f4f5] to-[#e4e7ec]",
  },
  {
    value: "aurora",
    darkLabel: "极光蓝",
    lightLabel: "极光雾蓝",
    darkDescription: "冷色玻璃感，适合信息密度高的桌面。",
    lightDescription: "对应极光蓝的淡蓝白底，信息块更通透。",
    darkPreview: "from-[#07111f] via-[#0f1b2d] to-[#05070d]",
    lightPreview: "from-[#f8fbff] via-[#eaf6ff] to-[#dbeafe]",
  },
  {
    value: "warm",
    darkLabel: "暖夜棕",
    lightLabel: "暖昼米",
    darkDescription: "暖色暗底，和橙色主题更协调。",
    lightDescription: "对应暖夜棕的米白底，长时间看更温和。",
    darkPreview: "from-[#120b08] via-[#1b1410] to-[#080605]",
    lightPreview: "from-[#fffdf8] via-[#fff7ed] to-[#fed7aa]",
  },
];

const accentOptions: Array<{ value: ThemeAccent; label: string; color: string; soft: string }> = [
  { value: "orange", label: "暖橙", color: "#f97316", soft: "#fdba74" },
  { value: "sky", label: "天蓝", color: "#38bdf8", soft: "#7dd3fc" },
  { value: "violet", label: "紫罗兰", color: "#8b5cf6", soft: "#c4b5fd" },
  { value: "emerald", label: "祖母绿", color: "#10b981", soft: "#6ee7b7" },
  { value: "rose", label: "玫瑰", color: "#f43f5e", soft: "#fda4af" },
  { value: "amber", label: "琥珀", color: "#f59e0b", soft: "#fcd34d" },
];

export interface AppearanceSettingsProps {
  mode: ThemeMode;
  skin: ThemeSkin;
  accent: ThemeAccent;
  onMode: (mode: ThemeMode) => void;
  onSkin: (skin: ThemeSkin) => void;
  onAccent: (accent: ThemeAccent) => void;
  onBack: () => void;
  onModelConnectionChange: () => void;
}

export function AppearanceSettings({ mode, skin, accent, onMode, onSkin, onAccent, onBack, onModelConnectionChange }: AppearanceSettingsProps) {
  const [section, setSection] = useState<"appearance" | "calls" | "connection">("appearance");

  return (
    <div className="md:mt-8">
      <header className="mobile-top-chrome flex items-center justify-between">
        <button className="app-icon-button grid h-9 w-9 place-items-center rounded-xl bg-white/[0.045] text-xl" type="button" onClick={onBack} aria-label="返回上一页">←</button>
        <div className="text-center">
          <p className="text-[10px] text-slate-500">HelloSecretary</p>
          <h1 className="text-base font-semibold leading-tight">设置</h1>
        </div>
        <span className="h-9 w-9" aria-hidden="true" />
      </header>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="设置分类">
        <button className={`btn ${section === "appearance" ? "primary" : ""}`} type="button"
          aria-pressed={section === "appearance"} onClick={() => setSection("appearance")}>外观</button>
        <button className={`btn ${section === "connection" ? "primary" : ""}`} type="button"
          aria-pressed={section === "connection"} onClick={() => setSection("connection")}>模型连接</button>
        <button className={`btn ${section === "calls" ? "primary" : ""}`} type="button"
          aria-pressed={section === "calls"} onClick={() => setSection("calls")}>调用记录</button>
      </div>
      {section === "connection" && <ModelConnectionSettings onChanged={onModelConnectionChange} />}
      {section === "calls" && <CallHistory />}
      {section === "appearance" && <section className="app-card mt-3 rounded-2xl bg-white/[0.045] p-3 shadow-[0_18px_60px_rgba(0,0,0,0.22)] backdrop-blur md:mt-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">个性化外观</h2>
                  <p className="mt-1 text-sm text-slate-400">切换皮肤和主题色；设置保存在当前浏览器，不影响任务和数据。</p>
                </div>
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-slate-400">实时预览</span>
              </div>

              <section className="mt-5">
                <h3 className="text-sm font-semibold text-slate-200">白天 / 黑夜</h3>
                <div className="mt-3 inline-flex rounded-2xl border border-white/10 bg-white/[0.035] p-1">
                  {([
                    { value: "dark", label: "黑夜" },
                    { value: "light", label: "白天" },
                  ] as Array<{ value: ThemeMode; label: string }>).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${mode === option.value ? "bg-orange-500 text-black" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"}`}
                      aria-pressed={mode === option.value}
                      onClick={() => onMode(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="mt-5">
                <h3 className="text-sm font-semibold text-slate-200">皮肤</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {skinOptions.map((option) => {
                    const light = mode === "light";
                    const label = light ? option.lightLabel : option.darkLabel;
                    const description = light ? option.lightDescription : option.darkDescription;
                    const preview = light ? option.lightPreview : option.darkPreview;
                    const previewBlockClass = light ? "bg-slate-900/10" : "bg-white/15";
                    const previewBlockSoftClass = light ? "bg-slate-900/10" : "bg-white/10";
                    const previewBlockStrongClass = light ? "bg-slate-900/20" : "bg-white/20";
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`overflow-hidden rounded-2xl border p-0 text-left transition ${
                          skin === option.value ? "border-orange-400 bg-white/[0.07]" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
                        }`}
                        aria-pressed={skin === option.value}
                      onClick={() => onSkin(option.value)}
                      >
                        <div className={`h-20 bg-gradient-to-br ${preview}`}>
                          <div className="flex h-full items-end gap-1 p-3">
                            <span className={`h-7 w-12 rounded-lg ${previewBlockClass}`} />
                            <span className={`h-10 w-16 rounded-lg ${previewBlockSoftClass}`} />
                            <span className={`h-5 w-9 rounded-lg ${previewBlockStrongClass}`} />
                          </div>
                        </div>
                        <div className="p-3">
                          <p className="text-sm font-semibold text-slate-100">{label}</p>
                          <p className="mt-1 text-xs leading-relaxed text-slate-500">{description}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="mt-6">
                <h3 className="text-sm font-semibold text-slate-200">主题色</h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
                  {accentOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`flex items-center gap-3 rounded-2xl border px-3 py-3 text-left transition ${
                        accent === option.value ? "border-orange-400 bg-white/[0.07]" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                      aria-pressed={accent === option.value}
                      onClick={() => onAccent(option.value)}
                    >
                      <span
                        className="grid h-9 w-9 place-items-center rounded-full text-xs font-semibold text-black shadow-lg"
                        style={{ background: `linear-gradient(135deg, ${option.soft}, ${option.color})` }}
                      >
                        {accent === option.value ? "✓" : ""}
                      </span>
                      <span>
                        <span className="block text-sm font-semibold text-slate-100">{option.label}</span>
                        <span className="block text-xs text-slate-500">{option.color}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="mt-6 rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-xs text-slate-500">预览</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1.2fr]">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                    <p className="text-sm font-semibold">今天优先</p>
                    <p className="mt-2 text-xs leading-relaxed text-slate-400">卡片、按钮、时间块和聊天气泡会跟随主题色变化。</p>
                    <span className="mt-4 inline-block rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-black">主要按钮</span>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <div className="max-w-[82%] rounded-2xl bg-orange-500 px-3 py-2 text-sm text-white">试试这个主题。</div>
                    <div className="mt-3 max-w-[82%] rounded-2xl bg-white/[0.06] px-3 py-2 text-sm text-slate-200">已换好，你可以继续聊天。</div>
                  </div>
                </div>
              </section>
      </section>}
    </div>
  );
}
