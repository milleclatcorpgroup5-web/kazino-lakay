import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

// Locally generated CC0 MakeHuman/Ara assets. Each role has its own skinned GLB.
export const PENALTY_PLAYER_MODEL_URLS = Object.freeze({
  shooter: '/models/penalty-shooter.glb',
  keeper: '/models/penalty-keeper.glb'
});

const templatePromises = new Map();

function normalizedClipName(name) {
  return String(name || '')
    .split('|').pop()
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

function measureRig(root) {
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3();
  const meshBounds = new THREE.Box3();
  root.traverse((object) => {
    if (!object.isSkinnedMesh) return;
    object.computeBoundingBox?.();
    if (object.boundingBox) {
      meshBounds.copy(object.boundingBox).applyMatrix4(object.matrixWorld);
      bounds.union(meshBounds);
    }
  });
  if (bounds.isEmpty()) bounds.setFromObject(root);
  const height = bounds.max.y - bounds.min.y;
  if (!Number.isFinite(height) || height < 0.2) {
    throw new Error('The generated humanoid GLB has an invalid height.');
  }
  return { height, minY: bounds.min.y };
}

export async function loadPenaltyRigTemplate(keeper = false) {
  const role = keeper ? 'keeper' : 'shooter';
  if (!templatePromises.has(role)) {
    const promise = (async () => {
      const loader = new GLTFLoader();
      const url = PENALTY_PLAYER_MODEL_URLS[role];
      const assetUrl = new URL(url, document.baseURI);
      const response = await fetch(assetUrl.href, { cache: 'force-cache', credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} while loading ${role} GLB at ${assetUrl.pathname}`);
      }
      const buffer = await response.arrayBuffer();
      const basePath = assetUrl.href.slice(0, assetUrl.href.lastIndexOf('/') + 1);
      const gltf = await new Promise((resolve, reject) => {
        loader.parse(buffer, basePath, resolve, reject);
      });
      if (!gltf.scene || !gltf.animations?.length) {
        throw new Error(`The ${role} GLB is missing its scene or animation clips.`);
      }
      const clips = new Map();
      for (const clip of gltf.animations) {
        const key = normalizedClipName(clip.name);
        if (key && !clips.has(key)) clips.set(key, clip);
      }
      const fit = measureRig(gltf.scene);
      const hasSkin = [];
      gltf.scene.traverse((object) => { if (object.isSkinnedMesh) hasSkin.push(object); });
      if (!hasSkin.length) throw new Error(`The ${role} GLB has no skinned humanoid mesh.`);
      return { scene: gltf.scene, clips, fit, url };
    })().catch((error) => {
      templatePromises.delete(role);
      throw error;
    });
    templatePromises.set(role, promise);
  }
  return templatePromises.get(role);
}

// Refine only the exposed leg-skin materials on the existing skinned GLB.
// Keep the original anatomy, UVs and skin maps; reduce the waxy/plastic response.
export function refinePenaltyLegSkinMaterial(source, objectName = '') {
  const label = `${source?.name || ''} ${objectName}`.toLowerCase().replace(/[^a-z0-9]+/g
  // Mesh/object identity takes precedence over a reused material name.
  // A GLB may share "Leg_Skin" across a mesh whose actual geometry is clothing.
  // Never apply exposed-skin tuning to fabric, footwear or goalkeeper gloves.
  
  // Never apply exposed-skin tuning to fabric, footwear or goalkeeper gloves.
  if (/(shorts?|shirt|jersey|sock|trouser|pants|fabric|cloth|uniform|boot|shoe|glove)/.test(label)) {
    return source;
  }
  if (!/(leg|thigh|calf|shin|knee|lowerlimb|upperlimb)/.test(label) || !/(skin|body|leg|limb|human)/.test(label)) {
    return source;
  }
  const material = source.clone();
  if ('roughness' in material) material.roughness = Math.max(Number(material.roughness) || 0, 0.88);
  if ('metalness' in material) material.metalness = 0;
  if ('clearcoat' in material) material.clearcoat = 0;
  if ('clearcoatRoughness' in material) material.clearcoatRoughness = 1;
  if ('specularIntensity' in material) material.specularIntensity = Math.min(Number(material.specularIntensity) || 0.12, 0.16);
  if ('ior' in material) material.ior = 1.38;
  if ('envMapIntensity' in material) material.envMapIntensity = Math.min(Number(material.envMapIntensity) || 0.5, 0.55);
  material.needsUpdate = true;
  return material;
}

function recolorMaterial(source, objectName, kit, keeper) {
  const target = source.clone();
  const label = `${source.name || ''} ${objectName || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const set = (value) => { if (value && target.color) target.color.set(value); };

  if (/football_shirt|uniform_shirt|shirt|jersey|top/.test(label)) {
    set(kit.shirt || (keeper ? '#2a63cf' : '#b3122c'));
  } else if (/short|bottom|trouser/.test(label)) {
    set(kit.shorts || (keeper ? '#1b46a0' : '#b3122c'));
  } else if (/sock/.test(label)) {
    set(kit.socks || (keeper ? '#2a63cf' : '#b3122c'));
  } else if (/shoe|boot/.test(label)) {
    set(kit.boots || '#15181d');
  } else if (/glove/.test(label)) {
    set(kit.gloves || '#e8e8e8');
  }

  // Preserve Ara's photo-based skin and fabric maps. Only adjust roughness enough
  // to avoid a wet/plastic specular response on skin and cloth.
  if ('roughness' in target) target.roughness = Math.max(Number(target.roughness) || 0, 0.78);
  if ('metalness' in target) target.metalness = Math.min(Number(target.metalness) || 0, 0.02);
  return target;
}

function makeBackDecal(name, number) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 512);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,.42)';
  ctx.shadowBlur = 8;

  const surname = String(name || 'PLAYER').toUpperCase().slice(0, 18);
  const radius = 152;
  const spacing = surname.length > 11 ? 0.085 : 0.105;
  const start = -Math.PI / 2 - ((surname.length - 1) * spacing) / 2;
  ctx.font = '800 36px Arial';
  for (let i = 0; i < surname.length; i++) {
    const angle = start + i * spacing;
    ctx.save();
    ctx.translate(256 + Math.cos(angle) * radius, 118 + Math.sin(angle) * radius);
    ctx.rotate(angle + Math.PI / 2);
    ctx.fillText(surname[i], 0, 0);
    ctx.restore();
  }
  ctx.font = '900 250px Arial';
  ctx.fillText(String(number ?? 10).slice(0, 2), 256, 326);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function addBackDecal(rig, actor) {
  const map = makeBackDecal(actor.userData.name, actor.userData.number);
  if (!map) return;
  const material = new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2
  });
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.43), material);
  decal.name = 'PenaltyPlayerBackNameAndNumber';
  decal.position.set(0, 1.30, -0.151);
  decal.rotation.y = Math.PI;
  decal.renderOrder = 5;
  rig.add(decal);
}

