import React, { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import type { BlueprintMaterial, CustomPetBlueprint } from '@shared/types'
import type { PetModelProps } from './MochiBotModel'

interface BlueprintPetModelProps extends PetModelProps {
  blueprint: CustomPetBlueprint
}

interface ExplicitPhysicalMatProps {
  color: string
  roughness: number
  metalness: number
  clearcoat: number
  clearcoatRoughness: number
  sheen: number
  sheenRoughness: number
  iridescence: number
  iridescenceIOR: number
  transparent: boolean
  opacity: number
  depthWrite: boolean
}

/**
 * Always returns EVERY physical material property explicitly with safe concrete values.
 * Prevents React Three Fiber from setting removed keys to `undefined` (which corrupts
 * opacity/transparency in WebGL when switching away from frosted_glass).
 */
function getMaterialProps(finish: BlueprintMaterial, color: string): ExplicitPhysicalMatProps {
  const base: ExplicitPhysicalMatProps = {
    color,
    roughness: 0.2,
    metalness: 0.04,
    clearcoat: 0.82,
    clearcoatRoughness: 0.12,
    sheen: 0,
    sheenRoughness: 0.5,
    iridescence: 0,
    iridescenceIOR: 1.3,
    transparent: false,
    opacity: 1,
    depthWrite: true
  }

  switch (finish) {
    case 'matte_vinyl':
      return {
        ...base,
        roughness: 0.56,
        metalness: 0.01,
        clearcoat: 0.08,
        clearcoatRoughness: 0.45,
        sheen: 0.72,
        sheenRoughness: 0.6
      }
    case 'frosted_glass':
      return {
        ...base,
        roughness: 0.14,
        metalness: 0.05,
        clearcoat: 0.96,
        clearcoatRoughness: 0.08,
        sheen: 0.8,
        transparent: true,
        opacity: 0.84,
        depthWrite: true
      }
    case 'metallic':
      return {
        ...base,
        roughness: 0.22,
        metalness: 0.82,
        clearcoat: 0.7,
        clearcoatRoughness: 0.14
      }
    case 'iridescent':
      return {
        ...base,
        roughness: 0.14,
        metalness: 0.26,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        iridescence: 1.0,
        iridescenceIOR: 1.42
      }
    default:
      // ceramic
      return base
  }
}

export const BlueprintPetModel: React.FC<BlueprintPetModelProps> = ({
  blueprint,
  mood,
  urgency,
  pointerRef,
  pulseTrigger
}) => {
  const rootRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Group>(null)
  const orbitRef = useRef<THREE.Group>(null)
  const tailRef = useRef<THREE.Group>(null)
  const leftWingRef = useRef<THREE.Mesh>(null)
  const rightWingRef = useRef<THREE.Mesh>(null)
  const leftEyeRef = useRef<THREE.Group>(null)
  const rightEyeRef = useRef<THREE.Group>(null)
  const leftPawRef = useRef<THREE.Mesh>(null)
  const rightPawRef = useRef<THREE.Mesh>(null)
  const alertRingRef = useRef<THREE.Mesh>(null)
  const lastPulseRef = useRef(pulseTrigger)
  const bounceRef = useRef(0)
  const blinkTimerRef = useRef(2.8)

  const glowColor =
    mood === 'alert'
      ? urgency === 'urgent'
        ? '#FB7185'
        : urgency === 'high'
          ? '#FBBF24'
          : blueprint.accentGlowColor
      : mood === 'happy'
        ? '#34D399'
        : blueprint.accentGlowColor

  const primaryMat = useMemo(
    () => getMaterialProps(blueprint.material, blueprint.primaryColor),
    [blueprint.material, blueprint.primaryColor]
  )
  const secondaryMat = useMemo(
    () => getMaterialProps(blueprint.material, blueprint.secondaryColor),
    [blueprint.material, blueprint.secondaryColor]
  )

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05)
    const t = state.clock.elapsedTime

    if (pulseTrigger !== lastPulseRef.current) {
      lastPulseRef.current = pulseTrigger
      bounceRef.current = 1.0
    }
    bounceRef.current = THREE.MathUtils.lerp(bounceRef.current, 0, dt * 6.5)

    if (rootRef.current) {
      const speed = mood === 'alert' ? (urgency === 'urgent' ? 6.8 : 4.8) : 2.0
      const amp = mood === 'alert' ? 0.12 : 0.065
      rootRef.current.position.y =
        Math.sin(t * speed) * amp + Math.sin(bounceRef.current * Math.PI) * 0.22 - 0.06
      const stretch = 1 + Math.sin(bounceRef.current * Math.PI) * 0.08
      rootRef.current.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch))
    }

    if (headRef.current) {
      headRef.current.rotation.order = 'YXZ'
      const targetY = THREE.MathUtils.clamp(pointerRef.current.x * 0.54, -0.56, 0.56)
      const targetX = THREE.MathUtils.clamp(pointerRef.current.y * 0.4, -0.42, 0.38)
      const gazeRoll = THREE.MathUtils.clamp(-pointerRef.current.x * 0.08, -0.09, 0.09)
      const tiltZ = mood === 'alert' ? Math.sin(t * 6.5) * 0.08 : Math.sin(t * 1.2) * 0.025
      headRef.current.rotation.y = THREE.MathUtils.lerp(headRef.current.rotation.y, targetY, dt * 7.5)
      headRef.current.rotation.x = THREE.MathUtils.lerp(headRef.current.rotation.x, targetX, dt * 7.5)
      headRef.current.rotation.z = THREE.MathUtils.lerp(headRef.current.rotation.z, gazeRoll + tiltZ, dt * 6)
    }

    if (orbitRef.current) {
      orbitRef.current.rotation.y = t * (mood === 'alert' ? 2.4 : 0.9)
      orbitRef.current.rotation.z = Math.sin(t * 0.7) * 0.2
    }

    if (tailRef.current) {
      const wagSpeed = mood === 'alert' ? 8.5 : 2.5
      tailRef.current.rotation.y = Math.sin(t * wagSpeed) * 0.24
    }

    if (leftWingRef.current && rightWingRef.current) {
      const flap = Math.sin(t * (mood === 'alert' ? 11 : 3.6)) * 0.25
      leftWingRef.current.rotation.y = 0.45 + flap
      rightWingRef.current.rotation.y = -0.45 - flap
    }

    if (leftPawRef.current && rightPawRef.current) {
      if (mood === 'alert' || mood === 'happy') {
        leftPawRef.current.position.y = -0.35 + Math.sin(t * 9) * 0.09
        rightPawRef.current.position.y = -0.35 + Math.cos(t * 9) * 0.09
      } else {
        leftPawRef.current.position.y = -0.44 + Math.sin(t * 2.1) * 0.03
        rightPawRef.current.position.y = -0.44 + Math.sin(t * 2.1 + 1) * 0.03
      }
    }

    blinkTimerRef.current -= dt
    if (blinkTimerRef.current <= -0.14) {
      blinkTimerRef.current = 2.6 + Math.random() * 2.8
    }
    const eyeY = blinkTimerRef.current < 0 ? 0.14 : mood === 'happy' ? 0.58 : 1.0
    if (leftEyeRef.current && rightEyeRef.current) {
      leftEyeRef.current.scale.y = THREE.MathUtils.lerp(leftEyeRef.current.scale.y, eyeY, dt * 22)
      rightEyeRef.current.scale.y = THREE.MathUtils.lerp(rightEyeRef.current.scale.y, eyeY, dt * 22)
    }

    if (alertRingRef.current) {
      alertRingRef.current.visible = mood === 'alert'
      if (mood === 'alert') {
        const phase = (t * 1.4) % 1
        const s = 0.82 + phase * 0.45
        alertRingRef.current.scale.set(s, s, 1)
        const mat = alertRingRef.current.material as THREE.MeshBasicMaterial
        mat.opacity = (1 - phase) * 0.55
      }
    }
  })

  const isBot = blueprint.archetype === 'bot'
  const isSpirit = blueprint.archetype === 'spirit'
  const isBear = blueprint.archetype === 'bear'
  const isBunny = blueprint.archetype === 'bunny'
  const isDragon = blueprint.archetype === 'dragon'
  const isCritter = blueprint.archetype === 'critter'

  // Accurate per-archetype front-face Z offsets so eyes, blush & mouth NEVER clip inside geometry
  const eyeZ = isBot ? 0.55 : isSpirit ? 0.59 : isDragon ? 0.54 : 0.52
  const blushZ = isBot ? 0.545 : isSpirit ? 0.56 : 0.49
  const mouthZ = isBot ? 0.548 : isSpirit ? 0.61 : isBear ? 0.65 : isDragon ? 0.67 : 0.55
  const matKey = blueprint.material

  return (
    <group ref={rootRef}>
      <group ref={headRef} position={[0, isSpirit ? 0.08 : 0.18, 0]}>
        {/* 1. Distinct Sculpted Head per Archetype */}
        {isBot && (
          <>
            <RoundedBox args={[1.16, 0.96, 0.98]} radius={0.36} smoothness={8} castShadow>
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </RoundedBox>
            <RoundedBox args={[0.9, 0.56, 0.18]} radius={0.22} smoothness={6} position={[0, -0.02, 0.44]}>
              <meshPhysicalMaterial color="#0A1020" roughness={0.07} clearcoat={1} />
            </RoundedBox>
            {/* Metallic side accents */}
            <mesh position={[-0.6, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.13, 0.13, 0.07, 22]} />
              <meshStandardMaterial color="#CBD5E1" metalness={0.65} roughness={0.24} />
            </mesh>
            <mesh position={[0.6, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.13, 0.13, 0.07, 22]} />
              <meshStandardMaterial color="#CBD5E1" metalness={0.65} roughness={0.24} />
            </mesh>
          </>
        )}

        {isSpirit && (
          <>
            {/* Sculpted floating cloud-spirit silhouette */}
            <mesh scale={[1.1, 1.0, 1.08]} castShadow>
              <sphereGeometry args={[0.58, 36, 36]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            {/* Glowing wispy spirit skirt puffs */}
            <mesh position={[0, -0.42, -0.04]} scale={[0.96, 0.72, 0.92]}>
              <sphereGeometry args={[0.42, 28, 28]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
            <mesh position={[-0.3, -0.58, 0.08]} scale={[0.7, 0.95, 0.7]}>
              <sphereGeometry args={[0.2, 20, 20]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
            <mesh position={[0, -0.66, 0.02]} scale={[0.76, 1.05, 0.76]}>
              <sphereGeometry args={[0.22, 20, 20]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            <mesh position={[0.3, -0.58, 0.08]} scale={[0.7, 0.95, 0.7]}>
              <sphereGeometry args={[0.2, 20, 20]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
          </>
        )}

        {isCritter && (
          <>
            <mesh scale={[1.14, 0.96, 1.0]} castShadow>
              <sphereGeometry args={[0.56, 36, 36]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            {/* Fluffy cheek tufts */}
            <mesh position={[-0.54, -0.1, 0.12]} scale={[0.92, 0.65, 0.75]}>
              <sphereGeometry args={[0.2, 22, 22]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
            <mesh position={[0.54, -0.1, 0.12]} scale={[0.92, 0.65, 0.75]}>
              <sphereGeometry args={[0.2, 22, 22]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
          </>
        )}

        {isBear && (
          <>
            {/* Plump chubby teddy head */}
            <mesh scale={[1.2, 1.04, 1.04]} castShadow>
              <sphereGeometry args={[0.56, 36, 36]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            {/* Prominent creamy bear muzzle + button nose */}
            <mesh position={[0, -0.12, 0.48]} scale={[1.26, 0.92, 0.88]}>
              <sphereGeometry args={[0.21, 24, 24]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
            <mesh position={[0, -0.05, 0.66]} scale={[1.35, 0.9, 0.8]}>
              <sphereGeometry args={[0.06, 18, 18]} />
              <meshPhysicalMaterial color="#3B2F2F" roughness={0.14} clearcoat={0.9} />
            </mesh>
          </>
        )}

        {isBunny && (
          <>
            {/* Soft pear-shaped mochi bunny head (plump lower cheeks) */}
            <mesh position={[0, 0.04, 0]} scale={[1.02, 0.96, 0.96]} castShadow>
              <sphereGeometry args={[0.53, 36, 36]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            <mesh position={[-0.28, -0.14, 0.18]} scale={[1.05, 0.84, 0.92]}>
              <sphereGeometry args={[0.32, 24, 24]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            <mesh position={[0.28, -0.14, 0.18]} scale={[1.05, 0.84, 0.92]}>
              <sphereGeometry args={[0.32, 24, 24]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            {/* Cute pink bunny nose */}
            <mesh position={[0, -0.06, 0.56]} scale={[1.1, 0.78, 0.8]}>
              <sphereGeometry args={[0.046, 16, 16]} />
              <meshPhysicalMaterial color="#FB7185" roughness={0.16} clearcoat={0.9} />
            </mesh>
          </>
        )}

        {isDragon && (
          <>
            {/* Sculpted chibi dragon head + rounded snout + crest ridges */}
            <mesh scale={[1.1, 0.96, 1.06]} castShadow>
              <sphereGeometry args={[0.55, 36, 36]} />
              <meshPhysicalMaterial key={matKey} {...primaryMat} />
            </mesh>
            {/* Cute dragon snout */}
            <mesh position={[0, -0.11, 0.46]} scale={[1.3, 0.78, 0.96]}>
              <sphereGeometry args={[0.22, 24, 24]} />
              <meshPhysicalMaterial key={matKey} {...secondaryMat} />
            </mesh>
            {/* Tiny nostrils */}
            <mesh position={[-0.08, -0.06, 0.65]}>
              <sphereGeometry args={[0.022, 12, 12]} />
              <meshStandardMaterial color="#1E293B" roughness={0.3} />
            </mesh>
            <mesh position={[0.08, -0.06, 0.65]}>
              <sphereGeometry args={[0.022, 12, 12]} />
              <meshStandardMaterial color="#1E293B" roughness={0.3} />
            </mesh>
            {/* Pastel forehead dorsal crest spikes */}
            <mesh position={[0, 0.46, -0.24]} rotation={[-0.5, 0, 0]}>
              <coneGeometry args={[0.085, 0.22, 12]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.45} />
            </mesh>
            <mesh position={[0, 0.26, -0.48]} rotation={[-1.0, 0, 0]}>
              <coneGeometry args={[0.075, 0.2, 12]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.45} />
            </mesh>
          </>
        )}

        {/* 2. Expressive Eyes (all 4 eye styles fully distinct!) */}
        {blueprint.eyeStyle === 'happy' ? (
          <>
            <group ref={leftEyeRef} position={[-0.22, 0.03, eyeZ]}>
              <mesh>
                <torusGeometry args={[0.078, 0.022, 12, 24, Math.PI]} />
                <meshStandardMaterial
                  color={isBot ? glowColor : '#14182B'}
                  emissive={isBot ? glowColor : '#000000'}
                  emissiveIntensity={isBot ? 2.0 : 0}
                />
              </mesh>
            </group>
            <group ref={rightEyeRef} position={[0.22, 0.03, eyeZ]}>
              <mesh>
                <torusGeometry args={[0.078, 0.022, 12, 24, Math.PI]} />
                <meshStandardMaterial
                  color={isBot ? glowColor : '#14182B'}
                  emissive={isBot ? glowColor : '#000000'}
                  emissiveIntensity={isBot ? 2.0 : 0}
                />
              </mesh>
            </group>
          </>
        ) : blueprint.eyeStyle === 'led' || isBot ? (
          <>
            <group ref={leftEyeRef} position={[-0.2, 0.03, eyeZ]}>
              <mesh>
                <capsuleGeometry args={[0.056, 0.085, 8, 16]} />
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={2.1} />
              </mesh>
            </group>
            <group ref={rightEyeRef} position={[0.2, 0.03, eyeZ]}>
              <mesh>
                <capsuleGeometry args={[0.056, 0.085, 8, 16]} />
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={2.1} />
              </mesh>
            </group>
          </>
        ) : (
          <>
            <group ref={leftEyeRef} position={[-0.22, 0.03, eyeZ]}>
              <mesh>
                <sphereGeometry args={[0.082, 22, 22]} />
                <meshPhysicalMaterial color="#14182B" roughness={0.04} clearcoat={1} />
              </mesh>
              <mesh position={[-0.024, 0.028, 0.068]}>
                <sphereGeometry args={[0.025, 12, 12]} />
                <meshBasicMaterial color="#FFFFFF" />
              </mesh>
              {blueprint.eyeStyle === 'starry' && (
                <mesh position={[0.024, -0.02, 0.07]}>
                  <octahedronGeometry args={[0.02, 0]} />
                  <meshBasicMaterial color={glowColor} />
                </mesh>
              )}
            </group>
            <group ref={rightEyeRef} position={[0.22, 0.03, eyeZ]}>
              <mesh>
                <sphereGeometry args={[0.082, 22, 22]} />
                <meshPhysicalMaterial color="#14182B" roughness={0.04} clearcoat={1} />
              </mesh>
              <mesh position={[-0.024, 0.028, 0.068]}>
                <sphereGeometry args={[0.025, 12, 12]} />
                <meshBasicMaterial color="#FFFFFF" />
              </mesh>
              {blueprint.eyeStyle === 'starry' && (
                <mesh position={[0.024, -0.02, 0.07]}>
                  <octahedronGeometry args={[0.02, 0]} />
                  <meshBasicMaterial color={glowColor} />
                </mesh>
              )}
            </group>
          </>
        )}

        {/* Blush & Smile */}
        <mesh position={[-0.35, -0.08, blushZ]} rotation={[0, -0.28, 0]}>
          <circleGeometry args={[0.066, 20]} />
          <meshBasicMaterial color={blueprint.blushColor} transparent opacity={0.58} />
        </mesh>
        <mesh position={[0.35, -0.08, blushZ]} rotation={[0, 0.28, 0]}>
          <circleGeometry args={[0.066, 20]} />
          <meshBasicMaterial color={blueprint.blushColor} transparent opacity={0.58} />
        </mesh>
        <mesh position={[0, isBear || isDragon ? -0.16 : -0.11, mouthZ]} rotation={[0, 0, Math.PI]}>
          <torusGeometry args={[0.052, 0.015, 10, 24, Math.PI]} />
          <meshStandardMaterial
            color={isBot ? glowColor : '#334155'}
            emissive={isBot ? glowColor : '#000000'}
            emissiveIntensity={isBot ? 1.5 : 0}
          />
        </mesh>

        {/* 3. Ears / Horns / Antenna */}
        {blueprint.ears === 'cat' && (
          <>
            <group position={[-0.38, 0.5, 0]} rotation={[0, 0, 0.3]}>
              <mesh>
                <coneGeometry args={[0.2, 0.38, 24]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, -0.03, 0.075]} scale={[0.6, 0.62, 0.45]}>
                <coneGeometry args={[0.17, 0.3, 20]} />
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.85} />
              </mesh>
            </group>
            <group position={[0.38, 0.5, 0]} rotation={[0, 0, -0.3]}>
              <mesh>
                <coneGeometry args={[0.2, 0.38, 24]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, -0.03, 0.075]} scale={[0.6, 0.62, 0.45]}>
                <coneGeometry args={[0.17, 0.3, 20]} />
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.85} />
              </mesh>
            </group>
          </>
        )}

        {blueprint.ears === 'bunny' && (
          <>
            <group position={[-0.24, 0.72, -0.02]} rotation={[0.08, 0, 0.18]}>
              <mesh>
                <capsuleGeometry args={[0.12, 0.44, 10, 20]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, -0.02, 0.075]} scale={[0.55, 0.78, 0.45]}>
                <capsuleGeometry args={[0.11, 0.36, 8, 16]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
            </group>
            <group position={[0.24, 0.72, -0.02]} rotation={[0.08, 0, -0.18]}>
              <mesh>
                <capsuleGeometry args={[0.12, 0.44, 10, 20]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, -0.02, 0.075]} scale={[0.55, 0.78, 0.45]}>
                <capsuleGeometry args={[0.11, 0.36, 8, 16]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
            </group>
          </>
        )}

        {blueprint.ears === 'bear' && (
          <>
            <group position={[-0.44, 0.45, 0]}>
              <mesh>
                <sphereGeometry args={[0.2, 24, 24]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, 0, 0.11]}>
                <sphereGeometry args={[0.11, 18, 18]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
            </group>
            <group position={[0.44, 0.45, 0]}>
              <mesh>
                <sphereGeometry args={[0.2, 24, 24]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, 0, 0.11]}>
                <sphereGeometry args={[0.11, 18, 18]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
            </group>
          </>
        )}

        {blueprint.ears === 'fox' && (
          <>
            <group position={[-0.36, 0.56, 0]} rotation={[0.08, 0.12, 0.32]}>
              <mesh>
                <coneGeometry args={[0.21, 0.54, 24]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh position={[0, -0.04, 0.08]} scale={[0.55, 0.65, 0.4]}>
                <coneGeometry args={[0.18, 0.42, 20]} />
                <meshPhysicalMaterial color="#FFF1F2" roughness={0.3} />
              </mesh>
            </group>
            <group position={[0.36, 0.56, 0]} rotation={[0.08, -0.12, -0.32]}>
              <mesh>
                <coneGeometry args={[0.21, 0.54, 24]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh position={[0, -0.04, 0.08]} scale={[0.55, 0.65, 0.4]}>
                <coneGeometry args={[0.18, 0.42, 20]} />
                <meshPhysicalMaterial color="#FFF1F2" roughness={0.3} />
              </mesh>
            </group>
          </>
        )}

        {blueprint.ears === 'horns' && (
          <>
            <mesh position={[-0.34, 0.54, 0.04]} rotation={[0.15, 0, 0.45]}>
              <coneGeometry args={[0.12, 0.38, 20]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.65} roughness={0.2} metalness={0.5} />
            </mesh>
            <mesh position={[0.34, 0.54, 0.04]} rotation={[0.15, 0, -0.45]}>
              <coneGeometry args={[0.12, 0.38, 20]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.65} roughness={0.2} metalness={0.5} />
            </mesh>
          </>
        )}

        {blueprint.ears === 'antenna' && (
          <group position={[0, 0.56, 0]}>
            <mesh position={[0, 0.1, 0]}>
              <cylinderGeometry args={[0.025, 0.032, 0.24, 14]} />
              <meshStandardMaterial color="#CBD5E1" metalness={0.75} roughness={0.2} />
            </mesh>
            <mesh position={[0, 0.26, 0]}>
              <sphereGeometry args={[0.085, 20, 20]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.8} />
            </mesh>
          </group>
        )}

        {/* 4. Head Accessories (ALL work cleanly on ALL 6 archetypes including visor on bot!) */}
        {blueprint.accessory === 'halo' && (
          <mesh position={[0, 0.84, 0]} rotation={[Math.PI / 2.25, 0.1, 0]}>
            <torusGeometry args={[0.34, 0.026, 16, 48]} />
            <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.5} metalness={0.6} roughness={0.15} />
          </mesh>
        )}

        {blueprint.accessory === 'crown' && (
          <group position={[0, 0.64, 0.06]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.2, 0.045, 14, 32]} />
              <meshStandardMaterial color="#FCD34D" emissive="#F59E0B" emissiveIntensity={0.45} metalness={0.85} roughness={0.18} />
            </mesh>
            {[-0.14, 0, 0.14].map((x, idx) => (
              <mesh key={idx} position={[x, 0.12, 0.08]}>
                <coneGeometry args={[0.055, 0.18, 12]} />
                <meshStandardMaterial color="#FDE047" metalness={0.85} roughness={0.16} />
              </mesh>
            ))}
          </group>
        )}

        {blueprint.accessory === 'sprout' && (
          <group position={[0, 0.58, 0]}>
            <mesh position={[0, 0.12, 0]}>
              <cylinderGeometry args={[0.022, 0.026, 0.22, 12]} />
              <meshStandardMaterial color="#22C55E" roughness={0.35} />
            </mesh>
            <mesh position={[-0.11, 0.22, 0]} rotation={[0, 0, 0.65]} scale={[1.3, 0.45, 0.7]}>
              <sphereGeometry args={[0.1, 16, 16]} />
              <meshPhysicalMaterial color="#4ADE80" roughness={0.25} clearcoat={0.5} />
            </mesh>
            <mesh position={[0.11, 0.22, 0]} rotation={[0, 0, -0.65]} scale={[1.3, 0.45, 0.7]}>
              <sphereGeometry args={[0.1, 16, 16]} />
              <meshPhysicalMaterial color="#86EFAC" roughness={0.25} clearcoat={0.5} />
            </mesh>
          </group>
        )}

        {blueprint.accessory === 'headphones' && (
          <group>
            <mesh position={[0, 0.08, 0]}>
              <torusGeometry args={[0.66, 0.045, 14, 42, Math.PI]} />
              <meshStandardMaterial color="#E2E8F0" metalness={0.65} roughness={0.22} />
            </mesh>
            <mesh position={[-0.66, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.18, 0.18, 0.1, 24]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.65} roughness={0.2} metalness={0.4} />
            </mesh>
            <mesh position={[0.66, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.18, 0.18, 0.1, 24]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.65} roughness={0.2} metalness={0.4} />
            </mesh>
          </group>
        )}

        {blueprint.accessory === 'star' && (
          <mesh position={[0, 0.8, 0.04]}>
            <octahedronGeometry args={[0.14, 0]} />
            <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.8} roughness={0.1} />
          </mesh>
        )}

        {blueprint.accessory === 'visor' && (
          <group position={[0, 0.04, isBot ? 0.59 : eyeZ + 0.06]}>
            <RoundedBox args={[0.92, 0.26, 0.09]} radius={0.09} smoothness={5}>
              <meshPhysicalMaterial
                color={glowColor}
                emissive={glowColor}
                emissiveIntensity={0.35}
                roughness={0.06}
                metalness={0.25}
                clearcoat={1}
                transparent
                opacity={0.48}
                depthWrite={false}
              />
            </RoundedBox>
            {/* Glowing cyber brow rim */}
            <mesh position={[0, 0.13, 0.03]}>
              <boxGeometry args={[0.78, 0.022, 0.03]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={2.0} />
            </mesh>
          </group>
        )}
      </group>

      {/* 5. Archetype-Specific Torso, Wings, Feet & Tails */}
      {!isSpirit && (
        <group position={[0, -0.46, 0]}>
          {isBear ? (
            <>
              {/* Plump teddy torso + cream belly + seated feet */}
              <mesh scale={[1.15, 1.06, 1.02]} castShadow>
                <sphereGeometry args={[0.42, 32, 32]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, -0.02, 0.3]} scale={[0.78, 0.8, 0.45]}>
                <sphereGeometry args={[0.34, 24, 24]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh position={[-0.24, -0.34, 0.24]} scale={[1.05, 0.78, 1.25]}>
                <sphereGeometry args={[0.14, 18, 18]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh position={[0.24, -0.34, 0.24]} scale={[1.05, 0.78, 1.25]}>
                <sphereGeometry args={[0.14, 18, 18]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
            </>
          ) : isBunny ? (
            <>
              {/* Teardrop bunny torso + fluffy cotton puff tail */}
              <mesh scale={[0.88, 1.12, 0.88]} castShadow>
                <sphereGeometry args={[0.38, 32, 32]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh position={[0, 0.06, 0.32]}>
                <sphereGeometry args={[0.085, 20, 20]} />
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.65} />
              </mesh>
              <group ref={tailRef} position={[0, -0.18, -0.38]}>
                <mesh>
                  <sphereGeometry args={[0.2, 24, 24]} />
                  <meshPhysicalMaterial color="#FFFFFF" roughness={0.4} sheen={0.8} />
                </mesh>
              </group>
            </>
          ) : isDragon ? (
            <>
              {/* Sculpted dragon body + flapping glowing mini-wings + spiked tail */}
              <mesh scale={[0.96, 1.05, 0.94]} castShadow>
                <sphereGeometry args={[0.4, 32, 32]} />
                <meshPhysicalMaterial key={matKey} {...primaryMat} />
              </mesh>
              <mesh position={[0, -0.02, 0.28]} scale={[0.72, 0.82, 0.45]}>
                <sphereGeometry args={[0.3, 22, 22]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh
                ref={leftWingRef}
                position={[-0.44, 0.14, -0.22]}
                rotation={[0.2, 0.45, 0.4]}
                scale={[1.4, 0.8, 0.22]}
              >
                <coneGeometry args={[0.26, 0.44, 6]} />
                <meshStandardMaterial
                  color={glowColor}
                  emissive={glowColor}
                  emissiveIntensity={0.65}
                  roughness={0.2}
                />
              </mesh>
              <mesh
                ref={rightWingRef}
                position={[0.44, 0.14, -0.22]}
                rotation={[0.2, -0.45, -0.4]}
                scale={[1.4, 0.8, 0.22]}
              >
                <coneGeometry args={[0.26, 0.44, 6]} />
                <meshStandardMaterial
                  color={glowColor}
                  emissive={glowColor}
                  emissiveIntensity={0.65}
                  roughness={0.2}
                />
              </mesh>
              <group ref={tailRef} position={[0, -0.16, -0.34]}>
                <mesh rotation={[-1.1, 0, 0]} position={[0, 0.04, -0.2]}>
                  <coneGeometry args={[0.14, 0.56, 18]} />
                  <meshPhysicalMaterial key={matKey} {...primaryMat} />
                </mesh>
                <mesh position={[0, 0.14, -0.32]} rotation={[-0.6, 0, 0]}>
                  <coneGeometry args={[0.06, 0.16, 10]} />
                  <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={0.8} />
                </mesh>
              </group>
            </>
          ) : (
            <>
              {/* Bot / Critter Torso */}
              <mesh scale={[0.95, 1.0, 0.9]} castShadow>
                <sphereGeometry args={[0.38, 32, 32]} />
                <meshPhysicalMaterial key={matKey} {...secondaryMat} />
              </mesh>
              <mesh position={[0, 0.04, 0.34]}>
                <sphereGeometry args={[0.09, 20, 20]} />
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.65} />
              </mesh>
              {isCritter && (
                <group ref={tailRef} position={[0.16, -0.12, -0.32]}>
                  <mesh position={[0.16, 0.16, -0.16]}>
                    <sphereGeometry args={[0.22, 22, 22]} />
                    <meshPhysicalMaterial key={matKey} {...secondaryMat} />
                  </mesh>
                  <mesh position={[0.28, 0.36, -0.22]}>
                    <sphereGeometry args={[0.16, 20, 20]} />
                    <meshPhysicalMaterial key={matKey} {...primaryMat} />
                  </mesh>
                </group>
              )}
            </>
          )}
        </group>
      )}

      {/* Floating Sculpted Paws */}
      <mesh ref={leftPawRef} position={[-0.58, -0.44, 0.16]} rotation={[0.2, 0, 0.3]}>
        <capsuleGeometry args={[0.095, 0.13, 10, 18]} />
        <meshPhysicalMaterial key={matKey} {...primaryMat} />
      </mesh>
      <mesh ref={rightPawRef} position={[0.58, -0.44, 0.16]} rotation={[0.2, 0, -0.3]}>
        <capsuleGeometry args={[0.095, 0.13, 10, 18]} />
        <meshPhysicalMaterial key={matKey} {...primaryMat} />
      </mesh>

      {/* 6. Orbital Charms */}
      {blueprint.orbitCharm !== 'none' && (
        <group ref={orbitRef}>
          {blueprint.orbitCharm === 'rings' ? (
            <mesh rotation={[Math.PI / 2.4, 0.3, 0]}>
              <torusGeometry args={[0.92, 0.018, 12, 56]} />
              <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.2} />
            </mesh>
          ) : (
            <>
              <mesh position={[0.88, 0.22, 0]}>
                {blueprint.orbitCharm === 'stars' ? (
                  <octahedronGeometry args={[0.072, 0]} />
                ) : (
                  <sphereGeometry args={[0.068, 18, 18]} />
                )}
                <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={1.9} />
              </mesh>
              <mesh position={[-0.84, -0.1, 0.24]}>
                {blueprint.orbitCharm === 'stars' ? (
                  <octahedronGeometry args={[0.058, 0]} />
                ) : (
                  <sphereGeometry args={[0.056, 18, 18]} />
                )}
                <meshStandardMaterial color="#FDE68A" emissive="#FBBF24" emissiveIntensity={1.8} />
              </mesh>
            </>
          )}
        </group>
      )}

      {/* Alert Pulse Ring */}
      <mesh ref={alertRingRef} position={[0, -0.86, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.48, 0.58, 48]} />
        <meshBasicMaterial color={glowColor} transparent opacity={0.48} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
