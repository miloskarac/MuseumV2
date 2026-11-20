// Inactive foundation: no application, save, currency, movement or actor imports.
export interface ColumnTerrainState {
  readonly completedLayers: number;
  readonly damage: number;
}

export interface TerrainContractDefinition {
  readonly siteId: string;
  readonly revision: number;
  readonly columnIds: readonly string[];
  readonly layerHeight: number;
  readonly baseDurability: number;
  readonly materials: Readonly<Record<string, { readonly coefficient: number }>>;
  readonly layerMaterials: readonly string[];
}

export interface SiteTerrainContract {
  readonly siteId: string;
  readonly revision: number;
  readonly columnIds: readonly string[];
  readonly layerHeight: number;
  // Length is the layer count. Store resolved durability, not duplicate catalogs.
  readonly layers: readonly { readonly materialId: string; readonly durability: number }[];
}

export interface SiteTerrainState {
  readonly contract: SiteTerrainContract;
  readonly columns: Readonly<Record<string, ColumnTerrainState>>;
}

export interface TerrainBlockIdentity {
  readonly siteId: string;
  readonly contractRevision: number;
  readonly columnId: string;
  readonly layer: number; // Zero-based, from the original top surface downward.
}

export interface TerrainDamageAction {
  readonly target: TerrainBlockIdentity;
  readonly damage: number; // Power for this contact, not a swing duration/rate.
  readonly expected?: ColumnTerrainState;
}

