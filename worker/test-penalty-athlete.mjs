import assert from 'node:assert/strict';
import * as THREE from 'three';
import { animatePenaltyAthlete } from '../src/games/penalty-athlete.js';
import { addFootballBootDetails, refinePenaltyLegSkinMaterial, getPenaltyRigMode, resolvePenaltyRigClip } from '../src/games/penalty-rig.js';

assert.equal(getPenaltyRigMode(), 'idle', 'The striker must stand in a natural idle cycle before the penalty.');
assert.equal(getPenaltyRigMode({keeper:true}), 'keeperReady', 'The goalkeeper must begin in a ready stance.');
assert.equal(getPenaltyRigMode({run:1}), 'run', 'The striker must play a run clip during the approach.');
assert.equal(getPenaltyRigMode({kick:.8}), 'kick', 'The strike must select a one-shot action.');
assert.equal(getPenaltyRigMode({celebrate:1}), 'celebrate', 'A goal must select the celebration clip.');
assert.equal(getPenaltyRigMode({dive:.9,run:1,side:-1}), 'diveLeft', 'A left goalkeeper dive must take priority over locomotion.');
assert.equal(getPenaltyRigMode({dive:.9,run:1,side:1}), 'diveRight', 'A right goalkeeper dive must take priority over locomotion.');

const idle={name:'Idle'};
const walk={name:'Walk'};
const ready={name:'GoalkeeperReady'};
const run={name:'Run'};
const soccerKick={name:'ShootFootball'};
const diveLeft={name:'GoalkeeperDiveLeft'};
const diveRight={name:'GoalkeeperDiveRight'};
const cheer={name:'Cheer'};
assert.equal(resolvePenaltyRigClip(new Map([['idle',idle]]),'idle'),idle,'Prefer the natural idle cycle for the stationary striker.');
assert.equal(resolvePenaltyRigClip(new Map([['walk',walk]]),'walk'),walk,'Retain walk clip support as a locomotion fallback.');
assert.equal(resolvePenaltyRigClip(new Map([['goalkeeperready',ready]]),'keeperReady'),ready,'Prefer a goalkeeper ready stance clip.');
assert.equal(resolvePenaltyRigClip(new Map([['run',run]]),'run'),run,'Recognize the run-up clip.');
assert.equal(resolvePenaltyRigClip(new Map([['shootfootball',soccerKick]]),'kick'),soccerKick,'Prefer the dedicated football strike clip.');
assert.equal(resolvePenaltyRigClip(new Map([['goalkeeperdiveleft',diveLeft]]),'diveLeft'),diveLeft,'Recognize a left goalkeeper dive clip.');
assert.equal(resolvePenaltyRigClip(new Map([['goalkeeperdiveright',diveRight]]),'diveRight'),diveRight,'Recognize a right goalkeeper dive clip.');
assert.equal(resolvePenaltyRigClip(new Map([['cheer',cheer]]),'celebrate'),cheer,'Recognize the goal celebration clip.');

const joint=()=>({rotation:{x:0,y:0,z:0}});
function athlete(keeper=false) {
  return {
    position:{y:0},
    userData:{
      keeper,breathPhase:.4,
      torso:{rotation:{x:0,y:0,z:0},scale:{y:1}},
      head:joint(),
      armL:{shoulder:joint(),elbow:joint(),wrist:joint()},
      armR:{shoulder:joint(),elbow:joint(),wrist:joint()},
      legL:{hip:joint(),knee:joint(),ankle:joint()},
      legR:{hip:joint(),knee:joint(),ankle:joint()}
    }
  };
}
function assertFiniteRig(actor,label) {
  const u=actor.userData;
  const values=[
    actor.position.y,u.torso.rotation.x,u.torso.rotation.y,u.torso.rotation.z,u.torso.scale.y,
    u.head.rotation.x,u.head.rotation.y,u.head.rotation.z,
    u.armL.shoulder.rotation.x,u.armL.shoulder.rotation.y,u.armL.shoulder.rotation.z,
    u.armR.shoulder.rotation.x,u.armR.shoulder.rotation.y,u.armR.shoulder.rotation.z,
    u.armL.elbow.rotation.x,u.armR.elbow.rotation.x,
    u.legL.hip.rotation.x,u.legL.hip.rotation.z,u.legR.hip.rotation.x,u.legR.hip.rotation.z,
    u.legL.knee.rotation.x,u.legR.knee.rotation.x,u.legL.ankle.rotation.x,u.legR.ankle.rotation.x
  ];
  assert.ok(values.every(Number.isFinite), label+' pose must not produce NaN or Infinity.');
}
const striker=athlete(false);
animatePenaltyAthlete(striker,1.25);
assertFiniteRig(striker,'Idle striker');
animatePenaltyAthlete(striker,1.5,{run:1,runPhase:Math.PI/2});
assertFiniteRig(striker,'Run-up striker');
assert.notEqual(striker.userData.armL.shoulder.rotation.x,striker.userData.armR.shoulder.rotation.x,'Arms must counter-swing during the run-up.');
animatePenaltyAthlete(striker,1.8,{kick:1,follow:.45});
assertFiniteRig(striker,'Shot striker');
assert.ok(striker.userData.legL.hip.rotation.x < 0,'Striking leg must swing through the ball.');
const keeper=athlete(true);
animatePenaltyAthlete(keeper,2.1,{dive:1,side:1});
assertFiniteRig(keeper,'Goalkeeper dive');
assert.ok(keeper.position.y >= 0,'Goalkeeper dive must not send the root below the pitch.');
console.log('Penalty athlete rig validation passed (idle, run-up, kick, celebration selection and goalkeeper dive).');

