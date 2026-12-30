import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { sweepAside } from './binaryReplace';
import { CREDS_CLI, CredsAction, CredsProduct } from './credsInstall';
import { describeError } from './describeError';
import { Found, Placement, mayTouch, place, removeFrom, standingOf, there, tidyStable } from './stableInstall';
import { SystemPath } from './systemPath';
import { CliInstalls, WSL_DISTROS_KEY } from './wslCliInstall';

/**
 * `creds` and its record, between the extension's storage and the stable folder (#159): the move onto `PATH`, an update there, the
 * removal, and the storage copy that stays while a WSL distribution still names it. No `vscode` import.
 */

export const CREDS_RECORD_KEY = `credsInstall.${CREDS_CLI.binary}`;

export interface InstallRecord {
  readonly version: string;
  /** Absent: in the extension's storage, as every record written before the stable folder existed. */
  readonly location?: 'stable';
  /** Which installation this is, matched against the marker in the stable folder. */
  readonly installId?: string;
  readonly pathEntryAdded?: boolean;
}

export interface RecordStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface CredsPlaces {
  readonly state: RecordStore;
  /** Where the storage install's program is (or was). */
  readonly storageBinary: string;
  readonly folder: string;
  readonly paths: SystemPath;
}

/** A move that stopped after something was written; everything is as it was, except perhaps the `PATH` entry. */
export class MoveFailed extends Error {
  constructor(
    said: string,
    readonly entryMayStay: boolean,
  ) {
    super(said);
  }
}

const recordOf = (places: CredsPlaces): InstallRecord | undefined => places.state.get<InstallRecord>(CREDS_RECORD_KEY);
const nameOf = (places: CredsPlaces): string => path.basename(places.storageBinary);
const save = async (places: CredsPlaces, record: InstallRecord | undefined): Promise<void> => places.state.update(CREDS_RECORD_KEY, record);

function installed(places: CredsPlaces): InstallRecord {
  const record = recordOf(places);
  if (record === undefined) {
    throw new Error('creds is not installed');
  }
  return record;
}

/** Whose the stable folder's program is, refusing one that was not agreed to. */
export async function assertMayTouch(places: CredsPlaces, agreed?: string): Promise<Found> {
  const found = await standingOf(places.folder, nameOf(places), recordOf(places)?.installId);
  mayTouch(found, places.folder, agreed);
  return found;
}

/** This installation's own marker, the only one whose answers are carried forward. */
const ownMarker = (found: Found): Found['marker'] => (found.standing === 'ours' ? found.marker : undefined);

/** What one move knows before it writes anything outside. */
interface Move {
  readonly version: string;
  readonly installId: string;
  /** This installation's earlier move already added the entry. */
  readonly before: boolean;
  /** The user `PATH` does not name the folder now. */
  readonly entryAbsent: boolean;
  readonly folderCreated?: boolean;
  /** What the add answered, once it did. */
  answered?: 'added' | 'present';
}

/**
 * The storage copy into the stable folder, the folder onto the user `PATH`, the record after both. The marker says the entry is
 * ours BEFORE it is written, so a window killed in between does not lose that. Answers whether this call added the entry.
 */
export async function moveCreds(places: CredsPlaces, agreed?: string): Promise<{ added: boolean }> {
  // Offered twice (a button left on screen): a copy kept for WSL is older than what the folder may hold by now.
  if (installed(places).location === 'stable') {
    return { added: false };
  }
  const move = await planned(places, agreed);
  const claim = { version: move.version, installId: move.installId, pathEntryAdded: move.entryAbsent || move.before, folderCreated: move.folderCreated };
  const placed = await place(places.storageBinary, places.folder, nameOf(places), claim);
  try {
    const added = await switchOver(places, placed, move);
    await placed.commit();
    return { added };
  } catch (error) {
    throw await undone(error, placed, places, mayTakeBack(move));
  }
}

/**
 * Whether a failed move takes the `PATH` entry back: it was absent, and nobody else added it meanwhile (`present`). With no
 * answer at all the write may have happened.
 */
const mayTakeBack = (move: Move): boolean => move.entryAbsent && move.answered !== 'present';

async function planned(places: CredsPlaces, agreed: string | undefined): Promise<Move> {
  const record = installed(places);
  const installId = record.installId ?? crypto.randomUUID();
  // Saved before anything is written outside, so that a retry knows its own marker.
  await save(places, { ...record, installId });
  const prior = ownMarker(await assertMayTouch(places, agreed));
  const entryAbsent = !(await places.paths.holds(places.folder));
  return { version: record.version, installId, before: prior?.pathEntryAdded === true, entryAbsent, folderCreated: prior?.folderCreated };
}

/** The `PATH` entry, the marker's answer about it, and the record. */
async function switchOver(places: CredsPlaces, placed: Placement, move: Move): Promise<boolean> {
  move.answered = await places.paths.add(places.folder);
  const added = move.answered === 'added';
  const pathEntryAdded = added || move.before;
  await placed.mark(pathEntryAdded);
  await save(places, { version: move.version, installId: move.installId, location: 'stable', pathEntryAdded });
  return added;
}

async function undone(error: unknown, placed: Placement, places: CredsPlaces, takeBack: boolean): Promise<MoveFailed> {
  const left = takeBack && (await places.paths.remove(places.folder).then(() => false, () => true));
  await placed.undo();
  return new MoveFailed(describeError(error), left);
}

