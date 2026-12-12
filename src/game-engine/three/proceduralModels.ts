import * as THREE from 'three';
import type { PlayerVehicleConfig, SceneObjectSpec } from '../../types/game';
import { createSkyscraperFacadeTexture, createRadialShadowTexture } from './proceduralTextures';

export interface VehicleVisualRefs {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelPivots: THREE.Object3D[];
  limbPivots?: THREE.Object3D[];
  headlightMaterial: THREE.MeshStandardMaterial;
  taillightMaterial: THREE.MeshStandardMaterial;
  headlightLeft: THREE.SpotLight;
  headlightRight: THREE.SpotLight;
  headlightBeams: THREE.Mesh[];
  nitroFlames: THREE.Mesh[];
}

export function buildSportsCarModel(
  bodyColorHex: string,
  accentHex: string,
  isSoftwareGl: boolean
): VehicleVisualRefs {
  const group = new THREE.Group();
  group.name = 'PlayerVehicle';
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'PlayerVehicleBody';
  group.add(bodyGroup);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(bodyColorHex || '#e11d48'),
    metalness: 0.72,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    metalness: 0.35,
    roughness: 0.45,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f172a,
    metalness: 0.1,
    roughness: 0.06,
    transparent: true,
    opacity: isSoftwareGl ? 0.72 : 0.78,
    clearcoat: 1.0,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.92,
    roughness: 0.14,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x111318,
    metalness: 0.05,
    roughness: 0.88,
  });

  const headlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfef08a,
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });

  const taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.8,
    roughness: 0.15,
  });

  // 1. Sculpted aerodynamic fastback chassis via ExtrudeGeometry profile
  const profile = new THREE.Shape();
  profile.moveTo(-2.24, 0.24);
  profile.lineTo(-2.18, 0.56);
  profile.lineTo(-1.55, 0.78);
  profile.lineTo(-0.72, 0.92);
  profile.lineTo(-0.18, 1.32);
  profile.lineTo(0.86, 1.32);
  profile.lineTo(1.78, 0.94);
  profile.lineTo(2.22, 0.84);
  profile.lineTo(2.24, 0.34);
  profile.lineTo(1.92, 0.24);
  profile.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(profile, {
    depth: 1.76,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.14,
    bevelThickness: 0.14,
  });
  hullGeo.center();
  hullGeo.rotateY(Math.PI / 2);
  const lowerBody = new THREE.Mesh(hullGeo, paintMat);
  lowerBody.position.set(0, 0.76, 0);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  bodyGroup.add(lowerBody);

  // 2. Sculpted side aero skirts & flared fenders
  [-0.98, 0.98].forEach((sx) => {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 2.75), carbonMat);
    skirt.position.set(sx, 0.32, 0.04);
    bodyGroup.add(skirt);
  });

  // 3. Tinted panoramic fastback canopy
  const cabinGeo = new THREE.BoxGeometry(1.56, 0.42, 1.88);
  const cabin = new THREE.Mesh(cabinGeo, glassMat);
  cabin.position.set(0, 1.16, 0.16);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  // 4. Carbon roof aero panel
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.06, 1.15), carbonMat);
  roof.position.set(0, 1.38, 0.24);
  bodyGroup.add(roof);

  // 5. Front carbon splitter, twin rear exhausts & racing stripe
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.09, 0.46), carbonMat);
  splitter.position.set(0, 0.28, -2.18);
  bodyGroup.add(splitter);

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 0.34), carbonMat);
  diffuser.position.set(0, 0.28, 2.18);
  bodyGroup.add(diffuser);

  const nitroFlames: THREE.Mesh[] = [];
  const flameGeo = new THREE.ConeGeometry(0.11, 0.85, 10);
  flameGeo.rotateX(Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  [-0.45, 0.45].forEach((ex) => {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.26, 10), chromeMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex, 0.36, 2.26);
    bodyGroup.add(pipe);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(ex, 0.36, 2.68);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);
  });

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.025, 4.15),
    new THREE.MeshStandardMaterial({ color: accentHex || '#f59e0b', roughness: 0.22, metalness: 0.65 })
  );
  stripe.position.set(0, 1.02, -0.04);
  bodyGroup.add(stripe);

  // 6. Rear GT Carbon Wing
  const wingDeck = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.07, 0.38), carbonMat);
  wingDeck.position.set(0, 1.3, 2.04);
  wingDeck.castShadow = true;
  bodyGroup.add(wingDeck);
  [-0.65, 0.65].forEach((px) => {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.36, 0.22), carbonMat);
    pylon.position.set(px, 1.1, 2.04);
    bodyGroup.add(pylon);
  });

  // 7. Side aero mirrors
  [-1.06, 1.06].forEach((mx) => {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.14), carbonMat);
    mirror.position.set(mx, 1.0, -0.45);
    bodyGroup.add(mirror);
  });

  // 8. LED Headlights, Volumetric Light Cones & Full-Width Rear Lightbar
  const headlightBeams: THREE.Mesh[] = [];
  const beamGeo = new THREE.ConeGeometry(2.8, 16, 18, 1, true);
  beamGeo.translate(0, -8, 0);
  beamGeo.rotateX(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfef3c7,
    transparent: true,
    opacity: 0.09,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  [-0.68, 0.68].forEach((lx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.08), headlightMaterial);
    hl.position.set(lx, 0.62, -2.26);
    bodyGroup.add(hl);

    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(lx, 0.62, -2.3);
    beam.visible = false;
    bodyGroup.add(beam);
    headlightBeams.push(beam);
  });
  const tailbar = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.1, 0.08), taillightMaterial);
  tailbar.position.set(0, 0.72, 2.26);
  bodyGroup.add(tailbar);

  // Real dynamic headlights (SpotLights pointing forward -Z)
  const headlightLeft = new THREE.SpotLight(0xfffbeb, 0, 58, Math.PI / 5, 0.45, 1.5);
  headlightLeft.position.set(-0.7, 0.7, -2.2);
  headlightLeft.target.position.set(-0.7, 0.1, -18);
  group.add(headlightLeft, headlightLeft.target);

  const headlightRight = new THREE.SpotLight(0xfffbeb, 0, 58, Math.PI / 5, 0.45, 1.5);
  headlightRight.position.set(0.7, 0.7, -2.2);
  headlightRight.target.position.set(0.7, 0.1, -18);
  group.add(headlightRight, headlightRight.target);

  // 9. Four multi-part performance wheels (tire + alloy hub + brake caliper)
  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Object3D[] = [];
  const wheelCoords: Array<[number, number, boolean]> = [
    [-1.02, -1.42, true],
    [1.02, -1.42, true],
    [-1.02, 1.44, false],
    [1.02, 1.44, false],
  ];

  const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.3, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.32, 14);
  rimGeo.rotateZ(Math.PI / 2);
  const capMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.6 });

  for (const [wx, wz, isFront] of wheelCoords) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.38, wz);

    const wheelSpinGroup = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, chromeMat);
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.38), chromeMat);
    const spokeCross = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.38, 0.08), chromeMat);
    const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.18), capMat);
    caliper.position.set(0, 0.06, 0.08);
    wheelSpinGroup.add(tire, rim, hub, spokeCross);
    pivot.add(wheelSpinGroup, caliper);
    bodyGroup.add(pivot);
    wheels.push(wheelSpinGroup);
    if (isFront) frontWheelPivots.push(pivot);
  }

  // Ground contact shadow plane
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(3.3, 5.6),
    new THREE.MeshBasicMaterial({
      map: createRadialShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.62,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.03;
  group.add(shadowPlane);

  return {
    group,
    bodyGroup,
    wheels,
    frontWheelPivots,
    headlightMaterial,
    taillightMaterial,
    headlightLeft,
    headlightRight,
    headlightBeams,
    nitroFlames,
  };
}

export function buildSuvModel(
  bodyColorHex: string,
  accentHex: string,
  isSoftwareGl: boolean
): VehicleVisualRefs {
  const group = new THREE.Group();
  group.name = 'PlayerSUV';
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'PlayerVehicleBody';
  group.add(bodyGroup);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(bodyColorHex || '#334155'),
    metalness: 0.58,
    roughness: 0.28,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.72, metalness: 0.25 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.85 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f172a,
    metalness: 0.1,
    roughness: 0.08,
    transparent: true,
    opacity: isSoftwareGl ? 0.75 : 0.8,
    clearcoat: 1,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.92, metalness: 0.04 });
  const headlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfef08a,
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });
  const taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.8,
    roughness: 0.15,
  });

  // Lower body & high-clearance chassis
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.78, 4.58), paintMat);
  hull.position.set(0, 0.88, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);

  // Rugged upper cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.68, 2.75), glassMat);
  cabin.position.set(0, 1.56, 0.34);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.1, 2.8), paintMat);
  roof.position.set(0, 1.92, 0.34);
  roof.castShadow = true;
  bodyGroup.add(roof);

  // Roof expedition rack + amber LED bar
  const rack = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.08, 2.15), trimMat);
  rack.position.set(0, 2.02, 0.36);
  const roofBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.09, 0.14),
    new THREE.MeshStandardMaterial({
      color: accentHex || '#f59e0b',
      emissive: accentHex || '#f59e0b',
      emissiveIntensity: 1.6,
      roughness: 0.2,
    })
  );
  roofBar.position.set(0, 2.04, -0.78);
  bodyGroup.add(rack, roofBar);

  // Front steel bullbar & skid plate
  const bullbar = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.32, 0.22), steelMat);
  bullbar.position.set(0, 0.66, -2.36);
  const skid = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.45), steelMat);
  skid.position.set(0, 0.44, -2.18);
  bodyGroup.add(bullbar, skid);

  // Rear tailgate spare wheel
  const spareGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 18);
  spareGeo.rotateX(Math.PI / 2);
  const spare = new THREE.Mesh(spareGeo, tireMat);
  spare.position.set(0, 1.06, 2.38);
  bodyGroup.add(spare);

  // Exhaust + nitro flames
  const nitroFlames: THREE.Mesh[] = [];
  const flameGeo = new THREE.ConeGeometry(0.11, 0.8, 10);
  flameGeo.rotateX(Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  [-0.58, 0.58].forEach((ex) => {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.24, 10), steelMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex, 0.48, 2.32);
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(ex, 0.48, 2.74);
    flame.visible = false;
    bodyGroup.add(pipe, flame);
    nitroFlames.push(flame);
  });

  // Headlights, volumetric beams & taillights
  const headlightBeams: THREE.Mesh[] = [];
  const beamGeo = new THREE.ConeGeometry(2.8, 16, 18, 1, true);
  beamGeo.translate(0, -8, 0);
  beamGeo.rotateX(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfef3c7,
    transparent: true,
    opacity: 0.09,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  [-0.74, 0.74].forEach((lx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.08), headlightMaterial);
    hl.position.set(lx, 0.94, -2.31);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.08), taillightMaterial);
    tl.position.set(lx, 0.98, 2.31);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(lx, 0.94, -2.34);
    beam.visible = false;
    bodyGroup.add(hl, tl, beam);
    headlightBeams.push(beam);
  });

  const headlightLeft = new THREE.SpotLight(0xfffbeb, 0, 62, Math.PI / 5, 0.45, 1.5);
  headlightLeft.position.set(-0.74, 0.96, -2.25);
  headlightLeft.target.position.set(-0.74, 0.1, -20);
  const headlightRight = new THREE.SpotLight(0xfffbeb, 0, 62, Math.PI / 5, 0.45, 1.5);
  headlightRight.position.set(0.74, 0.96, -2.25);
  headlightRight.target.position.set(0.74, 0.1, -20);
  group.add(headlightLeft, headlightLeft.target, headlightRight, headlightRight.target);

  // Four rugged oversized all-terrain wheels
  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Object3D[] = [];
  const tireGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.36, 14);
  rimGeo.rotateZ(Math.PI / 2);
  const wheelCoords: Array<[number, number, boolean]> = [
    [-1.08, -1.46, true],
    [1.08, -1.46, true],
    [-1.08, 1.46, false],
    [1.08, 1.46, false],
  ];
  for (const [wx, wz, isFront] of wheelCoords) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.48, wz);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, steelMat);
    spin.add(tire, rim);
    pivot.add(spin);
    bodyGroup.add(pivot);
    wheels.push(spin);
    if (isFront) frontWheelPivots.push(pivot);
  }

  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 5.8),
    new THREE.MeshBasicMaterial({
      map: createRadialShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.64,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.03;
  group.add(shadowPlane);

  return {
    group,
    bodyGroup,
    wheels,
    frontWheelPivots,
    headlightMaterial,
    taillightMaterial,
    headlightLeft,
    headlightRight,
    headlightBeams,
    nitroFlames,
  };
}

export function buildRallyCarModel(
  bodyColorHex: string,
  accentHex: string,
  isSoftwareGl: boolean
): VehicleVisualRefs {
  const refs = buildSportsCarModel(bodyColorHex || '#ea580c', accentHex || '#facc15', isSoftwareGl);
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.25 });
  const podMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfef08a,
    emissiveIntensity: 2.1,
    roughness: 0.1,
  });

  // Roof intake scoop
  const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.56), trimMat);
  scoop.position.set(0, 1.46, -0.08);
  refs.bodyGroup.add(scoop);

  // Quad rally fog-light pod mounted on hood
  const podBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, 0.2), trimMat);
  podBar.position.set(0, 0.92, -1.94);
  refs.bodyGroup.add(podBar);
  [-0.38, -0.13, 0.13, 0.38].forEach((lx) => {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.1, 12), podMat);
    lamp.rotation.x = Math.PI / 2;
    lamp.position.set(lx, 0.95, -2.04);
    refs.bodyGroup.add(lamp);
  });

  // Mudflaps behind rear tires
  [-1.02, 1.02].forEach((mx) => {
    const flap = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.28, 0.04),
      new THREE.MeshStandardMaterial({ color: accentHex || '#ef4444', roughness: 0.8 })
    );
    flap.position.set(mx, 0.24, 1.76);
    refs.bodyGroup.add(flap);
  });

  return refs;
}

