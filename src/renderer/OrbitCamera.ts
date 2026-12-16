import * as THREE from 'three';

export interface CameraPose {
  theta: number; // Azimuth around Z axis (radians)
  phi: number;   // Polar angle from +Z axis (radians, 0.04 = top-down, PI/2 = side)
  radius: number;
  target: THREE.Vector3;
}

/**
 * Z-up spherical orbit camera controller with gimbal-lock-free screen-plane panning,
 * inertial damping, and smooth 350ms cubic ease-out transitions.
 */
export class OrbitCameraController {
  readonly camera: THREE.PerspectiveCamera;
  theta: number;
  phi: number;
  radius: number;
  target: THREE.Vector3;

  private targetTheta: number;
  private targetPhi: number;
  private targetRadius: number;
  private targetLookAt: THREE.Vector3;

  private animActive = false;
  private animElapsed = 0;
  private animDuration = 0.35;
  private animStart!: CameraPose;
  private animEnd!: CameraPose;

  private readonly rightAxis = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3();
  private readonly backAxis = new THREE.Vector3();

  constructor(fov = 38, near = 1, far = 4500) {
    this.camera = new THREE.PerspectiveCamera(fov, 1, near, far);
    this.camera.up.set(0, 0, 1);

    this.theta = -Math.PI * 0.24;
    this.phi = 1.08;
    this.radius = 600;
    this.target = new THREE.Vector3(0, 0, 75);

    this.targetTheta = this.theta;
    this.targetPhi = this.phi;
    this.targetRadius = this.radius;
    this.targetLookAt = this.target.clone();
    this.applyPose();
  }

  setImmediate(theta: number, phi: number, radius: number, target: THREE.Vector3): void {
    this.animActive = false;
    this.theta = this.targetTheta = theta;
    this.phi = this.targetPhi = Math.max(0.03, Math.min(Math.PI * 0.495, phi));
    this.radius = this.targetRadius = Math.max(140, Math.min(2200, radius));
    this.target.copy(target);
    this.targetLookAt.copy(target);
    this.applyPose();
  }

  animateTo(
    theta: number,
    phi: number,
    radius: number,
    target: THREE.Vector3,
    durationSec = 0.35
  ): void {
    let deltaTheta = theta - this.theta;
    while (deltaTheta > Math.PI) deltaTheta -= Math.PI * 2;
    while (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;

    this.animStart = {
      theta: this.theta,
      phi: this.phi,
      radius: this.radius,
      target: this.target.clone(),
    };
    this.animEnd = {
      theta: this.theta + deltaTheta,
      phi: Math.max(0.03, Math.min(Math.PI * 0.495, phi)),
      radius: Math.max(140, Math.min(2200, radius)),
      target: target.clone(),
    };
    this.animDuration = Math.max(0.1, durationSec);
    this.animElapsed = 0;
    this.animActive = true;
  }

  cancelAnimation(): void {
    if (!this.animActive) return;
    this.animActive = false;
    this.targetTheta = this.theta;
    this.targetPhi = this.phi;
    this.targetRadius = this.radius;
    this.targetLookAt.copy(this.target);
  }

  orbitDelta(dx: number, dy: number, lockTopDown = false): void {
    this.cancelAnimation();
    this.targetTheta -= dx * 0.0072;
    if (!lockTopDown) {
      this.targetPhi = Math.max(0.03, Math.min(Math.PI * 0.495, this.targetPhi - dy * 0.0068));
    }
  }

  panDelta(dx: number, dy: number): void {
    this.cancelAnimation();
    const panScale = this.radius * 0.0014;
    this.camera.updateMatrixWorld();
    this.camera.matrixWorld.extractBasis(this.rightAxis, this.upAxis, this.backAxis);
    this.targetLookAt.addScaledVector(this.rightAxis, -dx * panScale);
    this.targetLookAt.addScaledVector(this.upAxis, dy * panScale);
  }

  zoomDelta(wheelDeltaY: number): void {
    this.cancelAnimation();
    const factor = wheelDeltaY > 0 ? 1.11 : 0.9;
    this.targetRadius = Math.max(140, Math.min(2200, this.targetRadius * factor));
  }

  /**
   * Smart dual-viewport sync: synchronizes azimuth, XY pan (scaled by die ratio), and zoom,
   * while optionally preserving each pane's own elevation angle (keeping 2D crisp top-down
   * while 3D tilts freely to inspect stacked tiers).
   */
  syncFrom(
    other: OrbitCameraController,
    keepTargetZ: number,
    radiusScale: number,
    xyScale: number,
    syncAzimuth: boolean,
    syncElevation: boolean
  ): void {
    this.animActive = false;
    if (syncAzimuth) this.targetTheta = other.targetTheta;
    if (syncElevation) this.targetPhi = other.targetPhi;
    this.targetRadius = Math.max(140, Math.min(2200, other.targetRadius * radiusScale));
    this.targetLookAt.set(other.targetLookAt.x * xyScale, other.targetLookAt.y * xyScale, keepTargetZ);
  }

  /** Returns true if camera pose moved meaningfully this frame */
  update(dt: number): boolean {
    const prevTheta = this.theta;
    const prevPhi = this.phi;
    const prevRadius = this.radius;
    const prevX = this.target.x;
    const prevY = this.target.y;
    const prevZ = this.target.z;

    if (this.animActive) {
      this.animElapsed += dt;
      const raw = Math.min(1, this.animElapsed / this.animDuration);
      const ease = 1 - Math.pow(1 - raw, 3);
      this.theta = this.animStart.theta + (this.animEnd.theta - this.animStart.theta) * ease;
      this.phi = this.animStart.phi + (this.animEnd.phi - this.animStart.phi) * ease;
      this.radius = this.animStart.radius + (this.animEnd.radius - this.animStart.radius) * ease;
      this.target.lerpVectors(this.animStart.target, this.animEnd.target, ease);
      this.targetTheta = this.theta;
      this.targetPhi = this.phi;
      this.targetRadius = this.radius;
      this.targetLookAt.copy(this.target);
      if (raw >= 1) this.animActive = false;
    } else {
      const k = 1 - Math.exp(-14 * Math.min(dt, 0.05));
      this.theta += (this.targetTheta - this.theta) * k;
      this.phi += (this.targetPhi - this.phi) * k;
      this.radius += (this.targetRadius - this.radius) * k;
      this.target.lerp(this.targetLookAt, k);
    }

    this.applyPose();
    return (
      Math.abs(this.theta - prevTheta) > 1e-4 ||
      Math.abs(this.phi - prevPhi) > 1e-4 ||
      Math.abs(this.radius - prevRadius) > 1e-2 ||
      Math.abs(this.target.x - prevX) > 1e-2 ||
      Math.abs(this.target.y - prevY) > 1e-2 ||
      Math.abs(this.target.z - prevZ) > 1e-2
    );
  }

  private applyPose(): void {
    const sinPhi = Math.sin(this.phi);
    const x = this.target.x + this.radius * sinPhi * Math.cos(this.theta);
    const y = this.target.y + this.radius * sinPhi * Math.sin(this.theta);
    const z = this.target.z + this.radius * Math.cos(this.phi);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }
}
