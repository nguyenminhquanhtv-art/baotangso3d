import * as THREE from 'three';
import { ProceduralModelKey } from '../types/museum';

function createWalnutTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#4e2b17';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 160; i++) {
    const y = (i / 160) * 512;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(28, 12, 5, 0.32)' : 'rgba(116, 68, 36, 0.22)';
    ctx.lineWidth = 1 + (i % 4);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(170, y + Math.sin(i) * 8, 340, y - Math.cos(i) * 8, 512, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createVuMeterTexture(label = 'VU'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f5dfb2';
  ctx.fillRect(0, 0, 256, 160);

  ctx.strokeStyle = '#3c2b17';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(128, 138, 92, Math.PI * 1.18, Math.PI * 1.82);
  ctx.stroke();

  ctx.strokeStyle = '#991b1b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(128, 138, 92, Math.PI * 1.65, Math.PI * 1.82);
  ctx.stroke();

  ctx.fillStyle = '#23180c';
  ctx.font = 'bold 26px serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, 128, 108);

  // Needle
  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(128, 138);
  ctx.lineTo(164, 58);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBrassPlaqueTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#b48a3e';
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = '#5c4114';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 492, 140);
  ctx.fillStyle = '#1b1409';
  ctx.font = 'bold 34px "Cormorant Garamond", "Times New Roman", "Noto Serif", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((text || '').normalize('NFC'), 256, 80);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function groundGroup(group: THREE.Group, targetSize = 1.65) {
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = targetSize / maxDim;
  group.scale.setScalar(scale);

  group.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(group);
  const center = scaledBox.getCenter(new THREE.Vector3());
  group.position.x -= center.x;
  group.position.z -= center.z;
  group.position.y -= scaledBox.min.y;
}

export function buildProceduralExhibit(
  key: ProceduralModelKey,
  isSoftwareGl: boolean
): { group: THREE.Group; update?: (dt: number) => void } {
  if (key === 'microphone') {
    return buildProceduralMicrophone(isSoftwareGl);
  }
  if (key === 'recorder') {
    return buildProceduralRecorder();
  }
  return buildProceduralCamera(isSoftwareGl);
}

