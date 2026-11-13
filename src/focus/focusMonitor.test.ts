import { describe, expect, it } from 'vitest'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import {
  ATTENTION_HOLD_MS,
  classifyHeadOrientation,
  compareLocalFaceDescriptors,
  createLocalFaceDescriptor,
  estimateHeadOrientation,
  formatMonitoringElapsed,
  getCameraErrorMessage,
  smoothAttentionState,
  type SmoothedAttentionState,
} from './focusMonitor'

function frontalLandmarks(): NormalizedLandmark[] {
  const landmarks = Array.from({ length: 478 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }))
  landmarks[33] = { x: 0.4, y: 0.4, z: 0, visibility: 1 }
  landmarks[263] = { x: 0.6, y: 0.4, z: 0, visibility: 1 }
  landmarks[1] = { x: 0.5, y: 0.55, z: 0, visibility: 1 }
  landmarks[152] = { x: 0.5, y: 0.8, z: 0, visibility: 1 }
  return landmarks
}

describe('webcam focus estimates', () => {
  it('distinguishes no face, a screen-facing face, and a turned or tilted face', () => {
    expect(classifyHeadOrientation(undefined)).toBe('not_detected')
    expect(classifyHeadOrientation(frontalLandmarks())).toBe('focused')

    for (const noseX of [0.44, 0.56]) {
      const lookingAside = frontalLandmarks()
      lookingAside[1] = { ...lookingAside[1], x: noseX }
      expect(classifyHeadOrientation(lookingAside)).toBe('distracted')
    }

    const lookingDown = frontalLandmarks()
    lookingDown[1] = { ...lookingDown[1], y: 0.7 }
    expect(classifyHeadOrientation(lookingDown)).toBe('distracted')

    const lookingUp = frontalLandmarks()
    lookingUp[1] = { ...lookingUp[1], y: 0.44 }
    expect(classifyHeadOrientation(lookingUp)).toBe('distracted')

    const ordinaryMovement = frontalLandmarks()
    ordinaryMovement[1] = { ...ordinaryMovement[1], x: 0.53 }
    expect(classifyHeadOrientation(ordinaryMovement)).toBe('focused')
    expect(estimateHeadOrientation(frontalLandmarks())).not.toBeNull()
  })

  it('holds a new observation before changing the displayed state', () => {
    const initial: SmoothedAttentionState = {
      status: 'checking',
      candidate: null,
      candidateSince: null,
    }

    const pending = smoothAttentionState(initial, 'focused', 100)
    expect(pending.status).toBe('checking')
    expect(smoothAttentionState(pending, 'focused', 499).status).toBe('checking')
    expect(smoothAttentionState(pending, 'focused', 500)).toEqual({
      status: 'focused',
      candidate: null,
      candidateSince: null,
    })
  })

  it('holds looking-away status for 1.5 seconds and face loss for 0.5 seconds', () => {
    const focused: SmoothedAttentionState = {
      status: 'focused',
      candidate: null,
      candidateSince: null,
    }

    const lookingAway = smoothAttentionState(focused, 'distracted', 100)
    expect(smoothAttentionState(lookingAway, 'distracted', 1599).status).toBe('focused')
    expect(smoothAttentionState(lookingAway, 'distracted', 1600).status).toBe('distracted')

    const missingFace = smoothAttentionState(focused, 'not_detected', 100)
    expect(smoothAttentionState(missingFace, 'not_detected', 599).status).toBe('focused')
    expect(smoothAttentionState(missingFace, 'not_detected', 600).status).toBe('not_detected')
    expect(ATTENTION_HOLD_MS).toEqual({ focused: 400, distracted: 1500, not_detected: 500 })
  })

  it('cancels a transition when the observation flickers back', () => {
    const pending: SmoothedAttentionState = {
      status: 'focused',
      candidate: 'distracted',
      candidateSince: 100,
    }
    const restored = smoothAttentionState(pending, 'focused', 300)
    expect(restored).toEqual({
      status: 'focused',
      candidate: null,
      candidateSince: null,
    })
  })

  it('updates the estimate after sustained looking away and returning', () => {
    let state: SmoothedAttentionState = {
      status: 'focused',
      candidate: null,
      candidateSince: null,
    }

    state = smoothAttentionState(state, 'distracted', 100)
    state = smoothAttentionState(state, 'distracted', 1600)
    expect(state.status).toBe('distracted')

    state = smoothAttentionState(state, 'focused', 1700)
    state = smoothAttentionState(state, 'focused', 2100)
    expect(state.status).toBe('focused')
  })

  it('formats elapsed time and camera permission errors', () => {
    expect(formatMonitoringElapsed(0)).toBe('00:00')
    expect(formatMonitoringElapsed(125)).toBe('02:05')
    expect(getCameraErrorMessage(new DOMException('Denied', 'NotAllowedError')))
      .toContain('Camera access was denied')
    expect(getCameraErrorMessage(new DOMException('Missing', 'NotFoundError')))
      .toContain('No camera was found')
  })

  it('creates a normalized local face template and compares it without storing frames', () => {
    const face = frontalLandmarks()
    face[33] = { x: 0.4, y: 0.4, z: 0, visibility: 1 }
    face[263] = { x: 0.6, y: 0.4, z: 0, visibility: 1 }
    for (const index of [1, 2, 4, 5, 6, 9, 10, 13, 14, 17, 61, 291, 78, 308, 152, 234, 454, 127, 356, 70, 300, 105, 334, 176, 400]) {
      face[index] = {
        x: 0.5 + (index % 7) * 0.01,
        y: 0.45 + (index % 9) * 0.01,
        z: 0,
        visibility: 1,
      }
    }

    const descriptor = createLocalFaceDescriptor(face)
    expect(descriptor).not.toBeNull()
    expect(createLocalFaceDescriptor(undefined)).toBeNull()
    expect(compareLocalFaceDescriptors(descriptor!, descriptor!)).toBe(0)
    expect(compareLocalFaceDescriptors([0, 1], [0])).toBeNull()

    const scaled = face.map((point) => ({
      ...point,
      x: 0.2 + point.x * 0.5,
      y: 0.1 + point.y * 0.5,
    }))
    expect(compareLocalFaceDescriptors(descriptor!, createLocalFaceDescriptor(scaled)!))
      .toBeLessThan(0.001)
  })
})
