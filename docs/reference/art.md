# Art guide

## Model files

One GLB per thing at `public/models/{kind}/{id}.glb`, compressed with
[gltfpack](https://meshoptimizer.org/gltf/) (`-cc -tc -tq 8 -kn -km`).

- Meters, standing on the ground at the origin. Units face +X.
- Three meshes for three levels of detail, sharing one material.
- Color texture: where the alpha channel is dark, the owner's color replaces the paint.
- Normal texture.
- Surface texture: glow in red, roughness in green, metalness in blue.
- Soldiers and mechs have a skeleton with the clips `idle`, `walk`, `run`, `shoot`,
  `attack` or `work`, and `death`.
  Their walking speeds are in `src/data/clipSpeeds.json`: measure them again after
  changing a clip.
- Creatures have none. `gait` in `src/data/models.ts` says where their legs, wings,
  tentacles and tails are, and the graphics card moves them.

Add the thing to `src/data/models.ts`, its measured size to `src/data/modelSizes.json`
and a picture for buttons to `public/icons/{id}.webp`. `tests/rendering/models.test.ts`
says what is missing.

| Thing             | Triangles at the closest level |
| ----------------- | ------------------------------ |
| Soldier           | 9,000 to 11,000                |
| Vehicle, aircraft | 8,000 to 12,000                |
| Creature          | 7,000 to 13,000                |
| Capital ship      | 16,000                         |
| Building          | 7,000 to 16,000                |
| Tree              | 9,000 to 30,000 with leaves    |
| Rock, debris      | 2,500 to 5,000                 |

## Interface

The console and the windows of a match are painted, one set per race, in `public/ui`.
The console has openings at fixed places: `src/components/game/console/layout.ts` has
their positions, and new paintings have to match them. It comes in three parts, of which
only the middle one is stretched on wide screens.

Orders, abilities and research have pictures in `public/icons/commands`. `GameIcon` says
which one belongs to what, and `tests/components/icons.test.ts` whether one is missing.

## Ground textures

`public/textures/ground/{biome}_color.ktx2` and `{biome}_normal.ktx2` are arrays with
the layers ground, patches, slope, cliff and platform, 1024 pixels wide. Color has the
height in its alpha channel, normal has the roughness.

```
basisu -ktx2 -uastc -uastc_rdo_l 3 -mipmap -tex_type 2darray -y_flip \
  -output_file grassland_color.ktx2 -file ground.png -file patches.png ...
```

Add `-linear` for the normals.

## Machines and weapons

Turrets, dishes and wheels are parts of one mesh, told apart by where they are (`machine` in
`src/data/models.ts`). No triangle may belong to two parts, in any level of detail, or it
stretches: `tests/rendering/models.test.ts` checks every file. `src/data/muzzles.ts` has the
end of every weapon. The simulation lets shots start in the middle of whoever shoots, and
`CombatEffects` draws them from there.

## Where everything comes from

| What                                 | Made with                                                    | License                   |
| ------------------------------------ | ------------------------------------------------------------ | ------------------------- |
| Concept pictures, key art, interface | FLUX.2 klein 4B                                              | Apache 2.0                |
| Models, from the pictures            | Pixal3D, then finished in Blender                            | MIT                       |
| Machines, buildings of the Dominion  | Built by a script in Blender, after the same pictures        | our own                   |
| Skeletons                            | [SkinTokens](https://github.com/VAST-AI-Research/SkinTokens) | MIT                       |
| Motion clips                         | [NVIDIA Kimodo](https://github.com/nv-tlabs/kimodo)          | NVIDIA Open Model License |
| Ground scans                         | [ambientCG](https://ambientcg.com)                           | CC0                       |