// Football boot details must attach to both animated foot bones, not the scene root.
const bootRig = new THREE.Group();
const leftFoot = new THREE.Bone(); leftFoot.name = 'mixamorig:LeftFoot';
const rightFoot = new THREE.Bone(); rightFoot.name = 'mixamorig:RightFoot';
bootRig.add(leftFoot, rightFoot);
assert.equal(addFootballBootDetails(bootRig, false), 2, 'Both striker foot bones must receive boot details.');
for (const foot of [leftFoot, rightFoot]) {
  assert.ok(foot.getObjectByName('PenaltyFootballBootOutsole'), 'Each foot must have an outsole.');
  assert.equal(foot.getObjectsByProperty('name', 'PenaltyFootballBootStud').length, 6, 'Each football boot must have six studs.');
  assert.equal(foot.getObjectsByProperty('name', 'PenaltyFootballBootLace').length, 4, 'Each football boot must have four lace bars.');
}
assert.equal(addFootballBootDetails(bootRig, true), 2, 'Boot decoration must remain idempotent on repeated attachment.');
console.log('Penalty football boot detail validation passed (both feet, outsole, studs, laces and duplicate protection).');

// Leg skin should keep its original texture maps while losing the waxy plastic specular look.
const legSkin = new THREE.MeshPhysicalMaterial({ name: 'Leg_Skin', roughness: 0.28, metalness: 0.12, clearcoat: 0.7, clearcoatRoughness: 0.2 });
const refinedLegSkin = refinePenaltyLegSkinMaterial(legSkin, 'Left_Thigh');
assert.notEqual(refinedLegSkin, legSkin, 'Leg skin material must be cloned, not mutate the shared source.');
assert.equal(refinedLegSkin.roughness, 0.88, 'Leg skin must use a matte, natural roughness response.');
assert.equal(refinedLegSkin.metalness, 0, 'Human skin must not have metallic response.');
assert.equal(refinedLegSkin.clearcoat, 0, 'Leg skin must not have a plastic clearcoat.');
assert.equal(refinePenaltyLegSkinMaterial(legSkin, 'Football_Shorts'), legSkin, 'Clothing must not be mistaken for exposed leg skin.');
for (const clothingName of [
  'Football_Shorts_Mesh',
  'Goalkeeper_Shirt',
  'Goalkeeper_Gloves',
  'Football_Socks',
  'Football_Boots',
  'Training_Uniform_Fabric'
]) {
  assert.equal(
    refinePenaltyLegSkinMaterial(legSkin, clothingName),
    legSkin,
    `Clothing/equipment object "${clothingName}" must retain its original material.`
  );
}
// Standard PBR materials do not expose PhysicalMaterial-only clearcoat fields.
// The helper must still refine their diffuse/metallic response without inventing those fields.
const standardLegSkin = new THREE.MeshStandardMaterial({ name: 'Leg_Skin', roughness: 0.22, metalness: 0.08 });
const refinedStandardLegSkin = refinePenaltyLegSkinMaterial(standardLegSkin, 'Right_Calf');
assert.notEqual(refinedStandardLegSkin, standardLegSkin, 'Standard leg skin must also be cloned.');
assert.equal(refinedStandardLegSkin.roughness, 0.88, 'Standard leg skin must receive matte roughness.');
assert.equal(refinedStandardLegSkin.metalness, 0, 'Standard leg skin must not be metallic.');
assert.equal('clearcoat' in refinedStandardLegSkin, false, 'Standard material must not gain a PhysicalMaterial-only clearcoat property.');
assert.equal(standardLegSkin.roughness, 0.22, 'The source standard material must remain unchanged.');
console.log('Penalty natural leg-skin material validation passed.');
