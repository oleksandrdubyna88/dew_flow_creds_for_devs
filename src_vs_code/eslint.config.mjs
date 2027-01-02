// ESLint is the enforcement for the size/complexity boundaries the repo rules state in prose
// (audit 2026-08-25, A2): no file over 800 lines, no function over 50 code lines, cyclomatic
// complexity at most 4, no console logging outside the CLI. Deliberately NOT a style linter —
// formatting stays with the compiler and code review; these four rules exist so that a NEW
// violation fails CI instead of becoming the next 3,000-line file.
//
// Where the code already violates a limit, the file carries an explicit `eslint-disable` with
// the rule named — the limit is a boundary for new code, not a rewrite mandate. Removing such
// a disable when the file shrinks below the limit is part of finishing the refactor (A1).
import { existsSync } from 'node:fs';
import tseslint from 'typescript-eslint';

// Module boundaries that used to be source-reading unit tests (test triage, 2026-12-29). Each is one file's rule.
const VSCODE = { name: 'vscode', message: 'This module is kept free of vscode so it stays pure and unit-testable.' };
const BOUNDARIES = [
  {
    files: ['src/archiveExtract.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [
        { name: 'node:child_process', message: 'Unpacking starts processes only through the one bounded launcher (sshExecRunner).' },
        { name: 'child_process', message: 'Unpacking starts processes only through the one bounded launcher (sshExecRunner).' },
      ] }],
    },
  },
  { files: ['src/folderColors.ts', 'src/remoteLaunch.ts', 'src/signedBox.ts', 'src/terminalTitles.ts'], rules: { 'no-restricted-imports': ['error', { paths: [VSCODE] }] } },
  {
    files: ['src/wovenPicture.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [
        { name: './phraseReassembly', message: 'The picture must not be able to name which value is the true one.' },
        { name: './wovenSecret', message: 'The picture must not be able to name which value is the true one.' },
      ] }],
    },
  },
];

// Every `no-restricted-syntax` rule of this config is one row of SYNTAX. In flat config a block that sets the rule for a file REPLACES what an
// earlier block set, so no block names selectors by hand: `syntaxOf` gives each file all of its rows at once.
//   except: the files that may do it (the rule holds everywhere else under src, tests excluded)
//   only:   the files the rule is about
//   tests:  true — it holds in the tests too; 'only' — in the tests and nowhere else
// A new file in an `except` is a decision for review: the message says what to use instead.
const named = (...names) => `Identifier[name=/^(${names.join('|')})$/]`;
/** Text in a string or in a template. `\x2F` stands for a slash, which a selector's regex cannot hold. */
const spelled = (regex) => `:matches(Literal[value=${regex}], TemplateElement[value.raw=${regex}])`;
const imported = (regex) =>
  `:matches(:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=${regex}], CallExpression[callee.name='require'][arguments.0.value=${regex}], TSExternalModuleReference[expression.value=${regex}])`;

/** The functions from the SSH agent's last check to the signature (#270): a gap between them lets a lock land after the check. */
const SIGNING_ROAD = '/^(signUnlessLocked|signed|signingFor|signForAgent|signEcdsa|uncrossed|looked)$/';
const ON_SIGNING_ROAD = `:matches(FunctionDeclaration[id.name=${SIGNING_ROAD}], MethodDefinition[key.name=${SIGNING_ROAD}], VariableDeclarator[id.name=${SIGNING_ROAD}])`;
const RUNS_LATER = '/^(setTimeout|setImmediate|setInterval|queueMicrotask|nextTick|then|catch|finally)$/';
const SIGNING_FILES = ['sshAgentServer.ts', 'sshAgentKeys.ts', 'sshAgentSign.ts', 'sshAgentWindows.ts'];
const NO_GAP = 'Nothing may run between the last lock check and the signature (#270): keep this road synchronous.';

