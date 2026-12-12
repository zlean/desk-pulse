import crypto from 'crypto'
import type {
  AiConfig,
  BlueprintAccessory,
  BlueprintArchetype,
  BlueprintEars,
  BlueprintEyeStyle,
  BlueprintMaterial,
  BlueprintOrbitCharm,
  CustomPetBlueprint
} from '@shared/types'
import { callLlmChat, extractJsonObject, isLlmConfigured } from './aiService'

const VALID_ARCHETYPES: BlueprintArchetype[] = ['bot', 'critter', 'spirit', 'bear', 'bunny', 'dragon']
const VALID_EARS: BlueprintEars[] = ['cat', 'bunny', 'bear', 'fox', 'horns', 'antenna', 'none']
const VALID_ACCESSORIES: BlueprintAccessory[] = [
  'halo',
  'crown',
  'sprout',
  'headphones',
  'star',
  'visor',
  'none'
]
const VALID_MATERIALS: BlueprintMaterial[] = [
  'ceramic',
  'matte_vinyl',
  'frosted_glass',
  'metallic',
  'iridescent'
]
const VALID_EYES: BlueprintEyeStyle[] = ['led', 'bead', 'starry', 'happy']
const VALID_ORBITS: BlueprintOrbitCharm[] = ['stars', 'rings', 'orbs', 'none']

function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim())
}

function pickValid<T extends string>(val: unknown, list: readonly T[], fallback: T): T {
  return typeof val === 'string' && list.includes(val as T) ? (val as T) : fallback
}

/**
 * Instant Free AI 3D Designer-Toy Blueprint Synthesizer.
 * Reuses the user's configured LLM (or built-in offline Chinese/English semantic designer)
 * to generate a custom 3D collectible pet blueprint with zero paid 3D API fees.
 */
export async function generatePetBlueprint(
  ai: AiConfig,
  prompt: string
): Promise<{ blueprint: CustomPetBlueprint; engine: 'llm' | 'offline'; warning?: string }> {
  const cleanPrompt = prompt.trim()
  if (!cleanPrompt) {
    throw new Error('请输入你想要的 3D 形象描述')
  }

  if (isLlmConfigured(ai)) {
    try {
      const systemPrompt = `你是 POP MART / Apple 风格的 3D 潮玩桌宠设计师。
请根据用户描述设计一个和谐、高颜值的 3D 潮玩蓝图，仅输出合法 JSON：
{
  "name": "富有魅力的中文或中英双语角色名（2-10字）",
  "tagline": "一句质感定位副标题（如：薄荷釉瓷 · 赛博猫耳潮玩）",
  "archetype": "bot" | "critter" | "spirit" | "bear" | "bunny" | "dragon",
  "ears": "cat" | "bunny" | "bear" | "fox" | "horns" | "antenna" | "none",
  "accessory": "halo" | "crown" | "sprout" | "headphones" | "star" | "visor" | "none",
  "material": "ceramic" | "matte_vinyl" | "frosted_glass" | "metallic" | "iridescent",
  "eyeStyle": "led" | "bead" | "starry" | "happy",
  "orbitCharm": "stars" | "rings" | "orbs" | "none",
  "primaryColor": "#RRGGBB 主体色（高级低饱和潮玩色或精致亮色）",
  "secondaryColor": "#RRGGBB 辅色/耳内/腹色",
  "accentGlowColor": "#RRGGBB 发光核心/饰件强调色",
  "blushColor": "#RRGGBB 腮红色"
}`

      const reply = await callLlmChat(
        ai,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: cleanPrompt }
        ],
        { temperature: 0.65, maxTokens: 2048, timeoutMs: 28000 }
      )
      const parsed = extractJsonObject<Partial<CustomPetBlueprint>>(reply)
      const offlineBase = synthesizeOfflineBlueprint(cleanPrompt)

      const blueprint: CustomPetBlueprint = {
        id: crypto.randomUUID(),
        name: (parsed.name?.trim() || offlineBase.name).slice(0, 24),
        tagline: (parsed.tagline?.trim() || offlineBase.tagline).slice(0, 40),
        prompt: cleanPrompt,
        archetype: pickValid(parsed.archetype, VALID_ARCHETYPES, offlineBase.archetype),
        ears: pickValid(parsed.ears, VALID_EARS, offlineBase.ears),
        accessory: pickValid(parsed.accessory, VALID_ACCESSORIES, offlineBase.accessory),
        material: pickValid(parsed.material, VALID_MATERIALS, offlineBase.material),
        eyeStyle: pickValid(parsed.eyeStyle, VALID_EYES, offlineBase.eyeStyle),
        orbitCharm: pickValid(parsed.orbitCharm, VALID_ORBITS, offlineBase.orbitCharm),
        primaryColor: isHexColor(parsed.primaryColor) ? parsed.primaryColor : offlineBase.primaryColor,
        secondaryColor: isHexColor(parsed.secondaryColor)
          ? parsed.secondaryColor
          : offlineBase.secondaryColor,
        accentGlowColor: isHexColor(parsed.accentGlowColor)
          ? parsed.accentGlowColor
          : offlineBase.accentGlowColor,
        blushColor: isHexColor(parsed.blushColor) ? parsed.blushColor : offlineBase.blushColor,
        createdAt: new Date().toISOString()
      }

      return { blueprint, engine: 'llm' }
    } catch (err) {
      return {
        blueprint: synthesizeOfflineBlueprint(cleanPrompt),
        engine: 'offline',
        warning: `AI 服务暂不可用（${err instanceof Error ? err.message : String(err)}），已使用本地 3D 设计师引擎生成`
      }
    }
  }

  return {
    blueprint: synthesizeOfflineBlueprint(cleanPrompt),
    engine: 'offline'
  }
}

