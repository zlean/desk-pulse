import React, { useMemo, useState } from 'react'
import {
  Box,
  Check,
  ExternalLink,
  EyeOff,
  LayoutGrid,
  Loader2,
  Pencil,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2
} from 'lucide-react'
import type {
  AccentPalette,
  AppStateSnapshot,
  BlueprintAccessory,
  BlueprintArchetype,
  BlueprintEars,
  BlueprintEyeStyle,
  BlueprintMaterial,
  BlueprintOrbitCharm,
  CustomPetBlueprint,
  DisplayMode
} from '@shared/types'
import { ACCENT_TOKENS, PET_PRESETS, WIDGET_PRESETS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { PetStage3D } from '@renderer/components/pets/PetStage3D'
import { StaticWidget } from '@renderer/components/widgets/StaticWidget'

interface AppearanceViewProps {
  snapshot: AppStateSnapshot
}

const FREE_3D_SITES = [
  { label: '腾讯混元 3D（免费网页生成 .glb）', url: 'https://3d.hunyuan.tencent.com' },
  { label: 'Tripo Studio（免费网页额度）', url: 'https://studio.tripo3d.ai' },
  { label: 'Sketchfab（免费开源 .glb 模型库）', url: 'https://sketchfab.com/features/free-3d-models' }
]

const AI_3D_PROMPTS = [
  '薄荷绿釉面陶瓷机械小猫，头戴金色小皇冠，发光冰蓝眼睛',
  '草莓奶昔粉红磨砂软糖小熊，戴着炫酷耳机和星辰光点',
  '黑曜石赛博机甲兔，透明护目镜，冰蓝极光光环',
  '雾面晶透冰蓝小萌龙，头顶发芽小草和环绕星轨'
]

const ARCHETYPE_LABELS: Record<BlueprintArchetype, string> = {
  bot: '机甲',
  critter: '萌宠',
  spirit: '星灵',
  bear: '小熊',
  bunny: '奶兔',
  dragon: '小龙'
}

const EARS_LABELS: Record<BlueprintEars, string> = {
  cat: '猫耳',
  bunny: '兔耳',
  bear: '熊耳',
  fox: '狐耳',
  horns: '龙角',
  antenna: '天线',
  none: '无'
}

const ACCESSORY_LABELS: Record<BlueprintAccessory, string> = {
  halo: '光环',
  crown: '皇冠',
  sprout: '发芽',
  headphones: '耳机',
  star: '星芒',
  visor: '护目镜',
  none: '无'
}

const MATERIAL_LABELS: Record<BlueprintMaterial, string> = {
  ceramic: '釉面陶瓷',
  matte_vinyl: '磨砂潮玩',
  frosted_glass: '雾面琉璃',
  metallic: '拉丝钛金',
  iridescent: '极光幻彩'
}

const EYE_STYLE_LABELS: Record<BlueprintEyeStyle, string> = {
  led: 'LED屏',
  bead: '黑曜珠',
  starry: '星辰眼',
  happy: '笑眯眼'
}

const ORBIT_LABELS: Record<BlueprintOrbitCharm, string> = {
  stars: '星辰',
  rings: '光环',
  orbs: '光球',
  none: '无'
}

function buildBlueprintTagline(material: BlueprintMaterial, archetype: BlueprintArchetype): string {
  return `${MATERIAL_LABELS[material]} · ${ARCHETYPE_LABELS[archetype]}潮玩`
}

export const AppearanceView: React.FC<AppearanceViewProps> = ({ snapshot }) => {
  const { settings, customModels, customBlueprints, todos } = snapshot
  const [previewMood, setPreviewMood] = useState<'idle' | 'happy' | 'alert'>('idle')
  const [pulseCount, setPulseCount] = useState(0)
  const [importing, setImporting] = useState(false)
  const [draggingFile, setDraggingFile] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)

  // AI 3D Workshop state (100% free: uses configured LLM or built-in offline 3D designer)
  const [aiPrompt, setAiPrompt] = useState(AI_3D_PROMPTS[0])
  const [generatingBp, setGeneratingBp] = useState(false)
  const [draftBlueprint, setDraftBlueprint] = useState<CustomPetBlueprint | null>(null)
  const [aiMessage, setAiMessage] = useState<string | null>(null)

  const bridge = useMemo(() => getBridge(), [])
  const palette = ACCENT_TOKENS[settings.accent] ?? ACCENT_TOKENS.iris

  const activeSavedBlueprint = useMemo(
    () =>
      customBlueprints.find((b) => b.id === settings.customBlueprintId) ?? customBlueprints[0],
    [customBlueprints, settings.customBlueprintId]
  )

  const previewPreset = draftBlueprint ? 'blueprint' : settings.petPreset
  const previewBlueprint = draftBlueprint ?? activeSavedBlueprint

  const handleImportGlb = async (): Promise<void> => {
    setImportError(null)
    setImporting(true)
    try {
      await bridge.importModel()
      setDraftBlueprint(null)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入 3D 模型失败')
    } finally {
      setImporting(false)
    }
  }

  const handleDropGlb = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDraggingFile(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    setImportError(null)
    setImporting(true)
    try {
      await bridge.importModelFile(file)
      setDraftBlueprint(null)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '拖拽导入 3D 模型失败')
    } finally {
      setImporting(false)
    }
  }

  const handleGenerateBlueprint = async (overridePrompt?: string): Promise<void> => {
    const prompt = (overridePrompt ?? aiPrompt).trim()
    if (!prompt || generatingBp) return
    setGeneratingBp(true)
    setAiMessage(null)
    try {
      const res = await bridge.generatePetBlueprint(prompt)
      setDraftBlueprint(res.blueprint)
      setPulseCount((c) => c + 1)
      setAiMessage(
        res.warning
          ? res.warning
          : `已由 ${res.engine === 'llm' ? `AI 模型 (${settings.ai.llmModel})` : '本地 3D 设计师引擎'} 生成「${res.blueprint.name}」，可上方 360° 拖拽预览并微调材质！`
      )
    } catch (err) {
      setAiMessage(err instanceof Error ? err.message : '生成失败')
    } finally {
      setGeneratingBp(false)
    }
  }

  const handleSaveDraftBlueprint = async (): Promise<void> => {
    if (!draftBlueprint) return
    await bridge.savePetBlueprint(draftBlueprint, true)
    setDraftBlueprint(null)
    setAiMessage(`已将「${draftBlueprint.name}」保存到我的 3D 形象库并实时装配到桌面！`)
  }

  const nextTodo = useMemo(() => todos.find((t) => !t.completed && t.remindAt), [todos])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--dp-text-primary)' }}>
          外观与 AI 3D 形象工坊
        </h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--dp-text-secondary)' }}>
          自由切换 3D 潮玩萌宠、VisionOS 液态玻璃挂件或消息唤起模式；支持 AI 自定义生成专属 3D 形象与 .GLB 导入。
        </p>
      </div>

      {/* Top Split: Live Interactive Studio Showcase + Display Mode Picker */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Live Studio Stage */}
        <div
          className="dp-glass-card relative flex min-h-[325px] flex-col justify-between overflow-hidden rounded-3xl p-5 lg:col-span-5"
          style={{
            background: `radial-gradient(circle at 50% 38%, ${palette.soft}, transparent 68%), var(--dp-bg-surface)`
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium"
              style={{ borderColor: 'var(--dp-border-strong)', color: 'var(--dp-text-secondary)' }}
            >
              <Sparkles className="h-3 w-3 shrink-0" style={{ color: palette.secondary }} />
              {draftBlueprint
                ? `预览新作 · ${draftBlueprint.name}`
                : settings.displayMode === 'widget'
                  ? '静态挂件预览'
                  : '3D 实时预览'}
            </span>

            <div
              className="flex shrink-0 items-center gap-0.5 rounded-full p-0.5 text-[11px]"
              style={{ background: 'var(--dp-bg-input)' }}
            >
              {(
                [
                  { id: 'idle', label: '待机' },
                  { id: 'happy', label: '开心' },
                  { id: 'alert', label: '提醒' }
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setPreviewMood(m.id)
                    setPulseCount((c) => c + 1)
                  }}
                  className="cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1 font-medium transition"
                  style={{
                    background: previewMood === m.id ? palette.primary : 'transparent',
                    color: previewMood === m.id ? '#FFFFFF' : 'var(--dp-text-secondary)'
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="my-2 flex flex-1 items-center justify-center">
            {!draftBlueprint && settings.displayMode === 'widget' ? (
              <StaticWidget
                preset={settings.widgetPreset}
                accent={settings.accent}
                pendingCount={previewMood === 'alert' ? 2 : 0}
                urgency={previewMood === 'alert' ? 'high' : 'normal'}
                nextTodo={nextTodo}
                scale={Math.min(1.18, settings.scale)}
              />
            ) : (
              <div
                className="h-[228px] w-full transition-transform duration-200"
                style={{ transform: `scale(${0.86 + (settings.scale - 0.8) * 0.45})` }}
              >
                <PetStage3D
                  preset={previewPreset}
                  customModelId={settings.customModelId}
                  customBlueprint={previewBlueprint}
                  accent={settings.accent}
                  mood={previewMood}
                  urgency={previewMood === 'alert' ? 'urgent' : 'normal'}
                  pulseTrigger={pulseCount}
                  interactiveOrbit
                  powerSaveFps={settings.powerSaveFps}
                  onModelError={setImportError}
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
            <span>
              {draftBlueprint
                ? '鼠标拖拽可 360° 审视新建形象 · 满意后点击下方「保存并应用到桌面」'
                : settings.displayMode === 'ghost'
                  ? '当前为消息唤起模式（平时隐藏），有提醒时将携该形象现身'
                  : '桌面挂件已实时同步 · 双击挂件可快速唤起控制台'}
            </span>
            {!draftBlueprint && settings.displayMode === 'ghost' && (
              <button
                type="button"
                onClick={() => void bridge.updateSettings({ displayMode: 'pet' })}
                className="shrink-0 cursor-pointer font-medium underline"
                style={{ color: palette.secondary }}
              >
                改为常驻显示
              </button>
            )}
          </div>
        </div>

        {/* Right Controls: Display Mode + Color Palette + Scale */}
        <div className="space-y-4 lg:col-span-7">
          {/* 3 Display Modes */}
          <div className="dp-glass-card rounded-3xl p-5">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              桌面显示形态
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {(
                [
                  {
                    id: 'pet',
                    title: '灵动 3D 萌宠',
                    desc: '常驻桌面角落，随鼠标自然互动与情绪反馈',
                    icon: Sparkles
                  },
                  {
                    id: 'widget',
                    title: '精致静态挂件',
                    desc: '低打扰液态玻璃桌搭卡片，状态一目了然',
                    icon: LayoutGrid
                  },
                  {
                    id: 'ghost',
                    title: '消息唤起模式',
                    desc: '平时完全隐藏零占用，有强提醒自动探头现身',
                    icon: EyeOff
                  }
                ] as Array<{
                  id: DisplayMode
                  title: string
                  desc: string
                  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>
                }>
              ).map((mode) => {
                const Icon = mode.icon
                const active = settings.displayMode === mode.id
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setDraftBlueprint(null)
                      void bridge.updateSettings({ displayMode: mode.id })
                    }}
                    className="flex cursor-pointer flex-col items-start rounded-2xl border p-3.5 text-left transition hover:brightness-110"
                    style={{
                      borderColor: active ? palette.primary : 'var(--dp-border)',
                      background: active ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)'
                    }}
                  >
                    <div className="flex w-full items-center justify-between">
                      <Icon
                        className="h-4 w-4"
                        style={{ color: active ? palette.primary : 'var(--dp-text-secondary)' }}
                      />
                      {active && (
                        <span
                          className="flex h-4 w-4 items-center justify-center rounded-full text-white"
                          style={{ background: palette.primary }}
                        >
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>
                    <div
                      className="mt-2.5 text-[13px] font-semibold"
                      style={{ color: 'var(--dp-text-primary)' }}
                    >
                      {mode.title}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--dp-text-muted)' }}>
                      {mode.desc}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Accent Palette + Scale Slider */}
          <div className="dp-glass-card rounded-3xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                  主题光晕色系
                </h2>
                <p className="mt-0.5 text-[11.5px]" style={{ color: 'var(--dp-text-muted)' }}>
                  同步应用于 3D 萌宠发光核心、液态玻璃挂件和交互气泡高光。
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(Object.keys(ACCENT_TOKENS) as AccentPalette[]).map((key) => {
                  const tok = ACCENT_TOKENS[key]
                  const active = settings.accent === key
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => void bridge.updateSettings({ accent: key })}
                      title={tok.name}
                      className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition hover:scale-110"
                      style={{
                        background: `linear-gradient(135deg, ${tok.primary}, ${tok.secondary})`,
                        boxShadow: active
                          ? `0 0 0 2.5px var(--dp-bg-canvas), 0 0 0 4.5px ${tok.primary}`
                          : undefined
                      }}
                    >
                      {active && <Check className="h-3.5 w-3.5 text-white drop-shadow" />}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="border-t pt-4" style={{ borderColor: 'var(--dp-border)' }}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium" style={{ color: 'var(--dp-text-primary)' }}>
                  挂件显示尺寸
                </span>
                <span className="dp-tabular font-mono" style={{ color: palette.secondary }}>
                  {Math.round(settings.scale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.3}
                step={0.05}
                value={settings.scale}
                onChange={(e) =>
                  void bridge.updateSettings({ scale: Number.parseFloat(e.target.value) })
                }
                className="mt-2 w-full cursor-pointer"
                style={{ accentColor: palette.primary }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* FULL FREE AI 3D DESIGNER WORKSHOP */}
      <section className="dp-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-md"
              style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
            >
              <Wand2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                AI 潮玩 3D 形象工坊
              </h2>
              <p className="text-xs" style={{ color: 'var(--dp-text-muted)' }}>
                零额外费用：直接复用你配置的对话模型（或内置语义引擎）秒级生成 3D 潮玩，支持自由微调身形、配饰、PBR 质感与配色。
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <input
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') void handleGenerateBlueprint()
                }}
                placeholder="描述你想要的 3D 潮玩萌宠：物种、颜色、材质、配饰..."
                className="flex-1 min-w-[260px] rounded-xl border px-3.5 py-2.5 text-xs outline-none"
                style={{
                  borderColor: 'var(--dp-border-strong)',
                  background: 'var(--dp-bg-input)',
                  color: 'var(--dp-text-primary)'
                }}
              />
              <button
                type="button"
                disabled={generatingBp || !aiPrompt.trim()}
                onClick={() => void handleGenerateBlueprint()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white shadow-md transition hover:brightness-110 disabled:opacity-50"
                style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
              >
                {generatingBp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                {generatingBp ? 'AI 设计中...' : 'AI 生成 3D 形象'}
              </button>
            </div>

            {/* Inspiration Prompt Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                灵感词：
              </span>
              {AI_3D_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setAiPrompt(sample)
                    void handleGenerateBlueprint(sample)
                  }}
                  className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] transition hover:brightness-125"
                  style={{
                    borderColor: 'var(--dp-border)',
                    background: 'var(--dp-bg-input)',
                    color: 'var(--dp-text-secondary)'
                  }}
                >
                  {sample}
                </button>
              ))}
            </div>

            {aiMessage && (
              <p className="text-xs" style={{ color: palette.secondary }}>
                {aiMessage}
              </p>
            )}

            {/* Live Parametric Fine-Tuner when a Draft Blueprint is Active */}
            {draftBlueprint && (
              <div
                className="rounded-2xl border p-4 space-y-3.5"
                style={{ borderColor: `${palette.primary}66`, background: 'var(--dp-bg-input)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      value={draftBlueprint.name}
                      onChange={(e) => {
                        const name = e.target.value
                        setDraftBlueprint((prev) => (prev ? { ...prev, name } : prev))
                      }}
                      className="rounded-lg border px-2.5 py-1 text-xs font-semibold outline-none"
                      style={{
                        borderColor: 'var(--dp-border-strong)',
                        background: 'var(--dp-bg-surface)',
                        color: 'var(--dp-text-primary)'
                      }}
                    />
                    <span className="text-xs" style={{ color: 'var(--dp-text-muted)' }}>
                      {draftBlueprint.tagline}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDraftBlueprint(null)}
                      className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs"
                      style={{ borderColor: 'var(--dp-border)', color: 'var(--dp-text-secondary)' }}
                    >
                      放弃预览
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveDraftBlueprint()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white shadow-md transition hover:brightness-110"
                      style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }}
                    >
                      <Save className="h-3.5 w-3.5" />
                      保存并应用到桌面
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <ChipPicker
                    label="身形骨架"
                    value={draftBlueprint.archetype}
                    options={ARCHETYPE_LABELS}
                    accent={palette.primary}
                    onChange={(v) =>
                      setDraftBlueprint((prev) =>
                        prev
                          ? { ...prev, archetype: v, tagline: buildBlueprintTagline(prev.material, v) }
                          : prev
                      )
                    }
                  />
                  <ChipPicker
                    label="耳朵 / 角"
                    value={draftBlueprint.ears}
                    options={EARS_LABELS}
                    accent={palette.primary}
                    onChange={(v) => setDraftBlueprint((prev) => (prev ? { ...prev, ears: v } : prev))}
                  />
                  <ChipPicker
                    label="头饰配饰"
                    value={draftBlueprint.accessory}
                    options={ACCESSORY_LABELS}
                    accent={palette.primary}
                    onChange={(v) =>
                      setDraftBlueprint((prev) => (prev ? { ...prev, accessory: v } : prev))
                    }
                  />
                  <ChipPicker
                    label="PBR 质感"
                    value={draftBlueprint.material}
                    options={MATERIAL_LABELS}
                    accent={palette.primary}
                    onChange={(v) =>
                      setDraftBlueprint((prev) =>
                        prev
                          ? { ...prev, material: v, tagline: buildBlueprintTagline(v, prev.archetype) }
                          : prev
                      )
                    }
                  />
                  <ChipPicker
                    label="眼神风格"
                    value={draftBlueprint.eyeStyle}
                    options={EYE_STYLE_LABELS}
                    accent={palette.primary}
                    onChange={(v) =>
                      setDraftBlueprint((prev) => (prev ? { ...prev, eyeStyle: v } : prev))
                    }
                  />
                  <ChipPicker
                    label="环绕星饰"
                    value={draftBlueprint.orbitCharm}
                    options={ORBIT_LABELS}
                    accent={palette.primary}
                    onChange={(v) =>
                      setDraftBlueprint((prev) => (prev ? { ...prev, orbitCharm: v } : prev))
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                  <label className="inline-flex items-center gap-2" style={{ color: 'var(--dp-text-secondary)' }}>
                    主色
                    <input
                      type="color"
                      value={draftBlueprint.primaryColor}
                      onChange={(e) => {
                        const primaryColor = e.target.value
                        setDraftBlueprint((prev) => (prev ? { ...prev, primaryColor } : prev))
                      }}
                      className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2" style={{ color: 'var(--dp-text-secondary)' }}>
                    辅色
                    <input
                      type="color"
                      value={draftBlueprint.secondaryColor}
                      onChange={(e) => {
                        const secondaryColor = e.target.value
                        setDraftBlueprint((prev) => (prev ? { ...prev, secondaryColor } : prev))
                      }}
                      className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2" style={{ color: 'var(--dp-text-secondary)' }}>
                    发光强调色
                    <input
                      type="color"
                      value={draftBlueprint.accentGlowColor}
                      onChange={(e) => {
                        const accentGlowColor = e.target.value
                        setDraftBlueprint((prev) => (prev ? { ...prev, accentGlowColor } : prev))
                      }}
                      className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2" style={{ color: 'var(--dp-text-secondary)' }}>
                    腮红色
                    <input
                      type="color"
                      value={draftBlueprint.blushColor}
                      onChange={(e) => {
                        const blushColor = e.target.value
                        setDraftBlueprint((prev) => (prev ? { ...prev, blushColor } : prev))
                      }}
                      className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                </div>
              </div>
            )}
        </div>

        {/* Saved Custom AI Blueprints Gallery */}
        {customBlueprints.length > 0 && (
          <div className="border-t pt-4 space-y-2.5" style={{ borderColor: 'var(--dp-border)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              我的 AI 定制 3D 潮玩库 ({customBlueprints.length})
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {customBlueprints.map((bp) => {
                const active =
                  !draftBlueprint &&
                  settings.petPreset === 'blueprint' &&
                  settings.customBlueprintId === bp.id
                return (
                  <div
                    key={bp.id}
                    className="flex items-center justify-between rounded-xl border px-3 py-2.5"
                    style={{
                      borderColor: active ? palette.primary : 'var(--dp-border)',
                      background: active ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)'
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDraftBlueprint(null)
                        void bridge.updateSettings({
                          petPreset: 'blueprint',
                          customBlueprintId: bp.id,
                          displayMode: settings.displayMode === 'widget' ? 'pet' : settings.displayMode
                        })
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                    >
                      <span
                        className="h-6 w-6 shrink-0 rounded-full border"
                        style={{
                          borderColor: 'rgba(255,255,255,0.25)',
                          background: `linear-gradient(135deg, ${bp.primaryColor}, ${bp.accentGlowColor})`
                        }}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                          {bp.name}
                        </div>
                        <div className="truncate text-[10.5px]" style={{ color: 'var(--dp-text-muted)' }}>
                          {bp.tagline}
                        </div>
                      </div>
                    </button>
                    <div className="ml-2 flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setDraftBlueprint({ ...bp })}
                        className="cursor-pointer rounded-lg p-1.5 hover:bg-[var(--dp-hover-bg)]"
                        style={{ color: 'var(--dp-text-secondary)' }}
                        title="微调此定制形象"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void bridge.deletePetBlueprint(bp.id)}
                        className="cursor-pointer rounded-lg p-1.5 hover:bg-rose-500/15 hover:text-rose-400"
                        style={{ color: 'var(--dp-text-muted)' }}
                        title="删除定制形象"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>

      {/* Built-in 3D Pet Gallery + Custom GLB Import */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              官方精选 3D 潮玩萌宠 & 本地 .GLB 模型
            </h2>
            <p className="text-xs" style={{ color: 'var(--dp-text-muted)' }}>
              工作室级三点布光渲染，支持直接导入任意 .glb / .gltf 3D 资产。
            </p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportGlb()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:brightness-110"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-surface)',
              color: 'var(--dp-text-primary)'
            }}
          >
            <Upload className="h-3.5 w-3.5" style={{ color: palette.secondary }} />
            <span>{importing ? '正在导入...' : '导入本地 .GLB 3D 模型'}</span>
          </button>
        </div>

        {importError && <p className="text-xs text-rose-400">{importError}</p>}

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {PET_PRESETS.map((pet) => {
            const selected = !draftBlueprint && settings.petPreset === pet.id
            return (
              <button
                key={pet.id}
                type="button"
                onClick={() => {
                  setDraftBlueprint(null)
                  void bridge.updateSettings({
                    petPreset: pet.id,
                    displayMode: settings.displayMode === 'widget' ? 'pet' : settings.displayMode
                  })
                }}
                className="dp-glass-card flex cursor-pointer flex-col items-start rounded-2xl p-4 text-left transition hover:brightness-110"
                style={{
                  borderColor: selected ? palette.primary : 'var(--dp-border)',
                  boxShadow: selected ? `0 0 0 1px ${palette.primary}66, var(--dp-shadow-card)` : undefined
                }}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                    style={{ background: `${pet.badgeColor}22`, color: pet.badgeColor }}
                  >
                    {pet.materialTag}
                  </span>
                  {selected && (
                    <span
                      className="flex h-5 w-5 items-center justify-center rounded-full text-white"
                      style={{ background: palette.primary }}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </div>
                <h3 className="mt-3 text-[15px] font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                  {pet.name}
                </h3>
                <p className="text-[11.5px] font-medium" style={{ color: palette.secondary }}>
                  {pet.subtitle}
                </p>
                <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--dp-text-secondary)' }}>
                  {pet.description}
                </p>
              </button>
            )
          })}
        </div>

        {/* Drag & Drop .GLB Import Zone + Free 3D Model Websites */}
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDraggingFile(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDraggingFile(false)
            }
          }}
          onDrop={(e) => void handleDropGlb(e)}
          className="dp-glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border-dashed p-4 transition"
          style={{
            borderColor: draggingFile ? palette.primary : 'var(--dp-border-strong)',
            background: draggingFile ? 'var(--dp-accent-soft)' : 'var(--dp-bg-surface)'
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
            >
              <Upload className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                {draggingFile ? '松开鼠标即可导入此 .GLB 3D 萌宠' : '支持直接把 .GLB 模型拖到这里导入（完全免费）'}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
                <span>免费获取 .GLB：</span>
                {FREE_3D_SITES.map((site) => (
                  <button
                    key={site.url}
                    type="button"
                    onClick={() => void bridge.openExternal(site.url)}
                    className="inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 transition hover:brightness-125"
                    style={{ background: 'var(--dp-bg-input)', color: palette.secondary }}
                  >
                    <span>{site.label}</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportGlb()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:brightness-110"
            style={{
              borderColor: 'var(--dp-border-strong)',
              background: 'var(--dp-bg-input)',
              color: 'var(--dp-text-primary)'
            }}
          >
            <Upload className="h-3.5 w-3.5" style={{ color: palette.secondary }} />
            <span>{importing ? '正在导入...' : '选择本地 .GLB 文件'}</span>
          </button>
        </div>

        {customModels.length > 0 && (
          <div className="dp-glass-card rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
              <Box className="h-4 w-4" style={{ color: palette.secondary }} />
              已导入的本地 .GLB 模型库
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {customModels.map((m) => {
                const active =
                  !draftBlueprint && settings.petPreset === 'custom' && settings.customModelId === m.id
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-xl border px-3 py-2"
                    style={{
                      borderColor: active ? palette.primary : 'var(--dp-border)',
                      background: active ? 'var(--dp-accent-soft)' : 'var(--dp-bg-input)'
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDraftBlueprint(null)
                        void bridge.updateSettings({
                          petPreset: 'custom',
                          customModelId: m.id,
                          displayMode: settings.displayMode === 'widget' ? 'pet' : settings.displayMode
                        })
                      }}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <div className="truncate text-xs font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                        {m.name}
                      </div>
                      <div className="text-[10.5px]" style={{ color: 'var(--dp-text-muted)' }}>
                        本地 .GLB · {active ? '当前使用中' : '点击装配'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void bridge.deleteModel(m.id)}
                      className="ml-2 cursor-pointer rounded-lg p-1.5 hover:bg-rose-500/15 hover:text-rose-400"
                      style={{ color: 'var(--dp-text-muted)' }}
                      title="移除模型"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>

      {/* Liquid-Glass Static Widget Presets */}
      <section className="space-y-3">
        <div>
          <h2 className="text-[15px] font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
            精选液态玻璃静态挂件
          </h2>
          <p className="text-xs" style={{ color: 'var(--dp-text-muted)' }}>
            适合专注办公场景，点击即可切换到静态挂件模式。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {WIDGET_PRESETS.map((w) => {
            const active = !draftBlueprint && settings.displayMode === 'widget' && settings.widgetPreset === w.id
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setDraftBlueprint(null)
                  void bridge.updateSettings({
                    displayMode: 'widget',
                    widgetPreset: w.id
                  })
                }}
                className="dp-glass-card flex cursor-pointer flex-col items-start rounded-2xl p-4 text-left transition hover:brightness-110"
                style={{ borderColor: active ? palette.primary : 'var(--dp-border)' }}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[10.5px] font-medium"
                    style={{ background: 'var(--dp-accent-soft)', color: palette.secondary }}
                  >
                    {w.subtitle}
                  </span>
                  {active && (
                    <span
                      className="flex h-5 w-5 items-center justify-center rounded-full text-white"
                      style={{ background: palette.primary }}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </div>
                <h3 className="mt-3 text-[15px] font-semibold" style={{ color: 'var(--dp-text-primary)' }}>
                  {w.name}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--dp-text-secondary)' }}>
                  {w.description}
                </p>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function ChipPicker<T extends string>({
  label,
  value,
  options,
  accent,
  onChange
}: {
  label: string
  value: T
  options: Record<T, string>
  accent: string
  onChange: (val: T) => void
}) {
  return (
    <div>
      <div className="mb-1.5 text-[11px]" style={{ color: 'var(--dp-text-muted)' }}>
        {label}
      </div>
      <div className="flex flex-wrap gap-1">
        {(Object.keys(options) as T[]).map((k) => {
          const active = value === k
          return (
            <button
              key={k}
              type="button"
              onClick={() => onChange(k)}
              className="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
              style={{
                borderColor: active ? accent : 'var(--dp-border)',
                background: active ? `${accent}26` : 'var(--dp-bg-surface)',
                color: active ? 'var(--dp-text-primary)' : 'var(--dp-text-secondary)'
              }}
            >
              {options[k]}
            </button>
          )
        })}
      </div>
    </div>
  )
}