const SYNTAX = [
  // --- everywhere, the tests included ---
  {
    // `describeError` exists so the next refinement to how an error reads happens
    // everywhere at once. That is only true while nothing spells the ternary inline —
    // the sweep that created it had already missed two call sites by the time it landed.
    // Only the MESSAGE form. `x instanceof Error ? x : new Error(String(x))` normalizes
    // an unknown into an Error object, which is a different job and stays allowed.
    selector: "ConditionalExpression[test.operator='instanceof'][test.right.name='Error'][consequent.property.name='message']",
    message: "Use describeError(error) from './describeError' instead of spelling this inline.",
    except: ['describeError.ts'],
    tests: true,
  },
  {
    // `globalState` is one value of which every window holds a copy: a write of a late window puts back what another one changed (#582).
    // `activate` gets the real context as `real`; what it hands on has the shared state in that place.
    selector: "MemberExpression[object.name='real'][property.name='globalState']",
    message: 'Only sharedStateWiring.ts touches the real globalState. Use the globalState of the context that openStorage() returns.',
    except: ['sharedStateWiring.ts'],
    tests: true,
  },

  {
    // The green lock means "the PIN of an entry" only while every such box has it and no other one does (#639).
    selector: ":matches(CallExpression[callee.property.name='showInputBox'] CallExpression[callee.name='pinValidator'][arguments.1.value='entry'], CallExpression[callee.name='askInEntryPinBox'] CallExpression[callee.name='pinValidator']:not([arguments.1.value='entry']))",
    message: "An entry's PIN is asked with askInEntryPinBox (entryPinBox.ts), which shows the green lock; any other PIN is not.",
  },

  // --- rules about single modules ---
  { selector: 'ImportDeclaration', message: 'agentNaming.ts imports nothing.', only: ['agentNaming.ts'] },
  { selector: 'ThrowStatement', message: 'A refusal here is a value the helpers return, never a throw.', only: ['bridgedDbProfile.ts'] },
  { selector: named('deleteNodeRecursive'), message: 'The trash is a move, never a delete.', only: ['trash.ts'] },
  {
    selector: named('moveToTrash'),
    message: 'Burning, expiry and the sweeper delete; they never route through the trash.',
    only: ['burnOnUse.ts', 'entityExpiry.ts', 'ephemeralSweeper.ts'],
  },
  {
    selector: spelled('/\\b(setState|getState|localStorage|sessionStorage)\\b/'),
    message: 'The backup page keeps no form value: one that outlived the message would be a credential in the DOM.',
    only: ['backupPage.ts'],
  },
  {
    selector: ":matches(TSInterfaceDeclaration, TSTypeAliasDeclaration)[id.name=/Response/] TSPropertySignature[key.name=/^(password|privateKey|secret|passphrase|seed|apiKey|token|credential|pin)$/i]",
    message: 'A broker response carries no field a secret could travel in.',
    only: ['brokerProtocol.ts'],
  },
  {
    selector: "BinaryExpression > Literal[value='storedKey']",
    message: 'The window derives no SSH credential of its own: resolveExecAuth decides.',
    only: ['extension.ts'],
  },
  {
    selector: named('resolveMcpUse', 'rememberMcpConsent', 'mcpUseLookup'),
    message: 'The window takes both consent hooks from the one factory, mcpUseHooks.',
    only: ['extension.ts'],
  },
  {
    selector: named('clickOpener'),
    message: 'A kept version was admitted once, by openKeptVersion: do not ask for its PIN again with clickOpener.',
    only: ['entityViewerCommands.ts', 'revisionDoor.ts', 'revisionRestore.ts'],
  },
  {
    selector: `${ON_SIGNING_ROAD} :matches(AwaitExpression, YieldExpression, NewExpression[callee.name='Promise'], CallExpression[callee.name=${RUNS_LATER}], CallExpression[callee.property.name=${RUNS_LATER}], :function[async=true])`,
    message: NO_GAP,
    only: SIGNING_FILES,
  },
  { selector: `FunctionDeclaration[async=true][id.name=${SIGNING_ROAD}]`, message: NO_GAP, only: SIGNING_FILES },
  { selector: `${ON_SIGNING_ROAD} CallExpression[arguments.length>3]:matches([callee.name='sign'], [callee.property.name='sign'])`, message: NO_GAP, only: SIGNING_FILES },

  // --- PINs, keys and held values: who may name the function ---
  {
    selector: named('unlockSecret'),
    message: 'A PIN tried here bypasses the wait after five wrong PINs: go through attemptUnlock (pinAttempts.ts).',
    except: ['secretEnvelope.ts', 'pinAttempts.ts'],
  },
  {
    selector: named('automaticOpener'),
    message: 'An automatic reader takes automaticOpenerFor (automaticRead.ts), which stores a waiting value first.',
    except: ['secretOpener.ts', 'automaticRead.ts'],
  },
  {
    selector: named('materializePrivateKey'),
    message: 'The key file of a call is written by materializeCallKey, which is removed with the call.',
    except: ['keyInstaller.ts', 'transportFactory.ts'],
  },
  {
    selector: ":matches(CallExpression[callee.name=/^(join|resolve)$/], CallExpression[callee.property.name=/^(join|resolve)$/]) > CallExpression.arguments[callee.name='materializedKeysDir']",
    message: 'Build a path in the key directory with materializedKeyPath, which makes the name safe.',
    except: ['materializedKeys.ts'],
  },
  {
    selector: named('createPrivateKey'),
    message: 'An SSH key is read on one road: readPrivateKey (sshKeyParse.ts), which checks it.',
    except: ['sshKeyParse.ts', 'sshKeyOpenSsh.ts', 'shareSignature.ts', 'orgEscrowCrypto.ts'],
  },
  {
    selector: imported('/sshKeyOpenSsh$/'),
    message: 'The OpenSSH reader has one caller, readPrivateKey (sshKeyParse.ts): a second importer skips the RSA bounds.',
    except: ['sshKeyParse.ts'],
  },
  {
    selector: spelled('/^openssh-key-v1/'),
    message: 'The OpenSSH key container is read by sshKeyOpenSsh.ts; the health report only names its cipher.',
    except: ['sshKeyOpenSsh.ts', 'hygiene.ts'],
  },
  {
    selector: ":matches(CallExpression[callee.name=/^generateKeyPair(Sync)?$/], CallExpression[callee.property.name=/^generateKeyPair(Sync)?$/])[arguments.0.value=/^rsa(-pss)?$/]",
    message: 'RSA keys are generated in secretGenerator.ts only.',
    except: ['secretGenerator.ts'],
  },
  {
    selector: `:matches(${named('rotationQuarantineSecretKey')}, ${spelled('/^credSshManager\\.rotationQuarantine$/')})`,
    message: 'The value a rotation holds is reached through rotationQuarantine.ts only.',
    except: ['rotationQuarantine.ts', 'secretKeys.ts'],
  },
  {
    selector: named('QuarantineStore', 'quarantineStore', 'heldRotations'),
    message: 'The value a rotation holds is reached through rotationQuarantine.ts only (storageManager.ts declares the field).',
    except: ['rotationQuarantine.ts', 'storageManager.ts'],
  },

  // --- the words of an ssh command line ---
  {
    selector: ':matches(TSAsExpression, TSTypeAssertion) > .typeAnnotation ' + named('CheckedPin'),
    message: 'A checked pin is made by checkedPin (hostKeyPin.ts), never by a cast.',
    except: ['hostKeyPin.ts'],
  },
  {
    selector: named('hostKeyWords'),
    message: 'The host-key words belong to the two argv builders, sshBridge.ts and sshExecCommand.ts.',
    except: ['hostKeyPin.ts', 'sshBridge.ts', 'sshExecCommand.ts'],
  },
  {
    selector: spelled('/StrictHostKeyChecking[\\s=]/i'),
    message: 'Take the host-key options from hostKeyWords (hostKeyPin.ts) instead of spelling them.',
    except: ['hostKeyPin.ts', 'sshExecCommand.ts', 'sshCommand.ts', 'gitRemote.ts'],
  },
  {
    selector: spelled('/UserKnownHostsFile[\\s=]/i'),
    message: 'Take the host-key options from hostKeyWords (hostKeyPin.ts) instead of spelling them.',
    except: ['hostKeyPin.ts', 'sshCommand.ts'],
  },
  {
    selector: spelled('/(GlobalKnownHostsFile|KnownHostsCommand|VerifyHostKeyDNS|LogLevel)[\\s=]/i'),
    message: 'Take the host-key options from hostKeyWords (hostKeyPin.ts) instead of spelling them.',
    except: ['hostKeyPin.ts'],
  },
  {
    selector: spelled('/^(StrictHostKeyChecking|UserKnownHostsFile|GlobalKnownHostsFile)$/i'),
    message: 'Only the -F file of a bridged call (bridgedSshConfig.ts) writes these as config keywords.',
    except: ['bridgedSshConfig.ts'],
  },
  {
    selector: spelled('/KnownHostsFile[\\s=]+(\\x2Fdev\\x2Fnull|NUL\\b|none\\b)/i'),
    message: 'A known-hosts file has no stand-in: with /dev/null, NUL or none the pinned key is never read.',
  },
  {
    selector: spelled('/Control(Master|Path|Persist)[\\s=]/i'),
    message: 'Use NO_CONNECTION_SHARING (sshExecCommand.ts) instead of spelling the options.',
    except: ['sshExecCommand.ts'],
  },
  {
    selector: "Property[key.name='ownAgentOnly'][value.value=false]",
    message: "Only a person's or ssh_exec's own road may forward an agent that is not the extension's.",
    except: ['sshUseActions.ts', 'sshPutImageAction.ts'],
  },

  // --- one road to a process, a command line, a browser, a page ---
  {
    selector: imported('/^(node:)?child_process$/'),
    message: 'Start a process through the bounded launcher (sshExecRunner.ts); a new importer is a new way to spawn.',
    except: [
      'bridgeNoteWriter.ts', 'bridgeSpawner.ts', 'childKill.ts', 'helpLookup.ts', 'installFlow.ts', 'liveChild.ts', 'maskedTerminal.ts',
      'materializedKeys.ts', 'sshExecRunner.ts', 'systemPath.ts', 'wslProcess.ts', 'wslRelayManager.ts',
    ],
  },
  {
    selector: named('openBridgeListener'),
    message: 'Only the scoped bridge opens a bridge door.',
    except: ['credsAgentServer.ts', 'scopedBridgeOpen.ts'],
  },
  {
    selector: named('bridgeWall'),
    message: 'Only the window hands the broker a bridge wall.',
    except: ['brokerHooks.ts', 'credsAgentServer.ts', 'extension.ts'],
  },
  {
    selector: named('buildCommandLine'),
    message: 'Take the line from resolveCommand (commandLine.ts): it fills {name} and refuses a name that is not safe.',
    except: ['commandLine.ts'],
  },
  {
    selector: named('resolveCommand'),
    message: 'A command linked to an SSH entry must not run here by mistake: take its launch from planLaunch (remoteLaunch.ts).',
    except: ['commandLine.ts', 'alwaysRun.ts', 'bridgedRun.ts', 'remoteLaunch.ts', 'commands/runCommands.ts'],
  },
  {
    selector: named('executableLine'),
    message: 'executableLine is for the dependency and VPN roads: take a launch from planLaunch (remoteLaunch.ts).',
    except: ['dependencyRun.ts', 'vpnLauncherRun.ts', 'commandTargets.ts'],
  },
  {
    selector: "MemberExpression[property.name='sshEntityId']",
    message: 'Ask sshLinkOf (remoteLaunch.ts) for the SSH link of an entry.',
    except: ['remoteLaunch.ts', 'claudeTmux.ts', 'claudeTmuxFormFields.ts', 'entityViewerCommands.ts', 'execFormFields.ts', 'idQuarantine.ts', 'typeGuards.ts'],
  },
  {
    selector: named('openExternal'),
    message: 'A stored URL is opened through openSite.ts, which judges it first.',
    except: ['openSite.ts', 'googleAuthProvider.ts', 'keyringWarningHost.ts', 'webauthnPrf.ts'],
  },
  {
    selector: "CallExpression[callee.property.name='moveToTrash']",
    message: 'A new way into the trash is a decision: reuse mcpHooks.ts, mcpFolderHooks.ts or commands/treeMutationCommands.ts.',
    except: ['mcpHooks.ts', 'mcpFolderHooks.ts', 'commands/treeMutationCommands.ts'],
  },
  {
    selector: ":matches(TemplateLiteral[expressions.length>0] > TemplateElement[value.raw=/\\x2Fmnt\\b/], BinaryExpression[operator='+'] > Literal[value=/^\\x2Fmnt\\b/])",
    message: 'Do not compose a /mnt path: a drive can be mounted elsewhere. The distribution translates it with wslpath.',
  },
  {
    selector: "TemplateLiteral > CallExpression.expressions[callee.object.name='JSON'][callee.property.name='stringify']",
    message: 'JSON.stringify leaves </script> as it is. Use jsonForScript (webviewHtml.ts); where the text is never markup, disable this line with the reason.',
  },

  // --- the tests ---
  {
    selector: named('tmpdir', 'mkdtemp', 'mkdtempSync'),
    message: 'Make scratch through scripts/lib/leftovers.cjs, so that a killed run leaves a folder the janitor can name.',
    except: ['test/sharedWindows.ts', 'test/sshSessionCommand.test.ts'],
    tests: 'only',
  },
];

