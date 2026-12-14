import React, { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { PetModelProps } from './MochiBotModel'

export const AstraWhaleModel: React.FC<PetModelProps> = ({
  mood,
  urgency,
  accentColor,
  secondaryColor,
  pointerRef,
  pulseTrigger
}) => {
  const rootRef = useRef<THREE.Group>(null)
  const bodyRef = useRef<THREE.Group>(null)
  const leftFinRef = useRef<THREE.Mesh>(null)
  const rightFinRef = useRef<THREE.Mesh>(null)
  const tailRef = useRef<THREE.Group>(null)
  const orbitRef = useRef<THREE.Group>(null)
  const crownRef = useRef<THREE.Group>(null)
  const alertRingRef = useRef<THREE.Mesh>(null)
  const lastPulseRef = useRef(pulseTrigger)
  const bounceRef = useRef(0)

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
      const speed = mood === 'alert' ? 5.6 : 1.8
      const amp = mood === 'alert' ? 0.12 : 0.08
      rootRef.current.position.y =
        Math.sin(t * speed) * amp + Math.sin(bounceRef.current * Math.PI) * 0.22
    }

    if (bodyRef.current) {
      bodyRef.current.rotation.order = 'YXZ'
      const targetY = THREE.MathUtils.clamp(pointerRef.current.x * 0.56, -0.58, 0.58)
      const targetX = THREE.MathUtils.clamp(pointerRef.current.y * 0.42, -0.44, 0.4)
      const gazeRoll = THREE.MathUtils.clamp(-pointerRef.current.x * 0.09, -0.1, 0.1)
      bodyRef.current.rotation.y = THREE.MathUtils.lerp(bodyRef.current.rotation.y, targetY, dt * 6.5)
      bodyRef.current.rotation.x = THREE.MathUtils.lerp(bodyRef.current.rotation.x, targetX, dt * 6.5)
      bodyRef.current.rotation.z = THREE.MathUtils.lerp(
        bodyRef.current.rotation.z,
        gazeRoll + Math.sin(t * 1.6) * 0.05,
        dt * 5.5
      )
    }

    if (leftFinRef.current && rightFinRef.current) {
      const flapSpeed = mood === 'alert' || mood === 'happy' ? 9.0 : 2.8
      const flapAmp = mood === 'alert' ? 0.35 : 0.18
      leftFinRef.current.rotation.z = 0.35 + Math.sin(t * flapSpeed) * flapAmp
      rightFinRef.current.rotation.z = -0.35 - Math.sin(t * flapSpeed) * flapAmp
    }

    if (tailRef.current) {
      const swimSpeed = mood === 'alert' ? 8.0 : 3.2
      tailRef.current.rotation.x = Math.sin(t * swimSpeed) * 0.24
    }

    if (orbitRef.current) {
      orbitRef.current.rotation.y = t * (mood === 'alert' ? 2.4 : 0.85)
      orbitRef.current.rotation.z = Math.sin(t * 0.7) * 0.22
    }

    if (crownRef.current) {
      crownRef.current.position.y = 0.74 + Math.sin(t * 2.5) * 0.04
      crownRef.current.rotation.y = t * 0.9
    }

    if (alertRingRef.current) {
      alertRingRef.current.visible = mood === 'alert'
      if (mood === 'alert') {
        const phase = (t * 1.45) % 1
        const s = 0.82 + phase * 0.45
        alertRingRef.current.scale.set(s, s, 1)
        const mat = alertRingRef.current.material as THREE.MeshBasicMaterial
        mat.opacity = (1 - phase) * 0.55
      }
    }
  })

  return (
    <group ref={rootRef}>
      <group ref={bodyRef}>
        {/* Iridescent frosted sapphire chibi whale body */}
        <mesh scale={[1.08, 0.96, 1.18]} castShadow>
          <sphereGeometry args={[0.58, 40, 40]} />
          <meshPhysicalMaterial
            color="#60A5FA"
            roughness={0.14}
            metalness={0.08}
            clearcoat={0.92}
            clearcoatRoughness={0.08}
            sheen={0.8}
            sheenColor="#C4B5FD"
          />
        </mesh>

        {/* Soft pearlescent cloud underbelly */}
        <mesh position={[0, -0.22, 0.14]} scale={[0.94, 0.62, 1.02]}>
          <sphereGeometry args={[0.49, 32, 32]} />
          <meshPhysicalMaterial
            color="#F0F9FF"
            roughness={0.2}
            clearcoat={0.75}
            clearcoatRoughness={0.14}
          />
        </mesh>

        {/* Starry glossy eyes */}
        <group position={[-0.28, -0.02, 0.56]}>
          <mesh>
            <sphereGeometry args={[0.076, 22, 22]} />
            <meshPhysicalMaterial color="#0F172A" roughness={0.04} clearcoat={1} />
          </mesh>
          <mesh position={[-0.02, 0.026, 0.064]}>
            <sphereGeometry args={[0.024, 12, 12]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
          <mesh position={[0.024, -0.018, 0.066]}>
            <sphereGeometry args={[0.013, 10, 10]} />
            <meshBasicMaterial color="#FDE68A" />
          </mesh>
        </group>

        <group position={[0.28, -0.02, 0.56]}>
          <mesh>
            <sphereGeometry args={[0.076, 22, 22]} />
            <meshPhysicalMaterial color="#0F172A" roughness={0.04} clearcoat={1} />
          </mesh>
          <mesh position={[-0.02, 0.026, 0.064]}>
            <sphereGeometry args={[0.024, 12, 12]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
          <mesh position={[0.024, -0.018, 0.066]}>
            <sphereGeometry args={[0.013, 10, 10]} />
            <meshBasicMaterial color="#FDE68A" />
          </mesh>
        </group>

        {/* Subtle glowing cheek highlights */}
        <mesh position={[-0.4, -0.1, 0.45]} rotation={[0, -0.45, 0]}>
          <circleGeometry args={[0.068, 20]} />
          <meshBasicMaterial color="#F9A8D4" transparent opacity={0.5} />
        </mesh>
        <mesh position={[0.4, -0.1, 0.45]} rotation={[0, 0.45, 0]}>
          <circleGeometry args={[0.068, 20]} />
          <meshBasicMaterial color="#F9A8D4" transparent opacity={0.5} />
        </mesh>

        {/* Side fins */}
        <mesh ref={leftFinRef} position={[-0.64, -0.14, 0.06]} scale={[1.3, 0.45, 0.85]}>
          <sphereGeometry args={[0.19, 24, 24]} />
          <meshPhysicalMaterial color="#38BDF8" roughness={0.18} clearcoat={0.85} />
        </mesh>
        <mesh ref={rightFinRef} position={[0.64, -0.14, 0.06]} scale={[1.3, 0.45, 0.85]}>
          <sphereGeometry args={[0.19, 24, 24]} />
          <meshPhysicalMaterial color="#38BDF8" roughness={0.18} clearcoat={0.85} />
        </mesh>

        {/* Graceful tail flukes */}
        <group ref={tailRef} position={[0, -0.02, -0.66]}>
          <mesh position={[0, 0, -0.12]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.16, 0.34, 20]} />
            <meshPhysicalMaterial color="#3B82F6" roughness={0.18} clearcoat={0.85} />
          </mesh>
          <mesh position={[-0.18, 0.04, -0.26]} rotation={[0.2, 0.4, 0.25]} scale={[1.25, 0.36, 0.8]}>
            <sphereGeometry args={[0.16, 20, 20]} />
            <meshPhysicalMaterial color="#7DD3FC" roughness={0.16} clearcoat={0.9} />
          </mesh>
          <mesh position={[0.18, 0.04, -0.26]} rotation={[0.2, -0.4, -0.25]} scale={[1.25, 0.36, 0.8]}>
            <sphereGeometry args={[0.16, 20, 20]} />
            <meshPhysicalMaterial color="#7DD3FC" roughness={0.16} clearcoat={0.9} />
          </mesh>
        </group>

        {/* Floating Brushed Gold Halo Crown */}
        <group ref={crownRef} position={[0, 0.74, 0.08]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.22, 0.026, 14, 40]} />
            <meshStandardMaterial
              color="#FDE047"
              emissive="#F59E0B"
              emissiveIntensity={0.65}
              roughness={0.16}
              metalness={0.88}
            />
          </mesh>
          <mesh position={[0, 0.14, 0]}>
            <octahedronGeometry args={[0.075, 0]} />
            <meshStandardMaterial
              color={glowColor}
              emissive={glowColor}
              emissiveIntensity={1.8}
              roughness={0.1}
            />
          </mesh>
        </group>
      </group>

      {/* Orbital Starlets */}
      <group ref={orbitRef}>
        <mesh position={[0.92, 0.18, 0]}>
          <octahedronGeometry args={[0.07, 0]} />
          <meshStandardMaterial
            color="#BAE6FD"
            emissive="#38BDF8"
            emissiveIntensity={2.0}
          />
        </mesh>
        <mesh position={[-0.86, -0.14, 0.25]}>
          <octahedronGeometry args={[0.055, 0]} />
          <meshStandardMaterial
            color="#FDE68A"
            emissive="#FBBF24"
            emissiveIntensity={2.0}
          />
        </mesh>
      </group>

      {/* Alert Ring */}
      <mesh ref={alertRingRef} position={[0, -0.8, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.48, 0.58, 48]} />
        <meshBasicMaterial color={glowColor} transparent opacity={0.48} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
