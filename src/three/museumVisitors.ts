import * as THREE from 'three';

export interface AnimatedVisitor {
  group: THREE.Group;
  headPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  skirtFront?: THREE.Object3D;
  skirtBack?: THREE.Object3D;
  mode: 'stroll' | 'admire';
  walkStart?: THREE.Vector3;
  walkEnd?: THREE.Vector3;
  walkSpeed?: number;
  baseYaw: number;
  phaseOffset: number;
}

const _dirVec = new THREE.Vector3();

function registerMeshList<T extends { dispose: () => void }>(
  disposables: Array<{ dispose: () => void }>,
  item: T
): T {
  disposables.push(item);
  return item;
}

function createSoftShadowTex(disposables: Array<{ dispose: () => void }>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.48)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.2)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = registerMeshList(disposables, new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFaceCanvasTexture(
  opts: {
    skinHex: string;
    rosyCheeks?: boolean;
    silverMustache?: boolean;
    lipstickHex?: string;
    hairCapHex: string;
  },
  disposables: Array<{ dispose: () => void }>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = opts.skinHex;
  ctx.fillRect(0, 0, 256, 256);

  // Top hairline region
  ctx.fillStyle = opts.hairCapHex;
  ctx.fillRect(0, 0, 256, 70);

  // Subtle cheek warmth
  if (opts.rosyCheeks) {
    for (const cx of [106, 150]) {
      const rg = ctx.createRadialGradient(cx, 152, 2, cx, 152, 16);
      rg.addColorStop(0, 'rgba(232, 108, 114, 0.45)');
      rg.addColorStop(1, 'rgba(232, 108, 114, 0)');
      ctx.fillStyle = rg;
      ctx.fillRect(cx - 18, 134, 36, 36);
    }
  }

  // Gentle smile
  ctx.strokeStyle = opts.lipstickHex || '#8f4c3f';
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(128, 166, 14, 0.18 * Math.PI, 0.82 * Math.PI);
  ctx.stroke();

  if (opts.silverMustache) {
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.ellipse(120, 160, 11, 3.5, -0.15, 0, Math.PI * 2);
    ctx.ellipse(136, 160, 11, 3.5, 0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = registerMeshList(disposables, new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createVeteranTunicTexture(
  disposables: Array<{ dispose: () => void }>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#4c5f34';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle military gabardine diagonal weave
  ctx.strokeStyle = 'rgba(25, 34, 15, 0.16)';
  ctx.lineWidth = 1;
  for (let i = -256; i < 512; i += 6) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();
  }

  const tex = registerMeshList(disposables, new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAoDaiSilkTexture(
  baseHex: string,
  motifHex: string,
  disposables: Array<{ dispose: () => void }>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, baseHex);
  grad.addColorStop(0.5, baseHex);
  grad.addColorStop(1, baseHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle vertical silk sheen lines
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  for (let x = 0; x < 512; x += 6) {
    ctx.fillRect(x, 0, 2, 512);
  }

  // Stylized lotus & golden brocade accents along the lower panel
  ctx.strokeStyle = motifHex;
  ctx.fillStyle = motifHex;
  ctx.globalAlpha = 0.65;
  const drawLotus = (cx: number, cy: number, s: number) => {
    for (let a = -2; a <= 2; a++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a * 0.28);
      ctx.beginPath();
      ctx.ellipse(0, -14 * s, 5 * s, 14 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(cx + 10 * s, cy + 28 * s, cx - 2 * s, cy + 54 * s);
    ctx.lineWidth = 2.5 * s;
    ctx.stroke();
  };

  drawLotus(256, 340, 1.35);
  drawLotus(190, 390, 0.95);
  drawLotus(322, 388, 0.95);
  ctx.globalAlpha = 1;

  const tex = registerMeshList(disposables, new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addDetailedHead(opts: {
  headPivot: THREE.Group;
  radius: number;
  skinHex: string;
  hairHex: string;
  rosyCheeks?: boolean;
  silverMustache?: boolean;
  lipstickHex?: string;
  disposables: Array<{ dispose: () => void }>;
}) {
  const { headPivot, radius, skinHex, hairHex, disposables } = opts;

  const faceTex = createFaceCanvasTexture(
    {
      skinHex,
      rosyCheeks: opts.rosyCheeks,
      silverMustache: opts.silverMustache,
      lipstickHex: opts.lipstickHex,
      hairCapHex: hairHex,
    },
    disposables
  );
  const headMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness: 0.62,
      metalness: 0.02,
    })
  );
  const headMesh = new THREE.Mesh(
    registerMeshList(disposables, new THREE.SphereGeometry(radius, 22, 18)),
    headMat
  );
  headMesh.rotation.y = Math.PI / 2;
  headMesh.scale.set(0.95, 1.06, 0.98);
  headMesh.castShadow = true;
  headPivot.add(headMesh);

  // Sculpted ears
  const skinMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.62 })
  );
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(radius * 0.21, 10, 8)),
      skinMat
    );
    ear.scale.set(0.45, 0.95, 0.65);
    ear.position.set(sx * radius * 0.92, -radius * 0.05, 0);
    headPivot.add(ear);
  }

  // Subtle nose bridge
  const nose = new THREE.Mesh(
    registerMeshList(disposables, new THREE.ConeGeometry(radius * 0.14, radius * 0.26, 8)),
    skinMat
  );
  nose.rotation.x = Math.PI * 0.42;
  nose.position.set(0, -radius * 0.06, radius * 0.97);
  headPivot.add(nose);

  // Expressive 3D eyes & eyebrows
  const scleraMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
  );
  const irisMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x1e140e, roughness: 0.2 })
  );
  const browMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({
      color: opts.silverMustache ? 0xcbd5e1 : hairHex,
      roughness: 0.75,
    })
  );
  for (const sx of [-1, 1]) {
    const eyeWhite = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(radius * 0.13, 10, 8)),
      scleraMat
    );
    eyeWhite.scale.set(1.1, 0.72, 0.55);
    eyeWhite.position.set(sx * radius * 0.34, radius * 0.1, radius * 0.87);
    headPivot.add(eyeWhite);

    const pupil = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(radius * 0.075, 10, 8)),
      irisMat
    );
    pupil.position.set(sx * radius * 0.34, radius * 0.1, radius * 0.93);
    headPivot.add(pupil);

    const brow = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(radius * 0.28, radius * 0.045, radius * 0.06)),
      browMat
    );
    brow.position.set(sx * radius * 0.34, radius * 0.26, radius * 0.89);
    brow.rotation.z = sx * -0.08;
    headPivot.add(brow);
  }
}