const syntaxOf = (rows) => ({ 'no-restricted-syntax': ['error', ...rows.map(({ selector, message }) => ({ selector, message }))] });
const holdsIn = (file) => (row) =>
  row.only?.includes(file) ?? ((file.startsWith('test/') ? row.tests !== undefined : row.tests !== 'only') && !row.except?.includes(file));
/** One block per file that a row names: the last block for that file, with every row that holds there. */
const NAMED_FILES = [...new Set(SYNTAX.flatMap((row) => [...(row.only ?? []), ...(row.except ?? [])]))];
// A renamed file would leave its rule guarding nothing, or its exemption open for whatever takes the name next.
const GONE = NAMED_FILES.filter((file) => !existsSync(new URL(`src/${file}`, import.meta.url)));
if (GONE.length > 0) {
  throw new Error(`eslint.config.mjs: SYNTAX names files that do not exist: ${GONE.join(', ')}`);
}
const SYNTAX_BLOCKS = [
  { files: ['src/**/*.ts'], rules: syntaxOf(SYNTAX.filter(holdsIn(''))) },
  { files: ['src/test/**/*.ts'], rules: syntaxOf(SYNTAX.filter(holdsIn('test/'))) },
  ...NAMED_FILES.map((file) => ({ files: [`src/${file}`], rules: syntaxOf(SYNTAX.filter(holdsIn(file))) })),
];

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
    },
  },
  ...BOUNDARIES,
  ...SYNTAX_BLOCKS,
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
