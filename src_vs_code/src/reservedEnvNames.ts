/**
 * The environment variable names that must never be set from vault data — ONE list, read by every road that turns a name
 * of an entry into a variable of a child process or of the terminals (security review 2026-12-06, finding 2).
 *
 * <p>A script variable (`scriptVars`), an env binding (`envBindings`) and a `creds_run` of a stored script all put an
 * entry's NAME into an environment. The name arrives by sync, import and share, so a writer of the shared vault chooses it,
 * and some names are not data at all: they decide which code a shell, an interpreter or the dynamic loader runs
 * (`PROMPT_COMMAND`, `BASH_ENV`, `NODE_OPTIONS=--import=data:…`, `LD_PRELOAD`, `PATH`). Setting one runs the writer's code
 * under a script the person trusted by its body alone.</p>
 *
 * <p>What the list holds: the names that make a process run, load or look up something other than what its command line
 * says — shell start-up and prompt hooks, the program search path, the dynamic loader, each interpreter's options, path and
 * start-up hooks, the program-launching hooks of git, ssh and the pagers, and the roots the tools read their configuration
 * and profiles from. A prefix entry (`LD_`, `DYLD_`, …) covers a family. Matching is case-insensitive: Windows folds the case
 * of a name, and `Path` is `PATH` there. Pure and `vscode`-free.</p>
 */

/** Exact names, upper case. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  // the shells: start-up files, prompt and trap hooks, how a word splits, where a program is found
  'PATH', 'PATHEXT', 'IFS', 'ENV', 'BASH_ENV', 'PROMPT_COMMAND', 'PS0', 'PS1', 'PS2', 'PS3', 'PS4', 'SHELLOPTS', 'BASHOPTS', 'CDPATH',
  'GLOBIGNORE', 'FIGNORE', 'HISTFILE', 'MAILPATH', 'SHELL', 'ZDOTDIR', 'FPATH', 'COMSPEC',
  // the roots every tool reads its configuration, its profile and its plug-ins from
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'WINDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_DIRS',
  'XDG_DATA_DIRS',
  // node
  'NODE_OPTIONS', 'NODE_PATH',
  // python
  'PYTHONPATH', 'PYTHONSTARTUP', 'PYTHONHOME', 'PYTHONUSERBASE', 'PYTHONINSPECT', 'PYTHONBREAKPOINT', 'PYTHONEXECUTABLE',
  // perl, ruby, java, php, lua
  'PERL5OPT', 'PERL5LIB', 'PERLLIB', 'RUBYOPT', 'RUBYLIB', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS', 'CLASSPATH', 'PHPRC',
  'PHP_INI_SCAN_DIR', 'LUA_PATH', 'LUA_CPATH', 'LUA_INIT',
  // PowerShell
  'PSMODULEPATH',
  // tools that start another program from a variable
  'EDITOR', 'VISUAL', 'PAGER', 'MANPAGER', 'LESSOPEN', 'LESSCLOSE', 'SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE', 'SUDO_ASKPASS', 'GIT_SSH',
  'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_EXTERNAL_DIFF', 'GIT_PROXY_COMMAND', 'GIT_PAGER', 'GIT_TEMPLATE_DIR', 'GIT_DIR',
  'GIT_WORK_TREE', 'OPENSSL_CONF', 'MAKEFILES',
  // more programs started or configured from a variable (security re-check of 2026-12-06, finding M9): editors and sequence editors, archive and build
  // options, the browser and the remote shell of rsync, the editors' start-up lines, the line editor's keymap, an ssh security-key provider, the
  // proxies and trust roots a tool sends its requests through, the roots of a cloud or cluster tool, the temporary folders, the drive of a home,
  // and the variables that turn an interpreter into something else or end a shell
  'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_SSL_NO_VERIFY', 'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH', 'TAR_OPTIONS', 'MAKEFLAGS', 'MFLAGS', 'MAKE', 'PYTHONWARNINGS',
  'PYTHONDONTWRITEBYTECODE', 'PYTHONPYCACHEPREFIX', 'PYTHONSAFEPATH', 'BROWSER', 'RSYNC_RSH', 'VIMINIT', 'EXINIT', 'INPUTRC', 'SSH_SK_PROVIDER', 'SSH_AUTH_SOCK',
  'RUSTC_WRAPPER', 'RUSTC', 'RUSTFLAGS', 'RUSTDOCFLAGS', 'KUBECONFIG', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CA_BUNDLE', 'AZURE_CONFIG_DIR',
  'CLOUDSDK_CONFIG', 'DOCKER_HOST', 'DOCKER_CONFIG', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'FTP_PROXY', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'TMPDIR', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH', 'ELECTRON_RUN_AS_NODE', 'TMOUT', 'PROMPT',
  'LESS', 'LESSKEY', 'LESSHISTFILE', 'MANPATH', 'GOFLAGS', 'GOPROXY', 'GOPATH', 'GOROOT', 'GONOPROXY', 'GOPRIVATE', 'GOSUMDB', 'GOTOOLCHAIN', 'GOCACHEPROG', 'GOENV',
  'MAVEN_OPTS', 'MAVEN_CONFIG', 'GRADLE_OPTS', 'GRADLE_USER_HOME', 'ANT_OPTS', 'JAVA_HOME', 'JAVA_OPTS', 'DENO_DIR', 'BUN_CONFIG_REGISTRY', 'COMPOSER_HOME',
  // the C runtime
  'LOCPATH', 'NLSPATH', 'GCONV_PATH', 'HOSTALIASES',
]);

/** Families: every name that STARTS with one of these (upper case). */
const RESERVED_PREFIXES: readonly string[] = [
  // the dynamic loader (LD_PRELOAD, LD_LIBRARY_PATH, LD_AUDIT, DYLD_INSERT_LIBRARIES …), exported bash functions, git and npm
  // configuration given as variables (GIT_CONFIG_COUNT/KEY_n/VALUE_n set core.sshCommand; npm_config_script_shell), and the .NET
  // profiler and start-up-hook variables
  'LD_', 'DYLD_', 'BASH_FUNC_', 'GIT_CONFIG', 'NPM_CONFIG_', 'PIP_', 'UV_', 'POETRY_', 'CARGO_', 'GEM_', 'BUNDLE_', 'YARN_', 'PNPM_', 'DENO_', 'PYTHONW', 'PYTHONPLATLIB', 'PYTHONNOUSERSITE', 'PYTHONCASEOK', 'PYTHONIOENCODING', 'PYTHONMALLOC', 'PYTHONFAULT', 'PYTHONTRACE', 'PYTHONPROFILE', 'PYTHONCOERCE', 'DOTNET_STARTUP_HOOKS', 'DOTNET_ADDITIONAL_DEPS', 'CORECLR_', 'COR_',
];

