import React, { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import type { NotificationUrgency } from '@shared/types'

export interface PetModelProps {
  mood: 'idle' | 'happy' | 'alert'
  urgency?: NotificationUrgency
  accentColor: string
  secondaryColor: string
  pointerRef: React.MutableRefObject<{ x: number; y: number }>
  pulseTrigger: number
}

function getStateColor(
  mood: PetModelProps['mood'],
  urgency: NotificationUrgency | undefined,
  accent: string,
  secondary: string
): string {
  if (mood === 'alert') {
    if (urgency === 'urgent') return '#FB7185'
    if (urgency === 'high') return '#FBBF24'
    return secondary
  }
  if (mood === 'happy') return '#34D399'
  return accent
}

export const MochiBotModel: React.FC<PetModelProps> = ({
  mood,
  urgency,
  accentColor,
  secondaryColor,
  pointerRef,
  pulseTrigger
}) => {
  const rootRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Group>(null)
  const leftPawRef = useRef<THREE.Mesh>(null)
  const rightPawRef = useRef<THREE.Mesh>(null)
  const haloRef = useRef<THREE.Mesh>(null)
  const leftEyeRef = useRef<THREE.Mesh>(null)
  const rightEyeRef = useRef<THREE.Mesh>(null)
  const alertRingRef = useRef<THREE.Mesh>(null)
  const lastPulseRef = useRef(pulseTrigger)
  const bounceVelRef = useRef(0)
  const blinkTimerRef = useRef(2.4)

  const glowColor = getStateColor(mood, urgency, accentColor, secondaryColor)

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05)
    const t = state.clock.elapsedTime

    if (pulseTrigger !== lastPulseRef.current) {
      lastPulseRef.current = pulseTrigger
      bounceVelRef.current = 1.0
    }
    bounceVelRef.current = THREE.MathUtils.lerp(bounceVelRef.current, 0, dt * 6.5)

    // Root gentle float + alert/tap bounce
    if (rootRef.current) {
      const alertSpeed = mood === 'alert' ? (urgency === 'urgent' ? 7.2 : 5.0) : 2.1
      const alertAmp = mood === 'alert' ? (urgency === 'urgent' ? 0.14 : 0.09) : 0.065
      const baseFloat = Math.sin(t * alertSpeed) * alertAmp
      const tapJump = Math.sin(bounceVelRef.current * Math.PI) * 0.22
      rootRef.current.position.y = baseFloat + tapJump - 0.06

      const squash = 1 + Math.sin(bounceVelRef.current * Math.PI) * 0.08
      rootRef.current.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash))

      // Subtle whole-body lean toward global cursor direction
      rootRef.current.rotation.order = 'YXZ'
      const bodyY = THREE.MathUtils.clamp(pointerRef.current.x * 0.14, -0.15, 0.15)
      const bodyX = THREE.MathUtils.clamp(pointerRef.current.y * 0.09, -0.1, 0.1)
      rootRef.current.rotation.y = THREE.MathUtils.lerp(rootRef.current.rotation.y, bodyY, dt * 4.5)
      rootRef.current.rotation.x = THREE.MathUtils.lerp(rootRef.current.rotation.x, bodyX, dt * 4.5)
    }

    // Smooth omnidirectional 360-degree mouse-tracking head gaze (YXZ gimbal order)
    if (headRef.current) {
      headRef.current.rotation.order = 'YXZ'
      const targetRotY = THREE.MathUtils.clamp(pointerRef.current.x * 0.56, -0.58, 0.58)
      const targetRotX = THREE.MathUtils.clamp(pointerRef.current.y * 0.42, -0.44, 0.40)
      const gazeRoll = THREE.MathUtils.clamp(-pointerRef.current.x * 0.09, -0.1, 0.1)
      const excitedTilt = mood === 'alert' ? Math.sin(t * 6.0) * 0.08 : Math.sin(t * 1.1) * 0.025
      headRef.current.rotation.y = THREE.MathUtils.lerp(headRef.current.rotation.y, targetRotY, dt * 7.5)
      headRef.current.rotation.x = THREE.MathUtils.lerp(headRef.current.rotation.x, targetRotX, dt * 7.5)
      headRef.current.rotation.z = THREE.MathUtils.lerp(headRef.current.rotation.z, gazeRoll + excitedTilt, dt * 6)
    }

    // Floating halo slow orbit
    if (haloRef.current) {
      haloRef.current.rotation.z = t * (mood === 'alert' ? 2.2 : 0.65)
      haloRef.current.position.y = 0.86 + Math.sin(t * 2.6) * 0.035
    }

    // Paws idle bob / energetic wave on alert or happy
    if (leftPawRef.current && rightPawRef.current) {
      if (mood === 'alert' || mood === 'happy') {
        leftPawRef.current.position.y = -0.34 + Math.sin(t * 9) * 0.1
        rightPawRef.current.position.y = -0.34 + Math.cos(t * 9) * 0.1
        leftPawRef.current.rotation.z = 0.45 + Math.sin(t * 9) * 0.35
        rightPawRef.current.rotation.z = -0.45 - Math.cos(t * 9) * 0.35
      } else {
        leftPawRef.current.position.y = -0.42 + Math.sin(t * 2.2) * 0.03
        rightPawRef.current.position.y = -0.42 + Math.sin(t * 2.2 + 0.9) * 0.03
        leftPawRef.current.rotation.z = 0.28
        rightPawRef.current.rotation.z = -0.28
      }
    }

    // Natural eye blink
    blinkTimerRef.current -= dt
    if (blinkTimerRef.current <= -0.14) {
      blinkTimerRef.current = 2.8 + Math.random() * 2.6
    }
    const isBlinking = blinkTimerRef.current < 0
    const eyeScaleY = isBlinking ? 0.14 : mood === 'happy' ? 0.55 : 1.0
    if (leftEyeRef.current && rightEyeRef.current) {
      leftEyeRef.current.scale.y = THREE.MathUtils.lerp(leftEyeRef.current.scale.y, eyeScaleY, dt * 24)
      rightEyeRef.current.scale.y = THREE.MathUtils.lerp(rightEyeRef.current.scale.y, eyeScaleY, dt * 24)

      // Subtle LED eye shift inside visor following 360-degree gaze
      const eyeOffX = THREE.MathUtils.clamp(pointerRef.current.x * 0.075, -0.075, 0.075)
      const eyeOffY = THREE.MathUtils.clamp(-pointerRef.current.y * 0.06, -0.06, 0.06)
      leftEyeRef.current.position.x = THREE.MathUtils.lerp(leftEyeRef.current.position.x, -0.2 + eyeOffX, dt * 10)
      rightEyeRef.current.position.x = THREE.MathUtils.lerp(rightEyeRef.current.position.x, 0.2 + eyeOffX, dt * 10)
      leftEyeRef.current.position.y = THREE.MathUtils.lerp(leftEyeRef.current.position.y, 0.02 + eyeOffY, dt * 10)
      rightEyeRef.current.position.y = THREE.MathUtils.lerp(rightEyeRef.current.position.y, 0.02 + eyeOffY, dt * 10)
    }

    // Alert pulsing ring
    if (alertRingRef.current) {
      const showRing = mood === 'alert'
      alertRingRef.current.visible = showRing
      if (showRing) {
        const phase = (t * 1.4) % 1
        const s = 0.82 + phase * 0.45
        alertRingRef.current.scale.set(s, s, 1)
        const mat = alertRingRef.current.material as THREE.MeshBasicMaterial
        mat.opacity = (1 - phase) * 0.55
      }
    }
  })

  return (
    <group ref={rootRef}>
      {/* Head + Helmet Assembly */}
      <group ref={headRef} position={[0, 0.14, 0]}>
        {/* Porcelain ceramic outer helmet */}
        <RoundedBox args={[1.18, 0.98, 1.02]} radius={0.38} smoothness={8} castShadow receiveShadow>
          <meshPhysicalMaterial
            color="#F5F7FC"
            roughness={0.2}
            metalness={0.04}
            clearcoat={0.78}
            clearcoatRoughness={0.14}
          />
        </RoundedBox>

        {/* Brushed titanium visor frame */}
        <RoundedBox args={[0.96, 0.64, 0.22]} radius={0.24} smoothness={6} position={[0, -0.02, 0.42]}>
          <meshStandardMaterial color="#CBD5E1" roughness={0.28} metalness={0.55} />
        </RoundedBox>

        {/* Deep obsidian glass display */}
        <RoundedBox args={[0.88, 0.56, 0.16]} radius={0.2} smoothness={6} position={[0, -0.02, 0.47]}>
          <meshPhysicalMaterial
            color="#0A1020"
            roughness={0.08}
            metalness={0.18}
            clearcoat={1}
            clearcoatRoughness={0.05}
          />
        </RoundedBox>

        {/* Left & Right Glowing LED Eyes */}
        <mesh ref={leftEyeRef} position={[-0.2, 0.02, 0.56]}>
          <capsuleGeometry args={[0.058, 0.09, 8, 16]} />
          <meshStandardMaterial
            color={glowColor}
            emissive={glowColor}
            emissiveIntensity={2.1}
            roughness={0.2}
          />
        </mesh>
        <mesh ref={rightEyeRef} position={[0.2, 0.02, 0.56]}>
          <capsuleGeometry args={[0.058, 0.09, 8, 16]} />
          <meshStandardMaterial
            color={glowColor}
            emissive={glowColor}
            emissiveIntensity={2.1}
            roughness={0.2}
          />
        </mesh>

        {/* Soft glowing pixel blush */}
        <mesh position={[-0.31, -0.09, 0.555]}>
          <circleGeometry args={[0.052, 20]} />
          <meshBasicMaterial color="#FDA4AF" transparent opacity={0.62} />
        </mesh>
        <mesh position={[0.31, -0.09, 0.555]}>
          <circleGeometry args={[0.052, 20]} />
          <meshBasicMaterial color="#FDA4AF" transparent opacity={0.62} />
        </mesh>

        {/* Cute subtle curved mouth */}
        <mesh position={[0, -0.11, 0.556]} rotation={[0, 0, Math.PI]}>
          <torusGeometry args={[0.055, 0.014, 10, 24, Math.PI]} />
          <meshStandardMaterial
            color={glowColor}
            emissive={glowColor}
            emissiveIntensity={1.6}
          />
        </mesh>

        {/* Left & Right Sculpted Cat-Ear Pods */}
        <group position={[-0.4, 0.48, 0.02]} rotation={[0, 0, 0.28]}>
          <mesh>
            <coneGeometry args={[0.2, 0.36, 24]} />
            <meshPhysicalMaterial
              color="#F1F5F9"
              roughness={0.22}
              clearcoat={0.7}
              clearcoatRoughness={0.16}
            />
          </mesh>
          <mesh position={[0, -0.02, 0.075]} scale={[0.62, 0.62, 0.45]}>
            <coneGeometry args={[0.17, 0.28, 20]} />
            <meshStandardMaterial
              color={glowColor}
              emissive={glowColor}
              emissiveIntensity={1.25}
              roughness={0.25}
            />
          </mesh>
        </group>

        <group position={[0.4, 0.48, 0.02]} rotation={[0, 0, -0.28]}>
          <mesh>
            <coneGeometry args={[0.2, 0.36, 24]} />
            <meshPhysicalMaterial
              color="#F1F5F9"
              roughness={0.22}
              clearcoat={0.7}
              clearcoatRoughness={0.16}
            />
          </mesh>
          <mesh position={[0, -0.02, 0.075]} scale={[0.62, 0.62, 0.45]}>
            <coneGeometry args={[0.17, 0.28, 20]} />
            <meshStandardMaterial
              color={glowColor}
              emissive={glowColor}
              emissiveIntensity={1.25}
              roughness={0.25}
            />
          </mesh>
        </group>

        {/* Side Metallic Earphone Accent Discs */}
        <mesh position={[-0.61, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.14, 0.14, 0.07, 24]} />
          <meshStandardMaterial color="#E2E8F0" roughness={0.22} metalness={0.62} />
        </mesh>
        <mesh position={[0.61, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.14, 0.14, 0.07, 24]} />
          <meshStandardMaterial color="#E2E8F0" roughness={0.22} metalness={0.62} />
        </mesh>

        {/* Floating Minimalist Halo Ring */}
        <mesh ref={haloRef} position={[0, 0.86, -0.02]} rotation={[Math.PI / 2.25, 0.12, 0]}>
          <torusGeometry args={[0.36, 0.024, 16, 48]} />
          <meshStandardMaterial
            color={glowColor}
            emissive={glowColor}
            emissiveIntensity={1.45}
            roughness={0.15}
            metalness={0.65}
          />
        </mesh>
      </group>

      {/* Compact Designer-Toy Chibi Torso */}
      <group position={[0, -0.5, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.38, 32, 32]} />
          <meshPhysicalMaterial
            color="#EEF2F9"
            roughness={0.24}
            metalness={0.05}
            clearcoat={0.72}
            clearcoatRoughness={0.18}
          />
        </mesh>
        {/* Neck titanium collar */}
        <mesh position={[0, 0.28, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.24, 0.045, 16, 32]} />
          <meshStandardMaterial color="#CBD5E1" roughness={0.25} metalness={0.55} />
        </mesh>
        {/* Glowing chest energy core */}
        <mesh position={[0, 0.04, 0.35]}>
          <sphereGeometry args={[0.095, 24, 24]} />
          <meshStandardMaterial
            color={glowColor}
            emissive={glowColor}
            emissiveIntensity={1.9}
            roughness={0.15}
          />
        </mesh>
      </group>

      {/* Floating Sculpted Paws */}
      <mesh ref={leftPawRef} position={[-0.56, -0.42, 0.18]} rotation={[0.2, 0, 0.28]}>
        <capsuleGeometry args={[0.1, 0.14, 10, 20]} />
        <meshPhysicalMaterial color="#F8FAFC" roughness={0.2} clearcoat={0.7} />
      </mesh>
      <mesh ref={rightPawRef} position={[0.56, -0.42, 0.18]} rotation={[0.2, 0, -0.28]}>
        <capsuleGeometry args={[0.1, 0.14, 10, 20]} />
        <meshPhysicalMaterial color="#F8FAFC" roughness={0.2} clearcoat={0.7} />
      </mesh>

      {/* Alert Pulse Halo Underneath */}
      <mesh ref={alertRingRef} position={[0, -0.84, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.48, 0.58, 48]} />
        <meshBasicMaterial color={glowColor} transparent opacity={0.45} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