export interface TerrainDamageResult {
  readonly state: SiteTerrainState;
  readonly acceptedDamage: number;
  readonly removedBlock: TerrainBlockIdentity | null;
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const identity = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const layerExists = (contract: SiteTerrainContract, layer: number) => Number.isSafeInteger(layer) && layer >= 0 && layer < contract.layers.length;
const UNTOUCHED: ColumnTerrainState = Object.freeze({ completedLayers: 0, damage: 0 });

export function validTerrainContract(value: unknown): value is SiteTerrainContract {
  if (!record(value) || !identity(value.siteId) || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1
    || !positive(value.layerHeight) || !Array.isArray(value.columnIds) || !value.columnIds.length
    || !Array.from(value.columnIds).every(identity) || new Set(value.columnIds).size !== value.columnIds.length
    || !Array.isArray(value.layers) || !value.layers.length || !positive(value.layerHeight * value.layers.length)) return false;
  return Array.from(value.layers).every(layer => record(layer) && identity(layer.materialId) && positive(layer.durability));
}

function freezeContract(contract: SiteTerrainContract): SiteTerrainContract {
  return Object.freeze({ siteId: contract.siteId, revision: contract.revision, layerHeight: contract.layerHeight,
    columnIds: Object.freeze([...contract.columnIds]),
    layers: Object.freeze(contract.layers.map(layer => Object.freeze({ materialId: layer.materialId, durability: layer.durability }))) });
}

// Invalid or incomplete authored configuration is rejected, never defaulted.
export function createTerrainContract(definition: TerrainContractDefinition): SiteTerrainContract | null {
  if (!record(definition) || !positive(definition.baseDurability) || !record(definition.materials)
    || !Object.values(definition.materials).every(material => record(material) && positive(material.coefficient))
    || !Array.isArray(definition.layerMaterials)) return null;
  const layers = Array.from(definition.layerMaterials, materialId => {
    const material = identity(materialId) && Object.hasOwn(definition.materials, materialId) ? definition.materials[materialId] : null;
    return { materialId, durability: material ? definition.baseDurability * material.coefficient : NaN };
  });
  const contract = { siteId: definition.siteId, revision: definition.revision, columnIds: definition.columnIds,
    layerHeight: definition.layerHeight, layers };
  return validTerrainContract(contract) ? freezeContract(contract) : null;
}

function validColumn(contract: SiteTerrainContract, value: unknown): value is ColumnTerrainState {
  if (!record(value) || !Number.isSafeInteger(value.completedLayers) || Number(value.completedLayers) < 0
    || Number(value.completedLayers) > contract.layers.length || typeof value.damage !== 'number'
    || !Number.isFinite(value.damage) || value.damage < 0) return false;
  return value.completedLayers === contract.layers.length ? value.damage === 0
    : value.damage < contract.layers[Number(value.completedLayers)].durability;
}

export const validColumnTerrainState = (contract: SiteTerrainContract, value: unknown): value is ColumnTerrainState =>
  validTerrainContract(contract) && validColumn(contract, value);

export function validSiteTerrainState(value: unknown): value is SiteTerrainState {
  if (!record(value) || !validTerrainContract(value.contract) || !record(value.columns)) return false;
  const contract = value.contract;
  // Uneven depths and damage on a currently locked deeper block are preserved.
  // Eligibility is an action rule, not a reason to erase historical work.
  return Object.entries(value.columns).every(([id, column]) => contract.columnIds.includes(id) && validColumn(contract, column));
}

export function createSiteTerrain(contract: SiteTerrainContract,
  columns: Readonly<Record<string, ColumnTerrainState>> = {}): SiteTerrainState | null {
  if (!validSiteTerrainState({ contract, columns })) return null;
  return Object.freeze({ contract: freezeContract(contract), columns: Object.freeze(Object.fromEntries(
    Object.entries(columns).map(([id, column]) => [id, Object.freeze({ completedLayers: column.completedLayers, damage: column.damage })]))) });
}

// Queries take validated state (e.g. from createSiteTerrain). Unknown requested
// identities return null/false; an omitted KNOWN column alone means untouched.
export function resolveTerrainColumn(state: SiteTerrainState, columnId: string): ColumnTerrainState | null {
  if (!state.contract.columnIds.includes(columnId)) return null;
  return Object.hasOwn(state.columns, columnId) ? state.columns[columnId] : UNTOUCHED;
}

export function activeTerrainLayer(state: SiteTerrainState): number | null {
  let active = state.contract.layers.length;
  for (const id of state.contract.columnIds) active = Math.min(active, resolveTerrainColumn(state, id)!.completedLayers);
  return active === state.contract.layers.length ? null : active;
}

// Exposure and dig eligibility are different: a deeper exposed block can be locked.
export function exposedTerrainBlock(state: SiteTerrainState, columnId: string) {
  const column = resolveTerrainColumn(state, columnId);
  if (!column || column.completedLayers === state.contract.layers.length) return null;
  const layer = column.completedLayers;
  return { siteId: state.contract.siteId, contractRevision: state.contract.revision, columnId, layer,
    ...state.contract.layers[layer] };
}

export function remainingTerrainDurability(state: SiteTerrainState, columnId: string): number | null {
  const column = resolveTerrainColumn(state, columnId);
  if (!column) return null;
  return column.completedLayers === state.contract.layers.length ? 0 : state.contract.layers[column.completedLayers].durability - column.damage;
}

export const terrainColumnCleared = (state: SiteTerrainState, columnId: string): boolean =>
  resolveTerrainColumn(state, columnId)?.completedLayers === state.contract.layers.length;

export const terrainLayerRemoved = (state: SiteTerrainState, layer: number): boolean =>
  layerExists(state.contract, layer) && state.contract.columnIds.every(id => resolveTerrainColumn(state, id)!.completedLayers > layer);

// Physical geometry is relative to original surface y=0; damage does not remove
// a fraction of block height. Any visual dent belongs to a later presentation adapter.
export function terrainLayerGeometry(contract: SiteTerrainContract, layer: number) {
  if (!layerExists(contract, layer)) return null;
  const topY = layer === 0 ? 0 : -layer * contract.layerHeight;
  const bottomY = -(layer + 1) * contract.layerHeight;
  return { topY, bottomY, centerY: topY + (bottomY - topY) / 2, height: contract.layerHeight };
}

export function terrainColumnSurfaceHeight(state: SiteTerrainState, columnId: string): number | null {
  const column = resolveTerrainColumn(state, columnId);
  return column ? column.completedLayers === 0 ? 0 : -column.completedLayers * state.contract.layerHeight : null;
}

export function terrainSiteDepth(state: SiteTerrainState) {
  const { layerHeight, layers, columnIds } = state.contract;
  const totalDepth = layerHeight * layers.length;
  let shallowestSurfaceY = -totalDepth, deepestSurfaceY = 0;
  for (const id of columnIds) {
    const y = terrainColumnSurfaceHeight(state, id)!;
    shallowestSurfaceY = Math.max(shallowestSurfaceY, y); deepestSurfaceY = Math.min(deepestSurfaceY, y);
  }
  const activeLayer = activeTerrainLayer(state);
  return { layerCount: layers.length, layerHeight, totalDepth, topY: 0, floorY: -totalDepth,
    activeLayer, activeLayerTopY: activeLayer === null ? null : terrainLayerGeometry(state.contract, activeLayer)!.topY,
    shallowestSurfaceY, deepestSurfaceY };
}

export function applyTerrainDamage(state: SiteTerrainState, action: TerrainDamageAction): TerrainDamageResult {
  const unchanged = (): TerrainDamageResult => ({ state, acceptedDamage: 0, removedBlock: null });
  if (!validSiteTerrainState(state) || !record(action) || !record(action.target) || !positive(action.damage)) return unchanged();
  const target = action.target;
  if (target.siteId !== state.contract.siteId || target.contractRevision !== state.contract.revision
    || !layerExists(state.contract, target.layer)) return unchanged();
  const column = resolveTerrainColumn(state, target.columnId);
  if (!column || column.completedLayers !== target.layer || activeTerrainLayer(state) !== target.layer) return unchanged();
  if (action.expected !== undefined && (!validColumn(state.contract, action.expected)
    || action.expected.completedLayers !== column.completedLayers || action.expected.damage !== column.damage)) return unchanged();
  const durability = state.contract.layers[target.layer].durability;
  const acceptedDamage = Math.min(action.damage, durability - column.damage);
  const damage = Math.min(durability, column.damage + acceptedDamage);
  if (damage === column.damage) return unchanged(); // A sub-precision hit cannot claim work.
  const removed = damage === durability;
  const next = Object.freeze({ completedLayers: column.completedLayers + (removed ? 1 : 0), damage: removed ? 0 : damage });
  return { state: Object.freeze({ contract: state.contract, columns: Object.freeze({ ...state.columns, [target.columnId]: next }) }),
    acceptedDamage, removedBlock: removed ? { siteId: target.siteId, contractRevision: target.contractRevision,
      columnId: target.columnId, layer: target.layer } : null };
}
