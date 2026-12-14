import React, { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { PetModelProps } from './MochiBotModel'

export const KumoFoxModel: React.FC<PetModelProps> = ({
  mood,
  urgency,
  accentColor,
  secondaryColor,
  pointerRef,
  pulseTrigger
}) => {
  const rootRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Group>(null)
  const tailRef = useRef<THREE.Group>(null)
  const leftEyeRef = useRef<THREE.Group>(null)
  const rightEyeRef = useRef<THREE.Group>(null)
  const alertRingRef = useRef<THREE.Mesh>(null)
  const lastPulseRef = useRef(pulseTrigger)
  const bounceRef = useRef(0)
  const blinkTimerRef = useRef(3.1)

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
    bounceRef.current = THREE.MathUtils.lerp(bounceRef.current, 0, dt * 6.5)

    if (rootRef.current) {
      const speed = mood === 'alert' ? (urgency === 'urgent' ? 6.8 : 4.6) : 1.9
      const amp = mood === 'alert' ? 0.11 : 0.055
      rootRef.current.position.y =
        Math.sin(t * speed) * amp + Math.sin(bounceRef.current * Math.PI) * 0.2 - 0.12
      const stretch = 1 + Math.sin(bounceRef.current * Math.PI) * 0.08
      rootRef.current.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch))
    }

    if (headRef.current) {
      headRef.current.rotation.order = 'YXZ'
      const targetY = THREE.MathUtils.clamp(pointerRef.current.x * 0.54, -0.56, 0.56)
      const targetX = THREE.MathUtils.clamp(pointerRef.current.y * 0.4, -0.42, 0.38)
      const gazeRoll = THREE.MathUtils.clamp(-pointerRef.current.x * 0.08, -0.09, 0.09)
      const swayZ = mood === 'alert' ? Math.sin(t * 7) * 0.09 : Math.sin(t * 1.4) * 0.03
      headRef.current.rotation.y = THREE.MathUtils.lerp(headRef.current.rotation.y, targetY, dt * 7.5)
      headRef.current.rotation.x = THREE.MathUtils.lerp(headRef.current.rotation.x, targetX, dt * 7.5)
      headRef.current.rotation.z = THREE.MathUtils.lerp(headRef.current.rotation.z, gazeRoll + swayZ, dt * 6)
    }

    if (tailRef.current) {
      const wagSpeed = mood === 'alert' ? 9.5 : mood === 'happy' ? 7.5 : 2.3
      const wagAmp = mood === 'alert' || mood === 'happy' ? 0.34 : 0.14
      tailRef.current.rotation.y = Math.sin(t * wagSpeed) * wagAmp
      tailRef.current.rotation.z = -0.25 + Math.cos(t * wagSpeed * 0.6) * 0.08
    }

    blinkTimerRef.current -= dt
    if (blinkTimerRef.current <= -0.14) {
      blinkTimerRef.current = 2.6 + Math.random() * 2.8
    }
    const eyeY = blinkTimerRef.current < 0 ? 0.12 : mood === 'happy' ? 0.65 : 1.0
    if (leftEyeRef.current && rightEyeRef.current) {
      leftEyeRef.current.scale.y = THREE.MathUtils.lerp(leftEyeRef.current.scale.y, eyeY, dt * 22)
      rightEyeRef.current.scale.y = THREE.MathUtils.lerp(rightEyeRef.current.scale.y, eyeY, dt * 22)
    }

    if (alertRingRef.current) {
      alertRingRef.current.visible = mood === 'alert'
      if (mood === 'alert') {
        const phase = (t * 1.35) % 1
        const s = 0.82 + phase * 0.45
        alertRingRef.current.scale.set(s, s, 1)
        const mat = alertRingRef.current.material as THREE.MeshBasicMaterial
        mat.opacity = (1 - phase) * 0.52
      }
    }
  })

  return (
    <group ref={rootRef}>
      {/* Head Assembly */}
      <group ref={headRef} position={[0, 0.24, 0.02]}>
        {/* Sculpted porcelain-matte fox head */}
        <mesh scale={[1.16, 0.96, 1.0]} castShadow>
          <sphereGeometry args={[0.56, 36, 36]} />
          <meshPhysicalMaterial
            color="#FFF4E6"
            roughness={0.34}
            metalness={0.02}
            sheen={0.55}
            sheenColor="#FED7AA"
            clearcoat={0.25}
          />
        </mesh>

        {/* Warm apricot crown forehead fur accent */}
        <mesh position={[0, 0.24, 0.02]} scale={[1.05, 0.74, 0.96]}>
          <sphereGeometry args={[0.48, 32, 32]} />
          <meshPhysicalMaterial
            color="#FDBA74"
            roughness={0.38}
            sheen={0.5}
            sheenColor="#FFEDD5"
          />
        </mesh>

        {/* Plush cheek tufts */}
        <mesh position={[-0.54, -0.1, 0.12]} scale={[0.9, 0.65, 0.75]}>
          <sphereGeometry args={[0.2, 24, 24]} />
          <meshPhysicalMaterial color="#FFF7ED" roughness={0.35} sheen={0.5} />
        </mesh>
        <mesh position={[0.54, -0.1, 0.12]} scale={[0.9, 0.65, 0.75]}>
          <sphereGeometry args={[0.2, 24, 24]} />
          <meshPhysicalMaterial color="#FFF7ED" roughness={0.35} sheen={0.5} />
        </mesh>

        {/* Soft cream muzzle */}
        <mesh position={[0, -0.13, 0.48]} scale={[1.25, 0.82, 0.85]}>
          <sphereGeometry args={[0.17, 24, 24]} />
          <meshPhysicalMaterial color="#FFFBF5" roughness={0.3} clearcoat={0.2} />
        </mesh>

        {/* Cute glossy nose */}
        <mesh position={[0, -0.08, 0.62]} scale={[1.2, 0.85, 0.85]}>
          <sphereGeometry args={[0.048, 18, 18]} />
          <meshPhysicalMaterial color="#FB7185" roughness={0.14} clearcoat={0.95} />
        </mesh>

        {/* Blind-box glossy bead eyes with bright catchlights */}
        <group ref={leftEyeRef} position={[-0.22, 0.03, 0.49]}>
          <mesh>
            <sphereGeometry args={[0.082, 24, 24]} />
            <meshPhysicalMaterial color="#1E1B2E" roughness={0.05} clearcoat={1.0} />
          </mesh>
          <mesh position={[-0.025, 0.028, 0.068]}>
            <sphereGeometry args={[0.024, 14, 14]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
          <mesh position={[0.022, -0.02, 0.072]}>
            <sphereGeometry args={[0.012, 10, 10]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>

        <group ref={rightEyeRef} position={[0.22, 0.03, 0.49]}>
          <mesh>
            <sphereGeometry args={[0.082, 24, 24]} />
            <meshPhysicalMaterial color="#1E1B2E" roughness={0.05} clearcoat={1.0} />
          </mesh>
          <mesh position={[-0.025, 0.028, 0.068]}>
            <sphereGeometry args={[0.024, 14, 14]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
          <mesh position={[0.022, -0.02, 0.072]}>
            <sphereGeometry args={[0.012, 10, 10]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>

        {/* Soft peach blush */}
        <mesh position={[-0.36, -0.08, 0.44]} rotation={[0, -0.35, 0]}>
          <circleGeometry args={[0.072, 20]} />
          <meshBasicMaterial color="#FDA4AF" transparent opacity={0.48} />
        </mesh>
        <mesh position={[0.36, -0.08, 0.44]} rotation={[0, 0.35, 0]}>
          <circleGeometry args={[0.072, 20]} />
          <meshBasicMaterial color="#FDA4AF" transparent opacity={0.48} />
        </mesh>

        {/* Tall sculpted spirit-fox ears */}
        <group position={[-0.36, 0.56, -0.02]} rotation={[0.08, 0.14, 0.3]}>
          <mesh>
            <coneGeometry args={[0.22, 0.56, 28]} />
            <meshPhysicalMaterial color="#FB923C" roughness={0.34} sheen={0.5} />
          </mesh>
          <mesh position={[0, -0.04, 0.085]} scale={[0.58, 0.66, 0.42]}>
            <coneGeometry args={[0.19, 0.46, 22]} />
            <meshPhysicalMaterial color="#FFE4E6" roughness={0.4} />
          </mesh>
        </group>

        <group position={[0.36, 0.56, -0.02]} rotation={[0.08, -0.14, -0.3]}>
          <mesh>
            <coneGeometry args={[0.22, 0.56, 28]} />
            <meshPhysicalMaterial color="#FB923C" roughness={0.34} sheen={0.5} />
          </mesh>
          <mesh position={[0, -0.04, 0.085]} scale={[0.58, 0.66, 0.42]}>
            <coneGeometry args={[0.19, 0.46, 22]} />
            <meshPhysicalMaterial color="#FFE4E6" roughness={0.4} />
          </mesh>
        </group>
      </group>

      {/* Rounded Designer-Toy Body */}
      <group position={[0, -0.42, 0]}>
        <mesh scale={[0.92, 1.05, 0.88]} castShadow>
          <sphereGeometry args={[0.42, 32, 32]} />
          <meshPhysicalMaterial color="#FDBA74" roughness={0.36} sheen={0.45} />
        </mesh>
        {/* Cream belly */}
        <mesh position={[0, -0.03, 0.25]} scale={[0.76, 0.84, 0.5]}>
          <sphereGeometry args={[0.32, 24, 24]} />
          <meshPhysicalMaterial color="#FFFBF5" roughness={0.34} />
        </mesh>
        {/* Brushed gold collar & dangling charm bell */}
        <mesh position={[0, 0.3, 0.02]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.28, 0.036, 14, 32]} />
          <meshStandardMaterial color="#F43F5E" roughness={0.32} />
        </mesh>
        <mesh position={[0, 0.24, 0.31]}>
          <sphereGeometry args={[0.072, 20, 20]} />
          <meshStandardMaterial
            color="#FCD34D"
            emissive={mood === 'alert' ? '#F59E0B' : '#000000'}
            emissiveIntensity={mood === 'alert' ? 0.9 : 0}
            roughness={0.2}
            metalness={0.85}
          />
        </mesh>

        {/* Little seated feet */}
        <mesh position={[-0.2, -0.36, 0.22]} scale={[1, 0.72, 1.3]}>
          <sphereGeometry args={[0.12, 18, 18]} />
          <meshPhysicalMaterial color="#FFF7ED" roughness={0.32} />
        </mesh>
        <mesh position={[0.2, -0.36, 0.22]} scale={[1, 0.72, 1.3]}>
          <sphereGeometry args={[0.12, 18, 18]} />
          <meshPhysicalMaterial color="#FFF7ED" roughness={0.32} />
        </mesh>
      </group>

      {/* Lush Multi-Puff Cloud Tail */}
      <group ref={tailRef} position={[0.22, -0.5, -0.34]}>
        <mesh position={[0.14, 0.08, -0.14]}>
          <sphereGeometry args={[0.22, 24, 24]} />
          <meshPhysicalMaterial color="#FB923C" roughness={0.38} sheen={0.5} />
        </mesh>
        <mesh position={[0.28, 0.28, -0.24]}>
          <sphereGeometry args={[0.26, 24, 24]} />
          <meshPhysicalMaterial color="#FDBA74" roughness={0.36} sheen={0.5} />
        </mesh>
        <mesh position={[0.38, 0.5, -0.26]}>
          <sphereGeometry args={[0.2, 24, 24]} />
          <meshPhysicalMaterial color="#FFFBF5" roughness={0.32} sheen={0.6} />
        </mesh>
      </group>

      {/* Alert Glow Ring */}
      <mesh ref={alertRingRef} position={[0, -0.84, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.48, 0.58, 48]} />
        <meshBasicMaterial color={glowColor} transparent opacity={0.45} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