/**
 * 1. Cựu chiến binh Việt Nam (Vietnamese Military Veteran) ~1.72m
 */
export function buildVeteranVisitor(
  disposables: Array<{ dispose: () => void }>,
  shadowTex: THREE.CanvasTexture
): AnimatedVisitor {
  const root = new THREE.Group();

  // Contact shadow disc
  const shadow = new THREE.Mesh(
    registerMeshList(disposables, new THREE.PlaneGeometry(0.75, 0.75)),
    registerMeshList(
      disposables,
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    )
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  root.add(shadow);

  const tunicTex = createVeteranTunicTexture(disposables);
  const oliveJacketMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ map: tunicTex, roughness: 0.78, metalness: 0.04 })
  );
  const oliveTrouserMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x3b4b28, roughness: 0.82 })
  );
  const innerShirtMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf2ebd9, roughness: 0.7 })
  );
  const tieMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x2a361d, roughness: 0.65 })
  );
  const beltMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x241911, roughness: 0.45 })
  );
  const brassMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xdcb44c, metalness: 0.88, roughness: 0.2 })
  );
  const redEmblemMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.38 })
  );
  const shoeMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x171412, roughness: 0.3, metalness: 0.15 })
  );
  const skinMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xe6b591, roughness: 0.65 })
  );

  // Legs (hip at y = 0.86)
  const buildLeg = (xOff: number) => {
    const hip = new THREE.Group();
    hip.position.set(xOff, 0.86, 0);

    const thigh = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.088, 0.072, 0.44, 14)),
      oliveTrouserMat
    );
    thigh.position.y = -0.22;
    thigh.castShadow = true;
    hip.add(thigh);

    const shin = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.07, 0.056, 0.38, 14)),
      oliveTrouserMat
    );
    shin.position.y = -0.61;
    shin.castShadow = true;
    hip.add(shin);

    const shoe = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.11, 0.075, 0.23)),
      shoeMat
    );
    shoe.position.set(0, -0.822, 0.045);
    shoe.castShadow = true;
    hip.add(shoe);

    root.add(hip);
    return hip;
  };

  const leftLegPivot = buildLeg(-0.115);
  const rightLegPivot = buildLeg(0.115);

  // Tailored Military Tunic Torso (LatheGeometry from hip y=0.76 to shoulder y=1.42)
  const torsoPts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.195, 0.02),
    new THREE.Vector2(0.185, 0.16),
    new THREE.Vector2(0.168, 0.28),
    new THREE.Vector2(0.192, 0.44),
    new THREE.Vector2(0.205, 0.58),
    new THREE.Vector2(0.155, 0.65),
    new THREE.Vector2(0.065, 0.67),
  ];
  const torsoGeo = registerMeshList(disposables, new THREE.LatheGeometry(torsoPts, 20));
  const torsoMesh = new THREE.Mesh(torsoGeo, oliveJacketMat);
  torsoMesh.scale.set(1.06, 1, 0.72);
  torsoMesh.position.y = 0.77;
  torsoMesh.castShadow = true;
  root.add(torsoMesh);

  // Cream inner shirt V-neck & tie
  const shirtV = new THREE.Mesh(
    registerMeshList(disposables, new THREE.BoxGeometry(0.12, 0.2, 0.05)),
    innerShirtMat
  );
  shirtV.position.set(0, 1.33, 0.115);
  root.add(shirtV);

  const tie = new THREE.Mesh(
    registerMeshList(disposables, new THREE.BoxGeometry(0.042, 0.17, 0.025)),
    tieMat
  );
  tie.position.set(0, 1.31, 0.138);
  root.add(tie);

  // Leather belt & brass buckle
  const belt = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.182, 0.184, 0.055, 20)),
    beltMat
  );
  belt.scale.set(1.06, 1, 0.74);
  belt.position.y = 0.99;
  root.add(belt);

  const buckle = new THREE.Mesh(
    registerMeshList(disposables, new THREE.BoxGeometry(0.068, 0.056, 0.024)),
    brassMat
  );
  buckle.position.set(0, 0.99, 0.136);
  root.add(buckle);

  // Brass buttons down jacket front
  for (const by of [1.22, 1.13, 1.05, 0.91]) {
    const btn = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.012, 0.012, 0.014, 10)),
      brassMat
    );
    btn.rotation.x = Math.PI / 2;
    btn.position.set(0, by, 0.145);
    root.add(btn);
  }

  // Breast pockets & Shoulder Epaulettes (Cầu vai)
  for (const sx of [-1, 1]) {
    const pocket = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.09, 0.095, 0.024)),
      oliveJacketMat
    );
    pocket.position.set(sx * 0.1, 1.17, 0.142);
    root.add(pocket);

    const ep = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.11, 0.022, 0.068)),
      oliveJacketMat
    );
    ep.position.set(sx * 0.15, 1.425, 0);
    ep.rotation.z = sx * -0.18;
    root.add(ep);

    const epStar = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.014, 0.014, 0.01, 5)),
      brassMat
    );
    epStar.position.set(sx * 0.155, 1.44, 0);
    root.add(epStar);
  }

  // Left-chest Medal Ribbon Bar & Hanging Medals (Huân chương Cựu chiến binh)
  const ribbonColors = [0xb91c1c, 0xeab308, 0x15803d, 0x1d4ed8, 0xb91c1c, 0xf59e0b];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      const ribMat = registerMeshList(
        disposables,
        new THREE.MeshStandardMaterial({
          color: ribbonColors[row * 3 + col],
          roughness: 0.45,
        })
      );
      const rib = new THREE.Mesh(
        registerMeshList(disposables, new THREE.BoxGeometry(0.026, 0.014, 0.014)),
        ribMat
      );
      rib.position.set(0.072 + col * 0.028, 1.258 + row * 0.017, 0.146);
      root.add(rib);
    }
  }
  for (let m = 0; m < 2; m++) {
    const medalRibbon = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.022, 0.028, 0.012)),
      redEmblemMat
    );
    medalRibbon.position.set(0.082 + m * 0.036, 1.22, 0.152);
    root.add(medalRibbon);

    const medalDisc = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.015, 0.015, 0.008, 12)),
      brassMat
    );
    medalDisc.rotation.x = Math.PI / 2;
    medalDisc.position.set(0.082 + m * 0.036, 1.196, 0.154);
    root.add(medalDisc);
  }

  // Neck + Head + Military Kepi Cap
  const neck = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.058, 0.064, 0.1, 14)),
    skinMat
  );
  neck.position.y = 1.46;
  root.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.y = 1.585;
  addDetailedHead({
    headPivot,
    radius: 0.118,
    skinHex: '#e6b591',
    hairHex: '#94a3b8',
    silverMustache: true,
    disposables,
  });

  // Silver hair rim on back/sides
  const silverHairMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.85 })
  );
  const backHair = new THREE.Mesh(
    registerMeshList(
      disposables,
      new THREE.SphereGeometry(0.119, 18, 12, Math.PI * 0.65, Math.PI * 1.7, 0.25, Math.PI * 0.55)
    ),
    silverHairMat
  );
  headPivot.add(backHair);

  // Peaked Military Kepi Cap (Mũ kê-pi Cựu chiến binh)
  const capGroup = new THREE.Group();
  capGroup.position.set(0, 0.078, 0.008);
  capGroup.rotation.x = -0.06;

  const capBand = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.124, 0.122, 0.055, 22)),
    oliveJacketMat
  );
  capGroup.add(capBand);

  const capCrown = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.142, 0.124, 0.065, 22)),
    oliveJacketMat
  );
  capCrown.position.set(0, 0.055, -0.01);
  capCrown.scale.set(1, 1, 1.1);
  capGroup.add(capCrown);

  // Gold cord band
  const goldCord = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.126, 0.126, 0.012, 22)),
    brassMat
  );
  goldCord.position.set(0, -0.016, 0.004);
  capGroup.add(goldCord);

  // Dark stiff cap visor (Lưỡi trai)
  const visorShape = new THREE.Shape();
  visorShape.moveTo(-0.115, 0);
  visorShape.quadraticCurveTo(0, 0.11, 0.115, 0);
  visorShape.quadraticCurveTo(0, 0.025, -0.115, 0);
  const visorGeo = registerMeshList(
    disposables,
    new THREE.ExtrudeGeometry(visorShape, { depth: 0.01, bevelEnabled: false })
  );
  visorGeo.rotateX(Math.PI * 0.58);
  const visorMesh = new THREE.Mesh(visorGeo, shoeMat);
  visorMesh.position.set(0, -0.024, 0.105);
  capGroup.add(visorMesh);

  // Red & Gold Star Emblem on front of Kepi
  const badgeRim = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.024, 0.024, 0.012, 16)),
    brassMat
  );
  badgeRim.rotation.x = Math.PI / 2;
  badgeRim.position.set(0, 0.048, 0.13);
  capGroup.add(badgeRim);

  const badgeRed = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.018, 0.018, 0.014, 16)),
    redEmblemMat
  );
  badgeRed.rotation.x = Math.PI / 2;
  badgeRed.position.set(0, 0.048, 0.132);
  capGroup.add(badgeRed);

  const badgeStar = new THREE.Mesh(
    registerMeshList(disposables, new THREE.OctahedronGeometry(0.009, 0)),
    brassMat
  );
  badgeStar.position.set(0, 0.048, 0.14);
  capGroup.add(badgeStar);

  headPivot.add(capGroup);
  root.add(headPivot);

  // Arms
  const buildArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.235, 1.37, 0);

    const upper = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.056, 0.048, 0.27, 12)),
      oliveJacketMat
    );
    upper.position.y = -0.13;
    upper.castShadow = true;
    pivot.add(upper);

    const lower = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.046, 0.038, 0.25, 12)),
      oliveJacketMat
    );
    lower.position.y = -0.37;
    lower.castShadow = true;
    pivot.add(lower);

    const hand = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(0.038, 10, 8)),
      skinMat
    );
    hand.position.y = -0.52;
    pivot.add(hand);

    root.add(pivot);
    return pivot;
  };

  const leftArmPivot = buildArm(-1);
  const rightArmPivot = buildArm(1);

  return {
    group: root,
    headPivot,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    mode: 'admire',
    baseYaw: 0,
    phaseOffset: 0,
  };
}

