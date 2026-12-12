import type { OverlayPosition } from '@shared/types'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export const PET_WINDOW_WIDTH = 264
export const PET_WINDOW_HEIGHT = 264
export const BUBBLE_SHADOW_PAD = 20
export const BUBBLE_DEFAULT_WIDTH = 368 + BUBBLE_SHADOW_PAD * 2
export const BUBBLE_DEFAULT_HEIGHT = 310 + BUBBLE_SHADOW_PAD * 2
export const SCREEN_EDGE_MARGIN = 12
export const BUBBLE_GAP = 8

export type BubblePlacement = 'above' | 'below' | 'left' | 'right'

export interface ComputedBubbleLayout {
  bounds: Rect
  visibleCardRect: Rect
  placement: BubblePlacement
}

/**
 * Computes the default bottom-right resting position for the companion window
 * strictly inside the primary display workArea.
 */
export function computeDefaultPetPosition(workArea: Rect): OverlayPosition {
  return {
    x: Math.round(workArea.x + workArea.width - PET_WINDOW_WIDTH - SCREEN_EDGE_MARGIN),
    y: Math.round(workArea.y + workArea.height - PET_WINDOW_HEIGHT - SCREEN_EDGE_MARGIN)
  }
}

/**
 * Clamps the companion window position strictly within the display workArea
 * so the pet/widget and its hover micro-dock are never clipped off-screen.
 */
export function clampPetPosition(pos: OverlayPosition, workArea: Rect): OverlayPosition {
  const minX = workArea.x
  const maxX = Math.max(minX, workArea.x + workArea.width - PET_WINDOW_WIDTH)
  const minY = workArea.y
  const maxY = Math.max(minY, workArea.y + workArea.height - PET_WINDOW_HEIGHT)

  return {
    x: Math.round(Math.min(Math.max(pos.x, minX), maxX)),
    y: Math.round(Math.min(Math.max(pos.y, minY), maxY))
  }
}

/**
 * Computes the guaranteed-in-bounds screen rect for the decoupled notification bubble window
 * relative to the companion window's live bounds and current display workArea.
 *
 * Invariant guaranteed (whenever workArea is larger than the visible card):
 *   workArea.x + SCREEN_EDGE_MARGIN <= visibleCardRect.x
 *   visibleCardRect.x + visibleCardRect.width <= workArea.x + workArea.width - SCREEN_EDGE_MARGIN
 *   workArea.y + SCREEN_EDGE_MARGIN <= visibleCardRect.y
 *   visibleCardRect.y + visibleCardRect.height <= workArea.y + workArea.height - SCREEN_EDGE_MARGIN
 */
export function computeBubbleLayout(
  petBounds: Rect,
  bubbleSize: { width: number; height: number },
  workArea: Rect
): ComputedBubbleLayout {
  const winW = Math.ceil(bubbleSize.width)
  const winH = Math.ceil(bubbleSize.height)
  const cardW = Math.max(1, winW - BUBBLE_SHADOW_PAD * 2)
  const cardH = Math.max(1, winH - BUBBLE_SHADOW_PAD * 2)

  // Approximate visible companion core inside petBounds (leaves breathing room around 3D model/widget)
  const petCore: Rect = {
    x: petBounds.x + 28,
    y: petBounds.y + 22,
    width: Math.max(80, petBounds.width - 56),
    height: Math.max(80, petBounds.height - 52)
  }

  const petCenterX = petCore.x + petCore.width / 2
  const petCenterY = petCore.y + petCore.height / 2
  const waCenterX = workArea.x + workArea.width / 2

  const minCardX = workArea.x + SCREEN_EDGE_MARGIN
  const maxCardX = Math.max(minCardX, workArea.x + workArea.width - cardW - SCREEN_EDGE_MARGIN)
  const minCardY = workArea.y + SCREEN_EDGE_MARGIN
  const maxCardY = Math.max(minCardY, workArea.y + workArea.height - cardH - SCREEN_EDGE_MARGIN)

  const spaceAbove = petCore.y - minCardY
  const spaceBelow = workArea.y + workArea.height - SCREEN_EDGE_MARGIN - (petCore.y + petCore.height)
  const spaceLeft = petCore.x - minCardX
  const spaceRight = workArea.x + workArea.width - SCREEN_EDGE_MARGIN - (petCore.x + petCore.width)

  // Horizontal alignment when placed above or below the companion:
  // Right half -> align right edge to companion right; Left half -> align left edge to companion left;
  // Near horizontal center -> center over companion.
  let preferredCardX: number
  const distFromCenter = Math.abs(petCenterX - waCenterX)
  if (distFromCenter < workArea.width * 0.14) {
    preferredCardX = petCenterX - cardW / 2
  } else if (petCenterX >= waCenterX) {
    preferredCardX = petCore.x + petCore.width - cardW
  } else {
    preferredCardX = petCore.x
  }

  let placement: BubblePlacement
  let cardX: number
  let cardY: number

  if (spaceAbove >= cardH + BUBBLE_GAP) {
    placement = 'above'
    cardX = preferredCardX
    cardY = petCore.y - BUBBLE_GAP - cardH
  } else if (spaceBelow >= cardH + BUBBLE_GAP) {
    placement = 'below'
    cardX = preferredCardX
    cardY = petCore.y + petCore.height + BUBBLE_GAP
  } else if (petCenterX >= waCenterX && spaceLeft >= cardW + BUBBLE_GAP) {
    placement = 'left'
    cardX = petCore.x - BUBBLE_GAP - cardW
    cardY = petCenterY - cardH / 2
  } else if (spaceRight >= cardW + BUBBLE_GAP) {
    placement = 'right'
    cardX = petCore.x + petCore.width + BUBBLE_GAP
    cardY = petCenterY - cardH / 2
  } else if (spaceLeft >= cardW + BUBBLE_GAP) {
    placement = 'left'
    cardX = petCore.x - BUBBLE_GAP - cardW
    cardY = petCenterY - cardH / 2
  } else {
    // Ultra-small viewport fallback: pick side with more vertical room and strictly clamp
    placement = spaceAbove >= spaceBelow ? 'above' : 'below'
    cardX = preferredCardX
    cardY =
      placement === 'above'
        ? petCore.y - BUBBLE_GAP - cardH
        : petCore.y + petCore.height + BUBBLE_GAP
  }

  // Hard invariant clamp: visible card ALWAYS stays completely inside display workArea
  const clampedCardX = Math.round(Math.min(Math.max(cardX, minCardX), maxCardX))
  const clampedCardY = Math.round(Math.min(Math.max(cardY, minCardY), maxCardY))

  return {
    placement,
    visibleCardRect: {
      x: clampedCardX,
      y: clampedCardY,
      width: cardW,
      height: cardH
    },
    bounds: {
      x: clampedCardX - BUBBLE_SHADOW_PAD,
      y: clampedCardY - BUBBLE_SHADOW_PAD,
      width: winW,
      height: winH
    }
  }
}
