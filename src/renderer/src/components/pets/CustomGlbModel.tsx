import React, { useEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { getBridge } from '@renderer/lib/ipc'
import type { PetModelProps } from './MochiBotModel'

interface CustomGlbModelProps extends PetModelProps {
  modelId: string
  fallback: React.ReactNode
  onLoadError?: (message: string | null) => void
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh
    if (mesh.geometry) {
      mesh.geometry.dispose()
    }
    const mat = mesh.material
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat]
      for (const m of mats) {
        for (const val of Object.values(m)) {
          if (val && typeof val === 'object' && 'isTexture' in val && (val as THREE.Texture).isTexture) {
            ;(val as THREE.Texture).dispose()
          }
        }
        m.dispose()
      }
    }
  })
}

export const CustomGlbModel: React.FC<CustomGlbModelProps> = ({
  modelId,
  mood,
  urgency,
  accentColor,
  secondaryColor,
  pointerRef,
  pulseTrigger,
  fallback,
  onLoadError
}) => {
  const [scene, setScene] = useState<THREE.Group | null>(null)
  const rootRef = useRef<THREE.Group>(null)
  const alertRingRef = useRef<THREE.Mesh>(null)
  const lastPulseRef = useRef(pulseTrigger)
  const bounceRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    let loadedGroup: THREE.Group | null = null
    setScene(null)

    const load = async (): Promise<void> => {
      try {
        const bytes = await getBridge().readModelBytes(modelId)
        if (!bytes || cancelled) return
        const copy = new Uint8Array(bytes.byteLength)
        copy.set(bytes)
        const buffer: ArrayBuffer = copy.buffer
        const loader = new GLTFLoader()
        loader.parse(
          buffer,
          '',
          (gltf) => {
            if (cancelled) {
              disposeObject3D(gltf.scene)
              return
            }
            const wrapper = new THREE.Group()
            const model = gltf.scene
            const box = new THREE.Box3().setFromObject(model)
            const size = new THREE.Vector3()
            const center = new THREE.Vector3()
            box.getSize(size)
            box.getCenter(center)

            const maxAxis = Math.max(size.x, size.y, size.z, 0.001)
            const scale = 1.65 / maxAxis
            model.scale.setScalar(scale)
            model.position.set(-center.x * scale, -center.y * scale, -center.z * scale)
            wrapper.add(model)
            loadedGroup = wrapper
            onLoadError?.(null)
            setScene(wrapper)
          },
          (err) => {
            console.error('[CustomGlbModel] Parse error:', err)
            onLoadError?.('自定义 3D 模型解析失败，请确认它是完整的单文件 .glb 格式')
          }
        )
      } catch (err) {
        console.error('[CustomGlbModel] Load error:', err)
        onLoadError?.(err instanceof Error ? err.message : '加载 3D 模型失败')
      }
    }

    void load()
    return () => {
      cancelled = true
      if (loadedGroup) {
        disposeObject3D(loadedGroup)
        loadedGroup = null
      }
    }
  }, [modelId])

  const glowColor =
    mood === 'alert'
      ? urgency === 'urgent'
        ? '#FB7185'
        : urgency === 'high'
          ? '#FBBF24'
          : secondaryColor
      : accentColor

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05)
    const t = state.clock.elapsedTime

    if (pulseTrigger !== lastPulseRef.current) {
      lastPulseRef.current = pulseTrigger
      bounceRef.current = 1.0
    }
    bounceRef.current = THREE.MathUtils.lerp(bounceRef.current, 0, dt * 6)

    if (rootRef.current) {
      const speed = mood === 'alert' ? 5.6 : 2.0
      const amp = mood === 'alert' ? 0.12 : 0.065
      rootRef.current.position.y =
        Math.sin(t * speed) * amp + Math.sin(bounceRef.current * Math.PI) * 0.2
      rootRef.current.rotation.order = 'YXZ'
      const targetY = THREE.MathUtils.clamp(pointerRef.current.x * 0.54, -0.56, 0.56)
      const targetX = THREE.MathUtils.clamp(pointerRef.current.y * 0.38, -0.4, 0.36)
      const gazeRoll = THREE.MathUtils.clamp(-pointerRef.current.x * 0.07, -0.08, 0.08)
      rootRef.current.rotation.y = THREE.MathUtils.lerp(rootRef.current.rotation.y, targetY, dt * 6.5)
      rootRef.current.rotation.x = THREE.MathUtils.lerp(rootRef.current.rotation.x, targetX, dt * 6.5)
      rootRef.current.rotation.z = THREE.MathUtils.lerp(rootRef.current.rotation.z, gazeRoll, dt * 5.5)
    }

    if (alertRingRef.current) {
      alertRingRef.current.visible = mood === 'alert'
      if (mood === 'alert') {
        const phase = (t * 1.4) % 1
        const s = 0.85 + phase * 0.7
        alertRingRef.current.scale.set(s, s, 1)
        const mat = alertRingRef.current.material as THREE.MeshBasicMaterial
        mat.opacity = (1 - phase) * 0.55
      }
    }
  })

  if (!scene) return <>{fallback}</>

  return (
    <group ref={rootRef}>
      <primitive object={scene} />
      <mesh ref={alertRingRef} position={[0, -0.92, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.6, 0.74, 48]} />
        <meshBasicMaterial color={glowColor} transparent opacity={0.48} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