/**
 * 2. Phụ nữ mặc Áo dài truyền thống Việt Nam (Traditional Áo dài Lady) ~1.63m
 */
export function buildAoDaiLadyVisitor(
  disposables: Array<{ dispose: () => void }>,
  shadowTex: THREE.CanvasTexture,
  variant: 'crimson' | 'gold' = 'crimson'
): AnimatedVisitor {
  const root = new THREE.Group();

  const shadow = new THREE.Mesh(
    registerMeshList(disposables, new THREE.PlaneGeometry(0.72, 0.72)),
    registerMeshList(
      disposables,
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    )
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  root.add(shadow);

  const silkBase = variant === 'crimson' ? '#9e1c26' : '#c68a28';
  const motifColor = variant === 'crimson' ? '#f5d27a' : '#fff5d8';
  const silkTex = createAoDaiSilkTexture(silkBase, motifColor, disposables);

  const aoDaiMat = registerMeshList(
    disposables,
    new THREE.MeshPhysicalMaterial({
      map: silkTex,
      roughness: 0.42,
      metalness: 0.04,
      sheen: 0.9,
      sheenColor: new THREE.Color(motifColor),
      sheenRoughness: 0.35,
      side: THREE.DoubleSide,
    })
  );
  const silkPantsMat = registerMeshList(
    disposables,
    new THREE.MeshPhysicalMaterial({
      color: 0xf7f1e5,
      roughness: 0.44,
      sheen: 0.85,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.4,
    })
  );
  const goldTrimMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xe6bf65, metalness: 0.8, roughness: 0.25 })
  );
  const hairMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.45, metalness: 0.08 })
  );
  const skinMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf5cbb0, roughness: 0.58 })
  );
  const shoeMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x2b1812, roughness: 0.35 })
  );

  // Flowing Wide-Leg Silk Trousers (Quần lụa ống rộng)
  const buildSilkLeg = (xOff: number) => {
    const hip = new THREE.Group();
    hip.position.set(xOff, 0.85, 0);

    const pantLeg = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.082, 0.112, 0.78, 16)),
      silkPantsMat
    );
    pantLeg.position.y = -0.39;
    pantLeg.castShadow = true;
    hip.add(pantLeg);

    const shoe = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.082, 0.055, 0.19)),
      shoeMat
    );
    shoe.position.set(0, -0.822, 0.035);
    hip.add(shoe);

    root.add(hip);
    return hip;
  };

  const leftLegPivot = buildSilkLeg(-0.095);
  const rightLegPivot = buildSilkLeg(0.095);

  // Tailored Áo Dài Bodice (LatheGeometry waist-cinched feminine silhouette)
  const bodicePts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.165, 0.02),
    new THREE.Vector2(0.132, 0.14), // slim waist
    new THREE.Vector2(0.158, 0.28),
    new THREE.Vector2(0.172, 0.4), // bust/chest
    new THREE.Vector2(0.135, 0.5),
    new THREE.Vector2(0.058, 0.54),
  ];
  const bodiceGeo = registerMeshList(disposables, new THREE.LatheGeometry(bodicePts, 22));
  const bodiceMesh = new THREE.Mesh(bodiceGeo, aoDaiMat);
  bodiceMesh.scale.set(1.04, 1, 0.72);
  bodiceMesh.position.y = 0.84;
  bodiceMesh.castShadow = true;
  root.add(bodiceMesh);

  // High Mandarin Collar (Cổ áo dài truyền thống) + gold trim ring
  const collar = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.058, 0.062, 0.055, 18, 1, true)),
    aoDaiMat
  );
  collar.position.y = 1.385;
  root.add(collar);

  const collarPiping = new THREE.Mesh(
    registerMeshList(disposables, new THREE.TorusGeometry(0.058, 0.005, 8, 22)),
    goldTrimMat
  );
  collarPiping.rotation.x = Math.PI / 2;
  collarPiping.position.y = 1.412;
  root.add(collarPiping);

  // Diagonal pearl buttons along bodice closure
  for (let i = 0; i < 4; i++) {
    const pearl = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(0.008, 8, 8)),
      goldTrimMat
    );
    pearl.position.set(0.045 + i * 0.022, 1.32 - i * 0.06, 0.118);
    root.add(pearl);
  }

  // Front & Back Split Flowing Áo Dài Panels (Tà trước & Tà sau, clearly split at sides!)
  const makePanel = (isFront: boolean) => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.87, 0);
    const thetaStart = isFront ? -Math.PI * 0.34 : Math.PI - Math.PI * 0.34;
    const panelGeo = registerMeshList(
      disposables,
      new THREE.CylinderGeometry(0.168, 0.235, 0.68, 18, 1, true, thetaStart, Math.PI * 0.68)
    );
    const panelMesh = new THREE.Mesh(panelGeo, aoDaiMat);
    panelMesh.scale.set(1.02, 1, 0.78);
    panelMesh.position.y = -0.34;
    panelMesh.castShadow = true;
    pivot.add(panelMesh);
    root.add(pivot);
    return pivot;
  };
  const skirtFront = makePanel(true);
  const skirtBack = makePanel(false);

  // Neck + Head + Sleek Low Chignon Bun (Tóc búi cổ điển)
  const neck = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.046, 0.052, 0.09, 14)),
    skinMat
  );
  neck.position.y = 1.405;
  root.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.y = 1.52;
  addDetailedHead({
    headPivot,
    radius: 0.106,
    skinHex: '#f5cbb0',
    hairHex: '#161210',
    rosyCheeks: true,
    lipstickHex: '#b91c1c',
    disposables,
  });

  // Glossy hair dome + low chignon bun + gold hairpin
  const hairBack = new THREE.Mesh(
    registerMeshList(
      disposables,
      new THREE.SphereGeometry(0.11, 18, 14, Math.PI * 0.55, Math.PI * 1.9, 0.1, Math.PI * 0.68)
    ),
    hairMat
  );
  hairBack.position.set(0, 0.015, -0.008);
  headPivot.add(hairBack);

  const chignonBun = new THREE.Mesh(
    registerMeshList(disposables, new THREE.SphereGeometry(0.052, 14, 12)),
    hairMat
  );
  chignonBun.scale.set(1, 0.85, 0.9);
  chignonBun.position.set(0, -0.03, -0.115);
  headPivot.add(chignonBun);

  const hairPin = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.004, 0.004, 0.14, 8)),
    goldTrimMat
  );
  hairPin.rotation.z = Math.PI * 0.35;
  hairPin.position.set(0, -0.02, -0.125);
  headPivot.add(hairPin);

  root.add(headPivot);

  // Long fitted Áo dài sleeves + hands
  const buildAoDaiArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.19, 1.32, 0);

    const upper = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.045, 0.038, 0.25, 12)),
      aoDaiMat
    );
    upper.position.y = -0.12;
    upper.castShadow = true;
    pivot.add(upper);

    const lower = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.038, 0.032, 0.24, 12)),
      aoDaiMat
    );
    lower.position.y = -0.35;
    lower.castShadow = true;
    pivot.add(lower);

    const hand = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(0.032, 10, 8)),
      skinMat
    );
    hand.position.y = -0.49;
    pivot.add(hand);

    root.add(pivot);
    return pivot;
  };

  const leftArmPivot = buildAoDaiArm(-1);
  const rightArmPivot = buildAoDaiArm(1);

  return {
    group: root,
    headPivot,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    skirtFront,
    skirtBack,
    mode: 'admire',
    baseYaw: 0,
    phaseOffset: 0,
  };
}

