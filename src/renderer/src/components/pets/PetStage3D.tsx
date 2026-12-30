import React, { useEffect, useRef, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type {
  AccentPalette,
  CustomPetBlueprint,
  NotificationUrgency,
  PetPresetId
} from '@shared/types'
import { ACCENT_TOKENS } from '@shared/constants'
import { getBridge } from '@renderer/lib/ipc'
import { MochiBotModel } from './MochiBotModel'
import { KumoFoxModel } from './KumoFoxModel'
import { AstraWhaleModel } from './AstraWhaleModel'
import { CustomGlbModel } from './CustomGlbModel'
import { BlueprintPetModel } from './BlueprintPetModel'

interface PetStage3DProps {
  preset: PetPresetId
  customModelId?: string
  customBlueprint?: CustomPetBlueprint
  accent: AccentPalette
  mood: 'idle' | 'happy' | 'alert'
  urgency?: NotificationUrgency
  pulseTrigger?: number
  interactiveOrbit?: boolean
  globalGaze?: boolean
  powerSaveFps?: boolean
  onModelError?: (message: string | null) => void
  className?: string
}

class CanvasErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true }
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-indigo-500/20 text-xs font-medium text-indigo-200">
          DeskPulse
        </div>
      )
    }
    return this.props.children
  }
}

export const PetStage3D: React.FC<PetStage3DProps> = ({
  preset,
  customModelId,
  customBlueprint,
  accent,
  mood,
  urgency,
  pulseTrigger = 0,
  interactiveOrbit = false,
  globalGaze = false,
  powerSaveFps = true,
  onModelError,
  className = 'h-full w-full'
}) => {
  const pointerRef = useRef({ x: 0, y: 0 })
  const containerRef = useRef<HTMLDivElement>(null)
  const [pageVisible, setPageVisible] = useState(
    () => (typeof document === 'undefined' ? true : !document.hidden)
  )
  const palette = ACCENT_TOKENS[accent] ?? ACCENT_TOKENS.iris

  useEffect(() => {
    const onVisibility = (): void => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (globalGaze) {
      const unsub = getBridge().onPetCursorGaze((gaze) => {
        pointerRef.current = {
          x: THREE.MathUtils.clamp(gaze.x, -1, 1),
          y: THREE.MathUtils.clamp(gaze.y, -1, 1)
        }
      })
      return unsub
    }
    const onMove = (e: PointerEvent): void => {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0 || rect.height === 0) return
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const nx = THREE.MathUtils.clamp((e.clientX - cx) / Math.max(rect.width * 0.9, 120), -1, 1)
      const ny = THREE.MathUtils.clamp((e.clientY - cy) / Math.max(rect.height * 0.9, 120), -1, 1)
      pointerRef.current = { x: nx, y: ny }
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [globalGaze])

  const commonProps = {
    mood,
    urgency,
    accentColor: palette.primary,
    secondaryColor: palette.secondary,
    pointerRef,
    pulseTrigger
  }

  const fallbackMochi = <MochiBotModel {...commonProps} />

  return (
    <div ref={containerRef} className={className}>
      <CanvasErrorBoundary>
        <Canvas
          frameloop={pageVisible ? 'always' : 'never'}
          dpr={powerSaveFps ? [1, 1.5] : [1, 2]}
          camera={{ position: [0, 0.14, 4.1], fov: 34 }}
          gl={{
            alpha: true,
            antialias: true,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.12,
            powerPreference: 'default'
          }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener(
              'webglcontextlost',
              (event) => {
                event.preventDefault()
              },
              false
            )
          }}
          style={{ background: 'transparent' }}
        >
          {/* Studio three-point lighting + custom softbox HDR environment */}
          <ambientLight intensity={0.45} />
          <directionalLight position={[3.2, 4.5, 4.0]} intensity={1.25} color="#FFF8F0" />
          <directionalLight position={[-3.5, 2.0, -2.5]} intensity={0.65} color="#BAE6FD" />
          <pointLight position={[0, -1.6, 2.2]} intensity={0.4} color={palette.secondary} />

          <Environment resolution={256}>
            <Lightformer
              form="rect"
              intensity={2.4}
              position={[3, 4, 4]}
              scale={[5, 5, 1]}
              color="#FFFDF8"
              target={[0, 0, 0]}
            />
            <Lightformer
              form="ring"
              intensity={1.6}
              position={[-4, 2, 2]}
              scale={4}
              color="#93C5FD"
              target={[0, 0, 0]}
            />
            <Lightformer
              form="rect"
              intensity={1.8}
              position={[0, 4, -4]}
              scale={[6, 2.5, 1]}
              color="#C4B5FD"
              target={[0, 0, 0]}
            />
            <Lightformer
              form="circle"
              intensity={0.9}
              position={[0, -4, 0]}
              scale={6}
              color="#E2E8F0"
              target={[0, 0, 0]}
            />
          </Environment>

          {preset === 'mochi' && <MochiBotModel {...commonProps} />}
          {preset === 'kumo' && <KumoFoxModel {...commonProps} />}
          {preset === 'astra' && <AstraWhaleModel {...commonProps} />}
          {preset === 'blueprint' && customBlueprint ? (
            <BlueprintPetModel
              key={customBlueprint.id}
              {...commonProps}
              blueprint={customBlueprint}
            />
          ) : preset === 'blueprint' ? (
            fallbackMochi
          ) : null}
          {preset === 'custom' && customModelId ? (
            <CustomGlbModel
              {...commonProps}
              modelId={customModelId}
              fallback={fallbackMochi}
              onLoadError={onModelError}
            />
          ) : preset === 'custom' ? (
            fallbackMochi
          ) : null}

          <ContactShadows
            position={[0, -1.04, 0]}
            opacity={0.34}
            scale={3.6}
            blur={2.4}
            far={2.6}
            frames={1}
            resolution={256}
          />

          {interactiveOrbit && (
            <OrbitControls
              enableZoom={false}
              enablePan={false}
              minPolarAngle={Math.PI / 3}
              maxPolarAngle={Math.PI / 1.75}
            />
          )}
        </Canvas>
      </CanvasErrorBoundary>
    </div>
  )
}