function buildProceduralCamera(isSoftwareGl: boolean): { group: THREE.Group } {
  const group = new THREE.Group();

  const brushedSteel = new THREE.MeshPhysicalMaterial({
    color: 0x3b4046,
    metalness: 0.85,
    roughness: 0.28,
    clearcoat: 0.35,
  });
  const darkCastIron = new THREE.MeshStandardMaterial({
    color: 0x1b1d20,
    metalness: 0.55,
    roughness: 0.65,
  });
  const antiqueBrass = new THREE.MeshPhysicalMaterial({
    color: 0xc99c4a,
    metalness: 0.94,
    roughness: 0.2,
    clearcoat: 0.6,
  });
  const lensGlass = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    metalness: 0.05,
    roughness: 0.05,
    ior: 1.6,
    clearcoat: 1.0,
    transmission: isSoftwareGl ? 0 : 0.88,
    transparent: true,
    opacity: isSoftwareGl ? 0.42 : 1,
  });

  // 1. Tripod pan-head base & yoke
  const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.54, 0.14, 32), darkCastIron);
  basePlate.position.y = 0.07;
  group.add(basePlate);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 0.44, 24), brushedSteel);
  neck.position.y = 0.36;
  group.add(neck);

  // 2. Main camera chassis
  const bodyGeo = new THREE.BoxGeometry(1.45, 0.96, 0.94);
  const body = new THREE.Mesh(bodyGeo, brushedSteel);
  body.position.set(0, 1.04, 0);
  group.add(body);

  // 3. Top viewfinder hood housing
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.36, 0.72), darkCastIron);
  hood.position.set(-0.08, 1.68, 0);
  group.add(hood);

  // 4. Rear rubber eyepiece
  const eyepiece = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.19, 0.3, 24),
    darkCastIron
  );
  eyepiece.rotation.z = Math.PI / 2;
  eyepiece.position.set(-0.74, 1.68, 0);
  group.add(eyepiece);

  // 5. Front rotating turret disc (brass rim + iron face)
  const turretPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 36), antiqueBrass);
  turretPlate.rotation.z = Math.PI / 2;
  turretPlate.position.set(0.75, 1.04, 0);
  group.add(turretPlate);

  // 6. Three turret lenses
  const lensSpecs = [
    { y: 1.24, z: 0.16, r: 0.14, len: 0.44 },
    { y: 0.88, z: 0.19, r: 0.11, len: 0.34 },
    { y: 1.04, z: -0.22, r: 0.12, len: 0.38 },
  ];
  for (const spec of lensSpecs) {
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(spec.r, spec.r * 0.92, spec.len, 28),
      darkCastIron
    );
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(0.78 + spec.len / 2, spec.y, spec.z);
    group.add(barrel);

    const brassRing = new THREE.Mesh(
      new THREE.TorusGeometry(spec.r * 0.98, 0.018, 12, 28),
      antiqueBrass
    );
    brassRing.rotation.y = Math.PI / 2;
    brassRing.position.set(0.78 + spec.len * 0.72, spec.y, spec.z);
    group.add(brassRing);

    const glass = new THREE.Mesh(
      new THREE.SphereGeometry(spec.r * 0.85, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.45),
      lensGlass
    );
    glass.rotation.z = -Math.PI / 2;
    glass.position.set(0.78 + spec.len - 0.02, spec.y, spec.z);
    group.add(glass);
  }

  // 7. Side brass HTV nameplate & focus cranks
  const plaque = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.16, 0.02),
    new THREE.MeshStandardMaterial({
      map: createBrassPlaqueTexture('HTV CAM Mk-V'),
      metalness: 0.75,
      roughness: 0.3,
    })
  );
  plaque.position.set(0.05, 1.12, 0.48);
  group.add(plaque);

  const focusWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 24), antiqueBrass);
  focusWheel.rotation.x = Math.PI / 2;
  focusWheel.position.set(-0.32, 0.88, 0.51);
  group.add(focusWheel);

  // 8. Tally light on top
  const tally = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.07, 0.1, 16),
    new THREE.MeshPhysicalMaterial({
      color: 0xb91c1c,
      emissive: 0x991b1b,
      emissiveIntensity: 0.9,
      roughness: 0.2,
      clearcoat: 1.0,
    })
  );
  tally.position.set(0.25, 1.9, 0);
  group.add(tally);

  // 9. Pan handle
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.35, 0.5, 0),
    new THREE.Vector3(-0.95, 0.42, 0.15),
    new THREE.Vector3(-1.32, 0.35, 0.2),
  ]);
  const handle = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.032, 12, false), brushedSteel);
  group.add(handle);

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  groundGroup(group, 1.8);
  return { group };
}

function buildProceduralMicrophone(isSoftwareGl: boolean): { group: THREE.Group } {
  const group = new THREE.Group();

  const chrome = new THREE.MeshPhysicalMaterial({
    color: 0xe6e8ec,
    metalness: 0.96,
    roughness: 0.12,
    clearcoat: 0.8,
  });
  const castBase = new THREE.MeshStandardMaterial({
    color: 0x1f2124,
    metalness: 0.45,
    roughness: 0.72,
  });
  const brass = new THREE.MeshPhysicalMaterial({
    color: 0xc99c4a,
    metalness: 0.92,
    roughness: 0.18,
    clearcoat: 0.65,
  });
  const innerScreen = new THREE.MeshStandardMaterial({
    color: 0x3b352d,
    metalness: 0.7,
    roughness: 0.45,
  });

  // 1. Heavy cast-iron stepped circular stand base
  const baseProfile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.55, 0),
    new THREE.Vector2(0.52, 0.12),
    new THREE.Vector2(0.28, 0.22),
    new THREE.Vector2(0.18, 0.36),
    new THREE.Vector2(0.12, 0.52),
    new THREE.Vector2(0, 0.52),
  ];
  const standBase = new THREE.Mesh(new THREE.LatheGeometry(baseProfile, 40), castBase);
  group.add(standBase);

  // 2. Brass locking collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.12, 24), brass);
  collar.position.y = 0.58;
  group.add(collar);

  // 3. U-shaped yoke cradle
  const yokeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.36, 1.32, 0),
    new THREE.Vector3(-0.34, 0.82, 0),
    new THREE.Vector3(0, 0.66, 0),
    new THREE.Vector3(0.34, 0.82, 0),
    new THREE.Vector3(0.36, 1.32, 0),
  ]);
  const yoke = new THREE.Mesh(new THREE.TubeGeometry(yokeCurve, 32, 0.035, 14, false), chrome);
  group.add(yoke);

  // 4. Lower chrome capsule shell
  const lowerShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 32, 20, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
    chrome
  );
  lowerShell.scale.set(1, 1.25, 0.72);
  lowerShell.position.y = 1.28;
  group.add(lowerShell);

  // 5. Brass nameplate belt
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.16, 36), brass);
  belt.scale.set(1, 1, 0.73);
  belt.position.y = 1.32;
  group.add(belt);

  // 6. Upper ribbon grille dome
  const upperMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.27, 0.38, 16, 32),
    isSoftwareGl ? innerScreen : chrome
  );
  upperMesh.scale.set(1, 1, 0.7);
  upperMesh.position.y = 1.62;
  group.add(upperMesh);

  // 7. Side brass thumbscrews
  for (const side of [-1, 1]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.08, 20), brass);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(side * 0.4, 1.32, 0);
    group.add(knob);
  }

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  groundGroup(group, 1.65);
  return { group };
}