/**
 * 3A. Bé trai học sinh (Vietnamese Schoolboy with Khăn quàng đỏ) ~1.22m
 */
export function buildChildBoyVisitor(
  disposables: Array<{ dispose: () => void }>,
  shadowTex: THREE.CanvasTexture
): AnimatedVisitor {
  const root = new THREE.Group();

  const shadow = new THREE.Mesh(
    registerMeshList(disposables, new THREE.PlaneGeometry(0.55, 0.55)),
    registerMeshList(
      disposables,
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    )
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  root.add(shadow);

  const shirtMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 })
  );
  const shortsMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 })
  );
  const redScarfMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.52 })
  );
  const skinMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf6cdb2, roughness: 0.6 })
  );
  const sneakerMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.55 })
  );
  const soleMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.6 })
  );
  const hairMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x181310, roughness: 0.7 })
  );
  const backpackMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.72 })
  );

  // Legs
  const buildChildLeg = (xOff: number) => {
    const hip = new THREE.Group();
    hip.position.set(xOff, 0.58, 0);

    const shortLeg = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.068, 0.062, 0.24, 12)),
      shortsMat
    );
    shortLeg.position.y = -0.12;
    hip.add(shortLeg);

    const calf = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.044, 0.036, 0.28, 12)),
      skinMat
    );
    calf.position.y = -0.37;
    hip.add(calf);

    const sneaker = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.085, 0.05, 0.16)),
      sneakerMat
    );
    sneaker.position.set(0, -0.535, 0.03);
    hip.add(sneaker);

    const sole = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.088, 0.02, 0.164)),
      soleMat
    );
    sole.position.set(0, -0.568, 0.03);
    hip.add(sole);

    root.add(hip);
    return hip;
  };
  const leftLegPivot = buildChildLeg(-0.08);
  const rightLegPivot = buildChildLeg(0.08);

  // Shirt torso
  const torso = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.135, 0.125, 0.39, 16)),
    shirtMat
  );
  torso.scale.set(1.06, 1, 0.74);
  torso.position.y = 0.76;
  torso.castShadow = true;
  root.add(torso);

  // Small backpack
  const pack = new THREE.Mesh(
    registerMeshList(disposables, new THREE.BoxGeometry(0.22, 0.26, 0.1)),
    backpackMat
  );
  pack.position.set(0, 0.77, -0.125);
  pack.castShadow = true;
  root.add(pack);

  // Khăn quàng đỏ (Red Pioneer Scarf) around collar + knot + hanging tails
  const scarfRing = new THREE.Mesh(
    registerMeshList(disposables, new THREE.TorusGeometry(0.072, 0.018, 8, 20)),
    redScarfMat
  );
  scarfRing.rotation.x = Math.PI * 0.44;
  scarfRing.position.set(0, 0.945, 0.012);
  root.add(scarfRing);

  const scarfKnot = new THREE.Mesh(
    registerMeshList(disposables, new THREE.SphereGeometry(0.024, 10, 8)),
    redScarfMat
  );
  scarfKnot.position.set(0, 0.915, 0.095);
  root.add(scarfKnot);

  for (const sx of [-1, 1]) {
    const tail = new THREE.Mesh(
      registerMeshList(disposables, new THREE.ConeGeometry(0.025, 0.17, 6)),
      redScarfMat
    );
    tail.rotation.z = Math.PI + sx * 0.16;
    tail.rotation.x = -0.12;
    tail.position.set(sx * 0.024, 0.835, 0.108);
    root.add(tail);
  }

  // Head
  const neck = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.04, 0.045, 0.07, 12)),
    skinMat
  );
  neck.position.y = 0.985;
  root.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.y = 1.1;
  addDetailedHead({
    headPivot,
    radius: 0.104,
    skinHex: '#f6cdb2',
    hairHex: '#181310',
    rosyCheeks: true,
    disposables,
  });

  const hairCap = new THREE.Mesh(
    registerMeshList(
      disposables,
      new THREE.SphereGeometry(0.107, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)
    ),
    hairMat
  );
  hairCap.position.y = 0.01;
  headPivot.add(hairCap);
  root.add(headPivot);

  // Short-sleeve arms
  const buildBoyArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.165, 0.92, 0);

    const sleeve = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.044, 0.04, 0.13, 10)),
      shirtMat
    );
    sleeve.position.y = -0.06;
    pivot.add(sleeve);

    const forearm = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.032, 0.026, 0.22, 10)),
      skinMat
    );
    forearm.position.y = -0.22;
    pivot.add(forearm);

    const hand = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(0.028, 10, 8)),
      skinMat
    );
    hand.position.y = -0.34;
    pivot.add(hand);

    root.add(pivot);
    return pivot;
  };
  const leftArmPivot = buildBoyArm(-1);
  const rightArmPivot = buildBoyArm(1);

  return {
    group: root,
    headPivot,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    mode: 'admire',
    baseYaw: 0,
    phaseOffset: 0,
  };
}

