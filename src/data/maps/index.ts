export * from './MapTypes';
export { findMap, isBuiltInMap, useCustomMaps } from './customMaps';

// JSON-based map exports (primary source of truth)
// Maps are auto-discovered from src/data/maps/json/*.json
// Just drop a new .json file in that folder to add a map
export {
  ALL_MAPS,
  MAPS_BY_PLAYER_COUNT,
  RANKED_MAPS,
  getMapById,
  getMapsForPlayerCount,
  getAllMaps,
  DEFAULT_MAP,
} from './json';

// Serialization utilities for map export/import
export * from './serialization';
export * from './schema';