function buildProceduralRecorder(): { group: THREE.Group; update: (dt: number) => void } {
  const group = new THREE.Group();

  const walnut = new THREE.MeshPhysicalMaterial({
    map: createWalnutTexture(),
    roughness: 0.38,
    metalness: 0.05,
    clearcoat: 0.55,
  });
  const brushedAluminum = new THREE.MeshPhysicalMaterial({
    color: 0xd6d3cd,
    metalness: 0.88,
    roughness: 0.26,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x202226,
    metalness: 0.65,
    roughness: 0.45,
  });
  const brass = new THREE.MeshPhysicalMaterial({
    color: 0xc99c4a,
    metalness: 0.9,
    roughness: 0.22,
  });

  // 1. Walnut console cabinet
  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.36, 0.72), walnut);
  cabinet.position.y = 0.68;
  group.add(cabinet);

  // 2. Brushed aluminum faceplate
  const faceplate = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.22, 0.04), brushedAluminum);
  faceplate.position.set(0, 0.68, 0.365);
  group.add(faceplate);

  // 3. Dual animated magnetic tape reels
  const reels: THREE.Group[] = [];
  for (const xPos of [-0.37, 0.37]) {
    const reelGroup = new THREE.Group();
    reelGroup.position.set(xPos, 0.95, 0.42);

    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.025, 36), brushedAluminum);
    flange.rotation.x = Math.PI / 2;
    reelGroup.add(flange);

    const tapeSpool = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.032, 32),
      new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.5, metalness: 0.2 })
    );
    tapeSpool.rotation.x = Math.PI / 2;
    reelGroup.add(tapeSpool);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 20), brass);
    hub.rotation.x = Math.PI / 2;
    reelGroup.add(hub);

    // Spokes on reel for visible 360 rotation
    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.032), darkMetal);
      spoke.rotation.z = (s * Math.PI) / 3;
      reelGroup.add(spoke);
    }

    group.add(reelGroup);
    reels.push(reelGroup);
  }

  // 4. Headblock cover
  const headblock = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.08), darkMetal);
  headblock.position.set(0, 0.56, 0.4);
  group.add(headblock);

  // 5. Dual glowing VU meters
  const vuMat = new THREE.MeshStandardMaterial({
    map: createVuMeterTexture('VU'),
    emissive: 0x6b4b19,
    emissiveIntensity: 0.35,
    roughness: 0.25,
  });
  for (const xPos of [-0.22, 0.22]) {
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.03), darkMetal);
    bezel.position.set(xPos, 0.28, 0.39);
    group.add(bezel);

    const meter = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), vuMat);
    meter.position.set(xPos, 0.28, 0.408);
    group.add(meter);
  }

  // 6. Rotary gain knobs
  for (const xPos of [-0.52, -0.4, 0.4, 0.52]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.06, 20), darkMetal);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(xPos, 0.24, 0.4);
    group.add(knob);
  }

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  groundGroup(group, 1.7);

  return {
    group,
    update: (dt: number) => {
      for (const r of reels) {
        r.rotation.z -= dt * 0.7;
      }
    },
  };
}