/**
 * 3B. Bé gái mặc Áo dài cách tân vàng mai (Little Girl in Festive Áo dài) ~1.14m
 */
export function buildChildGirlVisitor(
  disposables: Array<{ dispose: () => void }>,
  shadowTex: THREE.CanvasTexture
): AnimatedVisitor {
  const root = new THREE.Group();

  const shadow = new THREE.Mesh(
    registerMeshList(disposables, new THREE.PlaneGeometry(0.52, 0.52)),
    registerMeshList(
      disposables,
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    )
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  root.add(shadow);

  const dressMat = registerMeshList(
    disposables,
    new THREE.MeshPhysicalMaterial({
      color: 0xeab308,
      roughness: 0.48,
      sheen: 0.75,
      sheenColor: new THREE.Color(0xfef08a),
      sheenRoughness: 0.35,
      side: THREE.DoubleSide,
    })
  );
  const leggingMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xfaf5eb, roughness: 0.6 })
  );
  const ribbonMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 })
  );
  const hairMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.5 })
  );
  const skinMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0xf7d2ba, roughness: 0.58 })
  );
  const shoeMat = registerMeshList(
    disposables,
    new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.35 })
  );

  const buildGirlLeg = (xOff: number) => {
    const hip = new THREE.Group();
    hip.position.set(xOff, 0.54, 0);

    const leg = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.048, 0.04, 0.48, 12)),
      leggingMat
    );
    leg.position.y = -0.24;
    hip.add(leg);

    const shoe = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.075, 0.045, 0.14)),
      shoeMat
    );
    shoe.position.set(0, -0.515, 0.025);
    hip.add(shoe);

    root.add(hip);
    return hip;
  };
  const leftLegPivot = buildGirlLeg(-0.07);
  const rightLegPivot = buildGirlLeg(0.07);

  // Áo dài cách tân flared bodice & skirt
  const bodice = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.115, 0.125, 0.34, 16)),
    dressMat
  );
  bodice.scale.set(1.04, 1, 0.74);
  bodice.position.y = 0.71;
  bodice.castShadow = true;
  root.add(bodice);

  const skirt = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.125, 0.19, 0.28, 18, 1, true)),
    dressMat
  );
  skirt.position.y = 0.42;
  skirt.castShadow = true;
  root.add(skirt);

  const collar = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.048, 0.052, 0.036, 14)),
    dressMat
  );
  collar.position.y = 0.895;
  root.add(collar);

  // Head + Twin Pigtails (Tóc buộc 2 bên + nơ đỏ)
  const neck = new THREE.Mesh(
    registerMeshList(disposables, new THREE.CylinderGeometry(0.036, 0.042, 0.06, 12)),
    skinMat
  );
  neck.position.y = 0.935;
  root.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.y = 1.04;
  addDetailedHead({
    headPivot,
    radius: 0.098,
    skinHex: '#f7d2ba',
    hairHex: '#161210',
    rosyCheeks: true,
    lipstickHex: '#e11d48',
    disposables,
  });

  const hairBack = new THREE.Mesh(
    registerMeshList(
      disposables,
      new THREE.SphereGeometry(0.101, 16, 12, Math.PI * 0.52, Math.PI * 1.96, 0, Math.PI * 0.65)
    ),
    hairMat
  );
  headPivot.add(hairBack);

  for (const sx of [-1, 1]) {
    const pigtail = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.022, 0.032, 0.14, 10)),
      hairMat
    );
    pigtail.position.set(sx * 0.115, 0.01, -0.02);
    pigtail.rotation.z = sx * 0.35;
    headPivot.add(pigtail);

    const bow = new THREE.Mesh(
      registerMeshList(disposables, new THREE.BoxGeometry(0.045, 0.024, 0.024)),
      ribbonMat
    );
    bow.position.set(sx * 0.105, 0.075, -0.01);
    bow.rotation.z = sx * 0.3;
    headPivot.add(bow);
  }
  root.add(headPivot);

  const buildGirlArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.145, 0.85, 0);

    const sleeve = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.038, 0.032, 0.19, 10)),
      dressMat
    );
    sleeve.position.y = -0.09;
    pivot.add(sleeve);

    const forearm = new THREE.Mesh(
      registerMeshList(disposables, new THREE.CylinderGeometry(0.026, 0.022, 0.13, 10)),
      skinMat
    );
    forearm.position.y = -0.24;
    pivot.add(forearm);

    const hand = new THREE.Mesh(
      registerMeshList(disposables, new THREE.SphereGeometry(0.024, 10, 8)),
      skinMat
    );
    hand.position.y = -0.31;
    pivot.add(hand);

    root.add(pivot);
    return pivot;
  };
  const leftArmPivot = buildGirlArm(-1);
  const rightArmPivot = buildGirlArm(1);

  return {
    group: root,
    headPivot,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    mode: 'admire',
    baseYaw: 0,
    phaseOffset: 0,
  };
}

