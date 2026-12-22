# VOIDSTRIKE Terrain Textures Guide

This document details all terrain textures required for VOIDSTRIKE's biome system, with AI generation prompts and technical specifications.

---

## Technical Requirements

### File Format & Location
- **Format:** WebP, 1024x1024 (`node -e "require('sharp')('in.png').webp({quality:82}).toFile('out.webp')"`)
- **Location:** `/public/textures/terrain/`
- **Naming:** `{material}_{type}.webp` (e.g., `sand_diffuse.webp`)

### Texture Types (PBR Workflow)
| Type | Description | Format |
|------|-------------|--------|
| `*_diffuse.webp` | Albedo/color map | RGB |
| `*_normal.webp` | Normal map (OpenGL style, Y+ up) | RGB |
| `*_roughness.webp` | Roughness map (white=rough, black=smooth) | Grayscale |

### Specifications
| Property | Requirement |
|----------|-------------|
| Resolution | 1024x1024 (preferred), 512x512 (acceptable) |
| Seamless | **Required** - must tile seamlessly |
| Format | WebP, 8-bit per channel |
| Color space | sRGB for diffuse, Linear for others |

---

## AI Generation Tool

**Recommended:** [Polycam AI Texture Generator](https://poly.cam/tools/ai-texture-generator)

### Polycam Output Mapping
| Polycam Output | Our Naming |
|----------------|------------|
| albedo | `*_diffuse.webp` |
| normal | `*_normal.webp` |
| roughness | `*_roughness.webp` |

---

## Existing Textures (Grassland Base)

Location: `/public/textures/terrain/`

### ✅ Grass Textures
| File | Size | Status |
|------|------|--------|
| `grass_diffuse.webp` | 2.2 MB | ✅ Complete |
| `grass_normal.webp` | 2.5 MB | ✅ Complete |
| `grass_roughness.webp` | 534 KB | ✅ Complete |
| `grass_displacement.webp` | 430 KB | ✅ Complete |

### ✅ Dirt Textures
| File | Size | Status |
|------|------|--------|
| `dirt_diffuse.webp` | 2.2 MB | ✅ Complete |
| `dirt_normal.webp` | 2.2 MB | ✅ Complete |
| `dirt_roughness.webp` | 572 KB | ✅ Complete |
| `dirt_displacement.webp` | 198 KB | ✅ Complete |

### ✅ Rock Textures
| File | Size | Status |
|------|------|--------|
| `rock_diffuse.webp` | 2.2 MB | ✅ Complete |
| `rock_normal.webp` | 2.2 MB | ✅ Complete |
| `rock_roughness.webp` | 549 KB | ✅ Complete |
| `rock_displacement.webp` | 263 KB | ✅ Complete |

### ✅ Cliff Textures
| File | Size | Status |
|------|------|--------|
| `cliff_diffuse.webp` | 2.2 MB | ✅ Complete |
| `cliff_normal.webp` | 2.2 MB | ✅ Complete |
| `cliff_roughness.webp` | 594 KB | ✅ Complete |
| `cliff_displacement.webp` | 247 KB | ✅ Complete |

---

## Missing Biome Textures

The terrain shader uses 4 texture slots that blend based on slope and elevation:
- **Ground** (flat areas, buildable)
- **Dirt** (paths, trampled areas)
- **Rock** (rocky terrain, slopes)
- **Cliff** (steep cliffs, walls)

Each biome needs its own set of 4 materials × 4 texture types = **16 textures per biome**.

---

## Desert Biome Textures

### Sand Ground
**Files:** `sand_diffuse.webp`, `sand_normal.webp`, `sand_roughness.webp`, `sand_displacement.webp`

**AI Prompt:**
```
Seamless sandy desert ground texture, fine golden-tan sand with subtle
wind ripples, scattered small pebbles, arid wasteland floor, natural
sand dune surface, warm beige-yellow tones, realistic PBR material,
tileable 1024x1024, top-down view
```

### Desert Dirt
**Files:** `desert_dirt_diffuse.webp`, `desert_dirt_normal.webp`, `desert_dirt_roughness.webp`, `desert_dirt_displacement.webp`

**AI Prompt:**
```
Seamless cracked dry desert soil texture, parched earth with crack
patterns, dusty brown-tan color, dried mud surface, arid terrain floor,
subtle sand particles, realistic PBR material, tileable 1024x1024,
top-down view
```

### Sandstone Rock
**Files:** `sandstone_diffuse.webp`, `sandstone_normal.webp`, `sandstone_roughness.webp`, `sandstone_displacement.webp`

**AI Prompt:**
```
Seamless sandstone rock texture, layered sedimentary rock surface,
orange-tan striations, desert canyon wall material, weathered stone
with natural erosion patterns, warm earth tones, realistic PBR
material, tileable 1024x1024
```

### Desert Cliff
**Files:** `desert_cliff_diffuse.webp`, `desert_cliff_normal.webp`, `desert_cliff_roughness.webp`, `desert_cliff_displacement.webp`

**AI Prompt:**
```
Seamless desert cliff face texture, steep rocky canyon wall, layered
sandstone and limestone, dramatic erosion patterns, red-brown-tan
coloring, rugged terrain surface, realistic PBR material, tileable
1024x1024
```

---

## Frozen Biome Textures

### Snow Ground
**Files:** `snow_diffuse.webp`, `snow_normal.webp`, `snow_roughness.webp`, `snow_displacement.webp`

**AI Prompt:**
```
Seamless snow ground texture, fresh powder snow surface, white with
subtle blue shadows, crystalline sparkle texture, soft undulating
snow drifts, winter terrain floor, realistic PBR material, tileable
1024x1024, top-down view
```

### Frozen Dirt (Permafrost)
**Files:** `permafrost_diffuse.webp`, `permafrost_normal.webp`, `permafrost_roughness.webp`, `permafrost_displacement.webp`

**AI Prompt:**
```
Seamless frozen tundra ground texture, icy permafrost soil, patches
of ice and frozen dirt, gray-blue-brown tones, cracked frozen earth,
arctic terrain surface, realistic PBR material, tileable 1024x1024,
top-down view
```

### Ice Rock
**Files:** `ice_rock_diffuse.webp`, `ice_rock_normal.webp`, `ice_rock_roughness.webp`, `ice_rock_displacement.webp`

**AI Prompt:**
```
Seamless icy rock texture, frozen stone with ice crystals, blue-white
glacial ice patches on gray rock, frost-covered surface, arctic cliff
material, translucent ice elements, realistic PBR material, tileable
1024x1024
```

### Ice Cliff
**Files:** `ice_cliff_diffuse.webp`, `ice_cliff_normal.webp`, `ice_cliff_roughness.webp`, `ice_cliff_displacement.webp`

**AI Prompt:**
```
Seamless glacier cliff texture, sheer ice wall surface, blue-white
translucent ice, frozen waterfall elements, dramatic ice formations,
arctic cliff face, crystalline structure, realistic PBR material,
tileable 1024x1024
```

---

## Volcanic Biome Textures

### Ash Ground
**Files:** `ash_diffuse.webp`, `ash_normal.webp`, `ash_roughness.webp`, `ash_displacement.webp`

**AI Prompt:**
```
Seamless volcanic ash ground texture, dark charcoal-gray powdery ash,
scattered black volcanic rocks, burnt terrain surface, subtle ember
glow cracks, apocalyptic wasteland floor, realistic PBR material,
tileable 1024x1024, top-down view
```

### Scorched Earth
**Files:** `scorched_diffuse.webp`, `scorched_normal.webp`, `scorched_roughness.webp`, `scorched_displacement.webp`

**AI Prompt:**
```
Seamless scorched earth texture, burnt cracked ground, black and
dark red charred soil, heat-damaged terrain, cooling lava cracks
with orange glow, volcanic wasteland path, realistic PBR material,
tileable 1024x1024, top-down view
```

### Basalt Rock
**Files:** `basalt_diffuse.webp`, `basalt_normal.webp`, `basalt_roughness.webp`, `basalt_displacement.webp`

**AI Prompt:**
```
Seamless volcanic basalt rock texture, dark gray-black ignite rock,
hexagonal columnar jointing patterns, rough porous lava stone surface,
volcanic terrain material, realistic PBR material, tileable 1024x1024
```

### Volcanic Cliff
**Files:** `volcanic_cliff_diffuse.webp`, `volcanic_cliff_normal.webp`, `volcanic_cliff_roughness.webp`, `volcanic_cliff_displacement.webp`

**AI Prompt:**
```
Seamless volcanic cliff texture, jagged lava rock cliff face, black
basalt with orange lava veins, glowing magma cracks, hellish terrain
wall, dramatic volcanic formations, realistic PBR material, tileable
1024x1024
```

---

## Void Biome Textures

### Void Ground
**Files:** `void_ground_diffuse.webp`, `void_ground_normal.webp`, `void_ground_roughness.webp`, `void_ground_displacement.webp`

**AI Prompt:**
```
Seamless alien void ground texture, dark purple-black alien terrain,
glowing cyan energy veins, otherworldly crystalline surface, sci-fi
alien planet floor, bioluminescent patterns, ethereal cosmic material,
realistic PBR material, tileable 1024x1024, top-down view
```

### Void Dirt
**Files:** `void_dirt_diffuse.webp`, `void_dirt_normal.webp`, `void_dirt_roughness.webp`, `void_dirt_displacement.webp`

**AI Prompt:**
```
Seamless alien corrupted soil texture, dark purple organic matter,
strange alien growth patterns, glowing spore patches, void-touched
earth, cosmic corruption spreading, sci-fi terrain path, realistic
PBR material, tileable 1024x1024, top-down view
```

### Void Rock
**Files:** `void_rock_diffuse.webp`, `void_rock_normal.webp`, `void_rock_roughness.webp`, `void_rock_displacement.webp`

**AI Prompt:**
```
Seamless alien void crystal rock texture, dark purple crystalline
formations, glowing blue-cyan energy cores, otherworldly mineral
surface, sci-fi alien rock material, ethereal cosmic stone, realistic
PBR material, tileable 1024x1024
```

### Void Cliff
**Files:** `void_cliff_diffuse.webp`, `void_cliff_normal.webp`, `void_cliff_roughness.webp`, `void_cliff_displacement.webp`

**AI Prompt:**
```
Seamless alien void cliff texture, towering purple-black alien cliff
face, massive glowing crystal formations, energy conduits running
through rock, cosmic void architecture, otherworldly terrain wall,
realistic PBR material, tileable 1024x1024
```

---

## Jungle Biome Textures

### Jungle Floor
**Files:** `jungle_floor_diffuse.webp`, `jungle_floor_normal.webp`, `jungle_floor_roughness.webp`, `jungle_floor_displacement.webp`

**AI Prompt:**
```
Seamless jungle forest floor texture, dark rich soil with fallen
leaves, moss patches, small ferns and undergrowth, tropical rainforest
ground, humid forest floor, deep green-brown tones, realistic PBR
material, tileable 1024x1024, top-down view
```

### Mud
**Files:** `mud_diffuse.webp`, `mud_normal.webp`, `mud_roughness.webp`, `mud_displacement.webp`

**AI Prompt:**
```
Seamless wet jungle mud texture, dark brown muddy terrain, water
pooling in tracks, swamp-like wet soil, tropical rainforest path,
humid sticky mud surface, realistic PBR material, tileable 1024x1024,
top-down view
```

### Mossy Rock
**Files:** `mossy_rock_diffuse.webp`, `mossy_rock_normal.webp`, `mossy_rock_roughness.webp`, `mossy_rock_displacement.webp`

**AI Prompt:**
```
Seamless moss-covered rock texture, gray stone with thick green moss
growth, jungle boulder surface, humid rainforest rock, lichen and
moss patterns, weathered tropical stone, realistic PBR material,
tileable 1024x1024
```

### Jungle Cliff
**Files:** `jungle_cliff_diffuse.webp`, `jungle_cliff_normal.webp`, `jungle_cliff_roughness.webp`, `jungle_cliff_displacement.webp`

**AI Prompt:**
```
Seamless jungle cliff texture, steep tropical rock face, hanging
vines and moss, waterfall-worn stone, lush green growth on gray
rock, rainforest terrain wall, humid overgrown cliff, realistic
PBR material, tileable 1024x1024
```

---

## Texture Checklist

### Grassland (Base) - ✅ COMPLETE
- [x] grass_diffuse.webp, grass_normal.webp, grass_roughness.webp, grass_displacement.webp
- [x] dirt_diffuse.webp, dirt_normal.webp, dirt_roughness.webp, dirt_displacement.webp
- [x] rock_diffuse.webp, rock_normal.webp, rock_roughness.webp, rock_displacement.webp
- [x] cliff_diffuse.webp, cliff_normal.webp, cliff_roughness.webp, cliff_displacement.webp

### Desert - ✅ COMPLETE
- [x] sand_diffuse.webp, sand_normal.webp, sand_roughness.webp, sand_displacement.webp
- [x] desert_dirt_diffuse.webp, desert_dirt_normal.webp, desert_dirt_roughness.webp, desert_dirt_displacement.webp
- [x] sandstone_diffuse.webp, sandstone_normal.webp, sandstone_roughness.webp, sandstone_displacement.webp
- [x] desert_cliff_diffuse.webp, desert_cliff_normal.webp, desert_cliff_roughness.webp, desert_cliff_displacement.webp

### Frozen - ✅ COMPLETE
- [x] snow_diffuse.webp, snow_normal.webp, snow_roughness.webp, snow_displacement.webp
- [x] permafrost_diffuse.webp, permafrost_normal.webp, permafrost_roughness.webp, permafrost_displacement.webp
- [x] ice_rock_diffuse.webp, ice_rock_normal.webp, ice_rock_roughness.webp, ice_rock_displacement.webp
- [x] ice_cliff_diffuse.webp, ice_cliff_normal.webp, ice_cliff_roughness.webp, ice_cliff_displacement.webp

### Volcanic - ✅ COMPLETE
- [x] ash_diffuse.webp, ash_normal.webp, ash_roughness.webp, ash_displacement.webp
- [x] scorched_diffuse.webp, scorched_normal.webp, scorched_roughness.webp, scorched_displacement.webp
- [x] basalt_diffuse.webp, basalt_normal.webp, basalt_roughness.webp, basalt_displacement.webp
- [x] volcanic_cliff_diffuse.webp, volcanic_cliff_normal.webp, volcanic_cliff_roughness.webp, volcanic_cliff_displacement.webp

### Void - ✅ COMPLETE
- [x] void_ground_diffuse.webp, void_ground_normal.webp, void_ground_roughness.webp, void_ground_displacement.webp
- [x] void_dirt_diffuse.webp, void_dirt_normal.webp, void_dirt_roughness.webp, void_dirt_displacement.webp
- [x] void_rock_diffuse.webp, void_rock_normal.webp, void_rock_roughness.webp, void_rock_displacement.webp
- [x] void_cliff_diffuse.webp, void_cliff_normal.webp, void_cliff_roughness.webp, void_cliff_displacement.webp

### Jungle - ✅ COMPLETE
- [x] jungle_floor_diffuse.webp, jungle_floor_normal.webp, jungle_floor_roughness.webp, jungle_floor_displacement.webp
- [x] mud_diffuse.webp, mud_normal.webp, mud_roughness.webp, mud_displacement.webp
- [x] mossy_rock_diffuse.webp, mossy_rock_normal.webp, mossy_rock_roughness.webp, mossy_rock_displacement.webp
- [x] jungle_cliff_diffuse.webp, jungle_cliff_normal.webp, jungle_cliff_roughness.webp, jungle_cliff_displacement.webp

---

## Summary

| Biome | Complete | Total | Progress |
|-------|----------|-------|----------|
| Grassland | 16 | 16 | ✅ 100% |
| Desert | 16 | 16 | ✅ 100% |
| Frozen | 16 | 16 | ✅ 100% |
| Volcanic | 16 | 16 | ✅ 100% |
| Void | 16 | 16 | ✅ 100% |
| Jungle | 16 | 16 | ✅ 100% |
| **Total** | **96** | **96** | **✅ 100%** |

---

## Texture Generation Reference

The AI prompts above were used to generate all textures via [Polycam AI Texture Generator](https://poly.cam/tools/ai-texture-generator). They are preserved here for reference if textures need to be regenerated or improved.

---

## Code Integration

Textures are automatically loaded by `TSLTerrainMaterial` based on biome type. The material handles 4-texture blending (grass, dirt, rock, cliff) with slope-based weight calculation.

```typescript
new TSLTerrainMaterial('desert'); // sand, desert_dirt, rock and desert_cliff
```

Each color texture needs its average brightness in `TEXTURE_LUMINANCE`.
