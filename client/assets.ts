import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { PEOPLE } from '../shared/people';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const PROPS = [
  'steel_frame_shelves_01', 'steel_frame_shelves_03', 'barrel_03', 'plastic_crate_02', 'cardboard_box_01',
  'industrial_pastic_container', 'hand_truck', 'metal_tool_chest', 'WetFloorSign_01', 'power_box_01', 'korean_fire_extinguisher_01',
  'chemistry_set', 'metal_office_desk', 'portable_generator',
  'clipboard', 'trashbag', 'propane_tank', 'security_camera_01', 'classic_laptop', 'rubber_duck_toy',
  'wooden_crate_02', 'old_tyre', 'utility_box_01', 'cement_bag', 'gummy', 'van',
  'covered_car', 'street_lamp_01', 'street_lamp_02', 'fire_hydrant', 'metal_trash_can', 'exterior_aircon_unit', 'utility_box_02',
  'water_manhole_cover', 'rollershutter_door', 'modular_street_seating',
] as const;
export type PropName = (typeof PROPS)[number];
const TEXTURES = ['concrete_floor_worn_001', 'concrete_wall_008', 'corrugated_iron_02', 'painted_metal_shutter', 'rusty_painted_metal', 'blue_metal_plate',
  'asphalt_02', 'concrete_pavement', 'brick_wall_006', 'factory_brick', 'painted_plaster_wall', 'dark_brick_wall', 'beige_wall_001', 'grey_plaster', 'leafy_grass'] as const;
export type TexName = (typeof TEXTURES)[number];
export interface PbrSet { map: THREE.Texture; normalMap: THREE.Texture; arm: THREE.Texture }

export interface Assets { worker: GLTF; people: GLTF[]; props: Map<PropName, GLTF>; tex: Map<TexName, PbrSet>; env: THREE.Texture }

export async function loadAssets(progress: (k: number) => void): Promise<Assets> {
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), tl = new THREE.TextureLoader(), hl = new HDRLoader();
  const total = 1 + PEOPLE.length + PROPS.length + TEXTURES.length * 3 + 1;
  let done = 0;
  const track = async <T>(p: Promise<T>) => { const v = await p; progress(++done / total); return v; };
  const tex = async (n: string, kind: string) => {
    const t = await track(tl.loadAsync(`./assets/textures/${n}_${kind}.webp`));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (kind === 'diff') t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const model = (n: string) => track(gltf.loadAsync(`./assets/models/${n}.glb`));
  const hdr = async (n: string) => { const t = await track(hl.loadAsync(`./assets/hdri/${n}.hdr`)); t.mapping = THREE.EquirectangularReflectionMapping; return t; };

  const [worker, people, props, sets, env] = await Promise.all([
    model('worker'),
    Promise.all(PEOPLE.map((n) => model(`people/${n}`))),
    Promise.all(PROPS.map(async (n) => [n, await model(n)] as const)),
    Promise.all(TEXTURES.map(async (n) => {
      const [map, normalMap, arm] = await Promise.all([tex(n, 'diff'), tex(n, 'nor'), tex(n, 'arm')]);
      return [n, { map, normalMap, arm }] as const;
    })),
    hdr('empty_warehouse_01'),
  ]);
  return { worker, people, props: new Map(props), tex: new Map(sets), env };
}
