/* AgyPet 3D Chibi Owl-Drone Renderer — Classic Big-Head / Tiny-Body Silhouette
 * with Minion-Inspired Twist (Metallic Goggles, Mini Denim Overalls, Crown Hair Sprouts,
 * Real-Time WebAudio Lip-Sync Mouth & Living Acting)
 * Modes via setDesign('hybrid' | 'minion' | 'owl'):
 *  - 'hybrid' (default): Beloved Classic Theme-Synced Owl-Drone + Minion Goggles, Overalls, Hair & Mouth
 *  - 'minion':           Same Beloved Chibi Owl-Drone Silhouette in Minion Banana-Yellow & Denim
 *  - 'owl':              100% Pure Original Classic AgyDesk Owl-Drone
 */
(function (global) {
  "use strict";

  const VALID_DESIGNS = ["hybrid", "minion", "owl"];

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function parseCssColor(str, fallbackHex) {
    const s = String(str || "").trim();
    if (!s) return new THREE.Color(fallbackHex);
    try {
      return new THREE.Color(s);
    } catch (_) {
      return new THREE.Color(fallbackHex);
    }
  }

  /* Create soft radial contact shadow texture once */
  function makeShadowTexture() {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, "rgba(0,0,0,0.52)");
    g.addColorStop(0.55, "rgba(0,0,0,0.22)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  /* Create neutral woven denim twill texture so material.color tints cleanly to any theme */
  function makeDenimTexture() {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#e4e7ec";
    ctx.fillRect(0, 0, 128, 128);
    // Subtle diagonal twill weave
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1.2;
    for (let i = -128; i < 256; i += 5) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 128, 128);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(0,0,0,0.16)";
    for (let i = -128; i < 256; i += 7) {
      ctx.beginPath();
      ctx.moveTo(i + 2, 0);
      ctx.lineTo(i + 130, 128);
      ctx.stroke();
    }
    // Subtle woven top-stitch border near top edge
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.lineTo(128, 10);
    ctx.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  /* Map 2D SVG coords (viewBox 0 0 64 68, face center ~32,30) into big chibi head space */
  function headSvgPt(x, y) {
    const scaleX = 0.0315;
    const scaleY = 0.0252;
    return [(x - 32) * scaleX, (30 - y) * scaleY];
  }

  /* Build a gently filleted polygon shape so the 2D owl silhouette feels plush in 3D */
  function makeRoundedHeadShape(points, cornerFrac) {
    const pts = points.map((p) => headSvgPt(p[0], p[1]));
    const shape = new THREE.Shape();
    const n = pts.length;
    const f = clamp(cornerFrac || 0.14, 0.02, 0.32);

    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const ax = lerp(curr[0], prev[0], f);
      const ay = lerp(curr[1], prev[1], f);
      const bx = lerp(curr[0], next[0], f);
      const by = lerp(curr[1], next[1], f);
      if (i === 0) shape.moveTo(ax, ay);
      else shape.lineTo(ax, ay);
      shape.quadraticCurveTo(curr[0], curr[1], bx, by);
    }
    shape.closePath();
    return shape;
  }

  function makeSharpHeadShape(points) {
    const shape = new THREE.Shape();
    points.forEach((p, idx) => {
      const [sx, sy] = headSvgPt(p[0], p[1]);
      if (idx === 0) shape.moveTo(sx, sy);
      else shape.lineTo(sx, sy);
    });
    shape.closePath();
    return shape;
  }

  /* Shared Procedural Geometries for Chibi Big-Head / Tiny-Body AgyDesk Owl + Minion Details */
  function createSharedGeometries() {
    // 1. BIG CHIBI HEAD: Faithful 7-sided 2D AgyDesk Owl silhouette with plush bevels
    const headPts = [
      [32.0, 6.2],
      [49.2, 18.8],
      [52.4, 39.2],
      [41.4, 49.0],
      [22.6, 49.0],
      [11.6, 39.2],
      [14.8, 18.8],
    ];
    const headShape = makeRoundedHeadShape(headPts, 0.13);
    const headGeo = new THREE.ExtrudeGeometry(headShape, {
      depth: 0.34,
      bevelEnabled: true,
      bevelThickness: 0.15,
      bevelSize: 0.072,
      bevelSegments: 5,
      curveSegments: 10,
    });
    headGeo.translate(0, 0, -0.17); // Z range: [-0.32, +0.32]

    // Iconic 2D-style Golden/Accent Outer Silhouette Rim around the big head
    const headRimGeo = new THREE.ExtrudeGeometry(headShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.104,
      bevelSegments: 3,
      curveSegments: 10,
    });
    headRimGeo.translate(0, 0, -0.06);

    // Back-of-head sculpted cap so 360° spins look sleek from behind
    const headBackPlateGeo = new THREE.CylinderGeometry(0.32, 0.38, 0.10, 18);
    headBackPlateGeo.rotateX(Math.PI * 0.5);

    // 2. Iconic 2D AgyDesk 'A' Brow Crest & Cute Pointed Owl Ear Tufts
    const crestShape = makeSharpHeadShape([
      [15.4, 18.2],
      [23.6, 8.0],
      [32.0, 13.6],
      [40.4, 8.0],
      [48.6, 18.2],
      [40.4, 21.4],
      [32.0, 16.9],
      [23.6, 21.4],
    ]);
    const crestGeo = new THREE.ExtrudeGeometry(crestShape, {
      depth: 0.075,
      bevelEnabled: true,
      bevelThickness: 0.026,
      bevelSize: 0.016,
      bevelSegments: 3,
    });
    crestGeo.translate(0, 0, -0.0375);

    // 3. Wide Dark Glossy Angular Visor (direct match to 2D SVG visor)
    const visorPts = [
      [17.6, 22.4],
      [46.4, 22.4],
      [44.4, 38.2],
      [32.0, 41.8],
      [19.6, 38.2],
    ];
    const visorShape = makeRoundedHeadShape(visorPts, 0.10);
    const visorGeo = new THREE.ExtrudeGeometry(visorShape, {
      depth: 0.052,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.014,
      bevelSegments: 3,
      curveSegments: 8,
    });
    visorGeo.translate(0, 0, -0.026);

    const visorRimGeo = new THREE.ExtrudeGeometry(visorShape, {
      depth: 0.038,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.038,
      bevelSegments: 2,
      curveSegments: 8,
    });
    visorRimGeo.translate(0, 0, -0.019);

    // 4. Bigger, Cuter Expressive Rounded-Pill Eyes
    const eyeShape = new THREE.Shape();
    const ew = 0.132, eh = 0.114, er = 0.052;
    eyeShape.moveTo(-ew + er, -eh);
    eyeShape.lineTo(ew - er, -eh);
    eyeShape.quadraticCurveTo(ew, -eh, ew, -eh + er);
    eyeShape.lineTo(ew, eh - er);
    eyeShape.quadraticCurveTo(ew, eh, ew - er, eh);
    eyeShape.lineTo(-ew + er, eh);
    eyeShape.quadraticCurveTo(-ew, eh, -ew, eh - er);
    eyeShape.lineTo(-ew, -eh + er);
    eyeShape.quadraticCurveTo(-ew, -eh, -ew + er, -eh);
    const eyeGeo = new THREE.ExtrudeGeometry(eyeShape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.006,
      bevelSegments: 3,
    });
    eyeGeo.translate(0, 0, -0.014);

    // Optional warm Minion iris + pupil (used only in Yellow Minion Owl mode)
    const irisGeo = new THREE.CircleGeometry(0.068, 20);
    const pupilGeo = new THREE.CircleGeometry(0.040, 18);

    // Double Pixar-style specular eye sparkles
    const glintMainGeo = new THREE.SphereGeometry(0.031, 10, 10);
    const glintSubGeo = new THREE.SphereGeometry(0.015, 8, 8);

    // Soft cute cheek blush ovals
    const cheekGeo = new THREE.CircleGeometry(0.058, 14);
    cheekGeo.scale(1.25, 0.72, 1);

    // 5. Crisp Faceted Golden Diamond Beak (direct 2D SVG diamond match)
    const beakGeo = new THREE.OctahedronGeometry(0.084, 0);
    beakGeo.scale(0.92, 1.12, 0.72);

    // 5b. Minion-Twist Add-On: Twin Metallic Goggles + Rubber Headband
    const goggleRingGeo = new THREE.TorusGeometry(0.168, 0.029, 14, 30);
    goggleRingGeo.scale(1.06, 0.96, 1.42);
    const goggleInnerGeo = new THREE.TorusGeometry(0.143, 0.013, 10, 26);
    goggleInnerGeo.scale(1.05, 0.95, 1.20);
    const goggleBridgeGeo = new THREE.BoxGeometry(0.115, 0.042, 0.054);
    const goggleLugGeo = new THREE.BoxGeometry(0.058, 0.082, 0.068);
    const strapCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.42, 0.025, 0.355),
      new THREE.Vector3(-0.69, 0.025, 0.14),
      new THREE.Vector3(-0.65, 0.025, -0.25),
      new THREE.Vector3(0.0, 0.025, -0.365),
      new THREE.Vector3(0.65, 0.025, -0.25),
      new THREE.Vector3(0.69, 0.025, 0.14),
      new THREE.Vector3(0.42, 0.025, 0.355),
    ]);
    const goggleStrapGeo = new THREE.TubeGeometry(strapCurve, 34, 0.036, 10, false);

    // 5c. Minion-Twist Add-On: 3 Playful Crown Hair Sprouts
    const hairCenterCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, -0.02, 0.0),
      new THREE.Vector3(0.012, 0.10, 0.012),
      new THREE.Vector3(0.068, 0.185, 0.022),
    ]);
    const hairLeftCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.042, -0.02, 0.0),
      new THREE.Vector3(-0.095, 0.085, 0.01),
      new THREE.Vector3(-0.165, 0.135, 0.015),
    ]);
    const hairRightCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.042, -0.02, 0.0),
      new THREE.Vector3(0.090, 0.075, 0.01),
      new THREE.Vector3(0.148, 0.118, 0.015),
    ]);
    const hairCenterGeo = new THREE.TubeGeometry(hairCenterCurve, 12, 0.018, 8, false);
    const hairLeftGeo = new THREE.TubeGeometry(hairLeftCurve, 12, 0.016, 8, false);
    const hairRightGeo = new THREE.TubeGeometry(hairRightCurve, 12, 0.015, 8, false);
    const hairTipGeo = new THREE.SphereGeometry(0.019, 8, 8);

    // 5d. Minion-Twist Add-On: Expressive Mini Smile / Lip-Sync Mouth
    const smileCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.095, 0.015, 0),
      new THREE.Vector3(-0.042, -0.018, 0),
      new THREE.Vector3(0.042, -0.018, 0),
      new THREE.Vector3(0.095, 0.015, 0),
    ]);
    const smileArcGeo = new THREE.TubeGeometry(smileCurve, 16, 0.013, 8, false);
    const mouthCavityGeo = new THREE.SphereGeometry(0.068, 16, 12);
    mouthCavityGeo.scale(1.18, 0.85, 0.28);
    const mouthTeethGeo = new THREE.BoxGeometry(0.092, 0.025, 0.022);
    const mouthTongueGeo = new THREE.SphereGeometry(0.036, 10, 8);
    mouthTongueGeo.scale(1.25, 0.65, 0.35);

    // 6. Articulated Neck Joint & Accent Collar Ring
    const neckGeo = new THREE.CylinderGeometry(0.135, 0.155, 0.14, 14);
    const collarGeo = new THREE.TorusGeometry(0.185, 0.024, 8, 24);
    collarGeo.rotateX(Math.PI * 0.5);

    // 7. TINY CHIBI TORSO (Plump rounded mini-pod: ~0.5x width of big head!)
    const torsoPts = [
      new THREE.Vector2(0.001, -0.22),
      new THREE.Vector2(0.16, -0.215),
      new THREE.Vector2(0.265, -0.155),
      new THREE.Vector2(0.325, -0.03),
      new THREE.Vector2(0.315, 0.10),
      new THREE.Vector2(0.255, 0.19),
      new THREE.Vector2(0.165, 0.22),
      new THREE.Vector2(0.001, 0.225),
    ];
    const torsoGeo = new THREE.LatheGeometry(torsoPts, 24);
    torsoGeo.scale(1.06, 1.0, 0.88);

    // 7b. Minion-Twist Add-On: Tailored Mini Denim Overalls hugging the tiny torso
    const overallsPts = [
      new THREE.Vector2(0.001, -0.228),
      new THREE.Vector2(0.172, -0.224),
      new THREE.Vector2(0.280, -0.158),
      new THREE.Vector2(0.340, -0.03),
      new THREE.Vector2(0.336, 0.032),
    ];
    const overallsCupGeo = new THREE.LatheGeometry(overallsPts, 24);
    overallsCupGeo.scale(1.06, 1.0, 0.88);

    const overallsBibGeo = new THREE.CylinderGeometry(
      0.295,
      0.336,
      0.148,
      16,
      1,
      true,
      -0.62,
      1.24
    );
    overallsBibGeo.scale(1.06, 1.0, 0.88);

    function makeStrapGeo(side) {
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.142, 0.138, 0.262),
        new THREE.Vector3(side * 0.162, 0.212, 0.145),
        new THREE.Vector3(side * 0.165, 0.232, -0.01),
        new THREE.Vector3(side * 0.155, 0.175, -0.175),
        new THREE.Vector3(side * 0.142, 0.035, -0.262),
      ]);
      return new THREE.TubeGeometry(c, 16, 0.025, 8, false);
    }
    const overallsStrapLGeo = makeStrapGeo(-1);
    const overallsStrapRGeo = makeStrapGeo(1);

    const overallsButtonGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.018, 12);
    overallsButtonGeo.rotateX(Math.PI * 0.5);

    // Subtle golden waist accent trim hugging the tiny belly (Classic mode)
    const torsoTrimGeo = new THREE.TorusGeometry(0.322, 0.019, 8, 28);
    torsoTrimGeo.rotateX(Math.PI * 0.5);
    torsoTrimGeo.scale(1.06, 0.88, 1.0);

    // Tiny chest core housing + signature glowing energy bar
    const coreHousingGeo = new THREE.BoxGeometry(0.42, 0.115, 0.062);
    const coreBarGeo = new THREE.BoxGeometry(0.34, 0.056, 0.076);

    // Tiny cute rear reactor pack
    const backPackGeo = new THREE.CylinderGeometry(0.125, 0.155, 0.22, 14);
    const backCoreGeo = new THREE.SphereGeometry(0.068, 12, 12);

    // 8. Tiny Cute Swept 2D-Faithful Side Owl Wings / Flippers
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0.0, 0.13);
    wingShape.lineTo(0.26, 0.02);
    wingShape.lineTo(0.13, -0.23);
    wingShape.lineTo(-0.02, -0.11);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.024,
      bevelSize: 0.014,
      bevelSegments: 2,
    });
    wingGeo.translate(0, 0, -0.0325);

    const wingEdgeShape = new THREE.Shape();
    wingEdgeShape.moveTo(0.01, 0.14);
    wingEdgeShape.lineTo(0.275, 0.02);
    wingEdgeShape.lineTo(0.23, -0.01);
    wingEdgeShape.lineTo(-0.01, 0.09);
    wingEdgeShape.closePath();
    const wingTrimGeo = new THREE.ExtrudeGeometry(wingEdgeShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.007,
      bevelSegments: 2,
    });
    wingTrimGeo.translate(0, 0, -0.04);

    // 9. Stubby Articulated Chibi Owl Feet (short leg + golden ankle + 3 cute claws)
    const legGeo = new THREE.CylinderGeometry(0.046, 0.042, 0.15, 10);
    const ankleGeo = new THREE.SphereGeometry(0.058, 10, 10);
    const toeGeo = new THREE.ConeGeometry(0.038, 0.155, 7);
    toeGeo.rotateX(Math.PI * 0.5);

    // 10. Mini Hover Thruster Ring & Holographic Aura Ring
    const thrusterGeo = new THREE.TorusGeometry(0.165, 0.026, 8, 22);
    thrusterGeo.rotateX(Math.PI * 0.5);

    const auraGeo = new THREE.TorusGeometry(0.86, 0.024, 8, 36);
    auraGeo.rotateX(Math.PI * 0.5);

    // 11. Sparkle / Star Particle
    const sparkGeo = new THREE.OctahedronGeometry(0.07, 0);

    // 12. Ground Contact Shadow Plane
    const shadowGeo = new THREE.PlaneGeometry(1.24, 0.50);
    shadowGeo.rotateX(-Math.PI * 0.5);

    return {
      headGeo,
      headRimGeo,
      headBackPlateGeo,
      crestGeo,
      visorGeo,
      visorRimGeo,
      eyeGeo,
      irisGeo,
      pupilGeo,
      glintMainGeo,
      glintSubGeo,
      cheekGeo,
      beakGeo,
      goggleRingGeo,
      goggleInnerGeo,
      goggleBridgeGeo,
      goggleLugGeo,
      goggleStrapGeo,
      hairCenterGeo,
      hairLeftGeo,
      hairRightGeo,
      hairTipGeo,
      smileArcGeo,
      mouthCavityGeo,
      mouthTeethGeo,
      mouthTongueGeo,
      neckGeo,
      collarGeo,
      torsoGeo,
      overallsCupGeo,
      overallsBibGeo,
      overallsStrapLGeo,
      overallsStrapRGeo,
      overallsButtonGeo,
      torsoTrimGeo,
      coreHousingGeo,
      coreBarGeo,
      backPackGeo,
      backCoreGeo,
      wingGeo,
      wingTrimGeo,
      legGeo,
      ankleGeo,
      toeGeo,
      thrusterGeo,
      auraGeo,
      sparkGeo,
      shadowGeo,
    };
  }

  /* Build one articulated Chibi Big-Head / Tiny-Body Owl-Drone with toggleable Minion layer */
  function createOwlDrone(geos, shadowTex, denimTex, isClone) {
    const root = new THREE.Group();

    const mats = {
      body: new THREE.MeshStandardMaterial({
        color: 0x1c201d,
        roughness: 0.44,
        metalness: 0.22,
      }),
      body2: new THREE.MeshStandardMaterial({
        color: 0x141815,
        roughness: 0.48,
        metalness: 0.24,
      }),
      bodyDark: new THREE.MeshStandardMaterial({
        color: 0x0b0d0c,
        roughness: 0.54,
        metalness: 0.28,
      }),
      accent: new THREE.MeshStandardMaterial({
        color: 0xe0a458,
        emissive: 0xe0a458,
        emissiveIntensity: 0.34,
        roughness: 0.24,
        metalness: 0.36,
      }),
      footAccent: new THREE.MeshStandardMaterial({
        color: 0xe0a458,
        emissive: 0xe0a458,
        emissiveIntensity: 0.26,
        roughness: 0.26,
        metalness: 0.34,
      }),
      visor: new THREE.MeshStandardMaterial({
        color: 0x090c0a,
        roughness: 0.13,
        metalness: 0.28,
      }),
      visorStroke: new THREE.MeshStandardMaterial({
        color: 0x2b312d,
        roughness: 0.36,
        metalness: 0.45,
      }),
      eye: new THREE.MeshBasicMaterial({
        color: 0x7bc47f,
      }),
      iris: new THREE.MeshBasicMaterial({
        color: 0x6b3e1b,
      }),
      pupil: new THREE.MeshBasicMaterial({
        color: 0x120d0a,
      }),
      glint: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
      }),
      cheek: new THREE.MeshBasicMaterial({
        color: 0xff8fab,
        transparent: true,
        opacity: 0.22,
      }),
      goggleMetal: new THREE.MeshStandardMaterial({
        color: 0xd4dbe4,
        roughness: 0.22,
        metalness: 0.78,
      }),
      goggleRubber: new THREE.MeshStandardMaterial({
        color: 0x191d22,
        roughness: 0.62,
        metalness: 0.12,
      }),
      hair: new THREE.MeshStandardMaterial({
        color: 0x171a1f,
        roughness: 0.38,
        metalness: 0.16,
      }),
      denim: new THREE.MeshStandardMaterial({
        color: 0x3b6cb0,
        map: denimTex,
        roughness: 0.74,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
      mouthLine: new THREE.MeshBasicMaterial({
        color: 0xf7e6c4,
      }),
      mouthCavity: new THREE.MeshBasicMaterial({
        color: 0x45121c,
      }),
      mouthTeeth: new THREE.MeshBasicMaterial({
        color: 0xfffdf7,
      }),
      mouthTongue: new THREE.MeshBasicMaterial({
        color: 0xf47288,
      }),
      core: new THREE.MeshBasicMaterial({
        color: 0x7bc47f,
      }),
      aura: new THREE.MeshBasicMaterial({
        color: 0x7bc47f,
        transparent: true,
        opacity: 0,
      }),
      shadow: new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.74,
        depthWrite: false,
      }),
    };

    // Ground contact shadow anchored at floor level
    const shadow = new THREE.Mesh(geos.shadowGeo, mats.shadow);
    shadow.position.set(0, -1.03, 0);
    root.add(shadow);

    // Main bodyPivot: drives bounce, squash/stretch, 360° flips, and torso waddle
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    /* ==================== TINY CHIBI TORSO ==================== */
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, -0.50, 0);
    bodyPivot.add(torsoGroup);

    const torsoMesh = new THREE.Mesh(geos.torsoGeo, mats.body2);
    torsoGroup.add(torsoMesh);

    const torsoTrim = new THREE.Mesh(geos.torsoTrimGeo, mats.accent);
    torsoTrim.position.set(0, -0.02, 0);
    torsoGroup.add(torsoTrim);

    // Minion-Twist Mini Denim Overalls (shown in 'hybrid' and 'minion')
    const overallsGroup = new THREE.Group();
    const overallsCup = new THREE.Mesh(geos.overallsCupGeo, mats.denim);
    const overallsBib = new THREE.Mesh(geos.overallsBibGeo, mats.denim);
    overallsBib.position.set(0, 0.095, 0);
    const strapL = new THREE.Mesh(geos.overallsStrapLGeo, mats.denim);
    const strapR = new THREE.Mesh(geos.overallsStrapRGeo, mats.denim);
    const btnL = new THREE.Mesh(geos.overallsButtonGeo, mats.accent);
    btnL.position.set(-0.140, 0.132, 0.278);
    const btnR = new THREE.Mesh(geos.overallsButtonGeo, mats.accent);
    btnR.position.set(0.140, 0.132, 0.278);
    overallsGroup.add(overallsCup, overallsBib, strapL, strapR, btnL, btnR);
    torsoGroup.add(overallsGroup);

    // Signature Glowing Core Energy Bar on tiny chest
    const coreHousing = new THREE.Mesh(geos.coreHousingGeo, mats.bodyDark);
    coreHousing.position.set(0, 0.01, 0.268);
    torsoGroup.add(coreHousing);

    const coreBar = new THREE.Mesh(geos.coreBarGeo, mats.core);
    coreBar.position.set(0, 0.01, 0.286);
    torsoGroup.add(coreBar);

    // Tiny sculpted rear reactor pack
    const backPack = new THREE.Mesh(geos.backPackGeo, mats.bodyDark);
    backPack.position.set(0, 0.01, -0.25);
    torsoGroup.add(backPack);

    const backCore = new THREE.Mesh(geos.backCoreGeo, mats.core);
    backCore.position.set(0, 0.02, -0.34);
    torsoGroup.add(backCore);

    // Tiny Articulated 2D-Faithful Side Wings / Flippers
    function buildWing(side) {
      const hinge = new THREE.Group();
      hinge.position.set(side * 0.345, 0.06, 0.02);
      const mesh = new THREE.Mesh(geos.wingGeo, mats.body);
      const trim = new THREE.Mesh(geos.wingTrimGeo, mats.accent);
      if (side < 0) {
        mesh.scale.x = -1;
        trim.scale.x = -1;
      }
      hinge.add(mesh, trim);
      return hinge;
    }
    const wingL = buildWing(-1);
    const wingR = buildWing(1);
    torsoGroup.add(wingL, wingR);

    // Articulated Neck Post & Golden Collar Ring
    const neckMesh = new THREE.Mesh(geos.neckGeo, mats.bodyDark);
    neckMesh.position.set(0, -0.24, 0);
    bodyPivot.add(neckMesh);

    const collarMesh = new THREE.Mesh(geos.collarGeo, mats.accent);
    collarMesh.position.set(0, -0.28, 0);
    bodyPivot.add(collarMesh);

    // Stubby Articulated Chibi Owl Feet
    function buildFoot(side) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.175, -0.70, 0.02);

      const leg = new THREE.Mesh(geos.legGeo, mats.bodyDark);
      leg.position.set(0, -0.075, 0);
      hip.add(leg);

      const ankle = new THREE.Mesh(geos.ankleGeo, mats.footAccent);
      ankle.position.set(0, -0.155, 0.015);
      hip.add(ankle);

      [-0.42, 0, 0.42].forEach((ang) => {
        const toe = new THREE.Mesh(geos.toeGeo, mats.footAccent);
        toe.position.set(Math.sin(ang) * 0.056, -0.18, 0.075);
        toe.rotation.y = ang;
        hip.add(toe);
      });
      return hip;
    }
    const footL = buildFoot(-1);
    const footR = buildFoot(1);
    bodyPivot.add(footL, footR);

    // Mini Hover Thruster Vent underneath tiny torso
    const thruster = new THREE.Mesh(geos.thrusterGeo, mats.core);
    thruster.position.set(0, -0.715, -0.01);
    bodyPivot.add(thruster);

    // Holographic Mood Aura Ring
    const auraRing = new THREE.Mesh(geos.auraGeo, mats.aura);
    auraRing.position.set(0, -0.45, 0);
    bodyPivot.add(auraRing);

    /* ==================== BIG CUTE 2D-FAITHFUL HEAD ==================== */
    const headPivot = new THREE.Group();
    headPivot.position.set(0, -0.21, 0);
    bodyPivot.add(headPivot);

    const headOffset = new THREE.Group();
    headOffset.position.set(0, 0.56, 0); // Centers the big head at world y = +0.35
    headPivot.add(headOffset);

    // Main Beveled 7-Sided Owl Head
    const headMesh = new THREE.Mesh(geos.headGeo, mats.body);
    headOffset.add(headMesh);

    // Iconic 2D-style Golden Outer Outline Rim
    const headRim = new THREE.Mesh(geos.headRimGeo, mats.accent);
    headRim.position.z = -0.025;
    headOffset.add(headRim);

    // Sculpted Rear Head Cap
    const headBackPlate = new THREE.Mesh(geos.headBackPlateGeo, mats.bodyDark);
    headBackPlate.position.set(0, 0.02, -0.31);
    headOffset.add(headBackPlate);

    // Iconic AgyDesk 'A' Brow Crest & Pointed Owl Ear Tufts + Spring-Jiggle Hair Sprouts
    const crestGroup = new THREE.Group();
    crestGroup.position.set(0, 0, 0.318);
    const crestMesh = new THREE.Mesh(geos.crestGeo, mats.accent);
    crestGroup.add(crestMesh);

    // Minion-Twist 3 Playful Crown Hair Sprouts (attached to crestGroup for spring bounce!)
    const hairGroup = new THREE.Group();
    hairGroup.position.set(0, 0.655, -0.305);
    const hairC = new THREE.Mesh(geos.hairCenterGeo, mats.hair);
    const hairL = new THREE.Mesh(geos.hairLeftGeo, mats.hair);
    const hairR = new THREE.Mesh(geos.hairRightGeo, mats.hair);
    const tipC = new THREE.Mesh(geos.hairTipGeo, mats.hair);
    tipC.position.set(0.068, 0.185, 0.022);
    const tipL = new THREE.Mesh(geos.hairTipGeo, mats.hair);
    tipL.position.set(-0.165, 0.135, 0.015);
    tipL.scale.setScalar(0.88);
    const tipR = new THREE.Mesh(geos.hairTipGeo, mats.hair);
    tipR.position.set(0.148, 0.118, 0.015);
    tipR.scale.setScalar(0.84);
    hairGroup.add(hairC, hairL, hairR, tipC, tipL, tipR);
    crestGroup.add(hairGroup);
    headOffset.add(crestGroup);

    // Recessed Dark Glossy Angular Visor + Border Frame
    const visorRim = new THREE.Mesh(geos.visorRimGeo, mats.visorStroke);
    visorRim.position.set(0, 0, 0.295);
    headOffset.add(visorRim);

    const visor = new THREE.Mesh(geos.visorGeo, mats.visor);
    visor.position.set(0, 0, 0.315);
    headOffset.add(visor);

    // Expressive Big Cute Glowing Eyes with Double Specular Catchlights
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.025, 0.372);
    headOffset.add(eyesGroup);

    function buildEye(side) {
      const g = new THREE.Group();
      g.position.set(side * 0.232, 0, 0);
      const mesh = new THREE.Mesh(geos.eyeGeo, mats.eye);
      g.add(mesh);

      // Optional warm iris + pupil (shown in 'minion' yellow mode for unmistakable Minion charm)
      const pupilGroup = new THREE.Group();
      const iris = new THREE.Mesh(geos.irisGeo, mats.iris);
      iris.position.set(0, 0, 0.028);
      const pupil = new THREE.Mesh(geos.pupilGeo, mats.pupil);
      pupil.position.set(0, 0, 0.030);
      pupilGroup.add(iris, pupil);
      pupilGroup.visible = false;
      g.add(pupilGroup);

      const glintMain = new THREE.Mesh(geos.glintMainGeo, mats.glint);
      glintMain.position.set(-0.044, 0.042, 0.036);
      g.add(glintMain);
      const glintSub = new THREE.Mesh(geos.glintSubGeo, mats.glint);
      glintSub.position.set(0.042, -0.036, 0.036);
      g.add(glintSub);

      return { group: g, pupilGroup };
    }
    const eyeLObj = buildEye(-1);
    const eyeRObj = buildEye(1);
    const eyeL = eyeLObj.group;
    const eyeR = eyeRObj.group;
    eyesGroup.add(eyeL, eyeR);

    // Minion-Twist Twin Metallic Goggles framing the glowing pill eyes + rubber strap
    const gogglesGroup = new THREE.Group();
    const goggleL = new THREE.Mesh(geos.goggleRingGeo, mats.goggleMetal);
    goggleL.position.set(-0.232, 0.025, 0.372);
    const goggleR = new THREE.Mesh(geos.goggleRingGeo, mats.goggleMetal);
    goggleR.position.set(0.232, 0.025, 0.372);
    const innerL = new THREE.Mesh(geos.goggleInnerGeo, mats.goggleRubber);
    innerL.position.set(-0.232, 0.025, 0.382);
    const innerR = new THREE.Mesh(geos.goggleInnerGeo, mats.goggleRubber);
    innerR.position.set(0.232, 0.025, 0.382);
    const bridge = new THREE.Mesh(geos.goggleBridgeGeo, mats.goggleMetal);
    bridge.position.set(0, 0.028, 0.384);
    const lugL = new THREE.Mesh(geos.goggleLugGeo, mats.goggleMetal);
    lugL.position.set(-0.425, 0.025, 0.362);
    const lugR = new THREE.Mesh(geos.goggleLugGeo, mats.goggleMetal);
    lugR.position.set(0.425, 0.025, 0.362);
    const strap = new THREE.Mesh(geos.goggleStrapGeo, mats.goggleRubber);
    gogglesGroup.add(goggleL, goggleR, innerL, innerR, bridge, lugL, lugR, strap);
    headOffset.add(gogglesGroup);

    // Soft Cute Cheek Blushes at lower visor corners
    const cheekL = new THREE.Mesh(geos.cheekGeo, mats.cheek);
    cheekL.position.set(-0.345, -0.145, 0.365);
    const cheekR = new THREE.Mesh(geos.cheekGeo, mats.cheek);
    cheekR.position.set(0.345, -0.145, 0.365);
    headOffset.add(cheekL, cheekR);

    // Crisp Faceted Golden Diamond Beak
    const beak = new THREE.Mesh(geos.beakGeo, mats.accent);
    beak.position.set(0, -0.108, 0.388);
    headOffset.add(beak);

    // Minion-Twist Expressive Mini Smile / Lip-Sync Mouth right below beak on dark visor
    const mouthGroup = new THREE.Group();
    mouthGroup.position.set(0, -0.228, 0.376);
    const smileArc = new THREE.Mesh(geos.smileArcGeo, mats.mouthLine);
    const mouthCavity = new THREE.Mesh(geos.mouthCavityGeo, mats.mouthCavity);
    mouthCavity.position.set(0, -0.008, -0.002);
    const mouthTeeth = new THREE.Mesh(geos.mouthTeethGeo, mats.mouthTeeth);
    mouthTeeth.position.set(0, 0.026, 0.012);
    const mouthTongue = new THREE.Mesh(geos.mouthTongueGeo, mats.mouthTongue);
    mouthTongue.position.set(0, -0.032, 0.012);
    mouthCavity.visible = false;
    mouthTeeth.visible = false;
    mouthTongue.visible = false;
    mouthGroup.add(smileArc, mouthCavity, mouthTeeth, mouthTongue);
    headOffset.add(mouthGroup);

    if (isClone) {
      root.scale.setScalar(0.76);
    }

    return {
      root,
      bodyPivot,
      torsoGroup,
      torsoTrim,
      overallsGroup,
      coreHousing,
      coreBar,
      headPivot,
      crestGroup,
      hairGroup,
      gogglesGroup,
      eyesGroup,
      eyeL,
      eyeR,
      pupilL: eyeLObj.pupilGroup,
      pupilR: eyeRObj.pupilGroup,
      cheekL,
      cheekR,
      beak,
      mouthGroup,
      smileArc,
      mouthCavity,
      mouthTeeth,
      mouthTongue,
      wingL,
      wingR,
      footL,
      footR,
      thruster,
      auraRing,
      shadow,
      mats,
      isClone,
      yaw: 0.16,
      pitch: 0,
      roll: 0,
      headYaw: 0.12,
      headPitch: 0,
      headRoll: 0,
      bounceY: 0,
      bounceVel: 0,
      squash: 0,
      squashVel: 0,
      crestJiggle: 0,
      crestVel: 0,
      blinkTimer: 2.2 + Math.random() * 2.5,
      blinkDur: 0,
      microIdleAt: 5.5 + Math.random() * 6.5,
      microIdleKind: "",
      microIdleUntil: 0,
      giggleUntil: 0,
      surpriseUntil: 0,
      mouthOpenSmooth: 0,
      trickTime: 0,
      trickDur: 0,
      trickAxis: "y",
      spawnT: isClone ? 0 : 1,
      merging: false,
      mergeT: 0,
      social: "",
      dir: "right",
      walking: false,
      targetX: 0,
    };
  }

  /* Particle Burst, Running Dust Puffs & Dizzy Orbit System */
  function createParticleSystem(geos) {
    const group = new THREE.Group();
    const particles = [];
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf3c47d,
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(geos.sparkGeo, mat);
      mesh.visible = false;
      group.add(mesh);
      particles.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.8,
      });
    }

    const dustGeo = new THREE.SphereGeometry(0.085, 8, 8);
    const dustPuffs = [];
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(dustGeo, mat);
      mesh.visible = false;
      group.add(mesh);
      dustPuffs.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.45,
        baseScale: 0.6,
      });
    }

    function spawnDust(x, y, dirSign) {
      let spawned = 0;
      for (let i = 0; i < dustPuffs.length && spawned < 2; i++) {
        const d = dustPuffs[i];
        if (d.life > 0) continue;
        const back = -(dirSign || 1);
        d.mesh.position.set(
          x + back * (0.28 + Math.random() * 0.16),
          y - 0.62 + Math.random() * 0.10,
          (Math.random() - 0.5) * 0.16
        );
        d.vx = back * (0.75 + Math.random() * 0.85);
        d.vy = 0.25 + Math.random() * 0.35;
        d.vz = (Math.random() - 0.5) * 0.25;
        d.life = 0.34 + Math.random() * 0.18;
        d.maxLife = d.life;
        d.baseScale = 0.55 + Math.random() * 0.45;
        d.mat.opacity = 0.52;
        d.mesh.scale.setScalar(d.baseScale);
        d.mesh.visible = true;
        spawned++;
      }
    }

    function burst(x, y, colorHex, count) {
      const col = new THREE.Color(colorHex || 0xf3c47d);
      let spawned = 0;
      for (let i = 0; i < particles.length && spawned < (count || 9); i++) {
        const p = particles[i];
        if (p.life > 0) continue;
        const ang = (spawned / (count || 9)) * Math.PI * 2 + Math.random() * 0.4;
        const spd = 1.15 + Math.random() * 1.35;
        p.mesh.position.set(x, y + 0.28, 0.28);
        p.vx = Math.cos(ang) * spd;
        p.vy = Math.sin(ang) * spd * 0.75 + 0.85;
        p.vz = (Math.random() - 0.5) * 0.8;
        p.life = 0.55 + Math.random() * 0.35;
        p.maxLife = p.life;
        p.mat.color.copy(col);
        p.mat.opacity = 1;
        p.mesh.scale.setScalar(0.85 + Math.random() * 0.55);
        p.mesh.visible = true;
        spawned++;
      }
    }

    function update(dt, nowSec, dizzyActive) {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (dizzyActive && i < 4) {
          const a = nowSec * 5.4 + (i * Math.PI) / 2;
          p.mesh.visible = true;
          p.mesh.position.set(
            Math.cos(a) * 0.74,
            1.12 + Math.sin(a * 2) * 0.06,
            Math.sin(a) * 0.36
          );
          p.mesh.rotation.y = nowSec * 6;
          p.mesh.rotation.z = nowSec * 4;
          p.mesh.scale.setScalar(0.88);
          p.mat.color.set(0xfbbf24);
          p.mat.opacity = 0.95;
          continue;
        }
        if (p.life > 0) {
          p.life -= dt;
          if (p.life <= 0) {
            p.mesh.visible = false;
            continue;
          }
          p.vy -= 2.8 * dt;
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.mesh.rotation.x += dt * 7;
          p.mesh.rotation.y += dt * 9;
          const k = clamp(p.life / p.maxLife, 0, 1);
          p.mat.opacity = k;
          p.mesh.scale.setScalar(0.4 + k * 0.8);
        } else if (!dizzyActive && p.mesh.visible) {
          p.mesh.visible = false;
        }
      }
      for (let i = 0; i < dustPuffs.length; i++) {
        const d = dustPuffs[i];
        if (d.life > 0) {
          d.life -= dt;
          if (d.life <= 0) {
            d.mesh.visible = false;
            continue;
          }
          d.mesh.position.x += d.vx * dt;
          d.mesh.position.y += d.vy * dt;
          d.mesh.position.z += d.vz * dt;
          d.vx *= Math.max(0, 1 - dt * 3.0);
          const k = clamp(d.life / d.maxLife, 0, 1);
          d.mat.opacity = k * 0.46;
          d.mesh.scale.setScalar(d.baseScale * (1.0 + (1 - k) * 1.15));
        }
      }
    }

    return { group, burst, spawnDust, update };
  }

  /* Main 3D Controller */
  const AgyPet3D = {
    ready: false,
    renderer: null,
    scene: null,
    camera: null,
    geos: null,
    shadowTex: null,
    denimTex: null,
    particles: null,
    mainDrone: null,
    clones: new Map(),
    container: null,
    canvas: null,
    rafId: 0,
    lastTime: 0,
    elapsed: 0,
    visible: true,
    design: (() => {
      try {
        const saved = localStorage.getItem("agydesk_pet_design");
        if (VALID_DESIGNS.includes(saved)) return saved;
      } catch (_) {}
      return "hybrid";
    })(),
    audioLevel: 0,
    smoothAudio: 0,
    onMicroVocal: null,
    palette: {
      body: new THREE.Color(0x1c201d),
      body2: new THREE.Color(0x121513),
      bodyDark: new THREE.Color(0x090b0a),
      accent: new THREE.Color(0xe0a458),
      accentHi: new THREE.Color(0xf3c47d),
      accentLo: new THREE.Color(0xb87a2e),
      core: new THREE.Color(0x7bc47f),
      visor: new THREE.Color(0x0c0f0d),
      visorStroke: new THREE.Color(0x2b312d),
      eyeIdle: new THREE.Color(0xf3c47d),
      isLightTheme: false,
    },
    lights: {},
    state: {
      mood: "idle",
      dir: "right",
      walking: false,
      climbEdge: "none",
      hovered: false,
      dragging: false,
      speaking: false,
      approvalUrgency: 0,
      approvalPose: "",
      design: "hybrid",
    },
    pointer: { x: 0, y: 0, active: false, smoothX: 0, smoothY: 0 },

    init(containerEl) {
      if (this.ready) return true;
      if (!global.THREE || !containerEl) return false;
      try {
        const w = Math.max(containerEl.clientWidth || 224, 160);
        const h = Math.max(containerEl.clientHeight || 92, 80);

        const renderer = new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
          premultipliedAlpha: true,
        });
        renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
        renderer.setSize(w, h, false);
        renderer.setClearColor(0x000000, 0);

        const canvas = renderer.domElement;
        canvas.className = "pet3d-canvas";
        canvas.style.cssText =
          "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;display:block;";
        containerEl.insertBefore(canvas, containerEl.firstChild);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 40);
        camera.position.set(0, 0.08, 4.95);
        camera.lookAt(0, 0.02, 0);

        // Soft collectible-figurine 3-point lighting (exact classic framing)
        const hemi = new THREE.HemisphereLight(0xe4edf5, 0x161b20, 0.96);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight(0xfff7ea, 1.22);
        keyLight.position.set(2.2, 3.8, 4.6);
        scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight(0xf3c47d, 0.88);
        rimLight.position.set(-3.0, 2.4, -2.2);
        scene.add(rimLight);

        const fillLight = new THREE.PointLight(0xe0a458, 0.50, 8);
        fillLight.position.set(0.4, -0.5, 2.5);
        scene.add(fillLight);

        this.lights = { hemi, keyLight, rimLight, fillLight };
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.container = containerEl;
        this.canvas = canvas;
        this.geos = createSharedGeometries();
        this.shadowTex = makeShadowTexture();
        this.denimTex = makeDenimTexture();

        this.state.design = this.design;
        this.mainDrone = createOwlDrone(this.geos, this.shadowTex, this.denimTex, false);
        scene.add(this.mainDrone.root);

        this.particles = createParticleSystem(this.geos);
        scene.add(this.particles.group);

        this.ready = true;
        this.syncTheme();
        this.lastTime = performance.now();

        global.addEventListener("resize", () => this.resize());
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden && this.visible) this._startLoop();
        });

        this._startLoop();
        return true;
      } catch (err) {
        console.warn("[AgyPet3D] WebGL fallback to 2D SVG:", err);
        return false;
      }
    },

    resize() {
      if (!this.ready || !this.container) return;
      const w = Math.max(this.container.clientWidth || 224, 160);
      const h = Math.max(this.container.clientHeight || 92, 80);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    },

    setDesign(nextDesign) {
      const d = VALID_DESIGNS.includes(nextDesign) ? nextDesign : "hybrid";
      this.state.design = d;
      try {
        localStorage.setItem("agydesk_pet_design", d);
      } catch (_) {}
      if (this.design === d) return;
      this.design = d;
      if (!this.ready) return;
      this.syncTheme();
      this.triggerBounce(0.95);
      this.triggerBurst(this.palette.accentHi.getHex(), 9);
    },

    getDesign() {
      return this.design;
    },

    setAudioLevel(lvl) {
      this.audioLevel = clamp(Number(lvl) || 0, 0, 1);
    },

    triggerGiggle(sec) {
      if (!this.ready || !this.mainDrone) return;
      const d = this.mainDrone;
      d.giggleUntil = Math.max(d.giggleUntil, this.elapsed + (sec || 1.25));
      d.bounceVel = Math.max(d.bounceVel, 2.35);
      d.squashVel += 4.2;
      d.crestVel += 4.6;
      this.triggerBurst(this.palette.accentHi.getHex(), 7);
    },

    triggerSurprise(sec) {
      if (!this.ready || !this.mainDrone) return;
      const d = this.mainDrone;
      d.surpriseUntil = Math.max(d.surpriseUntil, this.elapsed + (sec || 0.95));
      d.bounceVel = Math.max(d.bounceVel, 2.8);
      d.squashVel += 4.8;
      d.crestVel += 5.2;
    },

    _ensureVisorEyeColor(p) {
      const col = p.accentHi.clone();
      const hsl = { h: 0, s: 0, l: 0 };
      col.getHSL(hsl);
      const lum = col.r * 0.299 + col.g * 0.587 + col.b * 0.114;
      if (lum < 0.36) {
        if (hsl.s < 0.12) return new THREE.Color(0xf4f4f4);
        col.setHSL(hsl.h, clamp(hsl.s, 0.35, 0.90), 0.56);
      }
      return col;
    },

    _applyDesignToDrone(d) {
      const p = this.palette;
      const mode = this.design;
      const hasMinionTwist = mode === "hybrid" || mode === "minion";
      const isAccentBody = mode === "minion";
      const accentHsl = { h: 0, s: 0, l: 0 };
      p.accent.getHSL(accentHsl);
      const isMono = accentHsl.s < 0.12;

      // Toggle Minion accessories seamlessly on the beloved classic skeleton
      d.gogglesGroup.visible = hasMinionTwist;
      d.hairGroup.visible = hasMinionTwist;
      d.overallsGroup.visible = hasMinionTwist;
      d.mouthGroup.visible = hasMinionTwist;
      d.torsoTrim.visible = !hasMinionTwist;
      d.pupilL.visible = isAccentBody;
      d.pupilR.visible = isAccentBody;

      // Subtle spacing polish when mouth & overalls are shown
      d.beak.position.y = hasMinionTwist ? -0.106 : -0.135;
      d.beak.scale.setScalar(hasMinionTwist ? 0.88 : 1.0);
      d.coreHousing.position.z = hasMinionTwist ? 0.286 : 0.268;
      d.coreBar.position.z = hasMinionTwist ? 0.304 : 0.286;

      // Shared 100% theme-derived secondary materials (zero hardcoded colors!)
      const hairCol = p.bodyDark.clone();
      const strapCol = p.visor.clone();
      const mouthCavityCol = p.visor.clone().lerp(p.accentLo, 0.22);
      const mouthTongueCol = p.accentHi.clone();
      const mouthTeethCol = p.isLightTheme ? p.body.clone() : new THREE.Color(0xffffff).lerp(p.accentHi, 0.14);

      d.mats.hair.color.copy(hairCol);
      d.mats.goggleRubber.color.copy(strapCol);
      d.mats.mouthCavity.color.copy(mouthCavityCol);
      d.mats.mouthTongue.color.copy(mouthTongueCol);
      d.mats.mouthTeeth.color.copy(mouthTeethCol);
      d.mats.mouthLine.color.copy(p.eyeIdle);
      d.mats.cheek.color.copy(p.eyeIdle);

      if (isAccentBody) {
        // 100% Pure Theme Palette (Accent-Hero Minion): Head & wings in full theme accent, overalls in theme body!
        const headCol = p.accent.clone();
        const torsoCol = p.accentLo.clone();
        const overallsCol = p.body.clone();
        const goggleCol = p.accentHi.clone();
        const rimCol = p.isLightTheme ? p.bodyDark.clone() : p.accentHi.clone();

        d.mats.body.color.copy(headCol);
        d.mats.body.emissive.copy(p.accent);
        d.mats.body.emissiveIntensity = isMono ? 0.04 : (p.isLightTheme ? 0.08 : 0.20);
        d.mats.body.roughness = 0.34;
        d.mats.body.metalness = 0.14;

        d.mats.body2.color.copy(torsoCol);
        d.mats.body2.emissive.copy(p.accentLo);
        d.mats.body2.emissiveIntensity = isMono ? 0.02 : (p.isLightTheme ? 0.05 : 0.14);
        d.mats.body2.roughness = 0.38;
        d.mats.body2.metalness = 0.14;

        d.mats.bodyDark.color.copy(p.bodyDark);
        d.mats.accent.color.copy(rimCol);
        d.mats.accent.emissive.copy(rimCol);
        d.mats.accent.emissiveIntensity = p.isLightTheme ? 0.10 : 0.32;

        d.mats.footAccent.color.copy(p.body2);
        d.mats.footAccent.emissive.copy(p.accentLo);
        d.mats.footAccent.emissiveIntensity = p.isLightTheme ? 0.04 : 0.12;

        d.mats.visor.color.copy(p.visor);
        d.mats.visorStroke.color.copy(p.visorStroke);

        d.mats.goggleMetal.color.copy(goggleCol);
        d.mats.goggleMetal.emissive.copy(p.accentHi);
        d.mats.goggleMetal.emissiveIntensity = isMono ? 0.06 : (p.isLightTheme ? 0.08 : 0.20);
        d.mats.goggleMetal.roughness = 0.22;
        d.mats.goggleMetal.metalness = 0.65;

        d.mats.denim.color.copy(overallsCol);
        d.mats.denim.emissive.copy(p.body2);
        d.mats.denim.emissiveIntensity = 0.08;
      } else {
        // 100% Pure Theme Palette (Classic / Minion Owl): Theme body + Pure Theme Accent Overalls, Goggles & Crest!
        const headCol = p.body.clone();
        const torsoCol = p.body2.clone();
        if (!p.isLightTheme) {
          if (!isMono) {
            headCol.lerp(p.accentLo, 0.26);
            torsoCol.lerp(p.accentLo, 0.20);
          }
          headCol.offsetHSL(0, 0.02, 0.05);
          torsoCol.offsetHSL(0, 0.02, 0.03);
        }

        const overallsCol = p.accentLo.clone().lerp(p.accent, 0.55);
        const goggleCol = p.accentHi.clone();

        d.mats.body.color.copy(headCol);
        d.mats.body.emissive.copy(isMono ? p.body : p.accentLo);
        d.mats.body.emissiveIntensity = isMono ? 0.02 : (p.isLightTheme ? 0.02 : 0.14);
        d.mats.body.roughness = p.isLightTheme ? 0.48 : 0.38;
        d.mats.body.metalness = 0.22;

        d.mats.body2.color.copy(torsoCol);
        d.mats.body2.emissive.copy(isMono ? p.body2 : p.accentLo);
        d.mats.body2.emissiveIntensity = isMono ? 0.01 : (p.isLightTheme ? 0.02 : 0.10);
        d.mats.body2.roughness = p.isLightTheme ? 0.52 : 0.44;
        d.mats.body2.metalness = 0.22;

        d.mats.bodyDark.color.copy(p.bodyDark);
        d.mats.accent.color.copy(p.accent);
        d.mats.accent.emissive.copy(p.accent);
        d.mats.accent.emissiveIntensity = p.isLightTheme ? 0.12 : 0.40;

        d.mats.footAccent.color.copy(p.accent);
        d.mats.footAccent.emissive.copy(p.accent);
        d.mats.footAccent.emissiveIntensity = p.isLightTheme ? 0.10 : 0.30;

        d.mats.visor.color.copy(p.visor);
        d.mats.visorStroke.color.copy(p.visorStroke).lerp(p.accent, 0.35);

        d.mats.goggleMetal.color.copy(goggleCol);
        d.mats.goggleMetal.emissive.copy(p.accent);
        d.mats.goggleMetal.emissiveIntensity = isMono ? 0.06 : (p.isLightTheme ? 0.08 : 0.22);
        d.mats.goggleMetal.roughness = 0.24;
        d.mats.goggleMetal.metalness = 0.65;

        d.mats.denim.color.copy(overallsCol);
        d.mats.denim.emissive.copy(p.accentLo);
        d.mats.denim.emissiveIntensity = isMono ? 0.03 : (p.isLightTheme ? 0.05 : 0.15);
      }
    },

    syncTheme(celebrate) {
      if (!this.ready) return;
      const cs = getComputedStyle(document.body);
      const p = this.palette;
      p.body = parseCssColor(cs.getPropertyValue("--pet-body"), 0x1c201d);
      p.body2 = parseCssColor(cs.getPropertyValue("--pet-body-2"), 0x121513);
      p.bodyDark = parseCssColor(cs.getPropertyValue("--pet-body-dark"), 0x090b0a);
      p.accent = parseCssColor(cs.getPropertyValue("--pet-accent"), 0xe0a458);
      p.accentHi = parseCssColor(cs.getPropertyValue("--pet-accent-hi"), 0xf3c47d);
      p.accentLo = parseCssColor(cs.getPropertyValue("--pet-accent-lo"), 0xb87a2e);
      p.core = parseCssColor(cs.getPropertyValue("--pet-core"), 0x7bc47f);
      p.visor = parseCssColor(cs.getPropertyValue("--pet-visor"), 0x0c0f0d);
      p.visorStroke = parseCssColor(cs.getPropertyValue("--pet-visor-stroke"), 0x2b312d);

      const lum = p.body.r * 0.299 + p.body.g * 0.587 + p.body.b * 0.114;
      p.isLightTheme = lum > 0.55;
      p.eyeIdle = this._ensureVisorEyeColor(p);

      if (this.lights.hemi) {
        this.lights.hemi.color.set(0xffffff).lerp(p.accentHi, 0.22);
        this.lights.hemi.groundColor.copy(p.bodyDark);
      }
      if (this.lights.fillLight) {
        this.lights.fillLight.color.copy(p.accent);
        this.lights.fillLight.intensity = p.isLightTheme ? 0.42 : 0.80;
      }
      if (this.lights.rimLight) {
        this.lights.rimLight.color.copy(p.accentHi);
        this.lights.rimLight.intensity = p.isLightTheme ? 0.80 : 1.25;
      }

      if (this.mainDrone) this._applyDesignToDrone(this.mainDrone);
      this.clones.forEach((c) => this._applyDesignToDrone(c));
      if (celebrate && this.mainDrone) {
        this.triggerBounce(0.75);
        this.triggerBurst(p.eyeIdle.getHex(), 10);
      }
    },

    setState(partial) {
      if (!partial) return;
      const prevMood = this.state.mood;
      Object.assign(this.state, partial);
      if (typeof partial.design === "string" && VALID_DESIGNS.includes(partial.design)) {
        this.setDesign(partial.design);
      }
      if (typeof partial.visible === "boolean") {
        this.visible = partial.visible;
        if (this.visible) this._startLoop();
      }
      if (this.ready && prevMood !== this.state.mood) {
        if (this.state.mood === "done") {
          this.triggerBounce(1.3);
          this.triggerBurst(0x4ade80, 12);
          this.mainDrone.trickAxis = "y";
          this.mainDrone.trickDur = 0.65;
          this.mainDrone.trickTime = 0.001;
        } else if (this.state.mood === "approval") {
          this.triggerSurprise(0.95);
        } else if (this.state.mood === "quip") {
          this.triggerBounce(0.65);
        } else if (this.state.mood === "error") {
          this.mainDrone.squashVel -= 3.2;
        }
      }
    },

    setPointer(nx, ny, active) {
      this.pointer.x = clamp(nx, -1, 1);
      this.pointer.y = clamp(ny, -1, 1);
      this.pointer.active = !!active;
    },

    triggerBounce(strength) {
      if (!this.ready || !this.mainDrone) return;
      const s = strength || 1.0;
      this.mainDrone.bounceVel = Math.max(this.mainDrone.bounceVel, 2.85 * s);
      this.mainDrone.squashVel += 5.0 * s;
      this.mainDrone.crestVel += 4.2 * s;
    },

    triggerTrick() {
      if (!this.ready || !this.mainDrone) return;
      const d = this.mainDrone;
      d.trickAxis = Math.random() < 0.65 ? "y" : "z";
      d.trickDur = 0.72;
      d.trickTime = 0.001;
      d.bounceVel = 3.5;
      d.squashVel += 5.8;
      this.triggerBurst(this.palette.accentHi.getHex(), 12);
    },

    triggerBurst(colorHex, count) {
      if (!this.ready || !this.particles || !this.mainDrone) return;
      this.particles.burst(
        this.mainDrone.root.position.x,
        this.mainDrone.bodyPivot.position.y,
        colorHex || this.palette.accentHi.getHex(),
        count || 10
      );
    },

    setSwarm(units) {
      if (!this.ready || !Array.isArray(units)) return;
      const pxToWorld = 0.028;
      const seen = new Set();

      for (const u of units) {
        if (u.id === 0) {
          this.mainDrone.targetX = (u.x || 0) * pxToWorld;
          this.mainDrone.social = u.social || "";
          if (units.length > 1) {
            this.mainDrone.dir = u.dir || this.state.dir;
            this.mainDrone.walking = !u.social && Math.abs(u.vx || 0) > 0.25;
          }
          continue;
        }
        seen.add(u.id);
        let clone = this.clones.get(u.id);
        if (!clone) {
          clone = createOwlDrone(this.geos, this.shadowTex, this.denimTex, true);
          this.scene.add(clone.root);
          this.clones.set(u.id, clone);
          this._applyDesignToDrone(clone);
          clone.root.position.set((u.x || 0) * pxToWorld, 0, -0.22);
          this.particles.burst((u.x || 0) * pxToWorld, 0.15, this.palette.core.getHex(), 7);
        }
        clone.targetX = (u.x || 0) * pxToWorld;
        clone.dir = u.dir || "right";
        clone.social = u.social || "";
        clone.walking = !u.social && !u.removing && Math.abs(u.vx || 0) > 0.25;
        if (u.removing) clone.merging = true;
      }

      for (const [id, clone] of this.clones.entries()) {
        if (!seen.has(id)) {
          this.scene.remove(clone.root);
          this.clones.delete(id);
        }
      }
    },

    _startLoop() {
      if (this.rafId) return;
      this.lastTime = performance.now();
      const tick = (now) => {
        if (!this.visible || document.hidden) {
          this.rafId = 0;
          return;
        }
        this.rafId = requestAnimationFrame(tick);
        const dt = Math.min((now - this.lastTime) / 1000, 0.05);
        this.lastTime = now;
        this.elapsed += dt;
        this._update(dt);
        this.renderer.render(this.scene, this.camera);
      };
      this.rafId = requestAnimationFrame(tick);
    },

    _resolveMoodColors(mood, social, danceStyle) {
      const p = this.palette;
      if (social === "angry") return { eye: 0xef4444, core: 0xef4444, aura: 0xef4444, auraOp: 0.55 };
      if (social === "greet") return { eye: 0x60a5fa, core: p.core, aura: 0x60a5fa, auraOp: 0.35 };
      switch (mood) {
        case "thinking":  return { eye: p.accent, core: p.accent, aura: p.accent, auraOp: 0.42 };
        case "streaming": return { eye: 0x86efac, core: p.core, aura: 0x86efac, auraOp: 0.52 };
        case "approval": {
          const u = Math.max(0, Math.min(1, Number(this.state.approvalUrgency) || 0));
          if (u >= 0.78) return { eye: 0xef4444, core: 0xdc2626, aura: 0xef4444, auraOp: 0.80 };
          if (u >= 0.48) return { eye: 0xf97316, core: 0xea580c, aura: 0xf97316, auraOp: 0.68 };
          return { eye: 0xfbbf24, core: 0xf59e0b, aura: 0xfbbf24, auraOp: 0.45 + u * 0.25 };
        }
        case "dikte":     return { eye: 0x7bc47f, core: 0x7bc47f, aura: 0x7bc47f, auraOp: 0.65 };
        case "pomo":      return { eye: p.accentHi, core: p.accent, aura: p.accent, auraOp: 0.16 };
        case "done":      return { eye: 0x4ade80, core: 0x4ade80, aura: 0x4ade80, auraOp: 0.50 };
        case "error":     return { eye: 0xf87171, core: 0xef4444, aura: 0xef4444, auraOp: 0.50 };
        case "dizzy":     return { eye: 0xfbbf24, core: 0xf59e0b, aura: 0xfbbf24, auraOp: 0.35 };
        case "dance": {
          if (danceStyle === "sad")    return { eye: 0x60a5fa, core: 0x3b82f6, aura: 0x3b82f6, auraOp: 0.34 };
          if (danceStyle === "opera")  return { eye: 0xfbbf24, core: 0xf59e0b, aura: 0xfbbf24, auraOp: 0.44 };
          if (danceStyle === "chill")  return { eye: 0xc084fc, core: 0xa855f7, aura: 0xa855f7, auraOp: 0.32 };
          if (danceStyle === "rock")   return { eye: 0xf97316, core: 0xef4444, aura: 0xef4444, auraOp: 0.52 };
          if (danceStyle === "edm")    return { eye: 0x22d3ee, core: 0xe879f9, aura: 0x22d3ee, auraOp: 0.56 };
          if (danceStyle === "hiphop") return { eye: 0xfacc15, core: 0x22c55e, aura: 0xfacc15, auraOp: 0.46 };
          if (danceStyle === "latin")  return { eye: 0xfb7185, core: 0xf43f5e, aura: 0xfb7185, auraOp: 0.48 };
          if (danceStyle === "garen")   return { eye: 0x38bdf8, core: 0xfbbf24, aura: 0x3b82f6, auraOp: 0.54 };
          if (danceStyle === "swagger") return { eye: 0xfacc15, core: 0xa855f7, aura: 0xa855f7, auraOp: 0.42 };
          return { eye: p.eyeIdle, core: p.core, aura: p.accentHi, auraOp: 0.42 };
        }
        default:          return { eye: p.eyeIdle, core: p.core, aura: p.accent, auraOp: 0 };
      }
    },

    _animateDrone(d, dt, t, isMain) {
      const mood = isMain ? this.state.mood : (this.state.mood === "streaming" ? "streaming" : "thinking");
      const climb = isMain ? this.state.climbEdge : "none";
      const walking = isMain ? (this.clones.size > 0 ? d.walking : this.state.walking) : d.walking;
      const dir = isMain ? (this.clones.size > 0 ? d.dir : this.state.dir) : d.dir;
      const hovered = isMain && this.state.hovered;
      const dragging = isMain && this.state.dragging;
      const speaking = isMain && this.state.speaking;
      const social = d.social || "";
      const hasMinionTwist = this.design === "hybrid" || this.design === "minion";
      const isYellowMinion = this.design === "minion";
      const giggling = isMain && t < d.giggleUntil;
      const surprised = isMain && t < d.surpriseUntil;
      const audioLvl = isMain ? this.smoothAudio : 0;

      let baseScale = d.isClone ? 0.76 : 1.0;
      if (d.isClone) {
        if (d.merging) {
          d.mergeT = Math.min(1, d.mergeT + dt * 3.0);
          baseScale *= Math.max(0.05, 1 - d.mergeT);
        } else if (d.spawnT < 1) {
          d.spawnT = Math.min(1, d.spawnT + dt * 2.6);
          const ease = 1 + Math.sin(d.spawnT * Math.PI) * 0.28;
          baseScale *= d.spawnT * ease;
        }
      }

      d.root.position.x = lerp(d.root.position.x, d.targetX, clamp(dt * 12, 0, 1));
      d.root.scale.setScalar(baseScale);

      // Spring Physics
      const kBounce = 28, cBounce = 6.2;
      d.bounceVel += (-kBounce * d.bounceY - cBounce * d.bounceVel) * dt;
      d.bounceY += d.bounceVel * dt;
      if (d.bounceY < 0) {
        d.bounceY = 0;
        if (d.bounceVel < -0.6) d.squashVel -= Math.abs(d.bounceVel) * 1.05;
        d.bounceVel *= -0.22;
      }

      const kSq = 85, cSq = 9.5;
      d.squashVel += (-kSq * d.squash - cSq * d.squashVel) * dt;
      d.squash += d.squashVel * dt;
      const sq = clamp(d.squash, -0.20, 0.24);

      const kCr = 75, cCr = 8.0;
      d.crestVel += (-kCr * d.crestJiggle - cCr * d.crestVel) * dt;
      d.crestJiggle += d.crestVel * dt;

      // Playful random micro-idle behaviors (Classic + Minion-flavored!)
      if (isMain && mood === "idle" && !walking && !hovered && !dragging && climb === "none" && !social && !giggling && !surprised) {
        if (t > d.microIdleAt) {
          const r = Math.random();
          d.microIdleKind =
            r < 0.26 ? "tilt" :
            r < 0.48 ? "flutter" :
            r < 0.66 ? "scan" :
            r < 0.80 ? "hop" :
            r < 0.91 ? "giggle_fit" : "curious_lean";
          d.microIdleUntil = t + (d.microIdleKind === "hop" ? 0.75 : (d.microIdleKind === "giggle_fit" ? 1.25 : 1.65));
          d.microIdleAt = t + 7.5 + Math.random() * 7.5;
          if (d.microIdleKind === "hop") {
            d.bounceVel = 2.3;
            d.squashVel += 3.8;
          } else if (d.microIdleKind === "giggle_fit") {
            d.giggleUntil = Math.max(d.giggleUntil, t + 1.15);
            d.squashVel += 3.2;
            d.crestVel += 3.8;
            if (typeof this.onMicroVocal === "function") this.onMicroVocal("snicker");
          } else if (d.microIdleKind === "curious_lean") {
            if (typeof this.onMicroVocal === "function" && Math.random() < 0.45) this.onMicroVocal("huh");
          }
        }
      } else if (t > d.microIdleUntil) {
        d.microIdleKind = "";
      }
      const micro = t < d.microIdleUntil ? d.microIdleKind : "";

      // Natural Blinking
      d.blinkTimer -= dt;
      let blinkScaleY = 1.0;
      if (d.blinkTimer <= 0) {
        d.blinkDur += dt;
        const dur = 0.14;
        if (d.blinkDur < dur) {
          blinkScaleY = Math.max(0.08, Math.abs(Math.cos((d.blinkDur / dur) * Math.PI)));
        } else {
          d.blinkDur = 0;
          d.blinkTimer = 2.5 + Math.random() * 3.3;
        }
      }

      // Base Body & Independent Big-Head Targets
      let targetX = 0;
      let targetY = Math.sin(t * 2.6 + (d.isClone ? 1.8 : 0)) * 0.055;
      let targetYaw = dir === "left" ? -0.24 : 0.24;
      let targetPitch = 0;
      let targetRoll = 0;
      let danceSpinY = 0;

      let targetHeadYaw = dir === "left" ? -0.10 : 0.10;
      let targetHeadPitch = Math.sin(t * 2.6 + 0.6) * 0.035;
      let targetHeadRoll = Math.sin(t * 1.4) * 0.035;

      let wingLZ = -0.14 + Math.sin(t * 2.6) * 0.07;
      let wingRZ = 0.14 - Math.sin(t * 2.6) * 0.07;
      let wingLY = 0.16;
      let wingRY = -0.16;
      let wingLX = 0;
      let wingRX = 0;

      let footLX = 0, footRX = 0;
      let footLY = -0.70, footRY = -0.70;

      let eyeScaleX = 1, eyeScaleY = blinkScaleY;
      let eyeTiltL = 0, eyeTiltR = 0;
      let gazeX = 0, gazeY = 0;
      let cheekOp = 0.20;
      let mouthMode = "smile"; // 'smile' | 'happy' | 'talk' | 'o' | 'grumpy'
      let targetMouthOpen = 0;

      // Big head tracks cursor expressively while tiny body follows gently!
      if (isMain && (hovered || this.pointer.active) && !dragging && mood !== "dizzy") {
        targetYaw = this.pointer.smoothX * 0.18;
        targetPitch = -this.pointer.smoothY * 0.06;
        targetHeadYaw = this.pointer.smoothX * 0.34;
        targetHeadPitch = -this.pointer.smoothY * 0.20;
        targetHeadRoll = -this.pointer.smoothX * 0.09;
        const maxGazeX = hasMinionTwist ? 0.032 : 0.068;
        const maxGazeY = hasMinionTwist ? 0.026 : 0.048;
        gazeX = this.pointer.smoothX * maxGazeX;
        gazeY = this.pointer.smoothY * maxGazeY;
      }

      if (hovered && mood === "idle" && !dragging) {
        targetY += 0.06;
        targetHeadRoll += 0.12;
        wingRZ = 0.68 + Math.sin(t * 12) * 0.30;
        eyeScaleY = Math.min(eyeScaleY, 0.84);
        cheekOp = 0.56;
        mouthMode = "happy";
        d.crestJiggle = lerp(d.crestJiggle, 0.035, dt * 10);
      }

      if (climb === "left" || climb === "right" || climb === "top") {
        const s = Math.sin(t * 22);
        targetY = 0.04 + Math.abs(s) * 0.07;
        targetRoll = climb === "left" ? -0.22 : (climb === "right" ? 0.22 : s * 0.10);
        targetYaw = climb === "left" ? -0.35 : (climb === "right" ? 0.35 : 0);
        targetHeadPitch = -0.16;
        targetHeadRoll = -targetRoll * 0.35;
        footLX = s * 0.72;
        footRX = -s * 0.72;
        wingLZ = -0.62 + s * 0.24;
        wingRZ = 0.62 - s * 0.24;
      } else if (climb === "perched") {
        targetY = 0.10 + Math.abs(Math.sin(t * 7)) * 0.09;
        targetYaw = 0;
        targetHeadYaw = Math.sin(t * 3.5) * 0.22;
        wingLZ = -0.74;
        wingRZ = 0.74;
        cheekOp = 0.55;
        mouthMode = "happy";
      } else if (dragging && mood !== "dizzy") {
        targetY = 0.05;
        targetRoll = Math.sin(t * 12) * 0.16;
        targetHeadRoll = -Math.sin(t * 12 - 0.5) * 0.22;
        targetYaw = 0;
        targetHeadYaw = 0;
        footLX = Math.sin(t * 20) * 0.55;
        footRX = -Math.sin(t * 20) * 0.55;
        wingLZ = -0.65 + Math.sin(t * 18) * 0.28;
        wingRZ = 0.65 - Math.sin(t * 18) * 0.28;
        eyeScaleX = 1.12;
        eyeScaleY = 1.14;
        mouthMode = "o";
        targetMouthOpen = 0.55;
      } else if (social === "angry") {
        targetYaw = dir === "left" ? -0.38 : 0.38;
        targetHeadYaw = dir === "left" ? -0.18 : 0.18;
        targetPitch = 0.12;
        targetHeadPitch = 0.14;
        targetRoll = Math.sin(t * 42) * 0.10;
        wingLZ = -0.82;
        wingRZ = 0.82;
        eyeScaleY = 0.58;
        eyeTiltL = -0.32;
        eyeTiltR = 0.32;
        cheekOp = 0.08;
        mouthMode = "grumpy";
      } else if (social === "greet") {
        targetYaw = dir === "left" ? -0.22 : 0.22;
        targetHeadYaw = dir === "left" ? -0.12 : 0.12;
        targetHeadRoll = 0.14;
        targetY = Math.abs(Math.sin(t * 10)) * 0.18;
        wingRZ = 0.72 + Math.sin(t * 16) * 0.30;
        eyeScaleY = 0.75;
        cheekOp = 0.58;
        mouthMode = "happy";
      } else if (social === "yield") {
        targetPitch = 0.18;
        targetHeadPitch = 0.26;
        targetY = -0.04;
      } else if (mood === "dizzy") {
        targetYaw = Math.sin(t * 12) * 0.50;
        targetHeadYaw = Math.sin(t * 15) * 0.45;
        targetRoll = Math.sin(t * 14) * 0.20;
        targetHeadRoll = Math.cos(t * 16) * 0.34;
        targetHeadPitch = Math.cos(t * 12) * 0.22;
        footLX = Math.sin(t * 22) * 0.6;
        footRX = -Math.sin(t * 22) * 0.6;
        wingLZ = -0.75 + Math.sin(t * 20) * 0.35;
        wingRZ = 0.75 - Math.sin(t * 20) * 0.35;
        eyeTiltL = t * 10;
        eyeTiltR = -t * 10;
        eyeScaleX = 1.10;
        eyeScaleY = 0.65;
        cheekOp = 0.45;
        mouthMode = "o";
        targetMouthOpen = 0.45;
      } else if (mood === "dance") {
        const ds = (this.state && this.state.danceStyle) || "groove";
        if (ds === "sad") {
          // Türkü / arabesk / slow: zero jumping, unmistakable sad eyes, frown & emotional sigh
          const phase = Math.floor(t / 5.0) % 2;
          const sigh = phase === 1 ? Math.sin(((t % 5.0) / 5.0) * Math.PI) : 0;
          targetY = Math.sin(t * 1.2) * 0.014 - sigh * 0.035;
          targetRoll = Math.sin(t * 0.85) * 0.07;
          targetHeadRoll = Math.sin(t * 0.85) * 0.14;
          targetHeadPitch = 0.20 + Math.sin(t * 1.2) * 0.05 + sigh * 0.12;
          targetHeadYaw = Math.sin(t * 0.55) * 0.16;
          wingLZ = -0.06 + Math.sin(t * 1.2) * 0.03;
          wingRZ = 0.06 - Math.sin(t * 1.2) * 0.03;
          eyeScaleY = Math.min(eyeScaleY, 0.58 - sigh * 0.16);
          eyeTiltL = 0.28;
          eyeTiltR = -0.28;
          gazeY = -0.042;
          cheekOp = 0.14;
          mouthMode = "grumpy";
          targetMouthOpen = 0;
        } else if (ds === "opera") {
          // Opera / classical: dignified orchestra conductor + dramatic vibrato crescendo
          const phase = Math.floor(t / 4.8) % 2;
          const cresc = phase === 1 ? Math.sin(((t % 4.8) / 4.8) * Math.PI) : 0;
          targetY = Math.sin(t * 2.2) * 0.035 + cresc * 0.05;
          targetRoll = Math.sin(t * 1.5) * 0.08;
          targetHeadRoll = -Math.sin(t * 1.5) * 0.10;
          targetHeadPitch = -0.10 - cresc * 0.12 + Math.sin(t * 2.2) * 0.06;
          targetHeadYaw = Math.sin(t * 1.1) * 0.20;
          wingLZ = -0.45 - cresc * 0.65 + Math.sin(t * 2.8) * 0.38;
          wingRZ = 0.45 + cresc * 0.65 + Math.cos(t * 2.8) * 0.38;
          eyeScaleY = Math.min(eyeScaleY, 1.06);
          eyeTiltL = 0.08;
          eyeTiltR = -0.08;
          gazeY = 0.025;
          cheekOp = 0.46;
          mouthMode = "o";
          targetMouthOpen = 0.28 + cresc * 0.28 + Math.abs(Math.sin(t * 6.5)) * 0.14;
        } else if (ds === "chill") {
          // Lo-fi / jazz: dreamy half-closed eyes, smooth swaying & gentle head-nod
          const phase = Math.floor(t / 4.8) % 2;
          targetX = phase === 0 ? Math.sin(t * 1.4) * 0.14 : 0;
          targetY = Math.sin(t * 2.2) * 0.028;
          targetRoll = Math.sin(t * 1.6) * 0.10;
          targetHeadRoll = -Math.sin(t * 1.6) * 0.14;
          targetHeadPitch = phase === 1 ? (0.04 + Math.sin(t * 4.4) * 0.11) : Math.sin(t * 2.2) * 0.04;
          targetYaw = Math.sin(t * 1.0) * 0.14;
          wingLZ = -0.20 + Math.sin(t * 2.2) * 0.16;
          wingRZ = 0.20 - Math.sin(t * 2.2) * 0.16;
          eyeScaleY = Math.min(eyeScaleY, 0.46);
          eyeTiltL = 0.10;
          eyeTiltR = -0.10;
          cheekOp = 0.46;
          mouthMode = "happy";
          targetMouthOpen = 0.05;
        } else if (ds === "swagger") {
          // Phonk / Slowed / Montagem: confident cool swagger strut + heavy beat head-nod!
          const beat = t * 6.8;
          const hop = Math.abs(Math.sin(beat));
          targetPitch = -0.06;
          targetHeadPitch = 0.06 + Math.sin(beat * 2) * 0.14;
          eyeScaleY = Math.min(eyeScaleY, 0.56);
          eyeTiltL = -0.14;
          eyeTiltR = 0.14;
          cheekOp = 0.36;
          mouthMode = "happy";
          targetMouthOpen = 0.08 + hop * 0.10;
          if (walking) {
            targetY = hop * 0.08;
            targetRoll = Math.sin(beat) * 0.16;
            targetYaw = (dir === "left" ? -0.22 : 0.22) + Math.cos(beat) * 0.16;
            targetHeadRoll = -Math.sin(beat) * 0.12;
            footLX = Math.sin(beat) * 0.76;
            footRX = -Math.sin(beat) * 0.76;
            footLY = -0.70 + Math.max(0, Math.cos(beat)) * 0.08;
            footRY = -0.70 + Math.max(0, -Math.cos(beat)) * 0.08;
            wingLZ = -0.28 + Math.sin(beat) * 0.34;
            wingRZ = 0.28 + Math.sin(beat) * 0.34;
            gazeX = dir === "left" ? (hasMinionTwist ? -0.024 : -0.048) : (hasMinionTwist ? 0.024 : 0.048);
          } else {
            targetX = Math.sin(beat * 0.5) * 0.16;
            targetY = hop * 0.05;
            targetRoll = -Math.sin(beat * 0.5) * 0.16;
            targetYaw = Math.sin(beat * 0.5) * 0.28;
            targetHeadRoll = Math.sin(beat * 0.5) * 0.18;
            wingLZ = -0.35 - Math.sin(beat) * 0.24;
            wingRZ = 0.35 + Math.cos(beat) * 0.24;
          }
        } else {
          // Upbeat styles: rich 4-figure choreography cycling every 4.2s with distinct moves & emotions!
          const seqMap = {
            edm:    ["wave", "spin", "robot", "bounce"],
            hiphop: ["slide", "garen", "robot", "bounce", "headbang"],
            rock:   ["headbang", "garen", "wave", "spin", "bounce"],
            latin:  ["shimmy", "spin", "slide", "wave"],
            garen:  ["garen"],
            groove: ["bounce", "slide", "garen", "spin", "wave"],
          };
          const bpmRate = ds === "edm" ? 12.2 : ds === "garen" ? 11.0 : ds === "rock" ? 10.8 : ds === "latin" ? 9.4 : ds === "hiphop" ? 8.4 : 9.6;
          const seq = seqMap[ds] || seqMap.groove;
          const figDur = 4.2;
          const figSlot = Math.floor(t / figDur);
          const fig = seq[figSlot % seq.length];
          const figT = (t % figDur) / figDur;
          const beat = t * bpmRate;
          const hop = Math.abs(Math.sin(beat));

          if (isMain && d._lastDanceFigSlot !== figSlot) {
            d._lastDanceFigSlot = figSlot;
            if (fig === "spin" || fig === "wave" || fig === "garen") {
              const burstColor = fig === "garen" ? 0xfbbf24 : ds === "edm" ? 0x22d3ee : ds === "rock" ? 0xf97316 : ds === "latin" ? 0xfb7185 : ds === "hiphop" ? 0xfacc15 : this.palette.accentHi.getHex();
              this.triggerBurst(burstColor, fig === "garen" ? 10 : 8);
            }
          }

          if (fig === "spin") {
            // Figure 1: Full 360° Twirl + Arms Wide + Joyful Leap!
            const sub = (figT * 2) % 1; // 2 clean 360° spins in the 4.2s slot
            const eased = sub < 0.5 ? 2 * sub * sub : 1 - Math.pow(-2 * sub + 2, 2) / 2;
            danceSpinY = eased * Math.PI * 2;
            targetY = 0.06 + Math.sin(sub * Math.PI) * 0.24;
            targetRoll = Math.sin(sub * Math.PI * 2) * 0.16;
            targetHeadPitch = -0.10;
            wingLZ = -0.95;
            wingRZ = 0.95;
            footLX = Math.sin(beat) * 0.55;
            footRX = -Math.sin(beat) * 0.55;
            eyeScaleX = 1.12;
            eyeScaleY = 1.08;
            cheekOp = 0.68;
            mouthMode = "o";
            targetMouthOpen = 0.42 + Math.sin(sub * Math.PI) * 0.26;
          } else if (fig === "slide") {
            // Figure 2: Moonwalk / Side-to-Side Slide + Swagger Tilt!
            const slideWave = Math.sin(beat * 0.35);
            targetX = slideWave * 0.38;
            targetY = hop * 0.09;
            targetRoll = -slideWave * 0.22;
            targetYaw = slideWave * 0.34;
            targetHeadRoll = slideWave * 0.26;
            targetHeadYaw = -slideWave * 0.24;
            targetHeadPitch = Math.sin(beat) * 0.14;
            wingLZ = -0.30 - Math.sin(beat * 0.5) * 0.55;
            wingRZ = 0.30 + Math.cos(beat * 0.5) * 0.55;
            footLX = Math.sin(beat) * 0.68;
            footRX = -Math.sin(beat) * 0.68;
            eyeScaleY = Math.min(eyeScaleY, 0.70);
            eyeTiltL = -0.10;
            eyeTiltR = 0.10;
            cheekOp = 0.55;
            mouthMode = "happy";
            targetMouthOpen = 0.24 + hop * 0.22;
          } else if (fig === "wave") {
            // Figure 3: Hands Up in the Air + Side-to-Side Party Wave!
            const wv = Math.sin(beat * 0.5);
            targetY = hop * 0.22;
            targetRoll = wv * 0.20;
            targetHeadRoll = -wv * 0.22;
            targetHeadPitch = -0.08 + Math.sin(beat) * 0.12;
            wingLZ = -1.12 + wv * 0.35;
            wingRZ = 1.12 + wv * 0.35;
            footLX = Math.sin(beat) * 0.62;
            footRX = -Math.sin(beat) * 0.62;
            eyeScaleX = 1.12;
            eyeScaleY = Math.min(eyeScaleY, 0.58);
            cheekOp = 0.70;
            mouthMode = "happy";
            targetMouthOpen = 0.40 + hop * 0.30;
          } else if (fig === "headbang") {
            // Figure 4: Rock Headbang + Fierce Intense Eyes + Fist Pump!
            targetY = hop * 0.12;
            targetPitch = Math.sin(beat) * 0.18;
            targetHeadPitch = 0.08 + Math.sin(beat) * 0.42;
            targetHeadRoll = Math.sin(beat * 0.5) * 0.18;
            wingLZ = -0.65 - Math.sin(beat) * 0.48;
            wingRZ = 0.65 + Math.cos(beat) * 0.48;
            footLX = Math.sin(beat * 1.5) * 0.52;
            footRX = -Math.sin(beat * 1.5) * 0.52;
            eyeScaleY = 0.78;
            eyeTiltL = -0.24;
            eyeTiltR = 0.24;
            cheekOp = 0.50;
            mouthMode = "o";
            targetMouthOpen = 0.44 + hop * 0.28;
          } else if (fig === "shimmy") {
            // Figure 5: Salsa / Latin Hip-Shimmy + Fast Torso Twist!
            targetX = Math.sin(beat * 0.5) * 0.22;
            targetY = hop * 0.14;
            targetYaw = Math.sin(beat) * 0.58;
            targetRoll = Math.cos(beat) * 0.18;
            targetHeadYaw = -Math.sin(beat) * 0.32;
            targetHeadRoll = -Math.cos(beat) * 0.20;
            wingLZ = -0.45 - Math.cos(beat) * 0.58;
            wingRZ = 0.45 + Math.sin(beat) * 0.58;
            footLX = Math.sin(beat) * 0.65;
            footRX = -Math.sin(beat) * 0.65;
            eyeScaleX = 1.08;
            eyeScaleY = Math.min(eyeScaleY, 0.72);
            cheekOp = 0.68;
            mouthMode = "happy";
            targetMouthOpen = 0.34 + hop * 0.26;
          } else if (fig === "robot") {
            // Figure 6: Robot Pop & Lock (quantized snappy poses on the beat!)
            const step = Math.floor(beat * 0.5) % 4;
            const poses = [
              { yaw: -0.42, roll: 0.16, hYaw: 0.35, hRoll: -0.22, wL: -1.05, wR: 0.18 },
              { yaw: 0.42,  roll: -0.16, hYaw: -0.35, hRoll: 0.22, wL: -0.18, wR: 1.05 },
              { yaw: 0.0,   roll: 0.22, hYaw: 0.0, hRoll: -0.30, wL: -0.95, wR: 0.95 },
              { yaw: 0.0,   roll: -0.22, hYaw: 0.0, hRoll: 0.30, wL: -0.30, wR: 0.30 },
            ];
            const pose = poses[step];
            targetY = (step % 2) * 0.10;
            targetYaw = pose.yaw;
            targetRoll = pose.roll;
            targetHeadYaw = pose.hYaw;
            targetHeadRoll = pose.hRoll;
            wingLZ = pose.wL;
            wingRZ = pose.wR;
            footLX = step % 2 === 0 ? 0.52 : -0.35;
            footRX = step % 2 === 0 ? -0.35 : 0.52;
            eyeScaleX = 1.06;
            eyeScaleY = 0.88;
            cheekOp = 0.45;
            mouthMode = "o";
            targetMouthOpen = step % 2 === 0 ? 0.32 : 0.10;
          } else if (fig === "garen") {
            // Figure 8: LoL Garen Dance ("Do the Monkey" Johnny Bravo + Demacia Judgment Spin!)
            if (figT < 0.42) {
              // Phase 1: Monkey Pump — sharp alternating fist pumps + confident side sway
              const p = Math.sin(beat * 1.15);
              const sway = Math.sin(beat * 0.575);
              targetX = sway * 0.28;
              targetY = Math.abs(p) * 0.16;
              targetRoll = -sway * 0.24;
              targetYaw = sway * 0.36;
              targetPitch = 0.08 + Math.abs(p) * 0.08;
              targetHeadPitch = Math.sin(beat * 1.15) * 0.22;
              targetHeadRoll = sway * 0.22;
              wingLZ = -0.58 - p * 0.68;
              wingRZ = 0.58 - p * 0.68;
              wingLY = 0.28 + Math.cos(beat * 1.15) * 0.65;
              wingRY = -0.28 + Math.cos(beat * 1.15) * 0.65;
              footLX = p * 0.72;
              footRX = -p * 0.72;
              eyeScaleX = 1.08;
              eyeScaleY = 0.82;
              eyeTiltL = -0.18;
              eyeTiltR = 0.18;
              cheekOp = 0.60;
              mouthMode = "happy";
              targetMouthOpen = 0.30 + Math.abs(p) * 0.24;
            } else if (figT < 0.74) {
              // Phase 2: "Hoo-Ha!" 3 snappy Johnny Bravo flex & chest-puff poses
              const poseIdx = Math.min(2, Math.floor(((figT - 0.42) / 0.32) * 3));
              const poseLocal = (((figT - 0.42) / 0.32) * 3) % 1;
              const snap = Math.sin(poseLocal * Math.PI);
              if (poseIdx === 0) {
                targetX = -0.20;
                targetY = snap * 0.18;
                targetYaw = -0.52;
                targetRoll = 0.20;
                targetPitch = -0.10;
                targetHeadYaw = 0.36;
                wingLZ = -1.20;
                wingRZ = 0.22;
                wingLY = 0.52;
                wingRY = -0.30;
              } else if (poseIdx === 1) {
                targetX = 0.20;
                targetY = snap * 0.18;
                targetYaw = 0.52;
                targetRoll = -0.20;
                targetPitch = -0.10;
                targetHeadYaw = -0.36;
                wingLZ = -0.22;
                wingRZ = 1.20;
                wingLY = 0.30;
                wingRY = -0.52;
              } else {
                // Chest puff / Demacia double-flex!
                targetX = 0;
                targetY = 0.08 + snap * 0.22;
                targetYaw = 0;
                targetRoll = 0;
                targetPitch = -0.20;
                targetHeadPitch = -0.14;
                wingLZ = -1.24;
                wingRZ = 1.24;
                wingLY = 0.44;
                wingRY = -0.44;
              }
              footLX = poseIdx === 0 ? 0.58 : -0.42;
              footRX = poseIdx === 1 ? 0.58 : -0.42;
              eyeScaleX = 1.12;
              eyeScaleY = 0.78;
              eyeTiltL = -0.24;
              eyeTiltR = 0.24;
              cheekOp = 0.68;
              mouthMode = "o";
              targetMouthOpen = 0.45 + snap * 0.30;
            } else {
              // Phase 3: Demacia Judgment (E) — rapid 720° whirlwind spin finish!
              const sp = (figT - 0.74) / 0.26;
              const eased = sp < 0.5 ? 2 * sp * sp : 1 - Math.pow(-2 * sp + 2, 2) / 2;
              danceSpinY = eased * Math.PI * 4;
              targetY = 0.10 + Math.sin(sp * Math.PI) * 0.26;
              targetPitch = 0.06;
              targetRoll = Math.sin(sp * Math.PI * 4) * 0.14;
              wingLZ = -1.28;
              wingRZ = 1.28;
              footLX = Math.sin(beat * 1.6) * 0.55;
              footRX = -Math.sin(beat * 1.6) * 0.55;
              eyeScaleX = 1.14;
              eyeScaleY = 0.84;
              eyeTiltL = -0.22;
              eyeTiltR = 0.22;
              cheekOp = 0.72;
              mouthMode = "o";
              targetMouthOpen = 0.52 + Math.sin(sp * Math.PI) * 0.24;
            }
          } else {
            // Figure 7: Classic Upbeat Bounce & Clap!
            targetY = hop * 0.20;
            targetRoll = Math.sin(beat * 0.5) * 0.20;
            targetHeadRoll = -Math.sin(beat * 0.5) * 0.24;
            targetYaw = Math.sin(beat * 0.5) * 0.28;
            targetHeadPitch = Math.sin(beat) * 0.16;
            wingLZ = -0.42 - Math.abs(Math.sin(beat)) * 0.56;
            wingRZ = 0.42 + Math.abs(Math.sin(beat)) * 0.56;
            wingLY = 0.16 + Math.abs(Math.cos(beat)) * 0.55;
            wingRY = -0.16 - Math.abs(Math.cos(beat)) * 0.55;
            footLX = Math.sin(beat) * 0.60;
            footRX = -Math.sin(beat) * 0.60;
            eyeScaleX = 1.10;
            eyeScaleY = Math.min(eyeScaleY, 0.64);
            cheekOp = 0.64;
            mouthMode = "happy";
            targetMouthOpen = 0.32 + hop * 0.28;
          }
        }
      } else if (mood === "thinking") {
        targetY = 0.05 + Math.sin(t * 3.4) * 0.08;
        targetRoll = Math.sin(t * 2.0) * 0.06;
        targetHeadRoll = Math.sin(t * 2.0) * 0.18;
        targetHeadYaw = Math.sin(t * 1.4) * 0.26;
        targetHeadPitch = -0.06;
        gazeX = Math.sin(t * 2.8) * (hasMinionTwist ? 0.032 : 0.072);
        gazeY = hasMinionTwist ? 0.020 : 0.035;
        wingLZ = -0.22 + Math.sin(t * 3.4) * 0.12;
        wingRZ = 0.22 - Math.sin(t * 3.4) * 0.12;
      } else if (mood === "streaming") {
        targetY = 0.07 + Math.sin(t * 11) * 0.05;
        targetPitch = 0.10;
        targetHeadPitch = 0.08;
        targetHeadYaw = Math.sin(t * 4.5) * 0.18;
        wingLZ = -0.46 + Math.sin(t * 22) * 0.18;
        wingRZ = 0.46 - Math.sin(t * 22) * 0.18;
        eyeScaleY = 1.08;
        mouthMode = "happy";
      } else if (mood === "approval") {
        const u = Math.max(0, Math.min(1, Number(this.state && this.state.approvalUrgency) || 0));
        const pose = (this.state && this.state.approvalPose) || "";
        const isWaving = pose === "wave" || !walking;
        if (!isWaving) {
          // Side-view realistic sprint in movement direction with dust puffs
          const dirSign = dir === "left" ? -1 : 1;
          const runRate = 11.0 + u * 11.5;
          const runPhase = t * runRate;
          targetYaw = dirSign * (Math.PI * 0.44);
          targetPitch = 0.24 + u * 0.12;
          targetRoll = Math.sin(runPhase) * 0.06;
          targetY = Math.abs(Math.sin(runPhase)) * (0.09 + u * 0.11);
          targetHeadYaw = -dirSign * 0.14;
          targetHeadPitch = -0.12;
          targetHeadRoll = Math.sin(runPhase * 2) * 0.04;
          footLX = Math.sin(runPhase) * (0.85 + u * 0.25);
          footRX = -Math.sin(runPhase) * (0.85 + u * 0.25);
          footLY = -0.70 + Math.max(0, Math.cos(runPhase)) * 0.14;
          footRY = -0.70 + Math.max(0, -Math.cos(runPhase)) * 0.14;
          wingLX = -Math.sin(runPhase) * 0.78;
          wingRX = Math.sin(runPhase) * 0.78;
          wingLZ = -0.26;
          wingRZ = 0.26;
          eyeScaleX = 1.06 + u * 0.20;
          eyeScaleY = 1.06 + u * 0.20;
          mouthMode = u < 0.28 ? "happy" : "o";
          targetMouthOpen = u < 0.28 ? 0.22 : (0.38 + u * 0.42);
          if (isMain && this.particles && t >= (d._nextDustAt || 0)) {
            d._nextDustAt = t + (0.12 - u * 0.045);
            this.particles.spawnDust(d.bodyPivot.position.x, targetY, dirSign);
          }
        } else {
          // Stopped in center: face camera, jump and wave urgently!
          const hopRate = 7.2 + u * 5.0;
          const hopAmp = 0.16 + u * 0.14;
          targetY = Math.abs(Math.sin(t * hopRate)) * hopAmp;
          targetYaw = Math.sin(t * 2.4) * 0.08;
          targetPitch = 0;
          targetRoll = Math.sin(t * hopRate * 0.5) * 0.08;
          targetHeadYaw = Math.sin(t * 4.0) * 0.12;
          targetHeadRoll = Math.sin(t * 5.5) * 0.10;
          targetHeadPitch = -0.08;
          wingRZ = 1.25 + Math.sin(t * 15.0) * 0.44;
          wingRX = -0.24;
          wingLZ = -0.45 - Math.sin(t * 7.5) * 0.22;
          eyeScaleX = 1.12 + u * 0.22;
          eyeScaleY = 1.12 + u * 0.22;
          mouthMode = u < 0.28 ? "happy" : "o";
          targetMouthOpen = u < 0.28 ? 0.30 : (0.45 + u * 0.42);
        }
      } else if (mood === "dikte") {
        targetY = 0.04 + Math.sin(t * 5) * 0.045;
        targetYaw = 0;
        targetHeadYaw = 0;
        targetHeadPitch = -0.14;
        targetHeadRoll = 0.08;
        wingLZ = -0.28;
        wingRZ = 0.28;
        eyeScaleX = 1.10;
        eyeScaleY = 1.10;
      } else if (mood === "done") {
        targetY = Math.abs(Math.sin(t * 10)) * 0.19;
        targetYaw = 0;
        targetHeadYaw = 0;
        targetHeadRoll = Math.sin(t * 10) * 0.14;
        wingLZ = -0.82 + Math.sin(t * 16) * 0.24;
        wingRZ = 0.82 - Math.sin(t * 16) * 0.24;
        eyeScaleY = 0.62;
        eyeTiltL = 0.18;
        eyeTiltR = -0.18;
        cheekOp = 0.64;
        mouthMode = "happy";
        targetMouthOpen = 0.55;
      } else if (mood === "error") {
        targetYaw = Math.sin(t * 28) * 0.18;
        targetHeadYaw = Math.sin(t * 32) * 0.28;
        targetHeadRoll = Math.sin(t * 28) * 0.18;
        eyeScaleY = 0.55;
        eyeTiltL = -0.28;
        eyeTiltR = 0.28;
        cheekOp = 0.08;
        mouthMode = "grumpy";
      } else if (mood === "quip") {
        targetYaw = dir === "left" ? -0.10 : 0.10;
        const talkSpeed = speaking ? 13 : 6.5;
        targetY = 0.03 + Math.abs(Math.sin(t * talkSpeed)) * (speaking ? 0.075 : 0.04);
        targetHeadRoll = Math.sin(t * (speaking ? 7.2 : 4.5)) * (speaking ? 0.16 : 0.10);
        targetHeadPitch = speaking ? Math.sin(t * 16) * 0.09 : 0;
        wingLZ = -0.28 - Math.sin(t * talkSpeed) * 0.20;
        wingRZ = 0.28 + Math.sin(t * talkSpeed) * 0.20;
        cheekOp = speaking ? 0.52 : 0.36;
        mouthMode = speaking ? "talk" : "happy";
      } else if (walking) {
        const step = t * 14.0;
        targetY = Math.abs(Math.sin(step)) * 0.095;
        targetPitch = 0.08;
        targetRoll = Math.sin(step) * 0.14;
        // Adorable counter-stabilized big head bob while tiny body waddles!
        targetHeadRoll = -Math.sin(step) * 0.08;
        targetHeadPitch = -0.04 + Math.cos(step * 2) * 0.04;
        footLX = Math.sin(step) * 0.68;
        footRX = -Math.sin(step) * 0.68;
        footLY = -0.70 + Math.max(0, Math.cos(step)) * 0.065;
        footRY = -0.70 + Math.max(0, -Math.cos(step)) * 0.065;
        wingLZ = -0.22 + Math.sin(step) * 0.24;
        wingRZ = 0.22 + Math.sin(step) * 0.24;
        gazeX = dir === "left" ? (hasMinionTwist ? -0.028 : -0.055) : (hasMinionTwist ? 0.028 : 0.055);
      } else {
        // Adorable micro-idle animations focused on the articulated big head!
        if (micro === "tilt") {
          targetHeadRoll = 0.29;
          targetHeadYaw = 0.12;
          targetHeadPitch = -0.05;
          cheekOp = 0.42;
          mouthMode = "happy";
        } else if (micro === "flutter") {
          targetY += 0.07;
          targetHeadPitch = -0.06;
          wingLZ = -0.65 + Math.sin(t * 28) * 0.38;
          wingRZ = 0.65 - Math.sin(t * 28) * 0.38;
          cheekOp = 0.44;
          mouthMode = "happy";
        } else if (micro === "scan") {
          targetHeadYaw = Math.sin(t * 4.2) * 0.46;
          targetHeadRoll = Math.sin(t * 4.2) * 0.08;
          gazeX = Math.sin(t * 4.2) * (hasMinionTwist ? 0.032 : 0.072);
        } else if (micro === "curious_lean") {
          targetPitch = 0.12;
          targetHeadPitch = -0.08;
          targetHeadRoll = 0.24;
          eyeScaleX = 1.08;
          eyeScaleY = 1.12;
          mouthMode = "o";
          targetMouthOpen = 0.32;
        }
      }

      // Overlay Minion Giggle Fit & Surprise Double-Take reactions!
      if (giggling) {
        const gWave = Math.sin(t * 34);
        targetY += Math.abs(gWave) * 0.07;
        targetHeadRoll += gWave * 0.14;
        targetHeadPitch -= 0.07;
        wingLZ = -0.58 - Math.abs(gWave) * 0.25;
        wingRZ = 0.58 + Math.abs(gWave) * 0.25;
        eyeScaleY = Math.min(eyeScaleY, 0.52);
        eyeTiltL = 0.16;
        eyeTiltR = -0.16;
        cheekOp = 0.68;
        mouthMode = "talk";
        targetMouthOpen = Math.max(targetMouthOpen, 0.48 + Math.abs(gWave) * 0.42);
      } else if (surprised) {
        targetHeadPitch -= 0.10;
        targetHeadRoll += 0.16;
        wingLZ = -0.78;
        wingRZ = 0.78;
        eyeScaleX = 1.14;
        eyeScaleY = 1.18;
        mouthMode = "o";
        targetMouthOpen = Math.max(targetMouthOpen, 0.68);
      }

      // Real-time WebAudio Lip-Sync overlay when speaking!
      if (speaking || audioLvl > 0.04) {
        const wave = audioLvl > 0.03 ? audioLvl : (0.30 + Math.abs(Math.sin(t * 22)) * 0.50);
        mouthMode = "talk";
        targetMouthOpen = Math.max(targetMouthOpen, clamp(wave * 1.15, 0.12, 1.0));
        targetHeadPitch += Math.sin(t * 17) * 0.045 * wave;
      }

      const bodyTurnRate = clamp(dt * 9.0, 0, 1);
      const headTurnRate = clamp(dt * 12.0, 0, 1);
      d.yaw = lerp(d.yaw, targetYaw, bodyTurnRate);
      d.pitch = lerp(d.pitch, targetPitch, bodyTurnRate);
      d.roll = lerp(d.roll, targetRoll, bodyTurnRate);

      d.headYaw = lerp(d.headYaw, targetHeadYaw, headTurnRate);
      d.headPitch = lerp(d.headPitch, targetHeadPitch, headTurnRate);
      d.headRoll = lerp(d.headRoll, targetHeadRoll, headTurnRate);

      let trickRotY = 0;
      let trickRotZ = 0;
      if (d.trickTime > 0) {
        d.trickTime += dt;
        const p = clamp(d.trickTime / d.trickDur, 0, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        if (d.trickAxis === "y") trickRotY = eased * Math.PI * 2;
        else trickRotZ = eased * Math.PI * 2;
        if (p >= 1) d.trickTime = 0;
      }

      const finalY = targetY + d.bounceY;
      d.bodyPivot.position.x = lerp(d.bodyPivot.position.x, targetX, clamp(dt * 10, 0, 1));
      d.bodyPivot.position.y = finalY;
      d.bodyPivot.rotation.set(d.pitch, d.yaw + trickRotY + danceSpinY, d.roll + trickRotZ);
      d.bodyPivot.scale.set(1 - sq * 0.45, 1 + sq, 1 - sq * 0.45);
      d.shadow.position.x = d.bodyPivot.position.x;

      // Independent big-head articulation + subtle bouncy follow-through
      d.headPivot.position.y = -0.21 + clamp(d.bounceVel * 0.008, -0.025, 0.035);
      d.headPivot.rotation.set(d.headPitch, d.headYaw, d.headRoll);

      d.crestGroup.position.y = Math.max(0, d.crestJiggle) * 0.14;
      d.crestGroup.rotation.x = Math.max(0, d.crestJiggle) * 0.20;

      d.wingL.rotation.x = lerp(d.wingL.rotation.x, wingLX, clamp(dt * 15, 0, 1));
      d.wingR.rotation.x = lerp(d.wingR.rotation.x, wingRX, clamp(dt * 15, 0, 1));
      d.wingL.rotation.z = lerp(d.wingL.rotation.z, wingLZ, clamp(dt * 15, 0, 1));
      d.wingR.rotation.z = lerp(d.wingR.rotation.z, wingRZ, clamp(dt * 15, 0, 1));
      d.wingL.rotation.y = wingLY;
      d.wingR.rotation.y = wingRY;

      d.footL.rotation.x = lerp(d.footL.rotation.x, footLX, clamp(dt * 16, 0, 1));
      d.footR.rotation.x = lerp(d.footR.rotation.x, footRX, clamp(dt * 16, 0, 1));
      d.footL.position.y = footLY;
      d.footR.position.y = footRY;

      d.eyesGroup.position.x = lerp(d.eyesGroup.position.x, gazeX, clamp(dt * 12, 0, 1));
      d.eyesGroup.position.y = lerp(d.eyesGroup.position.y, 0.025 + gazeY, clamp(dt * 12, 0, 1));
      d.eyeL.scale.set(eyeScaleX, eyeScaleY, 1);
      d.eyeR.scale.set(eyeScaleX, eyeScaleY, 1);
      d.eyeL.rotation.z = eyeTiltL;
      d.eyeR.rotation.z = eyeTiltR;

      // Subtle pupil tracking inside Yellow Minion Owl mode
      if (isYellowMinion) {
        const px = clamp(gazeX * 0.85, -0.035, 0.035);
        const py = clamp(gazeY * 0.85, -0.028, 0.028);
        d.pupilL.position.set(px, py, 0);
        d.pupilR.position.set(px, py, 0);
      }

      d.mats.cheek.opacity = lerp(d.mats.cheek.opacity, cheekOp, clamp(dt * 8, 0, 1));

      // Beak subtle talk pulse (works in ALL 3 designs!)
      const baseBeakScale = hasMinionTwist ? 0.88 : 1.0;
      const talkAmt = speaking || audioLvl > 0.04
        ? (audioLvl > 0.03 ? audioLvl * 0.24 : Math.abs(Math.sin(t * 24)) * 0.24)
        : 0;
      d.beak.scale.setScalar(baseBeakScale * (1 + talkAmt));

      // Animate Expressive Mini Mouth (Hybrid & Yellow Minion modes)
      if (hasMinionTwist) {
        d.mouthOpenSmooth = lerp(d.mouthOpenSmooth, targetMouthOpen, clamp(dt * 20, 0, 1));
        const open = d.mouthOpenSmooth;
        if (open > 0.08) {
          d.smileArc.visible = false;
          d.mouthCavity.visible = true;
          const isO = mouthMode === "o";
          d.mouthCavity.scale.set(
            isO ? (0.68 + open * 0.34) : (0.95 + open * 0.55),
            isO ? (0.72 + open * 0.52) : (0.32 + open * 0.82),
            1
          );
          d.mouthTeeth.visible = !isO && open > 0.24;
          d.mouthTeeth.position.y = 0.012 + open * 0.022;
          d.mouthTongue.visible = open > 0.36;
          d.mouthTongue.position.y = -0.016 - open * 0.020;
        } else {
          d.mouthCavity.visible = false;
          d.mouthTeeth.visible = false;
          d.mouthTongue.visible = false;
          d.smileArc.visible = true;
          if (mouthMode === "grumpy") {
            d.smileArc.scale.set(0.82, -0.75, 1);
            d.smileArc.position.y = -0.008;
          } else if (mouthMode === "happy") {
            d.smileArc.scale.set(1.18, 1.25, 1);
            d.smileArc.position.y = 0.004;
          } else {
            d.smileArc.scale.set(0.95, 0.90, 1);
            d.smileArc.position.y = 0;
          }
        }
      }

      const danceStyle = (this.state && this.state.danceStyle) || "groove";
      const mc = this._resolveMoodColors(mood, social, danceStyle);
      if (isYellowMinion) {
        // Crisp light sclera + 100% theme-colored iris (shifts with mood & music emotion)
        d.mats.eye.color.set(0xfafaf8);
        if (mood === "error" || social === "angry") d.mats.iris.color.set(0xdc2626);
        else if (mood === "dance" && danceStyle === "sad") d.mats.iris.color.set(0x3b82f6);
        else if (mood === "dance" && danceStyle === "opera") d.mats.iris.color.set(0xf59e0b);
        else if (mood === "dance" && danceStyle === "chill") d.mats.iris.color.set(0xa855f7);
        else if (mood === "dance" && danceStyle === "rock") d.mats.iris.color.set(0xef4444);
        else if (mood === "dance" && danceStyle === "edm") d.mats.iris.color.set(0x06b6d4);
        else if (mood === "dance" && danceStyle === "latin") d.mats.iris.color.set(0xf43f5e);
        else if (mood === "dance" && danceStyle === "garen") d.mats.iris.color.set(0x2563eb);
        else if (mood === "dance" && danceStyle === "swagger") d.mats.iris.color.set(0xa855f7);
        else if (mood === "streaming" || mood === "done") d.mats.iris.color.copy(this.palette.core);
        else if (mood === "thinking" || mood === "approval") d.mats.iris.color.copy(this.palette.accentHi);
        else if (social === "greet") d.mats.iris.color.set(0x2563eb);
        else d.mats.iris.color.copy(this.palette.accent);
      } else {
        d.mats.eye.color.set(mc.eye);
      }
      d.mats.core.color.set(mc.core);

      const isCalmDance = mood === "dance" && (danceStyle === "sad" || danceStyle === "chill" || danceStyle === "opera");
      const corePulse =
        mood === "streaming" || (mood === "dance" && !isCalmDance)
          ? 0.72 + Math.abs(Math.sin(t * 14)) * 0.34
          : isCalmDance
          ? 0.78 + Math.sin(t * 2.2) * 0.14
          : mood === "dikte" || mood === "approval"
          ? 0.82 + Math.sin(t * 9) * 0.20
          : 0.90 + Math.sin(t * 3.0) * 0.10;
      d.coreBar.scale.x =
        mood === "streaming" || mood === "dance"
          ? corePulse
          : speaking || audioLvl > 0.04
          ? 0.72 + clamp(audioLvl > 0.03 ? audioLvl * 0.45 : Math.abs(Math.sin(t * 18)) * 0.30, 0, 0.42)
          : corePulse;

      const thrScale = 0.85 + clamp(finalY * 1.4, 0, 0.45);
      d.thruster.scale.setScalar(thrScale);

      if (mc.auraOp > 0.01) {
        d.auraRing.visible = true;
        d.mats.aura.color.set(mc.aura);
        d.mats.aura.opacity = mc.auraOp * (0.72 + Math.sin(t * 6.5) * 0.28);
        d.auraRing.rotation.z = t * (mood === "streaming" ? 4.2 : 1.8);
        d.auraRing.position.y = -0.46 + Math.sin(t * 4) * 0.07;
        const rs = 0.95 + Math.sin(t * 5) * 0.08;
        d.auraRing.scale.set(rs, rs, 1);
      } else {
        d.auraRing.visible = false;
      }

      const lift = clamp(finalY + 0.1, 0, 0.8);
      const shScale = clamp(1.05 - lift * 0.55, 0.48, 1.1);
      d.shadow.scale.set(shScale, 1, shScale);
      d.mats.shadow.opacity = clamp(0.74 - lift * 0.52, 0.2, 0.78);
    },

    _update(dt) {
      const targetPx = this.pointer.active ? this.pointer.x : 0;
      const targetPy = this.pointer.active ? this.pointer.y : 0;
      this.pointer.smoothX = lerp(this.pointer.smoothX, targetPx, clamp(dt * 8, 0, 1));
      this.pointer.smoothY = lerp(this.pointer.smoothY, targetPy, clamp(dt * 8, 0, 1));
      this.smoothAudio = lerp(this.smoothAudio, this.audioLevel, clamp(dt * 24, 0, 1));

      this._animateDrone(this.mainDrone, dt, this.elapsed, true);
      for (const clone of this.clones.values()) {
        this._animateDrone(clone, dt, this.elapsed, false);
      }
      this.particles.update(
        dt,
        this.elapsed,
        this.state.mood === "dizzy"
      );
    },
  };

  global.AgyPet3D = AgyPet3D;
})(window);