/**
 * Populate realistic Vietnamese visitors inside the 3D Lobby or Exhibition Wing
 */
export function populateMuseumVisitors(opts: {
  scene: THREE.Scene;
  room: 'lobby' | 'paintings' | 'exhibits';
  endZ?: number;
  disposables: Array<{ dispose: () => void }>;
}): AnimatedVisitor[] {
  const { scene, room, endZ = -18, disposables } = opts;
  const shadowTex = createSoftShadowTex(disposables);
  const visitors: AnimatedVisitor[] = [];

  if (room === 'lobby') {
    // 1. Cựu chiến binh standing respectfully on the left side admiring the Gold Plaque & Left Wing
    const veteran = buildVeteranVisitor(disposables, shadowTex);
    veteran.group.position.set(-3.9, 0, 2.4);
    veteran.baseYaw = 0.68;
    veteran.group.rotation.y = veteran.baseYaw;
    veteran.phaseOffset = 0.3;
    scene.add(veteran.group);
    visitors.push(veteran);

    // 2. Phụ nữ mặc Áo dài đỏ & Bé gái áo dài vàng touring on the right side
    const aoDaiLady = buildAoDaiLadyVisitor(disposables, shadowTex, 'crimson');
    aoDaiLady.group.position.set(3.15, 0, 2.35);
    aoDaiLady.baseYaw = -0.82;
    aoDaiLady.group.rotation.y = aoDaiLady.baseYaw;
    aoDaiLady.phaseOffset = 1.4;
    scene.add(aoDaiLady.group);
    visitors.push(aoDaiLady);

    const girl = buildChildGirlVisitor(disposables, shadowTex);
    girl.group.position.set(2.6, 0, 2.9);
    girl.baseYaw = -0.7;
    girl.group.rotation.y = girl.baseYaw;
    girl.phaseOffset = 2.1;
    scene.add(girl.group);
    visitors.push(girl);

    // 3. Bé trai khăn quàng đỏ strolling gently in the front-left rotunda marble area
    const boy = buildChildBoyVisitor(disposables, shadowTex);
    boy.mode = 'stroll';
    boy.walkStart = new THREE.Vector3(-2.6, 0, 4.9);
    boy.walkEnd = new THREE.Vector3(2.4, 0, 5.1);
    boy.walkSpeed = 0.42;
    boy.group.position.copy(boy.walkStart);
    boy.phaseOffset = 0.8;
    scene.add(boy.group);
    visitors.push(boy);
  } else {
    // Inside Painting Wing or Vintage TV Equipment Wing:
    const safeMidZ = Math.max(endZ + 3.2, -5.8);

    // 1. Cựu chiến binh admiring exhibits on the left side near the velvet stanchions
    const veteran = buildVeteranVisitor(disposables, shadowTex);
    veteran.group.position.set(-1.35, 0, -2.1);
    veteran.baseYaw = -Math.PI * 0.42;
    veteran.group.rotation.y = veteran.baseYaw;
    veteran.phaseOffset = 0.5;
    scene.add(veteran.group);
    visitors.push(veteran);

    // 2. Phụ nữ mặc Áo dài vàng/đỏ strolling calmly down the side of the red carpet
    const aoDaiLady = buildAoDaiLadyVisitor(
      disposables,
      shadowTex,
      room === 'paintings' ? 'crimson' : 'gold'
    );
    aoDaiLady.mode = 'stroll';
    aoDaiLady.walkStart = new THREE.Vector3(1.18, 0, -1.2);
    aoDaiLady.walkEnd = new THREE.Vector3(1.18, 0, safeMidZ);
    aoDaiLady.walkSpeed = 0.36;
    aoDaiLady.group.position.copy(aoDaiLady.walkStart);
    aoDaiLady.phaseOffset = 1.9;
    scene.add(aoDaiLady.group);
    visitors.push(aoDaiLady);

    // 3. Bé trai khăn quàng đỏ & Bé gái admiring on the right/left further down
    const boy = buildChildBoyVisitor(disposables, shadowTex);
    boy.group.position.set(1.38, 0, Math.max(endZ + 3.8, -6.2));
    boy.baseYaw = Math.PI * 0.45;
    boy.group.rotation.y = boy.baseYaw;
    boy.phaseOffset = 2.7;
    scene.add(boy.group);
    visitors.push(boy);

    if (endZ < -10) {
      const girl = buildChildGirlVisitor(disposables, shadowTex);
      girl.group.position.set(-1.28, 0, Math.max(endZ + 2.8, -9.8));
      girl.baseYaw = -Math.PI * 0.38;
      girl.group.rotation.y = girl.baseYaw;
      girl.phaseOffset = 3.4;
      scene.add(girl.group);
      visitors.push(girl);
    }
  }

  return visitors;
}