function hideProceduralBody(actor) {
  for (const child of actor.children) child.visible = false;
}

// Adds football-specific outsole, studs and lace details to the existing GLB boots.
// These details are parented to the humanoid foot bones, so they follow every animation.
export function addFootballBootDetails(rig, keeper = false) {
  const footBones = new Map();
  rig?.traverse?.((node) => {
    if (!node.isBone) return;
    const key = normalizedClipName(node.name);
    if (key.endsWith('leftfoot')) footBones.set('left', node);
    if (key.endsWith('rightfoot')) footBones.set('right', node);
  });

  const trim = new THREE.MeshStandardMaterial({
    color: keeper ? '#18c9dc' : '#d5b45b', roughness: 0.62, metalness: 0.08
  });
  const outsole = new THREE.MeshStandardMaterial({
    color: '#171b21', roughness: 0.86, metalness: 0.02
  });
  const lace = new THREE.MeshStandardMaterial({
    color: '#e8e9e5', roughness: 0.78, metalness: 0
  });

  for (const [side, bone] of footBones) {
    if (bone.getObjectByName('PenaltyFootballBootDetail')) continue;
    const detail = new THREE.Group();
    detail.name = 'PenaltyFootballBootDetail';

    // A thin, dark outsole sits under the existing shoe rather than replacing it.
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.014, 0.225), outsole);
    sole.name = 'PenaltyFootballBootOutsole';
    sole.position.set(0, -0.066, 0.045);
    detail.add(sole);

    // Six short moulded studs provide the unmistakable football-boot profile.
    for (const x of [-0.034, 0, 0.034]) {
      for (const z of [-0.025, 0.055]) {
        const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.025, 10), trim);
        stud.name = 'PenaltyFootballBootStud';
        stud.position.set(x, -0.085, z);
        detail.add(stud);
      }
    }

    // Fine raised lace bars and a small heel accent add detail without changing the shoe silhouette.
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.047, 0.004, 0.008), lace);
      bar.name = 'PenaltyFootballBootLace';
      bar.position.set(0, 0.045, -0.005 + i * 0.025);
      detail.add(bar);
    }
    const heel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.008, 0.018), trim);
    heel.name = 'PenaltyFootballBootHeelAccent';
    heel.position.set(0, -0.054, -0.065);
    detail.add(heel);

    detail.traverse((part) => {
      if (!part.isMesh) return;
      part.castShadow = true;
      part.receiveShadow = true;
    });
    bone.add(detail);
  }
  return footBones.size;
}

