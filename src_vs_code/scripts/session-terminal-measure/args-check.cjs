'use strict';
// Case m3-node-args of the session-terminal measure: writes the arguments it was started with, as JSON, next to itself. It reads nothing and runs nothing else.
const fs = require('node:fs');
const path = require('node:path');

fs.writeFileSync(path.join(__dirname, 'args-result.json'), JSON.stringify(process.argv.slice(2)));