/**
 * Smoothly animate walking & admiring gestures (zero per-frame allocations)
 */
export function updateMuseumVisitors(visitors: AnimatedVisitor[], elapsedSec: number) {
  for (const v of visitors) {
    const t = elapsedSec + v.phaseOffset;

    if (v.mode === 'stroll' && v.walkStart && v.walkEnd) {
      const dist = v.walkStart.distanceTo(v.walkEnd) || 1;
      const speed = v.walkSpeed ?? 0.4;
      const cycle = (t * speed) / dist;
      const pingPong = cycle % 2;
      const forward = pingPong <= 1;
      const alpha = forward ? pingPong : 2 - pingPong;

      // Smooth ease near endpoints so turn-around feels natural
      const eased = alpha * alpha * (3 - 2 * alpha);
      v.group.position.lerpVectors(v.walkStart, v.walkEnd, eased);

      if (forward) {
        _dirVec.subVectors(v.walkEnd, v.walkStart);
      } else {
        _dirVec.subVectors(v.walkStart, v.walkEnd);
      }
      const targetYaw = Math.atan2(_dirVec.x, _dirVec.z);
      v.group.rotation.y = targetYaw;

      const stride = Math.sin(t * 4.4) * 0.34;
      v.leftLegPivot.rotation.x = stride;
      v.rightLegPivot.rotation.x = -stride;
      v.leftArmPivot.rotation.x = -stride * 0.65;
      v.rightArmPivot.rotation.x = stride * 0.65;
      v.headPivot.rotation.y = Math.sin(t * 1.1) * 0.22;
      v.headPivot.rotation.x = Math.sin(t * 0.8) * 0.05;

      if (v.skirtFront && v.skirtBack) {
        v.skirtFront.rotation.x = -0.06 + Math.abs(stride) * 0.14;
        v.skirtBack.rotation.x = 0.06 - Math.abs(stride) * 0.12;
      }
    } else {
      // Gentle admiring posture (looking at plaques/artworks, slight hand/head gestures)
      v.leftLegPivot.rotation.x = 0;
      v.rightLegPivot.rotation.x = 0;
      v.headPivot.rotation.y = Math.sin(t * 0.75) * 0.26;
      v.headPivot.rotation.x = -0.06 + Math.sin(t * 0.55) * 0.06;
      v.leftArmPivot.rotation.x = Math.sin(t * 0.9) * 0.06;
      v.rightArmPivot.rotation.x = -0.22 + Math.sin(t * 1.15) * 0.12;
      v.group.position.y = Math.sin(t * 1.8) * 0.004;

      if (v.skirtFront && v.skirtBack) {
        v.skirtFront.rotation.x = Math.sin(t * 1.1) * 0.025;
        v.skirtBack.rotation.x = -Math.sin(t * 1.1) * 0.025;
      }
    }
  }
}