function synthesizeOfflineBlueprint(prompt: string): CustomPetBlueprint {
  const p = prompt.toLowerCase()

  let archetype: BlueprintArchetype = 'critter'
  let ears: BlueprintEars = 'cat'
  let eyeStyle: BlueprintEyeStyle = 'bead'

  if (/(机甲|机器|赛博|cyber|robot|bot|高达|像素|科技)/.test(p)) {
    archetype = 'bot'
    if (/(兔|bunny|rabbit)/.test(p)) ears = 'bunny'
    else if (/(猫|喵|cat)/.test(p)) ears = 'cat'
    else if (/(熊|bear)/.test(p)) ears = 'bear'
    else if (/(狐|fox)/.test(p)) ears = 'fox'
    else if (/(龙|角|dragon)/.test(p)) ears = 'horns'
    else ears = 'antenna'
    eyeStyle = 'led'
  } else if (/(兔|bunny|rabbit)/.test(p)) {
    archetype = 'bunny'
    ears = 'bunny'
    eyeStyle = 'starry'
  } else if (/(熊|bear|泰迪|熊猫)/.test(p)) {
    archetype = 'bear'
    ears = 'bear'
    eyeStyle = 'bead'
  } else if (/(龙|dragon|恶魔|怪兽|角)/.test(p)) {
    archetype = 'dragon'
    ears = 'horns'
    eyeStyle = 'starry'
  } else if (/(星|云|精灵|鲸|水母|幽灵|spirit|star|magic)/.test(p)) {
    archetype = 'spirit'
    ears = /(猫)/.test(p) ? 'cat' : 'none'
    eyeStyle = 'starry'
  } else if (/(狐|fox)/.test(p)) {
    archetype = 'critter'
    ears = 'fox'
  } else if (/(猫|喵|cat|kitty)/.test(p)) {
    archetype = 'critter'
    ears = 'cat'
  }

  let accessory: BlueprintAccessory = 'halo'
  if (/(皇冠|王冠|crown|公主|王子)/.test(p)) accessory = 'crown'
  else if (/(耳机|音乐|dj|headphone)/.test(p)) accessory = 'headphones'
  else if (/(发芽|草|叶|植物|春|森|sprout)/.test(p)) accessory = 'sprout'
  else if (/(护目镜|眼镜|墨镜|visor)/.test(p)) accessory = 'visor'
  else if (/(光环|天使|halo)/.test(p)) accessory = 'halo'
  else if (/(星|star|魔法)/.test(p)) accessory = 'star'

  let material: BlueprintMaterial = 'ceramic'
  if (/(极光|幻彩|镭射|彩虹|aurora|iridescent)/.test(p)) material = 'iridescent'
  else if (/(玻璃|水晶|晶透|冰透|透明|果冻|glass|crystal)/.test(p)) material = 'frosted_glass'
  else if (/(金属|钛|银|金|metal|chrome)/.test(p)) material = 'metallic'
  else if (/(磨砂|树脂|盲盒|软糖|毛绒|matte)/.test(p)) material = 'matte_vinyl'
  else if (/(陶瓷|釉瓷|白瓷|ceramic)/.test(p)) material = 'ceramic'

  let orbitCharm: BlueprintOrbitCharm = 'stars'
  if (/(环|轨道|ring|星球)/.test(p)) orbitCharm = 'rings'
  else if (/(泡泡|球|光球|orb)/.test(p)) orbitCharm = 'orbs'
  else if (/(简约|极简|干净)/.test(p)) orbitCharm = 'none'

  let primaryColor = '#F3F6FD'
  let secondaryColor = '#E0E7FF'
  let accentGlowColor = '#6366F1'
  let blushColor = '#FDA4AF'

  if (/(薄荷|mint|青瓷|青)/.test(p)) {
    primaryColor = '#D1FAE5'
    secondaryColor = '#A7F3D0'
    accentGlowColor = '#10B981'
  } else if (/(粉|草莓|樱花|桃|pink|peach)/.test(p)) {
    primaryColor = '#FCE7F3'
    secondaryColor = '#FBCFE8'
    accentGlowColor = '#F472B6'
    blushColor = '#FB7185'
  } else if (/(黑|暗夜|黑曜石|酷|dark|obsidian|赛博)/.test(p)) {
    primaryColor = '#1E293B'
    secondaryColor = '#334155'
    accentGlowColor = '#38BDF8'
    blushColor = '#F472B6'
  } else if (/(蓝|冰|海|星|sky|blue|ocean)/.test(p)) {
    primaryColor = '#DBEAFE'
    secondaryColor = '#93C5FD'
    accentGlowColor = '#38BDF8'
  } else if (/(紫|薰衣草|香芋|purple|violet)/.test(p)) {
    primaryColor = '#EDE9FE'
    secondaryColor = '#C4B5FD'
    accentGlowColor = '#8B5CF6'
  } else if (/(金|琥珀|黄|蜜|暖|橙|橘|gold|amber|orange)/.test(p)) {
    primaryColor = '#FEF3C7'
    secondaryColor = '#FDBA74'
    accentGlowColor = '#F59E0B'
  } else if (/(绿|抹茶|森林|green|matcha)/.test(p)) {
    primaryColor = '#DCFCE7'
    secondaryColor = '#86EFAC'
    accentGlowColor = '#22C55E'
  } else if (/(红|珊瑚|焦糖|red|coral)/.test(p)) {
    primaryColor = '#FFE4E6'
    secondaryColor = '#FDA4AF'
    accentGlowColor = '#F43F5E'
  }

  const nameMap: Record<BlueprintArchetype, string> = {
    bot: '霓光机甲仔',
    critter: '星愿灵宠',
    spirit: '浮空星语灵',
    bear: '软糖潮玩熊',
    bunny: '月光奶糖兔',
    dragon: '微光小萌龙'
  }

  const materialLabel: Record<BlueprintMaterial, string> = {
    ceramic: '釉面陶瓷',
    matte_vinyl: '磨砂潮玩',
    frosted_glass: '雾面琉璃',
    metallic: '拉丝钛金',
    iridescent: '极光幻彩'
  }

  const archLabel: Record<BlueprintArchetype, string> = {
    bot: '机甲',
    critter: '萌宠',
    spirit: '星灵',
    bear: '小熊',
    bunny: '奶兔',
    dragon: '小龙'
  }

  return {
    id: crypto.randomUUID(),
    name: nameMap[archetype],
    tagline: `${materialLabel[material]} · ${archLabel[archetype]}潮玩`,
    prompt,
    archetype,
    ears,
    accessory,
    material,
    eyeStyle,
    orbitCharm,
    primaryColor,
    secondaryColor,
    accentGlowColor,
    blushColor,
    createdAt: new Date().toISOString()
  }
}