export function buildCharacterRigModel(
  bodyColorHex: string,
  accentHex: string
): VehicleVisualRefs {
  const group = new THREE.Group();
  group.name = 'PlayerHeroCharacter';
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'PlayerVehicleBody';
  group.add(bodyGroup);

  const armorMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(bodyColorHex || '#334155'),
    metalness: 0.55,
    roughness: 0.32,
    clearcoat: 0.65,
  });
  const suitMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.72, metalness: 0.2 });
  const visorMat = new THREE.MeshStandardMaterial({
    color: accentHex || '#38bdf8',
    emissive: accentHex || '#38bdf8',
    emissiveIntensity: 2.2,
    roughness: 0.12,
    metalness: 0.8,
  });

  // Torso & armored chestplate
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.88, 0.44), armorMat);
  torso.position.set(0, 1.38, 0);
  torso.castShadow = true;
  bodyGroup.add(torso);

  // Head + glowing visor
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 14), armorMat);
  helmet.position.set(0, 2.08, 0);
  helmet.castShadow = true;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.11, 0.22), visorMat);
  visor.position.set(0, 2.09, -0.2);
  bodyGroup.add(helmet, visor);

  // Jetpack & dual thruster flames
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.64, 0.28), suitMat);
  pack.position.set(0, 1.44, 0.34);
  pack.castShadow = true;
  bodyGroup.add(pack);

  const nitroFlames: THREE.Mesh[] = [];
  const flameGeo = new THREE.ConeGeometry(0.1, 0.68, 10);
  flameGeo.rotateX(Math.PI);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  [-0.16, 0.16].forEach((tx) => {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.18, 10), suitMat);
    nozzle.position.set(tx, 1.08, 0.36);
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(tx, 0.7, 0.36);
    flame.visible = false;
    bodyGroup.add(nozzle, flame);
    nitroFlames.push(flame);
  });

  // Articulated legs & arms stored in limbPivots for walk cycle animation
  const limbPivots: THREE.Object3D[] = [];
  const legGeo = new THREE.BoxGeometry(0.26, 0.86, 0.28);
  const armGeo = new THREE.BoxGeometry(0.22, 0.76, 0.24);

  [-0.2, 0.2].forEach((lx) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(lx, 0.94, 0);
    const leg = new THREE.Mesh(legGeo, suitMat);
    leg.position.y = -0.42;
    leg.castShadow = true;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.36), armorMat);
    boot.position.set(0, -0.82, -0.04);
    legPivot.add(leg, boot);
    bodyGroup.add(legPivot);
    limbPivots.push(legPivot);
  });

  [-0.5, 0.5].forEach((ax) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(ax, 1.72, 0);
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), armorMat);
    const arm = new THREE.Mesh(armGeo, armorMat);
    arm.position.y = -0.36;
    arm.castShadow = true;
    armPivot.add(shoulder, arm);
    bodyGroup.add(armPivot);
    limbPivots.push(armPivot);
  });

  // Chest tac-lamp + beams
  const headlightMaterial = visorMat;
  const taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.4,
  });
  const tailLed = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.06), taillightMaterial);
  tailLed.position.set(0, 1.62, 0.49);
  bodyGroup.add(tailLed);

  const headlightBeams: THREE.Mesh[] = [];
  const beamGeo = new THREE.ConeGeometry(2.2, 12, 16, 1, true);
  beamGeo.translate(0, -6, 0);
  beamGeo.rotateX(Math.PI / 2);
  const beam = new THREE.Mesh(
    beamGeo,
    new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  beam.position.set(0, 1.5, -0.28);
  beam.visible = false;
  bodyGroup.add(beam);
  headlightBeams.push(beam);

  const headlightLeft = new THREE.SpotLight(0xe0f2fe, 0, 48, Math.PI / 5, 0.45, 1.5);
  headlightLeft.position.set(0, 1.55, -0.25);
  headlightLeft.target.position.set(0, 0.3, -15);
  const headlightRight = new THREE.SpotLight(0xe0f2fe, 0, 20, Math.PI / 5, 0.45, 1.5);
  headlightRight.position.set(0, 1.55, -0.25);
  headlightRight.target.position.set(0, 0.3, -12);
  group.add(headlightLeft, headlightLeft.target, headlightRight, headlightRight.target);

  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 1.8),
    new THREE.MeshBasicMaterial({
      map: createRadialShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.03;
  group.add(shadowPlane);

  return {
    group,
    bodyGroup,
    wheels: [],
    frontWheelPivots: [],
    limbPivots,
    headlightMaterial,
    taillightMaterial,
    headlightLeft,
    headlightRight,
    headlightBeams,
    nitroFlames,
  };
}

export function buildPlayerRigModel(
  playerType: PlayerVehicleConfig['type'] | undefined,
  bodyColorHex: string,
  accentHex: string,
  isSoftwareGl: boolean
): VehicleVisualRefs {
  if (playerType === 'suv') {
    return buildSuvModel(bodyColorHex, accentHex, isSoftwareGl);
  }
  if (playerType === 'rally_car') {
    return buildRallyCarModel(bodyColorHex, accentHex, isSoftwareGl);
  }
  if (playerType === 'character') {
    return buildCharacterRigModel(bodyColorHex, accentHex);
  }
  return buildSportsCarModel(bodyColorHex, accentHex, isSoftwareGl);
}

export function buildAutoRickshawModel(): THREE.Group {
  const group = new THREE.Group();
  const yellowMat = new THREE.MeshPhysicalMaterial({
    color: 0xfacc15,
    roughness: 0.32,
    metalness: 0.25,
    clearcoat: 0.65,
  });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x064e3b, roughness: 0.82, metalness: 0.05 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.2 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f172a,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.74,
  });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xfef08a, emissiveIntensity: 1.6 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.3 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.66, 2.42), yellowMat);
  base.position.y = 0.55;
  base.castShadow = true;
  group.add(base);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.85, 1.95), canopyMat);
  canopy.position.set(0, 1.28, 0.15);
  canopy.castShadow = true;
  group.add(canopy);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.54, 0.08), glassMat);
  windshield.position.set(0, 1.18, -0.84);
  windshield.rotation.x = 0.22;
  group.add(windshield);

  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 0.9, 12), yellowMat);
  cowl.position.set(0, 0.72, -1.08);
  group.add(cowl);

  const headlight = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12), headMat);
  headlight.rotation.x = Math.PI / 2;
  headlight.position.set(0, 0.74, -1.52);
  group.add(headlight);

  [-0.5, 0.5].forEach((tx) => {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.06), tailMat);
    tl.position.set(tx, 0.64, 1.22);
    group.add(tl);
  });

  const wheelGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.18, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  [
    [0, 0.26, -1.1],
    [-0.66, 0.26, 0.85],
    [0.66, 0.26, 0.85],
  ].forEach(([x, y, z]) => {
    const w = new THREE.Mesh(wheelGeo, darkMat);
    w.position.set(x, y, z);
    group.add(w);
  });

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.1, 3.1),
    new THREE.MeshBasicMaterial({
      map: createRadialShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.52,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  return group;
}

export function buildTrafficSedanModel(colorHex: string): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colorHex),
    metalness: 0.6,
    roughness: 0.28,
    clearcoat: 0.85,
  });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.4 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.85 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xfef08a, emissiveIntensity: 1.4 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.2 });

  const sedanProfile = new THREE.Shape();
  sedanProfile.moveTo(-2.0, 0.25);
  sedanProfile.lineTo(-1.95, 0.65);
  sedanProfile.lineTo(-1.1, 0.84);
  sedanProfile.lineTo(-0.55, 1.28);
  sedanProfile.lineTo(0.72, 1.28);
  sedanProfile.lineTo(1.45, 0.88);
  sedanProfile.lineTo(1.98, 0.82);
  sedanProfile.lineTo(2.0, 0.25);
  sedanProfile.closePath();

  const sedanGeo = new THREE.ExtrudeGeometry(sedanProfile, {
    depth: 1.62,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.1,
    bevelThickness: 0.1,
  });
  sedanGeo.center();
  sedanGeo.rotateY(Math.PI / 2);

  const lower = new THREE.Mesh(sedanGeo, bodyMat);
  lower.position.y = 0.72;
  lower.castShadow = true;
  group.add(lower);

  const top = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.36, 1.56), glassMat);
  top.position.set(0, 1.12, 0.08);
  group.add(top);

  [-0.62, 0.62].forEach((lx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.06), headMat);
    hl.position.set(lx, 0.56, -2.02);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.06), tailMat);
    tl.position.set(lx, 0.6, 2.02);
    group.add(hl, tl);
  });

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.26, 10);
  rimGeo.rotateZ(Math.PI / 2);
  [
    [-0.9, 0.32, -1.25],
    [0.9, 0.32, -1.25],
    [-0.9, 0.32, 1.25],
    [0.9, 0.32, 1.25],
  ].forEach(([x, y, z]) => {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(x, y, z);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(x, y, z);
    group.add(w, r);
  });

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.8, 4.8),
    new THREE.MeshBasicMaterial({
      map: createRadialShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.52,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  return group;
}

export function buildProceduralSceneObject(
  spec: SceneObjectSpec,
  maxAnisotropy: number,
  nightWindowLights: THREE.MeshStandardMaterial[]
): THREE.Group {
  const group = new THREE.Group();
  group.name = spec.name;
  group.userData.specId = spec.id;

  const baseColor = spec.material?.color || '#475569';

  if (spec.category === 'skyscraper' || spec.category === 'building') {
    const height = spec.category === 'skyscraper' ? 36 : 16;
    const width = spec.category === 'skyscraper' ? 14 : 11;
    const depth = spec.category === 'skyscraper' ? 14 : 11;

    const { map, emissiveMap, roughnessMap } = createSkyscraperFacadeTexture(
      baseColor,
      spec.material?.emissive || '#fbbf24',
      maxAnisotropy
    );
    const towerMat = new THREE.MeshStandardMaterial({
      map,
      roughnessMap,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap,
      emissiveIntensity: spec.material?.emissiveIntensity ?? 0.45,
      roughness: 0.85,
      metalness: 0.72,
    });
    nightWindowLights.push(towerMat);

    const podium = new THREE.Mesh(
      new THREE.BoxGeometry(width + 2.6, 4.2, depth + 2.6),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.22 })
    );
    podium.position.y = 2.1;
    podium.castShadow = true;
    podium.receiveShadow = true;

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(width + 3.2, 0.45, 2.4),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.7 })
    );
    canopy.position.set(0, 3.8, depth / 2 + 1.4);

    const tower = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), towerMat);
    tower.position.y = 4.2 + height / 2;
    tower.castShadow = true;
    tower.receiveShadow = true;

    const upperSetback = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.78, height * 0.22, depth * 0.78),
      towerMat
    );
    upperSetback.position.y = 4.2 + height + (height * 0.11);
    upperSetback.castShadow = true;

    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.62, 2.2, depth * 0.62),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.85 })
    );
    crown.position.y = 4.2 + height * 1.22 + 1.1;

    const spire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.3, 7.5, 8),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.18 })
    );
    spire.position.y = 4.2 + height * 1.22 + 5.8;

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xf43f5e, emissiveIntensity: 2.2 })
    );
    beacon.position.y = 4.2 + height * 1.22 + 9.6;

    group.add(podium, canopy, tower, upperSetback, crown, spire, beacon);
  } else if (spec.category === 'flyover') {
    const concreteMat = new THREE.MeshStandardMaterial({
      color: baseColor || '#64748b',
      roughness: 0.88,
      metalness: 0.06,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.72,
      metalness: 0.1,
    });

    // Main viaduct deck spanning 240m horizontally over NS highway
    const deck = new THREE.Mesh(new THREE.BoxGeometry(240, 1.4, 14), concreteMat);
    deck.position.y = 7.8;
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);

    const roadTop = new THREE.Mesh(new THREE.BoxGeometry(240, 0.15, 12.2), deckMat);
    roadTop.position.y = 8.55;
    roadTop.receiveShadow = true;
    group.add(roadTop);

    // Side safety parapets
    [-6.6, 6.6].forEach((bz) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(240, 1.1, 0.6), concreteMat);
      rail.position.set(0, 8.95, bz);
      group.add(rail);
    });

    // Support piers positioned clear of the central NS road
    [-100, -64, -28, 28, 64, 100].forEach((px) => {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.5, 7.6, 12), concreteMat);
      pier.position.set(px, 3.8, 0);
      pier.castShadow = true;
      pier.receiveShadow = true;
      group.add(pier);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.1, 11.5), concreteMat);
      cap.position.set(px, 7.1, 0);
      group.add(cap);
    });
  } else if (spec.category === 'village_house') {
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.92, metalness: 0.05 });
    const wallMat = new THREE.MeshStandardMaterial({
      color: baseColor || '#e2d5c3',
      roughness: 0.9,
      metalness: 0.02,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x9a3412,
      roughness: 0.78,
      metalness: 0.06,
    });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.85 });
    const glowWinMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });
    nightWindowLights.push(glowWinMat);

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.55, 7.0), stoneMat);
    plinth.position.y = 0.275;
    plinth.receiveShadow = true;

    const walls = new THREE.Mesh(new THREE.BoxGeometry(7.2, 3.5, 6.4), wallMat);
    walls.position.y = 2.3;
    walls.castShadow = true;
    walls.receiveShadow = true;

    const roof = new THREE.Mesh(new THREE.ConeGeometry(6.1, 2.8, 4), roofMat);
    roof.position.y = 5.45;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.2, 0.22), woodMat);
    door.position.set(0, 1.65, 3.22);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.1, 0.85), stoneMat);
    chimney.position.set(-2.0, 5.4, -1.4);
    chimney.castShadow = true;

    [-2.0, 2.0].forEach((wx) => {
      const winF = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.95, 0.16), glowWinMat);
      winF.position.set(wx, 2.45, 3.22);
      const winB = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.95, 0.16), glowWinMat);
      winB.position.set(wx, 2.45, -3.22);
      group.add(winF, winB);
    });

    group.add(plinth, walls, roof, door, chimney);
  } else if (spec.category === 'tree') {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.92, metalness: 0.02 });
    const isConifer = /#1b4332|#334155|#064e3b/i.test(baseColor);
    const leafMatMain = new THREE.MeshStandardMaterial({
      color: baseColor || '#15803d',
      roughness: 0.78,
      metalness: 0.04,
      flatShading: true,
    });
    const leafMatLight = new THREE.MeshStandardMaterial({
      color: baseColor === '#334155' ? '#cbd5e1' : isConifer ? '#2d6a4f' : '#22c55e',
      roughness: 0.72,
      metalness: 0.04,
      flatShading: true,
    });

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.48, 5.4, 8), trunkMat);
    trunk.position.y = 2.7;
    trunk.castShadow = true;
    group.add(trunk);

    if (isConifer) {
      [
        [4.2, 2.7, 3.2, false],
        [5.9, 2.1, 2.8, true],
        [7.4, 1.4, 2.4, true],
      ].forEach(([ty, rad, h, light]) => {
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(rad as number, h as number, 9),
          light ? leafMatLight : leafMatMain
        );
        cone.position.y = ty as number;
        cone.castShadow = true;
        cone.receiveShadow = true;
        group.add(cone);
      });
    } else {
      const canopyOffsets: Array<[number, number, number, number, boolean]> = [
        [0, 6.4, 0, 2.5, false],
        [-1.4, 5.5, 0.9, 1.85, true],
        [1.45, 5.6, -0.7, 1.9, false],
        [0.3, 5.4, 1.5, 1.7, true],
        [-0.4, 7.6, -0.3, 1.65, true],
      ];
      for (const [cx, cy, cz, rad, light] of canopyOffsets) {
        const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 1), light ? leafMatLight : leafMatMain);
        crown.position.set(cx, cy, cz);
        crown.castShadow = true;
        crown.receiveShadow = true;
        group.add(crown);
      }
    }
  } else if (spec.category === 'streetlight') {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.26 });
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xfbbf24,
      emissiveIntensity: 1.9,
      roughness: 0.12,
    });
    nightWindowLights.push(bulbMat);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.2, 8.2, 8), poleMat);
    mast.position.y = 4.1;
    mast.castShadow = true;

    const arm = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.14, 0.14), poleMat);
    arm.position.set(1.15, 8.15, 0);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.14, 0.44), poleMat);
    hood.position.set(2.15, 8.12, 0);

    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 0.36), bulbMat);
    lamp.position.set(2.15, 7.98, 0);

    group.add(mast, arm, hood, lamp);
  } else if (spec.category === 'vehicle') {
    const carRefs = buildSportsCarModel(baseColor || '#e11d48', '#f59e0b', false);
    group.add(carRefs.bodyGroup);
  } else if (spec.category === 'traffic_car') {
    group.add(buildTrafficSedanModel(baseColor || '#3b82f6'));
  } else if (spec.category === 'auto_rickshaw') {
    group.add(buildAutoRickshawModel());
  } else if (spec.category === 'collectible') {
    const gemMat = new THREE.MeshPhysicalMaterial({
      color: baseColor || '#38bdf8',
      emissive: spec.material?.emissive || '#38bdf8',
      emissiveIntensity: 1.4,
      roughness: 0.15,
      metalness: 0.4,
      clearcoat: 1,
    });
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), gemMat);
    gem.position.y = 2.0;
    gem.castShadow = true;
    const baseRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.4, 0.12, 10, 24),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 0.9 })
    );
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.25;
    group.add(gem, baseRing);
  } else if (spec.category === 'road_prop' || spec.category === 'obstacle') {
    const barrierMat = new THREE.MeshStandardMaterial({
      color: baseColor || '#cbd5e1',
      roughness: 0.68,
      metalness: 0.32,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.32,
      roughness: 0.4,
    });
    const rail = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.38, 0.26), barrierMat);
    rail.position.y = 0.85;
    rail.castShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.14, 0.3), stripeMat);
    band.position.y = 0.85;
    [-1.4, 0, 1.4].forEach((px) => {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.05, 0.2), barrierMat);
      post.position.set(px, 0.525, 0);
      post.castShadow = true;
      group.add(post);
    });
    group.add(rail, band);
  } else if (spec.category === 'terrain_feature') {
    const rockMat = new THREE.MeshStandardMaterial({
      color: baseColor || '#475569',
      roughness: 0.94,
      metalness: 0.04,
      flatShading: true,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: baseColor === '#94a3b8' ? '#e2e8f0' : '#64748b',
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
    });
    const mainRock = new THREE.Mesh(new THREE.DodecahedronGeometry(2.5, 1), rockMat);
    mainRock.position.y = 1.5;
    mainRock.scale.set(1.25, 0.88, 1.05);
    mainRock.castShadow = true;
    mainRock.receiveShadow = true;
    const sideRock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.5, 0), rockMat);
    sideRock.position.set(1.9, 0.95, 0.95);
    sideRock.castShadow = true;
    const ridge = new THREE.Mesh(new THREE.DodecahedronGeometry(1.25, 0), capMat);
    ridge.position.set(-0.7, 2.25, -0.35);
    ridge.scale.set(1.1, 0.55, 0.9);
    group.add(mainRock, sideRock, ridge);
  } else if (spec.category === 'water') {
    const pond = new THREE.Mesh(
      new THREE.CylinderGeometry(7, 7, 0.2, 24),
      new THREE.MeshPhysicalMaterial({
        color: baseColor || '#0284c7',
        roughness: 0.12,
        metalness: 0.25,
        clearcoat: 0.9,
        transparent: true,
        opacity: 0.85,
      })
    );
    pond.position.y = 0.1;
    group.add(pond);
  } else {
    // imported_glb staging pedestal & clean sculptural preview while GLB loads
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(2.1, 2.3, 0.22, 24),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.3 })
    );
    pad.position.y = 0.11;
    pad.receiveShadow = true;
    const beacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.9, 1),
      new THREE.MeshStandardMaterial({
        color: baseColor || '#38bdf8',
        roughness: spec.material?.roughness ?? 0.35,
        metalness: spec.material?.metalness ?? 0.65,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.35,
      })
    );
    beacon.position.y = 1.4;
    beacon.castShadow = true;
    group.add(pad, beacon);
  }

  group.position.set(spec.position.x, spec.position.y, spec.position.z);
  group.rotation.set(spec.rotation.x, spec.rotation.y, spec.rotation.z);
  group.scale.set(spec.scale.x, spec.scale.y, spec.scale.z);
  return group;
}