export async function attachPenaltyRig(actor, { isActive = () => true } = {}) {
  if (!actor?.userData || actor.userData.rigRoot) return false;
  const keeper = Boolean(actor.userData.keeper);
  try {
    const template = await loadPenaltyRigTemplate(keeper);
    if (!isActive() || actor.userData.rigRoot) return false;

    const rig = SkeletonUtils.clone(template.scene);
    rig.name = keeper ? 'PenaltyGoalkeeperGLB' : 'PenaltyShooterGLB';
    const targetHeight = Number(actor.userData.targetHeight) || (keeper ? 1.90 : 1.70);
    const outerScale = Math.max(0.0001, Number(actor.scale.y) || 1);
    const rigScale = targetHeight / (template.fit.height * outerScale);
    rig.scale.setScalar(rigScale);
    rig.position.y = -template.fit.minY * rigScale;

    rig.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
      if (object.isSkinnedMesh) object.frustumCulled = false;
      const kit = actor.userData.kit || {};
      object.material = Array.isArray(object.material)
        ? object.material.map((entry) => refinePenaltyLegSkinMaterial(recolorMaterial(entry, object.name, kit, keeper), object.name))
        : refinePenaltyLegSkinMaterial(recolorMaterial(object.material, object.name, kit, keeper), object.name);
    });

    hideProceduralBody(actor);
    actor.add(rig);
    const decoratedFeet = addFootballBootDetails(rig, keeper);
    if (decoratedFeet < 2) console.warn(`[Penalty Lakay] ${keeper ? 'Goalkeeper' : 'Striker'} GLB exposes only ${decoratedFeet}/2 foot bones; boot details were applied where possible.`);

    const mixer = new THREE.AnimationMixer(rig);
    actor.userData.rigRoot = rig;
    actor.userData.rigMixer = mixer;
    actor.userData.rigClips = template.clips;
    actor.userData.rigActions = new Map();
    actor.userData.rigActiveAction = null;
    actor.userData.rigActiveMode = null;
    actor.userData.rigModelUrl = template.url;
    addBackDecal(rig, actor);
    return true;
  } catch (error) {
    actor.userData.rigUnavailable = true;
    actor.userData.rigError = error?.message || 'Unknown GLB loading error';
    console.error(`[Penalty Lakay] Required realistic ${keeper ? 'goalkeeper' : 'shooter'} GLB could not load.`, error);
    return false;
  }
}

export function getPenaltyRigMode({ run = 0, kick = 0, dive = 0, side = 0, keeper = false, celebrate = 0 } = {}) {
  if (dive > 0.2) return side < 0 ? 'diveLeft' : 'diveRight';
  if (kick > 0.32) return 'kick';
  if (celebrate > 0.2) return 'celebrate';
  if (run > 0.12) return 'run';
  return keeper ? 'keeperReady' : 'idle';
}

const RIG_CLIP_PREFERENCES = Object.freeze({
  idle: ['idle'],
  walk: ['walk', 'idle'],
  keeperReady: ['keeperready', 'goalkeeperready', 'crouch', 'idle'],
  run: ['run', 'walk'],
  kick: ['soccershoot', 'shootfootball', 'kickfront', 'run'],
  diveLeft: ['keeperdiveleft', 'keeperlowdiveleft', 'goalkeeperdiveleft', 'dodgeleft', 'rollforward', 'fall'],
  diveRight: ['keeperdiveright', 'keeperlowdiveright', 'goalkeeperdiveright', 'dodgeright', 'rollforward', 'fall'],
  celebrate: ['siucelebration', 'cheer']
});

export function resolvePenaltyRigClip(clips, mode) {
  if (!(clips instanceof Map)) return null;
  for (const key of (RIG_CLIP_PREFERENCES[mode] || [])) {
    const clip = clips.get(key);
    if (clip) return clip;
  }
  return null;
}

export function playPenaltyRigClip(actor, clipName, { loop = false, fade = 0.14 } = {}) {
  const data = actor?.userData;
  if (!data?.rigMixer || !data?.rigClips) return false;
  const key = normalizedClipName(clipName);
  const clip = data.rigClips.get(key);
  if (!clip) return false;
  const action = data.rigMixer.clipAction(clip);
  action.reset();
  action.enabled = true;
  action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
  action.clampWhenFinished = !loop;
  if (data.rigActiveAction && data.rigActiveAction !== action) data.rigActiveAction.fadeOut(fade);
  action.fadeIn(fade).play();
  data.rigActiveAction = action;
  data.rigActiveMode = key;
  return true;
}

export function updatePenaltyRigAnimation(actor, delta, pose = {}) {
  const data = actor?.userData;
  if (!data?.rigMixer || !data?.rigClips) return;
  const mode = getPenaltyRigMode({ ...pose, keeper: Boolean(data.keeper) });
  const clip = resolvePenaltyRigClip(data.rigClips, mode);
  if (clip) {
    let action = data.rigActions.get(clip.name);
    if (!action) {
      action = data.rigMixer.clipAction(clip);
      data.rigActions.set(clip.name, action);
    }
    if (data.rigActiveAction !== action || data.rigActiveMode !== mode) {
      const oneShot = mode === 'kick' || mode === 'diveLeft' || mode === 'diveRight';
      action.reset();
      action.enabled = true;
      action.setLoop(oneShot ? THREE.LoopOnce : THREE.LoopRepeat, oneShot ? 1 : Infinity);
      action.clampWhenFinished = oneShot;
      if (data.rigActiveAction && data.rigActiveAction !== action) data.rigActiveAction.fadeOut(0.14);
      action.fadeIn(0.16).play();
      data.rigActiveAction = action;
      data.rigActiveMode = mode;
    }
    action.timeScale = mode === 'run' ? 1.04 : 1;
  }
  data.rigMixer.update(Math.max(0, Math.min(0.05, Number(delta) || 0)));
}