/** A new version into the stable folder. True when the old program is still running and stays aside. */
export async function updateCreds(places: CredsPlaces, source: string, version: string, agreed?: string): Promise<boolean> {
  const record = installed(places);
  const found = await assertMayTouch(places, agreed);
  const claim = { ...entryClaim(found, record), version, installId: record.installId ?? crypto.randomUUID() };
  const placed = await place(source, places.folder, nameOf(places), claim);
  try {
    await save(places, { ...record, version, installId: claim.installId, pathEntryAdded: claim.pathEntryAdded });
  } catch (error) {
    await placed.undo();
    throw error;
  }
  return placed.commit();
}

/** What an update carries over: this installation's answers, or the record's where the folder was emptied; nothing on a takeover. */
function entryClaim(found: Found, record: InstallRecord): { pathEntryAdded: boolean; folderCreated?: boolean } {
  const prior = ownMarker(found);
  if (prior !== undefined) {
    return { pathEntryAdded: prior.pathEntryAdded, folderCreated: prior.folderCreated };
  }
  return { pathEntryAdded: found.standing === 'free' && record.pathEntryAdded === true };
}

/** Take away what this installation put there, and forget it. */
export async function removeCreds(places: CredsPlaces, agreed?: string): Promise<void> {
  const record = recordOf(places);
  if (record?.location === 'stable') {
    await removeStableCopy(places, record, agreed);
  } else {
    await removeLeftover(places, record);
  }
  await forgetCreds(places);
}

async function removeStableCopy(places: CredsPlaces, record: InstallRecord, agreed: string | undefined): Promise<void> {
  const found = await assertMayTouch(places, agreed);
  const { entry, marker } = claimsOf(found, record);
  await removeFrom(places.folder, nameOf(places), marker, entry ? () => places.paths.remove(places.folder) : undefined);
}

/**
 * The `PATH` entry and the folder go only on this installation's own word: its marker (a changed program included), or its
 * record where the folder was emptied. A consent to remove another installation's program covers the program.
 */
const ownWord = (found: Found, installId: string | undefined): Found['marker'] => (found.marker?.installId === installId ? found.marker : undefined);

function claimsOf(found: Found, record: InstallRecord): { entry: boolean; marker: Found['marker'] } {
  const marker = ownWord(found, record.installId);
  if (marker !== undefined) {
    return { entry: marker.pathEntryAdded, marker };
  }
  return { entry: found.standing === 'free' && record.pathEntryAdded === true, marker };
}

/** A move that a killed window left half done: its marker is ours though the record still says storage. */
async function removeLeftover(places: CredsPlaces, record: InstallRecord | undefined): Promise<void> {
  const found = await standingOf(places.folder, nameOf(places), record?.installId);
  const marker = ownMarker(found);
  if (marker !== undefined) {
    await removeFrom(places.folder, nameOf(places), marker, marker.pathEntryAdded ? () => places.paths.remove(places.folder) : undefined);
  }
}

async function removeStorageCopy(places: CredsPlaces): Promise<void> {
  // One in use stays for the next window start.
  await fs.promises.rm(places.storageBinary, { force: true }).catch(() => undefined);
  await sweepAside(path.dirname(places.storageBinary), nameOf(places));
}

/** Drop the record and the storage copy; nothing in the stable folder or on `PATH` is touched. */
export async function forgetCreds(places: CredsPlaces): Promise<void> {
  await removeStorageCopy(places);
  await save(places, undefined);
}

const lastThree = (file: string): string => file.replace(/\\/g, '/').toLowerCase().split('/').slice(-3).join('/');

/** The recorded distributions whose pointer was written for something other than the stable program. */
function distrosOnStorage(installs: CliInstalls, stableBinary: string): string[] {
  return Object.keys(installs).filter((distro) => lastThree(installs[distro].windowsBinary) !== lastThree(stableBinary));
}

const movedAway = async (places: CredsPlaces): Promise<boolean> => recordOf(places)?.location === 'stable' && there(places.storageBinary);

/** After a move: the storage copy goes, unless a distribution still names it. Answers those distributions. */
export async function dropStorageCopy(places: CredsPlaces): Promise<string[]> {
  if (!(await movedAway(places))) {
    return [];
  }
  const keeping = distrosOnStorage(places.state.get<CliInstalls>(WSL_DISTROS_KEY) ?? {}, path.join(places.folder, nameOf(places)));
  if (keeping.length === 0) {
    await removeStorageCopy(places);
  }
  return keeping;
}

/** At window start, for a stable record only. */
export async function tidyCreds(places: CredsPlaces): Promise<void> {
  if (recordOf(places)?.location === 'stable') {
    await tidyStable(places.folder, nameOf(places));
    await dropStorageCopy(places);
  }
}

export const ADD_TO_PATH_CHOICE = 'Add creds to PATH';

/** *Add creds to PATH* for a storage install of `creds`, right after the menu's first choice. */
export function pathChoices(choices: readonly string[], product: CredsProduct, action: CredsAction, record: InstallRecord | undefined): string[] {
  const offered = inStorage(product, record) && IN_PLACE.has(action.kind);
  return offered ? [choices[0], ADD_TO_PATH_CHOICE, ...choices.slice(1)] : [...choices];
}

const inStorage = (product: CredsProduct, record: InstallRecord | undefined): boolean => product === CREDS_CLI && record?.location !== 'stable';

/** The menus of a program that is there to be moved. */
const IN_PLACE: ReadonlySet<CredsAction['kind']> = new Set(['installed', 'update']);
