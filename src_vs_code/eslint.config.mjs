// ESLint is the enforcement for the size/complexity boundaries the repo rules state in prose
// (audit 2026-08-25, A2): no file over 800 lines, no function over 50 code lines, cyclomatic
// complexity at most 4, no console logging outside the CLI. Deliberately NOT a style linter —
// formatting stays with the compiler and code review; these four rules exist so that a NEW
// violation fails CI instead of becoming the next 3,000-line file.
//
// Where the code already violates a limit, the file carries an explicit `eslint-disable` with
// the rule named — the limit is a boundary for new code, not a rewrite mandate. Removing such
// a disable when the file shrinks below the limit is part of finishing the refactor (A1).
import tseslint from 'typescript-eslint';

// The describeError rule below, named once: a block that sets `no-restricted-syntax` for a file REPLACES the
// rule there, so every such block repeats this selector.
const DESCRIBE_ERROR = {
  selector:
    "ConditionalExpression[test.operator='instanceof'][test.right.name='Error'][consequent.property.name='message']",
  message: "Use describeError(error) from './describeError' instead of spelling this inline.",
};

// Module boundaries that used to be source-reading unit tests (test triage, 2026-12-29). Each is one file's rule.
const VSCODE = { name: 'vscode', message: 'This module is kept free of vscode so it stays pure and unit-testable.' };
const BOUNDARIES = [
  { files: ['src/sharedStateWiring.ts'], rules: { 'no-restricted-syntax': ['error', DESCRIBE_ERROR] } },
  {
    files: ['src/archiveExtract.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [
        { name: 'node:child_process', message: 'Unpacking starts processes only through the one bounded launcher (sshExecRunner).' },
        { name: 'child_process', message: 'Unpacking starts processes only through the one bounded launcher (sshExecRunner).' },
      ] }],
    },
  },
  { files: ['src/folderColors.ts', 'src/remoteLaunch.ts', 'src/terminalTitles.ts'], rules: { 'no-restricted-imports': ['error', { paths: [VSCODE] }] } },
  {
    files: ['src/wovenPicture.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [
        { name: './phraseReassembly', message: 'The picture must not be able to name which value is the true one.' },
        { name: './wovenSecret', message: 'The picture must not be able to name which value is the true one.' },
      ] }],
    },
  },
  {
    files: ['src/agentNaming.ts'],
    rules: { 'no-restricted-syntax': ['error', DESCRIBE_ERROR, { selector: 'ImportDeclaration', message: 'agentNaming.ts imports nothing.' }] },
  },
  {
    files: ['src/bridgedDbProfile.ts'],
    rules: { 'no-restricted-syntax': ['error', DESCRIBE_ERROR, { selector: 'ThrowStatement', message: 'A refusal here is a value the helpers return, never a throw.' }] },
  },
  {
    files: ['src/trash.ts'],
    rules: { 'no-restricted-syntax': ['error', DESCRIBE_ERROR, { selector: "Identifier[name='deleteNodeRecursive']", message: 'The trash is a move, never a delete.' }] },
  },
  {
    files: ['src/burnOnUse.ts', 'src/entityExpiry.ts', 'src/ephemeralSweeper.ts'],
    rules: { 'no-restricted-syntax': ['error', DESCRIBE_ERROR, { selector: "Identifier[name='moveToTrash']", message: 'Burning, expiry and the sweeper delete; they never route through the trash.' }] },
  },
];

// `globalState` is one value of which every window holds a copy: a write of a late window puts back what another one changed (#582).
// `activate` gets the real context as `real`; what it hands on has the shared state in that place.
const REAL_GLOBAL_STATE = {
  selector: "MemberExpression[object.name='real'][property.name='globalState']",
  message: 'Only sharedStateWiring.ts touches the real globalState. Use the globalState of the context that openStorage() returns.',
};

export default [
  // Fixtures MEANT not to compile — typedFixtures.test.ts compiles them, one program each.
  { ignores: ['src/test/fixtures/typed/**'] },
  {
    // A disable that has stopped being needed is an exemption nobody granted: once a refactor
    // brings a function under the limit, or a file under 800 lines, the stale marker would keep
    // exempting it silently and the code could grow back with no signal. Making that an error
    // is what turns "remove the disable when it is no longer needed" from prose into a check.
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      'max-lines': ['error', { max: 800, skipBlankLines: false, skipComments: false }],
      'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 4],
      'no-console': 'error',
      // `describeError` exists so the next refinement to how an error reads happens
      // everywhere at once. That is only true while nothing spells the ternary inline —
      // the sweep that created it had already missed two call sites by the time it landed.
      // Only the MESSAGE form. `x instanceof Error ? x : new Error(String(x))` normalizes
      // an unknown into an Error object, which is a different job and stays allowed.
      'no-restricted-syntax': ['error', DESCRIBE_ERROR, REAL_GLOBAL_STATE],
    },
  },
  ...BOUNDARIES,
  {
    // The one place the ternary belongs — it IS the rule the others must call.
    files: ['src/describeError.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    // Tests narrate: a test body reads top to bottom as one scenario, and slicing it into
    // helpers to satisfy a line count hides the story the test exists to tell. Files stay
    // bounded; complexity stays bounded; only the per-function length is relaxed.
    files: ['src/test/**/*.ts'],
    rules: {
      'max-lines-per-function': ['error', { max: 120, skipBlankLines: true, skipComments: true }],
    },
  },
];