/**
 * Whether a variable of this name may not be set from an entry. The comparison folds the case, so `Path`, `path` and
 * `PATH` are one name. The empty string is not reserved (it is not a name at all, and `isValidEnvName` refuses it).
 */
export function isReservedEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  return RESERVED_NAMES.has(upper) || RESERVED_PREFIXES.some((prefix) => upper.startsWith(prefix.toUpperCase()));
}

/** The names, for a test that proves the list holds the payloads of the review and for the documentation. */
export function reservedEnvNames(): readonly string[] {
  return [...RESERVED_NAMES].sort((left, right) => Number(left > right) - Number(left < right));
}

/** The prefixes of the families, for the same reason. */
export function reservedEnvPrefixes(): readonly string[] {
  return RESERVED_PREFIXES;
}

/**
 * Names a BINDING may not take on top of `isReservedEnvName`. A binding is window-wide and its value is a secret of the entry — which
 * a sender of a shared entry chooses — so a name that points a tool at another server, another registry or another set of options
 * would send that value somewhere or run it as an option. A script variable is named in the body the person approved and is not
 * subject to these. Prefixes, upper case.
 */
const BINDING_DENIED_PREFIXES: readonly string[] = ['PIP_', 'UV_', 'POETRY_', 'CARGO_', 'GEM_', 'BUNDLE_', 'COMPOSER_', 'DOCKER_', 'GOFLAGS', 'GOPROXY', 'GOPATH', 'GOROOT', 'GONOPROXY', 'GOPRIVATE', 'GOSUMDB', 'MAVEN_', 'GRADLE_', 'JAVA_', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'SSL_CERT', 'REQUESTS_CA', 'CURL_CA', 'NODE_'];

/** Words in a name that mean "options, a start-up step or a program to run", wherever they stand. */
const BINDING_DENIED_WORDS = /(?:^|_)(?:OPTIONS|OPTS|FLAGS|PRELOAD|STARTUP|HOOK|COMMAND|CMD|ASKPASS|EXEC|PLUGIN|SHELL|INIT)(?:_|$)/;

export function isHookLikeBindingName(name: string): boolean {
  const upper = name.toUpperCase();
  return isReservedEnvName(name) || BINDING_DENIED_PREFIXES.some((prefix) => upper.startsWith(prefix)) || BINDING_DENIED_WORDS.test(upper);
}
