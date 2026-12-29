import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isTreeNode,
} from '../types';
import { DEP_COLOR_KEYS } from '../depColors';



test('a_folder_colour_from_a_newer_build_is_kept', () => {
  // The field is a string, not a DepColorKey, on purpose: a palette key minted by a newer build
  // must not make this build reject the whole folder (and with it, on sync, the vault's tree).
  const folder = { id: 'f1', name: 'Production', type: 'folder', parentId: null };
  assert.ok(isTreeNode({ ...folder, folderColor: DEP_COLOR_KEYS[2] }), 'a key of this build is admitted');
  assert.ok(isTreeNode({ ...folder, folderColor: 'depColor99' }), 'a key of a newer build is admitted');
});
