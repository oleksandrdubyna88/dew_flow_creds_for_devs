'use strict';
// The log files of a creds program's log root, for a harness that asks "which file did THIS call write?".
//
// `DailyRunFileSink` writes `<root>/<yyyy-MM-dd>/<app>-<time>-<pid>.log`: the files are one folder down, in a folder per UTC day. A harness that
// lists only the root sees the day folders, and the second call of a day finds the folder it already knew.
const fs = require('node:fs');
const path = require('node:path');

/** The `.log` files under `root`, one folder level or more down, as paths relative to `root` with `/` between the parts. A missing root has none. */
function logFilesUnder(root) {
  const found = [];
  const walk = (folder, prefix) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path.join(folder, entry.name), name);
      } else if (entry.name.endsWith('.log')) {
        found.push(name);
      }
    }
  };
  if (fs.existsSync(root)) {
    walk(root, '');
  }
  return found.sort((left, right) => Number(left > right) - Number(left < right));
}

module.exports = { logFilesUnder };
